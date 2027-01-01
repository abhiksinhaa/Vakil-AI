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
  handleDeleteAccount,
  handleEnsureUserRecords,
  handleOrgInvite,
  handleOrgRemove,
  handleRecordDraftUsage,
} = await import('../src/lib/accountSecurityHandlers.ts');
const { sanitizeProfileUpdates } = await import('../src/lib/profileUpdateFields.ts');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function fakeDatabase(seed = {}) {
  const tables = Object.fromEntries(
    Object.entries(seed).map(([table, rows]) => [table, rows.map((row) => ({ ...row }))]),
  );
  const writes = [];
  const rpcCalls = [];

  function from(table) {
    tables[table] ??= [];
    let operation = 'select';
    let values;
    let filters = [];
    let countRequested = false;
    let headOnly = false;
    let returning = false;

    const matches = (row) => filters.every(({ op, field, value }) => {
      if (op === 'eq') return row[field] === value;
      if (op === 'neq') return row[field] !== value;
      if (op === 'is') return row[field] === value;
      return true;
    });

    const query = {
      select(_columns, options = {}) {
        countRequested = options.count === 'exact';
        headOnly = options.head === true;
        if (operation !== 'select') returning = true;
        return this;
      },
      eq(field, value) { filters.push({ op: 'eq', field, value }); return this; },
      neq(field, value) { filters.push({ op: 'neq', field, value }); return this; },
      is(field, value) { filters.push({ op: 'is', field, value }); return this; },
      limit() { return this; },
      insert(insertValues) { operation = 'insert'; values = insertValues; return this; },
      update(updateValues) { operation = 'update'; values = updateValues; return this; },
      delete() { operation = 'delete'; return this; },
      maybeSingle() { return Promise.resolve(execute(true)); },
      then(resolve, reject) { return Promise.resolve(execute(false)).then(resolve, reject); },
    };

    function execute(single) {
      const rows = tables[table];
      if (operation === 'select') {
        const found = rows.filter(matches);
        if (countRequested) return { data: headOnly ? null : found, count: found.length, error: null };
        if (single) return { data: found[0] ?? null, error: null };
        return { data: found, error: null };
      }

      if (operation === 'insert') {
        const inserts = Array.isArray(values) ? values : [values];
        rows.push(...inserts.map((row) => ({ ...row })));
        writes.push({ table, operation, values: inserts });
        return { data: null, error: null };
      }

      if (operation === 'update') {
        const updated = rows.filter(matches);
        updated.forEach((row) => Object.assign(row, values));
        writes.push({ table, operation, values: { ...values }, rows: updated });
        return { data: returning || single ? updated[0] ?? null : null, error: null };
      }

      const remaining = rows.filter((row) => !matches(row));
      const removed = rows.length - remaining.length;
      tables[table] = remaining;
      writes.push({ table, operation, removed });
      return { data: null, error: null };
    }

    return query;
  }

  async function rpc(name, args) {
    rpcCalls.push({ name, args });
    if (name === 'create_firm_invite') {
      tables.organization_members.push({
        id: `invite-${tables.organization_members.length + 1}`,
        org_id: args.p_org_id,
        invited_email: args.p_invited_email,
        status: 'invited',
      });
    }
    return { data: 'rpc-result', error: null };
  }

  return { tables, writes, rpcCalls, from, rpc };
}

function jsonRequest(body, token = 'valid-token') {
  return new Request('https://example.test/api', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } : {},
    body: JSON.stringify(body),
  });
}

test('signup initializes profile and subscription with server-owned defaults', async () => {
  const db = fakeDatabase();
  const response = await handleEnsureUserRecords(jsonRequest({ plan: 'firm', drafts_used: 900 }), {
    requireUser: async () => ({
      id: 'new-user',
      email: 'new@example.com',
      user_metadata: { full_name: 'New User' },
    }),
    adminDb: () => db,
  });
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.profile.id, 'new-user');
  assert.equal(result.profile.full_name, 'New User');
  assert.equal(result.profile.plan, 'free');
  assert.equal(result.profile.drafts_used, 0);
  assert.equal(result.subscription.plan, 'free');
  assert.deepEqual(db.writes.map(({ table }) => table), ['profiles', 'subscriptions']);
});

test('account initialization leaves pending firm invitations untouched until explicit acceptance', async () => {
  const db = fakeDatabase({
    organization_members: [{
      id: 'invite-1',
      org_id: 'org-1',
      invited_email: 'new@example.com',
      user_id: null,
      status: 'invited',
    }],
  });
  const response = await handleEnsureUserRecords(jsonRequest({}), {
    requireUser: async () => ({ id: 'new-user', email: 'new@example.com' }),
    adminDb: () => db,
  });
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.profile.org_id, undefined);
  assert.equal(db.tables.organization_members[0].status, 'invited');
  assert.equal(db.tables.organization_members[0].user_id, null);
});

test('profile edit allowlist accepts settings and rejects entitlement fields', () => {
  assert.deepEqual(sanitizeProfileUpdates({ theme: 'light', full_name: 'A User' }), {
    theme: 'light',
    full_name: 'A User',
  });
  assert.throws(() => sanitizeProfileUpdates({ plan: 'firm' }), /cannot be edited from the client/);
  assert.throws(() => sanitizeProfileUpdates({ org_id: 'another-firm' }), /cannot be edited from the client/);

  const userAccount = read('src/lib/userAccount.ts');
  assert.match(userAccount, /\.from\('profiles'\)\s*\.update\(/);
  assert.doesNotMatch(userAccount, /\.from\('profiles'\)\s*\.upsert\(/);
});

test('only the bearer-authenticated firm owner can invite or remove members', async () => {
  const db = fakeDatabase({
    organizations: [{ id: 'org-1', owner_id: 'owner-1', seats_total: 3, name: 'Firm' }],
    organization_members: [
      { id: 'owner-membership', org_id: 'org-1', user_id: 'owner-1', status: 'active' },
      { id: 'member-1', org_id: 'org-1', user_id: 'member-1', status: 'active' },
    ],
    profiles: [{ id: 'member-1', org_id: 'org-1' }],
  });
  const deps = {
    requireUser: async (req) => {
      if (!req.headers.get('authorization')?.startsWith('Bearer ')) throw new Error('Unauthorized');
      return { id: 'not-owner' };
    },
    adminDb: () => db,
  };
  const unauthenticated = await handleOrgInvite(
    jsonRequest({ email: 'x@example.com', orgId: 'org-1' }, null),
    deps,
  );
  assert.equal(unauthenticated.status, 401);

  const forgedInvite = await handleOrgInvite(
    jsonRequest({ email: 'x@example.com', orgId: 'org-1', userId: 'owner-1' }),
    deps,
  );
  const forgedRemove = await handleOrgRemove(
    jsonRequest({ memberId: 'member-1', orgId: 'org-1', userId: 'owner-1' }),
    deps,
  );
  assert.equal(forgedInvite.status, 403);
  assert.equal(forgedRemove.status, 403);
  assert.equal(db.writes.length, 0);

  const ownerDeps = {
    ...deps,
    requireUser: async (req) => {
      assert.equal(req.headers.get('authorization'), 'Bearer valid-token');
      return { id: 'owner-1' };
    },
    fetchImpl: async () => new Response('{}', { status: 200 }),
  };
  const invite = await handleOrgInvite(
    jsonRequest({ email: 'new@example.com', orgId: 'org-1', userId: 'spoofed' }),
    ownerDeps,
  );
  assert.equal(invite.status, 200);
  assert.equal(db.tables.organization_members.at(-1).invited_email, 'new@example.com');
  assert.deepEqual(db.rpcCalls[0], {
    name: 'create_firm_invite',
    args: {
      p_org_id: 'org-1',
      p_owner_id: 'owner-1',
      p_invited_email: 'new@example.com',
    },
  });
  assert.equal(
    db.writes.some(({ table, operation }) =>
      table === 'organization_members' && ['insert', 'update'].includes(operation),
    ),
    false,
  );

  const remove = await handleOrgRemove(
    jsonRequest({ memberId: 'member-1', orgId: 'org-1', userId: 'spoofed' }),
    ownerDeps,
  );
  assert.equal(remove.status, 200);
  assert.equal(db.tables.organization_members.find((member) => member.id === 'member-1').status, 'inactive');
  assert.equal(db.tables.profiles[0].org_id, null);
});

test('draft usage is recorded only for a draft owned by the bearer-authenticated user', async () => {
  const db = fakeDatabase({ drafts: [{ id: 'draft-1', user_id: 'owner-1' }], draft_usage: [] });
  const foreignDraft = await handleRecordDraftUsage(
    jsonRequest({ draftId: 'draft-1', userId: 'owner-1' }),
    { requireUser: async () => ({ id: 'other-user' }), adminDb: () => db },
  );
  assert.equal(foreignDraft.status, 404);
  assert.equal(db.writes.length, 0);

  const ownedDraft = await handleRecordDraftUsage(
    jsonRequest({ draftId: 'draft-1', userId: 'other-user' }),
    { requireUser: async () => ({ id: 'owner-1' }), adminDb: () => db },
  );
  assert.equal(ownedDraft.status, 200);
  assert.equal(db.tables.draft_usage[0].user_id, 'owner-1');
});

test('active Firm drafts do not also consume personal draft_usage rows', async () => {
  const db = fakeDatabase({
    drafts: [{ id: 'draft-1', user_id: 'member-1' }],
    profiles: [{ id: 'member-1', org_id: 'org-1' }],
    organizations: [{
      id: 'org-1',
      owner_id: 'owner-1',
      plan_started_at: new Date(Date.now() - 86400_000).toISOString(),
      plan_expires_at: new Date(Date.now() + 365 * 86400_000).toISOString(),
      refunded_at: null,
      seats_total: 3,
    }],
    organization_members: [{ id: 'member-row', org_id: 'org-1', user_id: 'member-1', status: 'active' }],
    draft_usage: [],
  });
  const response = await handleRecordDraftUsage(
    jsonRequest({ draftId: 'draft-1' }),
    { requireUser: async () => ({ id: 'member-1' }), adminDb: () => db },
  );

  assert.equal(response.status, 200);
  assert.equal(db.tables.draft_usage.length, 0);
});

test('generation and payment entitlement writes remain authenticated server-side paths', () => {
  const gemini = read('app/api/gemini/route.ts');
  assert.match(gemini, /requireUser\(req\)/);
  assert.match(gemini, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(gemini, /reserveTrialDraftAllowance\(userId, supabaseAdmin\)/);
  assert.match(gemini, /releaseTrialDraftReservation\(userId, reservedTrialDayKey, supabaseAdmin\)/);

  const payment = read('app/api/razorpay/verify/route.ts');
  assert.match(payment, /requireUser\(req\)/);
  assert.match(payment, /const supabaseAdmin = adminDb\(\)/);
  assert.match(payment, /\.eq\('id', authenticatedUser\.id\)/);
  assert.match(payment, /\.from\('payments'\)\s*\.insert\(/);

  const migration = read('supabase/migrations/20261212130000_server_only_account_writes.sql');
  for (const table of ['profiles', 'subscriptions', 'organizations', 'organization_members', 'draft_usage']) {
    assert.match(migration, new RegExp(`'${table}'`));
  }
  assert.match(migration, /REVOKE INSERT, UPDATE, DELETE ON TABLE/);
  assert.match(migration, /GRANT UPDATE \(%s\) ON TABLE public\.profiles TO authenticated/);
});

test('account deletion uses the verified user ID and server-side database client', async () => {
  const db = fakeDatabase({
    profiles: [{ id: 'signed-in-user' }],
    subscriptions: [{ id: 'signed-in-user' }],
  });
  const deletedUsers = [];
  const response = await handleDeleteAccount(
    jsonRequest({ userId: 'attacker-chosen-user' }),
    {
      requireUser: async () => ({ id: 'signed-in-user' }),
      adminDb: () => db,
      deleteAuthUser: async (userId) => deletedUsers.push(userId),
    },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(deletedUsers, ['signed-in-user']);
  assert.deepEqual(db.tables.profiles, []);
  assert.deepEqual(db.tables.subscriptions, []);
});
