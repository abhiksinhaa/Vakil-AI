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
  ensureUserRecords,
  fetchProfile,
  fetchSubscription,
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
  refreshAccount: () => Promise<void>;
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
    const loadSession = async () => {
      const { data, error } = await supabase.auth.getSession();
      if (error) console.error('Supabase auth session load failed', error);
      setUser(data?.session?.user ?? null);
      setAuthLoading(false);
    };

    loadSession();

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      setAuthLoading(false);
    });

    return () => {
      listener.subscription.unsubscribe();
    };
  }, []);

  const refreshAccount = useCallback(async () => {
    if (!userId) {
      setProfile(null);
      setSubscription(null);
      setFirmWorkspaces([]);
      setLoadedUserId(null);
      setWorkspacesError(null);
      setNeedsOnboarding(false);
      setIsFirmOnly(false);
      setHasPersonalSubscription(false);
      setActiveWorkspace({ type: 'personal', orgId: null });
      return;
    }
    setAccountLoading(true);
    setWorkspacesError(null);
    try {
      await ensureUserRecords();
      const [p, s, sessionRes] = await Promise.all([
        fetchProfile(),
        fetchSubscription(),
        supabase.auth.getSession(),
      ]);
      setProfile(p);
      setSubscription(s);
      if (p?.font_size && p.font_size !== fontSizeRef.current) {
        applyFontSize(p.font_size);
      }

      const token = sessionRes.data.session?.access_token;
      if (!token) {
        setWorkspacesError('Your session has expired. Please sign in again.');
        return;
      }

      const wsRes = await fetch('/api/workspaces', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const wsData = await wsRes.json().catch(() => null);
      if (!wsRes.ok || !wsData || typeof wsData !== 'object') {
        const message =
          wsData && typeof wsData === 'object' && 'error' in wsData && typeof wsData.error === 'string'
            ? wsData.error
            : 'Unable to load your workspace status. Please try again.';
        setWorkspacesError(message);
        return;
      }

      setNeedsOnboarding(Boolean(wsData.needsOnboarding));
      setIsFirmOnly(Boolean(wsData.isFirmOnly));
      setHasPersonalSubscription(Boolean(wsData.hasPersonalSubscription));
      setFirmWorkspaces(Array.isArray(wsData.firms) ? wsData.firms : []);
      if (wsData.activeWorkspace?.type === 'firm' && wsData.activeWorkspace?.orgId) {
        setActiveWorkspace({ type: 'firm', orgId: wsData.activeWorkspace.orgId });
      } else {
        setActiveWorkspace({ type: 'personal', orgId: null });
      }
      setLoadedUserId(userId);
    } catch (err) {
      console.error('Account load error:', err);
      setWorkspacesError(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to load your workspace status. Please try again.',
      );
    } finally {
      setAccountLoading(false);
    }
  }, [userId, applyFontSize]);

  useEffect(() => {
    if (!authLoading) refreshAccount();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, authLoading]);

  useEffect(() => {
    if (!userId) return;

    const refreshOnReturn = () => {
      if (document.visibilityState === 'visible') {
        refreshAccount().catch((err) => console.error('Account refresh failed:', err));
      }
    };
    const interval = window.setInterval(refreshOnReturn, 30000);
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
    await refreshAccount();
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
    accountLoading || Boolean(userId && !workspacesLoaded && !workspacesError);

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
