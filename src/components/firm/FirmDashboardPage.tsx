'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import FirmLayout from './FirmLayout';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

export default function FirmDashboardPage() {
  const { activeFirm, hasFirmPermission } = useApp();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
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
      const res = await fetch(`/api/firm/dashboard?orgId=${encodeURIComponent(activeFirm.orgId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Could not load dashboard.');
      setData(payload);
    } catch (err: any) {
      setError(err?.message || 'Unable to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const stats = data?.stats || {};
  const feeds = data?.feeds || {};

  const statCards = [
    { label: 'Total Clients', value: stats.totalClients },
    { label: 'Active Matters', value: stats.activeMatters },
    { label: 'Total Matters', value: stats.totalMatters },
    { label: 'Drafts Generated', value: stats.draftsGenerated },
    { label: 'Drafts Pending Review', value: stats.draftsPendingReview },
    { label: 'Upcoming Hearings', value: stats.upcomingHearings },
    { label: 'Pending Tasks', value: stats.pendingTasks },
    { label: 'Overdue Tasks', value: stats.overdueTasks },
    { label: 'Outstanding Invoices', value: stats.outstandingInvoices },
    { label: 'Team Members', value: stats.teamMembers },
  ].filter((card) => card.value !== null && card.value !== undefined);

  const quickActions = [
    { href: '/firm/clients?new=1', label: 'Add Client', perm: 'clients.create' },
    { href: '/firm/matters?new=1', label: 'Create Matter', perm: 'matters.create' },
    { href: '/firm/drafting', label: 'Generate Draft', perm: 'drafts.generate' },
    { href: '/firm/hearings?new=1', label: 'Schedule Hearing', perm: 'hearings.create' },
    { href: '/firm/tasks', label: 'Create Task', perm: 'tasks.create' },
    { href: '/firm/team', label: 'Invite Team Member', perm: 'firm.members.manage' },
  ].filter((a) => hasFirmPermission(a.perm));

  return (
    <FirmLayout
      title={activeFirm ? `${activeFirm.orgName} — Overview` : 'Firm Dashboard'}
      subtitle="Permission-aware practice overview in Asia/Kolkata"
      actions={
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 w-full sm:w-auto">
          {quickActions.map((act) => (
            <Link
              key={act.href + act.label}
              href={act.href}
              className="keep-action-box inline-flex items-center justify-center min-h-[42px] rounded-lg border border-[#1d4ed8] bg-white px-3 py-2 text-xs sm:text-sm font-medium text-[#1d4ed8] hover:bg-[#eff6ff] text-center"
            >
              + {act.label}
            </Link>
          ))}
        </div>
      }
    >
      {error && (
        <div className="mb-5 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={loadDashboard} className="underline font-medium cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="h-20 rounded-xl border border-[#d1e0f5] bg-white animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          {loading && (
            <p className="text-xs text-[#526b91]">Refreshing overview…</p>
          )}
          {/* Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {statCards.map((card) => (
              <div
                key={card.label}
                className="rounded-xl border border-[#d1e0f5] bg-white p-4"
              >
                <p className="text-xs text-[#526b91]">{card.label}</p>
                <p className="text-2xl font-semibold text-[#142d57] mt-1">{card.value}</p>
              </div>
            ))}
          </div>

          {/* Activity Panels */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {hasFirmPermission('matters.view') && (
              <section className="rounded-xl border border-[#d1e0f5] bg-white p-5">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-base font-semibold text-[#142d57]">Recent Matters</h2>
                  <Link href="/firm/matters" className="text-xs text-[#1d4ed8] hover:underline">
                    View all
                  </Link>
                </div>
                {(feeds.recentMatters ?? []).length === 0 ? (
                  <p className="text-sm text-[#526b91]">No accessible matters yet.</p>
                ) : (
                  <ul className="divide-y divide-[#eef4fc]">
                    {(feeds.recentMatters ?? []).map((m: any) => (
                      <li key={m.id} className="py-2.5 flex items-center justify-between gap-2 text-sm">
                        <Link href={`/firm/matters/${m.id}`} className="font-medium text-[#142d57] hover:text-[#1d4ed8] truncate">
                          {m.title}
                        </Link>
                        <span className="text-xs px-2 py-0.5 rounded bg-[#eff6ff] text-[#1d4ed8] shrink-0">
                          {m.status}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {hasFirmPermission('hearings.view') && (
              <section className="rounded-xl border border-[#d1e0f5] bg-white p-5">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-base font-semibold text-[#142d57]">Upcoming Hearings</h2>
                  <Link href="/firm/hearings" className="text-xs text-[#1d4ed8] hover:underline">
                    Calendar
                  </Link>
                </div>
                {(feeds.upcomingHearings ?? []).length === 0 ? (
                  <p className="text-sm text-[#526b91]">No upcoming hearings scheduled.</p>
                ) : (
                  <ul className="divide-y divide-[#eef4fc]">
                    {(feeds.upcomingHearings ?? []).map((h: any) => (
                      <li key={h.id} className="py-2.5 flex items-center justify-between gap-2 text-sm">
                        <div className="min-w-0">
                          <p className="font-medium text-[#142d57] truncate">
                            {h.purpose || h.court_name || 'Court Hearing'}
                          </p>
                          <p className="text-xs text-[#526b91]">{h.hearing_date} {h.hearing_time || ''}</p>
                        </div>
                        <span className="text-xs px-2 py-0.5 rounded border border-[#d1e0f5] text-[#526b91] shrink-0">
                          {h.status}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {hasFirmPermission('drafts.view') && (
              <section className="rounded-xl border border-[#d1e0f5] bg-white p-5">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-base font-semibold text-[#142d57]">Pending Approvals & Recent Drafts</h2>
                  <Link href="/firm/drafting" className="text-xs text-[#1d4ed8] hover:underline">
                    Open Drafting
                  </Link>
                </div>
                {(feeds.recentDrafts ?? []).length === 0 ? (
                  <p className="text-sm text-[#526b91]">No drafts created in this firm yet.</p>
                ) : (
                  <ul className="divide-y divide-[#eef4fc]">
                    {(feeds.recentDrafts ?? []).map((d: any) => (
                      <li key={d.id} className="py-2.5 flex items-center justify-between gap-2 text-sm">
                        <Link href={`/firm/drafts/${d.id}`} className="font-medium text-[#142d57] hover:text-[#1d4ed8] truncate">
                          {d.title || d.document_type || d.draft_type || 'Legal Draft'}
                        </Link>
                        <span className="text-xs px-2 py-0.5 rounded bg-[#f1f5f9] text-[#142d57] shrink-0">
                          {d.approval_status || d.status || 'DRAFT'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {hasFirmPermission('tasks.view') && (
              <section className="rounded-xl border border-[#d1e0f5] bg-white p-5">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-base font-semibold text-[#142d57]">Task Overview</h2>
                  <Link href="/firm/tasks" className="text-xs text-[#1d4ed8] hover:underline">
                    All Tasks
                  </Link>
                </div>
                {(feeds.taskOverview ?? []).length === 0 ? (
                  <p className="text-sm text-[#526b91]">No pending tasks.</p>
                ) : (
                  <ul className="divide-y divide-[#eef4fc]">
                    {(feeds.taskOverview ?? []).map((t: any) => (
                      <li key={t.id} className="py-2.5 flex items-center justify-between gap-2 text-sm">
                        <span className="truncate text-[#142d57] font-medium">{t.title}</span>
                        <span className="text-xs text-[#526b91] shrink-0">
                          {t.due_date ? String(t.due_date).slice(0, 10) : 'No due date'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {hasFirmPermission('firm.audit.view') && (
              <section className="rounded-xl border border-[#d1e0f5] bg-white p-5 lg:col-span-2">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="text-base font-semibold text-[#142d57]">Recent Audit & Team Activity</h2>
                  <Link href="/firm/settings" className="text-xs text-[#1d4ed8] hover:underline">
                    Full Audit Log
                  </Link>
                </div>
                {(feeds.teamActivity ?? []).length === 0 ? (
                  <p className="text-sm text-[#526b91]">No recent recorded activity.</p>
                ) : (
                  <ul className="divide-y divide-[#eef4fc] text-sm">
                    {(feeds.teamActivity ?? []).map((a: any) => (
                      <li key={a.id} className="py-2 flex items-center justify-between gap-3">
                        <span className="text-[#142d57]">
                          <span className="font-mono text-xs text-[#1d4ed8]">{a.action}</span>{' '}
                          <span className="text-[#526b91]">({a.entity_type})</span>
                        </span>
                        <span className="text-xs text-[#526b91] shrink-0">
                          {String(a.created_at).slice(0, 16).replace('T', ' ')}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        </div>
      )}
    </FirmLayout>
  );
}
