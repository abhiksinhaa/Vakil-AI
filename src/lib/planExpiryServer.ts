import { getFirmContext } from './firmDraftUsage';
import {
  getEffectivePlanDetails,
  type SubscriptionExpiryLike,
} from './planExpiry';
import { getExistingPlanDraftLimit } from './plans';

export async function downgradeProfileToFree(
  db: any,
  params: {
    userId: string;
    clearOrgId?: boolean;
    expectedPlanExpiresAt?: string | null;
    now?: Date;
  },
) {
  const nowIso = (params.now ?? new Date()).toISOString();
  const profileUpdates: Record<string, unknown> = {
    plan: 'free',
    drafts_limit: getExistingPlanDraftLimit('free'),
    drafts_used: 0,
    plan_expires_at: null,
  };
  if (params.clearOrgId) {
    profileUpdates.org_id = null;
  }

  let profileQuery = db
    .from('profiles')
    .update(profileUpdates)
    .eq('id', params.userId);

  if (params.expectedPlanExpiresAt) {
    profileQuery = profileQuery.lte('plan_expires_at', nowIso);
  }

  const { error: profileError } = await profileQuery;
  if (profileError) throw profileError;

  const { error: subError } = await db
    .from('subscriptions')
    .update({ plan: 'free' })
    .eq('id', params.userId);

  if (subError) throw subError;
}

export async function resolveServerEffectivePlan(
  db: any,
  userId: string,
  options: {
    now?: Date;
    syncExpired?: boolean;
    profile?: any;
    subscription?: SubscriptionExpiryLike | null;
  } = {},
) {
  const now = options.now ?? new Date();

  let profile = options.profile;
  if (!profile) {
    const { data, error } = await db
      .from('profiles')
      .select('id, plan, drafts_limit, drafts_used, plan_expires_at, org_id, created_at, daily_draft_count, last_draft_date, organizations!org_id(*)')
      .eq('id', userId)
      .maybeSingle();
    if (error) throw error;
    profile = data;
  }

  let subscription = options.subscription;
  if (subscription === undefined) {
    const { data, error } = await db
      .from('subscriptions')
      .select('id, plan')
      .eq('id', userId)
      .maybeSingle();
    if (error) throw error;
    subscription = data;
  }

  const firmContext = profile?.org_id
    ? await getFirmContext(db, userId, profile.org_id, now)
    : null;
  const firmContextActive = profile?.org_id ? firmContext?.isActive === true : undefined;

  const details = getEffectivePlanDetails(profile, {
    subscription,
    firmContextActive,
    now,
  });

  const normalizedProfilePlan = String(profile?.plan || 'free').trim().toLowerCase();
  const isPersonalPaidActive =
    (normalizedProfilePlan === 'basic' || normalizedProfilePlan === 'pro' || normalizedProfilePlan === 'premium') &&
    (!profile?.plan_expires_at || Date.parse(String(profile.plan_expires_at)) > now.getTime());

  if (options.syncExpired && details.isExpired && profile) {
    if (details.reason === 'expired_firm' && isPersonalPaidActive) {
      // Never wipe an active Personal paid plan because a linked Firm org expired.
      await db.from('profiles').update({ org_id: null }).eq('id', userId);
    } else {
      await downgradeProfileToFree(db, {
        userId,
        clearOrgId: details.reason === 'expired_firm',
        expectedPlanExpiresAt: details.reason === 'expired_paid' ? profile.plan_expires_at : null,
        now,
      });
    }
  } else if (
    options.syncExpired &&
    details.plan === 'free' &&
    profile &&
    subscription?.plan &&
    String(subscription.plan).toLowerCase() !== 'free'
  ) {
    const { error: subSyncError } = await db
      .from('subscriptions')
      .update({ plan: 'free' })
      .eq('id', userId);
    if (subSyncError) throw subSyncError;
  }

  return {
    profile,
    subscription,
    firmContext,
    details,
  };
}
