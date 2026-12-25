import { PLAN_CONFIG } from './plans';

interface CheckoutOptions {
  plan: 'basic' | 'pro' | 'firm' | 'firm_seat';
  billingCycle?: 'monthly' | 'annual';
  userId: string;
  userEmail?: string | null;
  userName?: string | null;
  onSuccess?: (response?: any) => Promise<void> | void;
}

declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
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
    script.onerror = () => reject(new Error('Razorpay SDK failed to load'));
    document.body.appendChild(script);
  });
}

export async function startCheckout({ plan, billingCycle = 'monthly', userId, userEmail, userName, onSuccess }: CheckoutOptions) {
  const razorpayKey = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
  const supabase = (await import('./supabase')).createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    throw new Error('Please sign in again before paying.');
  }

  // 1. Create Order
  const orderRes = await fetch('/api/razorpay/create-order', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({ plan, billingCycle }),
  });

  const orderData = await orderRes.json();
  if (!orderRes.ok) {
    throw new Error(orderData?.error || 'Could not create payment order');
  }

  // 2. Load SDK
  const Razorpay = await loadRazorpayScript();
  await new Promise(resolve => setTimeout(resolve, 2000));
  const planLabel = plan === 'firm_seat' ? 'Firm extra seat' : `${PLAN_CONFIG[plan].label} plan`;

  // 3. Initialize Razorpay and open checkout
  return new Promise((resolve, reject) => {
    const options = {
      key: razorpayKey,
      amount: orderData.amount,
      currency: 'INR',
      name: 'Draftee',
      description: `${planLabel} - ${billingCycle === 'annual' ? 'Annual' : 'Monthly'}`,
      order_id: orderData.orderId,
      prefill: {
        email: userEmail || '',
        name: userName || '',
      },
      theme: { color: '#1d5ed8' },
      handler: async (response: any) => {
        console.log('=== PAYMENT HANDLER CALLED ===');
        console.log('Response:', response);
        try {
          // 4. Verify payment
          console.log('Calling verify API...');
          const verifyRes = await fetch('/api/razorpay/verify', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
              plan,
              billingCycle,
              userId,
              amount: orderData.amount,
            }),
          });
          
          const verifyData = await verifyRes.json();
          console.log('Verify result:', verifyData);
          if (!verifyRes.ok || !verifyData.success) {
            alert('Payment successful but plan activation failed. ' +
              'Please contact support at drafteebusiness@gmail.com ' +
              'with your payment ID: ' + response.razorpay_payment_id);
            return;
          }
          
          await onSuccess?.(response);
          resolve(response);
        } catch (err) {
          reject(err);
        }
      },
      modal: {
        ondismiss: () => reject(new Error('Payment cancelled')),
      },
    };

    try {
      const rzp = new Razorpay(options);
      rzp.on('payment.failed', (res: any) => {
        reject(new Error(res.error?.description || 'Payment failed'));
      });
      rzp.open();
    } catch (err) {
      console.error('Razorpay init error:', err);
      reject(new Error('Payment could not be initialized'));
    }
  });
}

export type AutopayStatusResponse = {
  eligible: boolean;
  canUseTestPlan: boolean;
  availablePlans: {
    basic: { monthly: boolean; annual: boolean };
    pro: { monthly: boolean; annual: boolean };
    test: { monthly: boolean };
  };
  liveBlocked: boolean;
  subscription: {
    id: string;
    plan: 'basic' | 'pro' | 'test';
    grantedPlan: 'basic' | 'pro';
    billingCycle: 'monthly' | 'annual';
    status: 'created' | 'authenticated' | 'active' | 'pending' | 'halted' | 'cancelled' | 'completed';
    isTest: boolean;
    cancelAtPeriodEnd: boolean;
    startAt: string | null;
    currentStart: string | null;
    currentEnd: string | null;
    hasCharged: boolean;
    cancelledAt: string | null;
  } | null;
};

export async function fetchAutopayStatus(): Promise<AutopayStatusResponse | null> {
  const supabase = (await import('./supabase')).createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) return null;

  const res = await fetch('/api/razorpay/subscriptions/status', {
    headers: { Authorization: `Bearer ${session.access_token}` },
    cache: 'no-store',
  });
  if (!res.ok) return null;
  return res.json();
}

export async function startAutopayCheckout(options: {
  plan: 'basic' | 'pro' | 'test';
  billingCycle?: 'monthly' | 'annual';
  userEmail?: string | null;
  userName?: string | null;
  onSuccess?: (result: any) => Promise<void> | void;
}) {
  const { plan, billingCycle = 'monthly', userEmail, userName, onSuccess } = options;
  const razorpayKey = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
  const supabase = (await import('./supabase')).createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    throw new Error('Please sign in again before setting up Autopay.');
  }

  const createRes = await fetch('/api/razorpay/subscriptions/create', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({ plan, billingCycle }),
  });
  const createData = await createRes.json().catch(() => ({}));
  if (!createRes.ok || !createData?.subscriptionId) {
    throw new Error(createData?.error || 'Could not start Autopay subscription.');
  }

  const Razorpay = await loadRazorpayScript();
  const planTitle =
    plan === 'test'
      ? 'Basic Test Autopay (₹1/month)'
      : `${PLAN_CONFIG[plan].label} Autopay`;

  return new Promise((resolve, reject) => {
    const rzpOptions = {
      key: razorpayKey,
      subscription_id: createData.subscriptionId,
      name: 'Draftee',
      description: `${planTitle} — ${billingCycle === 'annual' ? 'Annual auto-renewal' : 'Monthly auto-renewal'}`,
      prefill: {
        email: userEmail || '',
        name: userName || '',
      },
      theme: { color: '#1d5ed8' },
      handler: async (response: any) => {
        try {
          const verifyRes = await fetch('/api/razorpay/subscriptions/verify', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_subscription_id: response.razorpay_subscription_id,
              razorpay_signature: response.razorpay_signature,
            }),
          });
          const verifyData = await verifyRes.json().catch(() => ({}));
          if (!verifyRes.ok || !verifyData.success) {
            throw new Error(
              verifyData?.error ||
                'Autopay verification failed. Please check Profile or contact support.',
            );
          }
          await onSuccess?.(verifyData);
          resolve(verifyData);
        } catch (err) {
          reject(err);
        }
      },
      modal: {
        ondismiss: () => reject(new Error('Autopay setup cancelled')),
      },
    };

    try {
      const rzp = new Razorpay(rzpOptions);
      rzp.on('payment.failed', (res: any) => {
        reject(new Error(res.error?.description || 'Autopay setup failed'));
      });
      rzp.open();
    } catch (err) {
      console.error('Razorpay subscription init error:', err);
      reject(new Error('Autopay could not be initialized'));
    }
  });
}

export async function cancelAutopaySubscriptionClient() {
  const supabase = (await import('./supabase')).createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    throw new Error('Please sign in again.');
  }

  const res = await fetch('/api/razorpay/subscriptions/cancel', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Could not cancel Autopay.');
  }
  return data;
}
