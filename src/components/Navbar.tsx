'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { supabase } from '../lib/supabase';
import { useApp } from '../context/AppContext';
import { isFirmReferralRestricted } from '../lib/referralEligibility';
import NotificationBell from './NotificationBell';
import FirmInvitePrompt from './FirmInvitePrompt';
import WorkspaceSelector from './WorkspaceSelector';

function getUserInitials(session, profile) {
  const name =
    profile?.advocate_name?.trim() ||
    profile?.full_name?.trim() ||
    session?.user?.user_metadata?.full_name?.trim() ||
    session?.user?.email?.split('@')[0] ||
    'A';
  const parts = name.replace(/\./g, ' ').split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

function NavDropdown({ open, onClose, align = 'right', children }) {
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        const toggleBtn = ref.current.previousElementSibling;
        if (toggleBtn && toggleBtn.contains(e.target as Node)) {
          return; // Ignore click on the toggle button itself
        }
        onClose();
      }
    };
    const handleEscape = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open, onClose]);

  return (
    <div
      ref={ref}
      className={`absolute top-full mt-2 min-w-[200px] py-1.5 rounded-md border border-border bg-white z-[60] transition-all duration-200 ${
        align === 'right' ? 'right-0' : 'left-0'
      } ${open ? 'opacity-100 translate-y-0 pointer-events-auto' : 'opacity-0 -translate-y-2 pointer-events-none'}`}
      role="menu"
      aria-hidden={!open}
    >
      {children}
    </div>
  );
}


const firmOwnerCheckCache = new Map<string, boolean>();

export default function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { isPro, session, profile, isFirmOnly, firmWorkspaces, activeWorkspace, workspacesLoaded } = useApp();
  const [profileOpen, setProfileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [isFirmOwner, setIsFirmOwner] = useState(false);
  const isFirmExperience = isFirmOnly || activeWorkspace.type === 'firm';
  const canSeeFirmOnboarding =
    profile?.account_track === 'firm' ||
    firmWorkspaces.length > 0 ||
    Boolean(profile?.org_id);

  const initials = getUserInitials(session, profile);

  useEffect(() => {
    let cancelled = false;
    const uid = session?.user?.id;
    const orgId = profile?.org_id;
    if (!uid || !orgId) {
      setIsFirmOwner(false);
      return;
    }

    // Reuse already-loaded workspace membership data when available to avoid redundant requests.
    if (workspacesLoaded) {
      const ownsFirm = firmWorkspaces.some((w) => w.orgId === orgId && w.isOwner);
      setIsFirmOwner(ownsFirm);
      return;
    }

    const cacheKey = `${uid}:${orgId}`;
    if (firmOwnerCheckCache.has(cacheKey)) {
      setIsFirmOwner(firmOwnerCheckCache.get(cacheKey) === true);
      return;
    }

    const checkFirmOwner = async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        const token = data.session?.access_token;
        if (!token) return;

        const response = await fetch('/api/firm/admin?access=1', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        if (response.status === 403) {
          firmOwnerCheckCache.set(cacheKey, false);
          return;
        }
        if (!response.ok) throw new Error('Unable to verify Firm dashboard access.');
        const result = await response.json();
        const owner = result.isOwner === true;
        firmOwnerCheckCache.set(cacheKey, owner);
        if (!cancelled) setIsFirmOwner(owner);
      } catch (error) {
        console.error('Firm owner navigation check failed', error);
      }
    };

    void checkFirmOwner();
    return () => {
      cancelled = true;
    };
  }, [session?.user?.id, profile?.org_id, workspacesLoaded, firmWorkspaces]);

  const closeAll = () => {
    setProfileOpen(false);
    setMenuOpen(false);
  };

  const openProfile = () => {
    setMenuOpen(false);
    setProfileOpen((o) => !o);
  };

  const openMenu = () => {
    setProfileOpen(false);
    setMenuOpen((o) => !o);
  };

  const handleLogout = async () => {
    closeAll();
    firmOwnerCheckCache.clear();
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('draftee_profile_complete');
      window.localStorage.removeItem('draftee_user_id');
    }
    await supabase.auth.signOut();
    router.replace('/');
  };

  useEffect(() => {
    closeAll();
  }, [pathname]);

  return (
    <>
    <nav className="border-b border-border bg-white sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
        {/* Left: Hamburger → Logo */}
        <div className="flex items-center gap-3">
          {/* Hamburger Menu Toggle */}
          <button
            type="button"
            onClick={openMenu}
            className="p-1.5 text-cream/80 hover:text-gold transition-colors"
            aria-label="Main menu"
            aria-expanded={menuOpen}
            aria-haspopup="menu"
          >
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>

          <Link href={isFirmExperience ? '/firm/dashboard' : '/dashboard'} className="flex items-center gap-2 shrink-0">
            <img src="/logo.png" alt="Draftee" style={{ height: '28px', width: 'auto', objectFit: 'contain' }} />
            <span className="text-cream font-medium text-lg tracking-wide">draftee.in</span>
          </Link>

          {/* Hamburger Drawer */}
          {menuOpen && (
            <div
              style={{
                position: 'fixed',
                top: 0,
                left: 0,
                width: '280px',
                height: '100vh',
                background: '#ffffff',
                borderRight: '1px solid #d1e0f5',
                padding: '24px 20px',
                zIndex: 99999,
                display: 'flex',
                flexDirection: 'column',
                gap: '4px',
                overflowY: 'auto',
                pointerEvents: 'all',
              }}
            >
              {/* Close button */}
              <button
                onClick={() => setMenuOpen(false)}
                style={{
                  alignSelf: 'flex-start',
                  background: 'none',
                  border: 'none',
                  color: '#142d57',
                  fontSize: '1.4rem',
                  cursor: 'pointer',
                  marginBottom: '20px',
                  padding: '4px 0',
                }}
              >
                ✕
              </button>

              {/* Nav links — use plain <a> tags, NOT Link component */}
              {[
                { href: '/generate', label: 'Create New Draft', personalOnly: true, icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /> },
                { href: '/history',  label: 'Draft History', personalOnly: true, icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /> },
                { href: '/firm/dashboard', label: 'Firm Dashboard', firmOnly: true, icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 3h18v18H3zM9 3v18M9 9h12M9 15h12" /> },
                { href: '/firm/pricing', label: 'Firm Plan & Billing', firmOnly: true, icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /> },
                { href: '/profile',  label: 'My Profile', icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /> },
                { href: '/firm/admin', label: 'Admin Dashboard', firmOwnerOnly: true, icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 3h18v18H3zM9 3v18M9 9h12M9 15h12" /> },
                { href: '/help',     label: 'Help Center', icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /> },
                { href: '/refer',    label: 'Refer & Earn', icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /> },
                { href: '/pricing',  label: 'Unlock Premium', icon: <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" /> },
              ].filter(({ href, firmOwnerOnly, firmOnly, personalOnly }) => (
                (!firmOwnerOnly || isFirmOwner) &&
                (!firmOnly || isFirmExperience) &&
                (!personalOnly || !isFirmExperience) &&
                (href !== '/pricing' || !isFirmExperience) &&
                (href !== '/refer' ||
                  (!isFirmExperience && Boolean(profile && !isFirmReferralRestricted(profile, session?.user?.id))))
              )).map(({ href, label, icon }) => (
                <a
                  key={href}
                  href={href}
                  onClick={() => setMenuOpen(false)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    padding: '14px 16px',
                    color: '#142d57',
                    textDecoration: 'none',
                    borderRadius: '6px',
                    fontSize: '0.95rem',
                    cursor: 'pointer',
                  }}
                  className="hover:text-gold transition-colors"
                >
                  <svg className="w-5 h-5 text-gold" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    {icon}
                  </svg>
                  {label}
                </a>
              ))}
            </div>
          )}
        </div>

        {/* Right: Workspace → Notifications → Profile */}
        <div className="flex items-center gap-2 sm:gap-4">
          {session && <WorkspaceSelector />}
          {/* Search Icon Placeholder */}
          <button
            type="button"
            className="p-1.5 text-cream/70 hover:text-gold transition-colors shrink-0"
            aria-label="Search"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </button>

          {session && <NotificationBell />}

          {/* Profile avatar dropdown */}
          <div className="relative shrink-0 ml-1">
            <button
              type="button"
              onClick={openProfile}
              className={`w-9 h-9 rounded-full border border-border bg-white text-cream flex items-center justify-center font-medium text-sm transition-colors hover:text-gold ${
                profileOpen ? 'text-gold' : ''
              }`}
              aria-label="Profile menu"
              aria-expanded={profileOpen}
              aria-haspopup="menu"
            >
              {initials}
            </button>

            <NavDropdown open={profileOpen} onClose={() => setProfileOpen(false)}>
              {session ? (
                <>
                  <Link href="/profile" onClick={closeAll} className="block w-full text-left px-4 py-2.5 text-sm transition-colors text-cream/80 hover:text-gold">
                    My Profile
                  </Link>
                  <Link href="/settings" onClick={closeAll} className="block w-full text-left px-4 py-2.5 text-sm transition-colors text-cream/80 hover:text-gold">
                    Settings
                  </Link>
                  {canSeeFirmOnboarding && (
                    <Link href="/firm/onboarding" onClick={closeAll} className="block w-full text-left px-4 py-2.5 text-sm transition-colors text-cream/80 hover:text-gold">
                      Create or Join Firm
                    </Link>
                  )}
                  <div className="h-px bg-border my-1" />
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="block w-full text-left px-4 py-2.5 text-sm transition-colors text-red-400 hover:bg-red-400/10"
                  >
                    Sign Out
                  </button>
                </>
              ) : (
                <>
                  <Link href="/login" onClick={closeAll}                   className="block w-full text-left px-4 py-2.5 text-sm transition-colors text-cream/80 hover:text-gold">
                    Sign In
                  </Link>
                </>
              )}
            </NavDropdown>
          </div>
        </div>
      </div>
    </nav>
    {session && <FirmInvitePrompt />}
    </>
  );
}
