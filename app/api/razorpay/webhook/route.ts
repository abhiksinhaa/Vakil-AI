import { NextResponse } from 'next/server';
import { adminDb } from '../../../../src/lib/supabaseAdmin';
import { fetchRazorpayOrder, fetchRazorpayPayment } from '../../../../src/lib/razorpayServer';
import { grantReferralRewardsForPayment } from '../../../../src/lib/referralRewards';
import { processCapturedPaymentWebhook } from '../../../../src/lib/razorpayExpiryHandlers';
import {
  processRefundWebhookEvent,
  SUPPORTED_REFUND_WEBHOOK_EVENTS,
} from '../../../../src/lib/razorpayRefundHandlers';
import { handleRazorpayWebhookPost } from '../../../../src/lib/razorpayWebhookHandler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SUPPORTED_CAPTURE_WEBHOOK_EVENTS = new Set([
  'payment.captured',
  'order.paid',
]);

export async function POST(req: Request) {
  const response = await handleRazorpayWebhookPost(req, {
    adminDb,
    supportedCaptureEvents: SUPPORTED_CAPTURE_WEBHOOK_EVENTS,
    supportedRefundEvents: SUPPORTED_REFUND_WEBHOOK_EVENTS,
    processCapturedPaymentWebhook,
    processRefundWebhookEvent,
    fetchOrder: fetchRazorpayOrder,
    fetchPayment: fetchRazorpayPayment,
    grantReferralRewards: grantReferralRewardsForPayment,
    markFirmRefunded: (client, payment) =>
      client
        .from('organizations')
        .update({ refunded_at: new Date().toISOString() })
        .eq('plan_payment_id', payment.razorpay_payment_id)
        .is('refunded_at', null),
  });

  const body = await response.json();
  return NextResponse.json(body, { status: response.status });
}
