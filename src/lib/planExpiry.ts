import {
  normalizePlan,
  type BillingCycle,
  type PlanKey,
} from './plans';

export const SAFE_ORGANIZATION_EMBED =
  'organizations!org_id(id, name, owner_id, seats_total, drafts_limit, plan_started_at, plan_expires_at, refunded_at)' as const;

export type OrganizationExpiryLike = {
  id?: string;
  owner_id?: string | null;
  plan_started_at?: string | null;
  plan_expires_at?: string | null;
  refunded_at?: string | null;
  drafts_limit?: number | null;
};

export type ProfileExpiryLike = {
  id?: string;
  plan?: string | null;
  plan_expires_at?: string | null;
  drafts_limit?: number | null;
  drafts_used?: number | null;
  org_id?: string | null;
  organizations?: OrganizationExpiryLike | OrganizationExpiryLike[] | null;
};

export type SubscriptionExpiryLike = {
  id?: string;
  plan?: string | null;
};

export type EffectivePlanReason =
  | 'active_firm'
  | 'active_paid'
  | 'expired_firm'
  | 'expired_paid'
  | 'free';

export type EffectivePlanDetails = {
  plan: PlanKey;
  isPaid: boolean;
  isFirm: boolean;
  isExpired: boolean;
  expiresAt: string | null;
  reason: EffectivePlanReason;
};

export function unwrapOrganization(
  organizations: ProfileExpiryLike['organizations'],
): OrganizationExpiryLike | null {
  if (!organizations) return null;
  return Array.isArray(organizations) ? organizations[0] ?? null : organizations;
}

export function parseExpiryTimestamp(value: unknown): {
  present: boolean;
  date: Date | null;
  valid: boolean;
} {
  if (value == null || String(value).trim() === '') {
    return { present: false, date: null, valid: true };
  }
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) {
    return { present: true, date: null, valid: false };
  }
  return { present: true, date: parsed, valid: true };
}

export function isOrganizationPlanActive(
  organization: ProfileExpiryLike['organizations'],
  now = new Date(),
): boolean {
  const org = unwrapOrganization(organization);
  if (!org || org.refunded_at != null) return false;

  if (org.plan_started_at) {
    const started = new Date(org.plan_started_at);
    if (Number.isNaN(started.getTime()) || started.getTime() > now.getTime()) {
      return false;
    }
  }

  const expiry = parseExpiryTimestamp(org.plan_expires_at);
  return expiry.present && expiry.valid && expiry.date != null && expiry.date.getTime() > now.getTime();
}

export function getEffectivePlanDetails(
  profile: ProfileExpiryLike | null | undefined,
  options: {
    subscription?: SubscriptionExpiryLike | null;
    firmContextActive?: boolean;
    now?: Date;
  } = {},
): EffectivePlanDetails {
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const rawProfilePlan = String(profile?.plan || '').trim().toLowerCase();
  const hasExplicitProfilePlan = rawProfilePlan.length > 0;
  const normalizedProfilePlan = normalizePlan(rawProfilePlan);
  const org = unwrapOrganization(profile?.organizations);

  if (options.firmContextActive === true) {
    return {
      plan: 'firm',
      isPaid: true,
      isFirm: true,
      isExpired: false,
      expiresAt: org?.plan_expires_at ?? profile?.plan_expires_at ?? null,
      reason: 'active_firm',
    };
  }

  if (profile?.org_id && options.firmContextActive === undefined && org) {
    if (isOrganizationPlanActive(org, now)) {
      return {
        plan: 'firm',
        isPaid: true,
        isFirm: true,
        isExpired: false,
        expiresAt: org.plan_expires_at ?? profile.plan_expires_at ?? null,
        reason: 'active_firm',
      };
    }

    if (!hasExplicitProfilePlan || normalizedProfilePlan === 'free' || normalizedProfilePlan === 'firm') {
      return {
        plan: 'free',
        isPaid: false,
        isFirm: false,
        isExpired: true,
        expiresAt: org.plan_expires_at ?? profile.plan_expires_at ?? null,
        reason: 'expired_firm',
      };
    }
  }

  if (profile?.org_id && options.firmContextActive === false) {
    if (!hasExplicitProfilePlan || normalizedProfilePlan === 'free' || normalizedProfilePlan === 'firm') {
      return {
        plan: 'free',
        isPaid: false,
        isFirm: false,
        isExpired: true,
        expiresAt: org?.plan_expires_at ?? profile?.plan_expires_at ?? null,
        reason: 'expired_firm',
      };
    }
  }

  let candidatePlan: PlanKey;
  if (hasExplicitProfilePlan) {
    candidatePlan = normalizedProfilePlan;
  } else if (profile?.org_id) {
    candidatePlan = 'firm';
  } else {
    candidatePlan = normalizePlan(options.subscription?.plan);
  }

  if (candidatePlan === 'free') {
    return {
      plan: 'free',
      isPaid: false,
      isFirm: false,
      isExpired: false,
      expiresAt: null,
      reason: 'free',
    };
  }

  if (candidatePlan === 'firm') {
    const firmExpiry = parseExpiryTimestamp(org?.plan_expires_at ?? profile?.plan_expires_at);
    if (firmExpiry.present && (!firmExpiry.valid || !firmExpiry.date || firmExpiry.date.getTime() <= nowMs)) {
      return {
        plan: 'free',
        isPaid: false,
        isFirm: false,
        isExpired: true,
        expiresAt: org?.plan_expires_at ?? profile?.plan_expires_at ?? null,
        reason: 'expired_firm',
      };
    }
    return {
      plan: 'firm',
      isPaid: true,
      isFirm: true,
      isExpired: false,
      expiresAt: firmExpiry.date ? firmExpiry.date.toISOString() : null,
      reason: 'active_firm',
    };
  }

  const expiry = parseExpiryTimestamp(profile?.plan_expires_at);
  if (expiry.present && (!expiry.valid || !expiry.date || expiry.date.getTime() <= nowMs)) {
    return {
      plan: 'free',
      isPaid: false,
      isFirm: false,
      isExpired: true,
      expiresAt: profile?.plan_expires_at ? String(profile.plan_expires_at) : null,
      reason: 'expired_paid',
    };
  }

  return {
    plan: candidatePlan,
    isPaid: true,
    isFirm: false,
    isExpired: false,
    expiresAt: expiry.date ? expiry.date.toISOString() : null,
    reason: 'active_paid',
  };
}

export function getEffectivePlan(
  profile: ProfileExpiryLike | null | undefined,
  options: {
    subscription?: SubscriptionExpiryLike | null;
    firmContextActive?: boolean;
    now?: Date;
  } = {},
): PlanKey {
  return getEffectivePlanDetails(profile, options).plan;
}

export function isEffectivePaidPlan(
  profile: ProfileExpiryLike | null | undefined,
  options: {
    subscription?: SubscriptionExpiryLike | null;
    firmContextActive?: boolean;
    now?: Date;
  } = {},
): boolean {
  return getEffectivePlanDetails(profile, options).isPaid;
}

function addMonthsClampedUtc(base: Date, months: number): Date {
  const year = base.getUTCFullYear();
  const month = base.getUTCMonth();
  const day = base.getUTCDate();
  const hours = base.getUTCHours();
  const minutes = base.getUTCMinutes();
  const seconds = base.getUTCSeconds();
  const ms = base.getUTCMilliseconds();

  const targetMonthIndex = month + months;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const normalizedTargetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const maxDayInTargetMonth = new Date(Date.UTC(targetYear, normalizedTargetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDayInTargetMonth);

  return new Date(Date.UTC(targetYear, normalizedTargetMonth, clampedDay, hours, minutes, seconds, ms));
}

export function computeNextPlanExpiry(params: {
  currentExpiresAt?: string | null;
  billingCycle: BillingCycle;
  now?: Date;
}): Date {
  const now = params.now ?? new Date();
  const current = parseExpiryTimestamp(params.currentExpiresAt);
  const baseDate =
    current.present && current.valid && current.date && current.date.getTime() > now.getTime()
      ? current.date
      : now;

  return addMonthsClampedUtc(baseDate, params.billingCycle === 'annual' ? 12 : 1);
}
