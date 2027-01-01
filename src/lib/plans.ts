export type PaidPlan = 'basic' | 'pro' | 'firm';
export type PlanKey = 'free' | PaidPlan;
export type BillingCycle = 'monthly' | 'annual';

export const PRICING_VERSION = '2026-11-v2';

export const FREE_TRIAL_CUTOFF = '2026-11-14T11:15:00+05:30';
export const FREE_TRIAL_DAYS = 7;
export const FREE_TRIAL_DAILY_DRAFT_LIMIT = 5;

const DAY_IN_MILLISECONDS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MINUTES = 5 * 60 + 30;

export function getFreeTrialStatus(createdAt?: string | null, now = new Date()) {
  const createdAtMs = createdAt ? Date.parse(createdAt) : Number.NaN;
  const cutoffMs = Date.parse(FREE_TRIAL_CUTOFF);
  if (!Number.isFinite(createdAtMs) || createdAtMs < cutoffMs) return null;

  const endsAt = new Date(createdAtMs + FREE_TRIAL_DAYS * DAY_IN_MILLISECONDS);
  const remainingMilliseconds = endsAt.getTime() - now.getTime();
  const active = remainingMilliseconds > 0;

  return {
    endsAt,
    active,
    daysLeft: active ? Math.ceil(remainingMilliseconds / DAY_IN_MILLISECONDS) : 0,
    isLastTwoDays: active && remainingMilliseconds <= 2 * DAY_IN_MILLISECONDS,
  };
}

export function getIstDateKey(now = new Date()) {
  const istNow = new Date(now.getTime() + IST_OFFSET_MINUTES * 60 * 1000);
  const year = istNow.getUTCFullYear();
  const month = String(istNow.getUTCMonth() + 1).padStart(2, '0');
  const day = String(istNow.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getIstDayRange(now = new Date()) {
  const [year, month, day] = getIstDateKey(now).split('-').map(Number);
  const istMidnightUtc = Date.UTC(year, month - 1, day);
  const start = new Date(istMidnightUtc - IST_OFFSET_MINUTES * 60 * 1000);

  return {
    start: start.toISOString(),
    end: new Date(start.getTime() + DAY_IN_MILLISECONDS).toISOString(),
  };
}

export const PLAN_CONFIG = {
  free: {
    label: '7-Day Free Trial',
    monthlyAmount: 0,
    annualAmount: 0,
    draftsLimit: FREE_TRIAL_DAILY_DRAFT_LIMIT,
    existingDraftsLimit: 5,
    features: ['7-day free trial', 'Up to 5 drafts per day', 'Standard generation speed'],
    planId: '',
  },
  basic: {
    label: 'Basic',
    monthlyAmount: 19900,
    annualAmount: 179900,
    draftsLimit: 40,
    existingDraftsLimit: 90,
    features: ['40 drafts/month', 'Draft history', 'PDF downloads'],
    planId: process.env.RAZORPAY_PLAN_BASIC || '',
  },
  pro: {
    label: 'Pro',
    monthlyAmount: 39900,
    annualAmount: 349900,
    draftsLimit: 150,
    existingDraftsLimit: 175,
    features: ['150 drafts/month', 'Draft history', 'PDF downloads', 'Priority generation speed'],
    planId: process.env.RAZORPAY_PLAN_PRO || '',
    isPopular: true,
  },
  firm: {
    label: 'Firm',
    monthlyAmount: 199900,
    annualAmount: 0,
    draftsLimit: 500,
    existingDraftsLimit: 500,
    includedSeats: 5,
    extraSeatMonthlyAmount: 29900,
    features: [
      '500 pooled drafts/month',
      '5 member seats included',
      '₹299/additional active member/month',
      'Complete Firm workspace & RBAC',
    ],
    planId: '',
  },
} as const;

export const FIRM_SEAT_CONFIG = {
  monthlyAmount: 29900,
  annualAmount: 0,
} as const;

export const LEGACY_PLAN_CONFIG = {
  basic: {
    monthlyAmounts: [9900, 14900],
    annualAmounts: [99900, 149900],
    draftsLimit: 90,
  },
  pro: {
    monthlyAmounts: [39900],
    annualAmounts: [399900],
    draftsLimit: 175,
  },
  firm: {
    monthlyAmounts: [99900],
    annualAmounts: [999900, 1799900],
    draftsLimit: 500,
  },
  firm_seat: {
    monthlyAmounts: [29900],
    annualAmounts: [29900],
  },
} as const;

export const SUBSCRIPTION_MONTHS = 1;

export function normalizePlan(plan?: string | null): PlanKey {
  const key = String(plan || 'free').toLowerCase();
  if (key === 'premium' || key === 'basic') return 'basic';
  if (key === 'pro' || key === 'firm') return key;
  return 'free';
}

export function getPlanConfig(plan?: string | null) {
  return PLAN_CONFIG[normalizePlan(plan)];
}

export function getExistingPlanDraftLimit(plan?: string | null) {
  return getPlanConfig(plan).existingDraftsLimit;
}

export function getPaidPlanFromAmount(amountPaise: number): PaidPlan | null {
  if (!Number.isFinite(amountPaise) || amountPaise <= 0) return null;
  const match = (Object.entries(PLAN_CONFIG) as [PlanKey, (typeof PLAN_CONFIG)[PlanKey]][])
    .find(([key, config]) => key !== 'free' &&
      ((config.monthlyAmount > 0 && config.monthlyAmount === amountPaise) ||
        (key !== 'firm' && config.annualAmount > 0 && config.annualAmount === amountPaise)));
  return match ? match[0] as PaidPlan : null;
}

export function parsePlanFromReceipt(receipt?: string | null): PaidPlan | null {
  if (!receipt) return null;
  const match = receipt.match(/^draftee_(premium|basic|pro|firm)_/);
  if (!match) return null;
  return normalizePlan(match[1]) as PaidPlan;
}

export function resolvePaidPlanFromOrder(order: { amount?: number; receipt?: string | null }): PaidPlan | null {
  const fromAmount = getPaidPlanFromAmount(Number(order.amount ?? 0));
  if (fromAmount) return fromAmount;
  return parsePlanFromReceipt(order.receipt);
}

export function getPlanExpiry(months = SUBSCRIPTION_MONTHS) {
  const date = new Date();
  date.setMonth(date.getMonth() + months);
  return date.toISOString();
}
