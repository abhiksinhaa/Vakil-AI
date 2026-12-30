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

const { handleGetFirmDashboard, handleUpdateFirmSettings } = await import('../src/lib/firm/dashboardHandlers.ts');
const { handleGetFirmTeam, handleMutateFirmTeam } = await import('../src/lib/firm/teamHandlers.ts');
const { handleFirmCreateOrder, handleEnterpriseInquiry } = await import('../src/lib/firm/pricingHandlers.ts');
const { handleVerifyFirmPayment } = await import('../src/lib/razorpayFirmVerify.ts');
const { FIRM_PLAN_CATALOG, FIRM_PRICING_VERSION } = await import('../src/lib/firm/pricing.ts');
const crypto = await import('node:crypto');

function makeDb(seed = {}) {
  const tables = {
    profiles: [],
    organizations: [],
    organization_members: [],
    organization_roles: [],
    organization_role_permissions: [],
    organization_invitations: [],
    firm_subscriptions: [],
    firm_audit_logs: [],
    clients: [],
    matters: [],
    matter_members: [],
    ethical_walls: [],
    drafts: [],
    hearings: [],
    tasks: [],
    firm_invoices: [],
    ...seed,
  };

  function from(table) {
    tables[table] ??= [];
    let op = 'select';
    let values = null;
    const filters = [];

    const match = (row) =>
      filters.every((f) => {
        if (f.type === 'eq') return row[f.col] === f.val;
        if (f.type === 'in') return f.val.includes(row[f.col]);
        if (f.type === 'gte') return row[f.col] != null && String(row[f.col]) >= String(f.val);
        if (f.type === 'gt') return row[f.col] != null && String(row[f.col]) > String(f.val);
        if (f.type === 'lte') return row[f.col] != null && String(row[f.col]) <= String(f.val);
        return true;
      });

    const api = {
      select(_cols, opts = {}) { api._count = opts.count; api._head = opts.head; return api; },
      eq(col, val) { filters.push({ type: 'eq', col, val }); return api; },
      in(col, val) { filters.push({ type: 'in', col, val }); return api; },
      gte(col, val) { filters.push({ type: 'gte', col, val }); return api; },
      gt(col, val) { filters.push({ type: 'gt', col, val }); return api; },
      lte(col, val) { filters.push({ type: 'lte', col, val }); return api; },
      order() { return api; },
      limit() { return api; },
      insert(v) { op = 'insert'; values = v; return api; },
      update(v) { op = 'update'; values = v; return api; },
      delete() { op = 'delete'; return api; },
      single() { return Promise.resolve(run(true)); },
      maybeSingle() { return Promise.resolve(run(true)); },
      then(res, rej) { return Promise.resolve(run(false)).then(res, rej); },
    };

    function run(single) {
      const rows = tables[table];
      if (op === 'insert') {
        const list = (Array.isArray(values) ? values : [values]).map((r, i) => ({
          id: r.id || `${table}-${rows.length + i + 1}`,
          ...r,
        }));
        rows.push(...list);
        return { data: single ? list[0] : list, error: null };
      }
      if (op === 'update') {
        const matched = rows.filter(match);
        matched.forEach((r) => Object.assign(r, values));
        return { data: single ? matched[0] ?? null : matched, error: null };
      }
      if (op === 'delete') {
        tables[table] = rows.filter((r) => !match(r));
        return { data: null, error: null };
      }
      const found = rows.filter(match).map((row) => {
        if (table === 'organization_members') {
          const org = tables.organizations.find((o) => o.id === row.org_id) ?? null;
          const role = tables.organization_roles.find((r) => r.id === row.role_id) ?? null;
          return { ...row, organizations: org, organization_roles: role };
        }
        return { ...row };
      });
      if (api._count) return { data: api._head ? null : found, count: found.length, error: null };
      return { data: single ? found[0] ?? null : found, error: null };
    }
    return api;
  }

  return { tables, from };
}

test('dashboard hides matters behind ethical walls even for the Firm Owner and separates finance roles', async () => {
  const future = new Date(Date.now() + 86400_000).toISOString();
  const db = makeDb({
    organizations: [{ id: 'org-1', name: 'Apex Law', owner_id: 'owner-1', plan_started_at: '2026-01-01T00:00:00Z', plan_expires_at: future, status: 'active' }],
    organization_members: [
      { id: 'm-owner', org_id: 'org-1', user_id: 'owner-1', role: 'owner', status: 'active' },
      { id: 'm-fin', org_id: 'org-1', user_id: 'fin-1', role: 'finance_accountant', status: 'active' },
    ],
    matters: [
      { id: 'mat-open', org_id: 'org-1', title: 'Open Civil Suit', status: 'active', access_scope: 'all_firm' },
      { id: 'mat-walled', org_id: 'org-1', title: 'Conflicted M&A Matter', status: 'active', access_scope: 'restricted', created_by: 'partner-2' },
    ],
    ethical_walls: [{ id: 'w-1', org_id: 'org-1', matter_id: 'mat-walled', user_id: 'owner-1' }],
    drafts: [
      { id: 'd-1', org_id: 'org-1', matter_id: 'mat-walled', title: 'Secret Draft', status: 'IN_REVIEW' },
      { id: 'd-2', org_id: 'org-1', matter_id: 'mat-open', title: 'Open Notice', status: 'DRAFT' },
    ],
  });

  const ownerRes = await handleGetFirmDashboard(
    new Request('https://draftee.test/api/firm/dashboard?orgId=org-1'),
    { requireUser: async () => ({ id: 'owner-1', email: 'owner@apex.in' }), adminDb: () => db },
  );
  const ownerJson = await ownerRes.json();
  assert.equal(ownerJson.stats.totalMatters, 1);
  assert.equal(ownerJson.feeds.recentMatters[0].id, 'mat-open');
  // Draft on walled matter is excluded
  assert.equal(ownerJson.stats.draftsGenerated, 1);

  const finRes = await handleGetFirmDashboard(
    new Request('https://draftee.test/api/firm/dashboard?orgId=org-1'),
    { requireUser: async () => ({ id: 'fin-1', email: 'fin@apex.in' }), adminDb: () => db },
  );
  const finJson = await finRes.json();
  // Finance has billing view, but null (hidden) for matters & drafts
  assert.equal(finJson.stats.draftsGenerated, null);
  assert.equal(finJson.stats.totalMatters, null);
  assert.equal(finJson.stats.outstandingInvoices, 0);
});

test('team management prevents users from altering their own role and enforces seat limit', async () => {
  const db = makeDb({
    organizations: [{ id: 'org-1', name: 'Apex Law', owner_id: 'owner-1', seats_total: 1, status: 'active' }],
    organization_roles: [
      { id: 'r-owner', org_id: 'org-1', slug: 'firm_owner', name: 'Firm Owner' },
      { id: 'r-assoc', org_id: 'org-1', slug: 'associate_advocate', name: 'Associate Advocate' },
    ],
    organization_members: [
      { id: 'm-1', org_id: 'org-1', user_id: 'owner-1', role: 'owner', role_id: 'r-owner', status: 'active' },
      { id: 'm-2', org_id: 'org-1', user_id: 'assoc-1', role: 'associate_advocate', role_id: 'r-assoc', status: 'active' },
    ],
  });

  // Self role-change blocked
  const selfRes = await handleMutateFirmTeam(
    new Request('https://draftee.test/api/firm/team', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'org-1', action: 'change_role', memberId: 'm-1', roleId: 'r-assoc' }),
    }),
    { requireUser: async () => ({ id: 'owner-1' }), adminDb: () => db },
  );
  assert.equal(selfRes.status, 403);

  // Non-authorized member blocked from inviting
  const assocInvite = await handleMutateFirmTeam(
    new Request('https://draftee.test/api/firm/team', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'org-1', action: 'invite', email: 'new@apex.in', roleId: 'r-assoc' }),
    }),
    { requireUser: async () => ({ id: 'assoc-1' }), adminDb: () => db },
  );
  assert.equal(assocInvite.status, 403);

  // Owner hit seat limit (2 active members >= 1 seat_total)
  const seatLimitRes = await handleMutateFirmTeam(
    new Request('https://draftee.test/api/firm/team', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'org-1', action: 'invite', email: 'new@apex.in', roleId: 'r-assoc' }),
    }),
    { requireUser: async () => ({ id: 'owner-1' }), adminDb: () => db },
  );
  assert.equal(seatLimitRes.status, 409);

  const teamRes = await handleGetFirmTeam(
    new Request('https://draftee.test/api/firm/team?orgId=org-1'),
    { requireUser: async () => ({ id: 'owner-1' }), adminDb: () => db },
  );
  assert.equal(teamRes.status, 200);
});

test('Firm checkout enforces unified monthly pricing, extra seats formula, rejects Chambers/Enterprise/annual, and isolates Personal plan', async () => {
  const db = makeDb({
    profiles: [{ id: 'owner-1', plan: 'free' }],
    organizations: [{ id: 'org-1', name: 'Apex Law', owner_id: 'owner-1', firm_tier: 'law_firm', seats_total: 15, drafts_limit: 500, status: 'active' }],
    organization_members: [
      { id: 'm-1', org_id: 'org-1', user_id: 'owner-1', role: 'owner', status: 'active' },
      { id: 'm-2', org_id: 'org-1', user_id: 'u-2', role: 'associate_advocate', status: 'active' },
      { id: 'm-3', org_id: 'org-1', user_id: 'u-3', role: 'associate_advocate', status: 'active' },
      { id: 'm-4', org_id: 'org-1', user_id: 'u-4', role: 'associate_advocate', status: 'active' },
      { id: 'm-5', org_id: 'org-1', user_id: 'u-5', role: 'associate_advocate', status: 'active' },
      { id: 'm-6', org_id: 'org-1', user_id: 'u-6', role: 'associate_advocate', status: 'active' },
    ],
    firm_draft_reservations: [
      { id: 'r-1', org_id: 'org-1', user_id: 'owner-1', status: 'committed', period_start: '2099-01-01T00:00:00.000Z' },
      { id: 'r-2', org_id: 'org-1', user_id: 'u-2', status: 'committed', period_start: '2099-01-01T00:00:00.000Z' },
      { id: 'r-3', org_id: 'org-1', user_id: 'u-2', status: 'committed', period_start: '2099-01-01T00:00:00.000Z' },
    ],
  });

  // Reject retired Chambers tier
  const chambersRes = await handleFirmCreateOrder(
    new Request('https://draftee.test/api/firm/pricing/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'org-1', tier: 'chambers', billingCycle: 'monthly' }),
    }),
    {
      requireUser: async () => ({ id: 'owner-1' }),
      adminDb: () => db,
      createOrder: async (params) => ({ id: 'order_bad', amount: params.amount }),
    },
  );
  assert.equal(chambersRes.status, 400);

  // Reject Enterprise inquiry endpoint
  const enterpriseRes = await handleEnterpriseInquiry(
    new Request('https://draftee.test/api/firm/pricing/enterprise', { method: 'POST' }),
    { requireUser: async () => ({ id: 'owner-1' }), adminDb: () => db },
  );
  assert.equal(enterpriseRes.status, 410);

  // Reject annual billing cycle
  const annualRes = await handleFirmCreateOrder(
    new Request('https://draftee.test/api/firm/pricing/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'org-1', tier: 'law_firm', billingCycle: 'annual' }),
    }),
    {
      requireUser: async () => ({ id: 'owner-1' }),
      adminDb: () => db,
      createOrder: async (params) => ({ id: 'order_bad', amount: params.amount }),
    },
  );
  assert.equal(annualRes.status, 400);

  // Reject reducing seats below active member count (6 active)
  const underSeatRes = await handleFirmCreateOrder(
    new Request('https://draftee.test/api/firm/pricing/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'org-1', tier: 'law_firm', billingCycle: 'monthly', additionalSeats: 0 }),
    }),
    {
      requireUser: async () => ({ id: 'owner-1' }),
      adminDb: () => db,
      createOrder: async (params) => ({ id: 'order_bad', amount: params.amount }),
    },
  );
  assert.equal(underSeatRes.status, 400);

  // 6 active members = ₹1,999 + (1 × ₹299) = ₹2,298 (229800 paise); ignore spoofed amount in body
  let capturedOrder = null;
  const checkoutRes = await handleFirmCreateOrder(
    new Request('https://draftee.test/api/firm/pricing/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'org-1', tier: 'law_firm', billingCycle: 'monthly', amount: 100 }),
    }),
    {
      requireUser: async () => ({ id: 'owner-1' }),
      adminDb: () => db,
      createOrder: async (params) => {
        capturedOrder = params;
        return { id: 'order_firm_1', amount: params.amount };
      },
    },
  );
  assert.equal(checkoutRes.status, 200);
  const checkoutData = await checkoutRes.json();
  assert.equal(checkoutData.amount, 229800);
  assert.equal(capturedOrder.notes.extraSeats, '1');
  assert.equal(capturedOrder.notes.totalSeats, '6');

  // Team listing tracks per-member draft usage and org pooled total
  const teamData = await (
    await handleGetFirmTeam(
      new Request('https://draftee.test/api/firm/team?orgId=org-1'),
      { requireUser: async () => ({ id: 'owner-1' }), adminDb: () => db },
    )
  ).json();
  assert.equal(teamData.organization.seatsUsed, 6);
  assert.equal(teamData.organization.draftsUsed, 3);
  assert.equal(teamData.organization.draftsLimit, 500);
  assert.equal(teamData.organization.activeMemberPricing.totalAmountPaise, 229800);
  assert.equal(teamData.members.find((m) => m.user_id === 'owner-1').draftsUsedThisPeriod, 1);
  assert.equal(teamData.members.find((m) => m.user_id === 'u-2').draftsUsedThisPeriod, 2);

  const secret = 'test_rzp_secret';
  const orderId = 'order_firm_1';
  const paymentId = 'pay_firm_1';
  const sig = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');

  // Mismatched amount rejected
  const badVerify = await handleVerifyFirmPayment(
    new Request('https://draftee.test/api/razorpay/verify-firm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sig }),
    }),
    {
      requireUser: async () => ({ id: 'owner-1' }),
      adminDb: () => db,
      keySecret: secret,
      fetchOrder: async () => ({
        id: orderId,
        amount: FIRM_PLAN_CATALOG.law_firm.monthlyAmountPaise, // missing ₹299 for extra seat!
        notes: {
          scope: 'firm_subscription',
          orgId: 'org-1',
          userId: 'owner-1',
          tier: 'law_firm',
          billingCycle: 'monthly',
          extraSeats: '1',
          pricingVersion: FIRM_PRICING_VERSION,
        },
      }),
    },
  );
  assert.equal(badVerify.status, 400);

  // Exact verified amount sets seats_total = 6 (NOT stale unpaid 15!) and preserves Personal plan
  const verifyRes = await handleVerifyFirmPayment(
    new Request('https://draftee.test/api/razorpay/verify-firm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: sig,
      }),
    }),
    {
      requireUser: async () => ({ id: 'owner-1' }),
      adminDb: () => db,
      keySecret: secret,
      fetchOrder: async () => ({
        id: orderId,
        amount: 229800,
        notes: {
          scope: 'firm_subscription',
          orgId: 'org-1',
          userId: 'owner-1',
          tier: 'law_firm',
          billingCycle: 'monthly',
          extraSeats: '1',
          pricingVersion: FIRM_PRICING_VERSION,
        },
      }),
    },
  );

  assert.equal(verifyRes.status, 200);
  assert.equal(db.tables.organizations[0].firm_tier, 'law_firm');
  assert.equal(db.tables.organizations[0].seats_total, 6);
  assert.equal(db.tables.organizations[0].drafts_limit, 500);
  assert.equal(db.tables.firm_subscriptions[0].extra_seats, 1);
  assert.equal(db.tables.firm_subscriptions[0].seat_limit, 6);
  assert.equal(db.tables.firm_subscriptions[0].amount_paise, 229800);
  assert.equal(db.tables.profiles[0].plan, 'free'); // Personal plan untouched

  // Settings update writes audit log
  const settingsRes = await handleUpdateFirmSettings(
    new Request('https://draftee.test/api/firm/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'org-1', city: 'New Delhi' }),
    }),
    { requireUser: async () => ({ id: 'owner-1' }), adminDb: () => db },
  );
  assert.equal(settingsRes.status, 200);
  assert.ok(db.tables.firm_audit_logs.some((l) => l.action === 'settings.updated'));
});

test('expired pending invitations do not consume seats and resend/revoke/reactivate enforce consistent limits', async () => {
  const pastIso = new Date(Date.now() - 86400_000).toISOString();
  const futureIso = new Date(Date.now() + 5 * 86400_000).toISOString();
  const db = makeDb({
    organizations: [{ id: 'org-1', name: 'Apex Law', owner_id: 'owner-1', seats_total: 2, status: 'active' }],
    organization_roles: [
      { id: 'r-owner', org_id: 'org-1', slug: 'firm_owner', name: 'Firm Owner' },
      { id: 'r-assoc', org_id: 'org-1', slug: 'associate_advocate', name: 'Associate Advocate' },
    ],
    organization_members: [
      { id: 'm-owner', org_id: 'org-1', user_id: 'owner-1', role: 'owner', role_id: 'r-owner', status: 'active' },
      { id: 'm-susp', org_id: 'org-1', user_id: 'susp-1', role: 'associate_advocate', role_id: 'r-assoc', status: 'suspended' },
    ],
    organization_invitations: [
      {
        id: 'inv-expired',
        org_id: 'org-1',
        email: 'stale@apex.in',
        role_id: 'r-assoc',
        role_slug: 'associate_advocate',
        status: 'pending',
        expires_at: pastIso,
      },
    ],
  });
  const ownerDeps = { requireUser: async () => ({ id: 'owner-1' }), adminDb: () => db };

  // GET /api/firm/team excludes expired pending invite from seat count and marks it expired
  const teamData = await (
    await handleGetFirmTeam(new Request('https://draftee.test/api/firm/team?orgId=org-1'), ownerDeps)
  ).json();
  assert.equal(teamData.organization.seatsUsed, 1);
  assert.equal(teamData.organization.pendingInvites, 0);
  assert.equal(teamData.invitations[0].status, 'expired');
  assert.equal(teamData.invitations[0].isExpired, true);

  // New invite succeeds using the seat freed by the expired invite (1 active + 0 unexpired pending < 2)
  const freshInviteRes = await handleMutateFirmTeam(
    new Request('https://draftee.test/api/firm/team', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'org-1', action: 'invite', email: 'stale@apex.in', roleId: 'r-assoc' }),
    }),
    ownerDeps,
  );
  assert.equal(freshInviteRes.status, 200);
  assert.equal(db.tables.organization_invitations[0].status, 'expired');

  // Now 1 active + 1 valid pending = 2 seats -> resending an expired invite must return 409
  db.tables.organization_invitations.push({
    id: 'inv-expired-2',
    org_id: 'org-1',
    email: 'old2@apex.in',
    role_id: 'r-assoc',
    role_slug: 'associate_advocate',
    status: 'expired',
    expires_at: pastIso,
  });
  const resendBlocked = await handleMutateFirmTeam(
    new Request('https://draftee.test/api/firm/team', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'org-1', action: 'resend_invite', invitationId: 'inv-expired-2' }),
    }),
    ownerDeps,
  );
  assert.equal(resendBlocked.status, 409);

  // Revoke works cleanly on expired invites
  const revokeExpired = await handleMutateFirmTeam(
    new Request('https://draftee.test/api/firm/team', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'org-1', action: 'revoke_invite', invitationId: 'inv-expired-2' }),
    }),
    ownerDeps,
  );
  assert.equal(revokeExpired.status, 200);
  assert.equal(db.tables.organization_invitations.find((i) => i.id === 'inv-expired-2').status, 'revoked');

  // Revoke the valid pending invite, leaving only an expired pending invite -> reactivation succeeds!
  db.tables.organization_invitations.push({
    id: 'inv-expired-3',
    org_id: 'org-1',
    email: 'old3@apex.in',
    role_id: 'r-assoc',
    role_slug: 'associate_advocate',
    status: 'pending',
    expires_at: pastIso,
  });
  db.tables.organization_invitations[1].status = 'revoked';
  const reactivateOk = await handleMutateFirmTeam(
    new Request('https://draftee.test/api/firm/team', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'org-1', action: 'reactivate', memberId: 'm-susp' }),
    }),
    ownerDeps,
  );
  assert.equal(reactivateOk.status, 200);
  assert.equal(db.tables.organization_members.find((m) => m.id === 'm-susp').status, 'active');

  // Confirm unexpired pending invites DO still block
  db.tables.organizations[0].seats_total = 3;
  db.tables.organization_invitations.push({
    id: 'inv-live',
    org_id: 'org-1',
    email: 'live@apex.in',
    role_id: 'r-assoc',
    role_slug: 'associate_advocate',
    status: 'pending',
    expires_at: futureIso,
  });
  const blockedByLive = await handleMutateFirmTeam(
    new Request('https://draftee.test/api/firm/team', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: 'org-1', action: 'invite', email: 'extra@apex.in', roleId: 'r-assoc' }),
    }),
    ownerDeps,
  );
  assert.equal(blockedByLive.status, 409);
});
