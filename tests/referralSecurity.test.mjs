import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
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

const { handleApplyReferral } = await import('../src/lib/referralSecurityHandlers.ts');
const { isFirmReferralRestricted } = await import('../src/lib/referralEligibility.ts');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function makeDb({
  referrer = { id: 'referrer-id', referral_code: 'ABC123' },
  existing = null,
  insertError = null,
  organizations = [],
  organizationMembers = [],
} = {}) {
  const rows = {
    referrals: existing ? [{ ...existing }] : [],
    profiles: [],
    organizations: organizations.map((row) => ({ ...row })),
    organization_members: organizationMembers.map((row) => ({ ...row })),
  };
  const writes = [];

  function from(table) {
    let operation = 'select';
    let values;
    const filters = [];
    const query = {
      select() { return this; },
      eq(field, value) { filters.push([field, value]); return this; },
      limit() { return this; },
      maybeSingle() { return Promise.resolve(execute(true)); },
      insert(insertValues) { operation = 'insert'; values = insertValues; return this; },
      update(updateValues) { operation = 'update'; values = updateValues; return this; },
      then(resolve, reject) { return Promise.resolve(execute(false)).then(resolve, reject); },
    };

    function execute(single) {
      const data = rows[table] ?? [];
      const selected = table === 'profiles' ? [referrer] : data;
      const matched = selected.filter((row) => filters.every(([field, value]) => row[field] === value));
      if (operation === 'select') return { data: single ? matched[0] ?? null : matched, error: null };
      if (operation === 'insert') {
        if (insertError) return { data: null, error: insertError };
        const inserts = Array.isArray(values) ? values : [values];
        data.push(...inserts.map((row) => ({ ...row })));
        rows[table] = data;
        writes.push({ table, operation, values: inserts });
        return { data: null, error: null };
      }
      matched.forEach((row) => Object.assign(row, values));
      writes.push({ table, operation, values, rows: matched });
      return { data: null, error: null };
    }
    return query;
  }

  return { rows, writes, from };
}

function request(referralCode = 'ABC123') {
  return new Request('https://example.test/api/referrals/apply', {
    method: 'POST',
    headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
    body: JSON.stringify({ referralCode }),
  });
}

test('referral apply stores pending referrals and blocks ID or email self-referrals', async () => {
  const db = makeDb();
  const dependencies = {
    requireUser: async () => ({ id: 'new-user', email: 'new@example.test' }),
    adminDb: () => db,
    getUserEmail: async () => 'referrer@example.test',
  };

  const selfById = await handleApplyReferral(request(), {
    ...dependencies,
    requireUser: async () => ({ id: 'referrer-id', email: 'owner@example.test' }),
  });
  assert.equal((await selfById.json()).applied, false);

  const selfByEmail = await handleApplyReferral(request(), {
    ...dependencies,
    requireUser: async () => ({ id: 'other-user', email: ' Referrer@Example.test ' }),
  });
  assert.equal((await selfByEmail.json()).applied, false);
  assert.equal(db.writes.length, 0);

  const response = await handleApplyReferral(request(), dependencies);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).applied, true);
  assert.equal(db.rows.referrals[0].status, 'pending');
  assert.equal(db.rows.referrals[0].referred_email, 'new@example.test');
  assert.equal(db.writes.some((write) => write.table === 'subscriptions'), false);
});

test('duplicate referral constraint conflicts are treated as already applied', async () => {
  const db = makeDb({ insertError: { code: '23505', message: 'unique violation' } });
  const response = await handleApplyReferral(request(), {
    requireUser: async () => ({ id: 'new-user', email: 'new@example.test' }),
    adminDb: () => db,
    getUserEmail: async () => 'referrer@example.test',
  });

  assert.equal(response.status, 200);
  assert.equal((await response.json()).applied, false);
});

test('firm owners and active members cannot apply referrals', async () => {
  const user = { id: 'firm-user', email: 'firm@example.test' };
  const dependencies = (db) => ({
    requireUser: async () => user,
    adminDb: () => db,
    getUserEmail: async () => 'referrer@example.test',
  });

  const ownerDb = makeDb({ organizations: [{ id: 'firm-1', owner_id: user.id }] });
  const ownerResponse = await handleApplyReferral(request(), dependencies(ownerDb));
  assert.equal(ownerResponse.status, 403);
  assert.equal(ownerDb.writes.length, 0);

  const memberDb = makeDb({
    organizationMembers: [{ id: 'member-1', user_id: user.id, status: 'active' }],
  });
  const memberResponse = await handleApplyReferral(request(), dependencies(memberDb));
  assert.equal(memberResponse.status, 403);
  assert.equal(memberDb.writes.length, 0);

  const inactiveDb = makeDb({
    organizationMembers: [{ id: 'member-2', user_id: user.id, status: 'inactive' }],
  });
  const inactiveResponse = await handleApplyReferral(request(), dependencies(inactiveDb));
  assert.equal(inactiveResponse.status, 200);
  assert.equal(inactiveDb.rows.referrals[0].status, 'pending');
});

test('firm owners and active members cannot be referral-code owners', async () => {
  const dependencies = (db) => ({
    requireUser: async () => ({ id: 'new-user', email: 'new@example.test' }),
    adminDb: () => db,
    getUserEmail: async () => 'referrer@example.test',
  });

  const firmOwnerDb = makeDb({
    organizations: [{ id: 'firm-1', owner_id: 'referrer-id' }],
  });
  const ownerCodeResponse = await handleApplyReferral(request(), dependencies(firmOwnerDb));
  assert.equal(ownerCodeResponse.status, 403);
  assert.equal(firmOwnerDb.writes.length, 0);

  const firmMemberDb = makeDb({
    organizationMembers: [{ id: 'member-1', user_id: 'referrer-id', status: 'active' }],
  });
  const memberCodeResponse = await handleApplyReferral(request(), dependencies(firmMemberDb));
  assert.equal(memberCodeResponse.status, 403);
  assert.equal(firmMemberDb.writes.length, 0);
});

test('firm account profile state hides referral access in the client', () => {
  assert.equal(isFirmReferralRestricted({ plan: 'firm' }, 'owner'), true);
  assert.equal(isFirmReferralRestricted({ org_id: 'firm-1' }, 'member'), true);
  assert.equal(
    isFirmReferralRestricted({ organizations: { owner_id: 'owner' } }, 'owner'),
    true,
  );
  assert.equal(isFirmReferralRestricted({ plan: 'pro', org_id: null }, 'user'), false);

  const navbar = read('src/components/Navbar.tsx');
  const settings = read('src/components/SettingsPage.tsx');
  const referPage = read('src/components/ReferAndEarn.tsx');
  assert.match(navbar, /href !== '\/refer'/);
  assert.match(navbar, /isFirmReferralRestricted/);
  assert.match(settings, /!isFirmReferralRestricted\(profile/);
  assert.match(referPage, /A referral counts only when your friend buys a Basic or Pro plan\./);
});

test('referral reward lookup is tied to a completed payment and protected tables', () => {
  const applyRoute = read('app/api/referrals/apply/route.ts');
  const paymentRoute = read('app/api/razorpay/verify/route.ts');
  const draftPaymentRoute = read('app/api/razorpay/verify-draft/route.ts');
  const rewards = read('src/lib/referralRewards.ts');
  const account = read('src/lib/userAccount.ts');
  const migration = read('supabase/migrations/20261212143000_secure_referral_rewards.sql');
  const paymentInsert = paymentRoute.indexOf(".from('payments')\n    .insert");

  assert.match(applyRoute, /handleApplyReferral/);
  assert.match(paymentRoute, /grantReferralRewardsForPayment\(supabaseAdmin, razorpay_payment_id\)/);
  assert.ok(paymentInsert >= 0);
  assert.ok(paymentRoute.indexOf('await grantReferralRewardsForPayment', paymentInsert) > paymentInsert);
  assert.match(draftPaymentRoute, /\.from\('payments'\)\.insert/);
  assert.match(rewards, /catch \(error\)/);
  assert.match(account, /\.not\('completed_payment_id', 'is', null\)/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'legacy'/);
  assert.match(migration, /ADD CONSTRAINT referrals_referred_user_id_unique UNIQUE \(referred_user_id\)/);
  assert.match(migration, /auth\.users/);
  assert.match(migration, /email_confirmed_at/);
  assert.match(migration, /NEW\.plan NOT IN \('basic', 'pro'\)/);
  assert.match(migration, /p\.plan IN \('basic', 'pro'\)/);
  assert.match(migration, /EXCEPTION WHEN OTHERS/);
  assert.match(migration, /completed_payment_id = NEW\.razorpay_payment_id/);
  assert.match(migration, /require_verified_referral_completion/);
  assert.match(migration, /REVOKE INSERT, UPDATE, DELETE ON TABLE/);
  assert.match(migration, /ARRAY\['referrals', 'payments', 'subscriptions'\]/);
  assert.match(migration, /HAVING referred_user_id IS NULL OR count\(\*\) > 1/);
});
