'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, Check, LogOut, User } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';
import { resolvePostAuthDestination } from '../../lib/onboardingRouting';

type TrackChoice = 'lawyer' | 'advocate' | 'firm';
type PersonalRole = 'lawyer' | 'advocate';

const PERSONAL_FEATURES = [
  'AI Legal Drafting across 13 legal matters & 194 document types',
  '11 Indian languages with native script output',
  'Personal Matters, Tasks, Hearings & Draft History',
  'Clean PDF, Word (.docx), WhatsApp & Email exports',
  '7-day free trial — Basic (₹199/mo) & Pro (₹399/mo) plans',
];

const FIRM_FEATURES = [
  'Shared firm workspace for teams, chambers & legal practices',
  'Client & Matter management with ethical walls & access scopes',
  'Granular RBAC roles, team invitations & audit logs',
  'Draft review, versioning, partner approvals & firm templates',
  '₹1,999/mo · 5 active members · 500 pooled drafts/mo',
];

export default function AccountSelectionPage() {
  const router = useRouter();
  const {
    session,
    authLoading,
    accountLoading,
    workspacesLoaded,
    workspacesError,
    needsOnboarding,
    isFirmOnly,
    firmWorkspaces,
    activeWorkspace,
    refreshAccount,
  } = useApp();
  const [personalRole, setPersonalRole] = useState<PersonalRole>('lawyer');
  const [submitting, setSubmitting] = useState<TrackChoice | null>(null);
  const [error, setError] = useState<string | null>(null);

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
      destination === '/firm/dashboard' ||
      destination === '/firm/onboarding' ||
      destination === '/dashboard'
    ) {
      router.replace(destination);
    }
  }, [destination, router]);

  const handleSelect = async (accountTrack: TrackChoice) => {
    setError(null);
    setSubmitting(accountTrack);
    try {
      const { data, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr) throw sessionErr;
      const token = data.session?.access_token;
      if (!token) {
        router.replace('/login');
        return;
      }

      const res = await fetch('/api/onboarding/account-type', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ accountTrack }),
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || 'Could not save your account selection.');
      }

      await refreshAccount();
      router.replace(
        payload?.nextPath || (accountTrack === 'firm' ? '/firm/onboarding' : '/dashboard'),
      );
    } catch (err: any) {
      setError(err?.message || 'Unable to continue. Please try again.');
      setSubmitting(null);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    router.replace('/login');
  };

  if (destination === 'loading') {
    return (
      <div className="firm-modern-ui min-h-screen bg-[#f8fbff] flex items-center justify-center px-4 text-[#142d57]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-[#1d4ed8]/25 border-t-[#1d4ed8] rounded-full animate-spin" />
          <p className="text-sm text-[#526b91]">Loading your Draftee account…</p>
        </div>
      </div>
    );
  }

  if (destination === 'error') {
    return (
      <div className="firm-modern-ui min-h-screen bg-[#f8fbff] flex items-center justify-center px-4 text-[#142d57]">
        <div className="max-w-md w-full rounded-xl border border-red-200 bg-red-50 p-6 text-center space-y-4">
          <h1 className="text-lg font-semibold text-red-800">Unable to load your workspace</h1>
          <p className="text-sm text-red-700">{workspacesError}</p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => void refreshAccount()}
              className="keep-action-box w-full sm:w-auto min-h-[44px] rounded-lg bg-[#1d4ed8] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af] cursor-pointer"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="w-full sm:w-auto min-h-[44px] rounded-lg border border-[#d1e0f5] bg-white px-5 py-2.5 text-sm font-medium text-[#142d57] hover:bg-[#f1f5f9] cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (destination !== '/welcome') {
    return (
      <div className="firm-modern-ui min-h-screen bg-[#f8fbff] flex items-center justify-center px-4 text-[#142d57]">
        <p className="text-sm text-[#526b91]">Redirecting to your workspace…</p>
      </div>
    );
  }

  const personalBusy = submitting === 'lawyer' || submitting === 'advocate';
  const firmBusy = submitting === 'firm';

  return (
    <div className="firm-modern-ui min-h-screen bg-[#f8fbff] text-[#142d57] px-4 py-10 sm:py-16">
      <div className="max-w-4xl mx-auto">
        <div className="text-center mb-8 sm:mb-10">
          <div className="inline-flex items-center gap-2 mb-4">
            <img
              src="/logo.png"
              alt="Draftee"
              className="h-9 w-auto object-contain"
            />
            <span className="font-semibold text-xl tracking-tight text-[#142d57]">
              Draftee<span className="text-[#c9a84c]">.in</span>
            </span>
          </div>
          <h1 className="font-display text-2xl sm:text-4xl font-bold text-[#0f2347]">
            Choose your Draftee workspace
          </h1>
          <p className="mt-2 text-sm sm:text-base text-[#526b91] max-w-xl mx-auto">
            Select how you practice so we set up the right workspace from day one.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="max-w-2xl mx-auto mb-6 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          {/* Option 1: Individual / Lawyer */}
          <div className="keep-box flex flex-col justify-between rounded-2xl border border-[#d1e0f5] bg-white p-6 sm:p-7">
            <div>
              <div className="flex items-center justify-between gap-2 mb-4">
                <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#eff6ff] text-[#1d4ed8]">
                  <User className="w-5 h-5" />
                </div>
                <span className="text-xs font-semibold text-[#142d57] bg-[#f1f5f9] border border-[#d1e0f5] px-2.5 py-1 rounded-full">
                  Personal Edition
                </span>
              </div>

              <h2 className="text-xl font-bold text-[#0f2347] mb-1.5">
                Individual / Lawyer
              </h2>
              <p className="text-sm text-[#526b91] leading-relaxed mb-4">
                For solo lawyers and independent advocates drafting legal documents and managing personal matters.
              </p>

              <div className="mb-5">
                <span className="block text-xs font-medium text-[#526b91] mb-1.5">
                  Role label
                </span>
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Individual role">
                  {(['lawyer', 'advocate'] as const).map((role) => (
                    <button
                      key={role}
                      type="button"
                      role="radio"
                      aria-checked={personalRole === role}
                      onClick={() => setPersonalRole(role)}
                      className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-sm font-medium capitalize transition-colors cursor-pointer ${
                        personalRole === role
                          ? 'border-[#1d4ed8] bg-[#eff6ff] text-[#1d4ed8]'
                          : 'border-[#d1e0f5] bg-white text-[#526b91] hover:border-[#1d4ed8]/60'
                      }`}
                    >
                      {role}
                    </button>
                  ))}
                </div>
              </div>

              <ul className="space-y-2.5 mb-6">
                {PERSONAL_FEATURES.map((feat) => (
                  <li key={feat} className="flex items-start gap-2.5 text-sm text-[#142d57]">
                    <Check className="w-4 h-4 text-[#1d4ed8] shrink-0 mt-0.5" />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            </div>

            <button
              type="button"
              disabled={submitting !== null}
              onClick={() => void handleSelect(personalRole)}
              className="keep-action-box w-full min-h-[48px] rounded-lg border border-[#1d4ed8] bg-white px-4 py-3 text-sm font-semibold text-[#1d4ed8] hover:bg-[#eff6ff] transition-colors cursor-pointer disabled:opacity-60"
            >
              {personalBusy
                ? 'Setting up Personal workspace…'
                : `Continue as ${personalRole === 'advocate' ? 'Advocate' : 'Individual / Lawyer'}`}
            </button>
          </div>

          {/* Option 2: Law Firm / Chamber */}
          <div className="keep-box flex flex-col justify-between rounded-2xl border-2 border-[#1d4ed8] bg-white p-6 sm:p-7">
            <div>
              <div className="flex items-center justify-between gap-2 mb-4">
                <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#1d4ed8] text-white">
                  <Building2 className="w-5 h-5" />
                </div>
                <span className="text-xs font-semibold text-[#1d4ed8] bg-[#eff6ff] border border-[#bfdbfe] px-2.5 py-1 rounded-full">
                  Firm Edition
                </span>
              </div>

              <h2 className="text-xl font-bold text-[#0f2347] mb-1.5">
                Law Firm / Chamber
              </h2>
              <p className="text-sm text-[#526b91] leading-relaxed mb-5">
                For law firms, chambers, and legal teams managing clients, matters, hearings, approvals, billing, and shared AI drafting.
              </p>

              <ul className="space-y-2.5 mb-6">
                {FIRM_FEATURES.map((feat) => (
                  <li key={feat} className="flex items-start gap-2.5 text-sm text-[#142d57]">
                    <Check className="w-4 h-4 text-[#1d4ed8] shrink-0 mt-0.5" />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            </div>

            <button
              type="button"
              disabled={submitting !== null}
              onClick={() => void handleSelect('firm')}
              className="keep-action-box w-full min-h-[48px] rounded-lg bg-[#1d4ed8] px-4 py-3 text-sm font-semibold text-white hover:bg-[#1e40af] transition-colors cursor-pointer disabled:opacity-60"
            >
              {firmBusy ? 'Opening Firm Setup…' : 'Continue as Law Firm'}
            </button>
          </div>
        </div>

        <div className="mt-8 text-center">
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="inline-flex items-center gap-1.5 text-xs text-[#526b91] hover:text-[#142d57] cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Signed in as {session?.user?.email || 'your account'} · Sign out</span>
          </button>
        </div>
      </div>
    </div>
  );
}
