'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Navbar from './Navbar';
import CaseTypePicker from './CaseTypePicker';
import { useApp } from '../context/AppContext';
import { supabase } from '../lib/supabase';
import { authenticatedRecordRequest } from '../lib/recordApi';
import { INDIAN_STATES_AND_UTS } from '../data/indianStates';
import { parseCaseReference } from '../lib/caseParsing';
import {
  COURT_CATEGORIES,
  getCaseDataProvider,
  type CourtCategory,
  type HearingEntryStatus,
} from '../lib/caseDataProvider';
import type { Matter } from '../lib/types';

export default function AddCasePage() {
  const router = useRouter();
  const { session } = useApp();

  const [matters, setMatters] = useState<Matter[]>([]);
  const [quickRef, setQuickRef] = useState('');

  const [courtCategory, setCourtCategory] = useState<CourtCategory>('District Court');
  const [state, setState] = useState('');
  const [caseTypeCode, setCaseTypeCode] = useState('');
  const [caseTypeCustom, setCaseTypeCustom] = useState('');
  const [caseNumber, setCaseNumber] = useState('');
  const [caseYear, setCaseYear] = useState('');
  const [cnr, setCnr] = useState('');
  const [petitionerName, setPetitionerName] = useState('');
  const [respondentName, setRespondentName] = useState('');
  const [matterId, setMatterId] = useState('');
  const [nextHearingDate, setNextHearingDate] = useState('');
  const [nextHearingTime, setNextHearingTime] = useState('');
  const [status, setStatus] = useState<HearingEntryStatus>('tentative');
  const [notes, setNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session?.user?.id) return;
    supabase
      .from('matters')
      .select('id, title')
      .eq('user_id', session.user.id)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        if (data) setMatters(data as Matter[]);
      });
  }, [session?.user?.id]);

  const applyCombinedReference = (raw: string) => {
    const parsed = parseCaseReference(raw);
    if (parsed.caseTypeCode) {
      setCaseTypeCode(parsed.caseTypeCode);
    }
    if (parsed.caseNumber) {
      setCaseNumber(parsed.caseNumber);
    }
    if (parsed.caseYear) {
      setCaseYear(parsed.caseYear);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (!caseTypeCode) {
      setError('Please select a case type.');
      return;
    }
    if (caseTypeCode === 'OTHER' && !caseTypeCustom.trim()) {
      setError('Please enter the custom case type.');
      return;
    }

    setSaving(true);
    try {
      const provider = getCaseDataProvider();
      const prepared = await provider.prepareCase({
        courtCategory,
        state: courtCategory === 'Supreme Court' ? null : state || null,
        caseTypeCode,
        caseTypeCustom: caseTypeCode === 'OTHER' ? caseTypeCustom.trim() : null,
        caseNumber: caseNumber.trim(),
        caseYear: caseYear.trim() ? Number(caseYear.trim()) : null,
        cnr: cnr.trim() || null,
        petitionerName: petitionerName.trim(),
        respondentName: respondentName.trim(),
        matterId: matterId || null,
        nextHearingDate: nextHearingDate || null,
        nextHearingTime: nextHearingTime || null,
        status,
        notes: notes.trim() || null,
      });

      await authenticatedRecordRequest('/api/cases', {
        method: 'POST',
        body: JSON.stringify({
          provider: prepared.provider,
          ...prepared.payload,
        }),
      });

      router.push('/hearings');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save case.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-navy pb-24">
      <Navbar />

      <main className="max-w-2xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <header className="mb-6">
          <Link href="/hearings" className="text-xs font-medium text-gold hover:underline">
            ← Back to Hearings
          </Link>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-cream mt-2">
            Add Case
          </h1>
          <p className="text-xs sm:text-sm text-cream/65 mt-1">
            Enter your case and hearing details manually. Dates should be checked against the court&apos;s official record.
          </p>
        </header>

        {error && (
          <div role="alert" className="mb-5 border-b border-red-300 py-2.5 text-sm text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="border-b border-border pb-4">
            <label htmlFor="quick-case-ref">Quick fill from case number (optional)</label>
            <div className="flex gap-2">
              <input
                id="quick-case-ref"
                type="text"
                value={quickRef}
                placeholder="e.g. CS 531/2026"
                onChange={(event) => {
                  const val = event.target.value;
                  setQuickRef(val);
                  if (/\s+\d+\s*(?:\/|-)\s*\d{4}$/.test(val.trim())) {
                    applyCombinedReference(val);
                  }
                }}
                onBlur={() => {
                  if (quickRef.trim()) applyCombinedReference(quickRef);
                }}
              />
              <button
                type="button"
                onClick={() => applyCombinedReference(quickRef)}
                className="keep-box shrink-0 px-3 py-2 text-xs font-semibold text-gold border border-border rounded-md hover:border-gold"
              >
                Split
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="court-category">Court *</label>
              <select
                id="court-category"
                value={courtCategory}
                onChange={(event) => setCourtCategory(event.target.value as CourtCategory)}
              >
                {COURT_CATEGORIES.map((court) => (
                  <option key={court} value={court}>
                    {court}
                  </option>
                ))}
              </select>
            </div>

            {courtCategory !== 'Supreme Court' && (
              <div>
                <label htmlFor="court-state">State / Union Territory</label>
                <select
                  id="court-state"
                  value={state}
                  onChange={(event) => setState(event.target.value)}
                >
                  <option value="">Select state or UT</option>
                  {INDIAN_STATES_AND_UTS.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div>
            <label htmlFor="case-type-picker">Case type *</label>
            <CaseTypePicker
              id="case-type-picker"
              value={caseTypeCode}
              onChange={setCaseTypeCode}
              required
            />
          </div>

          {caseTypeCode === 'OTHER' && (
            <div>
              <label htmlFor="case-type-custom">Specify case type *</label>
              <input
                id="case-type-custom"
                type="text"
                required
                value={caseTypeCustom}
                onChange={(event) => setCaseTypeCustom(event.target.value)}
                placeholder="Enter case type"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="case-number">Case number *</label>
              <input
                id="case-number"
                type="text"
                required
                value={caseNumber}
                onChange={(event) => setCaseNumber(event.target.value)}
                onBlur={() => {
                  if (!caseYear && /^[A-Za-z][A-Za-z0-9_()/. -]*\s+\d+\s*(?:\/|-)\s*\d{4}$/.test(caseNumber.trim())) {
                    applyCombinedReference(caseNumber);
                  }
                }}
                placeholder="e.g. 531"
              />
            </div>

            <div>
              <label htmlFor="case-year">Year</label>
              <input
                id="case-year"
                type="number"
                min={1900}
                max={2100}
                value={caseYear}
                onChange={(event) => setCaseYear(event.target.value)}
                placeholder="e.g. 2026"
              />
            </div>
          </div>

          <div>
            <label htmlFor="case-cnr">CNR (optional)</label>
            <input
              id="case-cnr"
              type="text"
              value={cnr}
              onChange={(event) => setCnr(event.target.value)}
              placeholder="Optional 16-character or court number"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="petitioner-name">Petitioner / Plaintiff *</label>
              <input
                id="petitioner-name"
                type="text"
                required
                value={petitionerName}
                onChange={(event) => setPetitionerName(event.target.value)}
                placeholder="Party 1"
              />
            </div>

            <div>
              <label htmlFor="respondent-name">Respondent / Defendant *</label>
              <input
                id="respondent-name"
                type="text"
                required
                value={respondentName}
                onChange={(event) => setRespondentName(event.target.value)}
                placeholder="Party 2"
              />
            </div>
          </div>

          <div>
            <label htmlFor="linked-matter">Link to existing matter (optional)</label>
            <select
              id="linked-matter"
              value={matterId}
              onChange={(event) => setMatterId(event.target.value)}
            >
              <option value="">No linked matter</option>
              {matters.map((matter) => (
                <option key={matter.id} value={matter.id}>
                  {matter.title}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-border pt-4">
            <div>
              <label htmlFor="next-hearing-date">Next hearing date (IST)</label>
              <input
                id="next-hearing-date"
                type="date"
                value={nextHearingDate}
                onChange={(event) => setNextHearingDate(event.target.value)}
                className="[color-scheme:light]"
              />
            </div>

            <div>
              <label htmlFor="next-hearing-time">Time (IST)</label>
              <input
                id="next-hearing-time"
                type="time"
                value={nextHearingTime}
                onChange={(event) => setNextHearingTime(event.target.value)}
                className="[color-scheme:light]"
              />
            </div>

            <div>
              <label htmlFor="hearing-status">Status</label>
              <select
                id="hearing-status"
                value={status}
                onChange={(event) => setStatus(event.target.value as HearingEntryStatus)}
              >
                <option value="tentative">Tentative</option>
                <option value="confirmed">Confirmed</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="hearing-notes">Notes (optional)</label>
            <textarea
              id="hearing-notes"
              rows={3}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Stage of proceedings, courtroom, or brief reminders..."
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <Link href="/hearings" className="btn-secondary">
              Cancel
            </Link>
            <button
              type="submit"
              disabled={saving}
              className="btn-primary keep-action-box"
            >
              {saving ? 'Saving...' : 'Save Case'}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
