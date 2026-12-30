export type FirmPlanTier = 'law_firm';
export type FirmBillingCycle = 'monthly';

export const FIRM_BASE_MONTHLY_PAISE = 199900; // ₹1,999/month
export const FIRM_INCLUDED_SEATS = 5;
export const FIRM_EXTRA_SEAT_MONTHLY_PAISE = 29900; // ₹299 per additional active member/month
export const FIRM_POOLED_DRAFTS_LIMIT = 500; // Shared organization-wide monthly draft quota
export const FIRM_STORAGE_LIMIT_MB = 10240; // 10 GB private firm storage
export const FIRM_AI_CREDITS_LIMIT = 500;
export const FIRM_MAX_ADDITIONAL_SEATS = 500;

export const FIRM_PRICING_VERSION = '2026-12-firm-v2';

export interface FirmPlanDefinition {
  tier: FirmPlanTier;
  name: string;
  tagline: string;
  monthlyAmountPaise: number;
  seatLimit: number;
  extraSeatMonthlyPaise: number;
  draftsLimit: number;
  storageLimitMb: number;
  aiCreditsLimit: number;
  highlighted?: boolean;
  features: readonly string[];
}

export interface FirmMonthlyPricingBreakdown {
  includedSeats: number;
  totalSeats: number;
  additionalSeats: number;
  baseAmountPaise: number;
  extraSeatMonthlyPaise: number;
  additionalSeatsAmountPaise: number;
  totalAmountPaise: number;
  draftsLimit: number;
}

export const FIRM_PLAN_CATALOG: Record<FirmPlanTier, FirmPlanDefinition> = {
  law_firm: {
    tier: 'law_firm',
    name: 'Draftee Firm Edition',
    tagline: 'Complete operating system for law firms, chambers, and legal teams',
    monthlyAmountPaise: FIRM_BASE_MONTHLY_PAISE,
    seatLimit: FIRM_INCLUDED_SEATS,
    extraSeatMonthlyPaise: FIRM_EXTRA_SEAT_MONTHLY_PAISE,
    draftsLimit: FIRM_POOLED_DRAFTS_LIMIT,
    storageLimitMb: FIRM_STORAGE_LIMIT_MB,
    aiCreditsLimit: FIRM_AI_CREDITS_LIMIT,
    highlighted: true,
    features: [
      '5 active members included (₹299 per additional active member/month)',
      '500 shared pooled AI drafts/month across the entire organisation',
      'Client and matter management',
      'Hearings and task management',
      'Document and knowledge management (RAG & 10 GB private storage)',
      'Team collaboration, granular RBAC permissions & ethical walls',
      'Billing, invoices and reports',
      'AI drafting, versioning and approval workflows',
      'All other Firm Edition modules & immutable audit logs',
    ],
  },
};

export function normalizeFirmTier(_value?: string | null): FirmPlanTier {
  return 'law_firm';
}

export function isSupportedFirmTierInput(value?: string | null): boolean {
  if (value == null || String(value).trim() === '') return true;
  const normalized = String(value).trim().toLowerCase();
  return normalized === 'law_firm' || normalized === 'firm';
}

export function calculateFirmMonthlyPricing(memberCount: number): FirmMonthlyPricingBreakdown {
  const safeCount = Number.isFinite(memberCount) ? Math.floor(memberCount) : FIRM_INCLUDED_SEATS;
  const totalSeats = Math.max(FIRM_INCLUDED_SEATS, safeCount);
  const additionalSeats = Math.max(0, totalSeats - FIRM_INCLUDED_SEATS);
  const additionalSeatsAmountPaise = additionalSeats * FIRM_EXTRA_SEAT_MONTHLY_PAISE;
  const totalAmountPaise = FIRM_BASE_MONTHLY_PAISE + additionalSeatsAmountPaise;

  return {
    includedSeats: FIRM_INCLUDED_SEATS,
    totalSeats,
    additionalSeats,
    baseAmountPaise: FIRM_BASE_MONTHLY_PAISE,
    extraSeatMonthlyPaise: FIRM_EXTRA_SEAT_MONTHLY_PAISE,
    additionalSeatsAmountPaise,
    totalAmountPaise,
    draftsLimit: FIRM_POOLED_DRAFTS_LIMIT,
  };
}

export function getFirmPlanDefinition(_tier?: string | null): FirmPlanDefinition {
  return FIRM_PLAN_CATALOG.law_firm;
}

export function formatInrFromPaise(paise: number | null): string {
  if (paise == null || !Number.isFinite(paise)) return '—';
  return `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}
