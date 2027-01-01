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

const { handleFirmOwnerWelcome, handleFirmUsage } = await import('../src/lib/firmFeatureHandlers.ts');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function fakeDatabase({ profile, organization, membership = null, usage } = {}) {
  const rpcCalls = [];
  const writes = [];
  const tables = { profiles: profile, organizations: organization, organization_members: membership };

  function from(table) {
    let operation = 'select';
    let values;
    const filters = [];
    const matches = (row) => row && filters.every(({ field, value, isFilter }) =>
      isFilter ? row[field] === value : row[field] === value,
    );
    const query = {
      select() { return this; },
      update(updateValues) { operation = 'update'; values = updateValues; return this; },
      eq(field, value) { filters.push({ field, value }); return this; },
      is(field, value) { filters.push({ field, value, isFilter: true }); return this; },
      maybeSingle: async () => ({ data: matches(tables[table]) ? tables[table] : null, error: null }),
      then(resolve, reject) { return execute().then(resolve, reject); },
    };

    async function execute() {
      const row = tables[table];
      if (operation === 'update' && matches(row)) {
        Object.assign(row, values);
        writes.push({ table, values: { ...values } });
      }
      return { data: null, error: null };
    }

    return query;
  }

  return {
    rpcCalls,
    writes,
    tables,
    from,
    async rpc(name, args) {
      rpcCalls.push({ name, args });
      return { data: usage, error: null };
    },
  };
}

function deps(db, userId = 'owner-1') {
  return {
    requireUser: async () => ({ id: userId }),
    adminDb: () => db,
  };
}

function baseOrg(overrides = {}) {
  return {
    id: 'org-1',
    owner_id: 'owner-1',
    plan_started_at: new Date(Date.now() - 86400_000).toISOString(),
    plan_expires_at: new Date(Date.now() + 365 * 86400_000).toISOString(),
    refunded_at: null,
    seats_total: 3,
    plan_payment_id: 'payment-1',
    owner_welcome_dismissed_at: null,
    ...overrides,
  };
}

test('Firm usage endpoint returns only the authenticated user’s active Firm pool', async () => {
  const db = fakeDatabase({
    profile: { id: 'owner-1', org_id: 'org-1' },
    organization: baseOrg(),
    usage: {
      is_firm: true,
      used: 123,
      remaining: 377,
      period_start: '2026-06-01T00:00:00.000Z',
      period_end: '2027-01-01T00:00:00.000Z',
    },
  });
  const response = await handleFirmUsage(new Request('https://example.test/api/firm/usage'), deps(db));
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.isFirm, true);
  assert.equal(result.remaining, 377);
  assert.equal(result.limit, 500);
  assert.deepEqual(db.rpcCalls[0], {
    name: 'get_firm_draft_usage',
    args: { p_org_id: 'org-1', p_user_id: 'owner-1' },
  });
});

test('Firm welcome popup is owner-only and dismissal persists server-side', async () => {
  const db = fakeDatabase({
    profile: { id: 'owner-1', org_id: 'org-1', plan: 'firm' },
    organization: baseOrg(),
  });

  const getResponse = await handleFirmOwnerWelcome(
    new Request('https://example.test/api/firm/welcome'),
    deps(db),
  );
  assert.deepEqual(await getResponse.json(), { showNotice: true });

  const dismissResponse = await handleFirmOwnerWelcome(
    new Request('https://example.test/api/firm/welcome', { method: 'POST' }),
    deps(db),
  );
  assert.deepEqual(await dismissResponse.json(), { success: true });
  assert.ok(db.tables.organizations.owner_welcome_dismissed_at);

  const afterDismissal = await handleFirmOwnerWelcome(
    new Request('https://example.test/api/firm/welcome'),
    deps(db),
  );
  assert.deepEqual(await afterDismissal.json(), { showNotice: false });
  assert.equal(db.writes.length, 1);
});

test('active Firm members do not see the owner welcome popup', async () => {
  const db = fakeDatabase({
    profile: { id: 'member-1', org_id: 'org-1', plan: 'free' },
    organization: baseOrg(),
    membership: { id: 'member-row', org_id: 'org-1', user_id: 'member-1', status: 'active' },
  });
  const response = await handleFirmOwnerWelcome(
    new Request('https://example.test/api/firm/welcome'),
    deps(db, 'member-1'),
  );

  assert.deepEqual(await response.json(), { showNotice: false });
  assert.equal(db.writes.length, 0);
});

test('Phase B migration counts unexpired reservations and suppresses existing-account welcome notices', () => {
  const migration = read('supabase/migrations/20261212235000_firm_features_phase_b.sql');
  assert.match(migration, /owner_welcome_dismissed_at = pg_catalog\.transaction_timestamp\(\)/);
  assert.match(migration, /status = 'committed'\s+OR \(status = 'reserved' AND expires_at > now_at\)/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.get_firm_draft_usage\(uuid, uuid\) TO service_role/);
  assert.match(migration, /FROM PUBLIC, anon, authenticated/);

  const notice = read('src/components/Dashboard.tsx');
  assert.match(notice, /Congratulations, you(?:'|&apos;)ve just unlocked the highest version\./);
  assert.match(notice, /You(?:'|&apos;)re in our #1 priority list\./);

  const usageNotice = read('src/components/FirmDraftUsageNotice.tsx');
  assert.match(usageNotice, /pooled drafts left this month/);
  for (const file of [
    'src/components/Dashboard.tsx',
    'src/components/DraftGenerator.tsx',
    'src/components/DynamicDocumentForm.tsx',
    'src/components/SettingsPage.tsx',
    'src/components/PricingPage.tsx',
    'src/components/FirmAdminPage.tsx',
  ]) {
    assert.match(read(file), /FirmDraftUsageNotice/);
  }
});
