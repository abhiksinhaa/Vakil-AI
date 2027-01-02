'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useApp } from '../context/AppContext';
import { canAccessFirmNavigation, resolvePostAuthDestination } from '../lib/onboardingRouting';

const ONBOARDING_EXEMPT_PREFIXES = ['/welcome', '/firm/onboarding', '/firm/join'];
const INVITE_JOIN_PREFIX = '/firm/join';
const PERSONAL_ONLY_PREFIXES = [
  '/dashboard',
  '/generate',
  '/matters',
  '/tasks',
  '/hearings',
  '/library',
  '/history',
  '/research',
  '/pricing',
  '/refer',
  '/upload',
  '/workspace',
  '/draft',
  '/documents',
];

function matchesPrefix(pathname: string | null | undefined, prefixes: readonly string[]) {
  if (!pathname) return false;
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function LoadingScreen() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-navy">
      <div className="flex flex-col items-center gap-3">
        <div className="w-10 h-10 border-2 border-gold/30 border-t-gold rounded-full animate-spin" />
        <p className="text-cream/60 text-sm">Loading Draftee…</p>
      </div>
    </div>
  );
}

function WorkspaceErrorScreen({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="firm-modern-ui min-h-screen flex items-center justify-center bg-[#f8fbff] px-4 text-[#142d57]">
      <div className="keep-box max-w-md w-full rounded-xl border border-red-200 bg-red-50 p-6 text-center space-y-4">
        <h1 className="text-lg font-semibold text-red-800">Unable to load your workspace</h1>
        <p className="text-sm text-red-700">{message}</p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <button
            type="button"
            onClick={onRetry}
            className="keep-action-box w-full sm:w-auto min-h-[44px] rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1e40af] cursor-pointer"
          >
            Retry
          </button>
          <a
            href="/login"
            className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center rounded-lg border border-[#d1e0f5] bg-white px-4 py-2 text-sm font-medium text-[#142d57] hover:bg-[#f8fbff]"
          >
            Back to Sign In
          </a>
        </div>
      </div>
    </div>
  );
}

export function Protected({ children }: { children: ReactNode }) {
  const {
    session,
    profile,
    authLoading,
    accountLoading,
    workspacesLoaded,
    workspacesError,
    needsOnboarding,
    isFirmOnly,
    firmWorkspaces,
    refreshAccount,
  } = useApp();
  const router = useRouter();
  const pathname = usePathname();
  const isOnboardingExempt = ONBOARDING_EXEMPT_PREFIXES.some((prefix) =>
    pathname?.startsWith(prefix),
  );
  const isFirmInviteRoute = matchesPrefix(pathname, [INVITE_JOIN_PREFIX]);
  const isFirmRoute = matchesPrefix(pathname, ['/firm']);
  const isPersonalOnlyRoute = matchesPrefix(pathname, PERSONAL_ONLY_PREFIXES);
  const isFirmCapable = canAccessFirmNavigation({
    accountTrack: profile?.account_track,
    firmCount: firmWorkspaces.length,
    orgId: profile?.org_id,
  });
  const firmHomePath = firmWorkspaces.length > 0 ? '/firm/dashboard' : '/firm/onboarding';
  const accountReady = !authLoading && Boolean(session) && !accountLoading && workspacesLoaded && !workspacesError;
  const blockFirmUserOnPersonalRoute =
    accountReady && !needsOnboarding && isFirmOnly && isPersonalOnlyRoute;
  const blockPersonalUserOnFirmRoute =
    accountReady && !needsOnboarding && !isFirmCapable && isFirmRoute && !isFirmInviteRoute;

  useEffect(() => {
    if (!authLoading && !session) {
      router.replace('/login');
      return;
    }
    if (accountReady && needsOnboarding && !isOnboardingExempt) {
      router.replace('/welcome');
      return;
    }
    if (blockFirmUserOnPersonalRoute) {
      router.replace(firmHomePath);
      return;
    }
    if (blockPersonalUserOnFirmRoute) {
      router.replace('/dashboard');
    }
  }, [
    authLoading,
    session,
    accountReady,
    needsOnboarding,
    isOnboardingExempt,
    blockFirmUserOnPersonalRoute,
    blockPersonalUserOnFirmRoute,
    firmHomePath,
    router,
  ]);

  if (authLoading || !session) return <LoadingScreen />;
  if (workspacesError) {
    return <WorkspaceErrorScreen message={workspacesError} onRetry={() => void refreshAccount()} />;
  }
  if (accountLoading || !workspacesLoaded) return <LoadingScreen />;
  if (needsOnboarding && !isOnboardingExempt) return <LoadingScreen />;
  if (blockFirmUserOnPersonalRoute || blockPersonalUserOnFirmRoute) return <LoadingScreen />;
  return <>{children}</>;
}

export function PublicOnly({ children }: { children: ReactNode }) {
  const {
    session,
    authLoading,
    accountLoading,
    workspacesLoaded,
    workspacesError,
    needsOnboarding,
    isFirmOnly,
    activeWorkspace,
    firmWorkspaces,
    refreshAccount,
  } = useApp();
  const router = useRouter();
  const destination = resolvePostAuthDestination({
    authLoading,
    hasSession: Boolean(session),
    accountLoading,
    workspacesLoaded,
    workspacesError,
    needsOnboarding,
    isFirmOnly,
    activeWorkspaceType: activeWorkspace.type,
    firmCount: firmWorkspaces.length,
  });

  useEffect(() => {
    if (
      destination === '/welcome' ||
      destination === '/firm/dashboard' ||
      destination === '/firm/onboarding' ||
      destination === '/dashboard'
    ) {
      router.replace(destination);
    }
  }, [destination, router]);

  if (destination === 'error' && session) {
    return <WorkspaceErrorScreen message={workspacesError || 'Unable to load workspace.'} onRetry={() => void refreshAccount()} />;
  }
  if (authLoading || session) return <LoadingScreen />;
  return <>{children}</>;
}
