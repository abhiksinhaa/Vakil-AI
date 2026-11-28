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

const {
  handleEmailDraft,
  handleOrgInvite,
  handleOrgRemove,
  handleRazorpayCreateOrder,
} = await import('../src/lib/securityHandlers.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function createFakeDb(fixtures = {}) {
  const tables = {
    organizations: fixtures.organizations ?? [],
    organization_members: fixtures.organization_members ?? [],
    drafts: fixtures.drafts ?? [],
    profiles: fixtures.profiles ?? [],
    subscriptions: fixtures.subscriptions ?? [],
  };

  return {
    inserts: [],
    updates: [],
    from(table) {
      const filters = [];
      let pendingUpdate = null;

      const applyFilters = (rows) =>
        rows.filter((row) =>
          filters.every(({ op, field, value }) => {
            if (op === 'eq') return row[field] === value;
            if (op === 'neq') return row[field] !== value;
            return true;
          }),
        );

      const query = {
        select(_columns, options) {
          query._countHead = Boolean(options?.head && options?.count === 'exact');
          return query;
        },
        eq(field, value) {
          filters.push({ op: 'eq', field, value });
          return query;
        },
        neq(field, value) {
          filters.push({ op: 'neq', field, value });
          return query;
        },
        insert(payload) {
          this.inserts = undefined;
          tables[table].push(payload);
          return Promise.resolve({ error: null });
        },
        update(values) {
          pendingUpdate = values;
          return query;
        },
        maybeSingle() {
          const rows = applyFilters(tables[table] ?? []);
          return Promise.resolve({ data: rows[0] ?? null, error: null });
        },
        then(resolve, reject) {
          if (pendingUpdate) {
            const rows = applyFilters(tables[table] ?? []);
            rows.forEach((row) => Object.assign(row, pendingUpdate));
            return Promise.resolve({ error: null }).then(resolve, reject);
          }
          if (query._countHead) {
            const count = applyFilters(tables[table] ?? []).length;
            return Promise.resolve({ count, error: null }).then(resolve, reject);
          }
          const rows = applyFilters(tables[table] ?? []);
          return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

function makeJsonReq(body, token) {
  return new Request('http://localhost/api/test', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

const rejectAuth = async () => {
  throw new Error('No token provided');
};

test('all protected security routes return 401 when unauthenticated', async () => {
  const db = createFakeDb();

  const orderRes = await handleRazorpayCreateOrder(
    makeJsonReq({ plan: 'basic', billingCycle: 'monthly', userId: 'spoofed-user' }),
    { requireUser: rejectAuth },
  );
  assert.equal(orderRes.status, 401);

  const inviteRes = await handleOrgInvite(
    makeJsonReq({ email: 'a@b.com', orgId: 'org-1', userId: 'spoofed-user' }),
    { requireUser: rejectAuth, adminDb: () => db },
  );
  assert.equal(inviteRes.status, 401);

  const removeRes = await handleOrgRemove(
    makeJsonReq({ memberId: 'mem-1', orgId: 'org-1', userId: 'spoofed-user' }),
    { requireUser: rejectAuth, adminDb: () => db },
  );
  assert.equal(removeRes.status, 401);

  const emailRes = await handleEmailDraft(
    makeJsonReq({ draftId: 'draft-1', recipientEmail: 'a@b.com', userId: 'spoofed-user' }),
    { requireUser: rejectAuth, adminDb: () => db },
  );
  assert.equal(emailRes.status, 401);
});

test('razorpay/create-order ignores body userId and binds order notes to authenticated user', async () => {
  let capturedOrderParams = null;
  const res = await handleRazorpayCreateOrder(
    makeJsonReq({ plan: 'basic', billingCycle: 'annual', userId: 'attacker-id' }, 'valid'),
    {
      requireUser: async () => ({ id: 'real-user-123', email: 'real@example.com' }),
      createOrder: async (params) => {
        capturedOrderParams = params;
        return { id: 'order_123', amount: params.amount };
      },
    },
  );

  assert.equal(res.status, 200);
  assert.equal(capturedOrderParams.notes.userId, 'real-user-123');
});

test('org/invite and org/remove return 403 for non-owner non-admin callers even if body userId is spoofed', async () => {
  const db = createFakeDb({
    organizations: [{ id: 'org-1', owner_id: 'owner-1', seats_total: 5, name: 'Test Firm' }],
    organization_members: [
      { id: 'mem-owner', org_id: 'org-1', user_id: 'owner-1', role: 'admin', status: 'active' },
      { id: 'mem-member', org_id: 'org-1', user_id: 'regular-member', role: 'member', status: 'active' },
    ],
  });

  const nonMemberInvite = await handleOrgInvite(
    makeJsonReq({ email: 'new@firm.com', orgId: 'org-1', userId: 'owner-1' }, 'valid'),
    { requireUser: async () => ({ id: 'outsider-user' }), adminDb: () => db },
  );
  assert.equal(nonMemberInvite.status, 403);

  const memberInvite = await handleOrgInvite(
    makeJsonReq({ email: 'new@firm.com', orgId: 'org-1', userId: 'owner-1' }, 'valid'),
    { requireUser: async () => ({ id: 'regular-member' }), adminDb: () => db },
  );
  assert.equal(memberInvite.status, 403);

  const nonAdminRemove = await handleOrgRemove(
    makeJsonReq({ memberId: 'mem-member', orgId: 'org-1', userId: 'owner-1' }, 'valid'),
    { requireUser: async () => ({ id: 'regular-member' }), adminDb: () => db },
  );
  assert.equal(nonAdminRemove.status, 403);
});

test('org/invite and org/remove allow org owner and active org admin', async () => {
  const db = createFakeDb({
    organizations: [{ id: 'org-1', owner_id: 'owner-1', seats_total: 5, name: 'Test Firm' }],
    organization_members: [
      { id: 'mem-owner', org_id: 'org-1', user_id: 'owner-1', role: 'admin', status: 'active' },
      { id: 'mem-admin', org_id: 'org-1', user_id: 'admin-2', role: 'admin', status: 'active' },
      { id: 'mem-target', org_id: 'org-1', user_id: 'target-3', role: 'member', status: 'active' },
    ],
    profiles: [{ id: 'target-3', org_id: 'org-1' }],
  });

  const inviteRes = await handleOrgInvite(
    makeJsonReq({ email: 'invitee@firm.com', orgId: 'org-1' }, 'valid'),
    { requireUser: async () => ({ id: 'admin-2' }), adminDb: () => db },
  );
  assert.equal(inviteRes.status, 200);

  const removeRes = await handleOrgRemove(
    makeJsonReq({ memberId: 'mem-target', orgId: 'org-1' }, 'valid'),
    { requireUser: async () => ({ id: 'admin-2' }), adminDb: () => db },
  );
  assert.equal(removeRes.status, 200);
});

test('email-draft returns 404 when draft belongs to another user even if body userId is spoofed', async () => {
  const db = createFakeDb({
    drafts: [{ id: 'draft-1', user_id: 'owner-user', generated_draft: 'Draft text', draft_type: 'Plaint' }],
    profiles: [{ id: 'wrong-user', plan: 'pro', org_id: null }],
    subscriptions: [{ id: 'wrong-user', plan: 'pro' }],
  });

  const res = await handleEmailDraft(
    makeJsonReq({
      draftId: 'draft-1',
      draftContent: 'Draft text',
      recipientEmail: 'to@example.com',
      userId: 'owner-user',
    }, 'valid'),
    { requireUser: async () => ({ id: 'wrong-user' }), adminDb: () => db },
  );

  assert.equal(res.status, 404);
});

test('routes wire requireUser and client callers send Authorization Bearer headers without debug logs', () => {
  for (const file of [
    'app/api/razorpay/create-order/route.ts',
    'app/api/org/invite/route.ts',
    'app/api/org/remove/route.ts',
    'app/api/email-draft/route.ts',
  ]) {
    assert.match(read(file), /requireUser/);
  }

  for (const file of [
    'src/lib/razorpay.ts',
    'src/components/FirmAdminPage.tsx',
    'src/components/DraftPreview.tsx',
  ]) {
    assert.match(read(file), /Authorization:\s*`Bearer \$\{/);
  }

  assert.doesNotMatch(read('src/lib/userAccount.ts'), /\[DEBUG\]/);
  assert.doesNotMatch(read('src/components/PricingPage.tsx'), /SUPABASE URL:|SUPABASE KEY exists:/);
});
