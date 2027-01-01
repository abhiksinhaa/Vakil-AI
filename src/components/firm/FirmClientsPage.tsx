'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import FirmLayout from './FirmLayout';
import { INDIAN_STATES_AND_UTS } from '../../data/indianStates';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

export default function FirmClientsPage() {
  const { activeFirm, hasFirmPermission } = useApp();
  const [clients, setClients] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('active');
  const [typeFilter, setTypeFilter] = useState('');

  // Create form
  const [showCreate, setShowCreate] = useState(false);
  const [fullName, setFullName] = useState('');
  const [clientType, setClientType] = useState<'individual' | 'company' | 'organization'>('individual');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [stateVal, setStateVal] = useState('Delhi');
  const [district, setDistrict] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [duplicates, setDuplicates] = useState<any[] | null>(null);
  const [saving, setSaving] = useState(false);

  const loadClients = useCallback(async () => {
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
      if (typeFilter) params.set('type', typeFilter);

      const res = await fetch(`/api/firm/clients?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Could not load clients.');
      setClients(payload.clients ?? []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load clients.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId, search, statusFilter, typeFilter]);

  useEffect(() => {
    loadClients();
  }, [loadClients]);

  const submitClient = async (confirmDuplicate: boolean) => {
    setSaving(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired.');
      const res = await fetch('/api/firm/clients', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          orgId: activeFirm?.orgId,
          full_name: fullName,
          client_type: clientType,
          phone,
          email,
          state: stateVal,
          district,
          city,
          address,
          notes,
          confirmDuplicate,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (res.status === 409 && payload?.duplicateDetected) {
        setDuplicates(payload.duplicates ?? []);
        setSaving(false);
        return;
      }
      if (!res.ok) throw new Error(payload?.error || 'Could not save client.');

      setShowCreate(false);
      setFullName('');
      setPhone('');
      setEmail('');
      setDistrict('');
      setCity('');
      setAddress('');
      setNotes('');
      setDuplicates(null);
      await loadClients();
    } catch (err: any) {
      setError(err?.message || 'Unable to save client.');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await submitClient(false);
  };

  return (
    <FirmLayout
      title="Clients"
      subtitle="Manage individuals, corporate clients, and organizations across your firm"
      actions={
        hasFirmPermission('clients.create') ? (
          <button
            type="button"
            onClick={() => {
              setDuplicates(null);
              setShowCreate((prev) => !prev);
            }}
            className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1e40af] cursor-pointer"
          >
            {showCreate ? 'Close Form' : '+ Add Client'}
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
        <form onSubmit={handleSubmit} className="mb-6 rounded-xl border border-[#d1e0f5] bg-white p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#142d57]">New Client Record</h2>

          {duplicates && duplicates.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 space-y-2">
              <p className="font-medium">Possible duplicate client(s) found:</p>
              <ul className="list-disc pl-5 text-xs">
                {duplicates.map((d) => (
                  <li key={d.id}>
                    {d.full_name} {d.email ? `(${d.email})` : ''} {d.phone ? `• ${d.phone}` : ''}
                  </li>
                ))}
              </ul>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => submitClient(true)}
                  disabled={saving}
                  className="rounded bg-amber-700 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
                >
                  Create Anyway
                </button>
                <button
                  type="button"
                  onClick={() => setDuplicates(null)}
                  className="rounded border border-amber-700 px-3 py-1.5 text-xs font-medium cursor-pointer"
                >
                  Review Details
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#526b91] mb-1">Client Name *</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Full Name or Company Name"
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526b91] mb-1">Client Type</label>
              <select
                value={clientType}
                onChange={(e) => setClientType(e.target.value as any)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="individual">Individual</option>
                <option value="company">Company</option>
                <option value="organization">Organization</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526b91] mb-1">Phone</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526b91] mb-1">Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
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
              <label className="block text-xs font-medium text-[#526b91] mb-1">City</label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526b91] mb-1">Address</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-[#526b91] mb-1">Notes</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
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
              {saving ? 'Saving…' : 'Save Client'}
            </button>
          </div>
        </form>
      )}

      {/* Filters */}
      <div className="mb-4 flex flex-wrap gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search client name, phone, email, city…"
          className="flex-1 min-w-[220px] rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
        />
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
        >
          <option value="">All Types</option>
          <option value="individual">Individual</option>
          <option value="company">Company</option>
          <option value="organization">Organization</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
        >
          <option value="active">Active</option>
          <option value="archived">Archived</option>
          <option value="">All Status</option>
        </select>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-[#d1e0f5] bg-white overflow-x-auto">
        {loading ? (
          <p className="p-5 text-sm text-[#526b91]">Loading clients…</p>
        ) : clients.length === 0 ? (
          <p className="p-8 text-center text-sm text-[#526b91]">
            No clients match your filters.
          </p>
        ) : (
          <table className="w-full text-sm text-left">
            <thead className="bg-[#f8fbff] text-xs uppercase text-[#526b91]">
              <tr>
                <th className="px-5 py-3">Client</th>
                <th className="px-5 py-3">Type</th>
                <th className="px-5 py-3">Contact</th>
                <th className="px-5 py-3">Location</th>
                <th className="px-5 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef4fc]">
              {clients.map((c) => (
                <tr key={c.id} className="hover:bg-[#f8fbff]">
                  <td className="px-5 py-3 font-medium">
                    <Link href={`/firm/clients/${c.id}`} className="text-[#1d4ed8] hover:underline">
                      {c.full_name}
                    </Link>
                  </td>
                  <td className="px-5 py-3 capitalize text-[#526b91]">{c.client_type}</td>
                  <td className="px-5 py-3 text-xs text-[#526b91]">
                    <div>{c.phone || '—'}</div>
                    <div>{c.email || ''}</div>
                  </td>
                  <td className="px-5 py-3 text-xs text-[#526b91]">
                    {[c.city, c.district, c.state].filter(Boolean).join(', ') || '—'}
                  </td>
                  <td className="px-5 py-3">
                    <span className="rounded-full px-2.5 py-0.5 text-xs bg-[#eff6ff] text-[#1d4ed8]">
                      {c.status}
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
