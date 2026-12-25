'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import Navbar from './Navbar';
import FirmDraftUsageNotice from './FirmDraftUsageNotice';
import { useApp } from '../context/AppContext';
import {
  fetchAutopayStatus,
  startAutopayCheckout,
  startCheckout,
  type AutopayStatusResponse,
} from '../lib/razorpay';
import { createClient } from '../lib/supabase';
import { getFreeTrialStatus, PLAN_CONFIG } from '../lib/plans';
import { getEffectivePlan } from '../lib/planExpiry';
import { checkDraftAllowance } from '../lib/userAccount';

console.log('SUPABASE URL:', process.env.NEXT_PUBLIC_SUPABASE_URL)
console.log('SUPABASE KEY exists:', !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)

const PLANS = [
  {
    key: 'basic',
    label: PLAN_CONFIG.basic.label,
    monthlyAmount: PLAN_CONFIG.basic.monthlyAmount,
    annualAmount: PLAN_CONFIG.basic.annualAmount,
    drafts: `${PLAN_CONFIG.basic.draftsLimit} drafts/month`,
    features: PLAN_CONFIG.basic.features,
  },
  {
    key: 'pro',
    label: PLAN_CONFIG.pro.label,
    monthlyAmount: PLAN_CONFIG.pro.monthlyAmount,
    annualAmount: PLAN_CONFIG.pro.annualAmount,
    drafts: `${PLAN_CONFIG.pro.draftsLimit} drafts/month`,
    features: PLAN_CONFIG.pro.features,
    isPopular: true,
  },
  {
    key: 'firm',
    label: PLAN_CONFIG.firm.label,
    monthlyAmount: PLAN_CONFIG.firm.monthlyAmount,
    annualAmount: PLAN_CONFIG.firm.annualAmount,
    drafts: `${PLAN_CONFIG.firm.draftsLimit} pooled drafts/month`,
    features: PLAN_CONFIG.firm.features,
  },
] as const;

function formatRupees(amountPaise: number) {
  return `₹${(amountPaise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

function annualSavingsPercent(monthlyAmount: number, annualAmount: number) {
  return Math.round(((monthlyAmount * 12 - annualAmount) / (monthlyAmount * 12)) * 100);
}

interface PricingPageProps {
  paywall?: boolean;
  notice?: string | null;
  onClose?: () => void;
}

export default function PricingPage({ paywall = false, notice, onClose }: PricingPageProps) {
  const { session, profile, refreshAccount } = useApp();
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [freeAllowance, setFreeAllowance] = useState<Awaited<ReturnType<typeof checkDraftAllowance>> | null>(null);

  const [currentPlan, setCurrentPlan] = useState<string>('Free');
  const [dbPlan, setDbPlan] = useState<string>('free');
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('annual');
  const [selectedPlanKey, setSelectedPlanKey] = useState<'basic' | 'pro' | 'firm'>('pro');
  const [hasManualSelection, setHasManualSelection] = useState(false);
  const [autopayStatus, setAutopayStatus] = useState<AutopayStatusResponse | null>(null);
  const [autopayLoading, setAutopayLoading] = useState<string | null>(null);

  useEffect(() => {
    if (session?.user?.id) {
      refreshAccount().catch(err => console.error('Failed to refresh account on pricing page mount', err));
    }
  }, [session?.user?.id]); // Only run when the authenticated user changes

  useEffect(() => {
    if (!session?.user?.id) {
      setAutopayStatus(null);
      return;
    }
    fetchAutopayStatus()
      .then((status) => setAutopayStatus(status))
      .catch((err) => console.error('Failed to load autopay status:', err));
  }, [session?.user?.id]);

  useEffect(() => {
    if (!session?.user?.id) return;
    checkDraftAllowance()
      .then(setFreeAllowance)
      .catch((err) => console.error('Failed to load pricing allowance:', err));
  }, [session?.user?.id]);

  // Calculate formatted plan for display
  useEffect(() => {
    const fetchFreshPlan = async () => {
      if (!session?.user?.id) return;
      try {
        const { data } = await createClient()
          .from('profiles')
          .select('plan, drafts_limit, plan_expires_at, org_id, organizations(*)')
          .eq('id', session.user.id)
          .single();
        if (data) {
          const effectivePlan = getEffectivePlan(data);
          setDbPlan(effectivePlan);
          setCurrentPlan(PLAN_CONFIG[effectivePlan].label);
        }
      } catch (err) {
        console.error('Failed to fetch fresh plan', err);
      }
    };
    fetchFreshPlan();
  }, [session?.user?.id]);

  const handleSubscribe = async (plan: 'basic' | 'pro' | 'firm') => {
    if (!session?.user?.id) {
      setError('Please sign in to purchase.');
      return;
    }

    if (autopayStatus?.liveBlocked) {
      setError('You already have an active Autopay subscription. Cancel autopay in Profile before changing plans or making a one-time purchase.');
      return;
    }

    setLoadingPlan(plan);
    setError(null);
    setMessage(null);

    try {
      await startCheckout({
        plan,
        billingCycle,
        userId: session.user.id,
        userEmail: session.user.email,
        userName: profile?.full_name || session.user.email,
        onSuccess: async (response: any) => {
          await refreshAccount();
          await new Promise((resolve) => window.setTimeout(resolve, 250));
          await refreshAccount();
          window.location.href = '/dashboard?payment=success&pid=' + (response?.razorpay_payment_id || '');
        },
      });
    } catch (err: any) {
      setError(err?.message || 'Unable to start checkout.');
    } finally {
      setLoadingPlan(null);
    }
  };

  const handleStartAutopay = async (plan: 'basic' | 'pro' | 'test', cycle: 'monthly' | 'annual') => {
    if (!session?.user?.id) {
      setError('Please sign in to set up Autopay.');
      return;
    }

    setAutopayLoading(plan);
    setError(null);
    setMessage(null);

    try {
      await startAutopayCheckout({
        plan,
        billingCycle: cycle,
        userEmail: session.user.email,
        userName: profile?.full_name || session.user.email,
        onSuccess: async (result) => {
          await refreshAccount();
          const refreshed = await fetchAutopayStatus().catch(() => null);
          if (refreshed) setAutopayStatus(refreshed);
          if (result?.deferredStartAt) {
            setMessage(
              `Autopay mandate saved. Your first charge starts after ${new Date(result.deferredStartAt).toLocaleDateString('en-IN')}.`,
            );
          } else {
            window.location.href = '/dashboard?payment=success';
          }
        },
      });
    } catch (err: any) {
      setError(err?.message || 'Unable to start Autopay.');
    } finally {
      setAutopayLoading(null);
    }
  };

  const effectiveProfilePlan = getEffectivePlan(profile);
  const activePlanKey = dbPlan !== 'free' ? getEffectivePlan({ plan: dbPlan }) : effectiveProfilePlan;

  useEffect(() => {
    if (hasManualSelection) return;
    if (activePlanKey === 'basic' || activePlanKey === 'pro' || activePlanKey === 'firm') {
      setSelectedPlanKey(activePlanKey);
    } else {
      setSelectedPlanKey('pro');
    }
  }, [activePlanKey, hasManualSelection]);

  const trial = activePlanKey === 'free' ? getFreeTrialStatus(profile?.created_at) : null;
  const trialActive = Boolean(trial?.active);
  const freeEnded = Boolean(trial && !trial.active) ||
    (activePlanKey === 'free' && freeAllowance?.remaining === 0);
  const displayedCurrentPlan = activePlanKey === 'free'
    ? trialActive
      ? '7-Day Free Trial'
      : freeEnded
        ? 'Free ended'
        : 'Free'
    : PLAN_CONFIG[activePlanKey].label;

  const getPlanDetails = (plan: (typeof PLANS)[number]) => {
    const isActivePlan = activePlanKey === plan.key;
    const storedPaidLimit = plan.key === 'firm'
      ? profile?.organizations?.drafts_limit ?? profile?.drafts_limit
      : profile?.drafts_limit;
    const currentPaidLimit = isActivePlan && typeof storedPaidLimit === 'number'
      ? storedPaidLimit
      : null;
    const draftDescription = currentPaidLimit !== null
      ? `${currentPaidLimit}${plan.key === 'firm' ? ' pooled' : ''} drafts/month`
      : plan.drafts;
    const features = currentPaidLimit !== null
      ? [`${currentPaidLimit}${plan.key === 'firm' ? ' pooled' : ''} drafts/month`, ...plan.features.slice(1)]
      : plan.features;

    return {
      isActivePlan,
      displayName: plan.label,
      draftDescription,
      features,
    };
  };

  const selectedPlan = PLANS.find((plan) => plan.key === selectedPlanKey) ?? PLANS[1];
  const selectedDetails = getPlanDetails(selectedPlan);
  const autopaySub = autopayStatus?.subscription ?? null;
  const autopayLiveBlocked = Boolean(autopayStatus?.liveBlocked);
  const autopayOpenCycleRunning = Boolean(
    autopaySub && ['authenticated', 'active', 'pending', 'halted'].includes(autopaySub.status),
  );
  const autopayAvailableForSelected =
    Boolean(autopayStatus?.eligible) &&
    selectedPlan.key !== 'firm' &&
    Boolean(
      selectedPlan.key === 'basic'
        ? autopayStatus?.availablePlans?.basic?.[billingCycle]
        : autopayStatus?.availablePlans?.pro?.[billingCycle],
    );
  const existingPaidExpiryText =
    activePlanKey !== 'free' && profile?.plan_expires_at && new Date(profile.plan_expires_at) > new Date()
      ? new Date(profile.plan_expires_at).toLocaleDateString('en-IN')
      : null;

  return (
    <div
      className={paywall
        ? 'fixed inset-0 z-[100] overflow-y-auto bg-white px-3 py-4 sm:px-6'
        : 'min-h-screen bg-white flex flex-col'}
      onClick={paywall ? (event) => {
        if (event.target === event.currentTarget) onClose?.();
      } : undefined}
      role={paywall ? 'dialog' : undefined}
      aria-modal={paywall ? true : undefined}
      aria-label={paywall ? 'Unlock Premium to draft more' : undefined}
    >
      {!paywall && <Navbar />}
      {paywall && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close pricing"
          className="fixed right-4 top-4 z-[110] rounded-md border border-border bg-white px-3 py-2 text-sm text-cream hover:text-gold"
        >
          Close
        </button>
      )}

      <div className={`${paywall ? 'mx-auto w-full max-w-4xl px-2 py-8 sm:px-4' : 'flex-1 w-full px-4 py-8 sm:py-10'} flex flex-col items-center justify-center`}>
        <div className="w-full max-w-3xl">
          <div className="text-center mb-6">
            <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight px-2 py-2 text-cream">
              {paywall ? 'Unlock Premium to draft more' : 'Choose Your Premium Plan'}
            </h1>
            <p className="text-cream/80 text-sm sm:text-base max-w-2xl mx-auto leading-relaxed">
              {paywall
                ? notice || 'Upgrade your plan to continue drafting.'
                : 'Unlock higher monthly draft limits with secure Razorpay checkout.'}
            </p>
          </div>

          <div className="mb-5 border-y border-border px-4 py-3 text-sm text-cream/90 text-center">
            Current plan: <span className="font-semibold text-gold">{displayedCurrentPlan}</span>
          </div>

          <div className="flex flex-col items-center justify-center gap-2 mb-6">
            <div className="keep-box bg-white p-1 rounded-md border border-border inline-flex">
              <button
                onClick={() => setBillingCycle('monthly')}
                aria-pressed={billingCycle === 'monthly'}
                className={`keep-action-box px-6 py-2 rounded-md text-sm font-medium transition-colors ${billingCycle === 'monthly' ? 'bg-gold text-white' : 'text-cream/70 hover:text-cream'}`}
              >
                Monthly
              </button>
              <button
                onClick={() => setBillingCycle('annual')}
                aria-pressed={billingCycle === 'annual'}
                className={`keep-action-box px-6 py-2 rounded-md text-sm font-medium transition-colors ${billingCycle === 'annual' ? 'bg-gold text-white' : 'text-cream/70 hover:text-cream'}`}
              >
                Annual
              </button>
            </div>
            {billingCycle === 'annual' && (
              <span className="text-xs font-semibold text-gold">
                Best Value
              </span>
            )}
          </div>

          {message ? <div className="mb-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">{message}</div> : null}
          {error ? <div className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-600">{error}</div> : null}

          <FirmDraftUsageNotice
            enabled={activePlanKey === 'firm'}
            className="mx-auto mb-5"
          />

          <div
            role="radiogroup"
            aria-label="Subscription plans"
            className="grid grid-cols-3 gap-2 sm:gap-3"
          >
            {PLANS.map((plan) => {
              const { isActivePlan, displayName } = getPlanDetails(plan);
              const isSelected = selectedPlanKey === plan.key;

              return (
                <button
                  key={plan.key}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => {
                    setHasManualSelection(true);
                    setSelectedPlanKey(plan.key);
                  }}
                  style={{ borderRadius: 10 }}
                  className={`keep-control min-w-0 flex flex-col items-center justify-between px-2 py-3 sm:px-3 sm:py-3.5 text-center transition-colors ${
                    isSelected
                      ? 'border border-[#1d4ed8] bg-[#1d4ed8] text-white'
                      : 'border border-border bg-white text-cream hover:border-gold/50'
                  }`}
                >
                  <div className="flex min-h-[16px] flex-wrap items-center justify-center gap-1 mb-1">
                    {'isPopular' in plan && plan.isPopular && (
                      <span className={`text-[9px] sm:text-[10px] font-semibold uppercase tracking-wide leading-tight ${isSelected ? 'text-white' : 'text-cream'}`}>
                        Most Popular
                      </span>
                    )}
                    {isActivePlan && (
                      <span className={`text-[9px] sm:text-[10px] font-semibold uppercase tracking-wide leading-tight ${isSelected ? 'text-white' : 'text-cream'}`}>
                        Current Plan
                      </span>
                    )}
                  </div>

                  <span className={`text-xs sm:text-base font-bold leading-snug ${isSelected ? 'text-white' : 'text-cream'}`}>
                    {displayName}
                  </span>

                  <div className="mt-1.5 sm:mt-2">
                    <p className={`text-base sm:text-xl font-extrabold leading-tight whitespace-nowrap ${isSelected ? 'text-white' : 'text-cream'}`}>
                      {formatRupees(billingCycle === 'annual' ? plan.annualAmount : plan.monthlyAmount)}
                      <span className={`block text-[10px] sm:text-[11px] font-medium mt-0.5 ${isSelected ? 'text-white' : 'text-cream/75'}`}>
                        /{billingCycle === 'annual' ? 'year' : 'month'}
                      </span>
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="mt-6 border-t border-border pt-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
              <p className="text-sm font-medium text-cream">{selectedDetails.draftDescription}</p>
              {billingCycle === 'annual' ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-cream/75">
                  <span>{formatRupees(Math.round(selectedPlan.annualAmount / 12))}/month effective</span>
                  <span className="font-semibold text-gold">
                    Save {annualSavingsPercent(selectedPlan.monthlyAmount, selectedPlan.annualAmount)}% vs monthly
                  </span>
                </div>
              ) : null}
            </div>

            <ul className="space-y-2 text-sm text-cream/80 mb-6">
              {selectedDetails.features.map((feature) => (
                <li key={feature} className="flex items-start gap-2.5">
                  <span aria-hidden="true" className="text-gold font-bold leading-5">✓</span>
                  <span>{feature}</span>
                </li>
              ))}
            </ul>

            {autopayLiveBlocked ? (
              <div className="keep-box w-full border border-[#1d5ed8]/40 bg-[#f8fbff] px-4 py-3.5 text-center text-sm text-[#142d57]">
                <p className="font-semibold">Autopay is currently active on your account.</p>
                <p className="mt-1 text-xs text-[#142d57]/75">
                  Cancel autopay in Profile before changing plans or making a one-time purchase.
                </p>
                <Link
                  href="/profile"
                  className="mt-2 inline-block text-xs font-semibold text-[#1d5ed8] underline"
                >
                  Go to Profile to cancel autopay
                </Link>
              </div>
            ) : selectedDetails.isActivePlan ? (
              <div className="keep-box w-full py-3.5 text-center text-sm sm:text-base font-semibold text-gold border-gold/40">
                Current Plan
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleSubscribe(selectedPlan.key)}
                disabled={loadingPlan === selectedPlan.key}
                style={{ borderRadius: 10 }}
                className="keep-action-box w-full bg-gold border border-gold px-6 py-3.5 text-sm sm:text-base font-semibold text-white transition hover:bg-gold/90 disabled:opacity-60"
              >
                {loadingPlan === selectedPlan.key ? 'Processing...' : 'Buy Now'}
              </button>
            )}

            {autopayAvailableForSelected && !autopayOpenCycleRunning ? (
              <div className="mt-4 keep-box rounded-md border border-[#d1e0f5] bg-[#f8fbff] p-4 text-sm text-[#142d57]">
                <p className="font-semibold">Or set up Autopay (Auto-renewal)</p>
                <ul className="mt-2 space-y-1 text-xs text-[#142d57]/80">
                  <li>
                    Amount &amp; frequency:{' '}
                    <strong>
                      {formatRupees(billingCycle === 'annual' ? selectedPlan.annualAmount : selectedPlan.monthlyAmount)}
                    </strong>{' '}
                    every <strong>{billingCycle === 'annual' ? 'year' : 'month'}</strong>.
                  </li>
                  <li>Auto-renewal: Renews automatically until you cancel.</li>
                  {existingPaidExpiryText ? (
                    <li>
                      Current plan timing: Your first Autopay charge starts after {existingPaidExpiryText}.
                    </li>
                  ) : null}
                  <li>
                    How to cancel: Go to <strong>Profile → Cancel autopay</strong> anytime. Your access stays active until the paid period ends (or cancels immediately if before your first charge).
                  </li>
                </ul>
                <button
                  type="button"
                  onClick={() => void handleStartAutopay(selectedPlan.key as 'basic' | 'pro', billingCycle)}
                  disabled={autopayLoading !== null}
                  className="mt-3 w-full rounded-md border border-[#1d5ed8] bg-white px-4 py-2.5 text-sm font-semibold text-[#1d5ed8] hover:bg-[#1d5ed8] hover:text-white transition disabled:opacity-60"
                >
                  {autopayLoading === selectedPlan.key
                    ? 'Setting up Autopay...'
                    : `Enable ${selectedDetails.displayName} Autopay (${formatRupees(billingCycle === 'annual' ? selectedPlan.annualAmount : selectedPlan.monthlyAmount)}/${billingCycle === 'annual' ? 'yr' : 'mo'})`}
                </button>
              </div>
            ) : null}

            {autopayStatus?.eligible && autopayStatus.canUseTestPlan && !autopayOpenCycleRunning ? (
              <div className="mt-4 keep-box rounded-md border border-[#d1e0f5] bg-white p-4 text-sm text-[#142d57]">
                <p className="font-semibold">Admin Test Plan (Autopay)</p>
                <ul className="mt-2 space-y-1 text-xs text-[#142d57]/80">
                  <li>Amount &amp; frequency: <strong>₹1</strong> every <strong>month</strong>.</li>
                  <li>Entitlement: Grants <strong>Basic</strong> plan for 1 month on successful charge.</li>
                  <li>Auto-renewal &amp; cancel: Renews monthly until cancelled via <strong>Profile → Cancel autopay</strong>.</li>
                </ul>
                <button
                  type="button"
                  onClick={() => void handleStartAutopay('test', 'monthly')}
                  disabled={autopayLoading !== null}
                  className="mt-3 w-full rounded-md border border-[#1d5ed8] bg-[#1d5ed8] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d5ed8]/90 transition disabled:opacity-60"
                >
                  {autopayLoading === 'test' ? 'Starting ₹1 Test Autopay...' : 'Start ₹1 Test Autopay (Admin)'}
                </button>
              </div>
            ) : null}
          </div>

          <div className="mt-8 flex flex-wrap justify-center gap-4">
            {paywall ? (
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center justify-center rounded-md border border-gold/40 px-6 py-3 text-sm font-medium text-gold hover:bg-gold hover:text-white transition-colors"
              >
                Maybe later
              </button>
            ) : (
              <Link href="/dashboard" className="inline-flex items-center justify-center rounded-md border border-gold/40 px-6 py-3 text-sm font-medium text-gold hover:bg-gold hover:text-white transition-colors">
                Return to Dashboard
              </Link>
            )}
            
            {process.env.NODE_ENV === 'development' && (
              <button
                onClick={async () => {
                  if (!session?.user) {
                    console.error('User is null!')
                    alert('Not logged in!')
                    return
                  }
                  console.log('User ID:', session.user.id)
                  
                  const res = await fetch('/api/razorpay/verify', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      razorpay_order_id: 'test_order_123',
                      razorpay_payment_id: 'test_payment_123',
                      razorpay_signature: 'test_skip',
                      plan: 'basic',
                      userId: session.user.id,
                    }),
                  })
                  const result = await res.json()
                  console.log('Test verify result:', result)
                  if (result.success) {
                    window.location.href = '/dashboard?payment=success'
                  }
                }}
                style={{
                  background: 'red', color: 'white',
                  padding: '10px 20px', borderRadius: '8px',
                  border: 'none', cursor: 'pointer',
                  marginTop: '20px'
                }}
              >
                [DEV] Test Plan Update
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
