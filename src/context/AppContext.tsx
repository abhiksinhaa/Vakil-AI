'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { supabase } from '../lib/supabase';
import type { User as SupabaseUser } from '@supabase/supabase-js';
import {
  ensureUserRecordsWithToken,
  isProActive,
  updateProfile,
} from '../lib/userAccount';
import type {
  ActiveWorkspace,
  FirmWorkspaceMembership,
  Profile,
  Session,
  Subscription,
} from '../lib/types';

const FONT_SIZE_KEY = 'draftee-font-size';
const BACKGROUND_REFRESH_MIN_GAP_MS = 60_000;
const BACKGROUND_REFRESH_INTERVAL_MS = 5 * 60_000;
const WORKSPACES_TIMEOUT_MS = 15_000;

interface RefreshOptions {
  silent?: boolean;
  force?: boolean;
}

interface AppContextValue {
  session: Session | null;
  user: SupabaseUser | null;
  authLoading: boolean;
  fontSize: 'small' | 'medium' | 'large';
  setFontSizeMode: (size: 'small' | 'medium' | 'large') => Promise<void>;
  profile: Profile | null;
  subscription: Subscription | null;
  isPro: boolean;
  accountLoading: boolean;
  workspacesLoaded: boolean;
  workspacesError: string | null;
  needsOnboarding: boolean;
  isFirmOnly: boolean;
  hasPersonalSubscription: boolean;
  firmWorkspaces: FirmWorkspaceMembership[];
  activeWorkspace: ActiveWorkspace;
  activeFirm: FirmWorkspaceMembership | null;
  hasFirmPermission: (permission: string) => boolean;
  switchWorkspace: (orgId: string | null) => Promise<void>;
  refreshAccount: (options?: RefreshOptions) => Promise<void>;
  setProfile: Dispatch<SetStateAction<Profile | null>>;
  setSubscription: Dispatch<SetStateAction<Subscription | null>>;
}

const AppContext = createContext<AppContextValue | null>(null);

/** Build the session shape the UI components expect from the Supabase user. */
function toSession(user: SupabaseUser | null): Session | null {
  if (!user) return null;
  return {
    user: {
      id: user.id,
      email: user.email,
      user_metadata: { full_name: user.user_metadata?.full_name ?? null },
    },
  };
}

function hasPendingAuthCallbackInUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const search = window.location.search || '';
  const hash = window.location.hash || '';
  return (
    search.includes('code=') ||
    hash.includes('access_token=') ||
    hash.includes('refresh_token=')
  );
}

async function fetchWorkspacesWithTimeout(token: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), WORKSPACES_TIMEOUT_MS);
  try {
    const wsRes = await fetch('/api/workspaces', {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
      signal: controller.signal,
    });
    const wsData = await wsRes.json().catch(() => null);
    return { wsRes, wsData };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('Workspace loading timed out. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SupabaseUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [fontSize, setFontSize] = useState<'small' | 'medium' | 'large'>('medium');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [accountLoading, setAccountLoading] = useState(false);
  const [loadedUserId, setLoadedUserId] = useState<string | null>(null);
  const [workspacesError, setWorkspacesError] = useState<string | null>(null);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [isFirmOnly, setIsFirmOnly] = useState(false);
  const [hasPersonalSubscription, setHasPersonalSubscription] = useState(false);
  const [firmWorkspaces, setFirmWorkspaces] = useState<FirmWorkspaceMembership[]>([]);
  const [activeWorkspace, setActiveWorkspace] = useState<ActiveWorkspace>({
    type: 'personal',
    orgId: null,
  });

  const userId = user?.id;
  const activeUserIdRef = useRef<string | undefined>(userId);
  activeUserIdRef.current = userId;
  const loadedUserIdRef = useRef<string | null>(null);
  loadedUserIdRef.current = loadedUserId;
  const lastLoadedAtRef = useRef<number>(0);
  const inFlightRef = useRef<{ userId: string; promise: Promise<void> } | null>(null);
  const fontSizeRef = useRef(fontSize);
  fontSizeRef.current = fontSize;
  const session = useMemo(() => toSession(user), [user]);

  const applyFontSize = useCallback((size: 'small' | 'medium' | 'large') => {
    setFontSize(size);
    if (typeof window !== 'undefined') {
      localStorage.setItem(FONT_SIZE_KEY, size);
      document.documentElement.style.fontSize =
        size === 'small' ? '14px' : size === 'large' ? '18px' : '16px';
    }
  }, []);

  // Restore the saved font size on mount (client only).
  useEffect(() => {
    const storedFontSize = typeof window !== 'undefined' ? localStorage.getItem(FONT_SIZE_KEY) : null;
    if (storedFontSize === 'small' || storedFontSize === 'medium' || storedFontSize === 'large') {
      applyFontSize(storedFontSize);
    } else {
      applyFontSize('medium');
    }
  }, [applyFontSize]);

  useEffect(() => {
    let active = true;
    let callbackWaitTimer: number | null = null;

    const commitUser = (nextUser: SupabaseUser | null) => {
      if (!active) return;
      setUser((prev) => {
        if (!prev && !nextUser) return prev;
        if (
          prev &&
          nextUser &&
          prev.id === nextUser.id &&
          prev.email === nextUser.email &&
          prev.user_metadata?.full_name === nextUser.user_metadata?.full_name
        ) {
          return prev;
        }
        return nextUser;
      });
    };

    const loadSession = async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) console.error('Supabase auth session load failed', error);
        const foundUser = data?.session?.user ?? null;
        if (foundUser) {
          commitUser(foundUser);
          if (active) setAuthLoading(false);
          return;
        }
        // If returning from Google OAuth or email confirmation, wait briefly for PKCE/hash exchange
        // before deciding there is no session and redirecting to /login.
        if (hasPendingAuthCallbackInUrl()) {
          callbackWaitTimer = window.setTimeout(() => {
            if (active) setAuthLoading(false);
          }, 4000);
          return;
        }
        commitUser(null);
        if (active) setAuthLoading(false);
      } catch (err) {
        console.error('Supabase auth session load error', err);
        if (active) setAuthLoading(false);
      }
    };

    void loadSession();

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (callbackWaitTimer) {
        window.clearTimeout(callbackWaitTimer);
        callbackWaitTimer = null;
      }
      commitUser(nextSession?.user ?? null);
      if (active) setAuthLoading(false);
    });

    return () => {
      active = false;
      if (callbackWaitTimer) window.clearTimeout(callbackWaitTimer);
      listener.subscription.unsubscribe();
    };
  }, []);

  const refreshAccount = useCallback(async (options?: RefreshOptions) => {
    if (!userId) {
      inFlightRef.current = null;
      lastLoadedAtRef.current = 0;
      setProfile(null);
      setSubscription(null);
      setFirmWorkspaces([]);
      setLoadedUserId(null);
      setWorkspacesError(null);
      setNeedsOnboarding(false);
      setIsFirmOnly(false);
      setHasPersonalSubscription(false);
      setActiveWorkspace({ type: 'personal', orgId: null });
      setAccountLoading(false);
      return;
    }

    const silent = Boolean(options?.silent);
    const force = Boolean(options?.force);
    const alreadyLoadedForUser = loadedUserIdRef.current === userId;

    // Deduplicate concurrent calls for the same user.
    if (inFlightRef.current?.userId === userId) {
      return inFlightRef.current.promise;
    }

    // Throttle silent background refreshes so focus/tab switches do not hammer APIs.
    if (
      silent &&
      !force &&
      alreadyLoadedForUser &&
      Date.now() - lastLoadedAtRef.current < BACKGROUND_REFRESH_MIN_GAP_MS
    ) {
      return;
    }

    // Only show loading state when the user has not loaded yet or on an explicit non-silent refresh.
    if (!silent || !alreadyLoadedForUser) {
      setAccountLoading(true);
    }
    if (!silent) {
      setWorkspacesError(null);
    }

    const run = (async () => {
      const requestUserId = userId;
      try {
        const sessionRes = await supabase.auth.getSession();
        const token = sessionRes.data.session?.access_token;
        if (!token) {
          if (activeUserIdRef.current === requestUserId && !silent) {
            setWorkspacesError('Your session has expired. Please sign in again.');
          }
          return;
        }

        // First load initializes profile/subscription before querying /api/workspaces (so brand-new
        // users have their row created once). Subsequent refreshes run both calls in parallel.
        let ensured: { profile: Profile; subscription: Subscription };
        let wsResult: { wsRes: Response; wsData: any };

        if (alreadyLoadedForUser) {
          [ensured, wsResult] = await Promise.all([
            ensureUserRecordsWithToken(token),
            fetchWorkspacesWithTimeout(token),
          ]);
        } else {
          ensured = await ensureUserRecordsWithToken(token);
          wsResult = await fetchWorkspacesWithTimeout(token);
        }

        // Discard stale responses if the user signed out or switched accounts mid-flight.
        if (activeUserIdRef.current !== requestUserId) return;

        const { wsRes, wsData } = wsResult;
        if (!wsRes.ok || !wsData || typeof wsData !== 'object') {
          const message =
            wsData && typeof wsData === 'object' && 'error' in wsData && typeof wsData.error === 'string'
              ? wsData.error
              : 'Unable to load your workspace status. Please try again.';
          if (!silent || !alreadyLoadedForUser) {
            setWorkspacesError(message);
          }
          return;
        }

        setProfile(ensured.profile ?? null);
        setSubscription(ensured.subscription ?? null);
        if (ensured.profile?.font_size && ensured.profile.font_size !== fontSizeRef.current) {
          applyFontSize(ensured.profile.font_size);
        }

        setWorkspacesError(null);
        setNeedsOnboarding(Boolean(wsData.needsOnboarding));
        setIsFirmOnly(Boolean(wsData.isFirmOnly));
        setHasPersonalSubscription(Boolean(wsData.hasPersonalSubscription));
        setFirmWorkspaces(Array.isArray(wsData.firms) ? wsData.firms : []);
        if (wsData.activeWorkspace?.type === 'firm' && wsData.activeWorkspace?.orgId) {
          setActiveWorkspace({ type: 'firm', orgId: wsData.activeWorkspace.orgId });
        } else {
          setActiveWorkspace({ type: 'personal', orgId: null });
        }
        setLoadedUserId(requestUserId);
        lastLoadedAtRef.current = Date.now();
      } catch (err) {
        if (activeUserIdRef.current !== requestUserId) return;
        console.error('Account load error:', err);
        if (!silent || !alreadyLoadedForUser) {
          setWorkspacesError(
            err instanceof Error && err.message
              ? err.message
              : 'Unable to load your workspace status. Please try again.',
          );
        }
      } finally {
        if (inFlightRef.current?.userId === requestUserId) {
          inFlightRef.current = null;
        }
        if (activeUserIdRef.current === requestUserId) {
          setAccountLoading(false);
        }
      }
    })();

    inFlightRef.current = { userId, promise: run };
    return run;
  }, [userId, applyFontSize]);

  useEffect(() => {
    if (!authLoading) refreshAccount();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, authLoading]);

  useEffect(() => {
    if (!userId) return;

    const refreshOnReturn = () => {
      if (document.visibilityState === 'visible') {
        void refreshAccount({ silent: true });
      }
    };
    const interval = window.setInterval(refreshOnReturn, BACKGROUND_REFRESH_INTERVAL_MS);
    window.addEventListener('focus', refreshOnReturn);
    document.addEventListener('visibilitychange', refreshOnReturn);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshOnReturn);
      document.removeEventListener('visibilitychange', refreshOnReturn);
    };
  }, [userId, refreshAccount]);

  const setFontSizeMode = useCallback(async (size: 'small' | 'medium' | 'large') => {
    applyFontSize(size);
    if (user) {
      try {
        await updateProfile({ font_size: size });
        setProfile((prev) => (prev ? { ...prev, font_size: size } : prev));
      } catch (err) {
        console.error('Font size save error:', err);
      }
    }
  }, [applyFontSize, user]);

  const switchWorkspace = useCallback(async (orgId: string | null) => {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error('Authentication required.');

    const res = await fetch('/api/workspaces', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ orgId }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload?.error || 'Unable to switch workspace.');
    }

    if (orgId) {
      setActiveWorkspace({ type: 'firm', orgId });
    } else {
      setActiveWorkspace({ type: 'personal', orgId: null });
    }
    await refreshAccount({ silent: true, force: true });
  }, [refreshAccount]);

  const activeFirm = useMemo(() => {
    if (activeWorkspace.type !== 'firm') return null;
    return firmWorkspaces.find((f) => f.orgId === activeWorkspace.orgId) ?? null;
  }, [activeWorkspace, firmWorkspaces]);

  const hasFirmPermission = useCallback(
    (permission: string) => Boolean(activeFirm?.permissions?.includes(permission)),
    [activeFirm],
  );

  const workspacesLoaded = Boolean(userId && loadedUserId === userId);
  const effectiveAccountLoading =
    (accountLoading && !workspacesLoaded) || Boolean(userId && !workspacesLoaded && !workspacesError);

  const value = useMemo<AppContextValue>(
    () => ({
      session,
      user,
      authLoading,
      fontSize,
      setFontSizeMode,
      profile,
      subscription,
      isPro: isProActive(subscription, profile),
      accountLoading: effectiveAccountLoading,
      workspacesLoaded,
      workspacesError,
      needsOnboarding,
      isFirmOnly,
      hasPersonalSubscription,
      firmWorkspaces,
      activeWorkspace,
      activeFirm,
      hasFirmPermission,
      switchWorkspace,
      refreshAccount,
      setProfile,
      setSubscription,
    }),
    [
      session,
      user,
      authLoading,
      fontSize,
      setFontSizeMode,
      profile,
      subscription,
      effectiveAccountLoading,
      workspacesLoaded,
      workspacesError,
      needsOnboarding,
      isFirmOnly,
      hasPersonalSubscription,
      firmWorkspaces,
      activeWorkspace,
      activeFirm,
      hasFirmPermission,
      switchWorkspace,
      refreshAccount,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used within AppProvider');
  }
  return ctx;
}
