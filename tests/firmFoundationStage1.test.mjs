import assert from 'node:assert/strict';
import test from 'node:test';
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
  DEFAULT_FIRM_ROLES,
  canAccessFirmMatter,
  getDefaultPermissionsForRoleSlug,
} = await import('../src/lib/firm/permissions.ts');
const {
  FIRM_BASE_MONTHLY_PAISE,
  FIRM_EXTRA_SEAT_MONTHLY_PAISE,
  FIRM_INCLUDED_SEATS,
  FIRM_PLAN_CATALOG,
  FIRM_POOLED_DRAFTS_LIMIT,
  calculateFirmMonthlyPricing,
  formatInrFromPaise,
  normalizeFirmTier,
} = await import('../src/lib/firm/pricing.ts');
const {
  handleAcceptFirmInviteToken,
  handleCreateFirmOrganization,
  handleGetWorkspaces,
  handlePreviewFirmInviteToken,
  handleSelectAccountTrack,
  handleSwitchWorkspace,
  hashInvitationToken,
} = await import('../src/lib/firm/onboardingHandlers.ts');
const { resolveFirmAccess } = await import('../src/lib/firm/workspace.ts');

function createMockDb(seed = {}) {
  const tables = {
    profiles: [],
    organizations: [],
    organization_members: [],
    organization_roles: [],
    organization_role_permissions: [],
    organization_invitations: [],
    firm_subscriptions: [],
    firm_audit_logs: [],
    matters: [],
    matter_members: [],
    ethical_walls: [],
    ...seed,
  };

  function makeQuery(table) {
    tables[table] ??= [];
    let op = 'select';
    let payload = null;
    const filters = [];

    const matches = (row) =>
      filters.every((f) => {
        if (f.type === 'eq') return row[f.col] === f.val;
        if (f.type === 'in') return f.val.includes(row[f.col]);
        return true;
      });

    const api = {
      select() { return api; },
      eq(col, val) { filters.push({ type: 'eq', col, val }); return api; },
      in(col, val) { filters.push({ type: 'in', col, val }); return api; },
      order() { return api; },
      limit() { return api; },
      insert(val) { op = 'insert'; payload = val; return api; },
      update(val) { op = 'update'; payload = val; return api; },
      maybeSingle() { return Promise.resolve(run(true)); },
      then(resolve, reject) { return Promise.resolve(run(false)).then(resolve, reject); },
    };

    function run(single) {
      const rows = tables[table];
      if (op === 'insert') {
        const items = Array.isArray(payload) ? payload : [payload];
        rows.push(...items.map((item) => ({ ...item })));
        return { data: single ? items[0] : items, error: null };
      }
      if (op === 'update') {
        const hit = rows.filter(matches);
        for (const r of hit) Object.assign(r, payload);
        return { data: single ? hit[0] ?? null : hit, error: null };
      }
      const found = rows.filter(matches).map((row) => {
        if (table === 'organization_members') {
          const org = tables.organizations.find((o) => o.id === row.org_id) ?? null;
          const role = tables.organization_roles.find((r) => r.id === row.role_id) ?? null;
          return { ...row, organizations: org, organization_roles: role };
        }
        if (table === 'organization_invitations') {
          const org = tables.organizations.find((o) => o.id === row.org_id) ?? null;
          const role = tables.organization_roles.find((r) => r.id === row.role_id) ?? null;
          return { ...row, organizations: org, organization_roles: role };
        }
        return { ...row };
      });
      return { data: single ? found[0] ?? null : found, error: null };
    }

    return api;
  }

  return {
    tables,
    from: makeQuery,
    async rpc(fnName, args) {
      if (fnName === 'create_firm_organization') {
        const orgId = `org-${tables.organizations.length + 1}`;
        const future = new Date(Date.now() + 14 * 86400_000).toISOString();
        tables.organizations.push({
          id: orgId,
          name: args.p_name,
          owner_id: args.p_owner_id,
          organization_type: args.p_organization_type,
          firm_tier: args.p_firm_tier,
          seats_total: 5,
          drafts_limit: 500,
          plan_started_at: new Date(Date.now() - 1000).toISOString(),
          plan_expires_at: future,
          refunded_at: null,
          status: 'active',
        });
        const ownerRoleId = `role-owner-${orgId}`;
        tables.organization_roles.push({
          id: ownerRoleId,
          org_id: orgId,
          slug: 'firm_owner',
          name: 'Firm Owner',
        });
        tables.organization_members.push({
          id: `mem-${tables.organization_members.length + 1}`,
          org_id: orgId,
          user_id: args.p_owner_id,
          role: 'owner',
          role_id: ownerRoleId,
          status: 'active',
        });
        return { data: orgId, error: null };
      }
      if (fnName === 'accept_firm_organization_invitation') {
        const inv = tables.organization_invitations.find((i) => i.token_hash === args.p_token_hash);
        if (!inv) return { data: null, error: { message: 'invitation_not_found' } };
        if (inv.status === 'revoked') return { data: null, error: { message: 'invitation_revoked' } };
        if (new Date(inv.expires_at) <= new Date()) {
          return { data: null, error: { message: 'invitation_expired' } };
        }
        if (inv.email.toLowerCase() !== args.p_user_email.toLowerCase()) {
          return { data: null, error: { message: 'invitation_email_mismatch' } };
        }
        inv.status = 'accepted';
        tables.organization_members.push({
          id: `mem-${tables.organization_members.length + 1}`,
          org_id: inv.org_id,
          user_id: args.p_user_id,
          role: inv.role_slug,
          role_id: inv.role_id,
          status: 'active',
        });
        return { data: inv.org_id, error: null };
      }
      return { data: null, error: null };
    },
  };
}

test('default RBAC seeds all 10 PRD roles and keeps Finance & Junior boundaries strict', () => {
  assert.equal(DEFAULT_FIRM_ROLES.length, 10);
  const financePerms = getDefaultPermissionsForRoleSlug('finance_accountant');
  assert.ok(financePerms.includes('billing.view'));
  assert.ok(financePerms.includes('payments.record'));
  assert.equal(financePerms.includes('drafts.view'), false);
  assert.equal(financePerms.includes('drafts.approve'), false);

  const juniorPerms = getDefaultPermissionsForRoleSlug('junior_advocate');
  assert.ok(juniorPerms.includes('drafts.generate'));
  assert.equal(juniorPerms.includes('drafts.approve'), false);
  assert.equal(juniorPerms.includes('drafts.finalize'), false);
});

test('ethical walls block even a Firm Owner when walled off from a matter', () => {
  const ownerPerms = getDefaultPermissionsForRoleSlug('firm_owner');
  const blocked = canAccessFirmMatter({
    userId: 'owner-1',
    permissions: ownerPerms,
    matter: { id: 'm-1', access_scope: 'restricted', created_by: 'partner-2' },
    isExplicitMember: false,
    isEthicallyWalled: true,
  });
  assert.equal(blocked, false);

  const ownerWalledEvenIfCreator = canAccessFirmMatter({
    userId: 'owner-1',
    permissions: ownerPerms,
    matter: { id: 'm-2', access_scope: 'all_firm', created_by: 'owner-1' },
    isExplicitMember: true,
    isEthicallyWalled: true,
  });
  assert.equal(ownerWalledEvenIfCreator, false);
});

test('Firm pricing catalog defines single unified ₹1,999/mo plan with 5 seats, 500 pooled drafts, and ₹299 extra seats', () => {
  assert.deepEqual(Object.keys(FIRM_PLAN_CATALOG), ['law_firm']);
  assert.equal(FIRM_BASE_MONTHLY_PAISE, 199900);
  assert.equal(FIRM_INCLUDED_SEATS, 5);
  assert.equal(FIRM_EXTRA_SEAT_MONTHLY_PAISE, 29900);
  assert.equal(FIRM_POOLED_DRAFTS_LIMIT, 500);
  assert.equal(FIRM_PLAN_CATALOG.law_firm.monthlyAmountPaise, 199900);
  assert.equal(FIRM_PLAN_CATALOG.law_firm.seatLimit, 5);
  assert.equal(FIRM_PLAN_CATALOG.law_firm.draftsLimit, 500);
  assert.equal(formatInrFromPaise(FIRM_PLAN_CATALOG.law_firm.monthlyAmountPaise), '₹1,999');
  assert.equal(normalizeFirmTier('chambers'), 'law_firm');
  assert.equal(normalizeFirmTier('enterprise'), 'law_firm');

  assert.equal(calculateFirmMonthlyPricing(1).totalAmountPaise, 199900);
  assert.equal(calculateFirmMonthlyPricing(5).totalAmountPaise, 199900);
  assert.equal(calculateFirmMonthlyPricing(5).additionalSeats, 0);
  assert.equal(calculateFirmMonthlyPricing(6).totalAmountPaise, 229800);
  assert.equal(calculateFirmMonthlyPricing(6).additionalSeats, 1);
  assert.equal(calculateFirmMonthlyPricing(8).totalAmountPaise, 289600);
  assert.equal(calculateFirmMonthlyPricing(10).totalAmountPaise, 349400);
});

test('new signups see onboarding while existing completed users remain unaffected', async () => {
  const db = createMockDb({
    profiles: [
      { id: 'new-user', plan: 'free', onboarding_completed_at: null, account_track: null, active_org_id: null, org_id: null },
      { id: 'existing-user', plan: 'pro', onboarding_completed_at: '2026-10-01T00:00:00.000Z', account_track: 'lawyer', active_org_id: null, org_id: null },
    ],
  });

  const newRes = await handleGetWorkspaces(new Request('https://draftee.test/api/workspaces'), {
    requireUser: async () => ({ id: 'new-user', email: 'new@example.com' }),
    adminDb: () => db,
  });
  const newJson = await newRes.json();
  assert.equal(newJson.needsOnboarding, true);

  const existingRes = await handleGetWorkspaces(new Request('https://draftee.test/api/workspaces'), {
    requireUser: async () => ({ id: 'existing-user', email: 'old@example.com' }),
    adminDb: () => db,
  });
  const existingJson = await existingRes.json();
  assert.equal(existingJson.needsOnboarding, false);

  const trackRes = await handleSelectAccountTrack(
    new Request('https://draftee.test/api/onboarding/account-type', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountTrack: 'advocate' }),
    }),
    {
      requireUser: async () => ({ id: 'new-user', email: 'new@example.com' }),
      adminDb: () => db,
    },
  );
  const trackJson = await trackRes.json();
  assert.equal(trackJson.nextPath, '/dashboard');
  assert.ok(db.tables.profiles[0].onboarding_completed_at);
});

test('user can create a firm, belong to multiple firms, and switch workspaces safely', async () => {
  const future = new Date(Date.now() + 30 * 86400_000).toISOString();
  const db = createMockDb({
    profiles: [
      { id: 'u-1', plan: 'basic', onboarding_completed_at: '2026-11-01T00:00:00Z', account_track: 'firm', active_org_id: null, org_id: null },
    ],
    organizations: [
      {
        id: 'org-a',
        name: 'Alpha Chambers',
        owner_id: 'owner-a',
        seats_total: 5,
        drafts_limit: 250,
        plan_started_at: '2026-12-01T00:00:00Z',
        plan_expires_at: future,
        refunded_at: null,
        status: 'active',
      },
    ],
    organization_members: [
      { id: 'm-a', org_id: 'org-a', user_id: 'u-1', role: 'partner', role_id: null, status: 'active' },
    ],
  });

  const createRes = await handleCreateFirmOrganization(
    new Request('https://draftee.test/api/firm/onboarding', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Beta Legal LLP',
        organizationType: 'law_firm',
        state: 'Delhi',
        practiceAreas: ['Corporate', 'Arbitration'],
      }),
    }),
    {
      requireUser: async () => ({ id: 'u-1', email: 'u1@example.com' }),
      adminDb: () => db,
    },
  );
  assert.equal(createRes.status, 200);
  const created = await createRes.json();
  assert.equal(created.orgId, 'org-2');

  const wsRes = await handleGetWorkspaces(new Request('https://draftee.test/api/workspaces'), {
    requireUser: async () => ({ id: 'u-1', email: 'u1@example.com' }),
    adminDb: () => db,
  });
  const wsData = await wsRes.json();
  assert.equal(wsData.firms.length, 2);
  assert.equal(wsData.personal.plan, 'basic'); // Personal subscription preserved

  // Switching to an unauthorized org fails with 403
  const badSwitch = await handleSwitchWorkspace(
    new Request('https://draftee.test/api/workspaces', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'org-foreign' }),
    }),
    {
      requireUser: async () => ({ id: 'u-1', email: 'u1@example.com' }),
      adminDb: () => db,
    },
  );
  assert.equal(badSwitch.status, 403);
});

test('invitation token preview and acceptance reject invalid/revoked/expired/wrong-email tokens', async () => {
  const validToken = 'raw-secret-token-123';
  const expiredToken = 'expired-token-456';
  const revokedToken = 'revoked-token-789';
  const db = createMockDb({
    organizations: [{ id: 'org-1', name: 'Lex Chambers', owner_id: 'owner-1', status: 'active' }],
    organization_invitations: [
      {
        id: 'inv-valid',
        org_id: 'org-1',
        email: 'invitee@example.com',
        role_slug: 'associate_advocate',
        token_hash: hashInvitationToken(validToken),
        status: 'pending',
        expires_at: new Date(Date.now() + 86400_000).toISOString(),
        revoked_at: null,
        accepted_at: null,
      },
      {
        id: 'inv-exp',
        org_id: 'org-1',
        email: 'invitee@example.com',
        role_slug: 'associate_advocate',
        token_hash: hashInvitationToken(expiredToken),
        status: 'pending',
        expires_at: new Date(Date.now() - 10_000).toISOString(),
        revoked_at: null,
        accepted_at: null,
      },
      {
        id: 'inv-rev',
        org_id: 'org-1',
        email: 'invitee@example.com',
        role_slug: 'associate_advocate',
        token_hash: hashInvitationToken(revokedToken),
        status: 'revoked',
        expires_at: new Date(Date.now() + 86400_000).toISOString(),
        revoked_at: new Date().toISOString(),
        accepted_at: null,
      },
    ],
  });

  const revRes = await handlePreviewFirmInviteToken(
    new Request(`https://draftee.test/api/firm/invitations/accept?token=${revokedToken}`),
    { requireUser: async () => ({ id: 'u-2', email: 'invitee@example.com' }), adminDb: () => db },
  );
  assert.equal(revRes.status, 410);

  const expRes = await handlePreviewFirmInviteToken(
    new Request(`https://draftee.test/api/firm/invitations/accept?token=${expiredToken}`),
    { requireUser: async () => ({ id: 'u-2', email: 'invitee@example.com' }), adminDb: () => db },
  );
  assert.equal(expRes.status, 410);

  const wrongEmailAccept = await handleAcceptFirmInviteToken(
    new Request('https://draftee.test/api/firm/invitations/accept', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: validToken }),
    }),
    { requireUser: async () => ({ id: 'u-other', email: 'other@example.com' }), adminDb: () => db },
  );
  assert.equal(wrongEmailAccept.status, 403);

  const okAccept = await handleAcceptFirmInviteToken(
    new Request('https://draftee.test/api/firm/invitations/accept', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: validToken }),
    }),
    { requireUser: async () => ({ id: 'u-2', email: 'invitee@example.com' }), adminDb: () => db },
  );
  assert.equal(okAccept.status, 200);
  assert.equal(db.tables.organization_members.length, 1);

  const access = await resolveFirmAccess(db, 'u-2', 'org-1', 'drafts.generate', {
    requireActiveSubscription: false,
  });
  assert.ok(access.access);
});

test('Personal/Firm separation blocks Firm-only switch to Personal and Personal-only Firm creation while allowing invites', async () => {
  const future = new Date(Date.now() + 30 * 86400_000).toISOString();
  const inviteToken = 'personal-invite-token';
  const db = createMockDb({
    profiles: [
      { id: 'firm-only', plan: 'free', onboarding_completed_at: '2026-11-01T00:00:00Z', account_track: 'firm', active_org_id: 'org-a', org_id: 'org-a' },
      { id: 'personal-only', plan: 'free', onboarding_completed_at: '2026-11-01T00:00:00Z', account_track: 'lawyer', active_org_id: null, org_id: null },
      { id: 'dual-paid', plan: 'pro', plan_expires_at: future, onboarding_completed_at: '2026-11-01T00:00:00Z', account_track: 'lawyer', active_org_id: 'org-a', org_id: null },
    ],
    organizations: [
      { id: 'org-a', name: 'Alpha Firm', owner_id: 'firm-only', status: 'active', plan_expires_at: future },
    ],
    organization_members: [
      { id: 'm-1', org_id: 'org-a', user_id: 'firm-only', role: 'owner', status: 'active' },
      { id: 'm-2', org_id: 'org-a', user_id: 'dual-paid', role: 'partner', status: 'active' },
    ],
    organization_invitations: [
      {
        id: 'inv-personal',
        org_id: 'org-a',
        email: 'solo@example.com',
        role_slug: 'associate_advocate',
        token_hash: hashInvitationToken(inviteToken),
        status: 'pending',
        expires_at: future,
        revoked_at: null,
        accepted_at: null,
      },
    ],
  });

  // Firm-only user is marked isFirmOnly and cannot switch into Personal workspace
  const firmWs = await (await handleGetWorkspaces(new Request('https://draftee.test/api/workspaces'), {
    requireUser: async () => ({ id: 'firm-only', email: 'f@example.com' }),
    adminDb: () => db,
  })).json();
  assert.equal(firmWs.isFirmOnly, true);
  assert.equal(firmWs.activeWorkspace.type, 'firm');

  const badPersonalSwitch = await handleSwitchWorkspace(
    new Request('https://draftee.test/api/workspaces', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: null }),
    }),
    { requireUser: async () => ({ id: 'firm-only', email: 'f@example.com' }), adminDb: () => db },
  );
  assert.equal(badPersonalSwitch.status, 403);

  // Dual paid user CAN switch into Personal workspace
  const dualSwitch = await handleSwitchWorkspace(
    new Request('https://draftee.test/api/workspaces', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: null }),
    }),
    { requireUser: async () => ({ id: 'dual-paid', email: 'd@example.com' }), adminDb: () => db },
  );
  assert.equal(dualSwitch.status, 200);

  // Personal-only user cannot create a Firm directly via onboarding API
  const blockedCreate = await handleCreateFirmOrganization(
    new Request('https://draftee.test/api/firm/onboarding', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Solo Attempt', state: 'Delhi' }),
    }),
    { requireUser: async () => ({ id: 'personal-only', email: 'solo@example.com' }), adminDb: () => db },
  );
  assert.equal(blockedCreate.status, 403);

  // Personal-only user CAN still accept a valid Firm invitation
  const acceptRes = await handleAcceptFirmInviteToken(
    new Request('https://draftee.test/api/firm/invitations/accept', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: inviteToken }),
    }),
    { requireUser: async () => ({ id: 'personal-only', email: 'solo@example.com' }), adminDb: () => db },
  );
  assert.equal(acceptRes.status, 200);
});
