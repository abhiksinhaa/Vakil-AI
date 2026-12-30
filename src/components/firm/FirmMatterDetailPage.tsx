'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import FirmLayout from './FirmLayout';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

const TABS = [
  'Overview',
  'Timeline',
  'Documents',
  'Drafts',
  'Hearings',
  'Tasks',
  'Team',
  'Billing',
  'Activity',
] as const;

type TabKey = (typeof TABS)[number];

export default function FirmMatterDetailPage({ matterId }: { matterId: string }) {
  const { activeFirm, hasFirmPermission } = useApp();
  const [tab, setTab] = useState<TabKey>('Overview');
  const [data, setData] = useState<any>(null);
  const [teamMembers, setTeamMembers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [noteInput, setNoteInput] = useState('');
  const [assignUserId, setAssignUserId] = useState('');
  const [wallUserId, setWallUserId] = useState('');
  const [wallReason, setWallReason] = useState('');

  const loadWorkspace = useCallback(async () => {
    if (!activeFirm?.orgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { data: sessionRes } = await supabase.auth.getSession();
      const token = sessionRes.session?.access_token;
      if (!token) return;
      const [mRes, tRes] = await Promise.all([
        fetch(`/api/firm/matters/${encodeURIComponent(matterId)}?orgId=${encodeURIComponent(activeFirm.orgId)}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }),
        hasFirmPermission('firm.members.view')
          ? fetch(`/api/firm/team?orgId=${encodeURIComponent(activeFirm.orgId)}`, {
              headers: { Authorization: `Bearer ${token}` },
              cache: 'no-store',
            })
          : Promise.resolve(null),
      ]);
      const payload = await mRes.json().catch(() => ({}));
      if (!mRes.ok) throw new Error(payload?.error || 'Could not load matter.');
      setData(payload);
      if (tRes?.ok) {
        const tJson = await tRes.json().catch(() => ({}));
        setTeamMembers((tJson.members ?? []).filter((m: any) => m.status === 'active' && m.user_id));
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load matter.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId, matterId, hasFirmPermission]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const mutateMatter = async (body: Record<string, unknown>) => {
    setError(null);
    const { data: sessionRes } = await supabase.auth.getSession();
    const token = sessionRes.session?.access_token;
    if (!token) return;
    const res = await fetch(`/api/firm/matters/${encodeURIComponent(matterId)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ orgId: activeFirm?.orgId, ...body }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(payload?.error || 'Action failed.');
      return;
    }
    await loadWorkspace();
  };

  const handleAddNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!noteInput.trim()) return;
    await mutateMatter({ action: 'add_note', note: noteInput });
    setNoteInput('');
  };

  return (
    <FirmLayout
      title={data?.matter?.title || 'Matter Workspace'}
      subtitle={data?.matter ? `${data.matter.practice_area || 'General'} • ${data.matter.status}` : undefined}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link href="/firm/matters" className="text-sm text-[#1d4ed8] hover:underline">
          ← All Matters
        </Link>
        <div className="flex flex-wrap gap-2">
          {hasFirmPermission('drafts.generate') && (
            <Link
              href={`/firm/drafting?matterId=${encodeURIComponent(matterId)}`}
              className="rounded-lg bg-[#1d4ed8] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1e40af]"
            >
              + Generate Matter Draft
            </Link>
          )}
          {hasFirmPermission('matters.close') && data?.matter?.status !== 'closed' && (
            <button
              type="button"
              onClick={() => mutateMatter({ action: 'close' })}
              className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-1.5 text-xs font-medium text-[#142d57] cursor-pointer"
            >
              Close Matter
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* 9-Tab Bar */}
      <div className="mb-5 border-b border-[#d1e0f5] flex overflow-x-auto gap-1">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`px-3.5 py-2 text-xs sm:text-sm font-medium whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
              tab === t
                ? 'border-[#1d4ed8] text-[#1d4ed8]'
                : 'border-transparent text-[#526b91] hover:text-[#142d57]'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="text-sm text-[#526b91]">Loading matter details…</p>
      ) : !data?.matter ? null : (
        <div className="rounded-xl border border-[#d1e0f5] bg-white p-5">
          {tab === 'Overview' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
              <div><p className="text-xs text-[#526b91]">Client</p><p className="font-medium">{data.client?.full_name || '—'}</p></div>
              <div><p className="text-xs text-[#526b91]">Opposite Party</p><p className="font-medium">{data.matter.opposite_party || '—'}</p></div>
              <div><p className="text-xs text-[#526b91]">Practice Area</p><p className="font-medium">{data.matter.practice_area || '—'}</p></div>
              <div><p className="text-xs text-[#526b91]">Case Type</p><p className="font-medium">{data.matter.case_type || '—'}</p></div>
              <div><p className="text-xs text-[#526b91]">Case Number / CNR</p><p className="font-medium">{data.matter.case_number || '—'} {data.matter.cnr_number ? `(${data.matter.cnr_number})` : ''}</p></div>
              <div><p className="text-xs text-[#526b91]">Court / Jurisdiction</p><p className="font-medium">{[data.matter.court_name, data.matter.district, data.matter.state].filter(Boolean).join(', ') || '—'}</p></div>
              <div><p className="text-xs text-[#526b91]">Visibility Scope</p><p className="font-medium">{data.matter.access_scope}</p></div>
              <div><p className="text-xs text-[#526b91]">Status</p><p className="font-medium capitalize">{data.matter.status}</p></div>
              <div className="sm:col-span-2 lg:col-span-3">
                <p className="text-xs text-[#526b91]">Matter Description</p>
                <p className="mt-1 whitespace-pre-wrap">{data.matter.description || 'No description added.'}</p>
              </div>
            </div>
          )}

          {(tab === 'Timeline' || tab === 'Activity') && (
            <div className="space-y-4">
              <form onSubmit={handleAddNote} className="flex gap-2">
                <input
                  type="text"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Add an internal matter note or timeline milestone…"
                  className="flex-1 rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                />
                <button type="submit" className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white cursor-pointer">
                  Add Note
                </button>
              </form>
              <ul className="divide-y divide-[#eef4fc] text-sm">
                {(data.timeline ?? []).map((ev: any) => (
                  <li key={ev.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-medium text-[#142d57]">{ev.title}</p>
                      {ev.description && <p className="text-xs text-[#526b91]">{ev.description}</p>}
                    </div>
                    <span className="text-xs text-[#526b91] shrink-0">
                      {String(ev.created_at).slice(0, 16).replace('T', ' ')}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {tab === 'Documents' && (
            <div className="space-y-3 text-sm">
              <div className="flex justify-between items-center">
                <p className="font-medium">Matter Documents ({(data.documents ?? []).length})</p>
                <Link href={`/firm/documents?matterId=${matterId}`} className="text-xs text-[#1d4ed8] hover:underline">
                  Manage in Documents →
                </Link>
              </div>
              {(data.documents ?? []).length === 0 ? (
                <p className="text-[#526b91]">No documents linked to this matter yet.</p>
              ) : (
                <ul className="divide-y divide-[#eef4fc]">
                  {(data.documents ?? []).map((d: any) => (
                    <li key={d.id} className="py-2 flex justify-between">
                      <span>{d.file_name}</span>
                      <span className="text-xs text-[#526b91]">{d.mime_type}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {tab === 'Drafts' && (
            <div className="space-y-3 text-sm">
              {(data.drafts ?? []).length === 0 ? (
                <p className="text-[#526b91]">No drafts for this matter yet.</p>
              ) : (
                <ul className="divide-y divide-[#eef4fc]">
                  {(data.drafts ?? []).map((d: any) => (
                    <li key={d.id} className="py-2 flex items-center justify-between">
                      <Link href={`/firm/drafts/${d.id}`} className="font-medium text-[#1d4ed8] hover:underline">
                        {d.title || d.document_type || d.draft_type}
                      </Link>
                      <span className="text-xs text-[#526b91]">v{d.current_version || 1} • {d.approval_status || 'DRAFT'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {tab === 'Hearings' && (
            <div className="space-y-3 text-sm">
              {(data.hearings ?? []).length === 0 ? (
                <p className="text-[#526b91]">No hearings recorded for this matter.</p>
              ) : (
                <ul className="divide-y divide-[#eef4fc]">
                  {(data.hearings ?? []).map((h: any) => (
                    <li key={h.id} className="py-2 flex justify-between">
                      <span>{h.hearing_date} {h.hearing_time || ''} — {h.purpose || h.court_name || 'Hearing'}</span>
                      <span className="text-xs text-[#526b91]">{h.status}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {tab === 'Tasks' && (
            <div className="space-y-3 text-sm">
              {(data.tasks ?? []).length === 0 ? (
                <p className="text-[#526b91]">No tasks linked to this matter.</p>
              ) : (
                <ul className="divide-y divide-[#eef4fc]">
                  {(data.tasks ?? []).map((tk: any) => (
                    <li key={tk.id} className="py-2 flex justify-between">
                      <span>{tk.title}</span>
                      <span className="text-xs text-[#526b91]">{tk.status} • {tk.priority}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {tab === 'Team' && (
            <div className="space-y-6 text-sm">
              <div>
                <h3 className="font-semibold mb-2">Assigned Matter Team</h3>
                {hasFirmPermission('matters.assign') && (
                  <div className="flex flex-wrap gap-2 mb-3">
                    <select
                      value={assignUserId}
                      onChange={(e) => setAssignUserId(e.target.value)}
                      className="rounded-lg border border-[#d1e0f5] px-3 py-1.5 text-xs bg-white"
                    >
                      <option value="">Select firm member…</option>
                      {teamMembers.map((m) => (
                        <option key={m.user_id} value={m.user_id}>{m.displayName} ({m.roleName})</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => assignUserId && mutateMatter({ action: 'assign_member', userId: assignUserId })}
                      className="rounded-lg bg-[#1d4ed8] px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
                    >
                      Assign Member
                    </button>
                  </div>
                )}
                <ul className="divide-y divide-[#eef4fc]">
                  {(data.team ?? []).map((tm: any) => (
                    <li key={tm.id} className="py-2 flex justify-between items-center">
                      <span>{tm.user_id} ({tm.access_level})</span>
                      {hasFirmPermission('matters.assign') && (
                        <button
                          type="button"
                          onClick={() => mutateMatter({ action: 'remove_member', userId: tm.user_id })}
                          className="text-xs text-red-600 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="border-t border-[#e5eefb] pt-4">
                <h3 className="font-semibold mb-1">Ethical Walls (Conflict Screening)</h3>
                <p className="text-xs text-[#526b91] mb-3">
                  Walled-off users (including owners/partners) are strictly blocked from reading or retrieving this matter&apos;s documents, drafts, and AI knowledge.
                </p>
                {hasFirmPermission('matters.assign') && (
                  <div className="flex flex-wrap gap-2 mb-3">
                    <select
                      value={wallUserId}
                      onChange={(e) => setWallUserId(e.target.value)}
                      className="rounded-lg border border-[#d1e0f5] px-3 py-1.5 text-xs bg-white"
                    >
                      <option value="">Select member to wall…</option>
                      {teamMembers.map((m) => (
                        <option key={m.user_id} value={m.user_id}>{m.displayName}</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={wallReason}
                      onChange={(e) => setWallReason(e.target.value)}
                      placeholder="Conflict reason"
                      className="rounded-lg border border-[#d1e0f5] px-3 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => wallUserId && mutateMatter({ action: 'add_ethical_wall', userId: wallUserId, reason: wallReason })}
                      className="rounded-lg border border-red-600 text-red-600 px-3 py-1.5 text-xs font-medium cursor-pointer"
                    >
                      Apply Ethical Wall
                    </button>
                  </div>
                )}
                {(data.ethicalWalls ?? []).length === 0 ? (
                  <p className="text-xs text-[#526b91]">No active ethical walls on this matter.</p>
                ) : (
                  <ul className="divide-y divide-[#eef4fc]">
                    {(data.ethicalWalls ?? []).map((w: any) => (
                      <li key={w.id} className="py-2 flex justify-between items-center text-xs">
                        <span>Blocked User: {w.user_id} {w.reason ? `— ${w.reason}` : ''}</span>
                        {hasFirmPermission('matters.assign') && (
                          <button
                            type="button"
                            onClick={() => mutateMatter({ action: 'remove_ethical_wall', userId: w.user_id })}
                            className="text-[#1d4ed8] hover:underline cursor-pointer"
                          >
                            Lift Wall
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {tab === 'Billing' && (
            <div className="space-y-3 text-sm">
              {(data.invoices ?? []).length === 0 ? (
                <p className="text-[#526b91]">No invoices created for this matter yet.</p>
              ) : (
                <ul className="divide-y divide-[#eef4fc]">
                  {(data.invoices ?? []).map((inv: any) => (
                    <li key={inv.id} className="py-2 flex justify-between">
                      <span>{inv.invoice_number}</span>
                      <span>₹{(Number(inv.total_amount || 0) / 100).toLocaleString('en-IN')} ({inv.status})</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </FirmLayout>
  );
}
