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
  canAccessFirmNavigation,
  resolvePostAuthDestination,
  resolveWorkspaceHomePath,
} = await import('../src/lib/onboardingRouting.ts');
const {
  handleCreateFirmOrganization,
  handleGetWorkspaces,
  handleSelectAccountTrack,
} = await import('../src/lib/firm/onboardingHandlers.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function createMockDb(seed = {}) {
  const tables = {
    profiles: [],
    organizations: [],
    organization_members: [],
    organization_roles: [],
    organization_role_permissions: [],
    ...seed,
  };

  function from(table) {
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
        return { ...row };
      });
      return { data: single ? found[0] ?? null : found, error: null };
    }

    return api;
  }

  return {
    tables,
    from,
    async rpc(fnName, args) {
      if (fnName === 'create_firm_organization') {
        const orgId = `org-${tables.organizations.length + 1}`;
        const future = new Date(Date.now() + 14 * 86400_000).toISOString();
        tables.organizations.push({
          id: orgId,
          name: args.p_name,
          owner_id: args.p_owner_id,
          organization_type: args.p_organization_type,
          firm_tier: 'law_firm',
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
          invited_email: 'founder@firm.test',
          role: 'owner',
          role_id: ownerRoleId,
          status: 'active',
        });
        const profile = tables.profiles.find((p) => p.id === args.p_owner_id);
        if (profile) {
          profile.onboarding_completed_at = new Date().toISOString();
          profile.active_org_id = orgId;
        }
        return { data: orgId, error: null };
      }
      return { data: null, error: null };
    },
  };
}

test('onboarding race condition: never redirects away from /welcome before /api/workspaces resolves', () => {
  const raceFrame = resolvePostAuthDestination({
    authLoading: false,
    hasSession: true,
    accountLoading: false, // simulates stale initial state before refreshAccount starts
    workspacesLoaded: false,
    workspacesError: null,
    needsOnboarding: false, // stale default before /api/workspaces returns
    isFirmOnly: false,
    activeWorkspaceType: 'personal',
    firmCount: 0,
  });
  assert.equal(raceFrame, 'loading');
});

test('failed /api/workspaces never silently treats onboarding as completed', () => {
  const dest = resolvePostAuthDestination({
    authLoading: false,
    hasSession: true,
    accountLoading: false,
    workspacesLoaded: false,
    workspacesError: 'Unable to load your workspace status. Please try again.',
    needsOnboarding: false,
    isFirmOnly: false,
    activeWorkspaceType: 'personal',
    firmCount: 0,
  });
  assert.equal(dest, 'error');
});

test('new Lawyer signup lands on /welcome and continues to /dashboard after selection', async () => {
  const db = createMockDb({
    profiles: [
      { id: 'u-lawyer', plan: 'free', onboarding_completed_at: null, account_track: null, active_org_id: null, org_id: null },
    ],
  });
  const deps = { requireUser: async () => ({ id: 'u-lawyer', email: 'lawyer@example.test' }), adminDb: () => db };

  const wsBefore = await (await handleGetWorkspaces(new Request('https://draftee.test/api/workspaces'), deps)).json();
  assert.equal(wsBefore.needsOnboarding, true);
  assert.equal(
    resolvePostAuthDestination({
      authLoading: false,
      hasSession: true,
      accountLoading: false,
      workspacesLoaded: true,
      workspacesError: null,
      needsOnboarding: wsBefore.needsOnboarding,
      isFirmOnly: wsBefore.isFirmOnly,
      activeWorkspaceType: wsBefore.activeWorkspace.type,
      firmCount: wsBefore.firms.length,
    }),
    '/welcome',
  );

  const pickRes = await (
    await handleSelectAccountTrack(
      new Request('https://draftee.test/api/onboarding/account-type', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountTrack: 'lawyer' }),
      }),
      deps,
    )
  ).json();
  assert.equal(pickRes.nextPath, '/dashboard');

  const wsAfter = await (await handleGetWorkspaces(new Request('https://draftee.test/api/workspaces'), deps)).json();
  assert.equal(wsAfter.needsOnboarding, false);
  assert.equal(
    resolvePostAuthDestination({
      authLoading: false,
      hasSession: true,
      accountLoading: false,
      workspacesLoaded: true,
      workspacesError: null,
      needsOnboarding: wsAfter.needsOnboarding,
      isFirmOnly: wsAfter.isFirmOnly,
      activeWorkspaceType: wsAfter.activeWorkspace.type,
      firmCount: wsAfter.firms.length,
    }),
    '/dashboard',
  );
});

test('new Firm signup routes /welcome -> /firm/onboarding -> /firm/dashboard', async () => {
  const db = createMockDb({
    profiles: [
      { id: 'u-firm', plan: 'free', onboarding_completed_at: null, account_track: null, active_org_id: null, org_id: null },
    ],
  });
  const deps = { requireUser: async () => ({ id: 'u-firm', email: 'founder@firm.test' }), adminDb: () => db };

  const wsBefore = await (await handleGetWorkspaces(new Request('https://draftee.test/api/workspaces'), deps)).json();
  assert.equal(wsBefore.needsOnboarding, true);

  const pickRes = await (
    await handleSelectAccountTrack(
      new Request('https://draftee.test/api/onboarding/account-type', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountTrack: 'firm' }),
      }),
      deps,
    )
  ).json();
  assert.equal(pickRes.nextPath, '/firm/onboarding');
  assert.equal(
    canAccessFirmNavigation({ accountTrack: db.tables.profiles[0].account_track, firmCount: 0, orgId: null }),
    true,
  );

  const createRes = await (
    await handleCreateFirmOrganization(
      new Request('https://draftee.test/api/firm/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Sharma Chambers', state: 'Delhi' }),
      }),
      deps,
    )
  ).json();
  assert.equal(createRes.nextPath, '/firm/dashboard');

  const wsAfter = await (await handleGetWorkspaces(new Request('https://draftee.test/api/workspaces'), deps)).json();
  assert.equal(wsAfter.needsOnboarding, false);
  assert.equal(wsAfter.activeWorkspace.type, 'firm');
  assert.equal(wsAfter.firms[0].seatsTotal, 5);
  assert.equal(
    resolvePostAuthDestination({
      authLoading: false,
      hasSession: true,
      accountLoading: false,
      workspacesLoaded: true,
      workspacesError: null,
      needsOnboarding: wsAfter.needsOnboarding,
      isFirmOnly: wsAfter.isFirmOnly,
      activeWorkspaceType: wsAfter.activeWorkspace.type,
      firmCount: wsAfter.firms.length,
    }),
    '/firm/dashboard',
  );
});

test('existing Personal and Firm logins route to their respective dashboards', async () => {
  const future = new Date(Date.now() + 86400_000).toISOString();
  const db = createMockDb({
    profiles: [
      { id: 'p-existing', plan: 'pro', plan_expires_at: future, onboarding_completed_at: '2026-10-01T00:00:00Z', account_track: 'lawyer', active_org_id: null, org_id: null },
      { id: 'f-existing', plan: 'free', onboarding_completed_at: '2026-10-01T00:00:00Z', account_track: 'firm', active_org_id: 'org-1', org_id: 'org-1' },
      { id: 'f-no-org', plan: 'free', onboarding_completed_at: '2026-10-01T00:00:00Z', account_track: 'firm', active_org_id: null, org_id: null },
    ],
    organizations: [
      { id: 'org-1', name: 'Existing Firm', owner_id: 'f-existing', seats_total: 3, drafts_limit: 500, plan_started_at: '2026-01-01T00:00:00Z', plan_expires_at: future, refunded_at: null, status: 'active' },
    ],
    organization_members: [
      { id: 'm-1', org_id: 'org-1', user_id: 'f-existing', invited_email: 'f@firm.test', role: 'owner', status: 'active' },
    ],
  });

  const personalWs = await (
    await handleGetWorkspaces(new Request('https://draftee.test/api/workspaces'), {
      requireUser: async () => ({ id: 'p-existing', email: 'p@personal.test' }),
      adminDb: () => db,
    })
  ).json();
  assert.equal(
    resolveWorkspaceHomePath({
      needsOnboarding: personalWs.needsOnboarding,
      isFirmOnly: personalWs.isFirmOnly,
      activeWorkspaceType: personalWs.activeWorkspace.type,
      firmCount: personalWs.firms.length,
    }),
    '/dashboard',
  );

  const firmWs = await (
    await handleGetWorkspaces(new Request('https://draftee.test/api/workspaces'), {
      requireUser: async () => ({ id: 'f-existing', email: 'f@firm.test' }),
      adminDb: () => db,
    })
  ).json();
  assert.equal(
    resolveWorkspaceHomePath({
      needsOnboarding: firmWs.needsOnboarding,
      isFirmOnly: firmWs.isFirmOnly,
      activeWorkspaceType: firmWs.activeWorkspace.type,
      firmCount: firmWs.firms.length,
    }),
    '/firm/dashboard',
  );
  assert.equal(firmWs.firms[0].seatsTotal, 3);

  const firmNoOrgWs = await (
    await handleGetWorkspaces(new Request('https://draftee.test/api/workspaces'), {
      requireUser: async () => ({ id: 'f-no-org', email: 'fno@firm.test' }),
      adminDb: () => db,
    })
  ).json();
  assert.equal(
    resolveWorkspaceHomePath({
      needsOnboarding: firmNoOrgWs.needsOnboarding,
      isFirmOnly: firmNoOrgWs.isFirmOnly,
      activeWorkspaceType: firmNoOrgWs.activeWorkspace.type,
      firmCount: firmNoOrgWs.firms.length,
    }),
    '/firm/onboarding',
  );
});

test('UI wiring keeps redirects, error states, and Firm entry points aligned', () => {
  const appContext = read('src/context/AppContext.tsx');
  const accountSelection = read('src/components/onboarding/AccountSelectionPage.tsx');
  const authPage = read('src/components/AuthPage.tsx');
  const routeGuard = read('src/components/RouteGuard.tsx');
  const landing = read('src/components/LandingPage.tsx');

  assert.match(appContext, /workspacesLoaded/);
  assert.match(appContext, /setWorkspacesError/);
  assert.match(appContext, /if \(!wsRes\.ok \|\| !wsData/);
  assert.match(accountSelection, /resolvePostAuthDestination/);
  assert.match(accountSelection, /Unable to load your workspace/);
  assert.match(authPage, /emailRedirectTo:\s*`\$\{window\.location\.origin\}\/welcome`/);
  assert.match(authPage, /redirectTo:\s*`\$\{window\.location\.origin\}\/welcome`/);
  assert.doesNotMatch(authPage, /router\.replace\('\/generate'\)/);
  assert.match(authPage, /\/signup\?intent=firm/);
  assert.match(routeGuard, /WorkspaceErrorScreen/);
  assert.match(routeGuard, /if \(accountLoading \|\| !workspacesLoaded\) return <LoadingScreen \/>/);
  assert.match(landing, /resolveWorkspaceHomePath/);
  assert.match(landing, /\/signup\?intent=firm/);
  assert.match(landing, /For Law Firms/);
});
