import Razorpay from 'razorpay';
import {
  FIRM_SEAT_CONFIG,
  PLAN_CONFIG,
  PRICING_VERSION,
  type BillingCycle,
  type PaidPlan,
} from './plans';

export type AuthenticatedUser = {
  id: string;
  email?: string | null;
};

export type RequireUserFn = (req: Request) => Promise<AuthenticatedUser>;
export type AdminDbFn = () => any;

function getBearerAuthErrorResponse() {
  return Response.json({ error: 'Not authenticated' }, { status: 401 });
}

export async function handleRazorpayCreateOrder(
  req: Request,
  deps: {
    requireUser: RequireUserFn;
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
    return getBearerAuthErrorResponse();
  }

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!deps.createOrder && (!keyId || !keySecret)) {
    return Response.json({ error: 'Payment unavailable' }, { status: 500 });
  }

  const body = await req.json().catch(() => ({}));
  const { plan, billingCycle = 'monthly' } = body as { plan?: string; billingCycle?: string };
  const validPlan = plan === 'basic' || plan === 'pro' || plan === 'firm';
  const validCycle = billingCycle === 'monthly' || billingCycle === 'annual';
  const validFirmSeat = plan === 'firm_seat';

  if ((!validPlan && !validFirmSeat) || !validCycle) {
    return Response.json({ error: 'Invalid plan or billing cycle' }, { status: 400 });
  }

  const selectedCycle = billingCycle as BillingCycle;
  const amount = validFirmSeat
    ? FIRM_SEAT_CONFIG[`${selectedCycle}Amount`]
    : PLAN_CONFIG[plan as PaidPlan][`${selectedCycle}Amount`];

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

async function authorizeOrgAdmin(db: any, orgId: string, callerId: string) {
  const { data: org, error: orgError } = await db
    .from('organizations')
    .select('id, owner_id, seats_total, name')
    .eq('id', orgId)
    .maybeSingle();

  if (orgError) throw orgError;
  if (!org) return { authorized: false as const, org: null };
  if (org.owner_id === callerId) return { authorized: true as const, org };

  const { data: member, error: memberError } = await db
    .from('organization_members')
    .select('id, role, status')
    .eq('org_id', orgId)
    .eq('user_id', callerId)
    .eq('role', 'admin')
    .eq('status', 'active')
    .maybeSingle();

  if (memberError) throw memberError;
  if (!member) return { authorized: false as const, org: null };
  return { authorized: true as const, org };
}

export async function handleOrgInvite(
  req: Request,
  deps: {
    requireUser: RequireUserFn;
    adminDb: AdminDbFn;
    fetchImpl?: typeof fetch;
  },
) {
  let authenticatedUser: AuthenticatedUser;
  try {
    authenticatedUser = await deps.requireUser(req);
  } catch {
    return getBearerAuthErrorResponse();
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { email, orgId } = body as { email?: string; orgId?: string };

    if (!email || !orgId) {
      return Response.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const db = deps.adminDb();
    const { authorized, org } = await authorizeOrgAdmin(db, orgId, authenticatedUser.id);
    if (!authorized || !org) {
      return Response.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const { count: currentSeats, error: seatError } = await db
      .from('organization_members')
      .select('*', { count: 'exact', head: true })
      .eq('org_id', orgId)
      .neq('status', 'inactive');

    if (seatError) throw seatError;
    if ((currentSeats || 0) >= org.seats_total) {
      return Response.json({ error: 'Seat limit reached. Please purchase more seats.' }, { status: 403 });
    }

    const { error: inviteError } = await db
      .from('organization_members')
      .insert({
        org_id: orgId,
        invited_email: email.toLowerCase(),
        status: 'invited',
      });

    if (inviteError) {
      return Response.json({ error: 'Failed to invite member' }, { status: 500 });
    }

    const resendApiKey = process.env.RESEND_API_KEY;
    if (resendApiKey) {
      const fetchFn = deps.fetchImpl ?? fetch;
      const subject = `You've been invited to join ${org.name} on Draftee`;
      const text = `You've been invited to join the firm "${org.name}" on Draftee.\n\nPlease log in or sign up at https://draftee.in using this email address (${email}) to automatically join the firm and get access to pooled premium drafts.`;

      await fetchFn('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: 'Draftee <drafts@draftee.in>',
          to: [email],
          subject,
          text,
        }),
      });
    }

    return Response.json({ success: true });
  } catch (error) {
    console.error('Invite error:', error);
    return Response.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function handleOrgRemove(
  req: Request,
  deps: {
    requireUser: RequireUserFn;
    adminDb: AdminDbFn;
  },
) {
  let authenticatedUser: AuthenticatedUser;
  try {
    authenticatedUser = await deps.requireUser(req);
  } catch {
    return getBearerAuthErrorResponse();
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { memberId, orgId } = body as { memberId?: string; orgId?: string };

    if (!memberId || !orgId) {
      return Response.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const db = deps.adminDb();
    const { authorized, org } = await authorizeOrgAdmin(db, orgId, authenticatedUser.id);
    if (!authorized || !org) {
      return Response.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const { data: member, error: memberLookupError } = await db
      .from('organization_members')
      .select('user_id')
      .eq('id', memberId)
      .eq('org_id', orgId)
      .maybeSingle();

    if (memberLookupError) throw memberLookupError;
    if (!member) {
      return Response.json({ error: 'Member not found' }, { status: 404 });
    }

    if (member.user_id && (member.user_id === org.owner_id || member.user_id === authenticatedUser.id)) {
      return Response.json({ error: 'Cannot remove the organization owner' }, { status: 400 });
    }

    const { error: deactivateError } = await db
      .from('organization_members')
      .update({ status: 'inactive' })
      .eq('id', memberId)
      .eq('org_id', orgId);

    if (deactivateError) throw deactivateError;

    if (member.user_id) {
      const { error: clearOrgError } = await db
        .from('profiles')
        .update({ org_id: null })
        .eq('id', member.user_id)
        .eq('org_id', orgId);
      if (clearOrgError) throw clearOrgError;
    }

    return Response.json({ success: true });
  } catch (error) {
    console.error('Remove member error:', error);
    return Response.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function handleEmailDraft(
  req: Request,
  deps: {
    requireUser: RequireUserFn;
    adminDb: AdminDbFn;
    fetchImpl?: typeof fetch;
  },
) {
  let authenticatedUser: AuthenticatedUser;
  try {
    authenticatedUser = await deps.requireUser(req);
  } catch {
    return getBearerAuthErrorResponse();
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { draftId, draftContent, draftType, recipientEmail } = body as {
      draftId?: string;
      draftContent?: string;
      draftType?: string;
      recipientEmail?: string;
    };

    if (!draftId || !recipientEmail) {
      return Response.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const db = deps.adminDb();
    const { data: draft, error: draftError } = await db
      .from('drafts')
      .select('id, user_id, generated_draft, draft_type')
      .eq('id', draftId)
      .maybeSingle();

    if (draftError) throw draftError;
    if (!draft || draft.user_id !== authenticatedUser.id) {
      return Response.json({ error: 'Draft not found' }, { status: 404 });
    }

    const { data: profile, error: profileError } = await db
      .from('profiles')
      .select('plan, org_id')
      .eq('id', authenticatedUser.id)
      .maybeSingle();
    if (profileError) throw profileError;

    const { data: subscription, error: subError } = await db
      .from('subscriptions')
      .select('plan')
      .eq('id', authenticatedUser.id)
      .maybeSingle();
    if (subError) throw subError;

    const premiumPlans = ['basic', 'pro', 'premium', 'firm'];
    const isPremium = premiumPlans.includes(String(profile?.plan || '').toLowerCase()) ||
      premiumPlans.includes(String(subscription?.plan || '').toLowerCase()) ||
      (profile?.org_id !== null && profile?.org_id !== undefined);

    if (!isPremium) {
      return Response.json({ error: 'Premium feature.' }, { status: 403 });
    }

    const contentToSend = draftContent?.trim() ? draftContent : draft.generated_draft;
    if (!contentToSend) {
      return Response.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const resendApiKey = process.env.RESEND_API_KEY;
    if (!resendApiKey) {
      console.error('RESEND_API_KEY is missing');
      return Response.json({ error: 'Email service unavailable' }, { status: 500 });
    }

    const fetchFn = deps.fetchImpl ?? fetch;
    const subject = `Your Legal Draft — ${draftType || draft.draft_type || 'Legal Draft'} from Draftee`;

    const emailResponse = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'Draftee <drafts@draftee.in>',
        to: [recipientEmail],
        subject,
        text: contentToSend,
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
