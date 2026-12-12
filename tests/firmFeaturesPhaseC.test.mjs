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

const { handleOrgInvite } = await import('../src/lib/accountSecurityHandlers.ts');
const {
  handleFirmInviteResponse,
  handlePendingFirmInvites,
} = await import('../src/lib/firmInvitationHandlers.ts');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function invitationDatabase({ invitations = [], profile = null, rpcResult = 'org-1', rpcError = null } = {}) {
  const rpcCalls = [];
  const queryCalls = [];

  function from(table) {
    let columns = '';
    const filters = [];
    const query = {
      select(value) { columns = value; return this; },
      eq(field, value) { filters.push({ field, value }); return this; },
      order() { return this; },
      maybeSingle: async () => ({ data: profile, error: null }),
      then(resolve, reject) {
        queryCalls.push({ table, columns, filters });
        return Promise.resolve({
          data: invitations.filter((row) =>
            filters.every(({ field, value }) => row[field] === value),
          ),
          error: null,
        }).then(resolve, reject);
      },
    };
    return query;
  }

  return {
    rpcCalls,
    queryCalls,
    from,
    async rpc(name, args) {
      rpcCalls.push({ name, args });
      return { data: rpcResult, error: rpcError };
    },
  };
}

function responseRequest(body, token = 'verified-token') {
  return new Request('https://example.test/api/org/invites/respond', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

test('pending invites are matched to the authenticated email, never a request-supplied identity', async () => {
  const db = invitationDatabase({
    invitations: [{
      id: '00000000-0000-4000-8000-000000000001',
      org_id: 'org-1',
      invited_email: 'member@example.com',
      status: 'invited',
      created_at: '2026-01-01T00:00:00.000Z',
      organizations: {
        name: 'Example Firm',
        plan_expires_at: '2099-01-01T00:00:00.000Z',
        refunded_at: null,
      },
    }],
    profile: { org_id: null },
  });
  const response = await handlePendingFirmInvites(
    new Request('https://example.test/api/org/invites/pending', {
      headers: { Authorization: 'Bearer verified-token' },
    }),
    {
      requireUser: async (req) => {
        assert.equal(req.headers.get('authorization'), 'Bearer verified-token');
        return { id: 'member-1', email: 'Member@Example.com' };
      },
      adminDb: () => db,
    },
  );
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(db.queryCalls[0].filters, [
    { field: 'status', value: 'invited' },
    { field: 'invited_email', value: 'member@example.com' },
  ]);
  assert.deepEqual(result.invitations, [{
    id: '00000000-0000-4000-8000-000000000001',
    orgId: 'org-1',
    orgName: 'Example Firm',
    invitedEmail: 'member@example.com',
    canAccept: true,
  }]);
});

test('accept response sends only verified user identity to the service-role RPC', async () => {
  const db = invitationDatabase();
  const response = await handleFirmInviteResponse(
    responseRequest({
      inviteId: '00000000-0000-4000-8000-000000000001',
      action: 'accept',
      userId: 'attacker',
      email: 'attacker@example.com',
      orgId: 'other-org',
    }),
    {
      requireUser: async (req) => {
        assert.equal(req.headers.get('authorization'), 'Bearer verified-token');
        return { id: 'member-1', email: 'Member@Example.com' };
      },
      adminDb: () => db,
    },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(db.rpcCalls, [{
    name: 'respond_firm_invite',
    args: {
      p_invite_id: '00000000-0000-4000-8000-000000000001',
      p_user_id: 'member-1',
      p_email: 'member@example.com',
      p_action: 'accept',
    },
  }]);
});

test('email-mismatched invitations cannot be accepted', async () => {
  const db = invitationDatabase({
    rpcError: { code: '42501', message: 'invite_email_mismatch' },
  });
  const response = await handleFirmInviteResponse(
    responseRequest({ inviteId: '00000000-0000-4000-8000-000000000001', action: 'accept' }),
    {
      requireUser: async () => ({ id: 'member-1', email: 'wrong@example.com' }),
      adminDb: () => db,
    },
  );

  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /different email/);
});

test('invite remains created and a copyable login link is returned when email delivery fails', async () => {
  const originalKey = process.env.RESEND_API_KEY;
  const originalSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  process.env.RESEND_API_KEY = 'test-key';
  process.env.NEXT_PUBLIC_SITE_URL = 'https://draftee.in/';
  const rpcCalls = [];
  const originalConsoleError = console.error;
  console.error = () => {};
  const db = {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => ({
          data: { id: 'org-1', owner_id: 'owner-1', name: 'Example Firm' },
          error: null,
        }),
      };
    },
    async rpc(name, args) {
      rpcCalls.push({ name, args });
      return { data: '00000000-0000-4000-8000-000000000001', error: null };
    },
  };

  try {
    const response = await handleOrgInvite(
      responseRequest({ email: 'member@example.com', orgId: 'org-1' }),
      {
        requireUser: async () => ({ id: 'owner-1', email: 'owner@example.com' }),
        adminDb: () => db,
        fetchImpl: async () => { throw new Error('Email provider unavailable'); },
      },
    );
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.success, true);
    assert.equal(result.emailSent, false);
    assert.equal(result.emailStatus, 'failed');
    assert.equal(result.inviteUrl, 'https://draftee.in/login');
    assert.equal(rpcCalls[0].name, 'create_firm_invite');
  } finally {
    if (originalKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = originalKey;
    if (originalSiteUrl === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
    else process.env.NEXT_PUBLIC_SITE_URL = originalSiteUrl;
    console.error = originalConsoleError;
  }
});

test('Phase C UI exposes owner seat status, invite-link fallback, and explicit visibility consent', () => {
  const adminPage = read('src/components/FirmAdminPage.tsx');
  assert.match(adminPage, /3 seats are included \(owner \+ 2 members\)/);
  assert.match(adminPage, /Cancel invite/);
  assert.match(adminPage, /Copy link/);

  const prompt = read('src/components/FirmInvitePrompt.tsx');
  assert.match(prompt, /the owner can see Firm records you create after joining/);
  assert.match(prompt, /Your personal records created before joining are not visible/);
  assert.match(prompt, /respond\(invite, 'accept'\)/);
  assert.match(prompt, /respond\(invite, 'decline'\)/);
});

test('Phase C migration enforces email-bound atomic acceptance and preserves paid extra seats', () => {
  const migration = read('supabase/migrations/20261212240000_firm_invite_acceptance.sql');
  assert.match(migration, /FOR UPDATE/);
  assert.match(migration, /lower\(COALESCE\(invite_row\.invited_email, ''\)\) <> lower\(p_email\)/);
  assert.match(migration, /SET org_id = target_org_id/);
  assert.match(migration, /GREATEST\(COALESCE\(org_row\.seats_total, 3\), 3\)/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.respond_firm_invite\(uuid, uuid, text, text\) TO service_role/);
  assert.match(migration, /FROM PUBLIC, anon, authenticated/);
});
