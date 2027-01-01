'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import FirmLayout from './FirmLayout';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

function inr(paise: number) {
  return `₹${(Number(paise || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export default function FirmBillingPage() {
  const { activeFirm, hasFirmPermission } = useApp();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Create invoice form
  const [showInvoiceForm, setShowInvoiceForm] = useState(false);
  const [clientId, setClientId] = useState('');
  const [matterId, setMatterId] = useState('');
  const [itemDesc, setItemDesc] = useState('Legal Consultation & Drafting Fee');
  const [itemType, setItemType] = useState<'professional_fee' | 'matter_fee' | 'expense'>('professional_fee');
  const [amountRupees, setAmountRupees] = useState('15000');
  const [taxPercent, setTaxPercent] = useState('0');
  const [dueDate, setDueDate] = useState('');

  // Partial / full payment modal state
  const [payTarget, setPayTarget] = useState<any>(null);
  const [payRupees, setPayRupees] = useState('');
  const [payMethod, setPayMethod] = useState('bank_transfer');
  const [payRef, setPayRef] = useState('');

  const loadBilling = useCallback(async () => {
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
      const res = await fetch(`/api/firm/billing?orgId=${encodeURIComponent(activeFirm.orgId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload?.error || 'Could not load client billing.');
      setData(payload);
      if (!clientId && payload.clients?.[0]?.id) setClientId(payload.clients[0].id);
    } catch (err: any) {
      setError(err?.message || 'Unable to load client billing.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId, clientId]);

  useEffect(() => {
    loadBilling();
  }, [loadBilling]);

  const mutateBilling = async (body: Record<string, unknown>, okMsg: string) => {
    setError(null);
    setFeedback(null);
    const { data: sessionRes } = await supabase.auth.getSession();
    const token = sessionRes.session?.access_token;
    if (!token) return;
    const res = await fetch('/api/firm/billing', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ orgId: activeFirm?.orgId, ...body }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(payload?.error || 'Billing operation failed.');
      return;
    }
    setFeedback(okMsg);
    await loadBilling();
  };

  const handleCreateInvoice = async (e: FormEvent) => {
    e.preventDefault();
    await mutateBilling(
      {
        action: 'create_invoice',
        clientId,
        matterId: matterId || null,
        dueDate: dueDate || null,
        taxPercent: Number(taxPercent || 0),
        items: [
          {
            itemType,
            description: itemDesc,
            quantity: 1,
            unitAmountRupees: Number(amountRupees || 0),
          },
        ],
      },
      'Client invoice created.',
    );
    setShowInvoiceForm(false);
  };

  const handleRecordPayment = async (e: FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    await mutateBilling(
      {
        action: 'record_payment',
        invoiceId: payTarget.id,
        amountRupees: Number(payRupees || 0),
        paymentMethod: payMethod,
        transactionReference: payRef,
      },
      'Client payment recorded and receipt issued.',
    );
    setPayTarget(null);
    setPayRupees('');
    setPayRef('');
  };

  return (
    <FirmLayout
      title="Firm Client Billing & Invoicing"
      subtitle="Client invoices, matter fees, expenses, partial payments & receipts (separate from Draftee SaaS billing)"
      actions={
        <div className="flex flex-wrap gap-2">
          {hasFirmPermission('firm.subscription.manage') && (
            <Link
              href="/firm/pricing"
              className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-1.5 text-xs sm:text-sm font-medium text-[#142d57]"
            >
              Draftee Firm Subscription
            </Link>
          )}
          {hasFirmPermission('billing.create') && (
            <button
              type="button"
              onClick={() => setShowInvoiceForm((prev) => !prev)}
              className="rounded-lg bg-[#1d4ed8] px-4 py-1.5 text-xs sm:text-sm font-medium text-white cursor-pointer"
            >
              {showInvoiceForm ? 'Close' : '+ New Client Invoice'}
            </button>
          )}
        </div>
      }
    >
      {error && (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}
      {feedback && (
        <div className="mb-4 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {feedback}
        </div>
      )}

      {/* Summary metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <div className="rounded-xl border border-[#d1e0f5] bg-white p-4">
          <p className="text-xs text-[#526b91]">Total Billed</p>
          <p className="text-2xl font-semibold text-[#142d57] mt-1">
            {inr(data?.summary?.totalBilledPaise ?? 0)}
          </p>
        </div>
        <div className="rounded-xl border border-[#d1e0f5] bg-white p-4">
          <p className="text-xs text-[#526b91]">Collected Payments</p>
          <p className="text-2xl font-semibold text-emerald-700 mt-1">
            {inr(data?.summary?.totalCollectedPaise ?? 0)}
          </p>
        </div>
        <div className="rounded-xl border border-[#d1e0f5] bg-white p-4">
          <p className="text-xs text-[#526b91]">Outstanding Balance</p>
          <p className="text-2xl font-semibold text-[#1d4ed8] mt-1">
            {inr(data?.summary?.totalOutstandingPaise ?? 0)}
          </p>
        </div>
      </div>

      {showInvoiceForm && (
        <form onSubmit={handleCreateInvoice} className="mb-6 rounded-xl border border-[#d1e0f5] bg-white p-5 space-y-4">
          <h2 className="text-base font-semibold">Create Client Invoice</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Client *</label>
              <select
                required
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="">Select client…</option>
                {(data?.clients ?? []).map((c: any) => (
                  <option key={c.id} value={c.id}>{c.full_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Matter (optional)</label>
              <select
                value={matterId}
                onChange={(e) => setMatterId(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="">General retainer</option>
                {(data?.matters ?? []).map((m: any) => (
                  <option key={m.id} value={m.id}>{m.title}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Fee Category</label>
              <select
                value={itemType}
                onChange={(e) => setItemType(e.target.value as any)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="professional_fee">Professional Fee</option>
                <option value="matter_fee">Matter / Appearance Fee</option>
                <option value="expense">Court Expense / Clerkage</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-[#526b91] mb-1">Line Item Description *</label>
              <input
                type="text"
                required
                value={itemDesc}
                onChange={(e) => setItemDesc(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Amount (₹) *</label>
              <input
                type="number"
                required
                min="1"
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Tax / GST (%)</label>
              <input
                type="number"
                min="0"
                max="28"
                value={taxPercent}
                onChange={(e) => setTaxPercent(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Due Date</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button type="submit" className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white cursor-pointer">
              Create Invoice
            </button>
          </div>
        </form>
      )}

      {payTarget && (
        <form onSubmit={handleRecordPayment} className="mb-6 rounded-xl border border-[#bfdbfe] bg-[#f8fbff] p-5 space-y-3">
          <div className="flex justify-between items-center">
            <h2 className="text-sm font-semibold">
              Record Client Payment — {payTarget.invoice_number} (Balance {inr(payTarget.balance_paise)})
            </h2>
            <button type="button" onClick={() => setPayTarget(null)} className="text-xs text-[#526b91] cursor-pointer">
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="number"
              required
              min="1"
              value={payRupees}
              onChange={(e) => setPayRupees(e.target.value)}
              placeholder="Amount received (₹)"
              className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
            />
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value)}
              className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
            >
              <option value="bank_transfer">NEFT / RTGS / IMPS</option>
              <option value="upi">UPI</option>
              <option value="cheque">Cheque</option>
              <option value="cash">Cash</option>
            </select>
            <input
              type="text"
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
              placeholder="UTR / Reference Number"
              className="rounded-lg border border-[#d1e0f5] bg-white px-3 py-2 text-sm"
            />
          </div>
          <button type="submit" className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white cursor-pointer">
            Save Payment & Generate Receipt
          </button>
        </form>
      )}

      {/* Invoices Table */}
      <div className="rounded-xl border border-[#d1e0f5] bg-white overflow-x-auto">
        {loading ? (
          <p className="p-5 text-sm text-[#526b91]">Loading invoices…</p>
        ) : (data?.invoices ?? []).length === 0 ? (
          <p className="p-8 text-center text-sm text-[#526b91]">No client invoices created yet.</p>
        ) : (
          <table className="w-full text-sm text-left">
            <thead className="bg-[#f8fbff] text-xs uppercase text-[#526b91]">
              <tr>
                <th className="px-5 py-3">Invoice</th>
                <th className="px-5 py-3">Client / Matter</th>
                <th className="px-5 py-3">Total</th>
                <th className="px-5 py-3">Paid</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef4fc]">
              {(data.invoices ?? []).map((inv: any) => (
                <tr key={inv.id}>
                  <td className="px-5 py-3 font-medium">{inv.invoice_number}</td>
                  <td className="px-5 py-3 text-xs text-[#526b91]">
                    <div className="font-medium text-[#142d57]">{inv.client_name}</div>
                    <div>{inv.matter_title || 'General'}</div>
                  </td>
                  <td className="px-5 py-3">{inr(inv.total_amount)}</td>
                  <td className="px-5 py-3 text-emerald-700">{inr(inv.paid_amount)}</td>
                  <td className="px-5 py-3">
                    {hasFirmPermission('billing.manage') ? (
                      <select
                        value={inv.status}
                        aria-label={`Invoice status for ${inv.invoice_number}`}
                        onChange={(e) =>
                          mutateBilling(
                            { action: 'update_invoice_status', invoiceId: inv.id, status: e.target.value },
                            `Invoice ${inv.invoice_number} updated to ${e.target.value}.`,
                          )
                        }
                        className="rounded-full border border-[#bfdbfe] px-2.5 py-0.5 text-xs bg-[#eff6ff] text-[#1d4ed8]"
                      >
                        {['draft', 'sent', 'partially_paid', 'paid', 'overdue', 'cancelled'].map((s) => (
                          <option key={s} value={s}>{s.replace('_', ' ')}</option>
                        ))}
                      </select>
                    ) : (
                      <span className="rounded-full px-2.5 py-0.5 text-xs bg-[#eff6ff] text-[#1d4ed8]">
                        {inv.status}
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-right space-x-3 text-xs">
                    {hasFirmPermission('payments.record') && inv.status !== 'paid' && (
                      <button
                        type="button"
                        onClick={() => {
                          setPayTarget(inv);
                          setPayRupees(String(Math.round(inv.balance_paise / 100)));
                        }}
                        className="text-[#1d4ed8] hover:underline cursor-pointer"
                      >
                        Record Payment
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="text-[#526b91] hover:underline cursor-pointer"
                    >
                      Print PDF
                    </button>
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
