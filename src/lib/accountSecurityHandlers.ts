import { randomBytes } from 'node:crypto';
import { buildSubscriptionPayload } from './subscription';
import { getIstDateKey, PLAN_CONFIG } from './plans';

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
    .select('*, organizations(*)')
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
  const { error } = await db.from('profiles').insert(profile);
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

async function acceptMatchingInvite(db: any, user: AuthenticatedUser, profile: any) {
  if (profile.org_id || !user.email) return profile;

  const { data: invite, error: inviteError } = await db
    .from('organization_members')
    .select('id, org_id')
    .eq('invited_email', user.email.toLowerCase())
    .eq('status', 'invited')
    .maybeSingle();
  if (inviteError) throw inviteError;
  if (!invite) return profile;

  const { data: acceptedInvite, error: acceptError } = await db
    .from('organization_members')
    .update({ user_id: user.id, status: 'active' })
    .eq('id', invite.id)
    .eq('status', 'invited')
    .is('user_id', null)
    .select('id')
    .maybeSingle();
  if (acceptError) throw acceptError;
  if (!acceptedInvite) return profile;

  const { data: updatedProfile, error: profileError } = await db
    .from('profiles')
    .update({ org_id: invite.org_id })
    .eq('id', user.id)
    .is('org_id', null)
    .select('id')
    .maybeSingle();
  if (profileError) throw profileError;
  if (!updatedProfile) {
    const { error: rollbackError } = await db
      .from('organization_members')
      .update({ user_id: null, status: 'invited' })
      .eq('id', invite.id)
      .eq('user_id', user.id);
    if (rollbackError) throw rollbackError;
    return profile;
  }

  return { ...profile, org_id: invite.org_id };
}

export async function handleEnsureUserRecords(req: Request, deps: SecurityHandlerDependencies) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorizedResponse();

  try {
    const db = deps.adminDb();
    let profile = await ensureProfile(db, user);
    profile = await acceptMatchingInvite(db, user, profile);
    const subscription = await ensureSubscription(db, user.id);
    const normalizedSubscription = await normalizeSubscription(db, subscription);

    return Response.json({ profile, subscription: normalizedSubscription });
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
      .select('id, owner_id, seats_total, name')
      .eq('id', orgId)
      .maybeSingle();
    if (orgError) throw orgError;
    if (!org || org.owner_id !== user.id) {
      return Response.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const { count: currentSeats, error: seatError } = await db
      .from('organization_members')
      .select('*', { count: 'exact', head: true })
      .eq('org_id', orgId)
      .neq('status', 'inactive');
    if (seatError) throw seatError;
    if ((currentSeats ?? 0) >= org.seats_total) {
      return Response.json({ error: 'Seat limit reached. Please purchase more seats.' }, { status: 403 });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const { error: inviteError } = await db
      .from('organization_members')
      .insert({ org_id: orgId, invited_email: normalizedEmail, status: 'invited' });
    if (inviteError) throw inviteError;

    const resendApiKey = process.env.RESEND_API_KEY;
    if (resendApiKey) {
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
          text: `You've been invited to join the firm "${org.name}" on Draftee. Please log in or sign up at https://draftee.in using this email address (${normalizedEmail}) to join the firm.`,
        }),
      });
      if (!response.ok) throw new Error(`Invitation email failed with status ${response.status}`);
    }

    return Response.json({ success: true });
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
