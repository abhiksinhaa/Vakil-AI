import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { adminDb } from '../../../../src/lib/supabaseAdmin';
import { fetchRazorpayOrder, fetchRazorpayPayment } from '../../../../src/lib/razorpayServer';
import { grantReferralRewardsForPayment } from '../../../../src/lib/referralRewards';
import { processCapturedPaymentWebhook } from '../../../../src/lib/razorpayExpiryHandlers';
import {
  cancelUserAutopayImmediately,
  processAutopayWebhookEvent,
  SUPPORTED_AUTOPAY_WEBHOOK_EVENTS,
} from '../../../../src/lib/autopayHandlers';
import {
  processRefundWebhookEvent,
  SUPPORTED_REFUND_WEBHOOK_EVENTS,
} from '../../../../src/lib/razorpayRefundHandlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isValidWebhookSignature(body: string, signature: string | null) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || !signature) return false;

  const expected = crypto.createHmac('sha256', secret).update(body).digest('hex');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  const signatureBuffer = Buffer.from(signature, 'utf8');

  return expectedBuffer.length === signatureBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, signatureBuffer);
}

export async function POST(req: Request) {
  const rawBody = await req.text();
  const signature = req.headers.get('x-razorpay-signature');

  if (!isValidWebhookSignature(rawBody, signature)) {
    return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 401 });
  }

  try {
    const payload = JSON.parse(rawBody);
    const event = payload?.event;

    if (event === 'payment.captured' || event === 'order.paid') {
      const db = adminDb();
      const result = await processCapturedPaymentWebhook(db, {
        paymentEntity: payload?.payload?.payment?.entity,
        orderEntity: payload?.payload?.order?.entity,
        fetchOrder: fetchRazorpayOrder,
        grantReferralRewards: grantReferralRewardsForPayment,
      });
      return NextResponse.json(result.body, { status: result.status });
    }

    if (typeof event === 'string' && SUPPORTED_AUTOPAY_WEBHOOK_EVENTS.has(event)) {
      const db = adminDb();
      const headerEventId = req.headers.get('x-razorpay-event-id')?.trim();
      const eventKey = headerEventId
        ? `${event}:${headerEventId}`
        : `${event}:${crypto.createHash('sha256').update(rawBody).digest('hex')}`;
      const result = await processAutopayWebhookEvent(db, {
        event,
        eventKey,
        payload,
        grantReferralRewards: grantReferralRewardsForPayment,
      });
      return NextResponse.json(result.body, { status: result.status });
    }

    if (typeof event === 'string' && SUPPORTED_REFUND_WEBHOOK_EVENTS.has(event)) {
      const db = adminDb();
      const headerEventId = req.headers.get('x-razorpay-event-id')?.trim();
      const eventKey = headerEventId
        ? `${event}:${headerEventId}`
        : `${event}:${crypto.createHash('sha256').update(rawBody).digest('hex')}`;
      const result = await processRefundWebhookEvent(db, {
        event,
        eventKey,
        payload,
        fetchPayment: fetchRazorpayPayment,
        markFirmRefunded: async (client, payment) =>
          client
            .from('organizations')
            .update({ refunded_at: new Date().toISOString() })
            .eq('plan_payment_id', payment.razorpay_payment_id)
            .is('refunded_at', null),
        cancelAutopay: cancelUserAutopayImmediately,
      });
      return NextResponse.json(result.body, { status: result.status });
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('[razorpay/webhook] Invalid payload or database error:', error);
    return NextResponse.json({ error: 'Invalid webhook payload' }, { status: 400 });
  }
}