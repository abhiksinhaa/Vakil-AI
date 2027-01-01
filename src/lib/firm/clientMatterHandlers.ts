import { canAccessFirmMatter, canAccessMatterScope } from './permissions';
import { recordFirmAuditLog } from './audit';
import { assertFirmMatterAccess, resolveFirmAccess } from './workspace';

export type FirmModuleDeps = {
  requireUser: (req: Request) => Promise<{ id: string; email?: string | null }>;
  adminDb: () => any;
};

function unauthorized() {
  return Response.json({ error: 'Authentication required.' }, { status: 401 });
}

async function authenticate(req: Request, deps: FirmModuleDeps) {
  try {
    return await deps.requireUser(req);
  } catch {
    return null;
  }
}

/* ================================ CLIENTS ================================ */

export async function handleListClients(req: Request, deps: FirmModuleDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  const search = url.searchParams.get('q')?.trim().toLowerCase() || '';
  const statusFilter = url.searchParams.get('status')?.trim().toLowerCase() || '';
  const typeFilter = url.searchParams.get('type')?.trim().toLowerCase() || '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'clients.view', {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const { data, error } = await db
      .from('clients')
      .select('*')
      .eq('org_id', orgId)
      .order('created_at', { ascending: false });
    if (error) throw error;

    const filtered = (data ?? []).filter((c: any) => {
      if (statusFilter && c.status !== statusFilter) return false;
      if (typeFilter && c.client_type !== typeFilter) return false;
      if (search) {
        const hay = `${c.full_name || ''} ${c.email || ''} ${c.phone || ''} ${c.city || ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    return Response.json({ clients: filtered });
  } catch (error) {
    console.error('[firm/clients/list]', error);
    return Response.json({ error: 'Unable to load clients.' }, { status: 500 });
  }
}

export async function handleCreateClient(req: Request, deps: FirmModuleDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
    const fullName = typeof body?.full_name === 'string' ? body.full_name.trim() : '';
    const clientType = ['individual', 'company', 'organization'].includes(String(body?.client_type || ''))
      ? String(body.client_type)
      : 'individual';
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : null;
    const phone = typeof body?.phone === 'string' ? body.phone.trim() : null;
    const confirmDuplicate = Boolean(body?.confirmDuplicate);

    if (!orgId || !fullName) {
      return Response.json({ error: 'orgId and client name are required.' }, { status: 400 });
    }

    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'clients.create');
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    // Duplicate detection check before insert unless user confirmed
    if (!confirmDuplicate) {
      const { data: existing } = await db
        .from('clients')
        .select('id, full_name, email, phone')
        .eq('org_id', orgId)
        .eq('status', 'active');

      const potentialDuplicates = (existing ?? []).filter((c: any) => {
        const nameMatch = String(c.full_name || '').trim().toLowerCase() === fullName.toLowerCase();
        const emailMatch = Boolean(email && c.email && String(c.email).toLowerCase() === email);
        const phoneMatch = Boolean(phone && c.phone && String(c.phone).replace(/\D/g, '') === phone.replace(/\D/g, ''));
        return nameMatch || emailMatch || phoneMatch;
      });

      if (potentialDuplicates.length > 0) {
        return Response.json(
          {
            duplicateDetected: true,
            duplicates: potentialDuplicates,
            error: 'A similar active client record already exists.',
          },
          { status: 409 },
        );
      }
    }

    const now = new Date().toISOString();
    const { data: client, error } = await db
      .from('clients')
      .insert({
        org_id: orgId,
        client_type: clientType,
        full_name: fullName,
        phone: phone || null,
        email: email || null,
        address: typeof body?.address === 'string' ? body.address.trim() || null : null,
        country: typeof body?.country === 'string' && body.country.trim() ? body.country.trim() : 'India',
        state: typeof body?.state === 'string' ? body.state.trim() || null : null,
        district: typeof body?.district === 'string' ? body.district.trim() || null : null,
        city: typeof body?.city === 'string' ? body.city.trim() || null : null,
        notes: typeof body?.notes === 'string' ? body.notes.trim() || null : null,
        status: 'active',
        created_by: user.id,
        created_at: now,
        updated_at: now,
      })
      .select('*')
      .single();

    if (error) throw error;

    await recordFirmAuditLog(db, {
      orgId,
      actorId: user.id,
      entityType: 'client',
      entityId: client.id,
      action: 'client.created',
      metadata: { client_type: clientType },
    });

    return Response.json({ client }, { status: 201 });
  } catch (error) {
    console.error('[firm/clients/create]', error);
    return Response.json({ error: 'Unable to create client.' }, { status: 500 });
  }
}

export async function handleGetClientDetail(req: Request, clientId: string, deps: FirmModuleDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'clients.view', {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const { data: client, error } = await db
      .from('clients')
      .select('*')
      .eq('id', clientId)
      .eq('org_id', orgId)
      .maybeSingle();
    if (error) throw error;
    if (!client) return Response.json({ error: 'Client not found.' }, { status: 404 });

    const perms = new Set(authz.access.permissions);
    const [mattersRes, docsRes, invoicesRes, mmRes, wallsRes, allMattersForScopeRes] = await Promise.all([
      perms.has('matters.view')
        ? db.from('matters').select('*').eq('org_id', orgId).eq('client_id', clientId).order('created_at', { ascending: false })
        : Promise.resolve({ data: [] }),
      perms.has('documents.view')
        ? db.from('firm_documents').select('id, file_name, mime_type, classification, matter_id, created_at').eq('org_id', orgId).eq('client_id', clientId)
        : Promise.resolve({ data: [] }),
      perms.has('billing.view')
        ? db.from('firm_invoices').select('*').eq('org_id', orgId).eq('client_id', clientId).order('created_at', { ascending: false })
        : Promise.resolve({ data: [] }),
      db.from('matter_members').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
      db.from('ethical_walls').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
      db.from('matters').select('id, access_scope, created_by, assigned_partner').eq('org_id', orgId).eq('client_id', clientId),
    ]);

    const memberSet = new Set((mmRes.data ?? []).map((r: any) => r.matter_id));
    const wallSet = new Set((wallsRes.data ?? []).map((r: any) => r.matter_id));
    const scopeMatterMap = new Map<string, any>((allMattersForScopeRes.data ?? []).map((m: any) => [m.id, m]));
    const canSeeChildMatter = (matterId: string | null | undefined) => {
      if (!matterId) return true;
      if (wallSet.has(matterId)) return false;
      const m = scopeMatterMap.get(matterId);
      if (!m) return false;
      return canAccessMatterScope({
        userId: user.id,
        matter: m,
        isExplicitMember: memberSet.has(m.id),
        isEthicallyWalled: wallSet.has(m.id),
      });
    };

    const visibleMatters = (mattersRes.data ?? []).filter((m: any) =>
      canAccessFirmMatter({
        userId: user.id,
        permissions: authz.access!.permissions,
        matter: m,
        isExplicitMember: memberSet.has(m.id),
        isEthicallyWalled: wallSet.has(m.id),
      }),
    );
    const visibleDocs = (docsRes.data ?? []).filter((d: any) => canSeeChildMatter(d.matter_id));
    const visibleInvoices = (invoicesRes.data ?? []).filter((inv: any) => canSeeChildMatter(inv.matter_id));

    return Response.json({
      client,
      matters: visibleMatters,
      documents: visibleDocs,
      invoices: visibleInvoices,
    });
  } catch (error) {
    console.error('[firm/clients/detail]', error);
    return Response.json({ error: 'Unable to load client details.' }, { status: 500 });
  }
}

export async function handleUpdateClient(req: Request, clientId: string, deps: FirmModuleDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
    if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

    const isArchiveChange = typeof body?.status === 'string';
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(
      db,
      user.id,
      orgId,
      isArchiveChange ? 'clients.archive' : 'clients.edit',
    );
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    for (const key of ['full_name', 'client_type', 'phone', 'email', 'address', 'country', 'state', 'district', 'city', 'notes', 'status']) {
      if (typeof body?.[key] === 'string') {
        patch[key] = body[key].trim() || null;
      }
    }

    const { data: updated, error } = await db
      .from('clients')
      .update(patch)
      .eq('id', clientId)
      .eq('org_id', orgId)
      .select('*')
      .maybeSingle();

    if (error) throw error;
    if (!updated) return Response.json({ error: 'Client not found.' }, { status: 404 });

    await recordFirmAuditLog(db, {
      orgId,
      actorId: user.id,
      entityType: 'client',
      entityId: clientId,
      action: isArchiveChange ? `client.status_${patch.status}` : 'client.updated',
    });

    return Response.json({ client: updated });
  } catch (error) {
    console.error('[firm/clients/update]', error);
    return Response.json({ error: 'Unable to update client.' }, { status: 500 });
  }
}

/* ================================ MATTERS ================================ */

export async function handleListMatters(req: Request, deps: FirmModuleDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  const search = url.searchParams.get('q')?.trim().toLowerCase() || '';
  const statusFilter = url.searchParams.get('status')?.trim().toLowerCase() || '';
  const areaFilter = url.searchParams.get('practiceArea')?.trim().toLowerCase() || '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'matters.view', {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const [mattersRes, clientsRes, mmRes, wallsRes] = await Promise.all([
      db.from('matters').select('*').eq('org_id', orgId).order('created_at', { ascending: false }),
      db.from('clients').select('id, full_name').eq('org_id', orgId),
      db.from('matter_members').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
      db.from('ethical_walls').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
    ]);
    if (mattersRes.error) throw mattersRes.error;

    const clientMap = new Map<string, string>((clientsRes.data ?? []).map((c: any) => [c.id, c.full_name]));
    const memberSet = new Set((mmRes.data ?? []).map((r: any) => r.matter_id));
    const wallSet = new Set((wallsRes.data ?? []).map((r: any) => r.matter_id));

    const visible = (mattersRes.data ?? [])
      .filter((m: any) =>
        canAccessFirmMatter({
          userId: user.id,
          permissions: authz.access!.permissions,
          matter: m,
          isExplicitMember: memberSet.has(m.id),
          isEthicallyWalled: wallSet.has(m.id),
        }),
      )
      .filter((m: any) => {
        if (statusFilter && String(m.status || '').toLowerCase() !== statusFilter) return false;
        if (areaFilter && String(m.practice_area || '').toLowerCase() !== areaFilter) return false;
        if (search) {
          const clientName = m.client_id ? (clientMap.get(m.client_id) || '') : '';
          const hay = `${m.title || ''} ${m.case_number || ''} ${m.opposite_party || ''} ${clientName}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .map((m: any) => ({
        ...m,
        client_name: m.client_id ? (clientMap.get(m.client_id) ?? null) : null,
      }));

    return Response.json({ matters: visible });
  } catch (error) {
    console.error('[firm/matters/list]', error);
    return Response.json({ error: 'Unable to load matters.' }, { status: 500 });
  }
}

export async function handleCreateMatter(req: Request, deps: FirmModuleDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    if (!orgId || !title) {
      return Response.json({ error: 'orgId and matter title are required.' }, { status: 400 });
    }

    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'matters.create');
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const clientId = typeof body?.client_id === 'string' && body.client_id.trim() ? body.client_id.trim() : null;
    if (clientId) {
      const { data: clientRow } = await db
        .from('clients')
        .select('id')
        .eq('id', clientId)
        .eq('org_id', orgId)
        .maybeSingle();
      if (!clientRow) {
        return Response.json({ error: 'Client not found in this organization.' }, { status: 400 });
      }
    }

    const accessScope = ['all_firm', 'assigned_only', 'restricted'].includes(String(body?.access_scope || ''))
      ? String(body.access_scope)
      : 'all_firm';
    const now = new Date().toISOString();

    const { data: matter, error } = await db
      .from('matters')
      .insert({
        user_id: user.id,
        org_id: orgId,
        created_by: user.id,
        client_id: clientId,
        title,
        reference_number: typeof body?.reference_number === 'string' ? body.reference_number.trim() || null : `MAT-${Date.now().toString().slice(-6)}`,
        practice_area: typeof body?.practice_area === 'string' ? body.practice_area.trim() || 'Civil' : 'Civil',
        case_type: typeof body?.case_type === 'string' ? body.case_type.trim() || null : null,
        court_name: typeof body?.court_name === 'string' ? body.court_name.trim() || null : null,
        country: typeof body?.country === 'string' && body.country.trim() ? body.country.trim() : 'India',
        state: typeof body?.state === 'string' ? body.state.trim() || null : null,
        district: typeof body?.district === 'string' ? body.district.trim() || null : null,
        case_number: typeof body?.case_number === 'string' ? body.case_number.trim() || null : null,
        cnr_number: typeof body?.cnr_number === 'string' ? body.cnr_number.trim() || null : null,
        filing_number: typeof body?.filing_number === 'string' ? body.filing_number.trim() || null : null,
        opposite_party: typeof body?.opposite_party === 'string' ? body.opposite_party.trim() || null : null,
        assigned_partner: typeof body?.assigned_partner === 'string' && body.assigned_partner.trim() ? body.assigned_partner.trim() : user.id,
        assigned_advocate: typeof body?.assigned_advocate === 'string' && body.assigned_advocate.trim() ? body.assigned_advocate.trim() : user.id,
        next_hearing_date: typeof body?.next_hearing_date === 'string' && body.next_hearing_date.trim() ? body.next_hearing_date.trim() : null,
        description: typeof body?.description === 'string' ? body.description.trim() || null : null,
        internal_notes: typeof body?.internal_notes === 'string' ? body.internal_notes.trim() || null : null,
        status: typeof body?.status === 'string' ? body.status.trim() || 'active' : 'active',
        access_scope: accessScope,
        created_at: now,
        updated_at: now,
      })
      .select('*')
      .single();

    if (error) throw error;

    // Assign creator cleanly to matter_members + write timeline event
    await Promise.all([
      db.from('matter_members').insert({
        org_id: orgId,
        matter_id: matter.id,
        user_id: user.id,
        access_level: 'lead_partner',
        assigned_by: user.id,
        created_at: now,
      }),
      db.from('matter_timeline_events').insert({
        org_id: orgId,
        matter_id: matter.id,
        actor_id: user.id,
        event_type: 'matter.created',
        title: 'Matter created',
        description: `Matter "${title}" created with scope ${accessScope}.`,
        created_at: now,
      }),
      recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'matter',
        entityId: matter.id,
        action: 'matter.created',
        metadata: { access_scope: accessScope, practice_area: matter.practice_area },
      }),
    ]);

    return Response.json({ matter }, { status: 201 });
  } catch (error) {
    console.error('[firm/matters/create]', error);
    return Response.json({ error: 'Unable to create matter.' }, { status: 500 });
  }
}

export async function handleGetMatterWorkspace(req: Request, matterId: string, deps: FirmModuleDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'matters.view', {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const matterCheck = await assertFirmMatterAccess(db, authz.access, matterId);
    if (!matterCheck.allowed) {
      return Response.json({ error: matterCheck.reason || 'Access denied.' }, { status: 403 });
    }

    const perms = new Set(authz.access.permissions);
    const [
      clientRes,
      timelineRes,
      docsRes,
      draftsRes,
      hearingsRes,
      tasksRes,
      membersRes,
      wallsRes,
      invoicesRes,
    ] = await Promise.all([
      matterCheck.matter.client_id
        ? db.from('clients').select('id, full_name, client_type, email, phone').eq('id', matterCheck.matter.client_id).eq('org_id', orgId).maybeSingle()
        : Promise.resolve({ data: null }),
      db.from('matter_timeline_events').select('*').eq('org_id', orgId).eq('matter_id', matterId).order('created_at', { ascending: false }),
      perms.has('documents.view')
        ? db.from('firm_documents').select('*').eq('org_id', orgId).eq('matter_id', matterId).order('created_at', { ascending: false })
        : Promise.resolve({ data: [] }),
      perms.has('drafts.view')
        ? db.from('drafts').select('id, title, draft_type, document_type, approval_status, current_version, created_by, created_at').eq('org_id', orgId).eq('matter_id', matterId).order('created_at', { ascending: false })
        : Promise.resolve({ data: [] }),
      perms.has('hearings.view')
        ? db.from('hearings').select('*').eq('org_id', orgId).eq('matter_id', matterId).order('hearing_date', { ascending: true })
        : Promise.resolve({ data: [] }),
      perms.has('tasks.view')
        ? db.from('tasks').select('*').eq('org_id', orgId).eq('matter_id', matterId).order('due_date', { ascending: true, nullsFirst: false })
        : Promise.resolve({ data: [] }),
      db.from('matter_members').select('*').eq('org_id', orgId).eq('matter_id', matterId),
      db.from('ethical_walls').select('*').eq('org_id', orgId).eq('matter_id', matterId),
      perms.has('billing.view')
        ? db.from('firm_invoices').select('*').eq('org_id', orgId).eq('matter_id', matterId).order('created_at', { ascending: false })
        : Promise.resolve({ data: [] }),
    ]);

    return Response.json({
      matter: matterCheck.matter,
      client: clientRes.data ?? null,
      timeline: timelineRes.data ?? [],
      documents: docsRes.data ?? [],
      drafts: draftsRes.data ?? [],
      hearings: hearingsRes.data ?? [],
      tasks: tasksRes.data ?? [],
      team: membersRes.data ?? [],
      ethicalWalls: wallsRes.data ?? [],
      invoices: invoicesRes.data ?? [],
    });
  } catch (error) {
    console.error('[firm/matters/detail]', error);
    return Response.json({ error: 'Unable to load matter workspace.' }, { status: 500 });
  }
}

export async function handleMutateMatter(req: Request, matterId: string, deps: FirmModuleDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
    const action = typeof body?.action === 'string' ? body.action.trim() : 'update';
    if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

    const requiredPerm =
      action === 'assign_member' || action === 'remove_member' || action === 'add_ethical_wall' || action === 'remove_ethical_wall'
        ? 'matters.assign'
        : action === 'close' || action === 'archive'
          ? 'matters.close'
          : 'matters.edit';

    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, requiredPerm);
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const matterCheck = await assertFirmMatterAccess(db, authz.access, matterId);
    if (!matterCheck.allowed) {
      return Response.json({ error: matterCheck.reason || 'Access denied.' }, { status: 403 });
    }

    const now = new Date().toISOString();

    if (action === 'assign_member') {
      const targetUserId = typeof body?.userId === 'string' ? body.userId.trim() : '';
      const accessLevel = typeof body?.accessLevel === 'string' ? body.accessLevel.trim() : 'member';
      if (!targetUserId) return Response.json({ error: 'userId is required.' }, { status: 400 });

      const { data: activeMember } = await db
        .from('organization_members')
        .select('id')
        .eq('org_id', orgId)
        .eq('user_id', targetUserId)
        .eq('status', 'active')
        .maybeSingle();
      if (!activeMember) {
        return Response.json({ error: 'User is not an active member of this firm.' }, { status: 400 });
      }

      await db.from('matter_members').upsert(
        {
          org_id: orgId,
          matter_id: matterId,
          user_id: targetUserId,
          access_level: accessLevel,
          assigned_by: user.id,
          created_at: now,
        },
        { onConflict: 'matter_id,user_id' },
      );

      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'matter',
        entityId: matterId,
        action: 'matter.member_assigned',
        metadata: { targetUserId, accessLevel },
      });
      return Response.json({ success: true });
    }

    if (action === 'remove_member') {
      const targetUserId = typeof body?.userId === 'string' ? body.userId.trim() : '';
      await db.from('matter_members').delete().eq('org_id', orgId).eq('matter_id', matterId).eq('user_id', targetUserId);
      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'matter',
        entityId: matterId,
        action: 'matter.member_removed',
        metadata: { targetUserId },
      });
      return Response.json({ success: true });
    }

    if (action === 'add_ethical_wall') {
      const targetUserId = typeof body?.userId === 'string' ? body.userId.trim() : '';
      const reason = typeof body?.reason === 'string' ? body.reason.trim() : null;
      if (!targetUserId) return Response.json({ error: 'userId is required.' }, { status: 400 });

      await db.from('ethical_walls').upsert(
        { org_id: orgId, matter_id: matterId, user_id: targetUserId, reason, created_by: user.id, created_at: now },
        { onConflict: 'matter_id,user_id' },
      );
      await db.from('matter_members').delete().eq('org_id', orgId).eq('matter_id', matterId).eq('user_id', targetUserId);
      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'ethical_wall',
        entityId: matterId,
        action: 'ethical_wall.added',
        metadata: { targetUserId },
      });
      return Response.json({ success: true });
    }

    if (action === 'remove_ethical_wall') {
      const targetUserId = typeof body?.userId === 'string' ? body.userId.trim() : '';
      await db.from('ethical_walls').delete().eq('org_id', orgId).eq('matter_id', matterId).eq('user_id', targetUserId);
      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'ethical_wall',
        entityId: matterId,
        action: 'ethical_wall.removed',
        metadata: { targetUserId },
      });
      return Response.json({ success: true });
    }

    if (action === 'add_note') {
      const noteText = typeof body?.note === 'string' ? body.note.trim() : '';
      if (!noteText) return Response.json({ error: 'Note text is required.' }, { status: 400 });
      await db.from('matter_timeline_events').insert({
        org_id: orgId,
        matter_id: matterId,
        actor_id: user.id,
        event_type: 'note',
        title: 'Internal note added',
        description: noteText,
        created_at: now,
      });
      return Response.json({ success: true });
    }

    const patch: Record<string, unknown> = { updated_at: now };
    if (action === 'close') patch.status = 'closed';
    if (action === 'archive') patch.status = 'archived';
    for (const k of ['title', 'status', 'practice_area', 'case_type', 'court_name', 'state', 'district', 'case_number', 'cnr_number', 'opposite_party', 'description', 'internal_notes', 'access_scope']) {
      if (typeof body?.[k] === 'string') patch[k] = body[k].trim() || null;
    }

    const { data: updated, error } = await db
      .from('matters')
      .update(patch)
      .eq('id', matterId)
      .eq('org_id', orgId)
      .select('*')
      .single();
    if (error) throw error;

    await recordFirmAuditLog(db, {
      orgId,
      actorId: user.id,
      entityType: 'matter',
      entityId: matterId,
      action: 'matter.updated',
    });

    return Response.json({ matter: updated });
  } catch (error) {
    console.error('[firm/matters/mutate]', error);
    return Response.json({ error: 'Unable to update matter.' }, { status: 500 });
  }
}
