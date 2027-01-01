import { randomBytes } from 'node:crypto';
import { buildSubscriptionPayload } from './subscription';
import { getIstDateKey, PLAN_CONFIG } from './plans';
import { getFirmContext } from './firmDraftUsage';
import { resolveServerEffectivePlan } from './planExpiryServer';

type AuthenticatedUser = {
  id: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
};

type SecurityHandlerDependencies = {
  requireUser: (req: Request) => Promise<AuthenticatedUser>;
  adminDb: () => any;
};

type DeleteAccountDependencies = SecurityHandlerDependencies & {
  deleteAuthUser: (userId: string) => Promise<void>;
};

function unauthorizedResponse() {
  return Response.json({ error: 'Not authenticated' }, { status: 401 });
}

async function authenticate(req: Request, deps: SecurityHandlerDependencies) {
  try {
    return await deps.requireUser(req);
  } catch {
    return null;
  }
}

async function createReferralCode(db: any) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const referralCode = randomBytes(4).toString('hex').toUpperCase();
    const { count, error } = await db
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('referral_code', referralCode)
      .limit(1);

    if (error) throw error;
    if (!count) return referralCode;
  }

  throw new Error('Unable to generate a unique referral code.');
}

async function findProfile(db: any, userId: string) {
  return db
    .from('profiles')
    .select('*, organizations!org_id(*)')
    .eq('id', userId)
    .maybeSingle();
}

async function findSubscription(db: any, userId: string) {
  return db
    .from('subscriptions')
    .select('*')
    .eq('id', userId)
    .maybeSingle();
}

async function ensureProfile(db: any, user: AuthenticatedUser) {
  const existing = await findProfile(db, user.id);
  if (existing.error) throw existing.error;
  if (existing.data) return existing.data;

  const now = new Date().toISOString();
  const profile = {
    id: user.id,
    user_id: user.id,
    full_name: typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : '',
    advocate_name: '',
    bar_council_number: '',
    court_jurisdiction: '',
    referral_code: await createReferralCode(db),
    referred_by: null,
    account_track: null,
    onboarding_completed_at: null,
    active_org_id: null,
    theme: 'dark',
    language: 'English',
    preferred_draft_language: 'English',
    plan: 'free',
    drafts_limit: PLAN_CONFIG.free.draftsLimit,
    drafts_used: 0,
    plan_expires_at: null,
    daily_draft_count: 0,
    last_draft_date: getIstDateKey(),
    created_at: now,
    updated_at: now,
  };
  let { error } = await db.from('profiles').insert(profile);
  if (
    error &&
    (error.code === '42703' ||
      error.code === 'PGRST204' ||
      String(error.message || '').includes('account_track') ||
      String(error.message || '').includes('onboarding_completed_at') ||
      String(error.message || '').includes('active_org_id'))
  ) {
    const {
      account_track: _accountTrack,
      onboarding_completed_at: _onboardingCompletedAt,
      active_org_id: _activeOrgId,
      ...legacyProfile
    } = profile;
    const retry = await db.from('profiles').insert(legacyProfile);
    error = retry.error;
  }
  if (error && error.code !== '23505') throw error;

  const result = await findProfile(db, user.id);
  if (result.error) throw result.error;
  if (!result.data) throw new Error('Unable to initialize user profile.');
  return result.data;
}

async function ensureSubscription(db: any, userId: string) {
  const existing = await findSubscription(db, userId);
  if (existing.error) throw existing.error;
  if (existing.data) return existing.data;

  const newSubscription = buildSubscriptionPayload({ id: userId, plan: 'free' });
  const { error } = await db.from('subscriptions').insert(newSubscription);
  if (error && error.code !== '23505') throw error;

  const result = await findSubscription(db, userId);
  if (result.error) throw result.error;
  if (!result.data) throw new Error('Unable to initialize user subscription.');
  return result.data;
}

async function normalizeSubscription(db: any, subscription: any) {
  const now = new Date();
  const updates: Record<string, string | number> = {};
  const lastReset = subscription.last_reset ? new Date(subscription.last_reset) : new Date(0);

  if (lastReset.getMonth() !== now.getMonth() || lastReset.getFullYear() !== now.getFullYear()) {
    updates.last_reset = now.toISOString();
    if (subscription.plan !== 'free') updates.drafts_used = 0;
  }

  const lastChat = subscription.chat_day_key ? new Date(subscription.chat_day_key) : new Date(0);
  if (
    lastChat.getDate() !== now.getDate() ||
    lastChat.getMonth() !== now.getMonth() ||
    lastChat.getFullYear() !== now.getFullYear()
  ) {
    updates.chat_day_key = now.toISOString();
    updates.chat_count = 0;
  }

  if (Object.keys(updates).length === 0) return subscription;

  const { data, error } = await db
    .from('subscriptions')
    .update(updates)
    .eq('id', subscription.id)
    .select('*')
    .maybeSingle();

  if (error) throw error;
  return data ?? { ...subscription, ...updates };
}

export async function handleEnsureUserRecords(req: Request, deps: SecurityHandlerDependencies) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorizedResponse();

  try {
    const db = deps.adminDb();
    let profile = await ensureProfile(db, user);
    let subscription = await ensureSubscription(db, user.id);
    subscription = await normalizeSubscription(db, subscription);

    const resolved = await resolveServerEffectivePlan(db, user.id, {
      syncExpired: true,
      profile,
      subscription,
    });
    if (resolved.details.isExpired) {
      const refreshedProfile = await findProfile(db, user.id);
      if (refreshedProfile.error) throw refreshedProfile.error;
      if (refreshedProfile.data) profile = refreshedProfile.data;
      const refreshedSub = await findSubscription(db, user.id);
      if (refreshedSub.error) throw refreshedSub.error;
      if (refreshedSub.data) subscription = refreshedSub.data;
    } else if (
      resolved.details.plan === 'free' &&
      subscription?.plan &&
      String(subscription.plan).toLowerCase() !== 'free'
    ) {
      subscription = { ...subscription, plan: 'free' };
    }

    return Response.json({ profile, subscription });
  } catch (error) {
    console.error('[account/ensure-records]', error);
    return Response.json({ error: 'Unable to initialize account records.' }, { status: 500 });
  }
}

export async function handleOrgInvite(
  req: Request,
  deps: SecurityHandlerDependencies & { fetchImpl?: typeof fetch },
) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorizedResponse();

  try {
    const body = await req.json().catch(() => ({}));
    const { email, orgId } = body as { email?: string; orgId?: string };
    if (typeof email !== 'string' || !email.trim() || typeof orgId !== 'string' || !orgId) {
      return Response.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const db = deps.adminDb();
    const { data: org, error: orgError } = await db
      .from('organizations')
      .select('id, owner_id, name')
      .eq('id', orgId)
      .maybeSingle();
    if (orgError) throw orgError;
    if (!org || org.owner_id !== user.id) {
      return Response.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (user.email && normalizedEmail === user.email.trim().toLowerCase()) {
      return Response.json({ error: 'You cannot invite yourself.' }, { status: 400 });
    }

    const { data: inviteId, error: inviteError } = await db.rpc('create_firm_invite', {
      p_org_id: orgId,
      p_owner_id: user.id,
      p_invited_email: normalizedEmail,
    });
    if (inviteError?.message?.includes('firm_seat_limit')) {
      return Response.json({ error: 'Seat limit reached. Please purchase more seats.' }, { status: 403 });
    }
    if (inviteError?.message?.includes('firm_inactive')) {
      return Response.json({ error: 'This Firm plan is expired or refunded.' }, { status: 403 });
    }
    if (inviteError?.code === '23505') {
      return Response.json({ error: 'An invitation already exists for this email.' }, { status: 409 });
    }
    if (inviteError) throw inviteError;

    const resendApiKey = process.env.RESEND_API_KEY;
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'https://draftee.in').replace(/\/+$/, '');
    const inviteUrl = `${siteUrl}/login`;
    let emailStatus: 'sent' | 'not_configured' | 'failed' = 'not_configured';

    if (resendApiKey) {
      try {
        const fetchFn = deps.fetchImpl ?? fetch;
        const response = await fetchFn('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: 'Draftee <drafts@draftee.in>',
            to: [normalizedEmail],
            subject: `You've been invited to join ${org.name} on Draftee`,
            text: `You've been invited to join the firm "${org.name}" on Draftee. Log in or sign up at ${inviteUrl} using this email address (${normalizedEmail}), then accept the invitation. The owner can see Firm records created after you join.`,
          }),
        });
        if (!response.ok) throw new Error(`Invitation email failed with status ${response.status}`);
        emailStatus = 'sent';
      } catch (emailError) {
        emailStatus = 'failed';
        console.error('[org/invite] Invite created, but email delivery failed.', emailError);
      }
    }

    return Response.json({
      success: true,
      inviteId,
      emailSent: emailStatus === 'sent',
      emailStatus,
      inviteUrl,
    });
  } catch (error) {
    console.error('[org/invite]', error);
    return Response.json({ error: 'Unable to invite member.' }, { status: 500 });
  }
}

export async function handleOrgRemove(req: Request, deps: SecurityHandlerDependencies) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorizedResponse();

  try {
    const body = await req.json().catch(() => ({}));
    const { memberId, orgId } = body as { memberId?: string; orgId?: string };
    if (typeof memberId !== 'string' || !memberId || typeof orgId !== 'string' || !orgId) {
      return Response.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const db = deps.adminDb();
    const { data: org, error: orgError } = await db
      .from('organizations')
      .select('id, owner_id')
      .eq('id', orgId)
      .maybeSingle();
    if (orgError) throw orgError;
    if (!org || org.owner_id !== user.id) {
      return Response.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const { data: member, error: memberError } = await db
      .from('organization_members')
      .select('user_id')
      .eq('id', memberId)
      .eq('org_id', orgId)
      .maybeSingle();
    if (memberError) throw memberError;
    if (!member) return Response.json({ error: 'Member not found' }, { status: 404 });
    if (member.user_id === org.owner_id) {
      return Response.json({ error: 'Cannot remove the organization owner' }, { status: 400 });
    }

    const { error: deactivateError } = await db
      .from('organization_members')
      .update({ status: 'inactive' })
      .eq('id', memberId)
      .eq('org_id', orgId);
    if (deactivateError) throw deactivateError;

    if (member.user_id) {
      const { error: profileError } = await db
        .from('profiles')
        .update({ org_id: null })
        .eq('id', member.user_id)
        .eq('org_id', orgId);
      if (profileError) throw profileError;
    }

    return Response.json({ success: true });
  } catch (error) {
    console.error('[org/remove]', error);
    return Response.json({ error: 'Unable to remove member.' }, { status: 500 });
  }
}

export async function handleRecordDraftUsage(req: Request, deps: SecurityHandlerDependencies) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorizedResponse();

  try {
    const body = await req.json().catch(() => ({}));
    const { draftId } = body as { draftId?: string };
    if (typeof draftId !== 'string' || !draftId) {
      return Response.json({ error: 'Missing draft ID.' }, { status: 400 });
    }

    const db = deps.adminDb();
    const { data: draft, error: draftError } = await db
      .from('drafts')
      .select('id, user_id')
      .eq('id', draftId)
      .maybeSingle();
    if (draftError) throw draftError;
    if (!draft || draft.user_id !== user.id) {
      return Response.json({ error: 'Draft not found.' }, { status: 404 });
    }

    const { data: profile, error: profileError } = await db
      .from('profiles')
      .select('org_id')
      .eq('id', user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    if (profile?.org_id) {
      const firmContext = await getFirmContext(db, user.id, profile.org_id);
      if (firmContext?.isActive) return Response.json({ success: true });
    }

    const { data: existing, error: lookupError } = await db
      .from('draft_usage')
      .select('id')
      .eq('draft_id', draftId)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (existing) return Response.json({ success: true });

    const { error: insertError } = await db.from('draft_usage').insert({
      user_id: user.id,
      draft_id: draftId,
      created_at: new Date().toISOString(),
    });
    if (insertError?.code === '23505') return Response.json({ success: true });
    if (insertError) throw insertError;

    return Response.json({ success: true });
  } catch (error) {
    console.error('[draft-usage]', error);
    return Response.json({ error: 'Unable to record draft usage.' }, { status: 500 });
  }
}

export async function handleDeleteAccount(req: Request, deps: DeleteAccountDependencies) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorizedResponse();

  try {
    const db = deps.adminDb();
    const results = await Promise.all([
      db.from('profiles').delete().eq('id', user.id),
      db.from('subscriptions').delete().eq('id', user.id),
    ]);
    const deleteError = results.find((result: { error: unknown }) => result.error)?.error;
    if (deleteError) throw deleteError;

    await deps.deleteAuthUser(user.id);
    return Response.json({ success: true });
  } catch (error) {
    console.error('[auth/delete-account]', error);
    return Response.json({ error: 'Account deletion failed.' }, { status: 500 });
  }
}
