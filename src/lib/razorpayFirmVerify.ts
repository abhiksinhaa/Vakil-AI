import crypto from 'node:crypto';
import {
  FIRM_AI_CREDITS_LIMIT,
  FIRM_INCLUDED_SEATS,
  FIRM_MAX_ADDITIONAL_SEATS,
  FIRM_PRICING_VERSION,
  FIRM_STORAGE_LIMIT_MB,
  calculateFirmMonthlyPricing,
} from './firm/pricing';
import { recordFirmAuditLog } from './firm/audit';
import { computeNextPlanExpiry, isOrganizationPlanActive } from './planExpiry';

export type VerifyFirmDeps = {
  requireUser: (req: Request) => Promise<{ id: string }>;
  adminDb: () => any;
  fetchOrder: (orderId: string) => Promise<any>;
  keySecret?: string;
};

export type FirmActivationResult = {
  ok: boolean;
  alreadyProcessed?: boolean;
  orgId?: string;
  tier?: string;
  totalSeats?: number;
  extraSeats?: number;
  planExpiresAt?: string;
  status?: number;
  error?: string;
};

/**
 * Shared idempotent activator for Firm Edition Razorpay orders (used by both
 * client-initiated /api/razorpay/verify-firm and server-side Razorpay webhooks).
 * Updates ONLY `firm_subscriptions` and `organizations`; never mutates `profiles.plan`.
 */
export async function activateFirmSubscriptionFromOrder(
  db: any,
  params: {
    order: any;
    paymentId: string;
    actorId?: string | null;
    now?: Date;
  },
): Promise<FirmActivationResult> {
  const { order, paymentId } = params;
  if (!order || order.notes?.scope !== 'firm_subscription') {
    return { ok: false, status: 400, error: 'Order metadata does not match firm subscription.' };
  }

  const orgId = String(order.notes?.orgId || '').trim();
  const tier = String(order.notes?.tier || '').trim().toLowerCase();
  const billingCycle = String(order.notes?.billingCycle || '').trim().toLowerCase();
  const rawExtraSeats = order.notes?.extraSeats == null || String(order.notes.extraSeats).trim() === ''
    ? '0'
    : String(order.notes.extraSeats).trim();
  const orderId = String(order.id || '').trim() || null;

  if (order.notes?.pricingVersion !== FIRM_PRICING_VERSION) {
    return { ok: false, status: 400, error: 'Unsupported Firm pricing version.' };
  }
  if (tier !== 'law_firm') {
    return { ok: false, status: 400, error: 'Unsupported Firm plan tier.' };
  }
  if (billingCycle !== 'monthly') {
    return { ok: false, status: 400, error: 'Firm Edition supports monthly one-time billing only.' };
  }
  if (!/^\d+$/.test(rawExtraSeats)) {
    return { ok: false, status: 400, error: 'Invalid extra seat count in order metadata.' };
  }

  const extraSeats = Number(rawExtraSeats);
  if (!Number.isInteger(extraSeats) || extraSeats < 0 || extraSeats > FIRM_MAX_ADDITIONAL_SEATS) {
    return { ok: false, status: 400, error: 'Invalid extra seat count in order metadata.' };
  }

  const pricing = calculateFirmMonthlyPricing(FIRM_INCLUDED_SEATS + extraSeats);

  if (!orgId || !paymentId || Number(order.amount) !== pricing.totalAmountPaise) {
    return { ok: false, status: 400, error: 'Firm plan payment amount mismatch.' };
  }

  const { data: existingSub, error: existingErr } = await db
    .from('firm_subscriptions')
    .select('id, org_id, status')
    .eq('razorpay_payment_id', paymentId)
    .maybeSingle();
  if (existingErr) throw existingErr;

  if (existingSub) {
    return { ok: true, alreadyProcessed: true, orgId: existingSub.org_id };
  }

  const { data: orgRow, error: orgErr } = await db
    .from('organizations')
    .select('id, plan_started_at, plan_expires_at, refunded_at, seats_total')
    .eq('id', orgId)
    .maybeSingle();
  if (orgErr) throw orgErr;
  if (!orgRow) {
    return { ok: false, status: 404, error: 'Organization not found.' };
  }

  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const orgStillActive = isOrganizationPlanActive(orgRow, now);
  const nextExpiry = computeNextPlanExpiry({
    currentExpiresAt: orgRow.plan_expires_at,
    billingCycle: 'monthly',
    now,
  });
  const nextExpiryIso = nextExpiry.toISOString();

  const { error: insertSubErr } = await db.from('firm_subscriptions').insert({
    org_id: orgId,
    plan_tier: 'law_firm',
    billing_cycle: 'monthly',
    status: 'active',
    seat_limit: pricing.totalSeats,
    extra_seats: pricing.additionalSeats,
    draft_limit: pricing.draftsLimit,
    storage_limit_mb: FIRM_STORAGE_LIMIT_MB,
    ai_credits_limit: FIRM_AI_CREDITS_LIMIT,
    amount_paise: pricing.totalAmountPaise,
    currency: 'INR',
    current_period_start: nowIso,
    current_period_end: nextExpiryIso,
    razorpay_order_id: orderId,
    razorpay_payment_id: paymentId,
    created_at: nowIso,
    updated_at: nowIso,
  });

  if (insertSubErr) {
    if (insertSubErr.code === '23505') {
      return { ok: true, alreadyProcessed: true, orgId };
    }
    throw insertSubErr;
  }

  const orgUpdates: Record<string, unknown> = {
    firm_tier: 'law_firm',
    seats_total: pricing.totalSeats,
    drafts_limit: pricing.draftsLimit,
    plan_expires_at: nextExpiryIso,
    plan_payment_id: paymentId,
    refunded_at: null,
    updated_at: nowIso,
  };
  if (!orgStillActive) {
    orgUpdates.plan_started_at = nowIso;
  }

  const { error: orgUpdateErr } = await db
    .from('organizations')
    .update(orgUpdates)
    .eq('id', orgId);

  if (orgUpdateErr) {
    await db.from('firm_subscriptions').delete().eq('razorpay_payment_id', paymentId);
    throw orgUpdateErr;
  }

  await recordFirmAuditLog(db, {
    orgId,
    actorId: params.actorId || order.notes?.userId || null,
    entityType: 'firm_subscription',
    entityId: paymentId,
    action: 'subscription.activated',
    metadata: {
      tier: 'law_firm',
      billingCycle: 'monthly',
      includedSeats: pricing.includedSeats,
      extraSeats: pricing.additionalSeats,
      totalSeats: pricing.totalSeats,
      baseAmountPaise: pricing.baseAmountPaise,
      amountPaise: pricing.totalAmountPaise,
      expiresAt: nextExpiryIso,
    },
  });

  return {
    ok: true,
    alreadyProcessed: false,
    orgId,
    tier: 'law_firm',
    totalSeats: pricing.totalSeats,
    extraSeats: pricing.additionalSeats,
    planExpiresAt: nextExpiryIso,
  };
}

/**
 * Verifies Razorpay signature + order notes for Firm Edition plans and updates
 * the organization's firm_subscriptions & quota limits without mutating profiles.plan.
 */
export async function handleVerifyFirmPayment(req: Request, deps: VerifyFirmDeps) {
  const keySecret = deps.keySecret ?? process.env.RAZORPAY_KEY_SECRET;
  if (!keySecret) {
    return Response.json({ success: false, error: 'Payment verification unavailable.' }, { status: 500 });
  }

  let user: { id: string };
  try {
    user = await deps.requireUser(req);
  } catch {
    return Response.json({ success: false, error: 'Not authenticated' }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = body as Record<string, string | undefined>;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return Response.json({ success: false, error: 'Missing payment verification fields.' }, { status: 400 });
    }

    const expected = crypto
      .createHmac('sha256', keySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    const expectedBuf = Buffer.from(expected, 'utf8');
    const sigBuf = Buffer.from(razorpay_signature, 'utf8');
    if (expectedBuf.length !== sigBuf.length || !crypto.timingSafeEqual(expectedBuf, sigBuf)) {
      return Response.json({ success: false, error: 'Invalid payment signature.' }, { status: 400 });
    }

    const order = await deps.fetchOrder(razorpay_order_id);
    if (!order || order.notes?.scope !== 'firm_subscription' || order.notes?.userId !== user.id) {
      return Response.json({ success: false, error: 'Order metadata does not match firm subscription.' }, { status: 400 });
    }

    const db = deps.adminDb();
    const activation = await activateFirmSubscriptionFromOrder(db, {
      order: { ...order, id: order.id ?? razorpay_order_id },
      paymentId: razorpay_payment_id,
      actorId: user.id,
    });

    if (!activation.ok) {
      return Response.json(
        { success: false, error: activation.error || 'Firm plan activation failed.' },
        { status: activation.status || 400 },
      );
    }
    if (activation.alreadyProcessed) {
      return Response.json({ success: true, alreadyProcessed: true, orgId: activation.orgId });
    }

    return Response.json({
      success: true,
      orgId: activation.orgId,
      tier: activation.tier,
      totalSeats: activation.totalSeats,
      extraSeats: activation.extraSeats,
      planExpiresAt: activation.planExpiresAt,
    });
  } catch (error) {
    console.error('[razorpay/verify-firm]', error);
    return Response.json({ success: false, error: 'Unable to verify Firm payment.' }, { status: 500 });
  }
}
