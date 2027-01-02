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

const { handleGetWorkspaces } = await import('../src/lib/firm/onboardingHandlers.ts');
const { PLAN_CONFIG } = await import('../src/lib/plans.ts');
const { FIRM_PLAN_CATALOG } = await import('../src/lib/firm/pricing.ts');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function createEmptyProfileDb() {
  const tables = {
    profiles: [],
    organizations: [],
    organization_members: [],
    organization_roles: [],
    organization_role_permissions: [],
  };
  return {
    from(table) {
      const api = {
        select() { return api; },
        eq() { return api; },
        in() { return api; },
        order() { return api; },
        limit() { return api; },
        maybeSingle() { return Promise.resolve({ data: null, error: null }); },
        then(resolve, reject) {
          return Promise.resolve({ data: tables[table] ?? [], error: null }).then(resolve, reject);
        },
      };
      return api;
    },
  };
}

test('Priority 1: handleGetWorkspaces requires onboarding when profile row is missing and user has no firms', async () => {
  const res = await handleGetWorkspaces(new Request('https://draftee.test/api/workspaces'), {
    requireUser: async () => ({ id: 'brand-new-user', email: 'new@draftee.test' }),
    adminDb: () => createEmptyProfileDb(),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.needsOnboarding, true);
  assert.equal(body.activeWorkspace.type, 'personal');
  assert.equal(body.firms.length, 0);
});

test('Priority 1: AccountSelectionPage presents two distinct editions and globals.css protects .firm-modern-ui', () => {
  const globals = read('app/globals.css');
  const accountSelection = read('src/components/onboarding/AccountSelectionPage.tsx');
  const firmOnboarding = read('src/components/onboarding/FirmOnboardingPage.tsx');
  const firmJoin = read('app/firm/join/page.tsx');
  const routeGuard = read('src/components/RouteGuard.tsx');

  // All 5 flat-surface !important rules exclude .firm-modern-ui and its descendants
  const exclusions = globals.match(/:not\(\.firm-modern-ui\):not\(\.firm-modern-ui \*\)/g) ?? [];
  assert.equal(exclusions.length, 5);

  assert.match(accountSelection, /firm-modern-ui/);
  assert.match(accountSelection, /Individual \/ Lawyer/);
  assert.match(accountSelection, /Law Firm \/ Chamber/);
  assert.match(accountSelection, /keep-action-box/);
  assert.match(accountSelection, /Sign Out/);
  assert.match(firmOnboarding, /firm-modern-ui/);
  assert.match(firmJoin, /firm-modern-ui/);
  assert.match(routeGuard, /firm-modern-ui/);
});

test('Priority 2: AppContext deduplicates account refresh and eliminates redundant ensure-records calls', () => {
  const appContext = read('src/context/AppContext.tsx');
  const userAccount = read('src/lib/userAccount.ts');
  const dashboard = read('src/components/Dashboard.tsx');
  const navbar = read('src/components/Navbar.tsx');
  const bell = read('src/components/NotificationBell.tsx');
  const invitePrompt = read('src/components/FirmInvitePrompt.tsx');
  const firmDashboard = read('src/components/firm/FirmDashboardPage.tsx');

  assert.match(userAccount, /export async function ensureUserRecordsWithToken/);
  assert.match(userAccount, /AbortController/);

  assert.match(appContext, /ensureUserRecordsWithToken/);
  assert.doesNotMatch(appContext, /fetchProfile\(/);
  assert.doesNotMatch(appContext, /fetchSubscription\(/);
  assert.match(appContext, /inFlightRef/);
  assert.match(appContext, /activeUserIdRef/);
  assert.match(appContext, /BACKGROUND_REFRESH_MIN_GAP_MS = 60_000/);
  assert.match(appContext, /BACKGROUND_REFRESH_INTERVAL_MS = 5 \* 60_000/);
  assert.match(appContext, /hasPendingAuthCallbackInUrl/);
  assert.match(appContext, /silent/);

  assert.match(dashboard, /Promise\.all\(\[/);
  assert.match(navbar, /firmOwnerCheckCache/);
  assert.match(bell, /inFlightRef/);
  assert.match(bell, /loadNotifications\(true, true\)/);
  assert.match(invitePrompt, /invitesCache/);
  assert.match(firmDashboard, /loading && !data/);
});

test('Priority 3: Firm mobile creation flows support ?new=1, visible submit buttons, sticky bars, and error safety', () => {
  const firmDashboard = read('src/components/firm/FirmDashboardPage.tsx');
  const clientsPage = read('src/components/firm/FirmClientsPage.tsx');
  const mattersPage = read('src/components/firm/FirmMattersPage.tsx');
  const hearingsPage = read('src/components/firm/FirmHearingsPage.tsx');
  const firmLayout = read('src/components/firm/FirmLayout.tsx');

  assert.match(firmDashboard, /\/firm\/clients\?new=1/);
  assert.match(firmDashboard, /\/firm\/matters\?new=1/);
  assert.match(firmDashboard, /\/firm\/hearings\?new=1/);
  assert.match(firmLayout, /firm-modern-ui/);
  assert.match(firmLayout, /overflow-x-clip/);

  for (const route of ['app/firm/clients/page.tsx', 'app/firm/matters/page.tsx', 'app/firm/hearings/page.tsx']) {
    const content = read(route);
    assert.match(content, /Suspense/, `${route} should wrap client component in Suspense for useSearchParams`);
  }

  for (const [name, src, buttonLabel] of [
    ['FirmClientsPage', clientsPage, 'Save Client'],
    ['FirmMattersPage', mattersPage, 'Create Matter'],
    ['FirmHearingsPage', hearingsPage, 'Schedule Hearing'],
  ]) {
    assert.match(src, /searchParams\.get\('new'\) === '1'/, `${name} must open form on ?new=1`);
    assert.match(src, /keep-action-box/, `${name} must protect primary action buttons`);
    assert.match(src, /sticky bottom-0/, `${name} must provide a sticky mobile submit bar`);
    assert.match(src, new RegExp(buttonLabel), `${name} must label submit button "${buttonLabel}"`);
    assert.match(src, /role="status"/, `${name} must render success feedback`);
    assert.match(src, /role="alert"/, `${name} must render error feedback`);
  }

  // FirmHearingsPage only clears & closes form when mutation succeeds
  assert.match(hearingsPage, /Promise<boolean>/);
  assert.match(hearingsPage, /if \(!ok\) return;/);
});

test('Priority 4: Landing page communicates both editions with accurate pricing constants and no dead links', () => {
  const landing = read('src/components/LandingPage.tsx');
  const landingCss = read('src/styles/landing.css');

  assert.match(landing, /AI Legal Workspace for Lawyers, Advocates and Law Firms\./);
  assert.match(landing, /Personal Edition/);
  assert.match(landing, /Firm Edition/);
  assert.match(landing, /PLAN_CONFIG/);
  assert.match(landing, /FIRM_PLAN_CATALOG/);
  assert.match(landing, /drafteesupport@gmail\.com/);
  assert.match(landing, /TermsContent/);
  assert.match(landing, /PrivacyContent/);
  assert.match(landing, /firm-modern-ui/);

  // Logged-in CTAs must never hardcode /dashboard
  assert.doesNotMatch(landing, /href="\/dashboard"/);
  // Stale copy must be gone
  assert.doesNotMatch(landing, /English or Hindi\./);
  assert.doesNotMatch(landing, /10\+ legal document types/);
  assert.doesNotMatch(landing, /href="#"/);
  // Existing advocate feedback preserved without invented claims
  assert.match(landing, /Adv\. Soniya Makwana/);
  assert.match(landing, /Adv\. Shabnam Khan/);
  assert.match(landing, /Adv\. Shakshi Dhari Singh/);

  // Pricing constants remain untouched
  assert.equal(PLAN_CONFIG.basic.monthlyAmount, 19900);
  assert.equal(PLAN_CONFIG.pro.monthlyAmount, 39900);
  assert.equal(FIRM_PLAN_CATALOG.law_firm.monthlyAmountPaise, 199900);
  assert.equal(FIRM_PLAN_CATALOG.law_firm.seatLimit, 5);
  assert.equal(FIRM_PLAN_CATALOG.law_firm.extraSeatMonthlyPaise, 29900);
  assert.equal(FIRM_PLAN_CATALOG.law_firm.draftsLimit, 500);

  // Navy / white / blue visual tokens
  assert.match(landingCss, /--v2-navy:\s*#0b1424/i);
  assert.match(landingCss, /--v2-blue:\s*#1e40af/i);
});

test('Landing v2: real media slots, restrained flat design, reduced motion, and zero fake UI or reference leaks', () => {
  const landing = read('src/components/LandingPage.tsx');
  const mediaFrame = read('src/components/landing/RealMediaFrame.tsx');
  const manifest = read('src/components/landing/landingMediaManifest.ts');
  const reveal = read('src/components/landing/useReveal.ts');
  const landingCss = read('src/styles/landing.css');

  assert.match(landing, /RealMediaFrame/);
  assert.match(landing, /LANDING_MEDIA/);
  assert.match(landing, /AI Drafting/);
  assert.match(landing, /Matter Management/);
  assert.match(landing, /Firm Workspace/);
  assert.match(landing, /Personal Edition/);
  assert.match(manifest, /hero-workspace\.mp4/);
  assert.match(manifest, /hero-mobile\.png/);
  assert.match(mediaFrame, /prefers-reduced-motion|usePrefersReducedMotion/);
  assert.match(reveal, /IntersectionObserver/);
  assert.match(reveal, /prefers-reduced-motion: reduce/);
  assert.match(landingCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(landingCss, /main:has\(\.landing-body\)/);
  assert.doesNotMatch(landingCss, /linear-gradient|radial-gradient/i);

  // Fake HTML UI demo component must be gone
  assert.equal(fs.existsSync(path.join(root, 'src/components/landing/ProductStageDemos.tsx')), false);
  // Real asset guide must exist for the founder
  assert.equal(fs.existsSync(path.join(root, 'public/landing/README.md')), true);

  // Zero reference-site copy/brand leakage
  for (const src of [landing, mediaFrame, manifest, landingCss]) {
    assert.doesNotMatch(src, /oneauris/i);
  }
});
