import { getIstDateKey } from '../plans';
import { recordFirmAuditLog } from './audit';
import { canAccessMatterScope } from './permissions';
import { assertFirmMatterAccess, resolveFirmAccess } from './workspace';

export type FirmScheduleDeps = {
  requireUser: (req: Request) => Promise<{ id: string; email?: string | null }>;
  adminDb: () => any;
};

function unauthorized() {
  return Response.json({ error: 'Authentication required.' }, { status: 401 });
}

async function authenticate(req: Request, deps: FirmScheduleDeps) {
  try {
    return await deps.requireUser(req);
  } catch {
    return null;
  }
}

/* ================================ HEARINGS ================================ */

export async function handleListFirmHearings(req: Request, deps: FirmScheduleDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'hearings.view', {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const [hearingsRes, mattersRes, mmRes, wallsRes] = await Promise.all([
      db.from('hearings').select('*').eq('org_id', orgId).order('hearing_date', { ascending: true }),
      db.from('matters').select('id, title, access_scope, created_by, assigned_partner, court_name').eq('org_id', orgId),
      db.from('matter_members').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
      db.from('ethical_walls').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
    ]);
    if (hearingsRes.error) throw hearingsRes.error;

    const matterMap = new Map<string, any>((mattersRes.data ?? []).map((m: any) => [m.id, m]));
    const memberSet = new Set((mmRes.data ?? []).map((r: any) => r.matter_id));
    const wallSet = new Set((wallsRes.data ?? []).map((r: any) => r.matter_id));

    const visible = (hearingsRes.data ?? [])
      .filter((h: any) => {
        if (!h.matter_id) return true;
        if (wallSet.has(h.matter_id)) return false;
        const m = matterMap.get(h.matter_id);
        if (!m) return false;
        return canAccessMatterScope({
          userId: user.id,
          matter: m,
          isExplicitMember: memberSet.has(m.id),
          isEthicallyWalled: wallSet.has(m.id),
        });
      })
      .map((h: any) => ({
        ...h,
        matter_title: h.matter_id ? (matterMap.get(h.matter_id)?.title ?? null) : null,
      }));

    return Response.json({
      hearings: visible,
      todayIst: getIstDateKey(),
      timezone: 'Asia/Kolkata',
    });
  } catch (error) {
    console.error('[firm/hearings/list]', error);
    return Response.json({ error: 'Unable to load firm hearings.' }, { status: 500 });
  }
}

export async function handleMutateFirmHearing(req: Request, deps: FirmScheduleDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
    const action = typeof body?.action === 'string' ? body.action.trim() : 'create';
    if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

    const requiredPerm =
      action === 'delete'
        ? 'hearings.delete'
        : action === 'update'
          ? 'hearings.edit'
          : 'hearings.create';

    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, requiredPerm);
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const now = new Date().toISOString();

    if (action === 'create') {
      const hearingDate = typeof body?.hearing_date === 'string' ? body.hearing_date.trim() : '';
      const matterId = typeof body?.matter_id === 'string' && body.matter_id.trim() ? body.matter_id.trim() : null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(hearingDate)) {
        return Response.json({ error: 'Valid YYYY-MM-DD hearing date is required.' }, { status: 400 });
      }
      if (matterId) {
        const mCheck = await assertFirmMatterAccess(db, authz.access, matterId, {
          requireMatterViewPermission: false,
        });
        if (!mCheck.allowed) return Response.json({ error: mCheck.reason || 'Access denied.' }, { status: 403 });
      }

      const { data: hearing, error } = await db
        .from('hearings')
        .insert({
          user_id: user.id,
          org_id: orgId,
          created_by: user.id,
          matter_id: matterId,
          hearing_date: hearingDate,
          hearing_time: typeof body?.hearing_time === 'string' ? body.hearing_time.trim() || null : null,
          court_name: typeof body?.court_name === 'string' ? body.court_name.trim() || null : null,
          purpose: typeof body?.purpose === 'string' ? body.purpose.trim() || null : null,
          assigned_advocate: typeof body?.assigned_advocate === 'string' && body.assigned_advocate.trim() ? body.assigned_advocate.trim() : user.id,
          status: ['tentative', 'confirmed', 'completed', 'cancelled'].includes(String(body?.status || ''))
            ? String(body.status)
            : 'confirmed',
          notes: typeof body?.notes === 'string' ? body.notes.trim() || null : null,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();
      if (error) throw error;

      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'hearing',
        entityId: hearing.id,
        action: 'hearing.scheduled',
        metadata: { hearingDate, matterId },
      });
      return Response.json({ hearing }, { status: 201 });
    }

    const hearingId = typeof body?.hearingId === 'string' ? body.hearingId.trim() : '';
    if (!hearingId) return Response.json({ error: 'hearingId is required.' }, { status: 400 });

    const { data: existingHearing, error: hLoadErr } = await db
      .from('hearings')
      .select('id, matter_id, org_id')
      .eq('id', hearingId)
      .eq('org_id', orgId)
      .maybeSingle();
    if (hLoadErr) throw hLoadErr;
    if (!existingHearing) return Response.json({ error: 'Hearing not found.' }, { status: 404 });

    if (existingHearing.matter_id) {
      const mCheck = await assertFirmMatterAccess(db, authz.access, existingHearing.matter_id, {
        requireMatterViewPermission: false,
      });
      if (!mCheck.allowed) return Response.json({ error: mCheck.reason || 'Access denied.' }, { status: 403 });
    }

    if (action === 'delete') {
      await db.from('hearings').delete().eq('id', hearingId).eq('org_id', orgId);
      await recordFirmAuditLog(db, { orgId, actorId: user.id, entityType: 'hearing', entityId: hearingId, action: 'hearing.deleted' });
      return Response.json({ success: true });
    }

    const patch: Record<string, unknown> = { updated_at: now };
    if (typeof body?.matter_id === 'string') {
      const nextMatterId = body.matter_id.trim() || null;
      if (nextMatterId && nextMatterId !== existingHearing.matter_id) {
        const nextCheck = await assertFirmMatterAccess(db, authz.access, nextMatterId, {
          requireMatterViewPermission: false,
        });
        if (!nextCheck.allowed) return Response.json({ error: nextCheck.reason || 'Access denied.' }, { status: 403 });
      }
      patch.matter_id = nextMatterId;
    }
    for (const key of ['hearing_date', 'hearing_time', 'court_name', 'purpose', 'assigned_advocate', 'status', 'notes', 'outcome_notes']) {
      if (typeof body?.[key] === 'string') patch[key] = body[key].trim() || null;
    }

    const { data: updated, error: uErr } = await db
      .from('hearings')
      .update(patch)
      .eq('id', hearingId)
      .eq('org_id', orgId)
      .select('*')
      .maybeSingle();
    if (uErr) throw uErr;
    if (!updated) return Response.json({ error: 'Hearing not found.' }, { status: 404 });

    await recordFirmAuditLog(db, {
      orgId,
      actorId: user.id,
      entityType: 'hearing',
      entityId: hearingId,
      action: 'hearing.updated',
    });

    return Response.json({ hearing: updated });
  } catch (error) {
    console.error('[firm/hearings/mutate]', error);
    return Response.json({ error: 'Unable to save hearing.' }, { status: 500 });
  }
}

/* ================================= TASKS ================================= */

export async function handleListFirmTasks(req: Request, deps: FirmScheduleDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'tasks.view', {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const [tasksRes, mattersRes, mmRes, wallsRes] = await Promise.all([
      db.from('tasks').select('*').eq('org_id', orgId).order('due_date', { ascending: true, nullsFirst: false }),
      db.from('matters').select('id, title, access_scope, created_by, assigned_partner').eq('org_id', orgId),
      db.from('matter_members').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
      db.from('ethical_walls').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
    ]);
    if (tasksRes.error) throw tasksRes.error;

    const matterMap = new Map<string, any>((mattersRes.data ?? []).map((m: any) => [m.id, m]));
    const memberSet = new Set((mmRes.data ?? []).map((r: any) => r.matter_id));
    const wallSet = new Set((wallsRes.data ?? []).map((r: any) => r.matter_id));

    const visible = (tasksRes.data ?? [])
      .filter((t: any) => {
        if (!t.matter_id) return true;
        if (wallSet.has(t.matter_id)) return false;
        const m = matterMap.get(t.matter_id);
        if (!m) return false;
        return canAccessMatterScope({
          userId: user.id,
          matter: m,
          isExplicitMember: memberSet.has(m.id),
          isEthicallyWalled: wallSet.has(m.id),
        });
      })
      .map((t: any) => ({
        ...t,
        matter_title: t.matter_id ? (matterMap.get(t.matter_id)?.title ?? null) : null,
      }));

    return Response.json({ tasks: visible, todayIst: getIstDateKey() });
  } catch (error) {
    console.error('[firm/tasks/list]', error);
    return Response.json({ error: 'Unable to load firm tasks.' }, { status: 500 });
  }
}

export async function handleMutateFirmTask(req: Request, deps: FirmScheduleDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
    const action = typeof body?.action === 'string' ? body.action.trim() : 'create';
    if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

    const requiredPerm =
      action === 'delete'
        ? 'tasks.delete'
        : action === 'assign'
          ? 'tasks.assign'
          : action === 'update'
            ? 'tasks.edit'
            : 'tasks.create';

    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, requiredPerm);
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const now = new Date().toISOString();

    if (action === 'create') {
      const title = typeof body?.title === 'string' ? body.title.trim() : '';
      const matterId = typeof body?.matter_id === 'string' && body.matter_id.trim() ? body.matter_id.trim() : null;
      if (!title) return Response.json({ error: 'Task title is required.' }, { status: 400 });

      if (matterId) {
        const mCheck = await assertFirmMatterAccess(db, authz.access, matterId, {
          requireMatterViewPermission: false,
        });
        if (!mCheck.allowed) return Response.json({ error: mCheck.reason || 'Access denied.' }, { status: 403 });
      }

      const { data: task, error } = await db
        .from('tasks')
        .insert({
          user_id: user.id,
          org_id: orgId,
          created_by: user.id,
          matter_id: matterId,
          title,
          description: typeof body?.description === 'string' ? body.description.trim() || null : null,
          assigned_to: typeof body?.assigned_to === 'string' && body.assigned_to.trim() ? body.assigned_to.trim() : user.id,
          due_date: typeof body?.due_date === 'string' && body.due_date.trim() ? body.due_date.trim() : null,
          priority: ['normal', 'high'].includes(String(body?.priority || '')) ? String(body.priority) : 'normal',
          status: ['pending', 'in_progress', 'completed', 'blocked'].includes(String(body?.status || ''))
            ? String(body.status)
            : 'pending',
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();
      if (error) throw error;

      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'task',
        entityId: task.id,
        action: 'task.created',
      });
      return Response.json({ task }, { status: 201 });
    }

    const taskId = typeof body?.taskId === 'string' ? body.taskId.trim() : '';
    if (!taskId) return Response.json({ error: 'taskId is required.' }, { status: 400 });

    const { data: existingTask, error: tLoadErr } = await db
      .from('tasks')
      .select('id, matter_id, org_id')
      .eq('id', taskId)
      .eq('org_id', orgId)
      .maybeSingle();
    if (tLoadErr) throw tLoadErr;
    if (!existingTask) return Response.json({ error: 'Task not found.' }, { status: 404 });

    if (existingTask.matter_id) {
      const mCheck = await assertFirmMatterAccess(db, authz.access, existingTask.matter_id, {
        requireMatterViewPermission: false,
      });
      if (!mCheck.allowed) return Response.json({ error: mCheck.reason || 'Access denied.' }, { status: 403 });
    }

    if (action === 'delete') {
      await db.from('tasks').delete().eq('id', taskId).eq('org_id', orgId);
      await recordFirmAuditLog(db, { orgId, actorId: user.id, entityType: 'task', entityId: taskId, action: 'task.deleted' });
      return Response.json({ success: true });
    }

    const patch: Record<string, unknown> = { updated_at: now };
    if (typeof body?.matter_id === 'string') {
      const nextMatterId = body.matter_id.trim() || null;
      if (nextMatterId && nextMatterId !== existingTask.matter_id) {
        const nextCheck = await assertFirmMatterAccess(db, authz.access, nextMatterId, {
          requireMatterViewPermission: false,
        });
        if (!nextCheck.allowed) return Response.json({ error: nextCheck.reason || 'Access denied.' }, { status: 403 });
      }
      patch.matter_id = nextMatterId;
    }
    for (const key of ['title', 'description', 'assigned_to', 'due_date', 'priority', 'status']) {
      if (typeof body?.[key] === 'string') patch[key] = body[key].trim() || null;
    }

    const { data: updated, error: uErr } = await db
      .from('tasks')
      .update(patch)
      .eq('id', taskId)
      .eq('org_id', orgId)
      .select('*')
      .maybeSingle();
    if (uErr) throw uErr;
    if (!updated) return Response.json({ error: 'Task not found.' }, { status: 404 });

    await recordFirmAuditLog(db, {
      orgId,
      actorId: user.id,
      entityType: 'task',
      entityId: taskId,
      action: 'task.updated',
    });

    return Response.json({ task: updated });
  } catch (error) {
    console.error('[firm/tasks/mutate]', error);
    return Response.json({ error: 'Unable to update task.' }, { status: 500 });
  }
}
