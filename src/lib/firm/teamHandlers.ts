import { createHash, randomBytes } from 'node:crypto';
import { recordFirmAuditLog } from './audit';
import { FIRM_PERMISSIONS, isValidFirmPermission } from './permissions';
import {
  FIRM_BASE_MONTHLY_PAISE,
  FIRM_EXTRA_SEAT_MONTHLY_PAISE,
  FIRM_INCLUDED_SEATS,
  FIRM_POOLED_DRAFTS_LIMIT,
  calculateFirmMonthlyPricing,
} from './pricing';
import { resolveFirmAccess } from './workspace';

function computeCurrentMonthlyPeriodStart(planStartedAt?: string | null, now = new Date()): Date {
  const anchor = planStartedAt ? new Date(planStartedAt) : null;
  if (!anchor || Number.isNaN(anchor.getTime()) || anchor > now) {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  }
  let monthOffset =
    (now.getUTCFullYear() - anchor.getUTCFullYear()) * 12 +
    (now.getUTCMonth() - anchor.getUTCMonth());
  const addMonths = (base: Date, months: number) => {
    const d = new Date(base.getTime());
    d.setUTCMonth(d.getUTCMonth() + months);
    return d;
  };
  let periodStart = addMonths(anchor, monthOffset);
  if (periodStart > now) {
    monthOffset -= 1;
    periodStart = addMonths(anchor, monthOffset);
  }
  return periodStart;
}

export type TeamHandlerDeps = {
  requireUser: (req: Request) => Promise<{ id: string; email?: string | null }>;
  adminDb: () => any;
  baseUrl?: string;
};

function unauthorized() {
  return Response.json({ error: 'Authentication required.' }, { status: 401 });
}

async function authenticate(req: Request, deps: TeamHandlerDeps) {
  try {
    return await deps.requireUser(req);
  } catch {
    return null;
  }
}

function getOrgIdFromUrl(req: Request): string {
  const url = new URL(req.url);
  return url.searchParams.get('orgId')?.trim() || '';
}

function extractBearerUserEmail(userMap: Map<string, string>, userId: string | null) {
  if (!userId) return null;
  return userMap.get(userId) ?? null;
}

/**
 * GET /api/firm/team?orgId=...
 * Lists active/suspended members, pending token invitations, roles + permissions, and seat counts.
 */
export async function handleGetFirmTeam(req: Request, deps: TeamHandlerDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  const orgId = getOrgIdFromUrl(req);
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'firm.members.view', {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const [{ data: members, error: mErr }, { data: roles, error: rErr }, { data: rolePerms, error: pErr }, { data: invitations, error: iErr }] =
      await Promise.all([
        db
          .from('organization_members')
          .select('id, org_id, user_id, invited_email, role, role_id, designation, status, joined_at, suspended_at, created_at')
          .eq('org_id', orgId)
          .order('created_at', { ascending: true }),
        db
          .from('organization_roles')
          .select('id, org_id, slug, name, description, is_system, is_default, hierarchy_rank')
          .eq('org_id', orgId)
          .order('hierarchy_rank', { ascending: true }),
        db
          .from('organization_role_permissions')
          .select('role_id, permission_key')
          .eq('org_id', orgId),
        db
          .from('organization_invitations')
          .select('id, org_id, email, role_id, role_slug, status, expires_at, accepted_at, revoked_at, created_at')
          .eq('org_id', orgId)
          .order('created_at', { ascending: false }),
      ]);

    if (mErr) throw mErr;
    if (rErr) throw rErr;
    if (pErr) throw pErr;
    if (iErr) throw iErr;

    const userIds = Array.from(
      new Set((members ?? []).map((m: any) => m.user_id).filter(Boolean)),
    ) as string[];
    const userInfoMap = new Map<string, { full_name: string | null; email: string | null }>();
    if (userIds.length > 0) {
      const { data: profilesData } = await db
        .from('profiles')
        .select('id, full_name, email')
        .in('id', userIds);
      for (const prof of profilesData ?? []) {
        userInfoMap.set(prof.id, { full_name: prof.full_name ?? null, email: prof.email ?? null });
      }
    }

    const permsByRole = new Map<string, string[]>();
    for (const rp of rolePerms ?? []) {
      const arr = permsByRole.get(rp.role_id) ?? [];
      arr.push(rp.permission_key);
      permsByRole.set(rp.role_id, arr);
    }

    const rolesWithPerms = (roles ?? []).map((r: any) => ({
      ...r,
      permissions: permsByRole.get(r.id) ?? [],
    }));
    const roleMap = new Map<string, any>(rolesWithPerms.map((r: any) => [r.id, r]));

    const enrichedMembers = (members ?? []).map((m: any) => {
      const info = m.user_id ? userInfoMap.get(m.user_id) : null;
      const roleObj = m.role_id ? roleMap.get(m.role_id) : null;
      return {
        ...m,
        isOwner: m.user_id === authz.access!.organization.owner_id,
        displayName: info?.full_name || m.invited_email || info?.email || 'Team Member',
        displayEmail: m.invited_email || info?.email || extractBearerUserEmail(new Map([[user.id, user.email || '']]), m.user_id),
        roleName: roleObj?.name || m.role || 'Member',
        roleSlug: roleObj?.slug || m.role || 'associate_advocate',
      };
    });

    const now = new Date();
    const activeMembers = enrichedMembers.filter((m: any) => m.status === 'active');
    const ownerIncluded = activeMembers.some((m: any) => m.user_id === authz.access!.organization.owner_id);
    const activeSeatsUsed = Math.max(1, activeMembers.length + (ownerIncluded ? 0 : 1));
    const isInviteExpired = (inv: any) =>
      inv.status === 'expired' ||
      (inv.status === 'pending' && Boolean(inv.expires_at) && new Date(inv.expires_at) <= now);
    const normalizedInvitations = (invitations ?? []).map((inv: any) => {
      const expired = isInviteExpired(inv);
      return {
        ...inv,
        status: expired && inv.status === 'pending' ? 'expired' : inv.status,
        isExpired: expired,
      };
    });
    const pendingInvitesCount = normalizedInvitations.filter(
      (inv: any) => inv.status === 'pending' && !inv.isExpired,
    ).length;
    const seatsTotal = Number(authz.access.organization.seats_total ?? FIRM_INCLUDED_SEATS);
    const draftsLimit = Number(authz.access.organization.drafts_limit ?? FIRM_POOLED_DRAFTS_LIMIT);

    // Individual draft usage tracking alongside the organization-wide pooled quota
    const periodStartIso = computeCurrentMonthlyPeriodStart(
      authz.access.organization.plan_started_at,
      now,
    ).toISOString();
    const perMemberUsage = new Map<string, number>();
    let orgDraftsUsed = 0;

    try {
      const resvRes = await db
        .from('firm_draft_reservations')
        .select('user_id, status, expires_at, period_start')
        .eq('org_id', orgId)
        .gte('period_start', periodStartIso);
      if (!resvRes?.error && Array.isArray(resvRes?.data)) {
        for (const r of resvRes.data) {
          const isCounted =
            r.status === 'committed' ||
            (r.status === 'reserved' && r.expires_at && new Date(r.expires_at) > now);
          if (!isCounted) continue;
          orgDraftsUsed += 1;
          if (r.user_id) {
            perMemberUsage.set(r.user_id, (perMemberUsage.get(r.user_id) ?? 0) + 1);
          }
        }
      }
    } catch {
      // Optional ledger query — keep team listing available even if table is unavailable in mocks/legacy DBs
    }

    const membersWithUsage = enrichedMembers.map((m: any) => ({
      ...m,
      draftsUsedThisPeriod: m.user_id ? (perMemberUsage.get(m.user_id) ?? 0) : 0,
    }));

    return Response.json({
      organization: {
        id: authz.access.organization.id,
        name: authz.access.organization.name,
        ownerId: authz.access.organization.owner_id,
        seatsTotal,
        seatsUsed: activeSeatsUsed,
        pendingInvites: pendingInvitesCount,
        includedSeats: FIRM_INCLUDED_SEATS,
        baseAmountPaise: FIRM_BASE_MONTHLY_PAISE,
        extraSeatMonthlyPaise: FIRM_EXTRA_SEAT_MONTHLY_PAISE,
        draftsLimit,
        draftsUsed: orgDraftsUsed,
        monthlyPricing: calculateFirmMonthlyPricing(Math.max(seatsTotal, activeSeatsUsed)),
        activeMemberPricing: calculateFirmMonthlyPricing(activeSeatsUsed),
      },
      members: membersWithUsage,
      roles: rolesWithPerms,
      invitations: normalizedInvitations,
      allPermissions: FIRM_PERMISSIONS,
    });
  } catch (error) {
    console.error('[firm/team/get]', error);
    return Response.json({ error: 'Unable to load firm team.' }, { status: 500 });
  }
}

/**
 * POST /api/firm/team
 * Supports actions:
 * - invite: creates secure token invitation (with 7-day expiry)
 * - resend_invite: issues a fresh token & expiry for a pending invitation
 * - revoke_invite: revokes a pending invitation
 * - change_role: changes a member's role (users cannot self-escalate or alter owner role)
 * - suspend / reactivate / remove: updates member status safely
 * - create_role / update_role_permissions: custom RBAC roles & permission matrix
 */
export async function handleMutateFirmTeam(req: Request, deps: TeamHandlerDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
    const action = typeof body?.action === 'string' ? body.action.trim() : '';
    if (!orgId || !action) {
      return Response.json({ error: 'orgId and action are required.' }, { status: 400 });
    }

    const db = deps.adminDb();
    const requiredPerm = action === 'create_role' || action === 'update_role_permissions'
      ? 'firm.roles.manage'
      : 'firm.members.manage';

    const authz = await resolveFirmAccess(db, user.id, orgId, requiredPerm, {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const now = new Date();
    const nowIso = now.toISOString();

    if (action === 'invite') {
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      const roleId = typeof body?.roleId === 'string' ? body.roleId.trim() : '';
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return Response.json({ error: 'A valid email address is required.' }, { status: 400 });
      }

      const { data: roleRow } = await db
        .from('organization_roles')
        .select('id, slug, name')
        .eq('org_id', orgId)
        .eq('id', roleId)
        .maybeSingle();

      if (!roleRow) {
        return Response.json({ error: 'Selected role was not found in this organization.' }, { status: 400 });
      }
      if (roleRow.slug === 'firm_owner' && !authz.access.isOwner) {
        return Response.json({ error: 'Only the Firm Owner can invite another Firm Owner.' }, { status: 403 });
      }

      // Clear any expired pending invite rows for this email so they do not block re-inviting or occupy seats
      await db
        .from('organization_invitations')
        .update({ status: 'expired' })
        .eq('org_id', orgId)
        .eq('email', email)
        .eq('status', 'pending')
        .lte('expires_at', nowIso);

      // Enforce seat count (active members + unexpired pending invitations only)
      const [{ count: activeCount }, { count: pendingCount }] = await Promise.all([
        db
          .from('organization_members')
          .select('id', { count: 'exact', head: true })
          .eq('org_id', orgId)
          .eq('status', 'active'),
        db
          .from('organization_invitations')
          .select('id', { count: 'exact', head: true })
          .eq('org_id', orgId)
          .eq('status', 'pending')
          .gt('expires_at', nowIso),
      ]);
      const seatsTotal = Number(authz.access.organization.seats_total ?? FIRM_INCLUDED_SEATS);
      if ((activeCount ?? 0) + (pendingCount ?? 0) >= seatsTotal) {
        return Response.json(
          { error: `All ${seatsTotal} seats are occupied or pending. Upgrade seats in Firm Billing.` },
          { status: 409 },
        );
      }

      const rawToken = randomBytes(24).toString('hex');
      const tokenHash = createHash('sha256').update(rawToken, 'utf8').digest('hex');
      const expiresAt = new Date(now.getTime() + 7 * 86400_000).toISOString();

      const { data: inv, error: invErr } = await db
        .from('organization_invitations')
        .insert({
          org_id: orgId,
          email,
          role_id: roleRow.id,
          role_slug: roleRow.slug,
          token_hash: tokenHash,
          expires_at: expiresAt,
          invited_by: user.id,
          status: 'pending',
          created_at: nowIso,
        })
        .select('id, email, role_slug, expires_at, status, created_at')
        .single();

      if (invErr) {
        if (invErr.code === '23505') {
          return Response.json(
            { error: 'An active pending invitation already exists for this email.' },
            { status: 409 },
          );
        }
        throw invErr;
      }

      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'organization_invitation',
        entityId: inv.id,
        action: 'invitation.created',
        metadata: { email, role_slug: roleRow.slug },
      });

      const baseUrl = deps.baseUrl || process.env.NEXT_PUBLIC_SITE_URL || 'https://draftee.in';
      const inviteUrl = `${baseUrl.replace(/\/$/, '')}/firm/join?token=${rawToken}`;

      return Response.json({
        success: true,
        invitation: inv,
        inviteUrl,
      });
    }

    if (action === 'resend_invite') {
      const invitationId = typeof body?.invitationId === 'string' ? body.invitationId.trim() : '';
      if (!invitationId) return Response.json({ error: 'invitationId is required.' }, { status: 400 });

      const { data: existingInv, error: existingErr } = await db
        .from('organization_invitations')
        .select('id, email, role_slug, expires_at, status')
        .eq('id', invitationId)
        .eq('org_id', orgId)
        .in('status', ['pending', 'expired'])
        .maybeSingle();

      if (existingErr) throw existingErr;
      if (!existingInv) {
        return Response.json({ error: 'Pending invitation not found.' }, { status: 404 });
      }

      const wasExpired =
        existingInv.status === 'expired' ||
        (existingInv.expires_at ? new Date(existingInv.expires_at) <= now : true);

      // Re-activating an expired invitation reserves a seat again, so enforce seat limit first
      if (wasExpired) {
        const [{ count: activeCount }, { count: pendingCount }] = await Promise.all([
          db
            .from('organization_members')
            .select('id', { count: 'exact', head: true })
            .eq('org_id', orgId)
            .eq('status', 'active'),
          db
            .from('organization_invitations')
            .select('id', { count: 'exact', head: true })
            .eq('org_id', orgId)
            .eq('status', 'pending')
            .gt('expires_at', nowIso),
        ]);
        const seatsTotal = Number(authz.access.organization.seats_total ?? FIRM_INCLUDED_SEATS);
        if ((activeCount ?? 0) + (pendingCount ?? 0) >= seatsTotal) {
          return Response.json(
            { error: `All ${seatsTotal} seats are occupied or pending. Upgrade seats before resending this expired invite.` },
            { status: 409 },
          );
        }
      }

      const rawToken = randomBytes(24).toString('hex');
      const tokenHash = createHash('sha256').update(rawToken, 'utf8').digest('hex');
      const expiresAt = new Date(now.getTime() + 7 * 86400_000).toISOString();

      const { data: updated, error: updErr } = await db
        .from('organization_invitations')
        .update({ token_hash: tokenHash, expires_at: expiresAt, status: 'pending', revoked_at: null })
        .eq('id', invitationId)
        .eq('org_id', orgId)
        .in('status', ['pending', 'expired'])
        .select('id, email, role_slug, expires_at, status')
        .maybeSingle();

      if (updErr) throw updErr;
      if (!updated) {
        return Response.json({ error: 'Pending invitation not found.' }, { status: 404 });
      }

      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'organization_invitation',
        entityId: updated.id,
        action: 'invitation.resent',
      });

      const baseUrl = deps.baseUrl || process.env.NEXT_PUBLIC_SITE_URL || 'https://draftee.in';
      return Response.json({
        success: true,
        invitation: updated,
        inviteUrl: `${baseUrl.replace(/\/$/, '')}/firm/join?token=${rawToken}`,
      });
    }

    if (action === 'revoke_invite') {
      const invitationId = typeof body?.invitationId === 'string' ? body.invitationId.trim() : '';
      if (!invitationId) return Response.json({ error: 'invitationId is required.' }, { status: 400 });

      const { data: revoked, error: revErr } = await db
        .from('organization_invitations')
        .update({ status: 'revoked', revoked_at: nowIso })
        .eq('id', invitationId)
        .eq('org_id', orgId)
        .in('status', ['pending', 'expired'])
        .select('id, status')
        .maybeSingle();

      if (revErr) throw revErr;
      if (!revoked) {
        return Response.json({ error: 'Pending invitation not found.' }, { status: 404 });
      }

      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'organization_invitation',
        entityId: revoked.id,
        action: 'invitation.revoked',
      });

      return Response.json({ success: true });
    }

    if (action === 'change_role' || action === 'suspend' || action === 'reactivate' || action === 'remove') {
      const memberId = typeof body?.memberId === 'string' ? body.memberId.trim() : '';
      if (!memberId) return Response.json({ error: 'memberId is required.' }, { status: 400 });

      const { data: targetMember, error: tmErr } = await db
        .from('organization_members')
        .select('id, user_id, org_id, role, role_id, status')
        .eq('id', memberId)
        .eq('org_id', orgId)
        .maybeSingle();

      if (tmErr) throw tmErr;
      if (!targetMember) {
        return Response.json({ error: 'Team member not found.' }, { status: 404 });
      }
      if (targetMember.user_id === user.id) {
        return Response.json({ error: 'You cannot change your own role or membership status.' }, { status: 403 });
      }
      if (targetMember.user_id === authz.access.organization.owner_id) {
        return Response.json({ error: 'Firm Owner membership cannot be modified or removed.' }, { status: 403 });
      }

      if (action === 'change_role') {
        const newRoleId = typeof body?.roleId === 'string' ? body.roleId.trim() : '';
        const { data: newRole } = await db
          .from('organization_roles')
          .select('id, slug, name')
          .eq('id', newRoleId)
          .eq('org_id', orgId)
          .maybeSingle();
        if (!newRole) {
          return Response.json({ error: 'Target role not found.' }, { status: 400 });
        }
        if (newRole.slug === 'firm_owner' && !authz.access.isOwner) {
          return Response.json({ error: 'Only the Firm Owner can assign the Firm Owner role.' }, { status: 403 });
        }

        const { error: uErr } = await db
          .from('organization_members')
          .update({ role_id: newRole.id, role: newRole.slug, updated_at: nowIso })
          .eq('id', memberId)
          .eq('org_id', orgId);
        if (uErr) throw uErr;

        await recordFirmAuditLog(db, {
          orgId,
          actorId: user.id,
          entityType: 'organization_member',
          entityId: memberId,
          action: 'member.role_changed',
          metadata: { role_slug: newRole.slug },
        });
        return Response.json({ success: true });
      }

      if (action === 'reactivate') {
        if (targetMember.status !== 'suspended') {
          return Response.json({ error: 'Only suspended members can be reactivated.' }, { status: 400 });
        }

        if (typeof db.rpc === 'function') {
          const { error: rpcErr } = await db.rpc('reactivate_firm_member', {
            p_org_id: orgId,
            p_member_id: memberId,
            p_actor_id: user.id,
          });
          if (!rpcErr) {
            return Response.json({ success: true });
          }
          const rpcMsg = String(rpcErr.message || '');
          if (rpcMsg.includes('firm_seat_limit_reached')) {
            return Response.json(
              { error: 'Seat limit reached. Upgrade seats before reactivating this member.' },
              { status: 409 },
            );
          }
          if (rpcMsg.includes('member_not_suspended')) {
            return Response.json({ error: 'Only suspended members can be reactivated.' }, { status: 400 });
          }
          if (rpcMsg.includes('cannot_modify_owner') || rpcMsg.includes('firm_inactive')) {
            return Response.json({ error: 'Cannot reactivate this member right now.' }, { status: 403 });
          }
          if (rpcErr.code !== '42883' && rpcErr.code !== 'PGRST202') {
            throw rpcErr;
          }
        }

        // Non-RPC fallback seat limit enforcement (pre-migration safety, ignores expired pending invites)
        const [{ count: activeCount }, { count: pendingCount }] = await Promise.all([
          db
            .from('organization_members')
            .select('id', { count: 'exact', head: true })
            .eq('org_id', orgId)
            .eq('status', 'active'),
          db
            .from('organization_invitations')
            .select('id', { count: 'exact', head: true })
            .eq('org_id', orgId)
            .eq('status', 'pending')
            .gt('expires_at', nowIso),
        ]);
        const seatsTotal = Number(authz.access.organization.seats_total ?? FIRM_INCLUDED_SEATS);
        if ((activeCount ?? 0) + (pendingCount ?? 0) >= seatsTotal) {
          return Response.json(
            { error: `Seat limit (${seatsTotal}) reached. Upgrade seats before reactivating this member.` },
            { status: 409 },
          );
        }

        const { error: rErr } = await db
          .from('organization_members')
          .update({ status: 'active', suspended_at: null, updated_at: nowIso })
          .eq('id', memberId)
          .eq('org_id', orgId);
        if (rErr) throw rErr;

        await recordFirmAuditLog(db, {
          orgId,
          actorId: user.id,
          entityType: 'organization_member',
          entityId: memberId,
          action: 'member.active',
        });
        return Response.json({ success: true });
      }

      const nextStatus = action === 'suspend' ? 'suspended' : 'removed';
      const patch: Record<string, unknown> = { status: nextStatus, updated_at: nowIso };
      if (action === 'suspend') patch.suspended_at = nowIso;
      if (action === 'remove') patch.removed_at = nowIso;

      const { error: sErr } = await db
        .from('organization_members')
        .update(patch)
        .eq('id', memberId)
        .eq('org_id', orgId);
      if (sErr) throw sErr;

      // Clear active_org_id pointer safely; only clear legacy profiles.org_id if it matches this org
      // and leave Personal profiles.plan/expiry untouched.
      if (targetMember.user_id) {
        await db
          .from('profiles')
          .update({ active_org_id: null, updated_at: nowIso })
          .eq('id', targetMember.user_id)
          .eq('active_org_id', orgId);
        await db
          .from('profiles')
          .update({ org_id: null, updated_at: nowIso })
          .eq('id', targetMember.user_id)
          .eq('org_id', orgId);
      }

      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'organization_member',
        entityId: memberId,
        action: `member.${nextStatus}`,
      });
      return Response.json({ success: true });
    }

    if (action === 'create_role') {
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      const description = typeof body?.description === 'string' ? body.description.trim() : '';
      const permissions = Array.isArray(body?.permissions)
        ? body.permissions.filter((p: unknown): p is string => typeof p === 'string' && isValidFirmPermission(p))
        : [];
      if (name.length < 2 || name.length > 60) {
        return Response.json({ error: 'Role name must be between 2 and 60 characters.' }, { status: 400 });
      }
      const slug = `custom_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}_${Math.random().toString(36).slice(2, 6)}`;

      const { data: role, error: roleErr } = await db
        .from('organization_roles')
        .insert({
          org_id: orgId,
          slug,
          name,
          description: description || null,
          is_system: false,
          is_default: false,
          hierarchy_rank: 55,
          created_at: nowIso,
          updated_at: nowIso,
        })
        .select('id, slug, name')
        .single();
      if (roleErr) throw roleErr;

      if (permissions.length > 0) {
        await db.from('organization_role_permissions').insert(
          permissions.map((permission_key: string) => ({
            role_id: role.id,
            org_id: orgId,
            permission_key,
          })),
        );
      }

      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'organization_role',
        entityId: role.id,
        action: 'role.created',
        metadata: { name, permission_count: permissions.length },
      });

      return Response.json({ success: true, role });
    }

    if (action === 'update_role_permissions') {
      const roleId = typeof body?.roleId === 'string' ? body.roleId.trim() : '';
      const permissions = Array.isArray(body?.permissions)
        ? Array.from(new Set(body.permissions.filter((p: unknown): p is string => typeof p === 'string' && isValidFirmPermission(p))))
        : [];

      const { data: roleRow } = await db
        .from('organization_roles')
        .select('id, slug, name')
        .eq('id', roleId)
        .eq('org_id', orgId)
        .maybeSingle();
      if (!roleRow) return Response.json({ error: 'Role not found.' }, { status: 404 });
      if (roleRow.slug === 'firm_owner') {
        return Response.json({ error: 'Firm Owner governance permissions cannot be stripped.' }, { status: 400 });
      }

      await db
        .from('organization_role_permissions')
        .delete()
        .eq('role_id', roleId)
        .eq('org_id', orgId);

      if (permissions.length > 0) {
        await db.from('organization_role_permissions').insert(
          permissions.map((permission_key: string) => ({
            role_id: roleId,
            org_id: orgId,
            permission_key,
          })),
        );
      }

      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'organization_role',
        entityId: roleId,
        action: 'role.permissions_updated',
        metadata: { slug: roleRow.slug, permission_count: permissions.length },
      });

      return Response.json({ success: true });
    }

    return Response.json({ error: 'Unsupported team action.' }, { status: 400 });
  } catch (error) {
    console.error('[firm/team/post]', error);
    return Response.json({ error: 'Unable to update team configuration.' }, { status: 500 });
  }
}
