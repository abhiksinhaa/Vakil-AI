'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import FirmLayout from './FirmLayout';
import { useApp } from '../../context/AppContext';
import { getIstDateKey } from '../../lib/plans';
import { supabase } from '../../lib/supabase';

type CalendarView = 'day' | 'week' | 'month' | 'list';

function addDaysIstKey(baseDateKey: string, deltaDays: number): string {
  const [y, m, d] = baseDateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export default function FirmHearingsPage() {
  const { activeFirm, hasFirmPermission } = useApp();
  const [view, setView] = useState<CalendarView>('list');
  const [anchorDate, setAnchorDate] = useState<string>(() => getIstDateKey());
  const [hearings, setHearings] = useState<any[]>([]);
  const [matters, setMatters] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Schedule form
  const [showCreate, setShowCreate] = useState(false);
  const [matterId, setMatterId] = useState('');
  const [hearingDate, setHearingDate] = useState(() => getIstDateKey());
  const [hearingTime, setHearingTime] = useState('10:30');
  const [courtName, setCourtName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [status, setStatus] = useState('confirmed');
  const [notes, setNotes] = useState('');

  const loadData = useCallback(async () => {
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
      const [hRes, mRes] = await Promise.all([
        fetch(`/api/firm/hearings?orgId=${encodeURIComponent(activeFirm.orgId)}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }),
        hasFirmPermission('matters.view')
          ? fetch(`/api/firm/matters?orgId=${encodeURIComponent(activeFirm.orgId)}`, {
              headers: { Authorization: `Bearer ${token}` },
              cache: 'no-store',
            })
          : Promise.resolve(null),
      ]);
      const hJson = await hRes.json().catch(() => ({}));
      if (!hRes.ok) throw new Error(hJson?.error || 'Could not load hearings.');
      setHearings(hJson.hearings ?? []);
      if (hJson.todayIst) setAnchorDate(hJson.todayIst);
      if (mRes?.ok) {
        const mJson = await mRes.json().catch(() => ({}));
        setMatters(mJson.matters ?? []);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load hearings.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId, hasFirmPermission]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const mutateHearing = async (body: Record<string, unknown>) => {
    setError(null);
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    const res = await fetch('/api/firm/hearings', {
      method: 'POST',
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
    await loadData();
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    await mutateHearing({
      action: 'create',
      matter_id: matterId || null,
      hearing_date: hearingDate,
      hearing_time: hearingTime,
      court_name: courtName,
      purpose,
      status,
      notes,
    });
    setPurpose('');
    setNotes('');
    setShowCreate(false);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hearings.filter((h) => {
      if (!q) return true;
      return `${h.matter_title || ''} ${h.court_name || ''} ${h.purpose || ''}`.toLowerCase().includes(q);
    });
  }, [hearings, search]);

  const weekEnd = addDaysIstKey(anchorDate, 6);
  const monthPrefix = anchorDate.slice(0, 7);

  const viewRows = useMemo(() => {
    if (view === 'day') return filtered.filter((h) => h.hearing_date === anchorDate);
    if (view === 'week') return filtered.filter((h) => h.hearing_date >= anchorDate && h.hearing_date <= weekEnd);
    if (view === 'month') return filtered.filter((h) => String(h.hearing_date || '').startsWith(monthPrefix));
    return filtered;
  }, [filtered, view, anchorDate, weekEnd, monthPrefix]);

  return (
    <FirmLayout
      title="Firm Hearings Calendar"
      subtitle="All dates calculated strictly in Asia/Kolkata (IST)"
      actions={
        hasFirmPermission('hearings.create') ? (
          <button
            type="button"
            onClick={() => setShowCreate((prev) => !prev)}
            className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white cursor-pointer"
          >
            {showCreate ? 'Close' : '+ Schedule Hearing'}
          </button>
        ) : null
      }
    >
      {error && (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {showCreate && (
        <form onSubmit={handleCreate} className="mb-6 rounded-xl border border-[#d1e0f5] bg-white p-5 space-y-4">
          <h2 className="text-base font-semibold">Schedule Hearing</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Matter</label>
              <select
                value={matterId}
                onChange={(e) => setMatterId(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="">Select Matter (optional)</option>
                {matters.map((m) => (
                  <option key={m.id} value={m.id}>{m.title}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Hearing Date (IST) *</label>
              <input
                type="date"
                required
                value={hearingDate}
                onChange={(e) => setHearingDate(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Time (IST)</label>
              <input
                type="time"
                value={hearingTime}
                onChange={(e) => setHearingTime(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Court / Forum</label>
              <input
                type="text"
                value={courtName}
                onChange={(e) => setCourtName(e.target.value)}
                placeholder="e.g. Delhi High Court, Courtroom 12"
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Hearing Purpose</label>
              <input
                type="text"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder="e.g. Final Arguments / Admission"
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="confirmed">Confirmed</option>
                <option value="tentative">Tentative</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs text-[#526b91] mb-1">Notes</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button type="submit" className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white cursor-pointer">
              Save Hearing
            </button>
          </div>
        </form>
      )}

      {/* Calendar Controls */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-[#d1e0f5] bg-white p-1">
          {(['day', 'week', 'month', 'list'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setView(mode)}
              className={`px-3 py-1 rounded text-xs font-medium capitalize cursor-pointer ${
                view === mode ? 'bg-[#1d4ed8] text-white' : 'text-[#526b91]'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {view !== 'list' && (
            <input
              type="date"
              value={anchorDate}
              onChange={(e) => setAnchorDate(e.target.value)}
              className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-1.5 text-xs"
            />
          )}
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search matter, court, purpose…"
            className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-1.5 text-sm"
          />
        </div>
      </div>

      <div className="rounded-xl border border-[#d1e0f5] bg-white divide-y divide-[#eef4fc]">
        {loading ? (
          <p className="p-5 text-sm text-[#526b91]">Loading hearings…</p>
        ) : viewRows.length === 0 ? (
          <p className="p-8 text-center text-sm text-[#526b91]">No hearings in this view.</p>
        ) : (
          viewRows.map((h) => (
            <div key={h.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
              <div>
                <p className="font-semibold text-[#142d57]">
                  {h.matter_title || h.purpose || 'Court Hearing'}
                </p>
                <p className="text-xs text-[#526b91]">
                  {h.hearing_date} {h.hearing_time ? `at ${h.hearing_time} IST` : ''} • {h.court_name || 'Court TBD'} {h.purpose ? `• ${h.purpose}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <span className="rounded-full px-2.5 py-0.5 bg-[#eff6ff] text-[#1d4ed8]">
                  {h.status}
                </span>
                {hasFirmPermission('hearings.edit') && h.status !== 'cancelled' && (
                  <button
                    type="button"
                    onClick={() => mutateHearing({ action: 'update', hearingId: h.id, status: 'cancelled' })}
                    className="text-amber-700 hover:underline cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </FirmLayout>
  );
}
