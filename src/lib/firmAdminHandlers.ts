import { getFirmContext } from './firmDraftUsage';
import { canAccessMatterScope } from './firm/permissions';

type AuthenticatedUser = {
  id: string;
  email?: string;
};

type FirmAdminDependencies = {
  requireUser: (req: Request) => Promise<AuthenticatedUser>;
  adminDb: () => any;
};

type OwnerScope = {
  user: AuthenticatedUser;
  db: any;
  organization: Record<string, any>;
  orgId: string;
  joinedAt: string;
  members: Record<string, any>[];
};

const PAGE_SIZE = 50;

function unauthorized() {
  return Response.json({ error: 'Authentication required.' }, { status: 401 });
}

async function getOwnerScope(req: Request, deps: FirmAdminDependencies) {
  let user: AuthenticatedUser;
  try {
    user = await deps.requireUser(req);
  } catch {
    return { response: unauthorized() };
  }

  const db = deps.adminDb();
  const { data: profile, error: profileError } = await db
    .from('profiles')
    .select('org_id')
    .eq('id', user.id)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile?.org_id) {
    return { response: Response.json({ error: 'Firm owner access required.' }, { status: 403 }) };
  }

  const { data: organization, error: orgError } = await db
    .from('organizations')
    .select('id, name, owner_id, seats_total, drafts_limit, created_at, plan_started_at, plan_expires_at, refunded_at')
    .eq('id', profile.org_id)
    .maybeSingle();
  if (orgError) throw orgError;
  if (!organization || organization.owner_id !== user.id) {
    return { response: Response.json({ error: 'Firm owner access required.' }, { status: 403 }) };
  }

  const { data: membershipRows, error: membersError } = await db
    .from('organization_members')
    .select('id, user_id, invited_email, role, status, joined_at, created_at')
    .eq('org_id', organization.id)
    .order('created_at', { ascending: true });
  if (membersError) throw membersError;
  const members = membershipRows || [];
  const ownerMembership = members.find((member: any) =>
    member.user_id === user.id && member.status === 'active',
  );
  const joinedAt = ownerMembership?.joined_at || organization.plan_started_at || organization.created_at;
  if (!joinedAt) {
    return { response: Response.json({ error: 'Firm owner membership start date is unavailable.' }, { status: 409 }) };
  }

  return {
    scope: {
      user,
      db,
      organization,
      orgId: organization.id,
      joinedAt,
      members,
    } satisfies OwnerScope,
  };
}

function creatorLabel(userId: string | null, scope: OwnerScope) {
  if (!userId) return 'Unknown creator';
  if (userId === scope.user.id) return scope.user.email || 'Firm owner';
  const member = scope.members.find((item) => item.user_id === userId);
  return member?.invited_email || 'Former Firm member';
}

async function countRows(db: any, table: string, orgId: string, joinedAt: string, extra?: (query: any) => any) {
  let query = db
    .from(table)
    .select('id', { count: 'exact', head: true })
    .eq('org_id', orgId)
    .gte('created_at', joinedAt);
  if (extra) query = extra(query);
  const { count, error } = await query;
  if (error) throw error;
  return count || 0;
}

async function readPage(
  db: any,
  table: string,
  columns: string,
  orgId: string,
  joinedAt: string,
  offset: number,
  extra?: (query: any) => any,
) {
  let query = db
    .from(table)
    .select(columns)
    .eq('org_id', orgId)
    .gte('created_at', joinedAt);
  if (extra) query = extra(query);
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .range(offset, offset + PAGE_SIZE - 1);
  if (error) throw error;
  return data || [];
}

export async function handleFirmAdminDashboard(req: Request, deps: FirmAdminDependencies) {
  try {
    const result = await getOwnerScope(req, deps);
    if (result.response) return result.response;
    const scope = result.scope;
    const url = new URL(req.url);
    if (url.searchParams.get('access') === '1') {
      return Response.json({ isOwner: true }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
    }

    const offsetValue = Number(url.searchParams.get('offset') || 0);
    if (!Number.isSafeInteger(offsetValue) || offsetValue < 0 || offsetValue > 1000000) {
      return Response.json({ error: 'Invalid dashboard page.' }, { status: 400 });
    }

    const [draftCount, taskCount, hearingCount, deadlineCount, drafts, tasks, hearings, deadlines, mattersRes, mmRes, wallsRes] = await Promise.all([
      countRows(scope.db, 'drafts', scope.orgId, scope.joinedAt),
      countRows(scope.db, 'tasks', scope.orgId, scope.joinedAt),
      countRows(scope.db, 'hearings', scope.orgId, scope.joinedAt),
      countRows(scope.db, 'tasks', scope.orgId, scope.joinedAt, (query) => query.not('due_date', 'is', null)),
      readPage(scope.db, 'drafts', 'id, user_id, created_by, draft_type, document_type, party1_name, party2_name, created_at, situation, matter_id', scope.orgId, scope.joinedAt, offsetValue),
      readPage(scope.db, 'tasks', 'id, user_id, created_by, title, description, matter_id, due_date, priority, status, created_at', scope.orgId, scope.joinedAt, offsetValue),
      readPage(scope.db, 'hearings', 'id, user_id, created_by, matter_id, hearing_date, hearing_time, court_name, notes, status, created_at', scope.orgId, scope.joinedAt, offsetValue),
      readPage(
        scope.db,
        'tasks',
        'id, user_id, created_by, title, matter_id, due_date, status, created_at',
        scope.orgId,
        scope.joinedAt,
        offsetValue,
        (query) => query.not('due_date', 'is', null),
      ),
      scope.db.from('matters').select('id, access_scope, created_by, assigned_partner').eq('org_id', scope.orgId),
      scope.db.from('matter_members').select('matter_id').eq('org_id', scope.orgId).eq('user_id', scope.user.id),
      scope.db.from('ethical_walls').select('matter_id').eq('org_id', scope.orgId).eq('user_id', scope.user.id),
    ]);

    const matterMap = new Map<string, any>((mattersRes?.data ?? []).map((m: any) => [m.id, m]));
    const memberSet = new Set((mmRes?.data ?? []).map((r: any) => r.matter_id));
    const wallSet = new Set((wallsRes?.data ?? []).map((r: any) => r.matter_id));

    const isMatterRowVisible = (row: Record<string, any>) => {
      if (!row.matter_id) return true;
      if (wallSet.has(row.matter_id)) return false;
      const matter = matterMap.get(row.matter_id);
      if (!matter) return false;
      return canAccessMatterScope({
        userId: scope.user.id,
        matter,
        isExplicitMember: memberSet.has(matter.id),
        isEthicallyWalled: wallSet.has(matter.id),
      });
    };

    const visibleDrafts = drafts.filter(isMatterRowVisible);
    const visibleTasks = tasks.filter(isMatterRowVisible);
    const visibleHearings = hearings.filter(isMatterRowVisible);
    const visibleDeadlines = deadlines.filter(isMatterRowVisible);

    const hiddenMatterIds = Array.from(
      new Set([
        ...Array.from(wallSet),
        ...(mattersRes?.data ?? [])
          .filter(
            (m: any) =>
              !canAccessMatterScope({
                userId: scope.user.id,
                matter: m,
                isExplicitMember: memberSet.has(m.id),
                isEthicallyWalled: wallSet.has(m.id),
              }),
          )
          .map((m: any) => m.id),
      ]),
    );
    const hasRestrictedMatters = hiddenMatterIds.length > 0;

    const memberDraftCounts = await Promise.all(scope.members
      .filter((member: any) => member.user_id)
      .map(async (member: any) => {
        if (hasRestrictedMatters) {
          const { data: rows, error } = await scope.db
            .from('drafts')
            .select('id, matter_id')
            .eq('org_id', scope.orgId)
            .eq('created_by', member.user_id)
            .gte('created_at', scope.joinedAt);
          if (error) throw error;
          return [member.user_id, (rows || []).filter(isMatterRowVisible).length] as const;
        }
        const { count, error } = await scope.db
          .from('drafts')
          .select('id', { count: 'exact', head: true })
          .eq('org_id', scope.orgId)
          .eq('created_by', member.user_id)
          .gte('created_at', scope.joinedAt);
        if (error) throw error;
        return [member.user_id, count || 0] as const;
      }));
    const draftCounts = new Map(memberDraftCounts);

    const labelRows = (rows: Record<string, any>[]) => rows.map((row) => ({
      ...row,
      isUploadedDocument: ['_TMP_UPLOAD_', 'Uploaded Document'].includes(row.draft_type),
      creator: creatorLabel(row.created_by || row.user_id || null, scope),
    }));

    const memberList = scope.members.map((member: any) => ({
      id: member.id,
      user_id: member.user_id,
      invited_email: member.invited_email,
      role: member.role,
      status: member.status,
      drafts_total: member.user_id ? draftCounts.get(member.user_id) || 0 : 0,
    }));

    const effectiveDraftCount = hasRestrictedMatters ? visibleDrafts.length : draftCount;
    const effectiveTaskCount = hasRestrictedMatters ? visibleTasks.length : taskCount;
    const effectiveHearingCount = hasRestrictedMatters ? visibleHearings.length : hearingCount;
    const effectiveDeadlineCount = hasRestrictedMatters ? visibleDeadlines.length : deadlineCount;

    return Response.json({
      organization: scope.organization,
      ownerJoinedAt: scope.joinedAt,
      members: memberList,
      drafts: labelRows(visibleDrafts),
      tasks: visibleTasks.map((row: any) => ({
        ...row,
        creator: creatorLabel(row.created_by || row.user_id || null, scope),
      })),
      hearings: visibleHearings.map((row: any) => ({
        ...row,
        creator: creatorLabel(row.created_by || row.user_id || null, scope),
      })),
      deadlines: visibleDeadlines.map((row: any) => ({
        ...row,
        creator: creatorLabel(row.created_by || row.user_id || null, scope),
      })),
      counts: {
        drafts: effectiveDraftCount,
        tasks: effectiveTaskCount,
        hearings: effectiveHearingCount,
        deadlines: effectiveDeadlineCount,
      },
      page: {
        offset: offsetValue,
        size: PAGE_SIZE,
        hasMore: {
          drafts: offsetValue + visibleDrafts.length < effectiveDraftCount,
          tasks: offsetValue + visibleTasks.length < effectiveTaskCount,
          hearings: offsetValue + visibleHearings.length < effectiveHearingCount,
          deadlines: offsetValue + visibleDeadlines.length < effectiveDeadlineCount,
        },
      },
    });
  } catch (error) {
    console.error('[firm/admin-dashboard]', error);
    return Response.json({ error: 'Unable to load Firm dashboard records.' }, { status: 500 });
  }
}

function safeFilename(value: unknown) {
  const cleaned = typeof value === 'string'
    ? value.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 100)
    : '';
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned || 'firm_document'}.pdf`;
}

async function streamStoredPdf(
  db: any,
  storagePath: string,
  filename: string,
  download: boolean,
) {
  const { data: file, error } = await db.storage.from('documents').download(storagePath);
  if (error || !file) {
    console.error('[firm/pdf] Private PDF storage read failed.', error);
    return Response.json({ error: 'PDF document not found.' }, { status: 404 });
  }
  const disposition = download ? 'attachment' : 'inline';
  return new Response(file, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${disposition}; filename="${safeFilename(filename)}"`,
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
    },
  });
}

export async function handleFirmAdminDraftPdf(
  req: Request,
  draftId: string,
  deps: FirmAdminDependencies,
) {
  try {
    const result = await getOwnerScope(req, deps);
    if (result.response) return result.response;
    const scope = result.scope;
    const { data: draft, error } = await scope.db
      .from('drafts')
      .select('id, org_id, user_id, matter_id, created_at, draft_type, document_type, party1_name, party2_name, amount, generated_draft')
      .eq('id', draftId)
      .eq('org_id', scope.orgId)
      .gte('created_at', scope.joinedAt)
      .maybeSingle();
    if (error) throw error;
    if (!draft) {
      return Response.json({ error: 'Firm PDF document not found.' }, { status: 404 });
    }
    if (draft.matter_id) {
      const [{ data: matter }, { data: memberRow }, { data: wallRow }] = await Promise.all([
        scope.db
          .from('matters')
          .select('id, access_scope, created_by, assigned_partner')
          .eq('id', draft.matter_id)
          .eq('org_id', scope.orgId)
          .maybeSingle(),
        scope.db
          .from('matter_members')
          .select('id')
          .eq('org_id', scope.orgId)
          .eq('matter_id', draft.matter_id)
          .eq('user_id', scope.user.id)
          .maybeSingle(),
        scope.db
          .from('ethical_walls')
          .select('id')
          .eq('org_id', scope.orgId)
          .eq('matter_id', draft.matter_id)
          .eq('user_id', scope.user.id)
          .maybeSingle(),
      ]);
      if (
        !matter ||
        !canAccessMatterScope({
          userId: scope.user.id,
          matter,
          isExplicitMember: Boolean(memberRow),
          isEthicallyWalled: Boolean(wallRow),
        })
      ) {
        return Response.json({ error: 'Access restricted by matter permissions or ethical wall.' }, { status: 403 });
      }
    }

    if (!['_TMP_UPLOAD_', 'Uploaded Document'].includes(draft.draft_type)) {
      if (new URL(req.url).searchParams.get('metadata') !== '1') {
        return Response.json({ error: 'Generated draft PDF requires a metadata request.' }, { status: 400 });
      }
      return Response.json({
        generatedDraft: draft.generated_draft || '',
        draftType: draft.document_type || draft.draft_type,
        party1Name: draft.party1_name || '',
        party2Name: draft.party2_name || '',
      }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
    }

    if (
      typeof draft.amount !== 'string' ||
      !draft.user_id ||
      !draft.amount.startsWith(`${draft.user_id}/`) ||
      draft.amount.includes('..')
    ) {
      return Response.json({ error: 'Stored PDF path is invalid.' }, { status: 404 });
    }

    const download = new URL(req.url).searchParams.get('download') === '1';
    return await streamStoredPdf(scope.db, draft.amount, draft.party1_name || 'firm_document.pdf', download);
  } catch (error) {
    console.error('[firm/admin-pdf]', error);
    return Response.json({ error: 'Unable to load Firm PDF document.' }, { status: 500 });
  }
}

export async function handleUserDocumentPdf(
  req: Request,
  draftId: string,
  deps: FirmAdminDependencies,
) {
  let user: AuthenticatedUser;
  try {
    user = await deps.requireUser(req);
  } catch {
    return unauthorized();
  }

  try {
    const db = deps.adminDb();
    const { data: draft, error } = await db
      .from('drafts')
      .select('id, user_id, org_id, created_by, draft_type, party1_name, amount')
      .eq('id', draftId)
      .maybeSingle();
    if (error) throw error;
    if (!draft || draft.user_id !== user.id || !['_TMP_UPLOAD_', 'Uploaded Document'].includes(draft.draft_type)) {
      return Response.json({ error: 'PDF document not found.' }, { status: 404 });
    }

    if (draft.org_id) {
      const { data: profile, error: profileError } = await db
        .from('profiles')
        .select('org_id')
        .eq('id', user.id)
        .maybeSingle();
      if (profileError) throw profileError;
      const firm = profile?.org_id === draft.org_id
        ? await getFirmContext(db, user.id, draft.org_id)
        : null;
      if (draft.created_by !== user.id || !(firm?.isActive || firm?.isOwner)) {
        return Response.json({ error: 'PDF document not found.' }, { status: 404 });
      }
    } else if (draft.created_by != null) {
      return Response.json({ error: 'PDF document not found.' }, { status: 404 });
    }

    if (
      typeof draft.amount !== 'string' ||
      !draft.amount.startsWith(`${user.id}/`) ||
      draft.amount.includes('..')
    ) {
      return Response.json({ error: 'Stored PDF path is invalid.' }, { status: 404 });
    }
    const download = new URL(req.url).searchParams.get('download') === '1';
    return await streamStoredPdf(db, draft.amount, draft.party1_name || 'document.pdf', download);
  } catch (error) {
    console.error('[documents/private-pdf]', error);
    return Response.json({ error: 'Unable to load private PDF document.' }, { status: 500 });
  }
}
