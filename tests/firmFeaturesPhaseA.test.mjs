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
  commitFirmDraft,
  getFirmContext,
  releaseFirmDraft,
  reserveFirmDraft,
} = await import('../src/lib/firmDraftUsage.ts');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function firmDb({ organization, membership = null, rpcResult = null } = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      let filters = {};
      return {
        select() { return this; },
        eq(field, value) { filters[field] = value; return this; },
        maybeSingle: async () => {
          if (table === 'organizations') return { data: organization, error: null };
          if (table === 'organization_members') return { data: membership, error: null };
          throw new Error(`Unexpected table ${table}`);
        },
      };
    },
    async rpc(name, args) {
      calls.push({ name, args });
      return { data: rpcResult, error: null };
    },
  };
}

test('Firm context requires an active member, unrefunded plan, and valid plan dates', async () => {
  const organization = {
    id: 'org-1',
    owner_id: 'owner-1',
    plan_started_at: '2026-01-01T00:00:00.000Z',
    plan_expires_at: '2027-01-01T00:00:00.000Z',
    refunded_at: null,
    seats_total: 3,
  };
  const now = new Date('2026-06-01T00:00:00.000Z');
  const activeDb = firmDb({
    organization,
    membership: { id: 'membership-1' },
  });
  const context = await getFirmContext(activeDb, 'member-1', 'org-1', now);
  assert.equal(context?.isActive, true);
  assert.equal(context?.isOwner, false);

  const expiredDb = firmDb({
    organization: { ...organization, plan_expires_at: '2026-05-01T00:00:00.000Z' },
    membership: { id: 'membership-1' },
  });
  const expired = await getFirmContext(expiredDb, 'member-1', 'org-1', now);
  assert.equal(expired?.isMember, true);
  assert.equal(expired?.isActive, false);

  const refundedDb = firmDb({
    organization: { ...organization, refunded_at: '2026-05-01T00:00:00.000Z' },
    membership: { id: 'membership-1' },
  });
  const refunded = await getFirmContext(refundedDb, 'member-1', 'org-1', now);
  assert.equal(refunded?.isActive, false);
});

test('Firm reservation helper uses server RPCs and requires an ID for successful reservations', async () => {
  const db = firmDb({ rpcResult: {
    allowed: true,
    reservation_id: 'reservation-1',
    used: 1,
    remaining: 499,
  } });
  const reservation = await reserveFirmDraft(db, 'org-1', 'member-1');
  assert.equal(reservation.allowed, true);
  assert.equal(reservation.reservation_id, 'reservation-1');
  assert.equal(db.calls[0].name, 'reserve_firm_draft');
  assert.equal(db.calls[0].args.p_org_id, 'org-1');
  assert.equal(db.calls[0].args.p_user_id, 'member-1');

  await commitFirmDraft(db, 'reservation-1');
  await releaseFirmDraft(db, 'reservation-1');
  assert.deepEqual(db.calls.slice(1).map(({ name }) => name), [
    'commit_firm_draft_reservation',
    'release_firm_draft_reservation',
  ]);
});

test('Phase A migration locks pooled reservations, enforces expiry, and closes protected client writes', () => {
  const migration = read('supabase/migrations/20261212233000_firm_features_phase_a.sql');
  assert.match(migration, /FROM public\.organizations\s+WHERE id = p_org_id\s+FOR UPDATE/);
  assert.match(migration, /v_used_count >= 500/);
  assert.match(migration, /plan_started_at \+ pg_catalog\.make_interval\(months => v_month_offset\)/);
  assert.match(migration, /period_start,\s+expires_at\s+\)\s+VALUES\s+\(\s+p_org_id,\s+p_user_id,\s+p_request_id,\s+v_period_start/s);
  assert.match(migration, /REVOKE INSERT, DELETE\s+ON TABLE public\.profiles\s+FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /REVOKE INSERT, UPDATE, DELETE\s+ON TABLE public\.subscriptions, public\.organizations,/);
  assert.match(migration, /REVOKE TRUNCATE, REFERENCES, TRIGGER/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.reserve_firm_draft\(uuid, uuid, uuid\) TO service_role/);
});

test('generation reserves atomically, releases failed calls, and commits successful Firm drafts', () => {
  const gemini = read('app/api/gemini/route.ts');
  assert.match(gemini, /reserveFirmDraft\(\s*supabaseAdmin,\s*firmContext\.organization\.id,\s*userId/s);
  assert.match(gemini, /releaseFirmDraft\(supabaseAdmin, reservedFirmReservationId\)/);
  assert.match(gemini, /commitFirmDraft\(supabaseAdmin, reservedFirmReservationId\)/);
  assert.match(gemini, /Your Firm has used all 500 pooled drafts/);
});

test('verified Firm payments establish the period anchor and full refunds deactivate the organization', () => {
  const verify = read('app/api/razorpay/verify/route.ts');
  assert.match(verify, /plan_started_at:\s*new Date\(\)\.toISOString\(\)/);
  assert.match(verify, /plan_payment_id:\s*razorpay_payment_id/);

  const webhook = read('app/api/razorpay/webhook/route.ts');
  assert.match(webhook, /\.from\('organizations'\)\s*\.update\(\{ refunded_at: new Date\(\)\.toISOString\(\) \}\)\s*\.eq\('plan_payment_id', payment\.razorpay_payment_id\)/s);
});
