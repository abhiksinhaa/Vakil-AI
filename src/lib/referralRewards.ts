import 'server-only';
import { buildSubscriptionPayload } from './subscription';

export async function grantReferralRewardsForPayment(db: any, paymentId: string) {
  try {
    const { data: referral, error: referralError } = await db
      .from('referrals')
      .select('referrer_id')
      .eq('completed_payment_id', paymentId)
      .maybeSingle();

    if (referralError) {
      console.error('Referral completion lookup failed', referralError);
      return;
    }
    if (!referral?.referrer_id) return;

    const { count, error: countError } = await db
      .from('referrals')
      .select('id', { count: 'exact', head: true })
      .eq('referrer_id', referral.referrer_id)
      .eq('status', 'completed')
      .not('completed_payment_id', 'is', null);

    if (countError) {
      console.error('grantReferralRewards count failed', countError);
      return;
    }

    if ((count ?? 0) < 5) return;

    const { error: upsertError } = await db.from('subscriptions').upsert(
      buildSubscriptionPayload({ id: referral.referrer_id, plan: 'basic' }),
      { onConflict: 'id' },
    );

    if (upsertError) console.error('grantReferralRewards update failed', upsertError);
  } catch (error) {
    console.error('Referral reward processing failed after payment', error);
  }
}
