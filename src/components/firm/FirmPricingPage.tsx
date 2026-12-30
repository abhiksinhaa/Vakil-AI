'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Building2, Minus, Plus } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  FIRM_BASE_MONTHLY_PAISE,
  FIRM_EXTRA_SEAT_MONTHLY_PAISE,
  FIRM_INCLUDED_SEATS,
  FIRM_MAX_ADDITIONAL_SEATS,
  FIRM_PLAN_CATALOG,
  FIRM_POOLED_DRAFTS_LIMIT,
  calculateFirmMonthlyPricing,
  formatInrFromPaise,
} from '../../lib/firm/pricing';
import { supabase } from '../../lib/supabase';

declare global {
  interface Window {
    Razorpay?: any;
  }
}

function loadRazorpayScript(): Promise<any> {
  return new Promise((resolve, reject) => {
    if (typeof window !== 'undefined' && window.Razorpay) {
      resolve(window.Razorpay);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(window.Razorpay);
    script.onerror = () => reject(new Error('Razorpay checkout script failed to load. Please refresh and try again.'));
    document.body.appendChild(script);
  });
}

export default function FirmPricingPage() {
  const { session, activeFirm, firmWorkspaces, refreshAccount } = useApp();
  const [selectedOrgId, setSelectedOrgId] = useState<string>(activeFirm?.orgId || firmWorkspaces[0]?.orgId || '');
  const [activeMembers, setActiveMembers] = useState<number>(1);
  const [pendingInvites, setPendingInvites] = useState<number>(0);
  const [orgDraftsUsed, setOrgDraftsUsed] = useState<number | null>(null);
  const [orgDraftsLimit, setOrgDraftsLimit] = useState<number>(FIRM_POOLED_DRAFTS_LIMIT);
  const [desiredSeats, setDesiredSeats] = useState<number>(FIRM_INCLUDED_SEATS);
  const [loadingOrgInfo, setLoadingOrgInfo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const effectiveOrgId = selectedOrgId || activeFirm?.orgId || firmWorkspaces[0]?.orgId || '';
  const selectedFirm = firmWorkspaces.find((f) => f.orgId === effectiveOrgId) || activeFirm || null;
  const plan = FIRM_PLAN_CATALOG.law_firm;
  const minBillableSeats = Math.max(FIRM_INCLUDED_SEATS, activeMembers);
  const pricing = calculateFirmMonthlyPricing(Math.max(minBillableSeats, desiredSeats));

  useEffect(() => {
    if (!session?.user || !effectiveOrgId) return;
    let cancelled = false;
    setLoadingOrgInfo(true);
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (!token || cancelled) return;
        const res = await fetch(`/api/firm/team?orgId=${encodeURIComponent(effectiveOrgId)}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        const payload = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok && payload?.organization) {
          const used = Math.max(1, Number(payload.organization.seatsUsed ?? 1));
          const pending = Math.max(0, Number(payload.organization.pendingInvites ?? 0));
          const dLimit = Number(payload.organization.draftsLimit ?? FIRM_POOLED_DRAFTS_LIMIT);
          const dUsed = Number(payload.organization.draftsUsed ?? 0);
          setActiveMembers(used);
          setPendingInvites(pending);
          setOrgDraftsLimit(dLimit);
          setOrgDraftsUsed(Number.isFinite(dUsed) ? dUsed : 0);
          setDesiredSeats(Math.max(FIRM_INCLUDED_SEATS, used));
        } else if (selectedFirm) {
          setOrgDraftsLimit(selectedFirm.draftsLimit || FIRM_POOLED_DRAFTS_LIMIT);
          setDesiredSeats(Math.max(FIRM_INCLUDED_SEATS, selectedFirm.seatsTotal || FIRM_INCLUDED_SEATS));
        }
      } catch {
        // Non-fatal preview fallback; checkout API enforces exact counts server-side
      } finally {
        if (!cancelled) setLoadingOrgInfo(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session?.user, effectiveOrgId, selectedFirm]);

  const adjustSeats = (delta: number) => {
    setDesiredSeats((prev) =>
      Math.min(
        FIRM_INCLUDED_SEATS + FIRM_MAX_ADDITIONAL_SEATS,
        Math.max(minBillableSeats, prev + delta),
      ),
    );
  };

  const startFirmCheckout = async () => {
    setError(null);
    setSuccess(null);
    if (!session?.user) {
      setError('Please sign in to manage your Firm subscription.');
      return;
    }
    if (!effectiveOrgId) {
      setError('Create or select a Firm workspace first.');
      return;
    }

    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expired. Please sign in again.');

      const orderRes = await fetch('/api/firm/pricing/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          orgId: effectiveOrgId,
          tier: 'law_firm',
          billingCycle: 'monthly',
          additionalSeats: pricing.additionalSeats,
        }),
      });
      const order = await orderRes.json().catch(() => ({}));
      if (!orderRes.ok) throw new Error(order?.error || 'Could not initiate checkout.');

      const Razorpay = await loadRazorpayScript();

      const rzp = new Razorpay({
        key: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
        amount: order.amount,
        currency: 'INR',
        name: 'Draftee Firm Edition',
        description: `Monthly Plan (${pricing.totalSeats} seats, 500 pooled drafts)`,
        order_id: order.orderId,
        theme: { color: '#1d4ed8' },
        handler: async (resp: any) => {
          const verifyRes = await fetch('/api/razorpay/verify-firm', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              razorpay_order_id: resp.razorpay_order_id,
              razorpay_payment_id: resp.razorpay_payment_id,
              razorpay_signature: resp.razorpay_signature,
            }),
          });
          const verifyData = await verifyRes.json().catch(() => ({}));
          if (!verifyRes.ok || !verifyData.success) {
            setError(verifyData?.error || 'Payment verification failed.');
            return;
          }
          await refreshAccount();
          setSuccess(
            `Draftee Firm Edition renewed for 1 month (${verifyData.totalSeats ?? pricing.totalSeats} seats, ${FIRM_POOLED_DRAFTS_LIMIT} shared pooled drafts/month).`,
          );
        },
      });
      rzp.open();
    } catch (err: any) {
      setError(err?.message || 'Unable to start Firm checkout.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-[#142d57] px-4 py-10">
      <div className="max-w-3xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-8">
          <Link href="/firm/dashboard" className="text-sm text-[#1d4ed8] hover:underline">
            ← Back to Firm Dashboard
          </Link>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#526b91]">
            <Building2 className="w-4 h-4 text-[#1d4ed8]" />
            Organization Billing (Separate from Personal Plan)
          </span>
        </div>

        <div className="text-center mb-8">
          <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#142d57]">
            {plan.name}
          </h1>
          <p className="mt-2 text-sm sm:text-base text-[#526b91] max-w-2xl mx-auto">
            {plan.tagline}. Subscriptions belong to your organization, keeping every team member&apos;s personal account separate.
          </p>

          {firmWorkspaces.length > 0 && (
            <div className="mt-4 flex items-center justify-center gap-2 text-sm">
              <label htmlFor="firm-billing-org" className="text-[#526b91]">
                Organization:
              </label>
              <select
                id="firm-billing-org"
                value={effectiveOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                className="rounded-lg border border-[#d1e0f5] px-3 py-1.5 text-sm text-[#142d57] bg-white"
              >
                {firmWorkspaces.map((f) => (
                  <option key={f.orgId} value={f.orgId}>
                    {f.orgName} ({f.roleName})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {error && (
          <div className="mb-6 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}
        {success && (
          <div className="mb-6 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {success}
          </div>
        )}

        <div className="rounded-xl border border-[#1d4ed8] bg-[#f8fbff] p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-[#d1e0f5] pb-5">
            <div>
              <h2 className="text-xl font-semibold text-[#142d57]">One Monthly Plan. Complete Firm Access.</h2>
              <p className="text-sm text-[#526b91] mt-1">
                Includes {FIRM_INCLUDED_SEATS} active members &amp; {FIRM_POOLED_DRAFTS_LIMIT} shared pooled AI drafts/month.
              </p>
            </div>
            <div className="text-left sm:text-right">
              <span className="text-3xl sm:text-4xl font-bold text-[#142d57]">
                {formatInrFromPaise(FIRM_BASE_MONTHLY_PAISE)}
              </span>
              <span className="text-sm text-[#526b91]">/month</span>
              <p className="text-xs text-[#526b91] mt-0.5">
                + {formatInrFromPaise(FIRM_EXTRA_SEAT_MONTHLY_PAISE)} per additional active member/month
              </p>
            </div>
          </div>

          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {plan.features.map((feat) => (
              <li key={feat} className="flex items-start gap-2 text-sm text-[#142d57]">
                <Check className="w-4 h-4 text-[#1d4ed8] shrink-0 mt-0.5" />
                <span>{feat}</span>
              </li>
            ))}
          </ul>

          <div className="rounded-lg border border-[#d1e0f5] bg-white p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-[#142d57]">Monthly Seat Calculator</p>
                <p className="text-xs text-[#526b91] mt-0.5">
                  {loadingOrgInfo
                    ? 'Loading organization usage…'
                    : `Active members: ${activeMembers}${pendingInvites > 0 ? ` (${pendingInvites} pending invites)` : ''}${orgDraftsUsed != null ? ` • Shared drafts used: ${orgDraftsUsed} / ${orgDraftsLimit}` : ''}`}
                </p>
              </div>
              <div className="inline-flex items-center gap-2 rounded-lg border border-[#d1e0f5] bg-[#f8fbff] p-1">
                <button
                  type="button"
                  onClick={() => adjustSeats(-1)}
                  disabled={pricing.totalSeats <= minBillableSeats}
                  aria-label="Decrease seats"
                  className="p-1.5 rounded-md hover:bg-white disabled:opacity-40 cursor-pointer"
                >
                  <Minus className="w-4 h-4 text-[#142d57]" />
                </button>
                <span className="min-w-[4.5rem] text-center text-sm font-semibold text-[#142d57]">
                  {pricing.totalSeats} seats
                </span>
                <button
                  type="button"
                  onClick={() => adjustSeats(1)}
                  aria-label="Increase seats"
                  className="p-1.5 rounded-md hover:bg-white cursor-pointer"
                >
                  <Plus className="w-4 h-4 text-[#142d57]" />
                </button>
              </div>
            </div>

            <div className="space-y-2 border-t border-[#eef4fc] pt-3 text-sm">
              <div className="flex items-center justify-between text-[#526b91]">
                <span>Base Firm plan ({FIRM_INCLUDED_SEATS} seats, {FIRM_POOLED_DRAFTS_LIMIT} pooled drafts)</span>
                <span className="font-medium text-[#142d57]">{formatInrFromPaise(pricing.baseAmountPaise)}</span>
              </div>
              <div className="flex items-center justify-between text-[#526b91]">
                <span>
                  Additional seats beyond {FIRM_INCLUDED_SEATS} ({pricing.additionalSeats} × {formatInrFromPaise(pricing.extraSeatMonthlyPaise)})
                </span>
                <span className="font-medium text-[#142d57]">{formatInrFromPaise(pricing.additionalSeatsAmountPaise)}</span>
              </div>
              <div className="flex items-center justify-between border-t border-[#d1e0f5] pt-2 text-base font-semibold text-[#142d57]">
                <span>Total (Monthly, one-time payment)</span>
                <span>{formatInrFromPaise(pricing.totalAmountPaise)}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={startFirmCheckout}
            className="w-full rounded-lg bg-[#1d4ed8] px-4 py-3 text-sm sm:text-base font-semibold text-white hover:bg-[#1e40af] cursor-pointer disabled:opacity-60"
          >
            {busy ? 'Opening Razorpay Checkout…' : `Pay ${formatInrFromPaise(pricing.totalAmountPaise)} for 1 Month`}
          </button>

          <p className="text-center text-xs text-[#526b91]">
            One-time monthly payment via Razorpay with manual renewal. No AutoPay or recurring charges.
          </p>
        </div>
      </div>
    </div>
  );
}
