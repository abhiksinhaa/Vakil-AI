import Razorpay from 'razorpay';
import {
  PLAN_CONFIG,
  PRICING_VERSION,
  type BillingCycle,
  type PaidPlan,
} from './plans';
import { getEffectivePlanDetails, isOrganizationPlanActive } from './planExpiry';
import { isFirmOnlyProfile } from './firm/onboardingHandlers';
import { listUserFirmWorkspaces } from './firm/workspace';
import { stripMarkdown } from './stripMarkdown';

export type AuthenticatedUser = {
  id: string;
  email?: string | null;
};

export type RequireUserFn = (req: Request) => Promise<AuthenticatedUser>;
export type AdminDbFn = () => any;

const EMAIL_DRAFT_WINDOW_MS = 60 * 60 * 1000;
const EMAIL_DRAFT_MAX_PER_WINDOW = 10;
const SINGLE_EMAIL_REGEX = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

const emailRateBuckets = new Map<string, number[]>();

export function resetEmailDraftRateLimitForTests() {
  emailRateBuckets.clear();
}

export function checkEmailDraftRateLimit(
  userId: string,
  nowMs = Date.now(),
  maxPerWindow = EMAIL_DRAFT_MAX_PER_WINDOW,
  windowMs = EMAIL_DRAFT_WINDOW_MS,
): { allowed: boolean; retryAfterSeconds: number; remaining: number } {
  const cutoff = nowMs - windowMs;
  const timestamps = (emailRateBuckets.get(userId) ?? []).filter((ts) => ts > cutoff);

  if (timestamps.length >= maxPerWindow) {
    emailRateBuckets.set(userId, timestamps);
    const oldest = timestamps[0] ?? nowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    return { allowed: false, retryAfterSeconds, remaining: 0 };
  }

  timestamps.push(nowMs);
  emailRateBuckets.set(userId, timestamps);
  return {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: Math.max(0, maxPerWindow - timestamps.length),
  };
}

export function isValidSingleRecipientEmail(email: unknown): email is string {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 254) return false;
  if (/[\r\n]/.test(trimmed)) return false;
  return SINGLE_EMAIL_REGEX.test(trimmed);
}

function unauthorizedResponse() {
  return Response.json({ error: 'Not authenticated' }, { status: 401 });
}

export async function handleRazorpayCreateOrder(
  req: Request,
  deps: {
    requireUser: RequireUserFn;
    adminDb?: AdminDbFn;
    createOrder?: (params: {
      amount: number;
      currency: string;
      receipt: string;
      notes: Record<string, string>;
    }) => Promise<{ id: string; amount: number | string }>;
  },
) {
  let authenticatedUser: AuthenticatedUser;
  try {
    authenticatedUser = await deps.requireUser(req);
  } catch {
    return unauthorizedResponse();
  }

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!deps.createOrder && (!keyId || !keySecret)) {
    return Response.json({ error: 'Payment unavailable' }, { status: 500 });
  }

  const body = await req.json().catch(() => ({}));
  const { plan, billingCycle = 'monthly' } = body as { plan?: string; billingCycle?: string };
  if (plan === 'firm' || plan === 'firm_seat') {
    return Response.json(
      {
        error:
          'Firm subscriptions and extra seats must be purchased through Firm Billing (/firm/pricing): ₹1,999/month includes 5 seats and ₹299 per additional active member/month.',
      },
      { status: 410 },
    );
  }

  const validPersonalPlan = plan === 'basic' || plan === 'pro';
  const validCycle = billingCycle === 'monthly' || billingCycle === 'annual';

  if (!validPersonalPlan || !validCycle) {
    return Response.json({ error: 'Invalid plan or billing cycle' }, { status: 400 });
  }

  // Prevent Firm-only accounts from purchasing Personal Edition subscriptions
  if (deps.adminDb) {
    try {
      const db = deps.adminDb();
      let profile: any = null;
      const richRes = await db
        .from('profiles')
        .select('id, plan, plan_expires_at, account_track, org_id')
        .eq('id', authenticatedUser.id)
        .maybeSingle();
      if (richRes.error) {
        const legacyRes = await db
          .from('profiles')
          .select('id, plan, plan_expires_at, org_id')
          .eq('id', authenticatedUser.id)
          .maybeSingle();
        if (legacyRes.error) throw legacyRes.error;
        profile = legacyRes.data;
      } else {
        profile = richRes.data;
      }

      const firms = await listUserFirmWorkspaces(db, authenticatedUser.id);
      if (isFirmOnlyProfile(profile, firms.length)) {
        return Response.json(
          { error: 'Firm-only accounts cannot purchase Personal Edition plans. Manage your plan in Firm Billing.' },
          { status: 403 },
        );
      }
    } catch (authzErr) {
      console.error('[razorpay/create-order] Account track verification failed:', authzErr);
      return Response.json({ error: 'Unable to verify account eligibility.' }, { status: 500 });
    }
  }

  const selectedCycle = billingCycle as BillingCycle;
  const amount = PLAN_CONFIG[plan as PaidPlan][`${selectedCycle}Amount`];

  const createOrder = deps.createOrder ?? (async (params) => {
    const razorpay = new Razorpay({ key_id: keyId!, key_secret: keySecret! });
    return razorpay.orders.create(params);
  });

  const order = await createOrder({
    amount,
    currency: 'INR',
    receipt: `draftee_${plan}_${Date.now()}`,
    notes: {
      plan: String(plan),
      userId: authenticatedUser.id,
      billingCycle: selectedCycle,
      pricingVersion: PRICING_VERSION,
    },
  });

  return Response.json({
    orderId: order.id,
    amount: order.amount,
    plan,
  });
}

export async function handleEmailDraft(
  req: Request,
  deps: {
    requireUser: RequireUserFn;
    adminDb: AdminDbFn;
    fetchImpl?: typeof fetch;
    now?: () => number;
    maxPerHour?: number;
  },
) {
  let authenticatedUser: AuthenticatedUser;
  try {
    authenticatedUser = await deps.requireUser(req);
  } catch {
    return unauthorizedResponse();
  }

  const limit = checkEmailDraftRateLimit(
    authenticatedUser.id,
    deps.now ? deps.now() : Date.now(),
    deps.maxPerHour ?? EMAIL_DRAFT_MAX_PER_WINDOW,
  );
  if (!limit.allowed) {
    return Response.json(
      { error: 'Too many email requests. Please try again later.' },
      {
        status: 429,
        headers: { 'Retry-After': String(limit.retryAfterSeconds) },
      },
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { draftId, recipientEmail } = body as {
      draftId?: unknown;
      recipientEmail?: unknown;
    };

    if (typeof draftId !== 'string' || !draftId.trim() || !isValidSingleRecipientEmail(recipientEmail)) {
      return Response.json({ error: 'Valid draftId and recipient email are required' }, { status: 400 });
    }

    const db = deps.adminDb();
    const { data: draft, error: draftError } = await db
      .from('drafts')
      .select('id, user_id, org_id, created_by, generated_draft, draft_type, document_type')
      .eq('id', draftId.trim())
      .maybeSingle();

    if (draftError) throw draftError;
    if (!draft || draft.user_id !== authenticatedUser.id) {
      return Response.json({ error: 'Draft not found' }, { status: 404 });
    }

    const { data: profile, error: profileError } = await db
      .from('profiles')
      .select('plan, plan_expires_at, org_id')
      .eq('id', authenticatedUser.id)
      .maybeSingle();
    if (profileError) throw profileError;

    const isPersonalDraft = draft.org_id == null && draft.created_by == null;
    const isOwnedFirmDraft = Boolean(
      draft.org_id &&
      profile?.org_id === draft.org_id &&
      draft.created_by === authenticatedUser.id,
    );
    if (!isPersonalDraft && !isOwnedFirmDraft) {
      return Response.json({ error: 'Draft not found' }, { status: 404 });
    }

    const { data: subscription, error: subError } = await db
      .from('subscriptions')
      .select('plan')
      .eq('id', authenticatedUser.id)
      .maybeSingle();
    if (subError) throw subError;

    let firmContextActive: boolean | undefined;
    if (profile?.org_id) {
      const { data: organization, error: orgError } = await db
        .from('organizations')
        .select('id, owner_id, plan_started_at, plan_expires_at, refunded_at')
        .eq('id', profile.org_id)
        .maybeSingle();
      if (orgError) throw orgError;
      firmContextActive = isOrganizationPlanActive(organization);
    }

    const isPremium = getEffectivePlanDetails(profile, {
      subscription,
      firmContextActive,
    }).isPaid;

    if (!isPremium) {
      return Response.json({ error: 'Premium feature.' }, { status: 403 });
    }

    const serverDraftContent = stripMarkdown(String(draft.generated_draft || '')).trim();
    if (!serverDraftContent) {
      return Response.json({ error: 'Draft has no content to email' }, { status: 400 });
    }

    const resendApiKey = process.env.RESEND_API_KEY;
    if (!resendApiKey) {
      console.error('RESEND_API_KEY is missing');
      return Response.json({ error: 'Email service unavailable' }, { status: 500 });
    }

    const cleanDraftType = String(draft.document_type || draft.draft_type || 'Legal Draft')
      .replace(/[\r\n]+/g, ' ')
      .trim() || 'Legal Draft';
    const subject = `Your Legal Draft — ${cleanDraftType} from Draftee`;

    const fetchFn = deps.fetchImpl ?? fetch;
    const emailResponse = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'Draftee <drafts@draftee.in>',
        to: [recipientEmail.trim()],
        subject,
        text: serverDraftContent,
      }),
    });

    const emailData = await emailResponse.json();
    if (!emailResponse.ok) {
      console.error('Resend API error:', emailData);
      return Response.json({ error: 'Failed to send email' }, { status: 500 });
    }

    return Response.json({ success: true, data: emailData });
  } catch (error) {
    console.error('Email draft error:', error);
    return Response.json({ error: 'Internal server error' }, { status: 500 });
  }
}
