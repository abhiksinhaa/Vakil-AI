'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import FirmLayout from './FirmLayout';
import { INDIAN_STATES_AND_UTS } from '../../data/indianStates';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

const PRACTICE_AREAS = [
  'Civil', 'Criminal', 'Corporate', 'Family', 'Property', 'Tax',
  'Consumer', 'Labour', 'Constitutional', 'Intellectual Property', 'Other',
];

const MATTER_STATUSES = ['new', 'active', 'pending', 'on_hold', 'closed', 'archived'];

export default function FirmMattersPage() {
  const { activeFirm, hasFirmPermission } = useApp();
  const searchParams = useSearchParams();
  const canCreate = hasFirmPermission('matters.create');
  const formRef = useRef<HTMLFormElement | null>(null);
  const autoOpenedRef = useRef(false);

  const [matters, setMatters] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [areaFilter, setAreaFilter] = useState('');

  // Create form
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [clientId, setClientId] = useState('');
  const [oppositeParty, setOppositeParty] = useState('');
  const [practiceArea, setPracticeArea] = useState('Civil');
  const [caseType, setCaseType] = useState('');
  const [courtName, setCourtName] = useState('');
  const [stateVal, setStateVal] = useState('Delhi');
  const [district, setDistrict] = useState('');
  const [caseNumber, setCaseNumber] = useState('');
  const [cnrNumber, setCnrNumber] = useState('');
  const [accessScope, setAccessScope] = useState<'all_firm' | 'assigned_only' | 'restricted'>('all_firm');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search), 250);
    return () => window.clearTimeout(t);
  }, [search]);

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

  // Load active clients once per org instead of refetching on every search/filter keystroke.
  useEffect(() => {
    if (!activeFirm?.orgId) return;
    let cancelled = false;
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (!token) return;
        const cRes = await fetch(
          `/api/firm/clients?orgId=${encodeURIComponent(activeFirm.orgId)}&status=active`,
          { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
        );
        if (cRes.ok && !cancelled) {
          const cJson = await cRes.json().catch(() => ({}));
          setClients(cJson.clients ?? []);
        }
      } catch {
        // Non-blocking: matter creation still works without linking a client.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeFirm?.orgId]);

  const loadMatters = useCallback(async () => {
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
      if (debouncedSearch.trim()) params.set('q', debouncedSearch.trim());
      if (statusFilter) params.set('status', statusFilter);
      if (areaFilter) params.set('practiceArea', areaFilter);

      const mRes = await fetch(`/api/firm/matters?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const mJson = await mRes.json().catch(() => ({}));
      if (!mRes.ok) throw new Error(mJson?.error || 'Could not load matters.');
      setMatters(mJson.matters ?? []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load matters.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId, debouncedSearch, statusFilter, areaFilter]);

  useEffect(() => {
    void loadMatters();
  }, [loadMatters]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Please enter a matter title.');
      return;
    }
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired. Please sign in again.');
      const res = await fetch('/api/firm/matters', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          orgId: activeFirm?.orgId,
          title: trimmedTitle,
          client_id: clientId || null,
          opposite_party: oppositeParty.trim(),
          practice_area: practiceArea,
          case_type: caseType.trim(),
          court_name: courtName.trim(),
          state: stateVal,
          district: district.trim(),
          case_number: caseNumber.trim(),
          cnr_number: cnrNumber.trim(),
          access_scope: accessScope,
          description: description.trim(),
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Could not create matter.');
      setTitle('');
      setOppositeParty('');
      setCaseNumber('');
      setCnrNumber('');
      setDescription('');
      setShowCreate(false);
      setSuccessMsg(`Matter "${payload?.matter?.title || trimmedTitle}" created successfully.`);
      await loadMatters();
    } catch (err: any) {
      setError(err?.message || 'Unable to create matter.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <FirmLayout
      title="Firm Matters & Cases"
      subtitle="Permission-isolated matters, assigned teams, ethical walls, and linked records"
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
            {showCreate ? 'Close Form' : '+ Create Matter'}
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
            <h2 className="text-base font-semibold text-[#142d57]">Create Firm Matter</h2>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="text-xs font-medium text-[#526b91] hover:text-[#142d57] cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="firm-matter-title" className="block text-xs font-medium text-[#526b91] mb-1">
                Matter Title *
              </label>
              <input
                id="firm-matter-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Acme Pvt Ltd v. State & Ors."
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="firm-matter-client" className="block text-xs font-medium text-[#526b91] mb-1">
                Client
              </label>
              <select
                id="firm-matter-client"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm bg-white"
              >
                <option value="">Select client (optional)</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>{c.full_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="firm-matter-opposite" className="block text-xs font-medium text-[#526b91] mb-1">
                Opposite Party
              </label>
              <input
                id="firm-matter-opposite"
                type="text"
                value={oppositeParty}
                onChange={(e) => setOppositeParty(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="firm-matter-area" className="block text-xs font-medium text-[#526b91] mb-1">
                Practice Area
              </label>
              <select
                id="firm-matter-area"
                value={practiceArea}
                onChange={(e) => setPracticeArea(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm bg-white"
              >
                {PRACTICE_AREAS.map((area) => (
                  <option key={area} value={area}>{area}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="firm-matter-casetype" className="block text-xs font-medium text-[#526b91] mb-1">
                Case Type (e.g. CS / WP_C)
              </label>
              <input
                id="firm-matter-casetype"
                type="text"
                value={caseType}
                onChange={(e) => setCaseType(e.target.value)}
                placeholder="e.g. Writ Petition (Civil)"
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="firm-matter-court" className="block text-xs font-medium text-[#526b91] mb-1">
                Court / Tribunal / Forum
              </label>
              <input
                id="firm-matter-court"
                type="text"
                value={courtName}
                onChange={(e) => setCourtName(e.target.value)}
                placeholder="e.g. High Court of Delhi"
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="firm-matter-state" className="block text-xs font-medium text-[#526b91] mb-1">
                State / UT
              </label>
              <select
                id="firm-matter-state"
                value={stateVal}
                onChange={(e) => setStateVal(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm bg-white"
              >
                {INDIAN_STATES_AND_UTS.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="firm-matter-district" className="block text-xs font-medium text-[#526b91] mb-1">
                District
              </label>
              <input
                id="firm-matter-district"
                type="text"
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="firm-matter-caseno" className="block text-xs font-medium text-[#526b91] mb-1">
                Case Number
              </label>
              <input
                id="firm-matter-caseno"
                type="text"
                value={caseNumber}
                onChange={(e) => setCaseNumber(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="firm-matter-cnr" className="block text-xs font-medium text-[#526b91] mb-1">
                CNR Number (optional)
              </label>
              <input
                id="firm-matter-cnr"
                type="text"
                value={cnrNumber}
                onChange={(e) => setCnrNumber(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="firm-matter-scope" className="block text-xs font-medium text-[#526b91] mb-1">
                Visibility Scope
              </label>
              <select
                id="firm-matter-scope"
                value={accessScope}
                onChange={(e) => setAccessScope(e.target.value as 'all_firm' | 'assigned_only' | 'restricted')}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm bg-white"
              >
                <option value="all_firm">All Firm Members</option>
                <option value="assigned_only">Assigned Team Only</option>
                <option value="restricted">Restricted Matter Group</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="firm-matter-summary" className="block text-xs font-medium text-[#526b91] mb-1">
                Matter Summary
              </label>
              <textarea
                id="firm-matter-summary"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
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
              {saving ? 'Creating Matter…' : 'Create Matter'}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filter */}
      <div className="mb-4 grid grid-cols-1 sm:flex sm:flex-wrap gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search matter title, client, case number…"
          className="w-full sm:flex-1 sm:min-w-[220px] min-h-[44px] rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-base sm:text-sm"
        />
        <div className="grid grid-cols-2 sm:flex gap-3">
          <select
            value={areaFilter}
            onChange={(e) => setAreaFilter(e.target.value)}
            className="min-h-[44px] rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
          >
            <option value="">All Practice Areas</option>
            {PRACTICE_AREAS.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[44px] rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
          >
            <option value="">All Status</option>
            {MATTER_STATUSES.map((s) => (
              <option key={s} value={s}>{s.replace('_', ' ')}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Matters List */}
      <div className="rounded-xl border border-[#d1e0f5] bg-white overflow-hidden">
        {loading ? (
          <div className="p-5 space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-14 rounded-lg bg-[#f1f5f9] animate-pulse" />
            ))}
          </div>
        ) : matters.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-[#526b91]">No accessible matters match your filters.</p>
            {canCreate && !showCreate && (
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="keep-action-box inline-flex items-center justify-center min-h-[44px] rounded-lg bg-[#1d4ed8] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af] cursor-pointer"
              >
                + Create Matter
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile cards */}
            <div className="sm:hidden divide-y divide-[#eef4fc]">
              {matters.map((m) => (
                <div key={m.id} className="p-4 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/firm/matters/${m.id}`} className="font-semibold text-[#1d4ed8] hover:underline break-words min-w-0">
                      {m.title}
                    </Link>
                    <span className="rounded-full px-2.5 py-0.5 text-xs bg-[#eff6ff] text-[#1d4ed8] shrink-0">
                      {m.status}
                    </span>
                  </div>
                  {m.case_number && <p className="text-xs text-[#526b91]">{m.case_number}</p>}
                  <p className="text-xs text-[#142d57]">
                    {m.client_name ? `Client: ${m.client_name}` : 'No linked client'}
                  </p>
                  <p className="text-xs text-[#526b91]">
                    {[m.practice_area || 'General', m.court_name || m.state].filter(Boolean).join(' • ')}
                  </p>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-[#f8fbff] text-xs uppercase text-[#526b91]">
                  <tr>
                    <th className="px-5 py-3">Matter</th>
                    <th className="px-5 py-3">Client</th>
                    <th className="px-5 py-3">Practice &amp; Court</th>
                    <th className="px-5 py-3">Scope</th>
                    <th className="px-5 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef4fc]">
                  {matters.map((m) => (
                    <tr key={m.id} className="hover:bg-[#f8fbff]">
                      <td className="px-5 py-3">
                        <Link href={`/firm/matters/${m.id}`} className="font-medium text-[#1d4ed8] hover:underline">
                          {m.title}
                        </Link>
                        {m.case_number && (
                          <p className="text-xs text-[#526b91]">{m.case_number}</p>
                        )}
                      </td>
                      <td className="px-5 py-3 text-[#526b91]">{m.client_name || '—'}</td>
                      <td className="px-5 py-3 text-xs text-[#526b91]">
                        <div>{m.practice_area || 'General'}</div>
                        <div>{m.court_name || m.state || '—'}</div>
                      </td>
                      <td className="px-5 py-3 text-xs text-[#526b91]">{m.access_scope || 'all_firm'}</td>
                      <td className="px-5 py-3">
                        <span className="rounded-full px-2.5 py-0.5 text-xs bg-[#eff6ff] text-[#1d4ed8]">
                          {m.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </FirmLayout>
  );
}
