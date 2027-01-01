import Razorpay from 'razorpay';
import {
  FIRM_INCLUDED_SEATS,
  FIRM_MAX_ADDITIONAL_SEATS,
  FIRM_POOLED_DRAFTS_LIMIT,
  FIRM_PRICING_VERSION,
  calculateFirmMonthlyPricing,
  isSupportedFirmTierInput,
} from './pricing';
import { recordFirmAuditLog } from './audit';
import { resolveFirmAccess } from './workspace';

export type FirmPricingDeps = {
  requireUser: (req: Request) => Promise<{ id: string; email?: string | null }>;
  adminDb: () => any;
  createOrder?: (params: {
    amount: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }) => Promise<{ id: string; amount: number | string }>;
};

function unauthorized() {
  return Response.json({ error: 'Authentication required.' }, { status: 401 });
}

async function authenticate(req: Request, deps: FirmPricingDeps) {
  try {
    return await deps.requireUser(req);
  } catch {
    return null;
  }
}

async function countActiveFirmMembers(db: any, orgId: string, ownerId?: string | null): Promise<number> {
  const { data: rows, error } = await db
    .from('organization_members')
    .select('id, user_id')
    .eq('org_id', orgId)
    .eq('status', 'active');
  if (error) throw error;
  const activeRows = Array.isArray(rows) ? rows : [];
  const ownerIncluded = ownerId ? activeRows.some((r: any) => r.user_id === ownerId) : true;
  return Math.max(1, activeRows.length + (ownerIncluded ? 0 : 1));
}

/**
 * POST /api/firm/pricing/checkout
 * Creates an organization-scoped one-time monthly Razorpay order for Draftee Firm Edition:
 * ₹1,999/month (includes 5 members & 500 shared pooled drafts/month)
 * + ₹299/month per additional active member beyond 5.
 * Never mutates Personal profiles.plan.
 */
export async function handleFirmCreateOrder(req: Request, deps: FirmPricingDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';

    if (!orgId) {
      return Response.json({ error: 'Please select a Firm organization first.' }, { status: 400 });
    }
    if (!isSupportedFirmTierInput(body?.tier)) {
      return Response.json(
        { error: 'Only Draftee Firm Edition (₹1,999/month) is available.' },
        { status: 400 },
      );
    }
    if (body?.billingCycle != null && String(body.billingCycle).trim().toLowerCase() !== 'monthly') {
      return Response.json(
        { error: 'Firm Edition uses monthly one-time billing only. Annual billing and AutoPay are not offered.' },
        { status: 400 },
      );
    }

    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'firm.subscription.manage', {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const activeMembers = await countActiveFirmMembers(db, orgId, authz.access.organization.owner_id);
    const minAdditionalSeats = Math.max(0, activeMembers - FIRM_INCLUDED_SEATS);

    let additionalSeats = minAdditionalSeats;
    if (body?.additionalSeats !== undefined && body?.additionalSeats !== null) {
      const parsed = Number(body.additionalSeats);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > FIRM_MAX_ADDITIONAL_SEATS) {
        return Response.json({ error: 'Invalid additional seat count.' }, { status: 400 });
      }
      additionalSeats = parsed;
    }

    const requestedTotalSeats = FIRM_INCLUDED_SEATS + additionalSeats;
    if (requestedTotalSeats < activeMembers) {
      return Response.json(
        {
          error: `Your firm currently has ${activeMembers} active members. Remove or suspend members before reducing seats below ${activeMembers}.`,
        },
        { status: 400 },
      );
    }

    const pricing = calculateFirmMonthlyPricing(requestedTotalSeats);
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!deps.createOrder && (!keyId || !keySecret)) {
      return Response.json({ error: 'Payment provider unavailable.' }, { status: 500 });
    }

    const createOrder = deps.createOrder ?? (async (params) => {
      const rp = new Razorpay({ key_id: keyId!, key_secret: keySecret! });
      return rp.orders.create(params);
    });

    const order = await createOrder({
      amount: pricing.totalAmountPaise,
      currency: 'INR',
      receipt: `draftee_org_firm_${Date.now()}`,
      notes: {
        scope: 'firm_subscription',
        orgId,
        userId: user.id,
        tier: 'law_firm',
        billingCycle: 'monthly',
        includedSeats: String(FIRM_INCLUDED_SEATS),
        extraSeats: String(pricing.additionalSeats),
        totalSeats: String(pricing.totalSeats),
        draftsLimit: String(FIRM_POOLED_DRAFTS_LIMIT),
        pricingVersion: FIRM_PRICING_VERSION,
      },
    });

    await recordFirmAuditLog(db, {
      orgId,
      actorId: user.id,
      entityType: 'firm_subscription',
      entityId: order.id,
      action: 'subscription.checkout_started',
      metadata: {
        tier: 'law_firm',
        billingCycle: 'monthly',
        activeMembers,
        includedSeats: pricing.includedSeats,
        extraSeats: pricing.additionalSeats,
        totalSeats: pricing.totalSeats,
        amount: pricing.totalAmountPaise,
      },
    });

    return Response.json({
      orderId: order.id,
      amount: order.amount,
      tier: 'law_firm',
      billingCycle: 'monthly',
      orgId,
      activeMembers,
      pricing,
    });
  } catch (error) {
    console.error('[firm/pricing/checkout]', error);
    return Response.json({ error: 'Unable to create Firm checkout order.' }, { status: 500 });
  }
}

/**
 * POST /api/firm/pricing/enterprise
 * Retired endpoint — custom Enterprise pricing has been replaced by the unified Firm Edition plan.
 */
export async function handleEnterpriseInquiry(req: Request, deps: FirmPricingDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  return Response.json(
    {
      error: 'Enterprise custom pricing is no longer offered. Draftee Firm Edition is ₹1,999/month for up to 5 members, plus ₹299 per additional active member/month.',
    },
    { status: 410 },
  );
}
