'use client';

import { useCallback, useEffect, useState } from 'react';
import FirmLayout from './FirmLayout';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

function inr(paise: number | null) {
  if (paise == null) return 'Restricted';
  return `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

export default function FirmReportsPage() {
  const { activeFirm } = useApp();
  const [reports, setReports] = useState<any>(null);
  const [practiceArea, setPracticeArea] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReports = useCallback(async () => {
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
      const params = new URLSearchParams({ orgId: activeFirm.orgId });
      if (practiceArea) params.set('practiceArea', practiceArea);
      const res = await fetch(`/api/firm/reports?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Could not load reports.');
      setReports(payload.reports ?? {});
    } catch (err: any) {
      setError(err?.message || 'Unable to load reports.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId, practiceArea]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const metricTiles = reports
    ? [
        { label: 'Total Clients', val: reports.totalClients },
        { label: 'Total Matters', val: reports.totalMatters },
        { label: 'Active Matters', val: reports.activeMatters },
        { label: 'Closed Matters', val: reports.closedMatters },
        { label: 'Drafts Generated', val: reports.draftsGenerated },
        { label: 'Pending Review', val: reports.draftsPendingReview },
        { label: 'Approved / Finalized', val: reports.draftsApproved },
        { label: 'Upcoming Hearings', val: reports.upcomingHearings },
        { label: 'Pending Tasks', val: reports.pendingTasks },
        { label: 'Collected Revenue', val: reports.totalRevenuePaise != null ? inr(reports.totalRevenuePaise) : null },
        { label: 'Outstanding Invoices', val: reports.outstandingPaise != null ? inr(reports.outstandingPaise) : null },
      ].filter((m) => m.val !== null && m.val !== undefined)
    : [];

  const areaEntries = reports?.mattersByPracticeArea
    ? Object.entries(reports.mattersByPracticeArea as Record<string, number>)
    : [];

  return (
    <FirmLayout
      title="Firm Analytics & Reports"
      subtitle="Permission-filtered metrics across matters, drafting turnaround, hearings, tasks, and revenue"
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <select
          value={practiceArea}
          onChange={(e) => setPracticeArea(e.target.value)}
          className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
        >
          <option value="">All Practice Areas</option>
          {['Civil', 'Criminal', 'Corporate', 'Family', 'Property', 'Tax', 'Consumer', 'Labour', 'Constitutional', 'Intellectual Property'].map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => window.print()}
          className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-xs font-medium text-[#142d57] cursor-pointer"
        >
          Print Report
        </button>
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-[#526b91]">Computing reports…</p>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {metricTiles.map((tile) => (
              <div key={tile.label} className="rounded-xl border border-[#d1e0f5] bg-white p-4">
                <p className="text-xs text-[#526b91]">{tile.label}</p>
                <p className="text-2xl font-semibold text-[#142d57] mt-1">{tile.val}</p>
              </div>
            ))}
          </div>

          {areaEntries.length > 0 && (
            <section className="rounded-xl border border-[#d1e0f5] bg-white p-5">
              <h2 className="text-base font-semibold mb-3">Matters by Practice Area</h2>
              <div className="space-y-2 text-sm">
                {areaEntries.map(([area, count]) => (
                  <div key={area} className="flex items-center justify-between border-b border-[#eef4fc] pb-2">
                    <span className="font-medium">{area}</span>
                    <span className="text-[#1d4ed8] font-semibold">{count}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </FirmLayout>
  );
}
