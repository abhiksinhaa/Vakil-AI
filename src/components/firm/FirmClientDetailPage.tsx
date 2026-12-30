'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import FirmLayout from './FirmLayout';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

export default function FirmClientDetailPage({ clientId }: { clientId: string }) {
  const { activeFirm, hasFirmPermission } = useApp();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);

  const loadDetail = useCallback(async () => {
    if (!activeFirm?.orgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { data: sessionRes } = await supabase.auth.getSession();
      const token = sessionRes.session?.access_token;
      if (!token) return;
      const res = await fetch(
        `/api/firm/clients/${encodeURIComponent(clientId)}?orgId=${encodeURIComponent(activeFirm.orgId)}`,
        { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
      );
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Client could not be loaded.');
      setData(payload);
    } catch (err: any) {
      setError(err?.message || 'Unable to load client.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId, clientId]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const toggleArchive = async () => {
    if (!data?.client) return;
    setUpdating(true);
    try {
      const { data: sessionRes } = await supabase.auth.getSession();
      const token = sessionRes.session?.access_token;
      if (!token) return;
      const nextStatus = data.client.status === 'archived' ? 'active' : 'archived';
      const res = await fetch(`/api/firm/clients/${encodeURIComponent(clientId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ orgId: activeFirm?.orgId, status: nextStatus }),
      });
      if (res.ok) await loadDetail();
    } finally {
      setUpdating(false);
    }
  };

  return (
    <FirmLayout title={data?.client?.full_name || 'Client Profile'} subtitle="Associated matters, documents, and client billing history">
      <div className="mb-4 flex items-center justify-between gap-2">
        <Link href="/firm/clients" className="text-sm text-[#1d4ed8] hover:underline">
          ← All Clients
        </Link>
        {data?.client && hasFirmPermission('clients.archive') && (
          <button
            type="button"
            disabled={updating}
            onClick={toggleArchive}
            className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-1.5 text-xs font-medium text-[#142d57] cursor-pointer"
          >
            {data.client.status === 'archived' ? 'Restore Client' : 'Archive Client'}
          </button>
        )}
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-[#526b91]">Loading client details…</p>
      ) : data?.client ? (
        <div className="space-y-5">
          <section className="rounded-xl border border-[#d1e0f5] bg-white p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
            <div>
              <p className="text-xs text-[#526b91]">Type & Status</p>
              <p className="font-medium capitalize">{data.client.client_type} • {data.client.status}</p>
            </div>
            <div>
              <p className="text-xs text-[#526b91]">Contact</p>
              <p className="font-medium">{data.client.phone || '—'} • {data.client.email || '—'}</p>
            </div>
            <div>
              <p className="text-xs text-[#526b91]">Jurisdiction / Address</p>
              <p className="font-medium">
                {[data.client.address, data.client.city, data.client.district, data.client.state].filter(Boolean).join(', ') || '—'}
              </p>
            </div>
          </section>

          <section className="rounded-xl border border-[#d1e0f5] bg-white p-5">
            <h2 className="text-base font-semibold mb-3">Associated Matters ({(data.matters ?? []).length})</h2>
            {(data.matters ?? []).length === 0 ? (
              <p className="text-sm text-[#526b91]">No accessible matters linked to this client.</p>
            ) : (
              <ul className="divide-y divide-[#eef4fc] text-sm">
                {(data.matters ?? []).map((m: any) => (
                  <li key={m.id} className="py-2 flex items-center justify-between">
                    <Link href={`/firm/matters/${m.id}`} className="font-medium text-[#1d4ed8] hover:underline">
                      {m.title}
                    </Link>
                    <span className="text-xs text-[#526b91]">{m.practice_area} • {m.status}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section className="rounded-xl border border-[#d1e0f5] bg-white p-5">
              <h2 className="text-base font-semibold mb-3">Documents ({(data.documents ?? []).length})</h2>
              {(data.documents ?? []).length === 0 ? (
                <p className="text-sm text-[#526b91]">No documents linked.</p>
              ) : (
                <ul className="divide-y divide-[#eef4fc] text-sm">
                  {(data.documents ?? []).map((d: any) => (
                    <li key={d.id} className="py-2 flex items-center justify-between">
                      <span>{d.file_name}</span>
                      <span className="text-xs text-[#526b91]">{d.classification}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-xl border border-[#d1e0f5] bg-white p-5">
              <h2 className="text-base font-semibold mb-3">Client Billing ({(data.invoices ?? []).length})</h2>
              {(data.invoices ?? []).length === 0 ? (
                <p className="text-sm text-[#526b91]">No client invoices recorded.</p>
              ) : (
                <ul className="divide-y divide-[#eef4fc] text-sm">
                  {(data.invoices ?? []).map((inv: any) => (
                    <li key={inv.id} className="py-2 flex items-center justify-between">
                      <span>{inv.invoice_number}</span>
                      <span className="text-xs text-[#526b91]">
                        ₹{(Number(inv.total_amount || 0) / 100).toLocaleString('en-IN')} ({inv.status})
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      ) : null}
    </FirmLayout>
  );
}
