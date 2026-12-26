import crypto from 'node:crypto';
import type { RazorpayOrderSummary } from './razorpayServer';
import type { RefundWebhookPaymentRecord, RazorpayPaymentWithRefunds } from './razorpayRefundHandlers';

export function isValidRazorpayWebhookSignature(
  rawBody: Buffer | string,
  signature: string | null,
  webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET,
): boolean {
  const secret = webhookSecret?.trim();
  const normalizedSignature = signature?.trim().toLowerCase() ?? '';
  if (!secret || !normalizedSignature) return false;

  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  const signatureBuffer = Buffer.from(normalizedSignature, 'utf8');

  return (
    expectedBuffer.length === signatureBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, signatureBuffer)
  );
}

function getEntityStatus(payload: any): string | null {
  return (
    payload?.payload?.subscription?.entity?.status ??
    payload?.payload?.payment?.entity?.status ??
    payload?.payload?.refund?.entity?.status ??
    null
  );
}

function formatSafeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
    return (error as { message: string }).message;
  }
  return String(error);
}

export type RazorpayWebhookRouteDeps = {
  adminDb: () => any;
  webhookSecret?: string;
  supportedCaptureEvents?: Set<string>;
  supportedAutopayEvents: Set<string>;
  supportedRefundEvents: Set<string>;
  processCapturedPaymentWebhook: (
    db: any,
    params: {
      paymentEntity: Record<string, any> | null | undefined;
      orderEntity?: Record<string, any> | null | undefined;
      fetchOrder: (orderId: string) => Promise<RazorpayOrderSummary>;
      grantReferralRewards?: (db: any, paymentId: string) => Promise<void>;
    },
  ) => Promise<{ status: number; body: Record<string, unknown> }>;
  processAutopayWebhookEvent: (
    db: any,
    params: {
      event: string;
      eventKey: string;
      payload: any;
      grantReferralRewards?: (db: any, paymentId: string) => Promise<void>;
    },
  ) => Promise<{ status: number; body: Record<string, unknown> }>;
  processRefundWebhookEvent: (
    db: any,
    params: {
      event: string;
      eventKey?: string;
      payload: any;
      fetchPayment?: (paymentId: string) => Promise<RazorpayPaymentWithRefunds>;
      markFirmRefunded?: (db: any, payment: RefundWebhookPaymentRecord) => Promise<{ error: any }>;
      cancelAutopay?: any;
    },
  ) => Promise<{ status: number; body: Record<string, unknown> }>;
  fetchOrder: (orderId: string) => Promise<RazorpayOrderSummary>;
  fetchPayment: (paymentId: string) => Promise<RazorpayPaymentWithRefunds>;
  grantReferralRewards: (db: any, paymentId: string) => Promise<void>;
  markFirmRefunded?: (db: any, payment: RefundWebhookPaymentRecord) => Promise<{ error: any }>;
  cancelAutopay: any;
};

export async function handleRazorpayWebhookPost(
  req: Request,
  deps: RazorpayWebhookRouteDeps,
): Promise<Response> {
  const rawBuffer = Buffer.from(await req.arrayBuffer());
  const signature = req.headers.get('x-razorpay-signature');
  const secret = (deps.webhookSecret ?? process.env.RAZORPAY_WEBHOOK_SECRET)?.trim();

  if (!isValidRazorpayWebhookSignature(rawBuffer, signature, secret)) {
    console.warn('[razorpay/webhook] Invalid webhook signature', {
      event: null,
      status: 'unauthorized',
      error: !secret
        ? 'missing_webhook_secret'
        : !signature
          ? 'missing_signature_header'
          : 'signature_mismatch',
    });
    return Response.json({ error: 'Invalid webhook signature' }, { status: 401 });
  }

  let payload: any;
  try {
    payload = JSON.parse(rawBuffer.toString('utf8'));
  } catch (error) {
    console.warn('[razorpay/webhook] Invalid JSON payload', {
      event: null,
      status: 'bad_request',
      error: error instanceof Error ? error.message : 'invalid_json',
    });
    return Response.json({ error: 'Invalid webhook payload' }, { status: 400 });
  }

  const event = typeof payload?.event === 'string' ? payload.event : '';
  const entityStatus = getEntityStatus(payload);

  console.info('[razorpay/webhook] Received event', {
    event: event || 'unknown',
    status: entityStatus,
  });

  try {
    const captureEvents =
      deps.supportedCaptureEvents ?? new Set(['payment.captured', 'order.paid']);
    if (captureEvents.has(event)) {
      const db = deps.adminDb();
      const result = await deps.processCapturedPaymentWebhook(db, {
        paymentEntity: payload?.payload?.payment?.entity,
        orderEntity: payload?.payload?.order?.entity,
        fetchOrder: deps.fetchOrder,
        grantReferralRewards: deps.grantReferralRewards,
      });
      return Response.json(result.body, { status: result.status });
    }

    if (deps.supportedAutopayEvents.has(event)) {
      const db = deps.adminDb();
      const headerEventId = req.headers.get('x-razorpay-event-id')?.trim();
      const eventKey = headerEventId
        ? `${event}:${headerEventId}`
        : `${event}:${crypto.createHash('sha256').update(rawBuffer).digest('hex')}`;
      const result = await deps.processAutopayWebhookEvent(db, {
        event,
        eventKey,
        payload,
        grantReferralRewards: deps.grantReferralRewards,
      });
      return Response.json(result.body, { status: result.status });
    }

    if (deps.supportedRefundEvents.has(event)) {
      const db = deps.adminDb();
      const headerEventId = req.headers.get('x-razorpay-event-id')?.trim();
      const eventKey = headerEventId
        ? `${event}:${headerEventId}`
        : `${event}:${crypto.createHash('sha256').update(rawBuffer).digest('hex')}`;
      const result = await deps.processRefundWebhookEvent(db, {
        event,
        eventKey,
        payload,
        fetchPayment: deps.fetchPayment,
        markFirmRefunded:
          deps.markFirmRefunded ??
          (async (client, payment) =>
            client
              .from('organizations')
              .update({ refunded_at: new Date().toISOString() })
              .eq('plan_payment_id', payment.razorpay_payment_id)
              .is('refunded_at', null)),
        cancelAutopay: deps.cancelAutopay,
      });
      return Response.json(result.body, { status: result.status });
    }

    console.info('[razorpay/webhook] Ignored unhandled event', {
      event: event || 'unknown',
      status: entityStatus,
    });
    return Response.json({ received: true });
  } catch (error) {
    console.error('[razorpay/webhook] Webhook processing error', {
      event: event || 'unknown',
      status: entityStatus,
      error: formatSafeError(error),
    });
    return Response.json({ error: 'Webhook processing failed' }, { status: 500 });
  }
}
