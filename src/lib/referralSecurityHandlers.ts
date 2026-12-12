type AuthenticatedUser = {
  id: string;
  email?: string;
};

type ReferralHandlerDependencies = {
  requireUser: (req: Request) => Promise<AuthenticatedUser>;
  adminDb: () => any;
  getUserEmail: (userId: string) => Promise<string | null>;
};

async function isFirmOwnerOrActiveMember(db: any, userId: string) {
  const { data: profile, error: profileError } = await db
    .from('profiles')
    .select('plan')
    .eq('id', userId)
    .maybeSingle();
  if (profileError) throw profileError;
  if (String(profile?.plan ?? '').toLowerCase() === 'firm') return true;

  const { data: ownedOrganization, error: ownerError } = await db
    .from('organizations')
    .select('id')
    .eq('owner_id', userId)
    .limit(1)
    .maybeSingle();
  if (ownerError) throw ownerError;
  if (ownedOrganization) return true;

  const { data: activeMembership, error: membershipError } = await db
    .from('organization_members')
    .select('id')
    .eq('user_id', userId)
    .eq('status', 'active')
    .limit(1)
    .maybeSingle();
  if (membershipError) throw membershipError;

  return Boolean(activeMembership);
}

export async function handleApplyReferral(
  req: Request,
  deps: ReferralHandlerDependencies,
) {
  let user: AuthenticatedUser;
  try {
    user = await deps.requireUser(req);
  } catch {
    return Response.json({ applied: false, error: 'Not authenticated' }, { status: 401 });
  }

  const db = deps.adminDb();
  try {
    if (await isFirmOwnerOrActiveMember(db, user.id)) {
      return Response.json(
        { applied: false, error: 'Firm owners and active firm members cannot use referrals.' },
        { status: 403 },
      );
    }
  } catch (error) {
    console.error('Firm referral eligibility check failed', error);
    return Response.json({ applied: false, error: 'Unable to verify referral eligibility.' }, { status: 503 });
  }

  let body: { referralCode?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ applied: false, error: 'Invalid request body' }, { status: 400 });
  }

  if (typeof body.referralCode !== 'string' || !body.referralCode.trim()) {
    return Response.json({ applied: false }, { status: 400 });
  }
  if (!user.email?.trim()) {
    return Response.json({ applied: false, error: 'Email address required' }, { status: 400 });
  }

  const code = body.referralCode.trim().toUpperCase();
  const { data: referrer, error: referrerError } = await db
    .from('profiles')
    .select('id')
    .eq('referral_code', code)
    .maybeSingle();

  if (referrerError) {
    console.error('Referral lookup failed', referrerError);
    return Response.json({ applied: false }, { status: 500 });
  }
  if (!referrer?.id) return Response.json({ applied: false });

  const referrerId = String(referrer.id);
  try {
    if (await isFirmOwnerOrActiveMember(db, referrerId)) {
      return Response.json(
        { applied: false, error: 'Firm owners and active firm members cannot refer others.' },
        { status: 403 },
      );
    }
  } catch (error) {
    console.error('Referral owner eligibility check failed', error);
    return Response.json({ applied: false, error: 'Unable to verify referral eligibility.' }, { status: 503 });
  }

  if (referrerId === user.id) return Response.json({ applied: false });

  let referrerEmail: string | null;
  try {
    referrerEmail = await deps.getUserEmail(referrerId);
  } catch (error) {
    console.error('Referral owner email lookup failed', error);
    return Response.json({ applied: false }, { status: 500 });
  }

  if (
    user.email &&
    referrerEmail &&
    user.email.trim().toLowerCase() === referrerEmail.trim().toLowerCase()
  ) {
    return Response.json({ applied: false });
  }

  const { data: existingReferral, error: existingError } = await db
    .from('referrals')
    .select('id')
    .eq('referred_user_id', user.id)
    .maybeSingle();

  if (existingError) {
    console.error('Referral existence lookup failed', existingError);
    return Response.json({ applied: false }, { status: 500 });
  }
  if (existingReferral) return Response.json({ applied: false });

  const { error: insertError } = await db.from('referrals').insert({
    referrer_id: referrerId,
    referred_email: user.email.trim().toLowerCase(),
    referred_user_id: user.id,
    status: 'pending',
    created_at: new Date().toISOString(),
  });

  if (insertError) {
    if (insertError.code === '23505') return Response.json({ applied: false });
    console.error('Referral insert failed', insertError);
    return Response.json({ applied: false }, { status: 500 });
  }

  const { error: profileError } = await db
    .from('profiles')
    .update({ referred_by: referrerId })
    .eq('id', user.id);

  if (profileError) console.error('Referral profile update failed', profileError);

  return Response.json({ applied: true });
}
