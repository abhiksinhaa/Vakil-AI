import { computeNextPlanExpiry, isOrganizationPlanActive, parseExpiryTimestamp } from './planExpiry';
import {
  FIRM_SEAT_CONFIG,
  LEGACY_PLAN_CONFIG,
  PLAN_CONFIG,
  PRICING_VERSION,
  normalizePlan,
  type BillingCycle,
  type PaidPlan,
} from './plans';
import { activateFirmSubscriptionFromOrder } from './razorpayFirmVerify';
import { buildSubscriptionPayload } from './subscription';

export type VerifiedOrderLike = {
  id?: string;
  amount: number;
  currency?: string;
  receipt?: string;
  status?: string;
  notes?: {
    scope?: string;
    orgId?: string;
    tier?: string;
    plan?: string;
    userId?: string;
    billingCycle?: string;
    flashSaleApplied?: string;
    pricingVersion?: string;
  };
};

export function validateOrderPaymentTerms(
  order: VerifiedOrderLike,
  billingCycleFromBody?: string,
) {
  const orderUserId = order.notes?.userId;
  const plan = String(order.notes?.plan || '');
  const isPaidPlan = plan === 'basic' || plan === 'pro' || plan === 'firm';
  const isFirmSeat = plan === 'firm_seat';
  const expectedBillingCycle: BillingCycle = order.notes?.billingCycle === 'annual' ? 'annual' : 'monthly';
  const isNewPricingOrder = order.notes?.pricingVersion === PRICING_VERSION;

  if (billingCycleFromBody && billingCycleFromBody !== expectedBillingCycle) {
    return {
      ok: false as const,
      status: 400,
      error: 'Payment billing cycle does not match the order',
    };
  }

  if (!orderUserId || (!isPaidPlan && !isFirmSeat) || Number(order.amount) <= 0) {
    return {
      ok: false as const,
      status: 400,
      error: 'Invalid payment order metadata',
    };
  }
  if ((plan === 'firm' || isFirmSeat) && isNewPricingOrder) {
    return {
      ok: false as const,
      status: 410,
      error: 'Use Firm Billing checkout (/firm/pricing) for Firm Edition subscriptions and extra seats.',
    };
  }

  const configuredAmount = isFirmSeat
    ? FIRM_SEAT_CONFIG[`${expectedBillingCycle}Amount`]
    : PLAN_CONFIG[plan as PaidPlan][`${expectedBillingCycle}Amount`];
  const legacyAmounts = isFirmSeat
    ? LEGACY_PLAN_CONFIG.firm_seat[`${expectedBillingCycle}Amounts`]
    : LEGACY_PLAN_CONFIG[plan as PaidPlan][`${expectedBillingCycle}Amounts`];
  const legacyFlashSaleAmount =
    plan === 'pro' &&
    expectedBillingCycle === 'monthly' &&
    order.notes?.flashSaleApplied === 'true' &&
    Number(order.amount) === 19900;

  const amountIsValid = isNewPricingOrder
    ? Number(order.amount) === configuredAmount
    : legacyAmounts.some((amount) => amount === Number(order.amount)) || legacyFlashSaleAmount;

  if (!amountIsValid) {
    return {
      ok: false as const,
      status: 400,
      error: 'Payment amount does not match the selected plan',
    };
  }

  const draftsLimit = isPaidPlan
    ? isNewPricingOrder
      ? PLAN_CONFIG[plan as PaidPlan].draftsLimit
      : LEGACY_PLAN_CONFIG[plan as PaidPlan].draftsLimit
    : undefined;

  return {
    ok: true as const,
    orderUserId,
    plan: plan as PaidPlan | 'firm_seat',
    isPaidPlan,
    isFirmSeat,
    expectedBillingCycle,
    draftsLimit,
  };
}

function isMissingBillingCycleColumnError(error: any) {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  return code === '42703' || code === 'PGRST204' || message.includes('billing_cycle');
}

async function bestEffortSetBillingCycle(
  db: any,
  table: 'profiles' | 'organizations' | 'payments',
  filterColumn: string,
  filterValue: string,
  billingCycle: BillingCycle,
) {
  try {
    const { error } = await db
      .from(table)
      .update({ billing_cycle: billingCycle })
      .eq(filterColumn, filterValue);
    if (error && !isMissingBillingCycleColumnError(error)) {
      console.warn(`[razorpay] Optional ${table}.billing_cycle update failed:`, error.message);
    }
  } catch (error) {
    if (!isMissingBillingCycleColumnError(error)) {
      console.warn(`[razorpay] Optional ${table}.billing_cycle update threw:`, error);
    }
  }
}

async function syncPaidSubscriptionRow(db: any, userId: string, plan: PaidPlan) {
  const { data: existingSub, error: lookupError } = await db
    .from('subscriptions')
    .select('id, plan')
    .eq('id', userId)
    .maybeSingle();
  if (lookupError) throw lookupError;

  if (existingSub) {
    const { error: updateError } = await db
      .from('subscriptions')
      .update({ plan })
      .eq('id', userId);
    if (updateError) throw updateError;
    return;
  }

  const { error: insertError } = await db
    .from('subscriptions')
    .insert(buildSubscriptionPayload({ id: userId, plan }));
  if (insertError && insertError.code !== '23505') {
    throw insertError;
  }
  if (insertError?.code === '23505') {
    const { error: updateError } = await db
      .from('subscriptions')
      .update({ plan })
      .eq('id', userId);
    if (updateError) throw updateError;
  }
}

export async function applyVerifiedPlanEntitlement(
  db: any,
  params: {
    userId: string;
    plan: PaidPlan | 'firm_seat';
    billingCycle: BillingCycle;
    draftsLimit?: number;
    paymentId: string;
    now?: Date;
    createFirmOrg?: (args: {
      orgName: string;
      ownerId: string;
      draftsLimit: number;
      expiresAtIso: string;
      nowIso: string;
    }) => Promise<{ id: string }>;
  },
): Promise<{ expiresAt: string | null; orgId?: string | null }> {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();

  const { data: profile, error: profileError } = await db
    .from('profiles')
    .select('id, plan, plan_expires_at, org_id, email')
    .eq('id', params.userId)
    .maybeSingle();
  if (profileError) throw profileError;

  if (params.plan === 'firm_seat') {
    // Only apply historical pre-retirement firm_seat orders to currently active organizations.
    if (profile?.org_id) {
      const { data: org, error: orgError } = await db
        .from('organizations')
        .select('id, seats_total, plan_started_at, plan_expires_at, refunded_at')
        .eq('id', profile.org_id)
        .maybeSingle();
      if (orgError) throw orgError;
      if (org && isOrganizationPlanActive(org, now)) {
        const { error: seatError } = await db
          .from('organizations')
          .update({ seats_total: Number(org.seats_total || 5) + 1 })
          .eq('id', org.id);
        if (seatError) throw seatError;
      }
    }
    await bestEffortSetBillingCycle(db, 'payments', 'razorpay_payment_id', params.paymentId, params.billingCycle);
    return { expiresAt: null, orgId: profile?.org_id ?? null };
  }

  const effectiveLimit = params.draftsLimit ?? PLAN_CONFIG[params.plan].draftsLimit;

  if (params.plan === 'firm') {
    let existingOrg: any = null;
    if (profile?.org_id) {
      const { data, error } = await db
        .from('organizations')
        .select('id, owner_id, plan_started_at, plan_expires_at, refunded_at')
        .eq('id', profile.org_id)
        .maybeSingle();
      if (error) throw error;
      if (data?.owner_id === params.userId) {
        existingOrg = data;
      }
    }

    if (!existingOrg) {
      const { data, error } = await db
        .from('organizations')
        .select('id, owner_id, plan_started_at, plan_expires_at, refunded_at')
        .eq('owner_id', params.userId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (data) existingOrg = data;
    }

    const existingOrgExpiry = existingOrg && existingOrg.refunded_at == null
      ? parseExpiryTimestamp(existingOrg.plan_expires_at)
      : null;
    const orgStillActive = Boolean(
      existingOrgExpiry?.present &&
      existingOrgExpiry.valid &&
      existingOrgExpiry.date &&
      existingOrgExpiry.date.getTime() > now.getTime(),
    );

    const anchorExpiry = orgStillActive
      ? existingOrg.plan_expires_at
      : existingOrg?.refunded_at == null && profile?.plan_expires_at
        ? profile.plan_expires_at
        : null;

    const nextExpiresAt = computeNextPlanExpiry({
      currentExpiresAt: anchorExpiry,
      billingCycle: params.billingCycle,
      now,
    });
    const nextExpiresAtIso = nextExpiresAt.toISOString();

    let orgId: string;
    if (existingOrg) {
      orgId = existingOrg.id;
      const orgUpdates: Record<string, unknown> = {
        drafts_limit: effectiveLimit,
        plan_payment_id: params.paymentId,
        plan_expires_at: nextExpiresAtIso,
        refunded_at: null,
      };
      if (!orgStillActive) {
        orgUpdates.plan_started_at = nowIso;
      }
      const { error: orgUpdateError } = await db
        .from('organizations')
        .update(orgUpdates)
        .eq('id', orgId);
      if (orgUpdateError) throw orgUpdateError;
    } else if (params.createFirmOrg) {
      const createdOrg = await params.createFirmOrg({
        orgName: `Firm - ${params.userId.substring(0, 5)}`,
        ownerId: params.userId,
        draftsLimit: effectiveLimit,
        expiresAtIso: nextExpiresAtIso,
        nowIso,
      });
      orgId = createdOrg.id;
    } else {
      const { data: createdOrg, error: orgError } = await db
        .from('organizations')
        .insert({
          name: `Firm - ${params.userId.substring(0, 5)}`,
          owner_id: params.userId,
          seats_total: 5,
          drafts_limit: effectiveLimit,
          plan_started_at: nowIso,
          plan_payment_id: params.paymentId,
          plan_expires_at: nextExpiresAtIso,
        })
        .select('id')
        .single();
      if (orgError) throw orgError;
      orgId = createdOrg.id;

      const { error: memberError } = await db.from('organization_members').insert({
        org_id: orgId,
        user_id: params.userId,
        invited_email: profile?.email || 'owner@local',
        role: 'admin',
        status: 'active',
        joined_at: nowIso,
      });
      if (memberError) throw memberError;
    }

    const { error: ownerProfileError } = await db
      .from('profiles')
      .update({
        plan: 'firm',
        drafts_limit: effectiveLimit,
        plan_expires_at: nextExpiresAtIso,
        razorpay_payment_id: params.paymentId,
        org_id: orgId,
        ...(normalizePlan(profile?.plan) === 'free' ? { drafts_used: 0 } : {}),
      })
      .eq('id', params.userId);
    if (ownerProfileError) throw ownerProfileError;

    // Keep any active team members in sync with the renewed Firm period.
    const { data: activeMembers, error: activeMembersError } = await db
      .from('organization_members')
      .select('user_id')
      .eq('org_id', orgId)
      .eq('status', 'active');
    if (activeMembersError) throw activeMembersError;

    const memberIds = Array.from(
      new Set(
        (activeMembers || [])
          .map((row: any) => row?.user_id)
          .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0 && id !== params.userId),
      ),
    );
    if (memberIds.length > 0) {
      const { error: memberProfileError } = await db
        .from('profiles')
        .update({
          plan: 'firm',
          drafts_limit: effectiveLimit,
          plan_expires_at: nextExpiresAtIso,
          org_id: orgId,
        })
        .in('id', memberIds);
      if (memberProfileError) throw memberProfileError;

      const { error: memberSubError } = await db
        .from('subscriptions')
        .update({ plan: 'firm' })
        .in('id', memberIds);
      if (memberSubError) throw memberSubError;
    }

    await syncPaidSubscriptionRow(db, params.userId, 'firm');
    await Promise.all([
      bestEffortSetBillingCycle(db, 'organizations', 'id', orgId, params.billingCycle),
      bestEffortSetBillingCycle(db, 'profiles', 'id', params.userId, params.billingCycle),
      bestEffortSetBillingCycle(db, 'payments', 'razorpay_payment_id', params.paymentId, params.billingCycle),
    ]);

    return { expiresAt: nextExpiresAtIso, orgId };
  }

  const nextExpiresAt = computeNextPlanExpiry({
    currentExpiresAt: profile?.plan_expires_at ?? null,
    billingCycle: params.billingCycle,
    now,
  });
  const nextExpiresAtIso = nextExpiresAt.toISOString();

  const { error: updateError } = await db
    .from('profiles')
    .update({
      plan: params.plan,
      drafts_limit: effectiveLimit,
      plan_expires_at: nextExpiresAtIso,
      razorpay_payment_id: params.paymentId,
      ...(normalizePlan(profile?.plan) === 'free' ? { drafts_used: 0 } : {}),
    })
    .eq('id', params.userId);
  if (updateError) throw updateError;

  await syncPaidSubscriptionRow(db, params.userId, params.plan);
  await Promise.all([
    bestEffortSetBillingCycle(db, 'profiles', 'id', params.userId, params.billingCycle),
    bestEffortSetBillingCycle(db, 'payments', 'razorpay_payment_id', params.paymentId, params.billingCycle),
  ]);

  return { expiresAt: nextExpiresAtIso };
}

export async function processCapturedPaymentWebhook(
  db: any,
  params: {
    paymentEntity: Record<string, any> | null | undefined;
    orderEntity?: Record<string, any> | null | undefined;
    fetchOrder: (orderId: string) => Promise<VerifiedOrderLike>;
    grantReferralRewards?: (db: any, paymentId: string) => Promise<void>;
    now?: Date;
  },
) {
  const paymentId = params.paymentEntity?.id ? String(params.paymentEntity.id) : '';
  const orderId = params.paymentEntity?.order_id
    ? String(params.paymentEntity.order_id)
    : params.orderEntity?.id
      ? String(params.orderEntity.id)
      : '';

  if (!paymentId || !orderId) {
    return {
      status: 400,
      body: { error: 'Payment webhook missing payment or order identifier' },
    };
  }

  if (params.paymentEntity?.status && !['captured', 'authorized'].includes(String(params.paymentEntity.status))) {
    return { status: 200, body: { received: true, applied: false, reason: 'payment_not_captured' } };
  }

  const { data: existingPayment, error: existingError } = await db
    .from('payments')
    .select('id, user_id, plan, status')
    .eq('razorpay_payment_id', paymentId)
    .maybeSingle();
  if (existingError) throw existingError;

  if (existingPayment) {
    if (existingPayment.status === 'refunded') {
      return { status: 200, body: { received: true, applied: false, reason: 'payment_refunded' } };
    }
    if (params.grantReferralRewards) {
      await params.grantReferralRewards(db, paymentId);
    }
    return { status: 200, body: { received: true, applied: false, alreadyProcessed: true } };
  }

  const order = (params.orderEntity?.notes?.userId || params.orderEntity?.notes?.orgId) && Number(params.orderEntity?.amount) > 0
    ? (params.orderEntity as VerifiedOrderLike)
    : await params.fetchOrder(orderId);

  if (order?.notes?.scope === 'firm_subscription') {
    const activation = await activateFirmSubscriptionFromOrder(db, {
      order: { ...order, id: order.id ?? orderId },
      paymentId,
      actorId: order.notes?.userId || null,
      now: params.now ?? new Date(),
    });
    if (!activation.ok) {
      return { status: activation.status || 400, body: { error: activation.error || 'Firm plan activation failed.' } };
    }
    return {
      status: 200,
      body: {
        received: true,
        applied: !activation.alreadyProcessed,
        alreadyProcessed: activation.alreadyProcessed,
        scope: 'firm_subscription',
        orgId: activation.orgId,
        expiresAt: activation.planExpiresAt ?? null,
      },
    };
  }

  const terms = validateOrderPaymentTerms(order);
  if (!terms.ok) {
    return { status: terms.status, body: { error: terms.error } };
  }

  const now = params.now ?? new Date();
  const { error: insertError } = await db
    .from('payments')
    .insert({
      user_id: terms.orderUserId,
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      plan: terms.plan,
      amount_paise: Number(order.amount),
      status: 'success',
      created_at: now.toISOString(),
    });

  if (insertError) {
    if (insertError.code === '23505') {
      if (params.grantReferralRewards) {
        await params.grantReferralRewards(db, paymentId);
      }
      return { status: 200, body: { received: true, applied: false, alreadyProcessed: true } };
    }
    throw insertError;
  }

  try {
    const applied = await applyVerifiedPlanEntitlement(db, {
      userId: terms.orderUserId,
      plan: terms.plan,
      billingCycle: terms.expectedBillingCycle,
      draftsLimit: terms.draftsLimit,
      paymentId,
      now,
    });
    if (params.grantReferralRewards) {
      await params.grantReferralRewards(db, paymentId);
    }
    return {
      status: 200,
      body: {
        received: true,
        applied: true,
        expiresAt: applied.expiresAt,
      },
    };
  } catch (error) {
    await db.from('payments').delete().eq('razorpay_payment_id', paymentId);
    throw error;
  }
}
