import { supabase } from './supabase';
import type { User } from '@supabase/supabase-js';
import type { Profile, Subscription } from './types';
import { sanitizeProfileUpdates } from './profileUpdateFields';
import {
  FREE_TRIAL_DAILY_DRAFT_LIMIT,
  getExistingPlanDraftLimit,
  getFreeTrialStatus,
  getIstDateKey,
  getIstDayRange,
  normalizePlan,
  PLAN_CONFIG,
} from './plans';
import { getEffectivePlanDetails, SAFE_ORGANIZATION_EMBED } from './planExpiry';

export const PLAN_PRICING = PLAN_CONFIG;

export const FREE_DRAFT_LIMIT = PLAN_CONFIG.free.draftsLimit;
export const FREE_CHAT_DAILY_LIMIT = 5;
export const DAILY_DRAFT_LIMIT = FREE_TRIAL_DAILY_DRAFT_LIMIT;
export const DAILY_DRAFT_LIMIT_MESSAGE = "Aaj ke 5 free drafts ho gaye. Your limit resets at midnight IST.";
export const PRO_PRICE_PAISE = PLAN_CONFIG.basic.monthlyAmount;
export const PRO_PRICE_INR = PLAN_CONFIG.basic.monthlyAmount / 100;

export { getPlanConfig } from './plans';



export function isAdvocateProfileComplete(profile: Partial<Profile> | null) {
  return Boolean(
    profile?.advocate_name?.trim() &&
      profile?.court_jurisdiction?.trim()
  );
}

export function isUserProfileComplete(profile: Partial<Profile> | null) {
  return isAdvocateProfileComplete(profile);
}

async function getCurrentUser(): Promise<User | null> {
  const { data, error } = await supabase.auth.getUser();
  if (error) {
    console.warn('Supabase getCurrentUser failed', error.message);
    return null;
  }
  return data.user;
}

export async function checkAndHandlePlanExpiry(userId: string, profile?: Partial<Profile> | null | undefined) {
  const currentProfile = profile ?? await getProfileRow(userId);
  const effective = getEffectivePlanDetails(currentProfile);
  const freeLimit = getExistingPlanDraftLimit('free');

  return {
    plan: effective.plan as Profile['plan'],
    draftsLimit: effective.isExpired
      ? freeLimit
      : Number(currentProfile?.drafts_limit ?? getExistingPlanDraftLimit(effective.plan)),
    draftsUsed: effective.isExpired ? 0 : Number(currentProfile?.drafts_used ?? 0),
    planExpiresAt: effective.isExpired ? null : (effective.expiresAt ?? currentProfile?.plan_expires_at ?? null),
    reset: effective.isExpired,
  };
}

async function getProfileRow(userId: string): Promise<Profile | null> {
  const { data: byUserId, error: userIdError } = await supabase
    .from('profiles')
    .select(`*, ${SAFE_ORGANIZATION_EMBED}`)
    .eq('user_id', userId)
    .maybeSingle();

  if (userIdError) {
    console.warn('Profile lookup by user_id failed', userIdError);
  }
  if (byUserId) return byUserId as Profile;

  const { data: byId, error: idError } = await supabase
    .from('profiles')
    .select(`*, ${SAFE_ORGANIZATION_EMBED}`)
    .eq('id', userId)
    .maybeSingle();

  if (idError) {
    console.warn('Profile lookup by id failed', idError);
  }
  return byId as Profile | null;
}

async function getIdToken() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data?.session?.access_token ?? null;
}

export async function ensureUserRecordsWithToken(accessToken: string, signal?: AbortSignal) {
  if (!accessToken) throw new Error('Not authenticated');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const response = await fetch('/api/account/ensure-records', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(result.error || 'Unable to initialize account records.');
    }

    return result as { profile: Profile; subscription: Subscription };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('Account initialization timed out. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function ensureUserRecords() {
  const user = await getCurrentUser();
  if (!user) return null;

  const accessToken = await getIdToken();
  if (!accessToken) throw new Error('Not authenticated');

  return ensureUserRecordsWithToken(accessToken);
}

export async function fetchProfile(): Promise<Profile | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  await ensureUserRecords();
  await checkAndHandlePlanExpiry(user.id);
  const profile = await getProfileRow(user.id);
  return profile;
}

export async function updateProfile(updates: Partial<Profile>) {
  const user = await getCurrentUser();
  if (!user) throw new Error('Not authenticated');

  const filteredUpdates = sanitizeProfileUpdates(updates);
  if (Object.keys(filteredUpdates).length === 0) return getProfileRow(user.id);
  await ensureUserRecords();

  const { data, error } = await supabase
    .from('profiles')
    .update({ ...filteredUpdates, updated_at: new Date().toISOString() })
    .eq('id', user.id)
    .select()
    .maybeSingle();

  if (error) {
    console.error('updateProfile failed', error);
    throw error;
  }
  if (!data) throw new Error('Profile not found.');
  return data as Profile;
}

export async function updateTheme(theme: 'dark' | 'light') {
  return updateProfile({ theme });
}

export function isProActive(sub: Subscription | null, profile?: Partial<Profile> | null) {
  if (profile) {
    return getEffectivePlanDetails(profile, { subscription: sub }).isPaid;
  }
  if (!sub) return false;
  return String(sub.plan).toLowerCase() !== 'free';
}

export async function fetchSubscription(): Promise<Subscription | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  await ensureUserRecords();
  const { data, error } = await supabase.from('subscriptions').select('*').eq('id', user.id).maybeSingle();
  if (error) {
    console.error('fetchSubscription failed', error);
    return null;
  }
  return data as Subscription | null;
}

export async function calculateDraftAllowance(
  profile: Profile,
  userId: string,
  supabaseClient: any = supabase,
  now = new Date(),
) {
  const effective = getEffectivePlanDetails(profile, { now });
  const userPlan = effective.plan;
  const isPro = effective.isPaid;
  let limit = isPro
    ? Number(profile?.drafts_limit ?? getExistingPlanDraftLimit(userPlan))
    : effective.isExpired
      ? getExistingPlanDraftLimit('free')
      : Number(profile?.drafts_limit ?? getExistingPlanDraftLimit('free'));
  let isPooled = false;

  if (effective.isFirm && profile?.org_id && profile?.organizations) {
    const orgData: any = profile.organizations;
    const orgLimit = Array.isArray(orgData) ? orgData[0]?.drafts_limit : orgData?.drafts_limit;
    if (orgLimit) limit = orgLimit;
    isPooled = true;
  }

  if (isPro || isPooled) {
    const used = Math.max(0, Number(profile?.drafts_used ?? 0));
    const remaining = Math.max(0, limit - used);
    return {
      allowed: remaining > 0,
      isPro: true,
      reason: remaining > 0 ? 'ok' : 'plan_limit',
      message: remaining > 0 ? null : `You have reached your ${isPooled ? "team's " : ""}monthly limit of ${limit} drafts. Upgrade to continue.`,
      used,
      limit,
      remaining,
    };
  }

  const trial = getFreeTrialStatus(profile?.created_at, now);
  if (trial) {
    if (!trial.active) {
      return {
        allowed: false,
        isPro: false,
        reason: 'trial_ended',
        message: 'Your free trial has ended. Upgrade to continue drafting.',
        used: 0,
        limit: 0,
        remaining: 0,
        trial,
      };
    }

    const { start, end } = getIstDayRange(now);
    const { count, error } = await supabaseClient
      .from('drafts')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', userId)
      .gte('created_at', start)
      .lt('created_at', end);

    if (error) throw error;
    const storedDailyCount = String(profile?.last_draft_date ?? '').slice(0, 10) === getIstDateKey(now)
      ? Number(profile?.daily_draft_count ?? 0)
      : 0;
    const used = Math.max(
      0,
      Number(count ?? 0),
      Number.isFinite(storedDailyCount) ? storedDailyCount : 0,
    );
    const remaining = Math.max(0, FREE_TRIAL_DAILY_DRAFT_LIMIT - used);

    return {
      allowed: remaining > 0,
      isPro: false,
      reason: remaining > 0 ? 'ok' : 'daily_limit',
      message: remaining > 0
        ? null
        : "Aaj ke 5 free drafts ho gaye. Your limit resets at midnight IST.",
      used,
      limit: FREE_TRIAL_DAILY_DRAFT_LIMIT,
      remaining,
      trial,
    };
  }

  // Legacy free users retain their existing lifetime allowance.
  const { count, error } = await supabaseClient
    .from('drafts')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', userId);

  if (error) throw error;
  const used = Math.max(0, Number(count ?? 0));
  const remaining = Math.max(0, limit - used);
  
  return {
    allowed: remaining > 0,
    isPro: false,
    reason: remaining > 0 ? 'ok' : 'plan_limit',
    message: remaining > 0 ? null : `You have reached your limit of ${limit} drafts. Upgrade to continue.`,
    used,
    limit,
    remaining,
    trial: null,
  };
}

export async function checkDraftAllowance() {
  const user = await getCurrentUser();
  if (!user) {
    return {
      allowed: false,
      isPro: false,
      reason: 'unauthenticated',
      message: null,
      used: 0,
      limit: FREE_DRAFT_LIMIT,
      remaining: 0,
    };
  }

  const profile = await fetchProfile();
  if (!profile) throw new Error('Profile not found');
  
  return calculateDraftAllowance(profile, user.id, supabase);
}

export async function checkChatAllowance() {
  const [sub, profile] = await Promise.all([fetchSubscription(), fetchProfile()]);
  const pro = isProActive(sub, profile);

  if (pro) {
    return { allowed: true, isPro: true, used: sub?.chat_count ?? 0, limit: null, remaining: null };
  }

  const used = sub?.chat_count ?? 0;
  const remaining = Math.max(0, FREE_CHAT_DAILY_LIMIT - used);
  return { allowed: remaining > 0, isPro: false, used, limit: FREE_CHAT_DAILY_LIMIT, remaining };
}

export async function findUserByReferralCode(code: string) {
  if (!code?.trim()) return null;
  const { data, error } = await supabase.from('profiles').select('id, referral_code').eq('referral_code', code.trim().toUpperCase()).maybeSingle();
  if (error) {
    console.error('findUserByReferralCode failed', error);
    return null;
  }
  if (!data) return null;
  return { user_id: data.id as string, referral_code: data.referral_code as string };
}

export async function applyReferralOnSignup(referralCode: string) {
  if (!referralCode?.trim()) return null;
  const token = await getIdToken();
  if (!token) return null;
  const res = await fetch('/api/referrals/apply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ referralCode: referralCode.trim().toUpperCase() }),
  });
  if (!res.ok) return null;
  return res.json();
}

export async function fetchReferralStats() {
  const user = await getCurrentUser();
  if (!user) return { count: 0, rewardsEarned: 0, referralsUntilReward: 5 };

  const [verified, allCompleted] = await Promise.all([
    supabase
      .from('referrals')
      .select('id', { count: 'exact', head: true })
      .eq('referrer_id', user.id)
      .eq('status', 'completed')
      .not('completed_payment_id', 'is', null),
    supabase
      .from('referrals')
      .select('id', { count: 'exact', head: true })
      .eq('referrer_id', user.id)
      .eq('status', 'completed'),
  ]);
  if (verified.error || allCompleted.error) {
    console.error('fetchReferralStats failed', verified.error ?? allCompleted.error);
    return { count: 0, rewardsEarned: 0, referralsUntilReward: 5 };
  }

  const verifiedCount = verified.count ?? 0;
  const existingRewardCount = allCompleted.count ?? 0;
  const rewardsEarned = Math.floor(existingRewardCount / 5) * 2;
  const nextRewardAt = 5 - (verifiedCount % 5);
  return { count: verifiedCount, rewardsEarned, referralsUntilReward: nextRewardAt };
}

export function getReferralLink(referralCode: string) {
  const base = typeof window !== 'undefined' ? window.location.origin : 'https://draftee.in';
  return `${base}/?ref=${referralCode}`;
}

export async function submitFeedback(feedbackData: {
  type: string;
  subject: string;
  description: string;
  rating: number;
}) {
  const user = await getCurrentUser();
  if (!user) throw new Error('Not authenticated');

  const { data: profile, error: profileError } = await supabase.from('profiles').select('advocate_name, full_name').eq('id', user.id).maybeSingle();
  const advocateName = profile?.advocate_name || profile?.full_name || '';
  if (profileError) console.warn('submitFeedback profile lookup failed', profileError);

  const { error } = await supabase.from('feedback').insert([
    {
      user_id: user.id,
      user_email: user.email,
      advocate_name: advocateName,
      feedback_type: feedbackData.type,
      subject: feedbackData.subject,
      description: feedbackData.description,
      rating: feedbackData.rating,
      created_at: new Date().toISOString(),
    },
  ]);
  if (error) {
    console.error('submitFeedback failed', error);
    throw error;
  }
}

export async function submitDraftFeedback(feedbackData: {
  user_id: string;
  rating: number;
  comment: string | null;
  draft_type: string;
}) {
  const user = await getCurrentUser();
  if (!user) throw new Error('Not authenticated');

  const { data: profile, error: profileError } = await supabase.from('profiles').select('advocate_name, full_name').eq('id', user.id).maybeSingle();
  const advocateName = profile?.advocate_name || profile?.full_name || '';
  if (profileError) console.warn('submitDraftFeedback profile lookup failed', profileError);

  const { error } = await supabase.from('feedback').insert([
    {
      user_id: user.id,
      user_email: user.email,
      advocate_name: advocateName,
      feedback_type: 'Draft Generation',
      subject: `Draft Quality: ${feedbackData.draft_type}`,
      description: feedbackData.comment || '',
      rating: feedbackData.rating,
      created_at: new Date().toISOString(),
    },
  ]);
  if (error) {
    console.error('submitDraftFeedback failed', error);
    throw error;
  }
}

export async function revokeAllSessions() {
  const token = await getIdToken();
  const res = await fetch('/api/auth/revoke-sessions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    const message = await res.text();
    throw new Error(message || 'Unable to sign out all devices.');
  }
  return res.json();
}

export async function deleteUserAccount() {
  const token = await getIdToken();
  const res = await fetch('/api/auth/delete-account', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    const message = await res.text();
    throw new Error(message || 'Unable to delete account.');
  }
  return res.json();
}
