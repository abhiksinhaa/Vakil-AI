import { getIstDateKey } from '../plans';
import { canAccessFirmMatter, canAccessMatterScope } from './permissions';
import { recordFirmAuditLog } from './audit';
import { FIRM_INCLUDED_SEATS, FIRM_POOLED_DRAFTS_LIMIT } from './pricing';
import { resolveFirmAccess } from './workspace';

export type FirmDashboardDeps = {
  requireUser: (req: Request) => Promise<{ id: string; email?: string | null }>;
  adminDb: () => any;
};

function unauthorized() {
  return Response.json({ error: 'Authentication required.' }, { status: 401 });
}

async function authenticate(req: Request, deps: FirmDashboardDeps) {
  try {
    return await deps.requireUser(req);
  } catch {
    return null;
  }
}

/**
 * GET /api/firm/dashboard?orgId=...
 * Computes permission-aware Firm dashboard statistics and activity feeds,
 * filtering out restricted matters, ethical walls, and drafts/billing the member lacks permissions for.
 */
export async function handleGetFirmDashboard(req: Request, deps: FirmDashboardDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, undefined, {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const perms = new Set(authz.access.permissions);
    const todayIst = getIstDateKey();

    // Load accessible matters first so child filters honor ethical walls
    const [
      mattersRes,
      membershipsRes,
      wallsRes,
      teamCountRes,
      clientsRes,
      draftsRes,
      hearingsRes,
      tasksRes,
      invoicesRes,
      auditRes,
    ] = await Promise.all([
      db.from('matters').select('id, title, status, access_scope, created_by, user_id, assigned_partner, case_type, next_hearing_date, created_at').eq('org_id', orgId).order('created_at', { ascending: false }).limit(100),
      db.from('matter_members').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
      db.from('ethical_walls').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
      perms.has('firm.members.view')
        ? db.from('organization_members').select('id', { count: 'exact', head: true }).eq('org_id', orgId).eq('status', 'active')
        : Promise.resolve({ count: null, error: null }),
      perms.has('clients.view')
        ? db.from('clients').select('id, full_name, client_type, status, created_at').eq('org_id', orgId).order('created_at', { ascending: false }).limit(10)
        : Promise.resolve({ data: [], error: null }),
      perms.has('drafts.view')
        ? db.from('drafts').select('id, draft_type, document_type, title, status, approval_status, matter_id, created_by, created_at').eq('org_id', orgId).order('created_at', { ascending: false }).limit(30)
        : Promise.resolve({ data: [], error: null }),
      perms.has('hearings.view')
        ? db.from('hearings').select('id, matter_id, hearing_date, hearing_time, court_name, purpose, status, created_at').eq('org_id', orgId).gte('hearing_date', todayIst).order('hearing_date', { ascending: true }).limit(20)
        : Promise.resolve({ data: [], error: null }),
      perms.has('tasks.view')
        ? db.from('tasks').select('id, matter_id, title, due_date, priority, status, assigned_to, created_at').eq('org_id', orgId).order('due_date', { ascending: true, nullsFirst: false }).limit(50)
        : Promise.resolve({ data: [], error: null }),
      perms.has('billing.view')
        ? db.from('firm_invoices').select('id, matter_id, invoice_number, total_amount, paid_amount, status, due_date, created_at').eq('org_id', orgId).order('created_at', { ascending: false }).limit(20)
        : Promise.resolve({ data: [], error: null }),
      perms.has('firm.audit.view')
        ? db.from('firm_audit_logs').select('id, actor_id, entity_type, entity_id, action, metadata, created_at').eq('org_id', orgId).order('created_at', { ascending: false }).limit(15)
        : Promise.resolve({ data: [], error: null }),
    ]);

    const memberMatterIds = new Set((membershipsRes.data ?? []).map((r: any) => r.matter_id));
    const walledMatterIds = new Set((wallsRes.data ?? []).map((r: any) => r.matter_id));
    const matterMap = new Map<string, any>((mattersRes.data ?? []).map((m: any) => [m.id, m]));

    const visibleMatters = perms.has('matters.view')
      ? (mattersRes.data ?? []).filter((m: any) =>
          canAccessFirmMatter({
            userId: user.id,
            permissions: authz.access!.permissions,
            matter: m,
            isExplicitMember: memberMatterIds.has(m.id),
            isEthicallyWalled: walledMatterIds.has(m.id),
          }),
        )
      : [];

    const isChildVisible = (row: any) => {
      if (!row.matter_id) return true;
      if (walledMatterIds.has(row.matter_id)) return false;
      const m = matterMap.get(row.matter_id);
      if (!m) return false;
      return canAccessMatterScope({
        userId: user.id,
        matter: m,
        isExplicitMember: memberMatterIds.has(m.id),
        isEthicallyWalled: walledMatterIds.has(m.id),
      });
    };

    const visibleDrafts = (draftsRes.data ?? []).filter(isChildVisible);
    const visibleHearings = (hearingsRes.data ?? []).filter(isChildVisible);
    const visibleTasks = (tasksRes.data ?? []).filter(isChildVisible);
    const visibleClients = clientsRes.error ? [] : (clientsRes.data ?? []);
    const visibleInvoices = invoicesRes.error ? [] : (invoicesRes.data ?? []).filter(isChildVisible);
    const visibleAudit = auditRes.error ? [] : (auditRes.data ?? []);

    const activeMatters = visibleMatters.filter((m: any) => !['closed', 'archived'].includes(String(m.status || '').toLowerCase())).length;
    const draftsPendingReview = visibleDrafts.filter((d: any) => (d.approval_status || d.status) === 'IN_REVIEW').length;
    const pendingTasks = visibleTasks.filter((t: any) => !['completed', 'done'].includes(String(t.status || '').toLowerCase()));
    const overdueTasks = pendingTasks.filter((t: any) => t.due_date && String(t.due_date).slice(0, 10) < todayIst);
    const outstandingInvoices = visibleInvoices.filter((inv: any) => ['sent', 'partially_paid', 'overdue'].includes(String(inv.status || '').toLowerCase()));

    return Response.json({
      organization: {
        id: authz.access.organization.id,
        name: authz.access.organization.name,
        firmTier: authz.access.organization.firm_tier || 'law_firm',
        logoUrl: authz.access.organization.logo_url ?? null,
        seatsTotal: Number(authz.access.organization.seats_total ?? FIRM_INCLUDED_SEATS),
        draftsLimit: Number(authz.access.organization.drafts_limit ?? FIRM_POOLED_DRAFTS_LIMIT),
        planExpiresAt: authz.access.organization.plan_expires_at ?? null,
      },
      role: {
        slug: authz.access.roleSlug,
        name: authz.access.roleName,
        permissions: authz.access.permissions,
      },
      stats: {
        totalClients: perms.has('clients.view') ? visibleClients.length : null,
        activeMatters: perms.has('matters.view') ? activeMatters : null,
        totalMatters: perms.has('matters.view') ? visibleMatters.length : null,
        draftsGenerated: perms.has('drafts.view') ? visibleDrafts.length : null,
        draftsPendingReview: perms.has('drafts.view') ? draftsPendingReview : null,
        upcomingHearings: perms.has('hearings.view') ? visibleHearings.length : null,
        pendingTasks: perms.has('tasks.view') ? pendingTasks.length : null,
        overdueTasks: perms.has('tasks.view') ? overdueTasks.length : null,
        outstandingInvoices: perms.has('billing.view') ? outstandingInvoices.length : null,
        teamMembers: perms.has('firm.members.view') ? (teamCountRes.count ?? 0) : null,
      },
      feeds: {
        recentMatters: visibleMatters.slice(0, 6),
        upcomingHearings: visibleHearings.slice(0, 6),
        recentDrafts: visibleDrafts.slice(0, 6),
        pendingApprovals: visibleDrafts.filter((d: any) => (d.approval_status || d.status) === 'IN_REVIEW').slice(0, 6),
        recentClients: visibleClients.slice(0, 6),
        taskOverview: pendingTasks.slice(0, 6),
        billingOverview: visibleInvoices.slice(0, 6),
        teamActivity: visibleAudit.slice(0, 8),
      },
    });
  } catch (error) {
    console.error('[firm/dashboard/get]', error);
    return Response.json({ error: 'Unable to load firm dashboard.' }, { status: 500 });
  }
}

/**
 * GET /api/firm/settings?orgId=... & PATCH /api/firm/settings
 * Reads or updates organization profile, Pan-India location, AI drafting instructions, & audit logs.
 */
export async function handleGetFirmSettings(req: Request, deps: FirmDashboardDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, undefined, {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }
    const perms = new Set(authz.access.permissions);

    const [subRes, auditRes] = await Promise.all([
      db
        .from('firm_subscriptions')
        .select('*')
        .eq('org_id', orgId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      perms.has('firm.audit.view')
        ? db
            .from('firm_audit_logs')
            .select('id, actor_id, entity_type, entity_id, action, metadata, created_at')
            .eq('org_id', orgId)
            .order('created_at', { ascending: false })
            .limit(100)
        : Promise.resolve({ data: [], error: null }),
    ]);

    return Response.json({
      organization: authz.access.organization,
      subscription: subRes.error ? null : subRes.data,
      auditLogs: auditRes.error ? [] : (auditRes.data ?? []),
      canEditSettings: perms.has('firm.settings.manage'),
      canViewAudit: perms.has('firm.audit.view'),
      canManageSubscription: perms.has('firm.subscription.manage'),
    });
  } catch (error) {
    console.error('[firm/settings/get]', error);
    return Response.json({ error: 'Unable to load firm settings.' }, { status: 500 });
  }
}

export async function handleUpdateFirmSettings(req: Request, deps: FirmDashboardDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
    if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'firm.settings.manage', {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const patch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    const allowStrings = [
      'name',
      'organization_type',
      'logo_url',
      'country',
      'state',
      'district',
      'city',
      'address',
      'email',
      'phone',
      'website',
      'timezone',
      'ai_instructions',
    ] as const;

    for (const key of allowStrings) {
      if (typeof body?.[key] === 'string') {
        const trimmed = body[key].trim();
        if (key === 'name' && trimmed.length < 2) {
          return Response.json({ error: 'Firm name must be at least 2 characters.' }, { status: 400 });
        }
        patch[key] = trimmed || null;
      }
    }

    if (Array.isArray(body?.practice_areas)) {
      patch.practice_areas = body.practice_areas
        .map((v: unknown) => String(v).trim())
        .filter(Boolean)
        .slice(0, 20);
    }
    if (body?.settings_json && typeof body.settings_json === 'object' && !Array.isArray(body.settings_json)) {
      patch.settings_json = body.settings_json;
    }

    const { data: updated, error } = await db
      .from('organizations')
      .update(patch)
      .eq('id', orgId)
      .select('*')
      .single();

    if (error) throw error;

    await recordFirmAuditLog(db, {
      orgId,
      actorId: user.id,
      entityType: 'organization',
      entityId: orgId,
      action: 'settings.updated',
      metadata: { updated_fields: Object.keys(patch).filter((k) => k !== 'updated_at') },
    });

    return Response.json({ success: true, organization: updated });
  } catch (error) {
    console.error('[firm/settings/patch]', error);
    return Response.json({ error: 'Unable to update firm settings.' }, { status: 500 });
  }
}
