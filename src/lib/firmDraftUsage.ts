import 'server-only';
import { randomUUID } from 'node:crypto';

type FirmOrganization = {
  id: string;
  owner_id: string;
  plan_started_at: string;
  plan_expires_at: string | null;
  refunded_at: string | null;
  seats_total: number | null;
};

export type FirmContext = {
  organization: FirmOrganization;
  isOwner: boolean;
  isMember: boolean;
  isActive: boolean;
};

export async function getFirmContext(
  db: any,
  userId: string,
  orgId: string,
  now = new Date(),
): Promise<FirmContext | null> {
  const { data: organization, error: organizationError } = await db
    .from('organizations')
    .select('id, owner_id, plan_started_at, plan_expires_at, refunded_at, seats_total')
    .eq('id', orgId)
    .maybeSingle();

  if (organizationError) throw organizationError;
  if (!organization) return null;

  const isOwner = organization.owner_id === userId;
  let isMember = isOwner;

  if (!isOwner) {
    const { data: membership, error: membershipError } = await db
      .from('organization_members')
      .select('id')
      .eq('org_id', orgId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle();

    if (membershipError) throw membershipError;
    isMember = Boolean(membership);
  }

  const expiresAt = organization.plan_expires_at
    ? new Date(organization.plan_expires_at)
    : null;
  const startedAt = organization.plan_started_at
    ? new Date(organization.plan_started_at)
    : null;
  const isActive = isMember &&
    organization.refunded_at == null &&
    startedAt != null &&
    startedAt <= now &&
    expiresAt != null &&
    expiresAt > now;

  return { organization, isOwner, isMember, isActive };
}

function parseRpcResult(data: unknown) {
  const result = Array.isArray(data) ? data[0] : data;
  if (!result || typeof result !== 'object') {
    throw new Error('Firm usage reservation returned an invalid response.');
  }
  return result as {
    allowed: boolean;
    reservation_id?: string;
    reason?: string;
    used?: number;
    remaining?: number;
    period_start?: string;
    period_end?: string;
  };
}

export async function reserveFirmDraft(
  db: any,
  orgId: string,
  userId: string,
) {
  const { data, error } = await db.rpc('reserve_firm_draft', {
    p_org_id: orgId,
    p_user_id: userId,
    p_request_id: randomUUID(),
  });

  if (error) throw error;
  const result = parseRpcResult(data);
  if (result.allowed && !result.reservation_id) {
    throw new Error('Firm usage reservation did not return an ID.');
  }
  return result;
}

export async function commitFirmDraft(db: any, reservationId: string) {
  const { error } = await db.rpc('commit_firm_draft_reservation', {
    p_reservation_id: reservationId,
  });
  if (error) throw error;
}

export async function releaseFirmDraft(db: any, reservationId: string) {
  const { error } = await db.rpc('release_firm_draft_reservation', {
    p_reservation_id: reservationId,
  });
  if (error) throw error;
}
