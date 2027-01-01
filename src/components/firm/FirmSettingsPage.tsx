'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import FirmLayout from './FirmLayout';
import { INDIAN_STATES_AND_UTS } from '../../data/indianStates';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

export default function FirmSettingsPage() {
  const { activeFirm, refreshAccount } = useApp();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [stateVal, setStateVal] = useState('Delhi');
  const [district, setDistrict] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [aiInstructions, setAiInstructions] = useState('');

  const loadSettings = useCallback(async () => {
    if (!activeFirm?.orgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { data: sessionRes } = await supabase.auth.getSession();
      const token = sessionRes.session?.access_token;
      if (!token) return;
      const res = await fetch(`/api/firm/settings?orgId=${encodeURIComponent(activeFirm.orgId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Could not load settings.');
      setData(payload);
      const org = payload.organization || {};
      setName(org.name || '');
      setStateVal(org.state || 'Delhi');
      setDistrict(org.district || '');
      setCity(org.city || '');
      setAddress(org.address || '');
      setEmail(org.email || '');
      setPhone(org.phone || '');
      setAiInstructions(org.ai_instructions || '');
    } catch (err: any) {
      setError(err?.message || 'Unable to load settings.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const { data: sessionRes } = await supabase.auth.getSession();
      const token = sessionRes.session?.access_token;
      if (!token) throw new Error('Session expired.');
      const res = await fetch('/api/firm/settings', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          orgId: activeFirm?.orgId,
          name,
          state: stateVal,
          district,
          city,
          address,
          email,
          phone,
          ai_instructions: aiInstructions,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Failed to save firm settings.');
      await refreshAccount();
      setSavedMsg('Firm settings updated.');
    } catch (err: any) {
      setError(err?.message || 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <FirmLayout title="Firm Settings & Audit" subtitle="Organization configuration, AI instructions, subscription, and immutable audit history">
      {error && (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}
      {savedMsg && (
        <div className="mb-4 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {savedMsg}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-[#526b91]">Loading settings…</p>
      ) : (
        <div className="space-y-6">
          {/* Subscription summary */}
          <section className="rounded-xl border border-[#d1e0f5] bg-white p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-wider text-[#1d4ed8] font-medium">
                Organization Subscription
              </p>
              <p className="text-lg font-semibold text-[#142d57] mt-0.5">
                Draftee Firm Edition
              </p>
              <p className="text-xs text-[#526b91]">
                ₹1,999/month (5 seats included, ₹299/additional active member/month) • Seats: {data?.organization?.seats_total ?? 5} • Pooled Monthly Drafts: {data?.organization?.drafts_limit ?? 500} • Status: {data?.subscription?.status || 'active'}
              </p>
            </div>
            {data?.canManageSubscription && (
              <Link
                href="/firm/pricing"
                className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1e40af]"
              >
                Manage Firm Plan
              </Link>
            )}
          </section>

          {/* Firm profile & AI instructions */}
          <form onSubmit={handleSave} className="rounded-xl border border-[#d1e0f5] bg-white p-5 space-y-4">
            <h2 className="text-base font-semibold text-[#142d57]">Organization Profile & Drafting Policies</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#526b91] mb-1">Firm Name</label>
                <input
                  type="text"
                  disabled={!data?.canEditSettings}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526b91] mb-1">State / UT</label>
                <select
                  disabled={!data?.canEditSettings}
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
                  disabled={!data?.canEditSettings}
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526b91] mb-1">City</label>
                <input
                  type="text"
                  disabled={!data?.canEditSettings}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#526b91] mb-1">Office Address</label>
                <input
                  type="text"
                  disabled={!data?.canEditSettings}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526b91] mb-1">Official Email</label>
                <input
                  type="email"
                  disabled={!data?.canEditSettings}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526b91] mb-1">Phone</label>
                <input
                  type="tel"
                  disabled={!data?.canEditSettings}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#526b91] mb-1">
                  Firm AI Drafting Instructions (Applied across Firm drafts)
                </label>
                <textarea
                  rows={3}
                  disabled={!data?.canEditSettings}
                  value={aiInstructions}
                  onChange={(e) => setAiInstructions(e.target.value)}
                  placeholder="Specify firm citation conventions, letterhead style, and verification clauses..."
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
                />
              </div>
            </div>
            {data?.canEditSettings && (
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1e40af] disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Saving…' : 'Save Settings'}
                </button>
              </div>
            )}
          </form>

          {/* Audit Logs */}
          {data?.canViewAudit && (
            <section className="rounded-xl border border-[#d1e0f5] bg-white p-5">
              <h2 className="text-base font-semibold text-[#142d57] mb-3">
                Immutable Firm Audit Logs
              </h2>
              {(data?.auditLogs ?? []).length === 0 ? (
                <p className="text-sm text-[#526b91]">No audit events recorded yet.</p>
              ) : (
                <div className="divide-y divide-[#eef4fc] max-h-80 overflow-y-auto text-sm">
                  {(data.auditLogs ?? []).map((log: any) => (
                    <div key={log.id} className="py-2 flex items-center justify-between gap-3">
                      <div>
                        <span className="font-mono text-xs text-[#1d4ed8]">{log.action}</span>{' '}
                        <span className="text-xs text-[#526b91]">({log.entity_type})</span>
                      </div>
                      <span className="text-xs text-[#526b91]">
                        {String(log.created_at).slice(0, 19).replace('T', ' ')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </FirmLayout>
  );
}
