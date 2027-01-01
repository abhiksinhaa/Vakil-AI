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
  handleEmailDraft,
  handleRazorpayCreateOrder,
  isValidSingleRecipientEmail,
  resetEmailDraftRateLimitForTests,
} = await import('../src/lib/securityHandlers.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function createEmailMockDb({ drafts = [], profiles = [], subscriptions = [] } = {}) {
  return {
    from(table) {
      const filters = [];
      const builder = {
        select() {
          return builder;
        },
        eq(col, val) {
          filters.push((row) => row[col] === val);
          return builder;
        },
        async maybeSingle() {
          const rows =
            table === 'drafts'
              ? drafts
              : table === 'profiles'
                ? profiles
                : table === 'subscriptions'
                  ? subscriptions
                  : [];
          const found = rows.find((row) => filters.every((fn) => fn(row))) ?? null;
          return { data: found, error: null };
        },
      };
      return builder;
    },
  };
}

test('create-order and email-draft return 401 when unauthenticated', async () => {
  resetEmailDraftRateLimitForTests();
  const rejectUser = async () => {
    throw new Error('Unauthorized');
  };

  const orderRes = await handleRazorpayCreateOrder(
    new Request('http://localhost/api/razorpay/create-order', {
      method: 'POST',
      body: JSON.stringify({ plan: 'pro', userId: 'victim-user', billingCycle: 'monthly' }),
    }),
    {
      requireUser: rejectUser,
      createOrder: async () => {
        throw new Error('Should not create order when unauthenticated');
      },
    },
  );
  assert.equal(orderRes.status, 401);

  const emailRes = await handleEmailDraft(
    new Request('http://localhost/api/email-draft', {
      method: 'POST',
      body: JSON.stringify({
        draftId: 'draft-1',
        recipientEmail: 'client@example.com',
        userId: 'victim-user',
      }),
    }),
    {
      requireUser: rejectUser,
      adminDb: () => createEmailMockDb(),
    },
  );
  assert.equal(emailRes.status, 401);
});

test('razorpay/create-order binds notes.userId strictly to the verified token user', async () => {
  let capturedOrderParams = null;

  const res = await handleRazorpayCreateOrder(
    new Request('http://localhost/api/razorpay/create-order', {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token' },
      body: JSON.stringify({
        plan: 'pro',
        billingCycle: 'monthly',
        userId: 'spoofed-victim-id',
      }),
    }),
    {
      requireUser: async () => ({ id: 'real-caller-id' }),
      createOrder: async (params) => {
        capturedOrderParams = params;
        return { id: 'order_123', amount: params.amount };
      },
    },
  );

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.orderId, 'order_123');
  assert.equal(capturedOrderParams.notes.userId, 'real-caller-id');
});

test('razorpay/create-order retires firm/firm_seat, blocks Firm-only accounts from Personal plans, and preserves Personal/dual users', async () => {
  const createOrder = async (params) => ({ id: 'order_ok', amount: params.amount });
  const deps = { requireUser: async () => ({ id: 'caller-1' }), createOrder };

  for (const [plan, billingCycle] of [
    ['firm', 'monthly'],
    ['firm', 'annual'],
    ['firm_seat', 'monthly'],
    ['firm_seat', 'annual'],
  ]) {
    const res = await handleRazorpayCreateOrder(
      new Request('http://localhost/api/razorpay/create-order', {
        method: 'POST',
        body: JSON.stringify({ plan, billingCycle }),
      }),
      deps,
    );
    assert.equal(res.status, 410, `Expected 410 for ${plan}/${billingCycle}`);
  }

  const makeAccountDb = ({ profiles, organizations = [], organization_members = [] }) => ({
    from(table) {
      const filters = [];
      const builder = {
        select() { return builder; },
        eq(col, val) { filters.push((row) => row[col] === val); return builder; },
        order() { return builder; },
        async maybeSingle() {
          const rows =
            table === 'profiles'
              ? profiles
              : table === 'organizations'
                ? organizations
                : organization_members;
          return { data: rows.find((row) => filters.every((fn) => fn(row))) ?? null, error: null };
        },
        then(resolve, reject) {
          const rows =
            table === 'organization_members'
              ? organization_members
              : table === 'organizations'
                ? organizations
                : table === 'organization_role_permissions'
                  ? []
                  : [];
          const found = rows
            .filter((row) => filters.every((fn) => fn(row)))
            .map((row) =>
              table === 'organization_members'
                ? { ...row, organizations: organizations.find((o) => o.id === row.org_id) ?? null, organization_roles: null }
                : row,
            );
          return Promise.resolve({ data: found, error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
  });

  // Firm-only user cannot purchase Personal Pro
  const firmOnlyRes = await handleRazorpayCreateOrder(
    new Request('http://localhost/api/razorpay/create-order', {
      method: 'POST',
      body: JSON.stringify({ plan: 'pro', billingCycle: 'monthly' }),
    }),
    {
      requireUser: async () => ({ id: 'firm-only-user' }),
      adminDb: () => makeAccountDb({
        profiles: [{ id: 'firm-only-user', plan: 'free', account_track: 'firm', org_id: 'org-1' }],
        organizations: [{ id: 'org-1', owner_id: 'firm-only-user', status: 'active' }],
        organization_members: [{ id: 'm-1', org_id: 'org-1', user_id: 'firm-only-user', status: 'active' }],
      }),
      createOrder,
    },
  );
  assert.equal(firmOnlyRes.status, 403);

  // Dual user (active Personal paid plan + Firm membership) keeps Personal checkout access
  const dualRes = await handleRazorpayCreateOrder(
    new Request('http://localhost/api/razorpay/create-order', {
      method: 'POST',
      body: JSON.stringify({ plan: 'pro', billingCycle: 'monthly' }),
    }),
    {
      requireUser: async () => ({ id: 'dual-user' }),
      adminDb: () => makeAccountDb({
        profiles: [{ id: 'dual-user', plan: 'basic', plan_expires_at: '2099-01-01T00:00:00.000Z', account_track: 'lawyer', org_id: 'org-1' }],
        organizations: [{ id: 'org-1', owner_id: 'owner-x', status: 'active' }],
        organization_members: [{ id: 'm-2', org_id: 'org-1', user_id: 'dual-user', status: 'active' }],
      }),
      createOrder,
    },
  );
  assert.equal(dualRes.status, 200);
  assert.equal((await dualRes.json()).amount, 39900);

  const personalAnnual = await handleRazorpayCreateOrder(
    new Request('http://localhost/api/razorpay/create-order', {
      method: 'POST',
      body: JSON.stringify({ plan: 'pro', billingCycle: 'annual' }),
    }),
    deps,
  );
  assert.equal(personalAnnual.status, 200);
  assert.equal((await personalAnnual.json()).amount, 349900);
});

test('email-draft rejects wrong-owner drafts and Firm-mismatch drafts with 404', async () => {
  resetEmailDraftRateLimitForTests();
  const db = createEmailMockDb({
    drafts: [
      {
        id: 'draft-bob',
        user_id: 'bob',
        org_id: null,
        created_by: null,
        generated_draft: 'Secret Bob draft',
        draft_type: 'Legal Notice',
      },
      {
        id: 'draft-other-org',
        user_id: 'alice',
        org_id: 'old-org',
        created_by: 'alice',
        generated_draft: 'Old org draft',
        draft_type: 'Affidavit',
      },
    ],
    profiles: [
      { id: 'alice', plan: 'pro', org_id: null },
      { id: 'bob', plan: 'pro', org_id: null },
    ],
    subscriptions: [{ id: 'alice', plan: 'pro' }],
  });

  const wrongOwnerRes = await handleEmailDraft(
    new Request('http://localhost/api/email-draft', {
      method: 'POST',
      body: JSON.stringify({
        draftId: 'draft-bob',
        recipientEmail: 'alice@example.com',
        userId: 'bob',
      }),
    }),
    {
      requireUser: async () => ({ id: 'alice' }),
      adminDb: () => db,
      fetchImpl: async () => {
        throw new Error('Should not call Resend for wrong owner');
      },
    },
  );
  assert.equal(wrongOwnerRes.status, 404);

  const wrongOrgRes = await handleEmailDraft(
    new Request('http://localhost/api/email-draft', {
      method: 'POST',
      body: JSON.stringify({
        draftId: 'draft-other-org',
        recipientEmail: 'alice@example.com',
      }),
    }),
    {
      requireUser: async () => ({ id: 'alice' }),
      adminDb: () => db,
      fetchImpl: async () => {
        throw new Error('Should not call Resend when org context mismatches');
      },
    },
  );
  assert.equal(wrongOrgRes.status, 404);
});

test('email-draft loads content strictly from DB, ignores body draftContent, and enforces rate limit', async () => {
  resetEmailDraftRateLimitForTests();
  const prevKey = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 're_test_key';

  try {
    const sentPayloads = [];
    const db = createEmailMockDb({
      drafts: [
        {
          id: 'draft-alice',
          user_id: 'alice',
          org_id: null,
          created_by: null,
          generated_draft: '**Authoritative DB Draft**\nLine two.',
          draft_type: 'Affidavit',
          document_type: 'Affidavit - Name Change',
        },
      ],
      profiles: [{ id: 'alice', plan: 'pro', org_id: null }],
      subscriptions: [{ id: 'alice', plan: 'pro' }],
    });

    const invalidRecipient = await handleEmailDraft(
      new Request('http://localhost/api/email-draft', {
        method: 'POST',
        body: JSON.stringify({
          draftId: 'draft-alice',
          recipientEmail: 'one@a.com, two@b.com',
        }),
      }),
      {
        requireUser: async () => ({ id: 'alice' }),
        adminDb: () => db,
        maxPerHour: 2,
      },
    );
    assert.equal(invalidRecipient.status, 400);

    const okRes = await handleEmailDraft(
      new Request('http://localhost/api/email-draft', {
        method: 'POST',
        body: JSON.stringify({
          draftId: 'draft-alice',
          draftContent: 'INJECTED SPAM PAYLOAD',
          recipientEmail: 'advocate@example.com',
        }),
      }),
      {
        requireUser: async () => ({ id: 'alice' }),
        adminDb: () => db,
        maxPerHour: 2,
        now: () => 1_700_000_000_000,
        fetchImpl: async (_url, init) => {
          sentPayloads.push(JSON.parse(init.body));
          return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 });
        },
      },
    );
    assert.equal(okRes.status, 200);
    assert.equal(sentPayloads.length, 1);
    assert.equal(sentPayloads[0].text, 'Authoritative DB Draft\nLine two.');
    assert.equal(sentPayloads[0].subject, 'Your Legal Draft — Affidavit - Name Change from Draftee');
    assert.deepEqual(sentPayloads[0].to, ['advocate@example.com']);

    // Second call uses up maxPerHour=2 (after 1 invalid recipient count + 1 ok = 2) -> third hits 429
    const rateLimitedRes = await handleEmailDraft(
      new Request('http://localhost/api/email-draft', {
        method: 'POST',
        body: JSON.stringify({
          draftId: 'draft-alice',
          recipientEmail: 'advocate@example.com',
        }),
      }),
      {
        requireUser: async () => ({ id: 'alice' }),
        adminDb: () => db,
        maxPerHour: 2,
        now: () => 1_700_000_010_000,
      },
    );
    assert.equal(rateLimitedRes.status, 429);
  } finally {
    if (prevKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevKey;
  }
});

test('recipient validation rejects multi-recipient or header injection inputs', () => {
  assert.equal(isValidSingleRecipientEmail('lawyer@example.com'), true);
  assert.equal(isValidSingleRecipientEmail('a@b.com,c@d.com'), false);
  assert.equal(isValidSingleRecipientEmail('a@b.com\r\nBcc:evil@x.com'), false);
  assert.equal(isValidSingleRecipientEmail(''), false);
});

test('API routes wire handlers, client callers send Authorization header, and unused draft payment routes are deleted', () => {
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

  assert.equal(fs.existsSync(path.join(root, 'app/api/razorpay/create-order-draft/route.ts')), false);
  assert.equal(fs.existsSync(path.join(root, 'app/api/razorpay/verify-draft/route.ts')), false);

  assert.match(read('app/api/email-draft/route.ts'), /handleEmailDraft/);
  assert.match(read('app/api/email-draft/route.ts'), /requireUser/);
  assert.match(read('app/api/razorpay/create-order/route.ts'), /handleRazorpayCreateOrder/);
  assert.match(read('app/api/razorpay/create-order/route.ts'), /requireUser/);

  const razorpayClient = read('src/lib/razorpay.ts');
  assert.match(razorpayClient, /Authorization: `Bearer \$\{session\.access_token\}`/);
  assert.doesNotMatch(razorpayClient, /body:\s*JSON\.stringify\(\{\s*plan,\s*billingCycle,\s*userId\s*\}\)/);

  const previewClient = read('src/components/DraftPreview.tsx');
  assert.match(previewClient, /Authorization: `Bearer \$\{authSession\.access_token\}`/);
  assert.match(previewClient, /draftId,/);
});
