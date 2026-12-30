'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useApp } from '../context/AppContext';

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

export function Protected({ children }: { children: ReactNode }) {
  const {
    session,
    profile,
    authLoading,
    accountLoading,
    needsOnboarding,
    isFirmOnly,
    firmWorkspaces,
  } = useApp();
  const router = useRouter();
  const pathname = usePathname();
  const isOnboardingExempt = ONBOARDING_EXEMPT_PREFIXES.some((prefix) =>
    pathname?.startsWith(prefix),
  );
  const isFirmInviteRoute = matchesPrefix(pathname, [INVITE_JOIN_PREFIX]);
  const isFirmRoute = matchesPrefix(pathname, ['/firm']);
  const isPersonalOnlyRoute = matchesPrefix(pathname, PERSONAL_ONLY_PREFIXES);
  const isFirmCapable =
    profile?.account_track === 'firm' ||
    firmWorkspaces.length > 0 ||
    Boolean(profile?.org_id);
  const firmHomePath = firmWorkspaces.length > 0 ? '/firm/dashboard' : '/firm/onboarding';
  const blockFirmUserOnPersonalRoute =
    !authLoading && session && !accountLoading && !needsOnboarding && isFirmOnly && isPersonalOnlyRoute;
  const blockPersonalUserOnFirmRoute =
    !authLoading && session && !accountLoading && !needsOnboarding && !isFirmCapable && isFirmRoute && !isFirmInviteRoute;

  useEffect(() => {
    if (!authLoading && !session) {
      router.replace('/login');
      return;
    }
    if (!authLoading && session && !accountLoading && needsOnboarding && !isOnboardingExempt) {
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
    accountLoading,
    needsOnboarding,
    isOnboardingExempt,
    blockFirmUserOnPersonalRoute,
    blockPersonalUserOnFirmRoute,
    firmHomePath,
    router,
  ]);

  if (authLoading || !session) return <LoadingScreen />;
  if (!accountLoading && needsOnboarding && !isOnboardingExempt) return <LoadingScreen />;
  if (blockFirmUserOnPersonalRoute || blockPersonalUserOnFirmRoute) return <LoadingScreen />;
  return <>{children}</>;
}

export function PublicOnly({ children }: { children: ReactNode }) {
  const {
    session,
    authLoading,
    accountLoading,
    needsOnboarding,
    isFirmOnly,
    activeWorkspace,
    firmWorkspaces,
  } = useApp();
  const router = useRouter();

  useEffect(() => {
    if (!authLoading && session && !accountLoading) {
      if (needsOnboarding) {
        router.replace('/welcome');
      } else if (isFirmOnly || activeWorkspace.type === 'firm') {
        router.replace(firmWorkspaces.length > 0 ? '/firm/dashboard' : '/firm/onboarding');
      } else {
        router.replace('/generate');
      }
    }
  }, [
    authLoading,
    session,
    accountLoading,
    needsOnboarding,
    isFirmOnly,
    activeWorkspace.type,
    firmWorkspaces.length,
    router,
  ]);

  if (authLoading || session) return <LoadingScreen />;
  return <>{children}</>;
}
