'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import FirmLayout from './FirmLayout';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

export default function FirmTeamPage() {
  const { activeFirm, hasFirmPermission, session } = useApp();
  const [team, setTeam] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [latestInviteUrl, setLatestInviteUrl] = useState<string | null>(null);

  // Invite form
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRoleId, setInviteRoleId] = useState('');
  const [busy, setBusy] = useState(false);

  // Custom role modal/form
  const [showRoleCreator, setShowRoleCreator] = useState(false);
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDesc, setNewRoleDesc] = useState('');
  const [newRolePerms, setNewRolePerms] = useState<string[]>(['clients.view', 'matters.view']);

  const loadTeam = useCallback(async () => {
    if (!activeFirm?.orgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return;
      const res = await fetch(`/api/firm/team?orgId=${encodeURIComponent(activeFirm.orgId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Could not load team.');
      setTeam(payload);
      const defaultRole = (payload.roles ?? []).find((r: any) => r.is_default) || (payload.roles ?? [])[0];
      if (defaultRole && !inviteRoleId) setInviteRoleId(defaultRole.id);
    } catch (err: any) {
      setError(err?.message || 'Unable to load firm team.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId, inviteRoleId]);

  useEffect(() => {
    loadTeam();
  }, [loadTeam]);

  const mutate = async (payload: Record<string, unknown>) => {
    setError(null);
    setFeedback(null);
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired.');
      const res = await fetch('/api/firm/team', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ orgId: activeFirm?.orgId, ...payload }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result?.error || 'Operation failed.');
      if (result.inviteUrl) setLatestInviteUrl(result.inviteUrl);
      await loadTeam();
      return result;
    } catch (err: any) {
      setError(err?.message || 'Unable to update team.');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    const res = await mutate({ action: 'invite', email: inviteEmail, roleId: inviteRoleId });
    if (res) {
      setInviteEmail('');
      setFeedback('Invitation created. Share the secure invitation link below with your colleague.');
    }
  };

  const handleCreateRole = async (e: FormEvent) => {
    e.preventDefault();
    const res = await mutate({
      action: 'create_role',
      name: newRoleName,
      description: newRoleDesc,
      permissions: newRolePerms,
    });
    if (res) {
      setNewRoleName('');
      setNewRoleDesc('');
      setShowRoleCreator(false);
      setFeedback('Custom role created.');
    }
  };

  const canManageMembers = hasFirmPermission('firm.members.manage');
  const canManageRoles = hasFirmPermission('firm.roles.manage');
  const canManageSubscription = hasFirmPermission('firm.subscription.manage');

  return (
    <FirmLayout
      title="Team & RBAC Permissions"
      subtitle={
        team?.organization
          ? `${team.organization.seatsUsed} of ${team.organization.seatsTotal} active seats in use${team.organization.pendingInvites > 0 ? ` (${team.organization.pendingInvites} pending)` : ''} • ${team.organization.draftsUsed ?? 0} of ${team.organization.draftsLimit ?? 500} pooled drafts used • ₹1,999/mo includes 5 seats, ₹299/mo per additional active member`
          : 'Manage members, roles, and invitations'
      }
      actions={
        canManageSubscription ? (
          <Link
            href="/firm/pricing"
            className="rounded-lg border border-[#1d4ed8] bg-white px-3 py-1.5 text-xs sm:text-sm font-medium text-[#1d4ed8] hover:bg-[#eff6ff]"
          >
            Manage Plan &amp; Seats
          </Link>
        ) : undefined
      }
    >
      {error && (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}
      {feedback && (
        <div className="mb-4 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 space-y-2">
          <p>{feedback}</p>
          {latestInviteUrl && (
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded bg-white px-2 py-1 text-xs border border-emerald-200 break-all">
                {latestInviteUrl}
              </code>
              <button
                type="button"
                onClick={() => navigator.clipboard?.writeText(latestInviteUrl)}
                className="rounded border border-emerald-600 px-2.5 py-1 text-xs font-medium cursor-pointer"
              >
                Copy Link
              </button>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-[#526b91]">Loading team…</p>
      ) : (
        <div className="space-y-6">
          {/* Invite Member */}
          {canManageMembers && (
            <section className="rounded-xl border border-[#d1e0f5] bg-white p-5">
              <h2 className="text-base font-semibold text-[#142d57] mb-3">
                Invite Team Member
              </h2>
              <form onSubmit={handleInvite} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="advocate@firm.in"
                  className="rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                />
                <select
                  value={inviteRoleId}
                  onChange={(e) => setInviteRoleId(e.target.value)}
                  className="rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
                >
                  {(team?.roles ?? [])
                    .filter((r: any) => r.slug !== 'firm_owner')
                    .map((r: any) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                </select>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1e40af] disabled:opacity-60 cursor-pointer"
                >
                  Create Invite Link
                </button>
              </form>
            </section>
          )}

          {/* Active & Suspended Members */}
          <section className="rounded-xl border border-[#d1e0f5] bg-white overflow-x-auto">
            <div className="px-5 py-4 border-b border-[#e5eefb] flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#142d57]">Members</h2>
            </div>
            <table className="w-full text-sm text-left">
              <thead className="bg-[#f8fbff] text-xs uppercase text-[#526b91]">
                <tr>
                  <th className="px-5 py-3">Member</th>
                  <th className="px-5 py-3">Role</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Drafts (Period)</th>
                  {canManageMembers && <th className="px-5 py-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef4fc]">
                {(team?.members ?? []).map((m: any) => {
                  const isSelf = m.user_id === session?.user?.id;
                  return (
                    <tr key={m.id}>
                      <td className="px-5 py-3">
                        <p className="font-medium text-[#142d57]">{m.displayName}</p>
                        {m.displayEmail && (
                          <p className="text-xs text-[#526b91]">{m.displayEmail}</p>
                        )}
                      </td>
                      <td className="px-5 py-3">
                        {canManageMembers && !m.isOwner && !isSelf ? (
                          <select
                            value={m.role_id || ''}
                            disabled={busy}
                            onChange={(e) => mutate({ action: 'change_role', memberId: m.id, roleId: e.target.value })}
                            className="rounded border border-[#d1e0f5] px-2 py-1 text-xs bg-white"
                          >
                            {(team?.roles ?? [])
                              .filter((r: any) => r.slug !== 'firm_owner')
                              .map((r: any) => (
                                <option key={r.id} value={r.id}>
                                  {r.name}
                                </option>
                              ))}
                          </select>
                        ) : (
                          <span className="font-medium text-[#142d57]">{m.roleName}</span>
                        )}
                      </td>
                      <td className="px-5 py-3">
                        <span className="inline-block rounded-full px-2.5 py-0.5 text-xs bg-[#eff6ff] text-[#1d4ed8]">
                          {m.status}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right tabular-nums text-[#142d57]">
                        {m.draftsUsedThisPeriod ?? 0}
                      </td>
                      {canManageMembers && (
                        <td className="px-5 py-3 text-right space-x-2">
                          {!m.isOwner && !isSelf && (
                            <>
                              {m.status === 'active' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => mutate({ action: 'suspend', memberId: m.id })}
                                  className="text-xs text-amber-700 hover:underline cursor-pointer"
                                >
                                  Suspend
                                </button>
                              )}
                              {m.status === 'suspended' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => mutate({ action: 'reactivate', memberId: m.id })}
                                  className="text-xs text-emerald-700 hover:underline cursor-pointer"
                                >
                                  Reactivate
                                </button>
                              )}
                              {m.status !== 'removed' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => mutate({ action: 'remove', memberId: m.id })}
                                  className="text-xs text-red-600 hover:underline cursor-pointer"
                                >
                                  Remove
                                </button>
                              )}
                            </>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          {/* Invitations */}
          <section className="rounded-xl border border-[#d1e0f5] bg-white p-5">
            <h2 className="text-base font-semibold text-[#142d57] mb-3">Invitations</h2>
            {(team?.invitations ?? []).length === 0 ? (
              <p className="text-sm text-[#526b91]">No invitations sent yet.</p>
            ) : (
              <div className="divide-y divide-[#eef4fc]">
                {(team?.invitations ?? []).map((inv: any) => (
                  <div key={inv.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <div>
                      <p className="font-medium text-[#142d57]">{inv.email}</p>
                      <p className="text-xs text-[#526b91]">
                        Role: {inv.role_slug} • Status: {inv.isExpired ? 'expired' : inv.status} • {inv.isExpired ? 'Expired' : 'Expires'} {String(inv.expires_at).slice(0, 10)}
                      </p>
                    </div>
                    {canManageMembers && (inv.status === 'pending' || inv.status === 'expired') && (
                      <div className="flex gap-3">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => mutate({ action: 'resend_invite', invitationId: inv.id })}
                          className="text-xs text-[#1d4ed8] hover:underline cursor-pointer"
                        >
                          Regenerate Link
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => mutate({ action: 'revoke_invite', invitationId: inv.id })}
                          className="text-xs text-red-600 hover:underline cursor-pointer"
                        >
                          Revoke
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Roles & Custom Roles */}
          <section className="rounded-xl border border-[#d1e0f5] bg-white p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#142d57]">Firm Roles & Permissions</h2>
                <p className="text-xs text-[#526b91]">
                  10 default legal roles plus custom roles. Ethical walls are always enforced independently.
                </p>
              </div>
              {canManageRoles && (
                <button
                  type="button"
                  onClick={() => setShowRoleCreator((prev) => !prev)}
                  className="rounded-lg border border-[#1d4ed8] px-3 py-1.5 text-xs font-medium text-[#1d4ed8] cursor-pointer"
                >
                  {showRoleCreator ? 'Cancel' : '+ Custom Role'}
                </button>
              )}
            </div>

            {showRoleCreator && (
              <form onSubmit={handleCreateRole} className="rounded-lg border border-[#bfdbfe] bg-[#f8fbff] p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    value={newRoleName}
                    onChange={(e) => setNewRoleName(e.target.value)}
                    placeholder="Custom role name (e.g. IP Specialist)"
                    className="rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
                  />
                  <input
                    type="text"
                    value={newRoleDesc}
                    onChange={(e) => setNewRoleDesc(e.target.value)}
                    placeholder="Description"
                    className="rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(team?.allPermissions ?? []).map((perm: string) => {
                    const checked = newRolePerms.includes(perm);
                    return (
                      <button
                        key={perm}
                        type="button"
                        onClick={() =>
                          setNewRolePerms((prev) =>
                            checked ? prev.filter((p) => p !== perm) : [...prev, perm],
                          )
                        }
                        className={`rounded px-2 py-1 text-xs border cursor-pointer ${
                          checked
                            ? 'bg-[#1d4ed8] text-white border-[#1d4ed8]'
                            : 'bg-white text-[#142d57] border-[#d1e0f5]'
                        }`}
                      >
                        {perm}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-xs font-medium text-white cursor-pointer"
                >
                  Save Custom Role
                </button>
              </form>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(team?.roles ?? []).map((r: any) => (
                <div key={r.id} className="rounded-lg border border-[#e5eefb] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-sm text-[#142d57]">{r.name}</p>
                    <span className="text-[11px] text-[#526b91]">
                      {(r.permissions ?? []).length} permissions
                    </span>
                  </div>
                  {r.description && (
                    <p className="text-xs text-[#526b91] mt-1">{r.description}</p>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </FirmLayout>
  );
}
