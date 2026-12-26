import crypto from 'node:crypto';
import {
  applyVerifiedPlanEntitlement,
  computePaymentInsertFields,
} from './razorpayExpiryHandlers';
import { getEffectivePlanDetails } from './planExpiry';
import { PLAN_CONFIG, type BillingCycle } from './plans';
import {
  cancelRazorpaySubscription,
  createRazorpaySubscription,
  fetchRazorpayPayment,
  fetchRazorpaySubscription,
  type RazorpayPaymentSummary,
  type RazorpaySubscriptionSummary,
} from './razorpayServer';

export type AutopayPlanKey = 'basic' | 'pro' | 'test';
export type AutopayStatus =
  | 'created'
  | 'authenticated'
  | 'active'
  | 'pending'
  | 'halted'
  | 'cancelled'
  | 'completed';

export const OPEN_AUTOPAY_STATUSES: readonly AutopayStatus[] = [
  'authenticated',
  'active',
  'pending',
  'halted',
];

export const ALL_CANCELLABLE_ON_DELETE_STATUSES: readonly AutopayStatus[] = [
  'created',
  'authenticated',
  'active',
  'pending',
  'halted',
];

export type AutopayAvailablePlans = {
  basic: { monthly: boolean; annual: boolean };
  pro: { monthly: boolean; annual: boolean };
  test: { monthly: boolean };
};

export type AutopayEnv = Record<string, string | undefined>;

export function getAdminEmailSet(env: AutopayEnv = process.env): Set<string> {
  const raw = env.ADMIN_EMAILS || '';
  return new Set(
    raw
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isAutopayAdminEmail(
  email: string | null | undefined,
  env: AutopayEnv = process.env,
): boolean {
  if (!email) return false;
  return getAdminEmailSet(env).has(email.trim().toLowerCase());
}

export function isAutopayEnabledForUser(
  email: string | null | undefined,
  env: AutopayEnv = process.env,
): boolean {
  if (String(env.AUTOPAY_ENABLED || '').trim().toLowerCase() === 'true') {
    return true;
  }
  return isAutopayAdminEmail(email, env);
}

export function getAutopayPlanId(
  plan: string,
  billingCycle: BillingCycle,
  env: AutopayEnv = process.env,
): string | null {
  if (plan === 'basic') {
    const raw =
      billingCycle === 'annual'
        ? env.RAZORPAY_PLAN_BASIC_ANNUAL
        : env.RAZORPAY_PLAN_BASIC_MONTHLY;
    return raw?.trim() || null;
  }
  if (plan === 'pro') {
    const raw =
      billingCycle === 'annual'
        ? env.RAZORPAY_PLAN_PRO_ANNUAL
        : env.RAZORPAY_PLAN_PRO_MONTHLY;
    return raw?.trim() || null;
  }
  if (plan === 'test' && billingCycle === 'monthly') {
    const raw = env.RAZORPAY_PLAN_TEST_MONTHLY;
    return raw?.trim() || null;
  }
  return null;
}

export function getAutopayAvailablePlans(
  isAdmin: boolean,
  env: AutopayEnv = process.env,
): AutopayAvailablePlans {
  return {
    basic: {
      monthly: Boolean(getAutopayPlanId('basic', 'monthly', env)),
      annual: Boolean(getAutopayPlanId('basic', 'annual', env)),
    },
    pro: {
      monthly: Boolean(getAutopayPlanId('pro', 'monthly', env)),
      annual: Boolean(getAutopayPlanId('pro', 'annual', env)),
    },
    test: {
      monthly: isAdmin && Boolean(getAutopayPlanId('test', 'monthly', env)),
    },
  };
}

export function isLiveBlockingAutopayRow(
  row: { status?: string | null; cancel_at_period_end?: boolean | null } | null | undefined,
): boolean {
  if (!row?.status) return false;
  if (!OPEN_AUTOPAY_STATUSES.includes(row.status as AutopayStatus)) return false;
  return row.cancel_at_period_end !== true;
}

export function fromUnixEpochIso(seconds: unknown): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return null;
  }
  return new Date(seconds * 1000).toISOString();
}

export function isValidSubscriptionCheckoutSignature(
  paymentId: string,
  subscriptionId: string,
  signature: string,
  keySecret = process.env.RAZORPAY_KEY_SECRET,
): boolean {
  if (!keySecret || !paymentId || !subscriptionId || !signature) return false;
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${paymentId}|${subscriptionId}`)
    .digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export type AutopayRow = {
  id: string;
  user_id: string;
  razorpay_subscription_id: string;
  razorpay_plan_id: string;
  plan: AutopayPlanKey;
  granted_plan: 'basic' | 'pro';
  billing_cycle: BillingCycle;
  status: AutopayStatus;
  is_test: boolean;
  cancel_at_period_end: boolean;
  start_at: string | null;
  current_start: string | null;
  current_end: string | null;
  last_payment_id: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
};

export function toPublicAutopaySummary(row: AutopayRow | null) {
  if (!row) return null;
  return {
    id: row.id,
    plan: row.plan,
    grantedPlan: row.granted_plan,
    billingCycle: row.billing_cycle,
    status: row.status,
    isTest: row.is_test,
    cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
    startAt: row.start_at,
    currentStart: row.current_start,
    currentEnd: row.current_end,
    hasCharged: Boolean(row.last_payment_id),
    cancelledAt: row.cancelled_at,
  };
}

export async function findLatestRelevantAutopay(
  db: any,
  userId: string,
): Promise<AutopayRow | null> {
  const { data: rows, error } = await db
    .from('autopay_subscriptions')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(10);

  if (error) throw error;
  const list = (rows || []) as AutopayRow[];
  const live = list.find((row) => OPEN_AUTOPAY_STATUSES.includes(row.status));
  if (live) return live;

  const latestNonCreated = list.find((row) => row.status !== 'created');
  return latestNonCreated || null;
}

export async function hasBlockingAutopaySubscription(
  db: any,
  userId: string,
): Promise<{ blocked: boolean; subscription: AutopayRow | null }> {
  const { data: rows, error } = await db
    .from('autopay_subscriptions')
    .select('*')
    .eq('user_id', userId)
    .in('status', [...OPEN_AUTOPAY_STATUSES])
    .order('created_at', { ascending: false })
    .limit(5);

  if (error) throw error;
  const blocking = ((rows || []) as AutopayRow[]).find((row) => isLiveBlockingAutopayRow(row)) ?? null;
  return { blocked: Boolean(blocking), subscription: blocking };
}

export type AutopayDependencies = {
  requireUser: (req: Request) => Promise<{ id: string; email?: string | null }>;
  adminDb: () => any;
  env?: AutopayEnv;
  now?: () => Date;
  createSubscription?: typeof createRazorpaySubscription;
  fetchSubscription?: typeof fetchRazorpaySubscription;
  fetchPayment?: typeof fetchRazorpayPayment;
  cancelSubscription?: typeof cancelRazorpaySubscription;
  grantReferralRewards?: (db: any, paymentId: string) => Promise<void>;
};

function unauthorized() {
  return Response.json({ error: 'Not authenticated' }, { status: 401 });
}

function formatSafeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
    return (error as { message: string }).message;
  }
  return String(error);
}

function isMissingColumnError(error: any, columnName: string) {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  return code === '42703' || code === 'PGRST204' || message.includes(columnName);
}

function isMissingWebhookTableError(error: any) {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    message.includes('razorpay_webhook_events')
  );
}

async function bestEffortSetPaymentSubscriptionId(
  db: any,
  paymentId: string,
  subscriptionId: string,
) {
  try {
    const { error } = await db
      .from('payments')
      .update({ razorpay_subscription_id: subscriptionId })
      .eq('razorpay_payment_id', paymentId);
    if (error && !isMissingColumnError(error, 'razorpay_subscription_id')) {
      console.warn('[autopay] Optional payments.razorpay_subscription_id update failed:', error.message);
    }
  } catch (error) {
    if (!isMissingColumnError(error, 'razorpay_subscription_id')) {
      console.warn('[autopay] Optional payments.razorpay_subscription_id threw:', error);
    }
  }
}

export async function applyAutopayCharge(
  db: any,
  params: {
    subRow: AutopayRow;
    paymentId: string;
    amountPaise: number;
    rzpSub?: Partial<RazorpaySubscriptionSummary> | null;
    now: Date;
    grantReferralRewards?: (db: any, paymentId: string) => Promise<void>;
  },
): Promise<{ applied: boolean; alreadyProcessed?: boolean; expiresAt?: string | null }> {
  const nowIso = params.now.toISOString();
  const { data: existingPayment, error: lookupError } = await db
    .from('payments')
    .select('id, user_id, status')
    .eq('razorpay_payment_id', params.paymentId)
    .maybeSingle();
  if (lookupError) throw lookupError;

  if (existingPayment) {
    if (!params.subRow.is_test && existingPayment.status !== 'refunded' && params.grantReferralRewards) {
      await params.grantReferralRewards(db, params.paymentId);
    }
    return { applied: false, alreadyProcessed: true };
  }

  const insertPayload = computePaymentInsertFields({
    userId: params.subRow.user_id,
    orderId: '',
    paymentId: params.paymentId,
    plan: params.subRow.granted_plan,
    amountPaise: params.amountPaise,
    createdAtIso: nowIso,
  });

  const { error: insertError } = await db.from('payments').insert(insertPayload);
  if (insertError) {
    if (insertError.code === '23505') {
      if (!params.subRow.is_test && params.grantReferralRewards) {
        await params.grantReferralRewards(db, params.paymentId);
      }
      return { applied: false, alreadyProcessed: true };
    }
    throw insertError;
  }

  try {
    const entitlement = await applyVerifiedPlanEntitlement(db, {
      userId: params.subRow.user_id,
      plan: params.subRow.granted_plan,
      billingCycle: params.subRow.billing_cycle,
      draftsLimit: PLAN_CONFIG[params.subRow.granted_plan].draftsLimit,
      paymentId: params.paymentId,
      now: params.now,
    });

    await bestEffortSetPaymentSubscriptionId(db, params.paymentId, params.subRow.razorpay_subscription_id);

    const subUpdates: Record<string, unknown> = {
      status: params.subRow.status === 'cancelled' && params.subRow.cancel_at_period_end ? 'active' : 'active',
      last_payment_id: params.paymentId,
      updated_at: nowIso,
    };
    const currentStart = fromUnixEpochIso(params.rzpSub?.current_start);
    const currentEnd = fromUnixEpochIso(params.rzpSub?.current_end);
    if (currentStart) subUpdates.current_start = currentStart;
    if (currentEnd) subUpdates.current_end = currentEnd;

    const { data: updatedChargeRow, error: subUpdateError } = await db
      .from('autopay_subscriptions')
      .update(subUpdates)
      .eq('id', params.subRow.id)
      .select('id, status')
      .maybeSingle();
    if (subUpdateError) throw subUpdateError;
    if (!updatedChargeRow) {
      throw new Error('Autopay charge subscription update matched zero rows.');
    }

    if (!params.subRow.is_test && params.grantReferralRewards) {
      await params.grantReferralRewards(db, params.paymentId);
    }

    return {
      applied: true,
      expiresAt: entitlement.expiresAt,
    };
  } catch (error) {
    await db.from('payments').delete().eq('razorpay_payment_id', params.paymentId);
    throw error;
  }
}

export async function handleAutopayStatusGet(
  req: Request,
  deps: Pick<AutopayDependencies, 'requireUser' | 'adminDb' | 'env'>,
) {
  let user: { id: string; email?: string | null };
  try {
    user = await deps.requireUser(req);
  } catch {
    return unauthorized();
  }

  const env = deps.env ?? process.env;
  const eligible = isAutopayEnabledForUser(user.email, env);
  const isAdmin = isAutopayAdminEmail(user.email, env);
  const db = deps.adminDb();

  try {
    const latest = await findLatestRelevantAutopay(db, user.id);
    return Response.json({
      eligible,
      canUseTestPlan: isAdmin && Boolean(getAutopayPlanId('test', 'monthly', env)),
      availablePlans: eligible
        ? getAutopayAvailablePlans(isAdmin, env)
        : {
            basic: { monthly: false, annual: false },
            pro: { monthly: false, annual: false },
            test: { monthly: false },
          },
      subscription: toPublicAutopaySummary(latest),
      liveBlocked: isLiveBlockingAutopayRow(latest),
    });
  } catch (error) {
    console.error('[autopay/status]', error);
    return Response.json({ error: 'Unable to load Autopay status.' }, { status: 500 });
  }
}

async function resolveAbandonedCreatedSubscriptions(
  db: any,
  userId: string,
  fetchSubscription: typeof fetchRazorpaySubscription,
  cancelSubscription: typeof cancelRazorpaySubscription,
  now: Date,
): Promise<AutopayRow | null> {
  const { data: createdRows, error } = await db
    .from('autopay_subscriptions')
    .select('*')
    .eq('user_id', userId)
    .eq('status', 'created')
    .order('created_at', { ascending: false })
    .limit(10);

  if (error) throw error;
  const list = (createdRows || []) as AutopayRow[];
  const nowIso = now.toISOString();

  for (const row of list) {
    let remote: RazorpaySubscriptionSummary | null = null;
    try {
      remote = await fetchSubscription(row.razorpay_subscription_id);
    } catch {
      remote = null;
    }

    if (remote && OPEN_AUTOPAY_STATUSES.includes(remote.status as AutopayStatus)) {
      const syncedStatus = remote.status as AutopayStatus;
      const { data: updated, error: syncErr } = await db
        .from('autopay_subscriptions')
        .update({
          status: syncedStatus,
          current_start: fromUnixEpochIso(remote.current_start) ?? row.current_start,
          current_end: fromUnixEpochIso(remote.current_end) ?? row.current_end,
          updated_at: nowIso,
        })
        .eq('id', row.id)
        .select('*')
        .maybeSingle();
      if (syncErr) throw syncErr;
      return (updated as AutopayRow) || { ...row, status: syncedStatus };
    }

    if (remote?.status === 'created') {
      try {
        await cancelSubscription(row.razorpay_subscription_id, { cancelAtCycleEnd: false });
      } catch {
        // Ignore if already expired/cancelled remotely
      }
    }

    await db
      .from('autopay_subscriptions')
      .update({
        status: 'cancelled',
        cancelled_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', row.id)
      .eq('status', 'created');
  }

  return null;
}

export async function handleAutopayCreate(
  req: Request,
  deps: Pick<
    AutopayDependencies,
    'requireUser' | 'adminDb' | 'env' | 'now' | 'createSubscription' | 'fetchSubscription' | 'cancelSubscription'
  >,
) {
  let user: { id: string; email?: string | null };
  try {
    user = await deps.requireUser(req);
  } catch {
    return unauthorized();
  }

  const env = deps.env ?? process.env;
  if (!isAutopayEnabledForUser(user.email, env)) {
    return Response.json({ error: 'Autopay is not enabled for your account yet.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const { plan, billingCycle = 'monthly' } = body as { plan?: string; billingCycle?: string };

  if (plan === 'firm') {
    return Response.json({ error: 'Autopay is not available for Firm plans yet.' }, { status: 400 });
  }

  const isTest = plan === 'test';
  const validPlan = plan === 'basic' || plan === 'pro' || isTest;
  const validCycle = billingCycle === 'monthly' || (billingCycle === 'annual' && !isTest);
  if (!validPlan || !validCycle) {
    return Response.json({ error: 'Invalid plan or billing cycle for Autopay.' }, { status: 400 });
  }

  if (isTest && !isAutopayAdminEmail(user.email, env)) {
    return Response.json({ error: 'Test Autopay plan is restricted to administrators.' }, { status: 403 });
  }

  const cycle = billingCycle as BillingCycle;
  const razorpayPlanId = getAutopayPlanId(plan, cycle, env);
  if (!razorpayPlanId) {
    return Response.json({ error: 'Autopay is not configured for the selected plan and cycle.' }, { status: 400 });
  }

  const now = deps.now ? deps.now() : new Date();
  const nowIso = now.toISOString();
  const db = deps.adminDb();
  const createSubFn = deps.createSubscription ?? createRazorpaySubscription;
  const fetchSubFn = deps.fetchSubscription ?? fetchRazorpaySubscription;
  const cancelSubFn = deps.cancelSubscription ?? cancelRazorpaySubscription;

  try {
    const { data: openRows, error: openErr } = await db
      .from('autopay_subscriptions')
      .select('*')
      .eq('user_id', user.id)
      .in('status', [...OPEN_AUTOPAY_STATUSES])
      .limit(2);
    if (openErr) throw openErr;

    if (openRows && openRows.length > 0) {
      const existing = openRows[0] as AutopayRow;
      if (!existing.cancel_at_period_end) {
        return Response.json(
          {
            error: 'You already have a live Autopay subscription. Cancel autopay in Profile before changing plans.',
          },
          { status: 409 },
        );
      }
      const endDateText = existing.current_end
        ? new Date(existing.current_end).toLocaleDateString('en-IN')
        : 'the end of the current period';
      return Response.json(
        {
          error: `Your cancelled Autopay subscription remains active until ${endDateText}. You can start a new Autopay subscription after it ends.`,
        },
        { status: 409 },
      );
    }

    // Reconcile any abandoned 'created' attempts so retries never get stuck.
    const unexpectedlyLive = await resolveAbandonedCreatedSubscriptions(
      db,
      user.id,
      fetchSubFn,
      cancelSubFn,
      now,
    );
    if (unexpectedlyLive) {
      return Response.json(
        {
          error: 'An Autopay mandate is already active for your account. Refresh Profile to view or cancel it.',
        },
        { status: 409 },
      );
    }

    const { data: profile, error: profileErr } = await db
      .from('profiles')
      .select('id, plan, plan_expires_at, org_id, organizations(*)')
      .eq('id', user.id)
      .maybeSingle();
    if (profileErr) throw profileErr;

    const effective = getEffectivePlanDetails(profile, { now });
    if (effective.isFirm) {
      return Response.json(
        { error: 'Autopay is not available for Firm plans yet.' },
        { status: 400 },
      );
    }

    let startAtSeconds: number | undefined;
    let startAtIso: string | null = null;
    if (!isTest && effective.isPaid && effective.expiresAt) {
      const expiresDate = new Date(effective.expiresAt);
      if (expiresDate.getTime() > now.getTime() + 60_000) {
        startAtSeconds = Math.floor(expiresDate.getTime() / 1000);
        startAtIso = new Date(startAtSeconds * 1000).toISOString();
      }
    }

    const totalCount = isTest ? 12 : cycle === 'annual' ? 20 : 120;
    const grantedPlan: 'basic' | 'pro' = isTest ? 'basic' : (plan as 'basic' | 'pro');
    const createdSub = await createSubFn({
      planId: razorpayPlanId,
      totalCount,
      startAt: startAtSeconds,
      customerNotify: 1,
      notes: {
        userId: user.id,
        plan,
        grantedPlan,
        billingCycle: cycle,
        isTest: String(isTest),
      },
    });

    const rowPayload = {
      user_id: user.id,
      razorpay_subscription_id: createdSub.id,
      razorpay_plan_id: razorpayPlanId,
      plan: plan as AutopayPlanKey,
      granted_plan: grantedPlan,
      billing_cycle: cycle,
      status: 'created' as const,
      is_test: isTest,
      cancel_at_period_end: false,
      start_at: startAtIso ?? fromUnixEpochIso(createdSub.start_at),
      current_start: fromUnixEpochIso(createdSub.current_start),
      current_end: fromUnixEpochIso(createdSub.current_end),
      last_payment_id: null,
      cancelled_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const { error: insertError } = await db.from('autopay_subscriptions').insert(rowPayload);
    if (insertError) throw insertError;

    const amountPaise = isTest ? 100 : PLAN_CONFIG[grantedPlan][`${cycle}Amount`];

    return Response.json({
      subscriptionId: createdSub.id,
      plan,
      grantedPlan,
      billingCycle: cycle,
      amountPaise,
      isTest,
      startAt: rowPayload.start_at,
    });
  } catch (error) {
    console.error('[autopay/create]', error);
    return Response.json({ error: 'Unable to start Autopay checkout.' }, { status: 500 });
  }
}

export async function handleAutopayVerify(
  req: Request,
  deps: Pick<
    AutopayDependencies,
    'requireUser' | 'adminDb' | 'env' | 'now' | 'fetchSubscription' | 'fetchPayment' | 'grantReferralRewards'
  >,
) {
  let user: { id: string; email?: string | null };
  try {
    user = await deps.requireUser(req);
  } catch {
    return unauthorized();
  }

  const env = deps.env ?? process.env;
  if (!isAutopayEnabledForUser(user.email, env)) {
    return Response.json({ error: 'Autopay is not enabled for your account.' }, { status: 403 });
  }

  const keySecret = env.RAZORPAY_KEY_SECRET ?? process.env.RAZORPAY_KEY_SECRET;
  if (!keySecret) {
    return Response.json({ error: 'Payment verification unavailable.' }, { status: 500 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const {
      razorpay_payment_id: paymentId,
      razorpay_subscription_id: subscriptionId,
      razorpay_signature: signature,
    } = body as {
      razorpay_payment_id?: string;
      razorpay_subscription_id?: string;
      razorpay_signature?: string;
    };

    if (!paymentId || !subscriptionId || !signature) {
      return Response.json({ error: 'Missing subscription payment verification fields.' }, { status: 400 });
    }

    if (!isValidSubscriptionCheckoutSignature(paymentId, subscriptionId, signature, keySecret)) {
      return Response.json({ error: 'Invalid subscription signature.' }, { status: 400 });
    }

    const db = deps.adminDb();
    const { data: subRow, error: subErr } = await db
      .from('autopay_subscriptions')
      .select('*')
      .eq('razorpay_subscription_id', subscriptionId)
      .maybeSingle();

    if (subErr) throw subErr;
    if (!subRow || subRow.user_id !== user.id) {
      return Response.json({ error: 'Subscription does not belong to the authenticated user.' }, { status: 404 });
    }

    const now = deps.now ? deps.now() : new Date();
    const nowIso = now.toISOString();
    const fetchSubFn = deps.fetchSubscription ?? fetchRazorpaySubscription;
    const fetchPayFn = deps.fetchPayment ?? fetchRazorpayPayment;

    const [rzpSub, rzpPayment] = await Promise.all([
      fetchSubFn(subscriptionId),
      fetchPayFn(paymentId),
    ]);

    const allowedStatuses = new Set<string>([
      'created',
      'authenticated',
      'active',
      'pending',
      'halted',
      'cancelled',
      'completed',
    ]);
    const rawRemoteStatus = String(rzpSub?.status || '').toLowerCase();
    const isDeferredScheduled = Boolean(
      subRow.start_at && new Date(subRow.start_at).getTime() > now.getTime() + 60_000,
    );
    const hasCapturedPaidCycle =
      rzpPayment?.status === 'captured' &&
      Number(rzpPayment.amount) > 0 &&
      !isDeferredScheduled &&
      (typeof rzpSub?.paid_count !== 'number' || rzpSub.paid_count > 0);

    const nextStatus: AutopayStatus =
      hasCapturedPaidCycle
        ? 'active'
        : allowedStatuses.has(rawRemoteStatus) && rawRemoteStatus !== 'created'
          ? (rawRemoteStatus as AutopayStatus)
          : 'authenticated';

    const { data: updatedSubRow, error: updateErr } = await db
      .from('autopay_subscriptions')
      .update({
        status: nextStatus,
        current_start: fromUnixEpochIso(rzpSub?.current_start) ?? subRow.current_start,
        current_end: fromUnixEpochIso(rzpSub?.current_end) ?? subRow.current_end,
        updated_at: nowIso,
      })
      .eq('id', subRow.id)
      .select('*')
      .maybeSingle();
    if (updateErr) throw updateErr;

    const workingSub = (updatedSubRow as AutopayRow) || { ...subRow, status: nextStatus };

    let expiresAt: string | null = null;
    let charged = false;
    if (hasCapturedPaidCycle) {
      const chargeResult = await applyAutopayCharge(db, {
        subRow: workingSub,
        paymentId,
        amountPaise: Number(rzpPayment.amount),
        rzpSub,
        now,
        grantReferralRewards: deps.grantReferralRewards,
      });
      charged = chargeResult.applied;
      expiresAt = chargeResult.expiresAt ?? null;
    }

    return Response.json({
      success: true,
      status: nextStatus,
      charged,
      deferredStartAt: isDeferredScheduled ? subRow.start_at : null,
      expiresAt,
    });
  } catch (error) {
    console.error('[autopay/verify]', error);
    return Response.json({ error: 'Unable to verify Autopay subscription.' }, { status: 500 });
  }
}

export async function handleAutopayCancel(
  req: Request,
  deps: Pick<AutopayDependencies, 'requireUser' | 'adminDb' | 'now' | 'cancelSubscription'>,
) {
  let user: { id: string; email?: string | null };
  try {
    user = await deps.requireUser(req);
  } catch {
    return unauthorized();
  }

  const db = deps.adminDb();
  const now = deps.now ? deps.now() : new Date();
  const nowIso = now.toISOString();
  const cancelSubFn = deps.cancelSubscription ?? cancelRazorpaySubscription;

  try {
    const { data: openRows, error: lookupError } = await db
      .from('autopay_subscriptions')
      .select('*')
      .eq('user_id', user.id)
      .in('status', [...OPEN_AUTOPAY_STATUSES])
      .order('created_at', { ascending: false })
      .limit(1);

    if (lookupError) throw lookupError;
    const sub = (openRows?.[0] as AutopayRow | undefined) ?? null;
    if (!sub) {
      return Response.json({ error: 'No active Autopay subscription was found.' }, { status: 404 });
    }

    if (sub.cancel_at_period_end) {
      return Response.json({
        success: true,
        alreadyCancelled: true,
        immediate: false,
        subscription: toPublicAutopaySummary(sub),
      });
    }

    const isDeferredBeforeFirstCharge =
      !sub.last_payment_id &&
      (sub.status === 'authenticated' ||
        (sub.start_at != null && new Date(sub.start_at).getTime() > now.getTime()));

    const cancelAtCycleEnd = !isDeferredBeforeFirstCharge;
    const remoteCancelled = await cancelSubFn(sub.razorpay_subscription_id, {
      cancelAtCycleEnd,
    });

    const nextStatus: AutopayStatus = isDeferredBeforeFirstCharge || remoteCancelled?.status === 'cancelled'
      ? 'cancelled'
      : sub.status;

    const { data: updated, error: updateErr } = await db
      .from('autopay_subscriptions')
      .update({
        status: nextStatus,
        cancel_at_period_end: cancelAtCycleEnd && nextStatus !== 'cancelled',
        cancelled_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', sub.id)
      .select('*')
      .maybeSingle();
    if (updateErr) throw updateErr;

    return Response.json({
      success: true,
      immediate: !cancelAtCycleEnd || nextStatus === 'cancelled',
      subscription: toPublicAutopaySummary((updated as AutopayRow) || sub),
    });
  } catch (error) {
    console.error('[autopay/cancel]', error);
    return Response.json({ error: 'Unable to cancel Autopay subscription.' }, { status: 500 });
  }
}

export async function cancelUserAutopayImmediately(
  db: any,
  params: {
    userId: string;
    paymentId?: string | null;
    razorpaySubscriptionId?: string | null;
    cancelSubscription?: typeof cancelRazorpaySubscription;
    now?: Date;
  },
) {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const cancelSubFn = params.cancelSubscription ?? cancelRazorpaySubscription;

  const { data: rows, error } = await db
    .from('autopay_subscriptions')
    .select('*')
    .eq('user_id', params.userId);
  if (error) {
    if (String(error?.message || '').includes('autopay_subscriptions')) {
      return { cancelledCount: 0 };
    }
    throw error;
  }

  const allOpen = ((rows || []) as AutopayRow[]).filter((row) =>
    ALL_CANCELLABLE_ON_DELETE_STATUSES.includes(row.status),
  );
  const targets = params.paymentId || params.razorpaySubscriptionId
    ? allOpen.filter(
        (row) =>
          (params.razorpaySubscriptionId &&
            row.razorpay_subscription_id === params.razorpaySubscriptionId) ||
          (params.paymentId && row.last_payment_id === params.paymentId),
      )
    : allOpen;

  let cancelledCount = 0;
  for (const row of targets) {
    if (row.status !== 'created' || !params.paymentId) {
      try {
        await cancelSubFn(row.razorpay_subscription_id, { cancelAtCycleEnd: false });
      } catch (err: any) {
        const message = String(err?.message || '').toLowerCase();
        // If Razorpay already cancelled/completed/expired the mandate, proceed cleanly.
        if (!message.includes('already') && !message.includes('cancelled') && !message.includes('completed')) {
          throw err;
        }
      }
    }

    const { error: updateError } = await db
      .from('autopay_subscriptions')
      .update({
        status: 'cancelled',
        cancel_at_period_end: false,
        cancelled_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', row.id);
    if (updateError) throw updateError;
    cancelledCount += 1;
  }

  return { cancelledCount };
}

export const SUPPORTED_AUTOPAY_WEBHOOK_EVENTS = new Set([
  'subscription.authenticated',
  'subscription.activated',
  'subscription.charged',
  'subscription.pending',
  'subscription.halted',
  'subscription.cancelled',
  'subscription.completed',
]);

export async function processAutopayWebhookEvent(
  db: any,
  params: {
    event: string;
    eventKey: string;
    payload: any;
    grantReferralRewards?: (db: any, paymentId: string) => Promise<void>;
    now?: Date;
  },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const subEntity = params.payload?.payload?.subscription?.entity as RazorpaySubscriptionSummary | undefined;
  const paymentEntity = params.payload?.payload?.payment?.entity as RazorpayPaymentSummary | undefined;

  const subscriptionId = subEntity?.id || paymentEntity?.subscription_id || '';
  const incomingStatus = subEntity?.status ?? paymentEntity?.status ?? null;
  if (!subscriptionId) {
    console.warn('[razorpay/webhook] Missing subscription identifier', {
      event: params.event,
      status: incomingStatus,
      error: 'missing_subscription_id',
    });
    return { status: 400, body: { error: 'Subscription webhook missing subscription identifier' } };
  }

  let recordedEventKey = false;
  const { error: dedupeInsertErr } = await db.from('razorpay_webhook_events').insert({
    event_key: params.eventKey,
    event_type: params.event,
    entity_id: paymentEntity?.id || subscriptionId,
    received_at: nowIso,
  });

  if (dedupeInsertErr) {
    if (dedupeInsertErr.code === '23505') {
      console.info('[razorpay/webhook] Duplicate autopay event ignored', {
        event: params.event,
        status: incomingStatus,
      });
      return { status: 200, body: { received: true, duplicate: true } };
    }
    if (isMissingWebhookTableError(dedupeInsertErr)) {
      console.warn('[razorpay/webhook] Webhook event ledger unavailable; continuing', {
        event: params.event,
        status: incomingStatus,
        error: dedupeInsertErr.message,
      });
    } else {
      console.error('[razorpay/webhook] Webhook event ledger insert failed', {
        event: params.event,
        status: incomingStatus,
        error: dedupeInsertErr.message || String(dedupeInsertErr),
      });
      throw dedupeInsertErr;
    }
  } else {
    recordedEventKey = true;
  }

  try {
    const { data: subRow, error: subErr } = await db
      .from('autopay_subscriptions')
      .select('*')
      .eq('razorpay_subscription_id', subscriptionId)
      .maybeSingle();

    if (subErr) {
      console.error('[razorpay/webhook] Autopay lookup failed', {
        event: params.event,
        status: incomingStatus,
        error: subErr.message || String(subErr),
      });
      throw subErr;
    }
    if (!subRow) {
      console.warn('[razorpay/webhook] Autopay subscription row not found', {
        event: params.event,
        status: incomingStatus,
        error: 'unknown_subscription',
      });
      return { status: 200, body: { received: true, ignored: true, reason: 'unknown_subscription' } };
    }

    const row = subRow as AutopayRow;
    const currentStart = fromUnixEpochIso(subEntity?.current_start);
    const currentEnd = fromUnixEpochIso(subEntity?.current_end);

    if (params.event === 'subscription.charged') {
      const paymentId = paymentEntity?.id ? String(paymentEntity.id) : '';
      if (!paymentId) {
        console.warn('[razorpay/webhook] subscription.charged missing payment ID', {
          event: params.event,
          status: incomingStatus,
          error: 'missing_payment_id',
        });
        return { status: 400, body: { error: 'subscription.charged missing payment identifier' } };
      }
      if (paymentEntity?.status && paymentEntity.status !== 'captured') {
        console.info('[razorpay/webhook] Ignored uncaptured subscription payment', {
          event: params.event,
          status: paymentEntity.status,
        });
        return { status: 200, body: { received: true, applied: false, reason: 'payment_not_captured' } };
      }

      const result = await applyAutopayCharge(db, {
        subRow: row,
        paymentId,
        amountPaise: Number(paymentEntity?.amount ?? 0),
        rzpSub: subEntity,
        now,
        grantReferralRewards: params.grantReferralRewards,
      });

      console.info('[razorpay/webhook] Processed subscription.charged', {
        event: params.event,
        status: 'active',
        applied: result.applied,
        alreadyProcessed: result.alreadyProcessed ?? false,
      });

      return {
        status: 200,
        body: {
          received: true,
          event: params.event,
          applied: result.applied,
          alreadyProcessed: result.alreadyProcessed ?? false,
          expiresAt: result.expiresAt ?? null,
        },
      };
    }

    const statusByEvent: Record<string, AutopayStatus> = {
      'subscription.authenticated': 'authenticated',
      'subscription.activated': 'active',
      'subscription.pending': 'pending',
      'subscription.halted': 'halted',
      'subscription.cancelled': 'cancelled',
      'subscription.completed': 'completed',
    };

    const nextStatus = statusByEvent[params.event];
    const updates: Record<string, unknown> = {
      updated_at: nowIso,
    };

    // Never regress an already-cancelled/completed row back to active/authenticated from out-of-order events.
    if (
      nextStatus &&
      !(
        ['cancelled', 'completed'].includes(row.status) &&
        ['authenticated', 'active', 'pending'].includes(nextStatus)
      )
    ) {
      updates.status = nextStatus;
    }

    if (currentStart) updates.current_start = currentStart;
    if (currentEnd) updates.current_end = currentEnd;
    if (params.event === 'subscription.cancelled') {
      updates.cancel_at_period_end = false;
      updates.cancelled_at = row.cancelled_at || fromUnixEpochIso(subEntity?.ended_at) || nowIso;
    }

    const { data: updatedRow, error: updateError } = await db
      .from('autopay_subscriptions')
      .update(updates)
      .eq('id', row.id)
      .select('id, status, cancel_at_period_end')
      .maybeSingle();

    if (updateError) {
      console.error('[razorpay/webhook] Autopay subscription update failed', {
        event: params.event,
        status: nextStatus ?? row.status,
        error: updateError.message || String(updateError),
      });
      throw updateError;
    }
    if (!updatedRow) {
      const zeroRowErr = new Error('Autopay subscription update matched zero rows.');
      console.error('[razorpay/webhook] Autopay subscription update matched zero rows', {
        event: params.event,
        status: nextStatus ?? row.status,
        error: zeroRowErr.message,
      });
      throw zeroRowErr;
    }

    console.info('[razorpay/webhook] Updated autopay subscription', {
      event: params.event,
      status: updatedRow.status,
    });

    return {
      status: 200,
      body: {
        received: true,
        event: params.event,
        status: updatedRow.status ?? updates.status ?? row.status,
      },
    };
  } catch (error) {
    console.error('[razorpay/webhook] Failed autopay webhook event', {
      event: params.event,
      status: incomingStatus,
      error: formatSafeError(error),
    });
    if (recordedEventKey) {
      const { error: cleanupError } = await db
        .from('razorpay_webhook_events')
        .delete()
        .eq('event_key', params.eventKey);
      if (cleanupError) {
        console.error('[razorpay/webhook] Failed to rollback event ledger row', {
          event: params.event,
          status: incomingStatus,
          error: cleanupError.message || String(cleanupError),
        });
      }
    }
    throw error;
  }
}
