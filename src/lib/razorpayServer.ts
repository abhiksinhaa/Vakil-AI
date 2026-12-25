import 'server-only';

export type RazorpayOrderSummary = {
  id: string;
  amount: number;
  currency: string;
  receipt?: string;
  status?: string;
  notes?: {
    plan?: string;
    userId?: string;
    billingCycle?: string;
    flashSaleApplied?: string;
    pricingVersion?: string;
  };
};

export type RazorpaySubscriptionSummary = {
  id: string;
  entity?: string;
  plan_id: string;
  status: string;
  total_count?: number;
  paid_count?: number;
  remaining_count?: number;
  start_at?: number | null;
  charge_at?: number | null;
  current_start?: number | null;
  current_end?: number | null;
  ended_at?: number | null;
  short_url?: string | null;
  notes?: Record<string, string>;
};

export type RazorpayPaymentSummary = {
  id: string;
  amount: number;
  currency?: string;
  status: string;
  order_id?: string | null;
  invoice_id?: string | null;
  subscription_id?: string | null;
  captured?: boolean;
};

export function getRazorpayAuthHeader() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) return null;
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
}

function requireRazorpayAuthHeader() {
  const auth = getRazorpayAuthHeader();
  if (!auth) {
    throw new Error('Razorpay keys not configured');
  }
  return auth;
}

export async function fetchRazorpayOrder(orderId: string): Promise<RazorpayOrderSummary> {
  const auth = requireRazorpayAuthHeader();
  const upstream = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}`, {
    headers: { Authorization: auth },
    cache: 'no-store',
  });

  const data = await upstream.json();
  if (!upstream.ok) {
    throw new Error(data?.error?.description || 'Unable to fetch Razorpay order');
  }

  return data as RazorpayOrderSummary;
}

export async function createRazorpaySubscription(params: {
  planId: string;
  totalCount: number;
  startAt?: number;
  customerNotify?: 0 | 1;
  notes?: Record<string, string>;
}): Promise<RazorpaySubscriptionSummary> {
  const auth = requireRazorpayAuthHeader();
  const payload: Record<string, unknown> = {
    plan_id: params.planId,
    total_count: params.totalCount,
    customer_notify: params.customerNotify ?? 1,
  };
  if (typeof params.startAt === 'number' && Number.isFinite(params.startAt)) {
    payload.start_at = Math.floor(params.startAt);
  }
  if (params.notes) {
    payload.notes = params.notes;
  }

  const upstream = await fetch('https://api.razorpay.com/v1/subscriptions', {
    method: 'POST',
    headers: {
      Authorization: auth,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
  });

  const data = await upstream.json();
  if (!upstream.ok) {
    throw new Error(data?.error?.description || 'Unable to create Razorpay subscription');
  }

  return data as RazorpaySubscriptionSummary;
}

export async function fetchRazorpaySubscription(subscriptionId: string): Promise<RazorpaySubscriptionSummary> {
  const auth = requireRazorpayAuthHeader();
  const upstream = await fetch(
    `https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(subscriptionId)}`,
    {
      headers: { Authorization: auth },
      cache: 'no-store',
    },
  );

  const data = await upstream.json();
  if (!upstream.ok) {
    throw new Error(data?.error?.description || 'Unable to fetch Razorpay subscription');
  }

  return data as RazorpaySubscriptionSummary;
}

export async function fetchRazorpayPayment(paymentId: string): Promise<RazorpayPaymentSummary> {
  const auth = requireRazorpayAuthHeader();
  const upstream = await fetch(
    `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`,
    {
      headers: { Authorization: auth },
      cache: 'no-store',
    },
  );

  const data = await upstream.json();
  if (!upstream.ok) {
    throw new Error(data?.error?.description || 'Unable to fetch Razorpay payment');
  }

  return data as RazorpayPaymentSummary;
}

export async function cancelRazorpaySubscription(
  subscriptionId: string,
  options: { cancelAtCycleEnd: boolean },
): Promise<RazorpaySubscriptionSummary> {
  const auth = requireRazorpayAuthHeader();
  const upstream = await fetch(
    `https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`,
    {
      method: 'POST',
      headers: {
        Authorization: auth,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        cancel_at_cycle_end: options.cancelAtCycleEnd ? 1 : 0,
      }),
      cache: 'no-store',
    },
  );

  const data = await upstream.json();
  if (!upstream.ok) {
    throw new Error(data?.error?.description || 'Unable to cancel Razorpay subscription');
  }

  return data as RazorpaySubscriptionSummary;
}
