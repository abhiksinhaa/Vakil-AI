'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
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
  const searchParams = useSearchParams();
  const canCreate = hasFirmPermission('hearings.create');
  const formRef = useRef<HTMLFormElement | null>(null);
  const autoOpenedRef = useRef(false);

  const [view, setView] = useState<CalendarView>('list');
  const [anchorDate, setAnchorDate] = useState<string>(() => getIstDateKey());
  const [hearings, setHearings] = useState<any[]>([]);
  const [matters, setMatters] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Schedule form
  const [showCreate, setShowCreate] = useState(false);
  const [matterId, setMatterId] = useState('');
  const [hearingDate, setHearingDate] = useState(() => getIstDateKey());
  const [hearingTime, setHearingTime] = useState('10:30');
  const [courtName, setCourtName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [status, setStatus] = useState('confirmed');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (autoOpenedRef.current) return;
    if (searchParams.get('new') === '1' && canCreate) {
      autoOpenedRef.current = true;
      setShowCreate(true);
    }
  }, [searchParams, canCreate]);

  useEffect(() => {
    if (showCreate) {
      window.setTimeout(() => {
        formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
  }, [showCreate]);

  // Load matters once per org when permitted.
  useEffect(() => {
    if (!activeFirm?.orgId || !hasFirmPermission('matters.view')) return;
    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (!token) return;
        const mRes = await fetch(
          `/api/firm/matters?orgId=${encodeURIComponent(activeFirm.orgId)}`,
          { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
        );
        if (mRes.ok && !cancelled) {
          const mJson = await mRes.json().catch(() => ({}));
          setMatters(mJson.matters ?? []);
        }
      } catch {
        // Non-blocking: hearing can still be scheduled without a linked matter.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeFirm?.orgId, hasFirmPermission]);

  const loadHearings = useCallback(async () => {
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
      const hRes = await fetch(
        `/api/firm/hearings?orgId=${encodeURIComponent(activeFirm.orgId)}`,
        { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
      );
      const hJson = await hRes.json().catch(() => ({}));
      if (!hRes.ok) throw new Error(hJson?.error || 'Could not load hearings.');
      setHearings(hJson.hearings ?? []);
      if (hJson.todayIst) setAnchorDate(hJson.todayIst);
    } catch (err: any) {
      setError(err?.message || 'Unable to load hearings.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId]);

  useEffect(() => {
    void loadHearings();
  }, [loadHearings]);

  const mutateHearing = async (body: Record<string, unknown>): Promise<boolean> => {
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired. Please sign in again.');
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
        setError(payload?.error || 'Could not save hearing.');
        return false;
      }
      await loadHearings();
      return true;
    } catch (err: any) {
      setError(err?.message || 'Unable to save hearing.');
      return false;
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(hearingDate)) {
      setError('Please select a valid hearing date.');
      return;
    }
    setSaving(true);
    setSuccessMsg(null);
    try {
      const ok = await mutateHearing({
        action: 'create',
        matter_id: matterId || null,
        hearing_date: hearingDate,
        hearing_time: hearingTime,
        court_name: courtName.trim(),
        purpose: purpose.trim(),
        status,
        notes: notes.trim(),
      });
      if (!ok) return;
      setCourtName('');
      setPurpose('');
      setNotes('');
      setShowCreate(false);
      setSuccessMsg(`Hearing scheduled for ${hearingDate}${hearingTime ? ` at ${hearingTime} IST` : ''}.`);
    } finally {
      setSaving(false);
    }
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
        canCreate ? (
          <button
            type="button"
            onClick={() => {
              setError(null);
              setSuccessMsg(null);
              setShowCreate((prev) => !prev);
            }}
            className="keep-action-box w-full sm:w-auto min-h-[44px] rounded-lg bg-[#1d4ed8] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af] cursor-pointer"
          >
            {showCreate ? 'Close Form' : '+ Schedule Hearing'}
          </button>
        ) : null
      }
    >
      {successMsg && (
        <div role="status" className="mb-4 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {successMsg}
        </div>
      )}

      {error && (
        <div role="alert" className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {showCreate && canCreate && (
        <form
          ref={formRef}
          onSubmit={handleCreate}
          className="mb-6 rounded-xl border border-[#d1e0f5] bg-white p-4 sm:p-5 space-y-4 scroll-mt-20"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#142d57]">Schedule Hearing</h2>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="text-xs font-medium text-[#526b91] hover:text-[#142d57] cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="firm-hearing-matter" className="block text-xs font-medium text-[#526b91] mb-1">
                Matter
              </label>
              <select
                id="firm-hearing-matter"
                value={matterId}
                onChange={(e) => setMatterId(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm bg-white"
              >
                <option value="">Select Matter (optional)</option>
                {matters.map((m) => (
                  <option key={m.id} value={m.id}>{m.title}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="firm-hearing-date" className="block text-xs font-medium text-[#526b91] mb-1">
                Hearing Date (IST) *
              </label>
              <input
                id="firm-hearing-date"
                type="date"
                required
                value={hearingDate}
                onChange={(e) => setHearingDate(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm bg-white"
              />
            </div>
            <div>
              <label htmlFor="firm-hearing-time" className="block text-xs font-medium text-[#526b91] mb-1">
                Time (IST)
              </label>
              <input
                id="firm-hearing-time"
                type="time"
                value={hearingTime}
                onChange={(e) => setHearingTime(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm bg-white"
              />
            </div>
            <div>
              <label htmlFor="firm-hearing-court" className="block text-xs font-medium text-[#526b91] mb-1">
                Court / Forum
              </label>
              <input
                id="firm-hearing-court"
                type="text"
                value={courtName}
                onChange={(e) => setCourtName(e.target.value)}
                placeholder="e.g. Delhi High Court, Courtroom 12"
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="firm-hearing-purpose" className="block text-xs font-medium text-[#526b91] mb-1">
                Hearing Purpose
              </label>
              <input
                id="firm-hearing-purpose"
                type="text"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder="e.g. Final Arguments / Admission"
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="firm-hearing-status" className="block text-xs font-medium text-[#526b91] mb-1">
                Status
              </label>
              <select
                id="firm-hearing-status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm bg-white"
              >
                <option value="confirmed">Confirmed</option>
                <option value="tentative">Tentative</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="firm-hearing-notes" className="block text-xs font-medium text-[#526b91] mb-1">
                Notes
              </label>
              <input
                id="firm-hearing-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
          </div>

          <div className="sticky bottom-0 -mx-4 -mb-4 sm:static sm:m-0 bg-white border-t border-[#e5eefb] px-4 py-3 sm:px-0 sm:pb-0 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="w-full sm:w-auto min-h-[44px] rounded-lg border border-[#d1e0f5] bg-white px-4 py-2 text-sm font-medium text-[#142d57] hover:bg-[#f8fbff] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="keep-action-box w-full sm:w-auto min-h-[44px] rounded-lg bg-[#1d4ed8] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af] cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Scheduling…' : 'Schedule Hearing'}
            </button>
          </div>
        </form>
      )}

      {/* Calendar Controls */}
      <div className="mb-4 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-[#d1e0f5] bg-white p-1 w-full sm:w-auto">
          {(['day', 'week', 'month', 'list'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setView(mode)}
              className={`flex-1 sm:flex-none px-3 py-1.5 min-h-[36px] rounded text-xs font-medium capitalize cursor-pointer ${
                view === mode ? 'bg-[#1d4ed8] text-white' : 'text-[#526b91] hover:text-[#142d57]'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
          {view !== 'list' && (
            <input
              type="date"
              value={anchorDate}
              onChange={(e) => setAnchorDate(e.target.value)}
              className="min-h-[44px] sm:min-h-[38px] rounded-lg border border-[#d1e0f5] bg-white px-3 py-1.5 text-sm sm:text-xs"
            />
          )}
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search matter, court, purpose…"
            className="w-full sm:w-64 min-h-[44px] sm:min-h-[38px] rounded-lg border border-[#d1e0f5] bg-white px-3 py-1.5 text-base sm:text-sm"
          />
        </div>
      </div>

      <div className="rounded-xl border border-[#d1e0f5] bg-white divide-y divide-[#eef4fc]">
        {loading ? (
          <div className="p-5 space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-14 rounded-lg bg-[#f1f5f9] animate-pulse" />
            ))}
          </div>
        ) : viewRows.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-[#526b91]">No hearings in this view.</p>
            {canCreate && !showCreate && (
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="keep-action-box inline-flex items-center justify-center min-h-[44px] rounded-lg bg-[#1d4ed8] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af] cursor-pointer"
              >
                + Schedule Hearing
              </button>
            )}
          </div>
        ) : (
          viewRows.map((h) => (
            <div key={h.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-sm">
              <div className="min-w-0">
                <p className="font-semibold text-[#142d57] break-words">
                  {h.matter_title || h.purpose || 'Court Hearing'}
                </p>
                <p className="text-xs text-[#526b91] break-words mt-0.5">
                  {h.hearing_date} {h.hearing_time ? `at ${h.hearing_time} IST` : ''} • {h.court_name || 'Court TBD'} {h.purpose ? `• ${h.purpose}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs shrink-0">
                <span className="rounded-full px-2.5 py-0.5 bg-[#eff6ff] text-[#1d4ed8]">
                  {h.status}
                </span>
                {hasFirmPermission('hearings.edit') && h.status !== 'cancelled' && (
                  <button
                    type="button"
                    onClick={() => void mutateHearing({ action: 'update', hearingId: h.id, status: 'cancelled' })}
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
