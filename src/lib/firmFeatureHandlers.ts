import { getFirmContext } from './firmDraftUsage';
import { FIRM_POOLED_DRAFTS_LIMIT } from './firm/pricing';

type AuthenticatedUser = {
  id: string;
};

type FirmFeatureDependencies = {
  requireUser: (req: Request) => Promise<AuthenticatedUser>;
  adminDb: () => any;
};

async function authenticate(req: Request, deps: FirmFeatureDependencies) {
  try {
    return await deps.requireUser(req);
  } catch {
    return null;
  }
}

function parseRpcResult(data: unknown) {
  const result = Array.isArray(data) ? data[0] : data;
  if (!result || typeof result !== 'object') {
    throw new Error('Firm usage RPC returned an invalid response.');
  }
  return result as {
    is_firm?: boolean;
    used?: number;
    remaining?: number;
    limit?: number;
    period_start?: string;
    period_end?: string;
  };
}

export async function handleFirmUsage(req: Request, deps: FirmFeatureDependencies) {
  const user = await authenticate(req, deps);
  if (!user) return Response.json({ error: 'Authentication required.' }, { status: 401 });

  try {
    const db = deps.adminDb();
    const url = new URL(req.url);
    const requestedOrgId = url.searchParams.get('orgId')?.trim() || '';
    let targetOrgId = requestedOrgId;

    if (targetOrgId) {
      const context = await getFirmContext(db, user.id, targetOrgId);
      if (!context?.isMember) {
        return Response.json({ error: 'You do not belong to this firm.' }, { status: 403 });
      }
      if (!context.isActive) {
        return Response.json({ isFirm: false });
      }
    } else {
      let profile: any = null;
      const richProfile = await db
        .from('profiles')
        .select('active_org_id, org_id')
        .eq('id', user.id)
        .maybeSingle();

      if (richProfile.error) {
        const msg = String(richProfile.error?.message || '');
        const code = String(richProfile.error?.code || '');
        if (code === '42703' || code === 'PGRST204' || msg.includes('active_org_id')) {
          const legacyProfile = await db
            .from('profiles')
            .select('org_id')
            .eq('id', user.id)
            .maybeSingle();
          if (legacyProfile.error) throw legacyProfile.error;
          profile = legacyProfile.data;
        } else {
          throw richProfile.error;
        }
      } else {
        profile = richProfile.data;
      }

      targetOrgId = profile?.active_org_id || profile?.org_id || '';
      if (!targetOrgId) return Response.json({ isFirm: false });
    }

    const { data, error } = await db.rpc('get_firm_draft_usage', {
      p_org_id: targetOrgId,
      p_user_id: user.id,
    });
    if (error) throw error;

    const usage = parseRpcResult(data);
    if (!usage.is_firm) return Response.json({ isFirm: false });

    const used = Number(usage.used);
    const remaining = Number(usage.remaining);
    const limit = Number(usage.limit ?? FIRM_POOLED_DRAFTS_LIMIT);
    if (!Number.isInteger(used) || !Number.isInteger(remaining) || used < 0 || remaining < 0) {
      throw new Error('Firm usage RPC returned invalid counts.');
    }

    return Response.json({
      isFirm: true,
      used,
      limit: Number.isInteger(limit) && limit >= 1 ? limit : FIRM_POOLED_DRAFTS_LIMIT,
      remaining,
      periodStart: usage.period_start ?? null,
      periodEnd: usage.period_end ?? null,
    });
  } catch (error) {
    console.error('[firm/usage]', error);
    return Response.json({ error: 'Unable to load Firm draft usage.' }, { status: 500 });
  }
}

async function getOwnerNoticeContext(db: any, userId: string) {
  const { data: profile, error: profileError } = await db
    .from('profiles')
    .select('plan, org_id')
    .eq('id', userId)
    .maybeSingle();

  if (profileError) throw profileError;
  if (String(profile?.plan || '').toLowerCase() !== 'firm' || !profile?.org_id) return null;

  const context = await getFirmContext(db, userId, profile.org_id);
  if (!context?.isOwner || !context.isActive) return null;

  const { data: organization, error: organizationError } = await db
    .from('organizations')
    .select('id, plan_payment_id, owner_welcome_dismissed_at')
    .eq('id', profile.org_id)
    .eq('owner_id', userId)
    .maybeSingle();

  if (organizationError) throw organizationError;
  if (!organization?.plan_payment_id) return null;
  return organization;
}

export async function handleFirmOwnerWelcome(req: Request, deps: FirmFeatureDependencies) {
  const user = await authenticate(req, deps);
  if (!user) return Response.json({ error: 'Authentication required.' }, { status: 401 });

  try {
    const db = deps.adminDb();
    const organization = await getOwnerNoticeContext(db, user.id);
    if (req.method === 'GET') {
      return Response.json({
        showNotice: Boolean(organization && !organization.owner_welcome_dismissed_at),
      });
    }

    if (req.method !== 'POST') {
      return Response.json({ error: 'Method not allowed.' }, { status: 405 });
    }

    if (organization && !organization.owner_welcome_dismissed_at) {
      const { error } = await db
        .from('organizations')
        .update({ owner_welcome_dismissed_at: new Date().toISOString() })
        .eq('id', organization.id)
        .eq('owner_id', user.id)
        .is('owner_welcome_dismissed_at', null);

      if (error) throw error;
    }

    return Response.json({ success: true });
  } catch (error) {
    console.error('[firm/owner-welcome]', error);
    return Response.json({ error: 'Unable to update Firm welcome notice.' }, { status: 500 });
  }
}
