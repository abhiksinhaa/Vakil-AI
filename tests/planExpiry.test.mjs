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
  computeNextPlanExpiry,
  getEffectivePlan,
  getEffectivePlanDetails,
  isEffectivePaidPlan,
} = await import('../src/lib/planExpiry.ts');
const { resolveServerEffectivePlan } = await import('../src/lib/planExpiryServer.ts');
const {
  applyVerifiedPlanEntitlement,
  processCapturedPaymentWebhook,
  validateOrderPaymentTerms,
} = await import('../src/lib/razorpayExpiryHandlers.ts');
const {
  handleExpirePlansCronRequest,
  isAuthorizedCronRequest,
  runExpirePlansCron,
} = await import('../src/lib/planExpiryCron.ts');
const {
  calculateDraftAllowance,
  checkAndHandlePlanExpiry,
  isProActive,
} = await import('../src/lib/userAccount.ts');
const { handleEmailDraft } = await import('../src/lib/securityHandlers.ts');
const { handleEnsureUserRecords } = await import('../src/lib/accountSecurityHandlers.ts');
const { PRICING_VERSION } = await import('../src/lib/plans.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function createMockDb(initialTables = {}) {
  const tables = {
    profiles: (initialTables.profiles || []).map((row) => ({ ...row })),
    organizations: (initialTables.organizations || []).map((row) => ({ ...row })),
    organization_members: (initialTables.organization_members || []).map((row) => ({ ...row })),
    subscriptions: (initialTables.subscriptions || []).map((row) => ({ ...row })),
    payments: (initialTables.payments || []).map((row) => ({ ...row })),
    drafts: (initialTables.drafts || []).map((row) => ({ ...row })),
    matters: (initialTables.matters || []).map((row) => ({ ...row })),
    tasks: (initialTables.tasks || []).map((row) => ({ ...row })),
    hearings: (initialTables.hearings || []).map((row) => ({ ...row })),
  };

  function matchOrClause(row, expr) {
    const parts = expr.split(',');
    return parts.some((part) => {
      if (part.startsWith('plan_expires_at.lte.')) {
        const threshold = part.slice('plan_expires_at.lte.'.length);
        return row.plan_expires_at != null && String(row.plan_expires_at) <= threshold;
      }
      if (part === 'refunded_at.not.is.null') {
        return row.refunded_at != null;
      }
      return false;
    });
  }

  return {
    tables,
    from(table) {
      let operation = 'select';
      let selectCols = '*';
      let selectOptions = null;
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
            if (filter.op === 'or') return matchOrClause(row, filter.expr);
            return true;
          }),
        );

        if (orderCol) {
          out = [...out].sort((a, b) => {
            const av = a[orderCol];
            const bv = b[orderCol];
            if (av === bv) return 0;
            const cmp = String(av) < String(bv) ? -1 : 1;
            return orderAsc ? cmp : -cmp;
          });
        }
        if (limitCount != null) {
          out = out.slice(0, limitCount);
        }
        return out;
      }

      function attachRelations(row) {
        const cloned = { ...row };
        if (table === 'profiles' && selectCols.includes('organizations')) {
          cloned.organizations = row.org_id
            ? tables.organizations.find((o) => o.id === row.org_id) ?? null
            : null;
        }
        return cloned;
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
              return { data: null, error: { code: '23505', message: 'duplicate key value' } };
            }
            const next = { id: item.id || `${table}-${rows.length + 1}`, ...item };
            rows.push(next);
            inserted.push({ ...next });
          }
          return { data: returningSelect ? inserted : null, error: null };
        }

        if (operation === 'update') {
          const matched = applyFilters(rows);
          for (const row of matched) {
            Object.assign(row, values);
          }
          return {
            data: returningSelect ? matched.map((r) => ({ ...r })) : null,
            error: null,
          };
        }

        if (operation === 'delete') {
          const toDelete = new Set(applyFilters(rows));
          tables[table] = rows.filter((row) => !toDelete.has(row));
          return { data: null, error: null };
        }

        if (selectOptions?.head && selectOptions?.count === 'exact') {
          const count = applyFilters(rows).length;
          return { count, data: null, error: null };
        }

        const selected = applyFilters(rows).map(attachRelations);
        return { data: selected, error: null };
      }

      const builder = {
        select(cols = '*', opts = null) {
          if (operation === 'select') {
            selectCols = cols;
            selectOptions = opts;
          } else {
            returningSelect = true;
          }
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
          if (op === 'is' && val === null) {
            filters.push({ op: 'not_is_null', col });
          }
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
        async single() {
          const res = runMutation();
          if (res.error) return res;
          const row = Array.isArray(res.data) ? res.data[0] ?? null : res.data;
          if (!row) return { data: null, error: { code: 'PGRST116', message: 'No rows' } };
          return { data: row, error: null };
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

test('effective plan helper treats expired personal and firm plans as free', () => {
  const now = new Date('2026-12-24T12:00:00.000Z');

  assert.equal(
    getEffectivePlan({ plan: 'pro', plan_expires_at: '2026-12-25T00:00:00.000Z' }, { now }),
    'pro',
  );
  assert.equal(
    getEffectivePlan({ plan: 'pro', plan_expires_at: '2026-12-24T11:59:59.000Z' }, { now }),
    'free',
  );
  assert.equal(
    getEffectivePlan({ plan: 'basic', plan_expires_at: '2026-12-24T12:00:00.000Z' }, { now }),
    'free',
  );

  const expiredDetails = getEffectivePlanDetails(
    { plan: 'basic', plan_expires_at: '2026-12-20T00:00:00.000Z' },
    { subscription: { plan: 'basic' }, now },
  );
  assert.equal(expiredDetails.plan, 'free');
  assert.equal(expiredDetails.isPaid, false);
  assert.equal(expiredDetails.isExpired, true);
  assert.equal(expiredDetails.reason, 'expired_paid');

  // Active firm vs expired/refunded firm
  assert.equal(
    isEffectivePaidPlan(
      {
        plan: 'free',
        org_id: 'org-1',
        organizations: {
          id: 'org-1',
          plan_started_at: '2026-12-01T00:00:00.000Z',
          plan_expires_at: '2027-01-01T00:00:00.000Z',
          refunded_at: null,
        },
      },
      { now },
    ),
    true,
  );
  assert.equal(
    getEffectivePlan(
      {
        plan: 'firm',
        org_id: 'org-1',
        organizations: {
          id: 'org-1',
          plan_started_at: '2026-11-01T00:00:00.000Z',
          plan_expires_at: '2026-12-01T00:00:00.000Z',
          refunded_at: null,
        },
      },
      { now },
    ),
    'free',
  );
  assert.equal(
    getEffectivePlan(
      {
        plan: 'firm',
        org_id: 'org-1',
        organizations: {
          id: 'org-1',
          plan_started_at: '2026-12-01T00:00:00.000Z',
          plan_expires_at: '2027-01-01T00:00:00.000Z',
          refunded_at: '2026-12-10T00:00:00.000Z',
        },
      },
      { now },
    ),
    'free',
  );
});

test('server feature checks (draft allowance, email-draft, ensure-records, chat) reject expired plans and sync state', async () => {
  const now = new Date('2026-12-24T12:00:00.000Z');

  // Expired paid profile falls back to free trial ended / free allowance in calculateDraftAllowance
  const expiredProfile = {
    id: 'user-expired',
    plan: 'pro',
    drafts_limit: 150,
    drafts_used: 0,
    plan_expires_at: '2026-12-20T00:00:00.000Z',
    created_at: '2026-12-01T00:00:00.000Z',
  };
  const allowance = await calculateDraftAllowance(expiredProfile, 'user-expired', createMockDb(), now);
  assert.equal(allowance.isPro, false);
  assert.equal(allowance.allowed, false);
  assert.equal(allowance.reason, 'trial_ended');

  const expiryCheck = await checkAndHandlePlanExpiry('user-expired', expiredProfile);
  assert.equal(expiryCheck.plan, 'free');
  assert.equal(expiryCheck.reset, true);
  assert.equal(isProActive({ plan: 'pro' }, expiredProfile), false);

  // handleEmailDraft denies an expired user even when subscriptions.plan still says 'pro'
  const db = createMockDb({
    drafts: [
      {
        id: 'draft-1',
        user_id: 'user-expired',
        org_id: null,
        created_by: null,
        generated_draft: 'Legal notice body',
        draft_type: 'Legal Notice',
      },
    ],
    profiles: [{ ...expiredProfile, referral_code: 'REF123', theme: 'light' }],
    subscriptions: [{ id: 'user-expired', plan: 'pro', drafts_used: 0, chat_count: 0, drafts_count: 0 }],
  });

  const emailRes = await handleEmailDraft(
    new Request('http://localhost/api/email-draft', {
      method: 'POST',
      body: JSON.stringify({ draftId: 'draft-1', recipientEmail: 'client@example.com' }),
    }),
    {
      requireUser: async () => ({ id: 'user-expired' }),
      adminDb: () => db,
    },
  );
  assert.equal(emailRes.status, 403);

  // resolveServerEffectivePlan + handleEnsureUserRecords sync expired profile & subscription back to free
  const ensureRes = await handleEnsureUserRecords(
    new Request('http://localhost/api/account/ensure-records', { method: 'POST' }),
    {
      requireUser: async () => ({ id: 'user-expired' }),
      adminDb: () => db,
    },
  );
  assert.equal(ensureRes.status, 200);
  const ensureJson = await ensureRes.json();
  assert.equal(ensureJson.profile.plan, 'free');
  assert.equal(ensureJson.subscription.plan, 'free');

  // Direct resolveServerEffectivePlan also clears org_id on expired firm
  const firmDb = createMockDb({
    profiles: [{ id: 'firm-member', plan: 'firm', org_id: 'org-exp', drafts_limit: 500 }],
    organizations: [
      {
        id: 'org-exp',
        owner_id: 'firm-owner',
        plan_started_at: '2026-11-01T00:00:00.000Z',
        plan_expires_at: '2026-12-01T00:00:00.000Z',
        refunded_at: null,
      },
    ],
    organization_members: [{ id: 'm1', org_id: 'org-exp', user_id: 'firm-member', status: 'active' }],
    subscriptions: [{ id: 'firm-member', plan: 'firm' }],
  });

  const resolvedFirm = await resolveServerEffectivePlan(firmDb, 'firm-member', { now, syncExpired: true });
  assert.equal(resolvedFirm.details.plan, 'free');
  assert.equal(resolvedFirm.details.reason, 'expired_firm');
  assert.equal(firmDb.tables.profiles[0].plan, 'free');
  assert.equal(firmDb.tables.profiles[0].org_id, null);
  assert.equal(firmDb.tables.subscriptions[0].plan, 'free');
});

test('computeNextPlanExpiry handles monthly, annual, leap/end-of-month clamping, and early renewal extension', () => {
  const now = new Date('2026-12-24T10:00:00.000Z');

  // Fresh purchase
  assert.equal(
    computeNextPlanExpiry({ currentExpiresAt: null, billingCycle: 'monthly', now }).toISOString(),
    '2027-01-24T10:00:00.000Z',
  );
  assert.equal(
    computeNextPlanExpiry({ currentExpiresAt: null, billingCycle: 'annual', now }).toISOString(),
    '2027-12-24T10:00:00.000Z',
  );

  // Past expiry resets from now
  assert.equal(
    computeNextPlanExpiry({
      currentExpiresAt: '2026-12-01T00:00:00.000Z',
      billingCycle: 'monthly',
      now,
    }).toISOString(),
    '2027-01-24T10:00:00.000Z',
  );

  // Early renewal extends from current future expiry
  assert.equal(
    computeNextPlanExpiry({
      currentExpiresAt: '2027-01-15T10:00:00.000Z',
      billingCycle: 'monthly',
      now,
    }).toISOString(),
    '2027-02-15T10:00:00.000Z',
  );
  assert.equal(
    computeNextPlanExpiry({
      currentExpiresAt: '2027-01-15T10:00:00.000Z',
      billingCycle: 'annual',
      now,
    }).toISOString(),
    '2028-01-15T10:00:00.000Z',
  );

  // Month-end clamping: Jan 31 + 1 month -> Feb 28 (non-leap 2027)
  assert.equal(
    computeNextPlanExpiry({
      currentExpiresAt: '2027-01-31T08:30:00.000Z',
      billingCycle: 'monthly',
      now,
    }).toISOString(),
    '2027-02-28T08:30:00.000Z',
  );
});

test('early renewal and webhook activation extend active expiry cleanly and are idempotent per payment ID', async () => {
  const now = new Date('2026-12-24T12:00:00.000Z');
  const db = createMockDb({
    profiles: [
      {
        id: 'user-1',
        email: 'u1@example.com',
        plan: 'pro',
        drafts_limit: 150,
        drafts_used: 12,
        plan_expires_at: '2027-01-10T12:00:00.000Z',
        org_id: null,
      },
    ],
    subscriptions: [{ id: 'user-1', plan: 'pro' }],
  });

  const order = {
    id: 'order_1',
    amount: 39900,
    notes: {
      userId: 'user-1',
      plan: 'pro',
      billingCycle: 'monthly',
      pricingVersion: PRICING_VERSION,
    },
  };
  assert.equal(validateOrderPaymentTerms(order).ok, true);

  // First capture via webhook extends from 2027-01-10 -> 2027-02-10
  const firstWebhook = await processCapturedPaymentWebhook(db, {
    paymentEntity: { id: 'pay_1', order_id: 'order_1', status: 'captured' },
    fetchOrder: async () => order,
    now,
  });
  assert.equal(firstWebhook.status, 200);
  assert.equal(firstWebhook.body.applied, true);
  assert.equal(db.tables.profiles[0].plan_expires_at, '2027-02-10T12:00:00.000Z');
  assert.equal(db.tables.payments.length, 1);

  // Replay of the same payment ID via webhook must NOT extend again
  const duplicateWebhook = await processCapturedPaymentWebhook(db, {
    paymentEntity: { id: 'pay_1', order_id: 'order_1', status: 'captured' },
    fetchOrder: async () => order,
    now,
  });
  assert.equal(duplicateWebhook.status, 200);
  assert.equal(duplicateWebhook.body.alreadyProcessed, true);
  assert.equal(db.tables.profiles[0].plan_expires_at, '2027-02-10T12:00:00.000Z');

  // Firm early renewal updates org and all active members' expiry
  const firmRenewalDb = createMockDb({
    profiles: [
      { id: 'owner-1', email: 'o@firm.in', plan: 'firm', drafts_limit: 500, org_id: 'org-1', plan_expires_at: '2027-01-10T00:00:00.000Z' },
      { id: 'member-1', email: 'm@firm.in', plan: 'firm', drafts_limit: 500, org_id: 'org-1', plan_expires_at: '2027-01-10T00:00:00.000Z' },
    ],
    organizations: [
      {
        id: 'org-1',
        owner_id: 'owner-1',
        seats_total: 3,
        drafts_limit: 500,
        plan_started_at: '2026-12-10T00:00:00.000Z',
        plan_expires_at: '2027-01-10T00:00:00.000Z',
        refunded_at: null,
      },
    ],
    organization_members: [
      { id: 'om-1', org_id: 'org-1', user_id: 'owner-1', status: 'active' },
      { id: 'om-2', org_id: 'org-1', user_id: 'member-1', status: 'active' },
    ],
    subscriptions: [
      { id: 'owner-1', plan: 'firm' },
      { id: 'member-1', plan: 'firm' },
    ],
  });

  const appliedFirm = await applyVerifiedPlanEntitlement(firmRenewalDb, {
    userId: 'owner-1',
    plan: 'firm',
    billingCycle: 'annual',
    draftsLimit: 500,
    paymentId: 'pay_firm_2',
    now,
  });
  assert.equal(appliedFirm.expiresAt, '2028-01-10T00:00:00.000Z');
  assert.equal(firmRenewalDb.tables.organizations[0].plan_expires_at, '2028-01-10T00:00:00.000Z');
  assert.equal(firmRenewalDb.tables.profiles[0].plan_expires_at, '2028-01-10T00:00:00.000Z');
  assert.equal(firmRenewalDb.tables.profiles[1].plan_expires_at, '2028-01-10T00:00:00.000Z');
});

test('expire-plans cron verifies CRON_SECRET, paginates firm and personal expiries, and preserves user data', async () => {
  const prevSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'super-secret-cron-token';

  try {
    assert.equal(
      isAuthorizedCronRequest(new Request('http://localhost/api/cron/expire-plans')).authorized,
      false,
    );
    assert.equal(
      isAuthorizedCronRequest(
        new Request('http://localhost/api/cron/expire-plans', {
          headers: { Authorization: 'Bearer wrong-token' },
        }),
      ).authorized,
      false,
    );
    assert.equal(
      isAuthorizedCronRequest(
        new Request('http://localhost/api/cron/expire-plans', {
          headers: { Authorization: 'Bearer super-secret-cron-token' },
        }),
      ).authorized,
      true,
    );

    const unauthorizedRes = await handleExpirePlansCronRequest(
      new Request('http://localhost/api/cron/expire-plans'),
      { adminDb: () => createMockDb(), cronSecret: 'super-secret-cron-token' },
    );
    assert.equal(unauthorizedRes.status, 401);

    const now = new Date('2026-12-24T12:00:00.000Z');
    const db = createMockDb({
      organizations: [
        {
          id: 'org-1-exp',
          owner_id: 'owner-exp',
          plan_started_at: '2026-11-01T00:00:00.000Z',
          plan_expires_at: '2026-12-20T00:00:00.000Z',
          refunded_at: null,
        },
        {
          id: 'org-2-exp',
          owner_id: 'owner-exp-2',
          plan_started_at: '2026-11-01T00:00:00.000Z',
          plan_expires_at: '2026-12-21T00:00:00.000Z',
          refunded_at: null,
        },
        {
          id: 'org-3-active',
          owner_id: 'owner-active',
          plan_started_at: '2026-12-01T00:00:00.000Z',
          plan_expires_at: '2027-02-01T00:00:00.000Z',
          refunded_at: null,
        },
      ],
      profiles: [
        { id: 'u1', plan: 'firm', org_id: 'org-1-exp', plan_expires_at: '2026-12-20T00:00:00.000Z', drafts_limit: 500, drafts_used: 20 },
        { id: 'u2', plan: 'firm', org_id: 'org-1-exp', plan_expires_at: '2026-12-20T00:00:00.000Z', drafts_limit: 500, drafts_used: 5 },
        { id: 'u3', plan: 'firm', org_id: 'org-2-exp', plan_expires_at: '2026-12-21T00:00:00.000Z', drafts_limit: 500, drafts_used: 8 },
        { id: 'u4', plan: 'firm', org_id: 'org-3-active', plan_expires_at: '2027-02-01T00:00:00.000Z', drafts_limit: 500, drafts_used: 15 },
        { id: 'u5', plan: 'pro', org_id: null, plan_expires_at: '2026-12-10T00:00:00.000Z', drafts_limit: 150, drafts_used: 11 },
        { id: 'u6', plan: 'basic', org_id: null, plan_expires_at: '2026-12-11T00:00:00.000Z', drafts_limit: 40, drafts_used: 3 },
        { id: 'u7', plan: 'pro', org_id: null, plan_expires_at: '2026-12-12T00:00:00.000Z', drafts_limit: 150, drafts_used: 4 },
        { id: 'u8', plan: 'basic', org_id: null, plan_expires_at: null, drafts_limit: 40, drafts_used: 1 }, // untouched legacy missing expiry
        { id: 'u9', plan: 'pro', org_id: null, plan_expires_at: '2027-03-01T00:00:00.000Z', drafts_limit: 150, drafts_used: 7 }, // untouched active
      ],
      subscriptions: [
        { id: 'u1', plan: 'firm' },
        { id: 'u2', plan: 'firm' },
        { id: 'u3', plan: 'firm' },
        { id: 'u4', plan: 'firm' },
        { id: 'u5', plan: 'pro' },
        { id: 'u6', plan: 'basic' },
        { id: 'u7', plan: 'pro' },
        { id: 'u8', plan: 'basic' },
        { id: 'u9', plan: 'pro' },
      ],
      drafts: [{ id: 'd1', user_id: 'u5' }, { id: 'd2', user_id: 'u1' }],
      matters: [{ id: 'm1', user_id: 'u5' }],
      tasks: [{ id: 't1', user_id: 'u6' }],
      hearings: [{ id: 'h1', user_id: 'u7' }],
    });

    const summary = await runExpirePlansCron(db, { now, batchSize: 2 });
    assert.equal(summary.firmUsersDowngraded, 3);
    assert.equal(summary.personalUsersDowngraded, 3);
    assert.equal(summary.totalDowngraded, 6);
    assert.ok(summary.firmPages >= 1);
    assert.ok(summary.personalPages >= 2);

    for (const id of ['u1', 'u2', 'u3', 'u5', 'u6', 'u7']) {
      const profile = db.tables.profiles.find((r) => r.id === id);
      const sub = db.tables.subscriptions.find((r) => r.id === id);
      assert.equal(profile.plan, 'free');
      assert.equal(profile.plan_expires_at, null);
      assert.equal(profile.org_id, null);
      assert.equal(sub.plan, 'free');
    }

    // Active Firm user, active personal user, and missing-expiry legacy row remain untouched
    assert.equal(db.tables.profiles.find((r) => r.id === 'u4').plan, 'firm');
    assert.equal(db.tables.profiles.find((r) => r.id === 'u8').plan, 'basic');
    assert.equal(db.tables.profiles.find((r) => r.id === 'u9').plan, 'pro');

    // User content is never deleted on downgrade
    assert.equal(db.tables.drafts.length, 2);
    assert.equal(db.tables.matters.length, 1);
    assert.equal(db.tables.tasks.length, 1);
    assert.equal(db.tables.hearings.length, 1);
  } finally {
    if (prevSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevSecret;
  }
});

test('cron, migration, and webhook wiring stay connected', () => {
  const vercelConfig = JSON.parse(read('vercel.json'));
  assert.ok(vercelConfig.crons.some((c) => c.path === '/api/cron/expire-plans'));

  const migration = read('supabase/migrations/20261224143000_plan_expiry_tracking.sql');
  assert.match(migration, /ADD COLUMN IF NOT EXISTS billing_cycle text/);
  assert.match(migration, /Non-destructive rollback:/);
  assert.doesNotMatch(migration, /^\s*(DELETE|TRUNCATE|DROP TABLE)\s/im);

  const webhook = read('app/api/razorpay/webhook/route.ts');
  assert.match(webhook, /payment\.captured/);
  assert.match(webhook, /processCapturedPaymentWebhook/);
});
