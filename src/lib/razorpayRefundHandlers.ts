import type {
  RazorpayPaymentSummary,
  fetchRazorpayPayment,
} from './razorpayServer';
import { recordFirmAuditLog } from './firm/audit';

export const SUPPORTED_REFUND_WEBHOOK_EVENTS = new Set([
  'payment.refunded',
  'refund.processed',
]);

export type RefundWebhookPaymentRecord = {
  id: string;
  user_id: string;
  razorpay_order_id?: string | null;
  razorpay_payment_id: string;
  created_at?: string | null;
  plan?: string | null;
  status?: string | null;
};

export type RazorpayPaymentWithRefunds = RazorpayPaymentSummary & {
  amount_refunded?: number;
};

function isMissingWebhookTableError(error: any) {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    message.includes('razorpay_webhook_events')
  );
}

function isMissingFirmSubsTableError(error: any) {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    message.includes('firm_subscriptions')
  );
}

export function evaluateFullRefundStatus(params: {
  paymentEntity?: Record<string, any> | null;
  remotePayment?: RazorpayPaymentWithRefunds | null;
}): { known: boolean; isFullRefund: boolean } {
  const candidate = params.paymentEntity ?? params.remotePayment;
  if (!candidate) {
    return { known: false, isFullRefund: false };
  }

  const amount = Number(candidate.amount);
  const hasAmountRefunded =
    candidate.amount_refunded !== undefined && candidate.amount_refunded !== null;
  const amountRefunded = Number(candidate.amount_refunded);

  if (
    Number.isFinite(amount) &&
    amount > 0 &&
    hasAmountRefunded &&
    Number.isFinite(amountRefunded)
  ) {
    return { known: true, isFullRefund: amountRefunded >= amount };
  }

  if (typeof candidate.status === 'string') {
    if (candidate.status === 'refunded') {
      return { known: true, isFullRefund: true };
    }
    if (params.remotePayment && candidate === params.remotePayment) {
      return { known: true, isFullRefund: false };
    }
  }

  return { known: false, isFullRefund: false };
}

export async function processRefundWebhookEvent(
  db: any,
  params: {
    event: string;
    eventKey?: string;
    payload: any;
    fetchPayment?: typeof fetchRazorpayPayment;
    markFirmRefunded?: (
      db: any,
      payment: RefundWebhookPaymentRecord,
    ) => Promise<{ error: any }>;
    now?: Date;
  },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const paymentEntity = params.payload?.payload?.payment?.entity as
    | Record<string, any>
    | undefined;
  const refundEntity = params.payload?.payload?.refund?.entity as
    | Record<string, any>
    | undefined;

  const orderId = paymentEntity?.order_id ? String(paymentEntity.order_id) : null;
  const paymentIdRaw = paymentEntity?.id ?? refundEntity?.payment_id ?? null;
  const paymentId = paymentIdRaw ? String(paymentIdRaw) : '';
  const refundId = refundEntity?.id ? String(refundEntity.id) : null;

  if (!paymentId) {
    return {
      status: 400,
      body: { error: 'Refund event missing payment identifiers' },
    };
  }

  if (
    params.event === 'refund.processed' &&
    refundEntity?.status &&
    String(refundEntity.status).toLowerCase() !== 'processed'
  ) {
    return {
      status: 200,
      body: {
        received: true,
        reverted: false,
        reason: 'refund_not_processed',
      },
    };
  }

  let recordedEventKey = false;
  if (params.eventKey) {
    const { error: dedupeErr } = await db.from('razorpay_webhook_events').insert({
      event_key: params.eventKey,
      event_type: params.event,
      entity_id: refundId || paymentId,
      received_at: nowIso,
    });
    if (dedupeErr) {
      if (dedupeErr.code === '23505') {
        return {
          status: 200,
          body: { received: true, reverted: false, duplicate: true },
        };
      }
      if (!isMissingWebhookTableError(dedupeErr)) {
        throw dedupeErr;
      }
    } else {
      recordedEventKey = true;
    }
  }

  const releaseEventKey = async () => {
    if (!recordedEventKey || !params.eventKey) return;
    await db
      .from('razorpay_webhook_events')
      .delete()
      .eq('event_key', params.eventKey);
  };

  try {
    let remotePayment: RazorpayPaymentWithRefunds | null = null;
    const inlineCheck = evaluateFullRefundStatus({ paymentEntity });

    // For payment.refunded without explicit amount_refunded fields on paymentEntity, preserve existing status check.
    if (inlineCheck.known && !inlineCheck.isFullRefund) {
      return {
        status: 200,
        body: { received: true, reverted: false, partial: true },
      };
    }

    const { data: payment, error: paymentLookupError } = await db
      .from('payments')
      .select(
        'id, user_id, razorpay_order_id, razorpay_payment_id, created_at, plan, status',
      )
      .eq('razorpay_payment_id', paymentId)
      .maybeSingle();

    if (paymentLookupError) {
      console.error('[razorpay/webhook] Payment lookup failed:', paymentLookupError);
      await releaseEventKey();
      return { status: 500, body: { error: 'Could not find payment' } };
    }

    if (!payment?.user_id) {
      // Check Draftee 2.0 Firm Edition subscriptions (kept isolated from Personal payments/profiles)
      const { data: firmSub, error: firmSubErr } = await db
        .from('firm_subscriptions')
        .select('id, org_id, status, amount_paise, razorpay_payment_id')
        .eq('razorpay_payment_id', paymentId)
        .maybeSingle();

      if (firmSubErr && !isMissingFirmSubsTableError(firmSubErr)) {
        console.error('[razorpay/webhook] Firm subscription lookup failed:', firmSubErr);
        await releaseEventKey();
        return { status: 500, body: { error: 'Could not find firm subscription payment' } };
      }

      if (firmSub?.org_id) {
        let firmFullRefund = inlineCheck.known ? inlineCheck.isFullRefund : false;
        if (!inlineCheck.known) {
          if (!params.fetchPayment) {
            if (paymentEntity?.status === 'refunded') {
              firmFullRefund = true;
            } else {
              await releaseEventKey();
              return { status: 500, body: { error: 'Unable to verify full refund amount' } };
            }
          } else {
            remotePayment = (await params.fetchPayment(paymentId)) as RazorpayPaymentWithRefunds;
            firmFullRefund = evaluateFullRefundStatus({ remotePayment }).isFullRefund;
          }
        }

        if (!firmFullRefund) {
          return {
            status: 200,
            body: { received: true, reverted: false, partial: true, scope: 'firm_subscription' },
          };
        }

        if (firmSub.status === 'refunded') {
          return {
            status: 200,
            body: { received: true, reverted: false, alreadyProcessed: true, scope: 'firm_subscription' },
          };
        }

        const prevFirmStatus = firmSub.status || 'active';
        const { data: claimedSub, error: claimSubErr } = await db
          .from('firm_subscriptions')
          .update({ status: 'refunded', updated_at: nowIso })
          .eq('id', firmSub.id)
          .neq('status', 'refunded')
          .select('id')
          .maybeSingle();

        if (claimSubErr) {
          console.error('[razorpay/webhook] Firm subscription refund claim failed:', claimSubErr);
          await releaseEventKey();
          return { status: 500, body: { error: 'Could not update firm subscription refund status' } };
        }
        if (!claimedSub) {
          return {
            status: 200,
            body: { received: true, reverted: false, alreadyProcessed: true, scope: 'firm_subscription' },
          };
        }

        const { error: orgRefundErr } = await db
          .from('organizations')
          .update({ refunded_at: nowIso, updated_at: nowIso })
          .eq('id', firmSub.org_id)
          .eq('plan_payment_id', paymentId)
          .is('refunded_at', null);

        if (orgRefundErr) {
          await db
            .from('firm_subscriptions')
            .update({ status: prevFirmStatus, updated_at: nowIso })
            .eq('id', firmSub.id)
            .eq('status', 'refunded');
          await releaseEventKey();
          console.error('[razorpay/webhook] Organization refund update failed:', orgRefundErr);
          return { status: 500, body: { error: 'Could not update organization refund state' } };
        }

        await recordFirmAuditLog(db, {
          orgId: firmSub.org_id,
          actorId: null,
          entityType: 'firm_subscription',
          entityId: paymentId,
          action: 'subscription.refunded',
          metadata: { refundId, event: params.event },
        });

        return {
          status: 200,
          body: { received: true, reverted: true, scope: 'firm_subscription', orgId: firmSub.org_id },
        };
      }

      console.warn('[razorpay/webhook] No payment found for refunded payment:', {
        orderId,
        paymentId,
        refundId,
      });
      return { status: 200, body: { received: true, reverted: false } };
    }

    let isFullRefund = inlineCheck.known ? inlineCheck.isFullRefund : false;
    if (!inlineCheck.known) {
      if (!params.fetchPayment) {
        if (paymentEntity?.status === 'refunded') {
          isFullRefund = true;
        } else {
          await releaseEventKey();
          return {
            status: 500,
            body: { error: 'Unable to verify full refund amount' },
          };
        }
      } else {
        remotePayment = (await params.fetchPayment(
          paymentId,
        )) as RazorpayPaymentWithRefunds;
        const remoteCheck = evaluateFullRefundStatus({ remotePayment });
        isFullRefund = remoteCheck.isFullRefund;
      }
    }

    if (!isFullRefund) {
      return {
        status: 200,
        body: { received: true, reverted: false, partial: true },
      };
    }

    if (payment.status === 'refunded') {
      return {
        status: 200,
        body: { received: true, reverted: false, alreadyProcessed: true },
      };
    }

    const previousPaymentStatus = payment.status || 'success';
    const { data: claimedPayment, error: paymentUpdateError } = await db
      .from('payments')
      .update({ status: 'refunded' })
      .eq('id', payment.id)
      .neq('status', 'refunded')
      .select('id')
      .maybeSingle();

    if (paymentUpdateError) {
      console.error(
        '[razorpay/webhook] Payment status update failed:',
        paymentUpdateError,
      );
      await releaseEventKey();
      return { status: 500, body: { error: 'Could not update payment' } };
    }

    if (!claimedPayment) {
      return {
        status: 200,
        body: { received: true, reverted: false, alreadyProcessed: true },
      };
    }

    const rollbackPaymentClaim = async () => {
      await db
        .from('payments')
        .update({ status: previousPaymentStatus })
        .eq('id', payment.id)
        .eq('status', 'refunded');
      await releaseEventKey();
    };

    const markFirmRefunded =
      params.markFirmRefunded ??
      (async (client: any, record: RefundWebhookPaymentRecord) =>
        client
          .from('organizations')
          .update({ refunded_at: new Date().toISOString() })
          .eq('plan_payment_id', record.razorpay_payment_id)
          .is('refunded_at', null));

    const { error: firmRefundError } = await markFirmRefunded(db, payment);
    if (firmRefundError) {
      console.error(
        '[razorpay/webhook] Firm refund state update failed:',
        firmRefundError,
      );
      await rollbackPaymentClaim();
      return {
        status: 500,
        body: { error: 'Could not update Firm refund state' },
      };
    }

    const { data: otherValidPayments, error: newerPaymentError } = await db
      .from('payments')
      .select('id, razorpay_payment_id')
      .eq('user_id', payment.user_id)
      .in('status', ['success', 'paid'])
      .neq('id', payment.id)
      .limit(1);

    if (newerPaymentError) {
      console.error(
        '[razorpay/webhook] Newer payment lookup failed:',
        newerPaymentError,
      );
      await rollbackPaymentClaim();
      return {
        status: 500,
        body: { error: 'Could not verify current payment' },
      };
    }

    const { data: profile, error: profileLookupError } = await db
      .from('profiles')
      .select('id, plan, razorpay_payment_id')
      .eq('id', payment.user_id)
      .maybeSingle();

    if (profileLookupError) {
      console.error(
        '[razorpay/webhook] Profile lookup failed:',
        profileLookupError,
      );
      await rollbackPaymentClaim();
      return {
        status: 500,
        body: { error: 'Could not verify profile entitlement' },
      };
    }

    const paymentCurrentlyGrantsAccess =
      profile?.razorpay_payment_id === payment.razorpay_payment_id &&
      String(profile?.plan || 'free').toLowerCase() !== 'free';

    if (otherValidPayments?.length || !paymentCurrentlyGrantsAccess) {
      return {
        status: 200,
        body: {
          received: true,
          reverted: false,
          reason: otherValidPayments?.length
            ? 'another_valid_payment'
            : 'refunded_payment_not_current_entitlement',
        },
      };
    }

    const { error: profileUpdateError } = await db
      .from('profiles')
      .update({
        plan: 'free',
        drafts_limit: 5,
        drafts_used: 0,
        plan_expires_at: null,
        razorpay_payment_id: null,
        org_id: null,
      })
      .eq('id', payment.user_id)
      .eq('razorpay_payment_id', payment.razorpay_payment_id)
      .neq('plan', 'free');

    if (profileUpdateError) {
      console.error(
        '[razorpay/webhook] Profile update failed:',
        profileUpdateError,
      );
      await rollbackPaymentClaim();
      return { status: 500, body: { error: 'Could not revert profile' } };
    }

    const { error: subscriptionUpdateError } = await db
      .from('subscriptions')
      .update({ plan: 'free' })
      .eq('id', payment.user_id);

    if (subscriptionUpdateError) {
      console.error(
        '[razorpay/webhook] Subscription update failed:',
        subscriptionUpdateError,
      );
      await rollbackPaymentClaim();
      return { status: 500, body: { error: 'Could not revoke subscription' } };
    }

    return { status: 200, body: { received: true, reverted: true } };
  } catch (error) {
    await releaseEventKey();
    throw error;
  }
}
