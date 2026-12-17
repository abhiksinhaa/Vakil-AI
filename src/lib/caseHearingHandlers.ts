import { COURT_CATEGORIES, type CourtCategory } from './caseDataProvider';
import { INDIAN_STATES_AND_UTS } from '../data/indianStates';
import { getFirmContext } from './firmDraftUsage';

type AuthenticatedUser = {
  id: string;
};

type HandlerDependencies = {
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

function validDate(value: unknown): string | null | 'invalid' {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'invalid';
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value
    ? 'invalid'
    : value;
}

function validTime(value: unknown): string | null | 'invalid' {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return 'invalid';
  const trimmed = value.trim();
  if (!/^\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) return 'invalid';
  const [hh, mm] = trimmed.split(':').map(Number);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return 'invalid';
  return trimmed.slice(0, 5);
}

function optionalText(value: unknown, maxLength = 500): string | null | 'invalid' {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return 'invalid';
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLength) return 'invalid';
  return trimmed;
}

async function authenticate(
  req: Request,
  deps: HandlerDependencies,
  requireActiveFirmForWrites = true,
) {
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
    if (requireActiveFirmForWrites) {
      if (orgId) {
        const firm = await getFirmContext(db, user.id, orgId);
        if (!firm?.isActive) {
          return {
            response: Response.json(
              { error: 'Active Firm membership is required to manage records.' },
              { status: 403 },
            ),
          };
        }
      } else if (String(profile.plan || '').toLowerCase() === 'firm') {
        return {
          response: Response.json(
            { error: 'An active Firm organization is required.' },
            { status: 403 },
          ),
        };
      }
    }

    return { context: { user, db, orgId } satisfies RecordContext };
  } catch (error) {
    if (error instanceof Error && ['Unauthorized', 'No token provided'].includes(error.message)) {
      return { response: unauthorized() };
    }
    throw error;
  }
}

function belongsToContext(row: Record<string, any>, context: RecordContext) {
  if (!row || row.user_id !== context.user.id) return false;
  if (context.orgId) {
    return (
      (row.org_id === context.orgId && row.created_by === context.user.id) ||
      (row.org_id == null && row.created_by == null)
    );
  }
  return row.org_id == null && row.created_by == null;
}

async function assertOwnedMatter(context: RecordContext, matterId: string | null) {
  if (!matterId) return true;
  let query = context.db
    .from('matters')
    .select('id')
    .eq('id', matterId)
    .eq('user_id', context.user.id);

  if (context.orgId) {
    query = query.eq('org_id', context.orgId).eq('created_by', context.user.id);
  } else {
    query = query.is('org_id', null).is('created_by', null);
  }

  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

function formatCourtLabel(courtCategory: CourtCategory, state: string | null) {
  if (courtCategory === 'Supreme Court' || !state) return courtCategory;
  return `${courtCategory} · ${state}`;
}

export async function handleCreateCase(req: Request, deps: HandlerDependencies) {
  const auth = await authenticate(req, deps, true);
  if (auth.response) return auth.response;
  const context = auth.context;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return Response.json({ error: 'A valid case payload is required.' }, { status: 400 });
    }

    const input = body as Record<string, unknown>;
    const courtCategory = input.courtCategory as CourtCategory;
    if (!COURT_CATEGORIES.includes(courtCategory)) {
      return Response.json({ error: 'Select a valid court.' }, { status: 400 });
    }

    let state: string | null = null;
    if (courtCategory !== 'Supreme Court') {
      const parsedState = optionalText(input.state, 100);
      if (parsedState === 'invalid') {
        return Response.json({ error: 'Invalid state selection.' }, { status: 400 });
      }
      if (parsedState && !INDIAN_STATES_AND_UTS.includes(parsedState)) {
        return Response.json({ error: 'Select a valid Indian state or Union Territory.' }, { status: 400 });
      }
      state = parsedState;
    }

    const caseTypeCode = optionalText(input.caseTypeCode, 60);
    const caseTypeCustom = optionalText(input.caseTypeCustom, 120);
    const caseNumber = optionalText(input.caseNumber, 100);
    const cnr = optionalText(input.cnr, 80);
    const petitionerName = optionalText(input.petitionerName, 250);
    const respondentName = optionalText(input.respondentName, 250);
    const matterId = optionalText(input.matterId, 80);
    const nextHearingDate = validDate(input.nextHearingDate);
    const nextHearingTime = validTime(input.nextHearingTime);
    const notes = optionalText(input.notes, 5000);
    const statusRaw = input.status ?? 'tentative';

    let caseYear: number | null = null;
    if (input.caseYear !== undefined && input.caseYear !== null && input.caseYear !== '') {
      const parsedYear = Number(input.caseYear);
      if (!Number.isInteger(parsedYear) || parsedYear < 1900 || parsedYear > 2100) {
        return Response.json({ error: 'Enter a valid 4-digit case year.' }, { status: 400 });
      }
      caseYear = parsedYear;
    }

    if (
      !caseTypeCode ||
      caseTypeCode === 'invalid' ||
      caseTypeCustom === 'invalid' ||
      (caseTypeCode === 'OTHER' && !caseTypeCustom) ||
      !caseNumber ||
      caseNumber === 'invalid' ||
      cnr === 'invalid' ||
      !petitionerName ||
      petitionerName === 'invalid' ||
      !respondentName ||
      respondentName === 'invalid' ||
      matterId === 'invalid' ||
      nextHearingDate === 'invalid' ||
      nextHearingTime === 'invalid' ||
      notes === 'invalid' ||
      !['tentative', 'confirmed'].includes(String(statusRaw))
    ) {
      return Response.json({ error: 'Please complete all required case fields.' }, { status: 400 });
    }

    const normalizedMatterId = matterId as string | null;
    if (!(await assertOwnedMatter(context, normalizedMatterId))) {
      return Response.json({ error: 'Linked matter was not found.' }, { status: 404 });
    }

    const nowIso = new Date().toISOString();
    const { data: createdCase, error: caseError } = await context.db
      .from('cases')
      .insert({
        user_id: context.user.id,
        org_id: context.orgId,
        created_by: context.orgId ? context.user.id : null,
        matter_id: normalizedMatterId,
        court_category: courtCategory,
        state,
        case_type_code: caseTypeCode,
        case_type_custom: caseTypeCode === 'OTHER' ? caseTypeCustom : null,
        case_number: caseNumber,
        case_year: caseYear,
        cnr,
        petitioner_name: petitionerName,
        respondent_name: respondentName,
        provider: 'manual',
        created_at: nowIso,
        updated_at: nowIso,
      })
      .select('id')
      .single();

    if (caseError) throw caseError;
    if (!createdCase?.id) throw new Error('Case could not be saved.');

    let hearingId: string | null = null;
    if (nextHearingDate) {
      const { data: createdHearing, error: hearingError } = await context.db
        .from('hearings')
        .insert({
          user_id: context.user.id,
          org_id: context.orgId,
          created_by: context.orgId ? context.user.id : null,
          case_id: createdCase.id,
          matter_id: normalizedMatterId,
          hearing_date: nextHearingDate,
          hearing_time: nextHearingTime,
          court_name: formatCourtLabel(courtCategory, state),
          notes,
          status: String(statusRaw),
          created_at: nowIso,
        })
        .select('id')
        .single();

      if (hearingError) {
        await context.db.from('cases').delete().eq('id', createdCase.id).eq('user_id', context.user.id);
        throw hearingError;
      }
      hearingId = createdHearing?.id || null;
    }

    return Response.json({ id: createdCase.id, hearingId }, { status: 201 });
  } catch (error) {
    console.error('[cases/create]', error);
    return Response.json({ error: 'Unable to save case.' }, { status: 500 });
  }
}

export async function handleListHearings(req: Request, deps: HandlerDependencies) {
  const auth = await authenticate(req, deps, false);
  if (auth.response) return auth.response;
  const context = auth.context;

  try {
    const [hearingsResult, casesResult, mattersResult] = await Promise.all([
      context.db
        .from('hearings')
        .select('id, user_id, org_id, created_by, matter_id, case_id, hearing_date, hearing_time, court_name, notes, status, created_at')
        .eq('user_id', context.user.id)
        .order('hearing_date', { ascending: true })
        .order('hearing_time', { ascending: true }),
      context.db
        .from('cases')
        .select('id, user_id, org_id, created_by, matter_id, court_category, state, case_type_code, case_type_custom, case_number, case_year, cnr, petitioner_name, respondent_name, provider, created_at')
        .eq('user_id', context.user.id),
      context.db
        .from('matters')
        .select('id, user_id, org_id, created_by, title, case_type, case_number, opposite_party, court_name')
        .eq('user_id', context.user.id),
    ]);

    if (hearingsResult.error) throw hearingsResult.error;
    if (casesResult.error) throw casesResult.error;
    if (mattersResult.error) throw mattersResult.error;

    const visibleCases = (casesResult.data || []).filter((row: any) => belongsToContext(row, context));
    const visibleMatters = (mattersResult.data || []).filter((row: any) => belongsToContext(row, context));
    const visibleHearings = (hearingsResult.data || []).filter((row: any) => belongsToContext(row, context));

    const caseMap = new Map<string, any>(visibleCases.map((c: any) => [c.id, c]));
    const matterMap = new Map<string, any>(visibleMatters.map((m: any) => [m.id, m]));

    const items = visibleHearings.map((h: any) => {
      const linkedCase = h.case_id ? caseMap.get(h.case_id) : null;
      const linkedMatterId = h.matter_id || linkedCase?.matter_id || null;
      const linkedMatter = linkedMatterId ? matterMap.get(linkedMatterId) : null;

      const caseTitle = linkedCase
        ? `${linkedCase.petitioner_name} v ${linkedCase.respondent_name}`
        : linkedMatter?.opposite_party
          ? `${linkedMatter.title} v ${linkedMatter.opposite_party}`
          : linkedMatter?.title || 'Untitled Case';

      const caseTypeDisplay = linkedCase
        ? linkedCase.case_type_code === 'OTHER' && linkedCase.case_type_custom
          ? linkedCase.case_type_custom
          : linkedCase.case_type_code
        : linkedMatter?.case_type || null;

      const caseNumberDisplay = linkedCase
        ? `${linkedCase.case_number}${linkedCase.case_year ? `/${linkedCase.case_year}` : ''}`
        : linkedMatter?.case_number || null;

      const courtDisplay = linkedCase
        ? formatCourtLabel(linkedCase.court_category, linkedCase.state)
        : h.court_name || linkedMatter?.court_name || null;

      const normalizedStatus = h.status === 'confirmed'
        ? 'confirmed'
        : h.status === 'completed'
          ? 'completed'
          : 'tentative';

      return {
        id: h.id,
        caseId: h.case_id || null,
        matterId: linkedMatterId,
        matterTitle: linkedMatter?.title || null,
        caseTitle,
        caseTypeDisplay,
        caseNumberDisplay,
        courtDisplay,
        hearing_date: h.hearing_date,
        hearing_time: h.hearing_time || null,
        notes: h.notes || null,
        status: normalizedStatus,
      };
    });

    return Response.json({
      hearings: items,
      casesCount: visibleCases.length,
    });
  } catch (error) {
    console.error('[hearings/list]', error);
    return Response.json({ error: 'Unable to load hearings.' }, { status: 500 });
  }
}

export async function handleUpdateHearing(
  req: Request,
  hearingId: string,
  deps: HandlerDependencies,
) {
  const auth = await authenticate(req, deps, true);
  if (auth.response) return auth.response;
  const context = auth.context;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return Response.json({ error: 'A valid hearing update payload is required.' }, { status: 400 });
    }

    const { data: existing, error: lookupError } = await context.db
      .from('hearings')
      .select('id, user_id, org_id, created_by')
      .eq('id', hearingId)
      .maybeSingle();

    if (lookupError) throw lookupError;
    if (!existing || !belongsToContext(existing, context)) {
      return Response.json({ error: 'Hearing not found.' }, { status: 404 });
    }

    const input = body as Record<string, unknown>;
    const updates: Record<string, unknown> = {};

    if ('status' in input) {
      if (!['tentative', 'confirmed', 'completed'].includes(String(input.status))) {
        return Response.json({ error: 'Hearing status is invalid.' }, { status: 400 });
      }
      updates.status = String(input.status);
    }

    if ('hearing_date' in input) {
      const dateVal = validDate(input.hearing_date);
      if (!dateVal || dateVal === 'invalid') {
        return Response.json({ error: 'Hearing date is invalid.' }, { status: 400 });
      }
      updates.hearing_date = dateVal;
    }

    if ('hearing_time' in input) {
      const timeVal = validTime(input.hearing_time);
      if (timeVal === 'invalid') {
        return Response.json({ error: 'Hearing time is invalid.' }, { status: 400 });
      }
      updates.hearing_time = timeVal;
    }

    if ('notes' in input) {
      const notesVal = optionalText(input.notes, 10000);
      if (notesVal === 'invalid') {
        return Response.json({ error: 'Notes exceed maximum allowed length.' }, { status: 400 });
      }
      updates.notes = notesVal;
    }

    if (Object.keys(updates).length === 0) {
      return Response.json({ error: 'No valid hearing updates were provided.' }, { status: 400 });
    }

    const { data: updated, error: updateError } = await context.db
      .from('hearings')
      .update(updates)
      .eq('id', hearingId)
      .eq('user_id', context.user.id)
      .select('id, hearing_date, hearing_time, notes, status')
      .single();

    if (updateError) throw updateError;
    return Response.json({ success: true, hearing: updated });
  } catch (error) {
    console.error('[hearings/update]', error);
    return Response.json({ error: 'Unable to update hearing.' }, { status: 500 });
  }
}
