'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../lib/supabase';
import { useApp } from '../context/AppContext';

interface FirmInvitation {
  id: string;
  orgId: string;
  orgName: string;
  invitedEmail: string;
  canAccept: boolean;
}

const INVITES_CACHE_TTL_MS = 60_000;
const invitesCache = new Map<string, { at: number; invitations: FirmInvitation[] }>();

export default function FirmInvitePrompt() {
  const { session, profile, refreshAccount } = useApp();
  const router = useRouter();
  const [invitations, setInvitations] = useState<FirmInvitation[]>([]);
  const [loading, setLoading] = useState(false);
  const [checked, setChecked] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const loadInvitations = useCallback(async (force = false) => {
    const uid = session?.user?.id;
    if (!uid || !profile) {
      invitesCache.clear();
      setInvitations([]);
      setChecked(true);
      return;
    }

    const cached = invitesCache.get(uid);
    if (!force && cached && Date.now() - cached.at < INVITES_CACHE_TTL_MS) {
      setInvitations(cached.invitations);
      setChecked(true);
      return;
    }

    setChecked(false);
    setLoading(true);
    setError('');
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) throw new Error('Please sign in again to check Firm invitations.');

      const response = await fetch('/api/org/invites/pending', {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to load Firm invitations.');
      const list = data.invitations || [];
      invitesCache.set(uid, { at: Date.now(), invitations: list });
      setInvitations(list);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load Firm invitations.');
    } finally {
      setLoading(false);
      setChecked(true);
    }
  }, [session?.user?.id, profile?.id]);

  useEffect(() => {
    void loadInvitations();
  }, [loadInvitations]);

  const respond = async (invite: FirmInvitation, action: 'accept' | 'decline') => {
    setActionId(invite.id);
    setError('');
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) throw new Error('Please sign in again.');

      const response = await fetch('/api/org/invites/respond', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ inviteId: invite.id, action }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to respond to Firm invitation.');

      if (session?.user?.id) invitesCache.delete(session.user.id);
      if (action === 'accept') {
        setInvitations([]);
        await refreshAccount({ force: true });
        router.replace('/firm/dashboard');
        router.refresh();
      } else {
        await loadInvitations(true);
      }
    } catch (responseError) {
      setError(responseError instanceof Error ? responseError.message : 'Unable to respond to Firm invitation.');
    } finally {
      setActionId(null);
    }
  };

  if (!session?.user?.id || !profile || !checked) return null;

  if (invitations.length === 0) {
    if (!error) return null;
    return (
      <div role="alert" className="keep-box fixed bottom-4 right-4 z-[100000] max-w-sm rounded-md border border-red-400/40 bg-white p-4 text-sm text-cream">
        <p>{error}</p>
        <button type="button" onClick={() => void loadInvitations(true)} className="mt-3 text-gold underline">
          Retry invitation check
        </button>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[100000] flex items-center justify-center bg-[#142d57]/60 p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="firm-invitation-title"
        className="w-full max-w-xl rounded-md border border-border bg-white p-6 text-cream"
      >
        <h2 id="firm-invitation-title" className="font-display text-2xl font-bold text-gold">
          Firm invitation
        </h2>
        {loading && <p className="mt-4 text-cream/70">Checking for invitations...</p>}
        {error && <p role="alert" className="mt-4 text-red-300">{error}</p>}
        {!loading && invitations.map((invite) => (
          <div key={invite.id} className="mt-5 border-t border-border pt-5">
            <p className="text-cream/90">
              You have been invited to join <strong>{invite.orgName}</strong> as {invite.invitedEmail}.
            </p>
            <p className="mt-3 border-l-2 border-gold pl-3 text-sm text-cream/75">
              By accepting, you understand that the owner can see Firm records you create after joining.
              Your personal records created before joining are not visible to the owner.
            </p>
            {!invite.canAccept && (
              <p className="mt-3 text-sm text-yellow-300">
                This invitation cannot be accepted because the Firm plan is inactive or your account already belongs to a Firm.
                You may decline it.
              </p>
            )}
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => respond(invite, 'decline')}
                disabled={actionId !== null}
                className="rounded-md border border-border px-4 py-2 text-sm text-cream/80 hover:text-gold disabled:opacity-50"
              >
                {actionId === invite.id ? 'Please wait...' : 'Decline'}
              </button>
              <button
                type="button"
                onClick={() => respond(invite, 'accept')}
                disabled={!invite.canAccept || actionId !== null}
                className="btn-primary keep-action-box disabled:cursor-not-allowed disabled:opacity-50"
              >
                Accept
              </button>
            </div>
          </div>
        ))}
        {!loading && invitations.length === 0 && error && (
          <button type="button" onClick={() => void loadInvitations(true)} className="btn-primary mt-4">
            Try again
          </button>
        )}
      </section>
    </div>
  );
}
