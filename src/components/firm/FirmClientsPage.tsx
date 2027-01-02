'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import FirmLayout from './FirmLayout';
import { INDIAN_STATES_AND_UTS } from '../../data/indianStates';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

export default function FirmClientsPage() {
  const { activeFirm, hasFirmPermission } = useApp();
  const searchParams = useSearchParams();
  const canCreate = hasFirmPermission('clients.create');
  const formRef = useRef<HTMLFormElement | null>(null);
  const autoOpenedRef = useRef(false);

  const [clients, setClients] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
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
      if (debouncedSearch.trim()) params.set('q', debouncedSearch.trim());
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
  }, [activeFirm?.orgId, debouncedSearch, statusFilter, typeFilter]);

  useEffect(() => {
    void loadClients();
  }, [loadClients]);

  const submitClient = async (confirmDuplicate: boolean) => {
    const trimmedName = fullName.trim();
    if (!trimmedName) {
      setError('Please enter a client name.');
      return;
    }
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired. Please sign in again.');
      const res = await fetch('/api/firm/clients', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          orgId: activeFirm?.orgId,
          full_name: trimmedName,
          client_type: clientType,
          phone: phone.trim(),
          email: email.trim(),
          state: stateVal,
          district: district.trim(),
          city: city.trim(),
          address: address.trim(),
          notes: notes.trim(),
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
      setSuccessMsg(`Client "${payload?.client?.full_name || trimmedName}" added successfully.`);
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
        canCreate ? (
          <button
            type="button"
            onClick={() => {
              setError(null);
              setSuccessMsg(null);
              setDuplicates(null);
              setShowCreate((prev) => !prev);
            }}
            className="keep-action-box w-full sm:w-auto min-h-[44px] rounded-lg bg-[#1d4ed8] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af] cursor-pointer"
          >
            {showCreate ? 'Close Form' : '+ Add Client'}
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
          onSubmit={handleSubmit}
          className="mb-6 rounded-xl border border-[#d1e0f5] bg-white p-4 sm:p-5 space-y-4 scroll-mt-20"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#142d57]">Add New Client</h2>
            <button
              type="button"
              onClick={() => {
                setDuplicates(null);
                setShowCreate(false);
              }}
              className="text-xs font-medium text-[#526b91] hover:text-[#142d57] cursor-pointer"
            >
              Cancel
            </button>
          </div>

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
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void submitClient(true)}
                  disabled={saving}
                  className="keep-action-box min-h-[40px] rounded-lg bg-amber-700 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  Create Anyway
                </button>
                <button
                  type="button"
                  onClick={() => setDuplicates(null)}
                  className="min-h-[40px] rounded-lg border border-amber-700 bg-white px-3.5 py-2 text-xs font-medium text-amber-900 cursor-pointer"
                >
                  Review Details
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="firm-client-name" className="block text-xs font-medium text-[#526b91] mb-1">
                Client Name *
              </label>
              <input
                id="firm-client-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Full Name or Company Name"
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="firm-client-type" className="block text-xs font-medium text-[#526b91] mb-1">
                Client Type
              </label>
              <select
                id="firm-client-type"
                value={clientType}
                onChange={(e) => setClientType(e.target.value as 'individual' | 'company' | 'organization')}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm bg-white"
              >
                <option value="individual">Individual</option>
                <option value="company">Company</option>
                <option value="organization">Organization</option>
              </select>
            </div>
            <div>
              <label htmlFor="firm-client-phone" className="block text-xs font-medium text-[#526b91] mb-1">
                Phone
              </label>
              <input
                id="firm-client-phone"
                type="tel"
                inputMode="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98XXXXXXXX"
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="firm-client-email" className="block text-xs font-medium text-[#526b91] mb-1">
                Email
              </label>
              <input
                id="firm-client-email"
                type="email"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="client@example.com"
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="firm-client-state" className="block text-xs font-medium text-[#526b91] mb-1">
                State / UT
              </label>
              <select
                id="firm-client-state"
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
              <label htmlFor="firm-client-district" className="block text-xs font-medium text-[#526b91] mb-1">
                District
              </label>
              <input
                id="firm-client-district"
                type="text"
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="firm-client-city" className="block text-xs font-medium text-[#526b91] mb-1">
                City
              </label>
              <input
                id="firm-client-city"
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div>
              <label htmlFor="firm-client-address" className="block text-xs font-medium text-[#526b91] mb-1">
                Address
              </label>
              <input
                id="firm-client-address"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="firm-client-notes" className="block text-xs font-medium text-[#526b91] mb-1">
                Notes
              </label>
              <textarea
                id="firm-client-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-base sm:text-sm"
              />
            </div>
          </div>

          <div className="sticky bottom-0 -mx-4 -mb-4 sm:static sm:m-0 bg-white border-t border-[#e5eefb] px-4 py-3 sm:px-0 sm:pb-0 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setDuplicates(null);
                setShowCreate(false);
              }}
              className="w-full sm:w-auto min-h-[44px] rounded-lg border border-[#d1e0f5] bg-white px-4 py-2 text-sm font-medium text-[#142d57] hover:bg-[#f8fbff] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="keep-action-box w-full sm:w-auto min-h-[44px] rounded-lg bg-[#1d4ed8] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af] cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Saving Client…' : 'Save Client'}
            </button>
          </div>
        </form>
      )}

      {/* Filters */}
      <div className="mb-4 grid grid-cols-1 sm:flex sm:flex-wrap gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search client name, phone, email, city…"
          className="w-full sm:flex-1 sm:min-w-[220px] min-h-[44px] rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-base sm:text-sm"
        />
        <div className="grid grid-cols-2 sm:flex gap-3">
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="min-h-[44px] rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
          >
            <option value="">All Types</option>
            <option value="individual">Individual</option>
            <option value="company">Company</option>
            <option value="organization">Organization</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-h-[44px] rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
          >
            <option value="active">Active</option>
            <option value="archived">Archived</option>
            <option value="">All Status</option>
          </select>
        </div>
      </div>

      {/* Clients List */}
      <div className="rounded-xl border border-[#d1e0f5] bg-white overflow-hidden">
        {loading ? (
          <div className="p-5 space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-12 rounded-lg bg-[#f1f5f9] animate-pulse" />
            ))}
          </div>
        ) : clients.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-[#526b91]">No clients match your filters.</p>
            {canCreate && !showCreate && (
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="keep-action-box inline-flex items-center justify-center min-h-[44px] rounded-lg bg-[#1d4ed8] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af] cursor-pointer"
              >
                + Add Client
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile cards */}
            <div className="sm:hidden divide-y divide-[#eef4fc]">
              {clients.map((c) => (
                <div key={c.id} className="p-4 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/firm/clients/${c.id}`} className="font-semibold text-[#1d4ed8] hover:underline break-words min-w-0">
                      {c.full_name}
                    </Link>
                    <span className="rounded-full px-2.5 py-0.5 text-xs bg-[#eff6ff] text-[#1d4ed8] shrink-0">
                      {c.status}
                    </span>
                  </div>
                  <p className="text-xs capitalize text-[#526b91]">{c.client_type}</p>
                  {(c.phone || c.email) && (
                    <p className="text-xs text-[#142d57] break-all">
                      {[c.phone, c.email].filter(Boolean).join(' • ')}
                    </p>
                  )}
                  <p className="text-xs text-[#526b91]">
                    {[c.city, c.district, c.state].filter(Boolean).join(', ') || '—'}
                  </p>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden sm:block overflow-x-auto">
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
            </div>
          </>
        )}
      </div>
    </FirmLayout>
  );
}
