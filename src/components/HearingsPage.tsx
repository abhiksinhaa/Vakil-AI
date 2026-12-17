'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Navbar from './Navbar';
import { useApp } from '../context/AppContext';
import { authenticatedRecordRequest } from '../lib/recordApi';
import {
  HEARING_BUCKETS,
  formatIstDateLabel,
  formatTime12h,
  groupHearingsByIstDate,
} from '../lib/caseParsing';

interface HearingItem {
  id: string;
  caseId: string | null;
  matterId: string | null;
  matterTitle: string | null;
  caseTitle: string;
  caseTypeDisplay: string | null;
  caseNumberDisplay: string | null;
  courtDisplay: string | null;
  hearing_date: string;
  hearing_time: string | null;
  notes: string | null;
  status: 'tentative' | 'confirmed' | 'completed';
}

const NOTICE_DISMISSED_KEY = 'draftee_hearings_record_notice_dismissed';

export default function HearingsPage() {
  const { session } = useApp();
  const [hearings, setHearings] = useState<HearingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'tentative' | 'confirmed'>('all');
  const [showNotice, setShowNotice] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [rescheduleTarget, setRescheduleTarget] = useState<HearingItem | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('');

  const [noteTarget, setNoteTarget] = useState<HearingItem | null>(null);
  const [noteText, setNoteText] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.localStorage.getItem(NOTICE_DISMISSED_KEY) !== '1') {
      setShowNotice(true);
    }
  }, []);

  const dismissNotice = () => {
    setShowNotice(false);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(NOTICE_DISMISSED_KEY, '1');
    }
  };

  const fetchHearings = useCallback(async () => {
    if (!session?.user?.id) return;
    setLoading(true);
    setError(null);
    try {
      const data = await authenticatedRecordRequest('/api/hearings', { cache: 'no-store' });
      setHearings((data.hearings || []) as HearingItem[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load hearings.');
    } finally {
      setLoading(false);
    }
  }, [session?.user?.id]);

  useEffect(() => {
    void fetchHearings();
  }, [fetchHearings]);

  const filteredHearings = useMemo(() => {
    return hearings.filter((item) => {
      if (statusFilter === 'all') return item.status !== 'completed';
      return item.status === statusFilter;
    });
  }, [hearings, statusFilter]);

  const grouped = useMemo(
    () => groupHearingsByIstDate(filteredHearings),
    [filteredHearings],
  );

  const handleToggleConfirm = async (item: HearingItem) => {
    setBusyId(item.id);
    setActionError(null);
    const nextStatus = item.status === 'confirmed' ? 'tentative' : 'confirmed';
    try {
      await authenticatedRecordRequest(`/api/hearings/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await fetchHearings();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update hearing status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveReschedule = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!rescheduleTarget || !rescheduleDate) return;
    setBusyId(rescheduleTarget.id);
    setActionError(null);
    try {
      await authenticatedRecordRequest(`/api/hearings/${encodeURIComponent(rescheduleTarget.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          hearing_date: rescheduleDate,
          hearing_time: rescheduleTime || null,
        }),
      });
      setRescheduleTarget(null);
      await fetchHearings();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to reschedule hearing.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveNote = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!noteTarget) return;
    setBusyId(noteTarget.id);
    setActionError(null);
    try {
      await authenticatedRecordRequest(`/api/hearings/${encodeURIComponent(noteTarget.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ notes: noteText }),
      });
      setNoteTarget(null);
      await fetchHearings();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save note.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="min-h-screen bg-navy pb-24">
      <Navbar />

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <header className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-cream">
              Hearings
            </h1>
            <p className="text-xs sm:text-sm text-cream/65 mt-0.5">
              All dates and times shown in IST.
            </p>
          </div>
          <Link
            href="/hearings/new"
            className="btn-primary keep-action-box text-sm"
          >
            + Add Case
          </Link>
        </header>

        {showNotice && (
          <div
            role="note"
            className="mb-5 flex items-start justify-between gap-3 border-y border-border py-3 text-xs sm:text-sm text-cream/80"
          >
            <p>
              Dates on this page are entered by you. Confirm each hearing date against the court&apos;s official record.
            </p>
            <button
              type="button"
              onClick={dismissNotice}
              aria-label="Dismiss official record notice"
              className="shrink-0 text-xs font-medium text-gold hover:underline"
            >
              Got it
            </button>
          </div>
        )}

        <div className="flex border-b border-border mb-5 overflow-x-auto hide-scrollbar" role="tablist" aria-label="Hearing status filter">
          {[
            { key: 'all', label: 'All' },
            { key: 'tentative', label: 'Tentative' },
            { key: 'confirmed', label: 'Confirmed' },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={statusFilter === tab.key}
              onClick={() => setStatusFilter(tab.key as 'all' | 'tentative' | 'confirmed')}
              className={`px-4 py-2.5 text-sm font-medium whitespace-nowrap transition-colors border-b-2 ${
                statusFilter === tab.key
                  ? 'border-gold text-gold'
                  : 'border-transparent text-cream/60 hover:text-cream'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {actionError && (
          <div role="alert" className="mb-4 border-b border-red-300 py-2 text-sm text-red-700">
            {actionError}
          </div>
        )}

        {loading ? (
          <div className="py-12 text-center text-sm text-cream/60" role="status">
            Loading hearings...
          </div>
        ) : error ? (
          <div role="alert" className="py-12 text-center">
            <p className="text-sm text-red-700 mb-4">{error}</p>
            <button
              type="button"
              onClick={() => void fetchHearings()}
              className="btn-primary keep-action-box text-sm"
            >
              Retry
            </button>
          </div>
        ) : filteredHearings.length === 0 ? (
          <div className="py-14 text-center border-b border-border">
            <p className="text-base font-medium text-cream mb-1">
              {statusFilter === 'all'
                ? 'No hearings scheduled yet'
                : `No ${statusFilter} hearings`}
            </p>
            <p className="text-sm text-cream/65 mb-6">
              Add a case with its next hearing date to track your court calendar here.
            </p>
            <Link
              href="/hearings/new"
              className="btn-primary keep-action-box inline-flex text-sm"
            >
              Add your first case
            </Link>
          </div>
        ) : (
          <div className="space-y-7">
            {HEARING_BUCKETS.map((bucket) => {
              const rows = grouped[bucket];
              if (rows.length === 0) return null;

              return (
                <section key={bucket} aria-labelledby={`bucket-${bucket.toLowerCase().replace(/\s+/g, '-')}`}>
                  <div className="flex items-baseline justify-between border-b border-border pb-2 mb-1">
                    <h2
                      id={`bucket-${bucket.toLowerCase().replace(/\s+/g, '-')}`}
                      className={`text-xs font-bold uppercase tracking-wider ${
                        bucket === 'Overdue' ? 'text-red-700' : 'text-gold'
                      }`}
                    >
                      {bucket}
                    </h2>
                    <span className="text-xs text-cream/60">{rows.length}</span>
                  </div>

                  <ul className="divide-y divide-border">
                    {rows.map((item) => {
                      const timeLabel = formatTime12h(item.hearing_time);
                      const typeAndNumber = [item.caseTypeDisplay, item.caseNumberDisplay]
                        .filter(Boolean)
                        .join(' ');
                      const isBusy = busyId === item.id;

                      return (
                        <li key={item.id} className="py-3.5">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <h3 className="text-sm sm:text-base font-semibold text-cream break-words">
                                {item.caseTitle}
                              </h3>
                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-cream/70">
                                {typeAndNumber && <span className="font-medium text-cream/90">{typeAndNumber}</span>}
                                {item.courtDisplay && <span>{item.courtDisplay}</span>}
                                <span>{formatIstDateLabel(item.hearing_date)}</span>
                                {timeLabel && <span>{timeLabel}</span>}
                              </div>
                              {item.notes && (
                                <p className="mt-1.5 text-xs text-cream/70 whitespace-pre-wrap break-words">
                                  {item.notes}
                                </p>
                              )}
                            </div>

                            <span
                              className={`keep-box shrink-0 px-2 py-0.5 text-[11px] font-semibold rounded-md ${
                                item.status === 'confirmed'
                                  ? 'border-gold text-gold'
                                  : 'border-border text-cream/75'
                              }`}
                            >
                              {item.status === 'confirmed' ? 'Confirmed' : 'Tentative'}
                            </span>
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleConfirm(item)}
                              className="font-semibold text-gold hover:underline disabled:opacity-50"
                            >
                              {item.status === 'confirmed' ? 'Mark tentative' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setRescheduleTarget(item);
                                setRescheduleDate(item.hearing_date);
                                setRescheduleTime(item.hearing_time ? item.hearing_time.slice(0, 5) : '');
                              }}
                              className="font-medium text-cream/80 hover:text-gold disabled:opacity-50"
                            >
                              Reschedule
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setNoteTarget(item);
                                setNoteText(item.notes || '');
                              }}
                              className="font-medium text-cream/80 hover:text-gold disabled:opacity-50"
                            >
                              {item.notes ? 'Edit note' : 'Add note'}
                            </button>
                            {item.matterId && (
                              <Link
                                href={`/matters/${item.matterId}`}
                                className="font-medium text-cream/80 hover:text-gold"
                              >
                                Open matter
                              </Link>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </main>

      {rescheduleTarget && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-[#142d57]/45 p-4"
          onClick={() => setRescheduleTarget(null)}
          role="presentation"
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="reschedule-hearing-title"
            onSubmit={handleSaveReschedule}
            onClick={(event) => event.stopPropagation()}
            className="keep-box w-full max-w-md bg-white border border-border rounded-md p-5 space-y-4"
          >
            <h2 id="reschedule-hearing-title" className="text-lg font-semibold text-cream">
              Reschedule hearing
            </h2>
            <p className="text-xs text-cream/70">{rescheduleTarget.caseTitle}</p>
            <div>
              <label htmlFor="reschedule-date">Next hearing date (IST) *</label>
              <input
                id="reschedule-date"
                type="date"
                required
                value={rescheduleDate}
                onChange={(event) => setRescheduleDate(event.target.value)}
                className="[color-scheme:light]"
              />
            </div>
            <div>
              <label htmlFor="reschedule-time">Time (IST, optional)</label>
              <input
                id="reschedule-time"
                type="time"
                value={rescheduleTime}
                onChange={(event) => setRescheduleTime(event.target.value)}
                className="[color-scheme:light]"
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === rescheduleTarget.id}
                className="btn-primary keep-action-box"
              >
                {busyId === rescheduleTarget.id ? 'Saving...' : 'Save date'}
              </button>
            </div>
          </form>
        </div>
      )}

      {noteTarget && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-[#142d57]/45 p-4"
          onClick={() => setNoteTarget(null)}
          role="presentation"
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="hearing-note-title"
            onSubmit={handleSaveNote}
            onClick={(event) => event.stopPropagation()}
            className="keep-box w-full max-w-md bg-white border border-border rounded-md p-5 space-y-4"
          >
            <h2 id="hearing-note-title" className="text-lg font-semibold text-cream">
              Hearing note
            </h2>
            <p className="text-xs text-cream/70">{noteTarget.caseTitle}</p>
            <div>
              <label htmlFor="hearing-note-text">Notes</label>
              <textarea
                id="hearing-note-text"
                rows={4}
                value={noteText}
                onChange={(event) => setNoteText(event.target.value)}
                placeholder="Stage, courtroom, or preparation notes..."
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setNoteTarget(null)}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === noteTarget.id}
                className="btn-primary keep-action-box"
              >
                {busyId === noteTarget.id ? 'Saving...' : 'Save note'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
