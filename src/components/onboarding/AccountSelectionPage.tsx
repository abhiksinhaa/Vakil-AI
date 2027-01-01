'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Briefcase, Building2, Check, Scale } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';
import { resolvePostAuthDestination } from '../../lib/onboardingRouting';

type TrackChoice = 'lawyer' | 'advocate' | 'firm';

const TRACK_OPTIONS: Array<{
  id: TrackChoice;
  title: string;
  description: string;
  features: string[];
  buttonLabel: string;
  icon: typeof Scale;
}> = [
  {
    id: 'lawyer',
    title: 'Lawyer',
    description:
      'For individual legal professionals who want to create legal documents faster using AI.',
    features: [
      'AI Legal Drafting.',
      'Personal Draft Library.',
      'Legal Document Generation.',
      'Existing Draftee Tools.',
      'Individual Subscription Plans.',
    ],
    buttonLabel: 'Continue as Lawyer',
    icon: Scale,
  },
  {
    id: 'advocate',
    title: 'Advocate',
    description:
      'For independent advocates who want a faster and smarter legal drafting experience.',
    features: [
      'AI Legal Drafting.',
      'Legal Document Generation.',
      'Personal Draft Library.',
      'Existing Draftee Tools.',
      'Individual Subscription Plans.',
    ],
    buttonLabel: 'Continue as Advocate',
    icon: Briefcase,
  },
  {
    id: 'firm',
    title: 'Law Firm / Chamber',
    description:
      'For law firms, chambers, and legal teams that want to manage clients, matters, documents, employees, and AI-powered legal drafting in one workspace.',
    features: [
      'Complete Legal Workspace.',
      'Client and Matter Management.',
      'Team Collaboration.',
      'AI Legal Drafting.',
      'Firm AI Knowledge Base.',
      'Draft Review and Approval.',
      'Document Management.',
      'Hearings and Tasks.',
      'Firm Billing and Analytics.',
    ],
    buttonLabel: 'Continue as Law Firm',
    icon: Building2,
  },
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
      router.replace(payload?.nextPath || (accountTrack === 'firm' ? '/firm/onboarding' : '/dashboard'));
    } catch (err: any) {
      setError(err?.message || 'Unable to continue. Please try again.');
      setSubmitting(null);
    }
  };

  if (destination === 'loading') {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center px-4 text-[#142d57]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-[#1d4ed8]/25 border-t-[#1d4ed8] rounded-full animate-spin" />
          <p className="text-sm text-[#526b91]">Loading your Draftee account…</p>
        </div>
      </div>
    );
  }

  if (destination === 'error') {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center px-4 text-[#142d57]">
        <div className="max-w-md w-full rounded-xl border border-red-200 bg-red-50 p-6 text-center space-y-4">
          <h1 className="text-lg font-semibold text-red-800">Unable to load your workspace</h1>
          <p className="text-sm text-red-700">{workspacesError}</p>
          <button
            type="button"
            onClick={() => void refreshAccount()}
            className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1e40af] cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (destination !== '/welcome') {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center px-4 text-[#142d57]">
        <p className="text-sm text-[#526b91]">Redirecting to your workspace…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white text-[#142d57] px-4 py-10 sm:py-16">
      <div className="max-w-5xl mx-auto">
        <div className="text-center mb-10">
          <div className="inline-flex items-center gap-2 mb-4">
            <img
              src="/logo.png"
              alt="Draftee"
              className="h-8 w-auto object-contain"
            />
            <span className="font-semibold text-xl tracking-tight text-[#142d57]">
              Draftee<span className="text-[#c9a84c]">.in</span>
            </span>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#142d57]">
            Welcome to Draftee
          </h1>
          <p className="mt-2 text-base text-[#526b91]">How do you use Draftee?</p>
        </div>

        {error && (
          <div className="max-w-2xl mx-auto mb-6 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
          {TRACK_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const isFirm = opt.id === 'firm';
            const isBusy = submitting === opt.id;
            return (
              <div
                key={opt.id}
                className={`flex flex-col justify-between rounded-xl border p-6 transition-colors ${
                  isFirm
                    ? 'border-[#1d4ed8] bg-[#f8fbff]'
                    : 'border-[#d1e0f5] bg-white hover:border-[#1d4ed8]/60'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-4">
                    <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#e8f0fe] text-[#1d4ed8]">
                      <Icon className="w-5 h-5" />
                    </div>
                    {isFirm && (
                      <span className="text-xs font-medium text-[#1d4ed8] border border-[#bfdbfe] bg-white px-2.5 py-0.5 rounded-full">
                        Firm Edition
                      </span>
                    )}
                  </div>

                  <h2 className="text-xl font-semibold text-[#142d57] mb-2">
                    {opt.title}
                  </h2>
                  <p className="text-sm text-[#526b91] leading-relaxed mb-5">
                    {opt.description}
                  </p>

                  <ul className="space-y-2 mb-6">
                    {opt.features.map((feat) => (
                      <li
                        key={feat}
                        className="flex items-start gap-2 text-sm text-[#142d57]"
                      >
                        <Check className="w-4 h-4 text-[#1d4ed8] shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  disabled={submitting !== null}
                  onClick={() => handleSelect(opt.id)}
                  className={`w-full rounded-lg px-4 py-2.5 text-sm font-medium transition-colors cursor-pointer disabled:opacity-60 ${
                    isFirm
                      ? 'bg-[#1d4ed8] text-white hover:bg-[#1e40af]'
                      : 'border border-[#1d4ed8] text-[#1d4ed8] bg-white hover:bg-[#eff6ff]'
                  }`}
                >
                  {isBusy ? 'Saving…' : opt.buttonLabel}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
