import { getFirmContext } from './firmDraftUsage';

type AuthenticatedUser = {
  id: string;
};

type RecordHandlerDependencies = {
  requireUser: (req: Request) => Promise<AuthenticatedUser>;
  adminDb: () => any;
};

type RecordContext = {
  user: AuthenticatedUser;
  db: any;
  orgId: string | null;
};

function unauthorized() {
  return Response.json({ error: 'Authentication required.' }, { status: 401 });
}

function invalidDate(value: unknown) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'invalid';
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value
    ? 'invalid'
    : value;
}

function optionalText(value: unknown, maximumLength = 10000) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > maximumLength) return 'invalid';
  return value;
}

async function authenticate(req: Request, deps: RecordHandlerDependencies) {
  try {
    const user = await deps.requireUser(req);
    const db = deps.adminDb();
    const { data: profile, error } = await db
      .from('profiles')
      .select('org_id, plan')
      .eq('id', user.id)
      .maybeSingle();

    if (error) throw error;
    if (!profile) {
      return { response: Response.json({ error: 'Account profile not found.' }, { status: 404 }) };
    }

    const orgId = profile.org_id || null;
    if (orgId) {
      const firm = await getFirmContext(db, user.id, orgId);
      if (!firm?.isActive) {
        return { response: Response.json({ error: 'Active Firm membership is required to create records.' }, { status: 403 }) };
      }
    } else if (String(profile.plan || '').toLowerCase() === 'firm') {
      return { response: Response.json({ error: 'An active Firm organization is required.' }, { status: 403 }) };
    }

    return { context: { user, db, orgId } satisfies RecordContext };
  } catch (error) {
    if (error instanceof Error && ['Unauthorized', 'No token provided'].includes(error.message)) {
      return { response: unauthorized() };
    }
    throw error;
  }
}

async function assertOwnedMatter(
  context: RecordContext,
  matterId: string | null,
  recordOrgId = context.orgId,
) {
  if (!matterId) return true;
  let query = context.db
    .from('matters')
    .select('id')
    .eq('id', matterId)
    .eq('user_id', context.user.id);

  if (recordOrgId) {
    query = query.eq('org_id', recordOrgId).eq('created_by', context.user.id);
  } else {
    query = query.is('org_id', null).is('created_by', null);
  }

  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

async function insertRecord(context: RecordContext, table: string, fields: Record<string, unknown>) {
  const row = {
    ...fields,
    user_id: context.user.id,
    org_id: context.orgId,
    created_by: context.orgId ? context.user.id : null,
    created_at: new Date().toISOString(),
  };
  const { data, error } = await context.db.from(table).insert(row).select('id').single();
  if (error) throw error;
  if (!data?.id) throw new Error(`The ${table} record was saved without an ID.`);
  return data.id as string;
}

async function createDraft(context: RecordContext, body: Record<string, unknown>) {
  const draftType = optionalText(body.draft_type ?? body.document_type, 200);
  const party1Name = optionalText(body.party1_name, 500);
  const party1Address = optionalText(body.party1_address, 2000);
  const party2Name = optionalText(body.party2_name, 500);
  const party2Address = optionalText(body.party2_address, 2000);
  const situation = optionalText(body.situation, 50000);
  const generatedDraft = optionalText(body.generated_draft, 200000);
  const amount = optionalText(body.amount, 500);
  const matterId = optionalText(body.matter_id, 80);

  if (
    draftType === 'invalid' ||
    party1Name === 'invalid' ||
    party1Address === 'invalid' ||
    party2Name === 'invalid' ||
    party2Address === 'invalid' ||
    situation === 'invalid' ||
    generatedDraft === 'invalid' ||
    amount === 'invalid' ||
    matterId === 'invalid' ||
    typeof body.generated_draft !== 'string' ||
    typeof (body.draft_type ?? body.document_type) !== 'string'
  ) {
    return Response.json({ error: 'Draft details are invalid.' }, { status: 400 });
  }

  const normalizedMatterId = matterId as string | null;
  if (!(await assertOwnedMatter(context, normalizedMatterId))) {
    return Response.json({ error: 'Matter not found or not accessible.' }, { status: 404 });
  }

  const id = await insertRecord(context, 'drafts', {
    document_type: draftType,
    draft_type: draftType,
    party1_name: party1Name || '',
    party1_address: party1Address,
    party2_name: party2Name || '',
    party2_address: party2Address,
    situation: situation || '',
    amount,
    generated_draft: generatedDraft,
    matter_id: normalizedMatterId,
  });
  return Response.json({ id }, { status: 201 });
}

async function createUploadedDocument(context: RecordContext, body: Record<string, unknown>) {
  const filePath = body.filePath;
  const filename = optionalText(body.filename, 255);
  const size = Number(body.size);
  if (
    typeof filePath !== 'string' ||
    !filePath.startsWith(`${context.user.id}/`) ||
    !/^[0-9a-f-]{36}\.pdf$/i.test(filePath.slice(context.user.id.length + 1)) ||
    filename === 'invalid' ||
    !filename ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > 10 * 1024 * 1024
  ) {
    return Response.json({ error: 'Uploaded document details are invalid.' }, { status: 400 });
  }

  const { data: file, error: fileError } = await context.db.storage
    .from('documents')
    .download(filePath);
  if (fileError || !file) {
    return Response.json({ error: 'Uploaded PDF was not found in private storage.' }, { status: 404 });
  }
  if (file.size === 0 || file.size > 10 * 1024 * 1024) {
    return Response.json({ error: 'Uploaded PDF size is outside the supported limit.' }, { status: 400 });
  }
  const header = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  if (String.fromCharCode(...header) !== '%PDF-') {
    return Response.json({ error: 'Uploaded file is not a valid PDF.' }, { status: 400 });
  }

  try {
    const id = await insertRecord(context, 'drafts', {
      document_type: 'Uploaded Document',
      draft_type: '_TMP_UPLOAD_',
      party1_name: filename,
      party2_name: `${(file.size / 1024).toFixed(1)} KB`,
      situation: 'application/pdf',
      amount: filePath,
      generated_draft: '',
    });
    return Response.json({ id }, { status: 201 });
  } catch (error) {
    const { error: cleanupError } = await context.db.storage.from('documents').remove([filePath]);
    if (cleanupError) {
      console.error('[records/upload] Failed to remove unregistered uploaded PDF.', cleanupError);
    }
    throw error;
  }
}

async function createTask(context: RecordContext, body: Record<string, unknown>) {
  const title = optionalText(body.title, 500);
  const dueDate = invalidDate(body.due_date);
  const matterId = optionalText(body.matter_id, 80);
  const priority = body.priority ?? 'normal';
  if (
    !title ||
    title === 'invalid' ||
    dueDate === 'invalid' ||
    matterId === 'invalid' ||
    !['normal', 'high'].includes(String(priority))
  ) {
    return Response.json({ error: 'Task details are invalid.' }, { status: 400 });
  }
  const normalizedMatterId = matterId as string | null;
  if (!(await assertOwnedMatter(context, normalizedMatterId))) {
    return Response.json({ error: 'Matter not found or not accessible.' }, { status: 404 });
  }
  const id = await insertRecord(context, 'tasks', {
    title,
    matter_id: normalizedMatterId,
    due_date: dueDate,
    priority,
    status: 'pending',
  });
  return Response.json({ id }, { status: 201 });
}

async function createMatter(context: RecordContext, body: Record<string, unknown>) {
  const title = optionalText(body.title, 500);
  if (!title || title === 'invalid') {
    return Response.json({ error: 'Matter title is required.' }, { status: 400 });
  }
  const nextHearingDate = invalidDate(body.next_hearing_date);
  if (nextHearingDate === 'invalid') {
    return Response.json({ error: 'Next hearing date is invalid.' }, { status: 400 });
  }
  const fields: Record<string, unknown> = {
    title,
    case_type: optionalText(body.case_type, 200) || 'Other',
    opposite_party: optionalText(body.opposite_party, 500),
    court_name: optionalText(body.court_name, 500),
    case_number: optionalText(body.case_number, 200),
    next_hearing_date: nextHearingDate,
    description: optionalText(body.description, 10000),
    status: 'active',
  };
  if (Object.values(fields).includes('invalid')) {
    return Response.json({ error: 'Matter details are invalid.' }, { status: 400 });
  }
  const id = await insertRecord(context, 'matters', fields);
  return Response.json({ id }, { status: 201 });
}

async function createHearing(context: RecordContext, body: Record<string, unknown>) {
  const matterId = optionalText(body.matter_id, 80);
  const hearingDate = invalidDate(body.hearing_date);
  const courtName = optionalText(body.court_name, 500);
  const hearingTime = optionalText(body.hearing_time, 50);
  const notes = optionalText(body.notes, 10000);
  if (
    !matterId ||
    matterId === 'invalid' ||
    hearingDate === 'invalid' ||
    !hearingDate ||
    courtName === 'invalid' ||
    hearingTime === 'invalid' ||
    notes === 'invalid'
  ) {
    return Response.json({ error: 'Hearing details are invalid.' }, { status: 400 });
  }
  if (!(await assertOwnedMatter(context, matterId))) {
    return Response.json({ error: 'Matter not found or not accessible.' }, { status: 404 });
  }
  const id = await insertRecord(context, 'hearings', {
    matter_id: matterId,
    hearing_date: hearingDate,
    hearing_time: hearingTime,
    court_name: courtName,
    notes,
    status: 'upcoming',
  });
  return Response.json({ id }, { status: 201 });
}

export async function handleCreateRecord(req: Request, deps: RecordHandlerDependencies) {
  const result = await authenticate(req, deps);
  if (result.response) return result.response;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return Response.json({ error: 'A valid record payload is required.' }, { status: 400 });
    }
    const context = result.context;
    switch ((body as Record<string, unknown>).type) {
      case 'draft':
        return await createDraft(context, (body as Record<string, unknown>).draft as Record<string, unknown> || {});
      case 'upload':
        return await createUploadedDocument(context, body as Record<string, unknown>);
      case 'task':
        return await createTask(context, body as Record<string, unknown>);
      case 'matter':
        return await createMatter(context, body as Record<string, unknown>);
      case 'hearing':
        return await createHearing(context, body as Record<string, unknown>);
      default:
        return Response.json({ error: 'Unsupported record type.' }, { status: 400 });
    }
  } catch (error) {
    console.error('[records/create]', error);
    return Response.json({ error: 'Unable to save record.' }, { status: 500 });
  }
}

async function findOwnedRecord(context: RecordContext, type: unknown, recordId: string) {
  const table = type === 'draft' ? 'drafts' : type === 'task' ? 'tasks' : null;
  if (!table) return { response: Response.json({ error: 'Unsupported record type.' }, { status: 400 }) };

  const { data: row, error } = await context.db
    .from(table)
    .select('id, user_id, org_id, created_by')
    .eq('id', recordId)
    .maybeSingle();
  if (error) throw error;
  if (!row) return { response: Response.json({ error: 'Record not found.' }, { status: 404 }) };
  const belongsToContext = row.user_id === context.user.id && (
    (context.orgId && row.org_id === context.orgId && row.created_by === context.user.id) ||
    (row.org_id == null && row.created_by == null)
  );
  if (!belongsToContext) {
    return { response: Response.json({ error: 'Record not found.' }, { status: 404 }) };
  }
  return { table, row };
}

export async function handleUpdateRecord(
  req: Request,
  recordId: string,
  deps: RecordHandlerDependencies,
) {
  const result = await authenticate(req, deps);
  if (result.response) return result.response;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return Response.json({ error: 'A valid update payload is required.' }, { status: 400 });
    }
    const context = result.context;
    const update = body as Record<string, unknown>;
    const found = await findOwnedRecord(context, update.type, recordId);
    if (found.response) return found.response;

    let fields: Record<string, unknown>;
    if (update.type === 'task') {
      if (!['pending', 'completed'].includes(String(update.status))) {
        return Response.json({ error: 'Task status is invalid.' }, { status: 400 });
      }
      fields = { status: update.status };
    } else {
      fields = {};
      if (typeof update.generatedDraft === 'string') fields.generated_draft = update.generatedDraft;
      if (typeof update.draftType === 'string' && update.draftType.length <= 200) fields.draft_type = update.draftType;
      if (typeof update.matterId === 'string' || update.matterId === null) {
        const matterId = update.matterId as string | null;
        if (!(await assertOwnedMatter(context, matterId, found.row.org_id || null))) {
          return Response.json({ error: 'Matter not found or not accessible.' }, { status: 404 });
        }
        fields.matter_id = matterId;
      }
      if (Object.keys(fields).length === 0) {
        return Response.json({ error: 'No valid draft changes were supplied.' }, { status: 400 });
      }
    }

    const { error } = await context.db
      .from(found.table)
      .update(fields)
      .eq('id', recordId);
    if (error) throw error;
    return Response.json({ success: true });
  } catch (error) {
    console.error('[records/update]', error);
    return Response.json({ error: 'Unable to update record.' }, { status: 500 });
  }
}
