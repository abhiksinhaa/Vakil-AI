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

export async function fetchRazorpayOrder(orderId: string): Promise<RazorpayOrderSummary> {
  const auth = getRazorpayAuthHeader();
  if (!auth) {
    throw new Error('Razorpay keys not configured');
  }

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

export async function fetchRazorpayPayment(paymentId: string): Promise<RazorpayPaymentSummary> {
  const auth = getRazorpayAuthHeader();
  if (!auth) {
    throw new Error('Razorpay keys not configured');
  }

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
