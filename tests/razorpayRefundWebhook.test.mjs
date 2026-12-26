import assert from 'node:assert/strict';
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
  evaluateFullRefundStatus,
  processRefundWebhookEvent,
  SUPPORTED_REFUND_WEBHOOK_EVENTS,
} = await import('../src/lib/razorpayRefundHandlers.ts');
const { handleRazorpayWebhookPost } = await import('../src/lib/razorpayWebhookHandler.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function createRefundMockDb(initial = {}) {
  const tables = {
    profiles: (initial.profiles || []).map((r) => ({ ...r })),
    organizations: (initial.organizations || []).map((r) => ({ ...r })),
    subscriptions: (initial.subscriptions || []).map((r) => ({ ...r })),
    payments: (initial.payments || []).map((r) => ({ ...r })),
    razorpay_webhook_events: (initial.razorpay_webhook_events || []).map((r) => ({ ...r })),
  };

  return {
    tables,
    from(table) {
      let operation = 'select';
      let values = null;
      let returningSelect = false;
      const filters = [];
      let limitCount = null;

      function applyFilters(rows) {
        let out = rows.filter((row) =>
          filters.every((filter) => {
            if (filter.op === 'eq') return row[filter.col] === filter.val;
            if (filter.op === 'neq') return row[filter.col] !== filter.val;
            if (filter.op === 'in') return filter.val.includes(row[filter.col]);
            if (filter.op === 'is') {
              return filter.val === null ? row[filter.col] == null : row[filter.col] === filter.val;
            }
            return true;
          }),
        );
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
              table === 'razorpay_webhook_events' &&
              rows.some((r) => r.event_key === item.event_key)
            ) {
              return { data: null, error: { code: '23505', message: 'duplicate event_key' } };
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
          return {
            data: returningSelect ? matched.map((r) => ({ ...r })) : null,
            error: null,
          };
        }

        if (operation === 'delete') {
          const toDelete = new Set(applyFilters(rows));
          tables[table] = rows.filter((r) => !toDelete.has(r));
          return { data: null, error: null };
        }

        return { data: applyFilters(rows).map((r) => ({ ...r })), error: null };
      }

      const builder = {
        select() {
          if (operation !== 'select') returningSelect = true;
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
        in(col, val) {
          filters.push({ op: 'in', col, val });
          return builder;
        },
        is(col, val) {
          filters.push({ op: 'is', col, val });
          return builder;
        },
        limit(n) {
          limitCount = n;
          return builder;
        },
        async maybeSingle() {
          const res = runMutation();
          if (res.error) return res;
          return {
            data: Array.isArray(res.data) ? res.data[0] ?? null : res.data,
            error: null,
          };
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

test('refund.processed full refund revokes plan, marks firm org refunded, and stays idempotent', async () => {
  const db = createRefundMockDb({
    profiles: [
      {
        id: 'user-1',
        plan: 'pro',
        drafts_limit: 150,
        drafts_used: 9,
        plan_expires_at: '2027-01-25T00:00:00.000Z',
        razorpay_payment_id: 'pay_full_1',
        org_id: 'org-1',
      },
    ],
    organizations: [
      { id: 'org-1', plan_payment_id: 'pay_full_1', refunded_at: null },
    ],
    subscriptions: [{ id: 'user-1', plan: 'pro' }],
    payments: [
      {
        id: 'pay-row-1',
        user_id: 'user-1',
        razorpay_payment_id: 'pay_full_1',
        status: 'success',
      },
    ],
  });

  // 1) refund.processed payload without payment.entity falls back to fetchPayment to confirm full refund
  const firstResult = await processRefundWebhookEvent(db, {
    event: 'refund.processed',
    eventKey: 'refund.processed:evt_rp_1',
    payload: {
      payload: {
        refund: {
          entity: {
            id: 'rfnd_1',
            payment_id: 'pay_full_1',
            amount: 39900,
            status: 'processed',
          },
        },
      },
    },
    fetchPayment: async (id) => {
      assert.equal(id, 'pay_full_1');
      return {
        id: 'pay_full_1',
        amount: 39900,
        amount_refunded: 39900,
        status: 'refunded',
      };
    },
    now: new Date('2026-12-25T15:00:00.000Z'),
  });

  assert.equal(firstResult.status, 200);
  assert.equal(firstResult.body.reverted, true);
  assert.equal(db.tables.payments[0].status, 'refunded');
  assert.ok(db.tables.organizations[0].refunded_at);
  assert.equal(db.tables.profiles[0].plan, 'free');
  assert.equal(db.tables.profiles[0].plan_expires_at, null);
  assert.equal(db.tables.profiles[0].org_id, null);
  assert.equal(db.tables.subscriptions[0].plan, 'free');

  // 2) Replaying exact same refund.processed eventKey is deduplicated
  const duplicateEvent = await processRefundWebhookEvent(db, {
    event: 'refund.processed',
    eventKey: 'refund.processed:evt_rp_1',
    payload: {
      payload: {
        refund: { entity: { id: 'rfnd_1', payment_id: 'pay_full_1', amount: 39900, status: 'processed' } },
      },
    },
    fetchPayment: async () => {
      throw new Error('Duplicate event should short-circuit before fetching payment');
    },
  });
  assert.equal(duplicateEvent.status, 200);
  assert.equal(duplicateEvent.body.duplicate, true);

  // 3) Accompanying payment.refunded arriving afterwards for same paymentId is idempotent
  const pairedPaymentRefunded = await processRefundWebhookEvent(db, {
    event: 'payment.refunded',
    eventKey: 'payment.refunded:evt_pr_2',
    payload: {
      payload: {
        payment: {
          entity: {
            id: 'pay_full_1',
            amount: 39900,
            amount_refunded: 39900,
            status: 'refunded',
          },
        },
      },
    },
  });
  assert.equal(pairedPaymentRefunded.status, 200);
  assert.equal(pairedPaymentRefunded.body.reverted, false);
  assert.equal(pairedPaymentRefunded.body.alreadyProcessed, true);
});

test('refund.processed ignores partial refunds (both inline payment.entity and fetchPayment fallback)', async () => {
  const db = createRefundMockDb({
    profiles: [
      {
        id: 'user-partial',
        plan: 'pro',
        drafts_limit: 150,
        plan_expires_at: '2027-01-25T00:00:00.000Z',
        razorpay_payment_id: 'pay_part_1',
      },
    ],
    subscriptions: [{ id: 'user-partial', plan: 'pro' }],
    payments: [
      {
        id: 'pay-row-partial',
        user_id: 'user-partial',
        razorpay_payment_id: 'pay_part_1',
        status: 'success',
      },
    ],
  });

  // Inline payment entity with partial refund
  const partialInline = await processRefundWebhookEvent(db, {
    event: 'refund.processed',
    eventKey: 'refund.processed:evt_partial_1',
    payload: {
      payload: {
        refund: { entity: { id: 'rfnd_part_1', payment_id: 'pay_part_1', amount: 10000, status: 'processed' } },
        payment: { entity: { id: 'pay_part_1', amount: 39900, amount_refunded: 10000, status: 'captured' } },
      },
    },
  });
  assert.equal(partialInline.status, 200);
  assert.equal(partialInline.body.partial, true);
  assert.equal(partialInline.body.reverted, false);
  assert.equal(db.tables.profiles[0].plan, 'pro');
  assert.equal(db.tables.payments[0].status, 'success');

  // Refund-only payload verified as partial via fetchPayment
  const partialFetched = await processRefundWebhookEvent(db, {
    event: 'refund.processed',
    eventKey: 'refund.processed:evt_partial_2',
    payload: {
      payload: {
        refund: { entity: { id: 'rfnd_part_2', payment_id: 'pay_part_1', amount: 10000, status: 'processed' } },
      },
    },
    fetchPayment: async () => ({
      id: 'pay_part_1',
      amount: 39900,
      amount_refunded: 20000,
      status: 'captured',
    }),
  });
  assert.equal(partialFetched.status, 200);
  assert.equal(partialFetched.body.partial, true);
  assert.equal(db.tables.profiles[0].plan, 'pro');
  assert.equal(db.tables.payments[0].status, 'success');
});

test('webhook route keeps raw-body trimmed-secret verification and 500 error handling for payments and refunds', async () => {
  const cryptoMod = await import('node:crypto');
  const secret = 'whsec_refund_test';
  const body = JSON.stringify({ event: 'payment.captured', payload: {} });
  const sig = cryptoMod.default.createHmac('sha256', secret).update(body).digest('hex');

  const badSig = await handleRazorpayWebhookPost(
    new Request('http://localhost/api/razorpay/webhook', {
      method: 'POST',
      headers: { 'x-razorpay-signature': 'bad' },
      body,
    }),
    {
      adminDb: () => createRefundMockDb(),
      webhookSecret: `${secret}\n`,
      supportedRefundEvents: SUPPORTED_REFUND_WEBHOOK_EVENTS,
      processCapturedPaymentWebhook: async () => ({ status: 200, body: { received: true } }),
      processRefundWebhookEvent,
      fetchOrder: async () => ({ id: 'o1', amount: 100, currency: 'INR' }),
      fetchPayment: async () => ({ id: 'p1', amount: 100, status: 'captured' }),
      grantReferralRewards: async () => {},
    },
  );
  assert.equal(badSig.status, 401);

  const errRes = await handleRazorpayWebhookPost(
    new Request('http://localhost/api/razorpay/webhook', {
      method: 'POST',
      headers: { 'x-razorpay-signature': sig },
      body,
    }),
    {
      adminDb: () => createRefundMockDb(),
      webhookSecret: `${secret}\n`,
      supportedRefundEvents: SUPPORTED_REFUND_WEBHOOK_EVENTS,
      processCapturedPaymentWebhook: async () => {
        throw new Error('db outage');
      },
      processRefundWebhookEvent,
      fetchOrder: async () => ({ id: 'o1', amount: 100, currency: 'INR' }),
      fetchPayment: async () => ({ id: 'p1', amount: 100, status: 'captured' }),
      grantReferralRewards: async () => {},
    },
  );
  assert.equal(errRes.status, 500);
});

test('webhook route wires SUPPORTED_REFUND_WEBHOOK_EVENTS and full-refund evaluator handles edge cases', () => {
  assert.equal(SUPPORTED_REFUND_WEBHOOK_EVENTS.has('payment.refunded'), true);
  assert.equal(SUPPORTED_REFUND_WEBHOOK_EVENTS.has('refund.processed'), true);

  assert.deepEqual(
    evaluateFullRefundStatus({
      paymentEntity: { amount: 39900, amount_refunded: 39900, status: 'refunded' },
    }),
    { known: true, isFullRefund: true },
  );
  assert.deepEqual(
    evaluateFullRefundStatus({
      paymentEntity: { amount: 39900, amount_refunded: 19900, status: 'captured' },
    }),
    { known: true, isFullRefund: false },
  );

  const webhook = read('app/api/razorpay/webhook/route.ts');
  assert.match(webhook, /SUPPORTED_REFUND_WEBHOOK_EVENTS/);
  assert.match(webhook, /processRefundWebhookEvent/);
});
