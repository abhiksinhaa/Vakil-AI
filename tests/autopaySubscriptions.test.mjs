import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'server-only') {
      return { url: 'data:text/javascript,', shortCircuit: true };
    }
    if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
      try {
        return nextResolve(`${specifier}.ts`, context);
      } catch {
        return nextResolve(specifier, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  handleAutopayCancel,
  handleAutopayCreate,
  handleAutopayStatusGet,
  handleAutopayVerify,
  processAutopayWebhookEvent,
  cancelUserAutopayImmediately,
  SUPPORTED_AUTOPAY_WEBHOOK_EVENTS,
} = await import('../src/lib/autopayHandlers.ts');
const { handleRazorpayWebhookPost } = await import('../src/lib/razorpayWebhookHandler.ts');
const { processRefundWebhookEvent, SUPPORTED_REFUND_WEBHOOK_EVENTS } = await import('../src/lib/razorpayRefundHandlers.ts');
const { processCapturedPaymentWebhook } = await import('../src/lib/razorpayExpiryHandlers.ts');
const { handleRazorpayCreateOrder } = await import('../src/lib/securityHandlers.ts');
const { handleDeleteAccount } = await import('../src/lib/accountSecurityHandlers.ts');
const { runExpirePlansCron } = await import('../src/lib/planExpiryCron.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function createAutopayMockDb(initial = {}) {
  const tables = {
    profiles: (initial.profiles || []).map((r) => ({ ...r })),
    organizations: (initial.organizations || []).map((r) => ({ ...r })),
    subscriptions: (initial.subscriptions || []).map((r) => ({ ...r })),
    payments: (initial.payments || []).map((r) => ({ ...r })),
    autopay_subscriptions: (initial.autopay_subscriptions || []).map((r) => ({ ...r })),
    razorpay_webhook_events: (initial.razorpay_webhook_events || []).map((r) => ({ ...r })),
  };

  return {
    tables,
    from(table) {
      let operation = 'select';
      let selectCols = '*';
      let values = null;
      let returningSelect = false;
      const filters = [];
      let orderCol = null;
      let orderAsc = true;
      let limitCount = null;

      function applyFilters(rows) {
        let out = rows.filter((row) =>
          filters.every((filter) => {
            if (filter.op === 'eq') return row[filter.col] === filter.val;
            if (filter.op === 'neq') return row[filter.col] !== filter.val;
            if (filter.op === 'gt') return String(row[filter.col]) > String(filter.val);
            if (filter.op === 'lte') return row[filter.col] != null && String(row[filter.col]) <= String(filter.val);
            if (filter.op === 'in') return filter.val.includes(row[filter.col]);
            if (filter.op === 'is') return filter.val === null ? row[filter.col] == null : row[filter.col] === filter.val;
            if (filter.op === 'not_is_null') return row[filter.col] != null;
            if (filter.op === 'or') {
              return filter.expr.split(',').some((part) => {
                if (part.startsWith('plan_expires_at.lte.')) {
                  const threshold = part.slice('plan_expires_at.lte.'.length);
                  return row.plan_expires_at != null && String(row.plan_expires_at) <= threshold;
                }
                if (part === 'refunded_at.not.is.null') return row.refunded_at != null;
                return false;
              });
            }
            return true;
          }),
        );
        if (orderCol) {
          out = [...out].sort((a, b) => {
            const cmp = String(a[orderCol]) < String(b[orderCol]) ? -1 : String(a[orderCol]) > String(b[orderCol]) ? 1 : 0;
            return orderAsc ? cmp : -cmp;
          });
        }
        if (limitCount != null) out = out.slice(0, limitCount);
        return out;
      }

      function runMutation() {
        const rows = tables[table];
        if (!rows) throw new Error(`Unknown table ${table}`);

        if (operation === 'insert') {
          const items = Array.isArray(values) ? values : [values];
          const inserted = [];
          for (const item of items) {
            if (
              table === 'payments' &&
              item.razorpay_payment_id &&
              rows.some((r) => r.razorpay_payment_id === item.razorpay_payment_id)
            ) {
              return { data: null, error: { code: '23505', message: 'duplicate key payments' } };
            }
            if (
              table === 'razorpay_webhook_events' &&
              rows.some((r) => r.event_key === item.event_key)
            ) {
              return { data: null, error: { code: '23505', message: 'duplicate webhook event' } };
            }
            if (
              table === 'autopay_subscriptions' &&
              ['authenticated', 'active', 'pending', 'halted'].includes(item.status) &&
              rows.some(
                (r) =>
                  r.user_id === item.user_id &&
                  ['authenticated', 'active', 'pending', 'halted'].includes(r.status),
              )
            ) {
              return { data: null, error: { code: '23505', message: 'duplicate live autopay' } };
            }
            const next = { id: item.id || `${table}-${rows.length + 1}`, ...item };
            rows.push(next);
            inserted.push({ ...next });
          }
          return { data: returningSelect ? inserted : null, error: null };
        }

        if (operation === 'update') {
          const matched = applyFilters(rows);
          for (const row of matched) Object.assign(row, values);
          return { data: returningSelect ? matched.map((r) => ({ ...r })) : null, error: null };
        }

        if (operation === 'delete') {
          const toDelete = new Set(applyFilters(rows));
          tables[table] = rows.filter((r) => !toDelete.has(r));
          return { data: null, error: null };
        }

        const out = applyFilters(rows).map((row) => {
          if (table === 'profiles' && selectCols.includes('organizations')) {
            return {
              ...row,
              organizations: row.org_id ? tables.organizations.find((o) => o.id === row.org_id) ?? null : null,
            };
          }
          return { ...row };
        });
        return { data: out, error: null };
      }

      const builder = {
        select(cols = '*') {
          if (operation === 'select') selectCols = cols;
          else returningSelect = true;
          return builder;
        },
        insert(v) {
          operation = 'insert';
          values = v;
          return builder;
        },
        update(v) {
          operation = 'update';
          values = v;
          return builder;
        },
        delete() {
          operation = 'delete';
          return builder;
        },
        eq(col, val) {
          filters.push({ op: 'eq', col, val });
          return builder;
        },
        neq(col, val) {
          filters.push({ op: 'neq', col, val });
          return builder;
        },
        gt(col, val) {
          filters.push({ op: 'gt', col, val });
          return builder;
        },
        lte(col, val) {
          filters.push({ op: 'lte', col, val });
          return builder;
        },
        in(col, val) {
          filters.push({ op: 'in', col, val });
          return builder;
        },
        is(col, val) {
          filters.push({ op: 'is', col, val });
          return builder;
        },
        not(col, op, val) {
          if (op === 'is' && val === null) filters.push({ op: 'not_is_null', col });
          return builder;
        },
        or(expr) {
          filters.push({ op: 'or', expr });
          return builder;
        },
        order(col, opts = {}) {
          orderCol = col;
          orderAsc = opts.ascending !== false;
          return builder;
        },
        limit(n) {
          limitCount = n;
          return builder;
        },
        async maybeSingle() {
          const res = runMutation();
          if (res.error) return res;
          return { data: Array.isArray(res.data) ? res.data[0] ?? null : res.data, error: null };
        },
        then(resolve, reject) {
          try {
            return Promise.resolve(runMutation()).then(resolve, reject);
          } catch (err) {
            return Promise.reject(err).then(resolve, reject);
          }
        },
      };
      return builder;
    },
  };
}

function signCheckoutSub(paymentId, subscriptionId, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(`${paymentId}|${subscriptionId}`)
    .digest('hex');
}

const baseEnv = {
  ADMIN_EMAILS: 'admin@draftee.in',
  AUTOPAY_ENABLED: 'false',
  RAZORPAY_KEY_SECRET: 'test_rzp_secret_123',
  RAZORPAY_PLAN_BASIC_MONTHLY: 'plan_basic_mo',
  RAZORPAY_PLAN_BASIC_ANNUAL: '', // missing annual basic env intentionally
  RAZORPAY_PLAN_PRO_MONTHLY: 'plan_pro_mo',
  RAZORPAY_PLAN_PRO_ANNUAL: 'plan_pro_yr',
  RAZORPAY_PLAN_TEST_MONTHLY: 'plan_test_1inr',
};

test('autopay endpoints require auth, enforce ADMIN_EMAILS/AUTOPAY_ENABLED gating, hide missing plans, and exclude Firm', async () => {
  const rejectUser = async () => {
    throw new Error('Unauthorized');
  };
  const db = createAutopayMockDb({
    profiles: [{ id: 'u1', plan: 'free', org_id: null }],
  });

  for (const fn of [handleAutopayStatusGet, handleAutopayCreate, handleAutopayVerify, handleAutopayCancel]) {
    const res = await fn(new Request('http://localhost/api/razorpay/subscriptions', { method: 'POST' }), {
      requireUser: rejectUser,
      adminDb: () => db,
      env: baseEnv,
    });
    assert.equal(res.status, 401);
  }

  // Non-admin user when AUTOPAY_ENABLED=false sees eligible=false & missing plans hidden
  const nonAdminStatus = await handleAutopayStatusGet(
    new Request('http://localhost/api/razorpay/subscriptions/status'),
    {
      requireUser: async () => ({ id: 'u1', email: 'lawyer@example.com' }),
      adminDb: () => db,
      env: baseEnv,
    },
  );
  const nonAdminStatusJson = await nonAdminStatus.json();
  assert.equal(nonAdminStatusJson.eligible, false);
  assert.equal(nonAdminStatusJson.canUseTestPlan, false);
  assert.equal(nonAdminStatusJson.availablePlans.basic.monthly, false);

  const nonAdminCreate = await handleAutopayCreate(
    new Request('http://localhost/api/razorpay/subscriptions/create', {
      method: 'POST',
      body: JSON.stringify({ plan: 'basic', billingCycle: 'monthly' }),
    }),
    {
      requireUser: async () => ({ id: 'u1', email: 'lawyer@example.com' }),
      adminDb: () => db,
      env: baseEnv,
    },
  );
  assert.equal(nonAdminCreate.status, 403);

  // Admin status hides basic annual (missing env) and exposes basic monthly + pro monthly/annual + test
  const adminStatus = await handleAutopayStatusGet(
    new Request('http://localhost/api/razorpay/subscriptions/status'),
    {
      requireUser: async () => ({ id: 'admin-1', email: 'ADMIN@draftee.in' }),
      adminDb: () => db,
      env: baseEnv,
    },
  );
  const adminStatusJson = await adminStatus.json();
  assert.equal(adminStatusJson.eligible, true);
  assert.equal(adminStatusJson.canUseTestPlan, true);
  assert.deepEqual(adminStatusJson.availablePlans, {
    basic: { monthly: true, annual: false },
    pro: { monthly: true, annual: true },
    test: { monthly: true },
  });

  // Missing env var plan/cycle rejected
  const missingEnvCreate = await handleAutopayCreate(
    new Request('http://localhost/api/razorpay/subscriptions/create', {
      method: 'POST',
      body: JSON.stringify({ plan: 'basic', billingCycle: 'annual' }),
    }),
    {
      requireUser: async () => ({ id: 'admin-1', email: 'admin@draftee.in' }),
      adminDb: () => db,
      env: baseEnv,
    },
  );
  assert.equal(missingEnvCreate.status, 400);

  // Firm plan rejected for Autopay
  const firmCreate = await handleAutopayCreate(
    new Request('http://localhost/api/razorpay/subscriptions/create', {
      method: 'POST',
      body: JSON.stringify({ plan: 'firm', billingCycle: 'monthly' }),
    }),
    {
      requireUser: async () => ({ id: 'admin-1', email: 'admin@draftee.in' }),
      adminDb: () => db,
      env: baseEnv,
    },
  );
  assert.equal(firmCreate.status, 400);

  // Non-admin cannot use Rs 1 test plan even when AUTOPAY_ENABLED=true
  const nonAdminTestCreate = await handleAutopayCreate(
    new Request('http://localhost/api/razorpay/subscriptions/create', {
      method: 'POST',
      body: JSON.stringify({ plan: 'test', billingCycle: 'monthly' }),
    }),
    {
      requireUser: async () => ({ id: 'u1', email: 'lawyer@example.com' }),
      adminDb: () => db,
      env: { ...baseEnv, AUTOPAY_ENABLED: 'true' },
    },
  );
  assert.equal(nonAdminTestCreate.status, 403);
});

test('abandoned created subscriptions do not block retry, Rs 1 test grants basic for 1 month, and verify rejects invalid signature', async () => {
  const now = new Date('2026-12-25T10:00:00.000Z');
  const cancelledAbandoned = [];
  const db = createAutopayMockDb({
    profiles: [{ id: 'admin-1', plan: 'free', drafts_limit: 5, drafts_used: 0, plan_expires_at: null }],
    subscriptions: [{ id: 'admin-1', plan: 'free' }],
    autopay_subscriptions: [
      {
        id: 'sub-abandoned',
        user_id: 'admin-1',
        razorpay_subscription_id: 'sub_old_created',
        razorpay_plan_id: 'plan_test_1inr',
        plan: 'test',
        granted_plan: 'basic',
        billing_cycle: 'monthly',
        status: 'created',
        is_test: true,
        cancel_at_period_end: false,
        last_payment_id: null,
        created_at: '2026-12-25T09:00:00.000Z',
        updated_at: '2026-12-25T09:00:00.000Z',
      },
    ],
  });

  let createdParams = null;
  const createRes = await handleAutopayCreate(
    new Request('http://localhost/api/razorpay/subscriptions/create', {
      method: 'POST',
      body: JSON.stringify({ plan: 'test', billingCycle: 'monthly' }),
    }),
    {
      requireUser: async () => ({ id: 'admin-1', email: 'admin@draftee.in' }),
      adminDb: () => db,
      env: baseEnv,
      now: () => now,
      fetchSubscription: async () => ({ id: 'sub_old_created', plan_id: 'plan_test_1inr', status: 'created' }),
      cancelSubscription: async (id) => {
        cancelledAbandoned.push(id);
        return { id, plan_id: 'plan_test_1inr', status: 'cancelled' };
      },
      createSubscription: async (params) => {
        createdParams = params;
        return { id: 'sub_test_new', plan_id: params.planId, status: 'created' };
      },
    },
  );

  assert.equal(createRes.status, 200);
  const createJson = await createRes.json();
  assert.equal(createJson.subscriptionId, 'sub_test_new');
  assert.equal(createJson.grantedPlan, 'basic');
  assert.deepEqual(cancelledAbandoned, ['sub_old_created']);
  assert.equal(createdParams.planId, 'plan_test_1inr');

  // Bad checkout signature rejected
  const badVerify = await handleAutopayVerify(
    new Request('http://localhost/api/razorpay/subscriptions/verify', {
      method: 'POST',
      body: JSON.stringify({
        razorpay_payment_id: 'pay_test_1',
        razorpay_subscription_id: 'sub_test_new',
        razorpay_signature: 'invalid_sig',
      }),
    }),
    {
      requireUser: async () => ({ id: 'admin-1', email: 'admin@draftee.in' }),
      adminDb: () => db,
      env: baseEnv,
    },
  );
  assert.equal(badVerify.status, 400);

  // Valid checkout signature with captured Rs 1 payment grants Basic for 1 month
  const validSig = signCheckoutSub('pay_test_1', 'sub_test_new', baseEnv.RAZORPAY_KEY_SECRET);
  const okVerify = await handleAutopayVerify(
    new Request('http://localhost/api/razorpay/subscriptions/verify', {
      method: 'POST',
      body: JSON.stringify({
        razorpay_payment_id: 'pay_test_1',
        razorpay_subscription_id: 'sub_test_new',
        razorpay_signature: validSig,
      }),
    }),
    {
      requireUser: async () => ({ id: 'admin-1', email: 'admin@draftee.in' }),
      adminDb: () => db,
      env: baseEnv,
      now: () => now,
      fetchSubscription: async () => ({ id: 'sub_test_new', plan_id: 'plan_test_1inr', status: 'active', paid_count: 1 }),
      fetchPayment: async () => ({ id: 'pay_test_1', amount: 100, status: 'captured', subscription_id: 'sub_test_new' }),
      grantReferralRewards: async () => {
        throw new Error('Test plan must never trigger referral rewards');
      },
    },
  );
  assert.equal(okVerify.status, 200);
  assert.equal(db.tables.profiles[0].plan, 'basic');
  assert.equal(db.tables.profiles[0].plan_expires_at, '2027-01-25T10:00:00.000Z');
  assert.equal(db.tables.subscriptions[0].plan, 'basic');

  // Replaying webhook for the same pay_test_1 must never extend expiry a second time
  const webhookChargeRes = await processAutopayWebhookEvent(db, {
    event: 'subscription.charged',
    eventKey: 'evt_charged_replay',
    payload: {
      payload: {
        subscription: { entity: { id: 'sub_test_new', current_start: 1798192800, current_end: 1800871200 } },
        payment: { entity: { id: 'pay_test_1', amount: 100, status: 'captured', subscription_id: 'sub_test_new' } },
      },
    },
    now,
    grantReferralRewards: async () => {
      throw new Error('Test plan must never trigger referral rewards');
    },
  });
  assert.equal(webhookChargeRes.status, 200);
  assert.equal(webhookChargeRes.body.alreadyProcessed, true);
  assert.equal(db.tables.profiles[0].plan_expires_at, '2027-01-25T10:00:00.000Z');
});

test('deferred start for active one-time plan, one-time purchase blocking while live, and immediate cancel before first charge', async () => {
  const now = new Date('2026-12-25T10:00:00.000Z');
  const existingExpiry = '2027-01-20T10:00:00.000Z';
  const db = createAutopayMockDb({
    profiles: [{ id: 'u1', plan: 'basic', drafts_limit: 40, plan_expires_at: existingExpiry, org_id: null }],
    subscriptions: [{ id: 'u1', plan: 'basic' }],
  });

  let createPayload = null;
  const createRes = await handleAutopayCreate(
    new Request('http://localhost/api/razorpay/subscriptions/create', {
      method: 'POST',
      body: JSON.stringify({ plan: 'pro', billingCycle: 'monthly' }),
    }),
    {
      requireUser: async () => ({ id: 'u1', email: 'u1@example.com' }),
      adminDb: () => db,
      env: { ...baseEnv, AUTOPAY_ENABLED: 'true' },
      now: () => now,
      createSubscription: async (params) => {
        createPayload = params;
        return { id: 'sub_deferred_1', plan_id: params.planId, status: 'created', start_at: params.startAt };
      },
    },
  );
  assert.equal(createRes.status, 200);
  assert.equal(createPayload.startAt, Math.floor(Date.parse(existingExpiry) / 1000));

  // Verify deferred checkout: mandate is authenticated, paid_count=0, so expiry must NOT extend
  const sig = signCheckoutSub('pay_auth_only', 'sub_deferred_1', baseEnv.RAZORPAY_KEY_SECRET);
  const verifyRes = await handleAutopayVerify(
    new Request('http://localhost/api/razorpay/subscriptions/verify', {
      method: 'POST',
      body: JSON.stringify({
        razorpay_payment_id: 'pay_auth_only',
        razorpay_subscription_id: 'sub_deferred_1',
        razorpay_signature: sig,
      }),
    }),
    {
      requireUser: async () => ({ id: 'u1', email: 'u1@example.com' }),
      adminDb: () => db,
      env: { ...baseEnv, AUTOPAY_ENABLED: 'true' },
      now: () => now,
      fetchSubscription: async () => ({ id: 'sub_deferred_1', plan_id: 'plan_pro_mo', status: 'authenticated', paid_count: 0 }),
      fetchPayment: async () => ({ id: 'pay_auth_only', amount: 500, status: 'captured' }),
    },
  );
  assert.equal(verifyRes.status, 200);
  const verifyJson = await verifyRes.json();
  assert.equal(verifyJson.charged, false);
  assert.equal(db.tables.profiles[0].plan_expires_at, existingExpiry);

  // While live uncancelled autopay exists, creating another subscription OR one-time order is blocked with 409
  const secondSubRes = await handleAutopayCreate(
    new Request('http://localhost/api/razorpay/subscriptions/create', {
      method: 'POST',
      body: JSON.stringify({ plan: 'basic', billingCycle: 'monthly' }),
    }),
    {
      requireUser: async () => ({ id: 'u1', email: 'u1@example.com' }),
      adminDb: () => db,
      env: { ...baseEnv, AUTOPAY_ENABLED: 'true' },
      now: () => now,
    },
  );
  assert.equal(secondSubRes.status, 409);

  const oneTimeBlocked = await handleRazorpayCreateOrder(
    new Request('http://localhost/api/razorpay/create-order', {
      method: 'POST',
      body: JSON.stringify({ plan: 'pro', billingCycle: 'monthly' }),
    }),
    {
      requireUser: async () => ({ id: 'u1', email: 'u1@example.com' }),
      adminDb: () => db,
      createOrder: async () => {
        throw new Error('Should be blocked while autopay is live');
      },
    },
  );
  assert.equal(oneTimeBlocked.status, 409);

  // Cancel before the first charge cancels IMMEDIATELY (cancelAtCycleEnd: false) & preserves existing expiry
  let cancelCycleEndArg = null;
  const cancelRes = await handleAutopayCancel(
    new Request('http://localhost/api/razorpay/subscriptions/cancel', { method: 'POST' }),
    {
      requireUser: async () => ({ id: 'u1', email: 'u1@example.com' }),
      adminDb: () => db,
      now: () => now,
      cancelSubscription: async (_id, opts) => {
        cancelCycleEndArg = opts.cancelAtCycleEnd;
        return { id: 'sub_deferred_1', status: 'cancelled' };
      },
    },
  );
  assert.equal(cancelRes.status, 200);
  const cancelJson = await cancelRes.json();
  assert.equal(cancelCycleEndArg, false);
  assert.equal(cancelJson.immediate, true);
  assert.equal(db.tables.autopay_subscriptions[0].status, 'cancelled');
  assert.equal(db.tables.profiles[0].plan_expires_at, existingExpiry);

  // Now one-time purchase is unblocked again
  const oneTimeOk = await handleRazorpayCreateOrder(
    new Request('http://localhost/api/razorpay/create-order', {
      method: 'POST',
      body: JSON.stringify({ plan: 'pro', billingCycle: 'monthly' }),
    }),
    {
      requireUser: async () => ({ id: 'u1', email: 'u1@example.com' }),
      adminDb: () => db,
      createOrder: async (params) => ({ id: 'order_ok', amount: params.amount }),
    },
  );
  assert.equal(oneTimeOk.status, 200);
});

test('all 7 webhook events work idempotently, cancel at cycle end after charge, and late renewal restores downgraded user', async () => {
  const db = createAutopayMockDb({
    profiles: [{ id: 'u2', plan: 'pro', drafts_limit: 150, drafts_used: 10, plan_expires_at: '2026-12-26T00:00:00.000Z' }],
    subscriptions: [{ id: 'u2', plan: 'pro' }],
    autopay_subscriptions: [
      {
        id: 'sub-row-2',
        user_id: 'u2',
        razorpay_subscription_id: 'sub_live_2',
        razorpay_plan_id: 'plan_pro_mo',
        plan: 'pro',
        granted_plan: 'pro',
        billing_cycle: 'monthly',
        status: 'authenticated',
        is_test: false,
        cancel_at_period_end: false,
        last_payment_id: 'pay_first',
        created_at: '2026-11-26T00:00:00.000Z',
        updated_at: '2026-11-26T00:00:00.000Z',
      },
    ],
  });

  // Cancel after first charge uses cancelAtCycleEnd: true and preserves access
  let cancelCycleEndArg = null;
  const cancelRes = await handleAutopayCancel(
    new Request('http://localhost/api/razorpay/subscriptions/cancel', { method: 'POST' }),
    {
      requireUser: async () => ({ id: 'u2' }),
      adminDb: () => db,
      now: () => new Date('2026-12-20T00:00:00.000Z'),
      cancelSubscription: async (_id, opts) => {
        cancelCycleEndArg = opts.cancelAtCycleEnd;
        return { id: 'sub_live_2', status: 'active' };
      },
    },
  );
  assert.equal(cancelRes.status, 200);
  const cancelJson = await cancelRes.json();
  assert.equal(cancelCycleEndArg, true);
  assert.equal(cancelJson.immediate, false);
  assert.equal(db.tables.autopay_subscriptions[0].cancel_at_period_end, true);
  assert.equal(db.tables.profiles[0].plan, 'pro');

  // Verify webhook state transitions across all 7 events
  for (const ev of [
    'subscription.authenticated',
    'subscription.activated',
    'subscription.pending',
    'subscription.halted',
    'subscription.cancelled',
    'subscription.completed',
  ]) {
    assert.ok(SUPPORTED_AUTOPAY_WEBHOOK_EVENTS.has(ev));
    const r = await processAutopayWebhookEvent(db, {
      event: ev,
      eventKey: `evt_${ev}`,
      payload: { payload: { subscription: { entity: { id: 'sub_live_2', current_end: 1800000000 } } } },
      now: new Date('2026-12-27T00:00:00.000Z'),
    });
    assert.equal(r.status, 200);
  }
  assert.equal(db.tables.autopay_subscriptions[0].status, 'completed');

  // Duplicate webhook eventKey is skipped
  const dup = await processAutopayWebhookEvent(db, {
    event: 'subscription.pending',
    eventKey: 'evt_subscription.pending',
    payload: { payload: { subscription: { entity: { id: 'sub_live_2' } } } },
  });
  assert.equal(dup.body.duplicate, true);

  // Expiry cron downgrades u2 to free after 2026-12-26 passes
  await runExpirePlansCron(db, { now: new Date('2026-12-28T00:00:00.000Z') });
  assert.equal(db.tables.profiles[0].plan, 'free');
  assert.equal(db.tables.profiles[0].plan_expires_at, null);
  assert.equal(db.tables.subscriptions[0].plan, 'free');

  // Late renewal subscription.charged arrives on 2026-12-29 and restores Pro cleanly!
  const lateTime = new Date('2026-12-29T08:00:00.000Z');
  const lateChargeRes = await processAutopayWebhookEvent(db, {
    event: 'subscription.charged',
    eventKey: 'evt_late_charge',
    payload: {
      payload: {
        subscription: { entity: { id: 'sub_live_2', current_start: 1798531200, current_end: 1801209600 } },
        payment: { entity: { id: 'pay_late_renewal', amount: 39900, status: 'captured', subscription_id: 'sub_live_2' } },
      },
    },
    now: lateTime,
  });
  assert.equal(lateChargeRes.status, 200);
  assert.equal(lateChargeRes.body.applied, true);
  assert.equal(db.tables.profiles[0].plan, 'pro');
  assert.equal(db.tables.profiles[0].drafts_limit, 150);
  assert.equal(db.tables.profiles[0].drafts_used, 0);
  assert.equal(db.tables.profiles[0].plan_expires_at, '2027-01-29T08:00:00.000Z');
  assert.equal(db.tables.subscriptions[0].plan, 'pro');
  assert.equal(db.tables.autopay_subscriptions[0].status, 'active');
});

test('account deletion and refunds cancel Razorpay subscription immediately', async () => {
  const cancelledIds = [];
  const db = createAutopayMockDb({
    profiles: [{ id: 'del-user', plan: 'basic' }],
    subscriptions: [{ id: 'del-user', plan: 'basic' }],
    autopay_subscriptions: [
      {
        id: 'sub-del-1',
        user_id: 'del-user',
        razorpay_subscription_id: 'sub_rzp_del',
        status: 'active',
        last_payment_id: 'pay_del',
      },
    ],
  });

  const delRes = await handleDeleteAccount(
    new Request('http://localhost/api/auth/delete-account', { method: 'POST' }),
    {
      requireUser: async () => ({ id: 'del-user' }),
      adminDb: () => db,
      deleteAuthUser: async () => {},
      cancelAutopaySubscription: async (id, opts) => {
        cancelledIds.push({ id, cancelAtCycleEnd: opts.cancelAtCycleEnd });
        return { id, status: 'cancelled' };
      },
    },
  );
  assert.equal(delRes.status, 200);
  assert.deepEqual(cancelledIds, [{ id: 'sub_rzp_del', cancelAtCycleEnd: false }]);

  // Refund helper cancels matching subscription immediately
  const refundCancelledIds = [];
  const refundDb = createAutopayMockDb({
    autopay_subscriptions: [
      {
        id: 'sub-ref-1',
        user_id: 'ref-user',
        razorpay_subscription_id: 'sub_rzp_ref',
        status: 'active',
        last_payment_id: 'pay_refunded_1',
      },
    ],
  });
  await cancelUserAutopayImmediately(refundDb, {
    userId: 'ref-user',
    paymentId: 'pay_refunded_1',
    cancelSubscription: async (id, opts) => {
      refundCancelledIds.push({ id, cancelAtCycleEnd: opts.cancelAtCycleEnd });
      return { id, status: 'cancelled' };
    },
  });
  assert.deepEqual(refundCancelledIds, [{ id: 'sub_rzp_ref', cancelAtCycleEnd: false }]);
  assert.equal(refundDb.tables.autopay_subscriptions[0].status, 'cancelled');
});

test('UI disclosures, Profile cancellation button, webhook wiring, and migration security stay intact', () => {
  const pricing = read('src/components/PricingPage.tsx');
  assert.match(pricing, /Auto-renewal:/);
  assert.match(pricing, /Cancel autopay in Profile before changing plans/);
  assert.match(pricing, /Profile → Cancel autopay/);

  const profile = read('src/components/ProfilePage.tsx');
  assert.match(profile, /Cancel autopay/);
  assert.match(profile, /cancelAutopaySubscriptionClient/);

  const razorpayClient = read('src/lib/razorpay.ts');
  assert.match(razorpayClient, /\/api\/razorpay\/create-order/);
  assert.match(razorpayClient, /subscription_id: createData\.subscriptionId/);

  const webhook = read('app/api/razorpay/webhook/route.ts');
  assert.match(webhook, /SUPPORTED_AUTOPAY_WEBHOOK_EVENTS/);
  assert.match(webhook, /cancelUserAutopayImmediately/);

  const migration = read('supabase/migrations/20261225123000_razorpay_autopay_subscriptions.sql');
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /autopay_subscriptions_one_live_per_user_idx/);
  assert.match(migration, /REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER/);
  assert.match(migration, /Non-destructive rollback:/);
});

test('webhook route handles dashboard subscription.cancelled after app cancel_at_period_end, raw signature whitespace, missing event table, and DB errors', async () => {
  const secret = 'whsec_live_test_secret';
  const db = createAutopayMockDb({
    autopay_subscriptions: [
      {
        id: 'sub-row-dash',
        user_id: 'u-dash',
        razorpay_subscription_id: 'sub_dash_1',
        razorpay_plan_id: 'plan_pro_mo',
        plan: 'pro',
        granted_plan: 'pro',
        billing_cycle: 'monthly',
        status: 'active',
        is_test: false,
        cancel_at_period_end: true,
        last_payment_id: 'pay_first_1',
        cancelled_at: '2026-12-20T10:00:00.000Z',
        created_at: '2026-12-01T10:00:00.000Z',
        updated_at: '2026-12-20T10:00:00.000Z',
      },
    ],
  });

  const payloadObj = {
    event: 'subscription.cancelled',
    payload: {
      subscription: {
        entity: {
          id: 'sub_dash_1',
          status: 'cancelled',
          current_start: 1796119200,
          current_end: 1798797600,
          ended_at: 1798280000,
        },
      },
    },
  };
  const rawBody = JSON.stringify(payloadObj);
  const validSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

  const routeDeps = (customDb = db, secretOverride = `${secret}\n`) => ({
    adminDb: () => customDb,
    webhookSecret: secretOverride,
    supportedAutopayEvents: SUPPORTED_AUTOPAY_WEBHOOK_EVENTS,
    supportedRefundEvents: SUPPORTED_REFUND_WEBHOOK_EVENTS,
    processCapturedPaymentWebhook,
    processAutopayWebhookEvent,
    processRefundWebhookEvent,
    fetchOrder: async () => {
      throw new Error('unexpected fetchOrder');
    },
    fetchPayment: async () => {
      throw new Error('unexpected fetchPayment');
    },
    grantReferralRewards: async () => {},
    cancelAutopay: cancelUserAutopayImmediately,
  });

  // 1) Invalid signature returns 401
  const badSigRes = await handleRazorpayWebhookPost(
    new Request('http://localhost/api/razorpay/webhook', {
      method: 'POST',
      headers: { 'x-razorpay-signature': 'deadbeef', 'content-type': 'application/json' },
      body: rawBody,
    }),
    routeDeps(),
  );
  assert.equal(badSigRes.status, 401);
  assert.equal(db.tables.razorpay_webhook_events.length, 0);

  // 2) Valid signature even with trailing newline in env secret cancels row and records event
  const okRes = await handleRazorpayWebhookPost(
    new Request('http://localhost/api/razorpay/webhook', {
      method: 'POST',
      headers: {
        'x-razorpay-signature': validSig,
        'x-razorpay-event-id': 'evt_dash_cancel_1',
        'content-type': 'application/json',
      },
      body: rawBody,
    }),
    routeDeps(),
  );
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.status, 'cancelled');
  assert.equal(db.tables.autopay_subscriptions[0].status, 'cancelled');
  assert.equal(db.tables.autopay_subscriptions[0].cancel_at_period_end, false);
  assert.equal(db.tables.autopay_subscriptions[0].cancelled_at, '2026-12-20T10:00:00.000Z');
  assert.equal(db.tables.razorpay_webhook_events.length, 1);
  assert.equal(db.tables.razorpay_webhook_events[0].event_key, 'subscription.cancelled:evt_dash_cancel_1');

  // 3) Missing razorpay_webhook_events table (42P01) still updates autopay_subscriptions instead of crashing
  const missingTableDb = {
    tables: createAutopayMockDb({
      autopay_subscriptions: [
        {
          id: 'sub-row-no-ledger',
          user_id: 'u-dash-2',
          razorpay_subscription_id: 'sub_dash_1',
          plan: 'pro',
          granted_plan: 'pro',
          billing_cycle: 'monthly',
          status: 'active',
          cancel_at_period_end: true,
          cancelled_at: '2026-12-20T10:00:00.000Z',
        },
      ],
    }),
    from(table) {
      if (table === 'razorpay_webhook_events') {
        return {
          insert: async () => ({
            data: null,
            error: { code: '42P01', message: 'relation "public.razorpay_webhook_events" does not exist' },
          }),
        };
      }
      return this.tables.from(table);
    },
  };
  const missingLedgerRes = await handleRazorpayWebhookPost(
    new Request('http://localhost/api/razorpay/webhook', {
      method: 'POST',
      headers: {
        'x-razorpay-signature': validSig,
        'x-razorpay-event-id': 'evt_missing_ledger',
        'content-type': 'application/json',
      },
      body: rawBody,
    }),
    routeDeps(missingTableDb),
  );
  assert.equal(missingLedgerRes.status, 200);
  assert.equal(missingTableDb.tables.tables.autopay_subscriptions[0].status, 'cancelled');
  assert.equal(missingTableDb.tables.tables.autopay_subscriptions[0].cancel_at_period_end, false);

  // 4) Non-missing DB failure returns 500 (not 400 Invalid payload) and rolls back ledger entry
  const failingUpdateBase = createAutopayMockDb({
    autopay_subscriptions: [
      {
        id: 'sub-row-err',
        user_id: 'u-err',
        razorpay_subscription_id: 'sub_dash_1',
        status: 'active',
      },
    ],
  });
  const failingUpdateDb = {
    tables: failingUpdateBase.tables,
    from(table) {
      const inner = failingUpdateBase.from(table);
      if (table === 'autopay_subscriptions') {
        const origUpdate = inner.update.bind(inner);
        inner.update = (vals) => {
          origUpdate(vals);
          return {
            eq: () => ({
              select: () => ({
                maybeSingle: async () => ({ data: null, error: { message: 'db write failure' } }),
              }),
            }),
          };
        };
      }
      return inner;
    },
  };
  const failRes = await handleRazorpayWebhookPost(
    new Request('http://localhost/api/razorpay/webhook', {
      method: 'POST',
      headers: {
        'x-razorpay-signature': validSig,
        'x-razorpay-event-id': 'evt_fail_1',
        'content-type': 'application/json',
      },
      body: rawBody,
    }),
    routeDeps(failingUpdateDb),
  );
  assert.equal(failRes.status, 500);
  assert.equal(failingUpdateDb.tables.razorpay_webhook_events.length, 0);
});
