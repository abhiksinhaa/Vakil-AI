'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Protected } from '@/components/RouteGuard';
import { useApp } from '@/context/AppContext';
import { supabase } from '@/lib/supabase';

function FirmJoinContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { session, isFirmOnly, firmWorkspaces, refreshAccount } = useApp();
  const tokenParam = searchParams.get('token')?.trim() || '';
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invite, setInvite] = useState<{
    orgName: string;
    roleName: string;
    invitedEmail: string;
    emailMatches: boolean;
  } | null>(null);

  useEffect(() => {
    if (!tokenParam) {
      setError('Missing invitation token.');
      setLoading(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const bearer = data.session?.access_token;
        if (!bearer) return;
        const res = await fetch(
          `/api/firm/invitations/accept?token=${encodeURIComponent(tokenParam)}`,
          {
            headers: { Authorization: `Bearer ${bearer}` },
            cache: 'no-store',
          },
        );
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(payload?.error || 'Invitation is invalid.');
        if (!cancelled) setInvite(payload.invitation);
      } catch (err: any) {
        if (!cancelled) setError(err?.message || 'Unable to verify invitation.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [tokenParam]);

  const handleAccept = async () => {
    setAccepting(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const bearer = data.session?.access_token;
      if (!bearer) throw new Error('Please sign in again.');
      const res = await fetch('/api/firm/invitations/accept', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bearer}`,
        },
        body: JSON.stringify({ token: tokenParam }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Could not join firm.');
      await refreshAccount();
      router.replace('/firm/dashboard');
    } catch (err: any) {
      setError(err?.message || 'Unable to join firm.');
      setAccepting(false);
    }
  };

  return (
    <div className="firm-modern-ui min-h-screen bg-[#f8fbff] flex items-center justify-center px-4 py-12 text-[#142d57]">
      <div className="w-full max-w-md rounded-xl border border-[#d1e0f5] p-6 bg-white space-y-4">
        <span className="text-xs font-medium uppercase tracking-wider text-[#1d4ed8]">
          Draftee Firm Invitation
        </span>
        {loading ? (
          <p className="text-sm text-[#526b91]">Verifying invitation…</p>
        ) : error ? (
          <div className="space-y-4">
            <p className="text-sm text-red-600">{error}</p>
            <Link
              href={isFirmOnly ? (firmWorkspaces.length > 0 ? '/firm/dashboard' : '/firm/onboarding') : '/dashboard'}
              className="inline-block text-sm text-[#1d4ed8] hover:underline"
            >
              {isFirmOnly ? 'Return to Firm Workspace' : 'Return to Personal Dashboard'}
            </Link>
          </div>
        ) : invite ? (
          <div className="space-y-4">
            <div>
              <h1 className="text-xl font-semibold text-[#142d57]">{invite.orgName}</h1>
              <p className="text-sm text-[#526b91] mt-1">
                Role: <strong className="text-[#142d57]">{invite.roleName}</strong>
              </p>
              <p className="text-xs text-[#526b91] mt-1">
                Invited email: {invite.invitedEmail}
              </p>
            </div>
            {!invite.emailMatches ? (
              <p className="text-sm text-red-600">
                You are signed in as {session?.user?.email}. Please sign in as {invite.invitedEmail} to accept this invitation.
              </p>
            ) : (
              <button
                type="button"
                disabled={accepting}
                onClick={handleAccept}
                className="w-full rounded-lg bg-[#1d4ed8] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#1e40af] disabled:opacity-60 cursor-pointer"
              >
                {accepting ? 'Joining Workspace…' : 'Accept & Open Firm Workspace'}
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function FirmJoinPage() {
  return (
    <Protected>
      <FirmJoinContent />
    </Protected>
  );
}
