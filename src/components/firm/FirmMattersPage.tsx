'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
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
  const [matters, setMatters] = useState<any[]>([]);
  const [clients, setClients] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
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
      const params = new URLSearchParams({ orgId: activeFirm.orgId });
      if (search.trim()) params.set('q', search.trim());
      if (statusFilter) params.set('status', statusFilter);
      if (areaFilter) params.set('practiceArea', areaFilter);

      const [mRes, cRes] = await Promise.all([
        fetch(`/api/firm/matters?${params.toString()}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }),
        fetch(`/api/firm/clients?orgId=${encodeURIComponent(activeFirm.orgId)}&status=active`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }),
      ]);

      const mJson = await mRes.json().catch(() => ({}));
      if (!mRes.ok) throw new Error(mJson?.error || 'Could not load matters.');
      setMatters(mJson.matters ?? []);
      if (cRes.ok) {
        const cJson = await cRes.json().catch(() => ({}));
        setClients(cJson.clients ?? []);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load matters.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId, search, statusFilter, areaFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired.');
      const res = await fetch('/api/firm/matters', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          orgId: activeFirm?.orgId,
          title,
          client_id: clientId || null,
          opposite_party: oppositeParty,
          practice_area: practiceArea,
          case_type: caseType,
          court_name: courtName,
          state: stateVal,
          district,
          case_number: caseNumber,
          cnr_number: cnrNumber,
          access_scope: accessScope,
          description,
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
      await loadData();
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
        hasFirmPermission('matters.create') ? (
          <button
            type="button"
            onClick={() => setShowCreate((prev) => !prev)}
            className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1e40af] cursor-pointer"
          >
            {showCreate ? 'Close' : '+ Create Matter'}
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
          <h2 className="text-base font-semibold">Create Firm Matter</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#526b91] mb-1">Matter Title *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Acme Pvt Ltd v. State & Ors."
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526b91] mb-1">Client</label>
              <select
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="">Select client (optional)</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>{c.full_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526b91] mb-1">Opposite Party</label>
              <input
                type="text"
                value={oppositeParty}
                onChange={(e) => setOppositeParty(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526b91] mb-1">Practice Area</label>
              <select
                value={practiceArea}
                onChange={(e) => setPracticeArea(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                {PRACTICE_AREAS.map((area) => (
                  <option key={area} value={area}>{area}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526b91] mb-1">Case Type (e.g. CS / WP_C)</label>
              <input
                type="text"
                value={caseType}
                onChange={(e) => setCaseType(e.target.value)}
                placeholder="e.g. Writ Petition (Civil)"
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526b91] mb-1">Court / Tribunal / Forum</label>
              <input
                type="text"
                value={courtName}
                onChange={(e) => setCourtName(e.target.value)}
                placeholder="e.g. High Court of Delhi"
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526b91] mb-1">State / UT</label>
              <select
                value={stateVal}
                onChange={(e) => setStateVal(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                {INDIAN_STATES_AND_UTS.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526b91] mb-1">District</label>
              <input
                type="text"
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526b91] mb-1">Case Number</label>
              <input
                type="text"
                value={caseNumber}
                onChange={(e) => setCaseNumber(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526b91] mb-1">CNR Number (optional)</label>
              <input
                type="text"
                value={cnrNumber}
                onChange={(e) => setCnrNumber(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526b91] mb-1">Visibility Scope</label>
              <select
                value={accessScope}
                onChange={(e) => setAccessScope(e.target.value as any)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="all_firm">All Firm Members</option>
                <option value="assigned_only">Assigned Team Only</option>
                <option value="restricted">Restricted Matter Group</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-[#526b91] mb-1">Matter Summary</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1e40af] cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Creating…' : 'Save Matter'}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filter */}
      <div className="mb-4 flex flex-wrap gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search matter title, client, case number…"
          className="flex-1 min-w-[220px] rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
        />
        <select
          value={areaFilter}
          onChange={(e) => setAreaFilter(e.target.value)}
          className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
        >
          <option value="">All Practice Areas</option>
          {PRACTICE_AREAS.map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
        >
          <option value="">All Status</option>
          {MATTER_STATUSES.map((s) => (
            <option key={s} value={s}>{s.replace('_', ' ')}</option>
          ))}
        </select>
      </div>

      {/* Matters Table */}
      <div className="rounded-xl border border-[#d1e0f5] bg-white overflow-x-auto">
        {loading ? (
          <p className="p-5 text-sm text-[#526b91]">Loading matters…</p>
        ) : matters.length === 0 ? (
          <p className="p-8 text-center text-sm text-[#526b91]">
            No accessible matters match your filters.
          </p>
        ) : (
          <table className="w-full text-sm text-left">
            <thead className="bg-[#f8fbff] text-xs uppercase text-[#526b91]">
              <tr>
                <th className="px-5 py-3">Matter</th>
                <th className="px-5 py-3">Client</th>
                <th className="px-5 py-3">Practice & Court</th>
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
        )}
      </div>
    </FirmLayout>
  );
}
