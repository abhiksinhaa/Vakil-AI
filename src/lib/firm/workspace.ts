import 'server-only';
import {
  canAccessFirmMatter,
  canAccessMatterScope,
  getDefaultPermissionsForRoleSlug,
  type FirmPermission,
} from './permissions';
import { isOrganizationPlanActive } from '../planExpiry';
import { FIRM_INCLUDED_SEATS, FIRM_POOLED_DRAFTS_LIMIT } from './pricing';

export type WorkspaceMembershipSummary = {
  orgId: string;
  orgName: string;
  organizationType: string;
  firmTier: string;
  logoUrl: string | null;
  roleId: string | null;
  roleSlug: string;
  roleName: string;
  isOwner: boolean;
  isActiveSubscription: boolean;
  permissions: FirmPermission[];
  planExpiresAt: string | null;
  seatsTotal: number;
  draftsLimit: number;
};

export type ResolvedFirmAccess = {
  userId: string;
  orgId: string;
  organization: Record<string, any>;
  membership: Record<string, any>;
  roleSlug: string;
  roleName: string;
  isOwner: boolean;
  permissions: FirmPermission[];
  isActiveSubscription: boolean;
};

function unwrapSingle<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

function isMissingStage1SchemaError(error: any): boolean {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  return (
    code === '42703' ||
    code === '42P01' ||
    code === 'PGRST204' ||
    message.includes('organization_roles') ||
    message.includes('active_org_id') ||
    message.includes('account_track')
  );
}

/**
 * Loads all active Firm memberships for a user, including resolved RBAC permissions.
 * Falls back cleanly to legacy profiles.org_id + owner/member role slugs if Stage 1 SQL
 * has not yet been applied to the target database.
 */
export async function listUserFirmWorkspaces(
  db: any,
  userId: string,
  now = new Date(),
): Promise<WorkspaceMembershipSummary[]> {
  let memberships: any[] = [];

  const richQuery = await db
    .from('organization_members')
    .select(
      'id, org_id, role, role_id, status, organizations(id, name, owner_id, organization_type, firm_tier, logo_url, seats_total, drafts_limit, plan_started_at, plan_expires_at, refunded_at, status), organization_roles(id, slug, name)',
    )
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('created_at', { ascending: true });

  if (richQuery.error) {
    if (!isMissingStage1SchemaError(richQuery.error)) {
      throw richQuery.error;
    }
    const legacyQuery = await db
      .from('organization_members')
      .select(
        'id, org_id, role, status, organizations(id, name, owner_id, seats_total, drafts_limit, plan_started_at, plan_expires_at, refunded_at)',
      )
      .eq('user_id', userId)
      .eq('status', 'active')
      .order('created_at', { ascending: true });
    if (legacyQuery.error) throw legacyQuery.error;
    memberships = legacyQuery.data ?? [];
  } else {
    memberships = richQuery.data ?? [];
  }

  // Also include organizations owned by user even if membership row was missing in legacy state
  const { data: ownedOrgs, error: ownedOrgsError } = await db
    .from('organizations')
    .select('id, name, owner_id, organization_type, firm_tier, logo_url, seats_total, drafts_limit, plan_started_at, plan_expires_at, refunded_at, status')
    .eq('owner_id', userId);

  if (ownedOrgsError && !isMissingStage1SchemaError(ownedOrgsError)) {
    throw ownedOrgsError;
  }

  const seenOrgIds = new Set<string>();
  const combined: any[] = [];

  for (const row of memberships) {
    const org = unwrapSingle<any>(row.organizations);
    if (!org?.id) continue;
    if (org.status && org.status !== 'active') continue;
    seenOrgIds.add(org.id);
    combined.push({ row, org });
  }

  for (const org of ownedOrgs ?? []) {
    if (!org?.id || seenOrgIds.has(org.id)) continue;
    if (org.status && org.status !== 'active') continue;
    seenOrgIds.add(org.id);
    combined.push({
      row: {
        org_id: org.id,
        role: 'owner',
        role_id: null,
        status: 'active',
        organization_roles: null,
      },
      org,
    });
  }

  const roleIds = Array.from(
    new Set(
      combined
        .map(({ row }) => row.role_id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    ),
  );

  const permissionsByRoleId = new Map<string, FirmPermission[]>();
  if (roleIds.length > 0) {
    const { data: permRows, error: permError } = await db
      .from('organization_role_permissions')
      .select('role_id, permission_key')
      .in('role_id', roleIds);

    if (!permError && permRows) {
      for (const item of permRows) {
        const list = permissionsByRoleId.get(item.role_id) ?? [];
        list.push(item.permission_key as FirmPermission);
        permissionsByRoleId.set(item.role_id, list);
      }
    }
  }

  return combined.map(({ row, org }) => {
    const isOwner = org.owner_id === userId;
    const roleRecord = unwrapSingle<any>(row.organization_roles);
    const roleSlug = isOwner
      ? 'firm_owner'
      : String(roleRecord?.slug || row.role || 'associate_advocate').toLowerCase();
    const roleName = isOwner
      ? 'Firm Owner'
      : roleRecord?.name || (roleSlug === 'associate_advocate' ? 'Associate Advocate' : String(row.role || 'Member'));
    const roleId = roleRecord?.id || row.role_id || null;
    const permissionsFromDb = roleId ? permissionsByRoleId.get(roleId) : undefined;
    const permissions: FirmPermission[] = permissionsFromDb && permissionsFromDb.length > 0
      ? permissionsFromDb
      : [...getDefaultPermissionsForRoleSlug(roleSlug)];

    return {
      orgId: org.id,
      orgName: org.name || 'Law Firm',
      organizationType: org.organization_type || 'law_firm',
      firmTier: org.firm_tier || 'law_firm',
      logoUrl: org.logo_url ?? null,
      roleId,
      roleSlug,
      roleName,
      isOwner,
      isActiveSubscription: isOrganizationPlanActive(org, now),
      permissions,
      planExpiresAt: org.plan_expires_at ?? null,
      seatsTotal: Number(org.seats_total ?? FIRM_INCLUDED_SEATS),
      draftsLimit: Number(org.drafts_limit ?? FIRM_POOLED_DRAFTS_LIMIT),
    };
  });
}

/**
 * Resolves and authorizes access to a specific organization & optional required permission.
 */
export async function resolveFirmAccess(
  db: any,
  userId: string,
  orgId: string,
  requiredPermission?: FirmPermission,
  options: { requireActiveSubscription?: boolean; now?: Date } = {},
): Promise<{ access?: ResolvedFirmAccess; status?: number; error?: string }> {
  const workspaces = await listUserFirmWorkspaces(db, userId, options.now);
  const match = workspaces.find((w) => w.orgId === orgId);
  if (!match) {
    return { status: 403, error: 'You do not have active membership in this firm.' };
  }

  if (options.requireActiveSubscription !== false && !match.isActiveSubscription) {
    return { status: 403, error: 'This firm subscription is inactive or expired.' };
  }

  if (requiredPermission && !match.permissions.includes(requiredPermission)) {
    return { status: 403, error: `Missing required permission: ${requiredPermission}` };
  }

  const { data: organization, error: orgError } = await db
    .from('organizations')
    .select('*')
    .eq('id', orgId)
    .maybeSingle();
  if (orgError) throw orgError;
  if (!organization) {
    return { status: 404, error: 'Organization not found.' };
  }

  return {
    access: {
      userId,
      orgId,
      organization,
      membership: { org_id: orgId, user_id: userId, role_id: match.roleId, status: 'active' },
      roleSlug: match.roleSlug,
      roleName: match.roleName,
      isOwner: match.isOwner,
      permissions: match.permissions,
      isActiveSubscription: match.isActiveSubscription,
    },
  };
}

/**
 * Enforces matter-level access + ethical walls on top of firm permissions.
 * Firm Owners are NOT exempted from ethical walls or restricted matters.
 */
export async function assertFirmMatterAccess(
  db: any,
  access: ResolvedFirmAccess,
  matterId: string,
  options: { requireMatterViewPermission?: boolean } = {},
): Promise<{ allowed: boolean; matter?: any; reason?: string }> {
  const { data: matter, error: matterError } = await db
    .from('matters')
    .select('*')
    .eq('id', matterId)
    .eq('org_id', access.orgId)
    .maybeSingle();

  if (matterError) throw matterError;
  if (!matter) {
    return { allowed: false, reason: 'Matter not found in this firm.' };
  }

  const [{ data: memberRow }, { data: wallRow }] = await Promise.all([
    db
      .from('matter_members')
      .select('id, access_level')
      .eq('org_id', access.orgId)
      .eq('matter_id', matterId)
      .eq('user_id', access.userId)
      .maybeSingle(),
    db
      .from('ethical_walls')
      .select('id')
      .eq('org_id', access.orgId)
      .eq('matter_id', matterId)
      .eq('user_id', access.userId)
      .maybeSingle(),
  ]);

  const checkParams = {
    userId: access.userId,
    matter,
    isExplicitMember: Boolean(memberRow),
    isEthicallyWalled: Boolean(wallRow),
  };

  const allowed = options.requireMatterViewPermission === false
    ? canAccessMatterScope(checkParams)
    : canAccessFirmMatter({ ...checkParams, permissions: access.permissions });

  if (!allowed) {
    return { allowed: false, reason: 'Access restricted by matter permissions or ethical wall.' };
  }

  return { allowed: true, matter };
}
