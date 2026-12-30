import crypto from 'node:crypto';
import { isOrganizationPlanActive } from './planExpiry';
import { getExistingPlanDraftLimit } from './plans';

const DEFAULT_BATCH_SIZE = 100;

export function isAuthorizedCronRequest(
  req: Request,
  cronSecret = process.env.CRON_SECRET,
): { authorized: boolean; misconfigured?: boolean } {
  const secret = String(cronSecret || '').trim();
  if (!secret) {
    return { authorized: false, misconfigured: true };
  }

  const authHeader = req.headers.get('authorization') || '';
  const expected = `Bearer ${secret}`;
  const actualBuf = Buffer.from(authHeader, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');

  if (actualBuf.length !== expectedBuf.length) {
    return { authorized: false };
  }
  return { authorized: crypto.timingSafeEqual(actualBuf, expectedBuf) };
}

export async function runExpirePlansCron(
  db: any,
  options: { now?: Date; batchSize?: number } = {},
) {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const batchSize = Math.max(1, Math.min(500, Math.floor(options.batchSize ?? DEFAULT_BATCH_SIZE)));
  const freeDraftLimit = getExistingPlanDraftLimit('free');

  let firmOrgsScanned = 0;
  let firmUsersDowngraded = 0;
  let personalProfilesScanned = 0;
  let personalUsersDowngraded = 0;
  let firmPages = 0;
  let personalPages = 0;

  // Pass 1: Expire Firm organizations (and any refunded Firm orgs with linked profiles).
  // Keyset pagination by `id` ensures non-deleted organization rows are visited once.
  let lastOrgId: string | null = null;
  while (true) {
    let orgQuery = db
      .from('organizations')
      .select('id, owner_id, plan_started_at, plan_expires_at, refunded_at')
      .or(`plan_expires_at.lte.${nowIso},refunded_at.not.is.null`)
      .order('id', { ascending: true })
      .limit(batchSize);

    if (lastOrgId) {
      orgQuery = orgQuery.gt('id', lastOrgId);
    }

    const { data: orgBatch, error: orgError } = await orgQuery;
    if (orgError) throw orgError;
    if (!orgBatch || orgBatch.length === 0) break;

    firmPages += 1;
    firmOrgsScanned += orgBatch.length;
    lastOrgId = orgBatch[orgBatch.length - 1].id;

    const expiredOrgIds = orgBatch
      .filter((org: any) => !isOrganizationPlanActive(org, now))
      .map((org: any) => org.id)
      .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0);

    if (expiredOrgIds.length > 0) {
      // Keep Draftee 2.0 firm_subscriptions status in sync with expired organizations
      try {
        await db
          .from('firm_subscriptions')
          .update({ status: 'expired', updated_at: nowIso })
          .in('org_id', expiredOrgIds)
          .in('status', ['trialing', 'active', 'grace_period'])
          .lte('current_period_end', nowIso);
      } catch (fsErr) {
        console.warn('[cron/expire-plans] firm_subscriptions sync skipped:', fsErr);
      }

      let lastMemberProfileId: string | null = null;
      while (true) {
        let memberProfilesQuery = db
          .from('profiles')
          .select('id, org_id, plan, plan_expires_at')
          .in('org_id', expiredOrgIds)
          .order('id', { ascending: true })
          .limit(batchSize);

        if (lastMemberProfileId) {
          memberProfilesQuery = memberProfilesQuery.gt('id', lastMemberProfileId);
        }

        const { data: memberProfiles, error: memberProfilesError } = await memberProfilesQuery;
        if (memberProfilesError) throw memberProfilesError;
        if (!memberProfiles || memberProfiles.length === 0) break;

        lastMemberProfileId = memberProfiles[memberProfiles.length - 1].id;

        // NEVER downgrade an active Personal paid subscription ('basic', 'pro', 'premium')
        // just because a linked Firm organization expired!
        const legacyFirmMemberIds: string[] = [];
        const personalPaidLinkedIds: string[] = [];

        for (const row of memberProfiles) {
          const normalizedPlan = String(row.plan || 'free').trim().toLowerCase();
          const isPersonalPaid = normalizedPlan === 'basic' || normalizedPlan === 'pro' || normalizedPlan === 'premium';
          const expiryMs = row.plan_expires_at ? Date.parse(String(row.plan_expires_at)) : Number.NaN;
          const personalStillActive = isPersonalPaid && (!row.plan_expires_at || (Number.isFinite(expiryMs) && expiryMs > now.getTime()));

          if (personalStillActive) {
            personalPaidLinkedIds.push(row.id);
          } else {
            legacyFirmMemberIds.push(row.id);
          }
        }

        if (personalPaidLinkedIds.length > 0) {
          // Detach expired legacy org_id pointer without touching Personal plan, limits, or expiry
          const { error: detachError } = await db
            .from('profiles')
            .update({ org_id: null })
            .in('id', personalPaidLinkedIds)
            .in('org_id', expiredOrgIds);
          if (detachError) throw detachError;
        }

        if (legacyFirmMemberIds.length > 0) {
          const { data: downgradedRows, error: downgradeError } = await db
            .from('profiles')
            .update({
              plan: 'free',
              drafts_limit: freeDraftLimit,
              drafts_used: 0,
              plan_expires_at: null,
              org_id: null,
            })
            .in('id', legacyFirmMemberIds)
            .in('org_id', expiredOrgIds)
            .select('id');
          if (downgradeError) throw downgradeError;

          const downgradedIds = (downgradedRows || []).map((row: any) => row.id);
          firmUsersDowngraded += downgradedIds.length;

          if (downgradedIds.length > 0) {
            const { error: subError } = await db
              .from('subscriptions')
              .update({ plan: 'free' })
              .in('id', downgradedIds);
            if (subError) throw subError;
          }
        }

        if (memberProfiles.length < batchSize) break;
      }
    }

    if (orgBatch.length < batchSize) break;
  }

  // Pass 2: Expire personal paid plans where plan_expires_at has passed.
  // Never downgrades rows with missing (NULL) plan_expires_at or active Firm orgs.
  let lastProfileId: string | null = null;
  while (true) {
    let profileQuery = db
      .from('profiles')
      .select('id, plan, plan_expires_at, org_id, organizations!org_id(id, plan_started_at, plan_expires_at, refunded_at)')
      .neq('plan', 'free')
      .not('plan_expires_at', 'is', null)
      .lte('plan_expires_at', nowIso)
      .order('id', { ascending: true })
      .limit(batchSize);

    if (lastProfileId) {
      profileQuery = profileQuery.gt('id', lastProfileId);
    }

    const { data: profileBatch, error: profileError } = await profileQuery;
    if (profileError) throw profileError;
    if (!profileBatch || profileBatch.length === 0) break;

    personalPages += 1;
    personalProfilesScanned += profileBatch.length;
    lastProfileId = profileBatch[profileBatch.length - 1].id;

    const expiredPersonalIds: string[] = [];
    const expiredFirmLikeIds: string[] = [];

    for (const row of profileBatch) {
      if (row.org_id && isOrganizationPlanActive(row.organizations, now)) {
        continue;
      }
      if (row.org_id || String(row.plan || '').toLowerCase() === 'firm') {
        expiredFirmLikeIds.push(row.id);
      } else {
        expiredPersonalIds.push(row.id);
      }
    }

    const downgradedBatchIds: string[] = [];

    if (expiredPersonalIds.length > 0) {
      const { data: updatedPersonal, error: updateError } = await db
        .from('profiles')
        .update({
          plan: 'free',
          drafts_limit: freeDraftLimit,
          drafts_used: 0,
          plan_expires_at: null,
        })
        .in('id', expiredPersonalIds)
        .neq('plan', 'free')
        .lte('plan_expires_at', nowIso)
        .select('id');
      if (updateError) throw updateError;
      for (const row of updatedPersonal || []) {
        downgradedBatchIds.push(row.id);
      }
    }

    if (expiredFirmLikeIds.length > 0) {
      const { data: updatedFirmLike, error: updateFirmError } = await db
        .from('profiles')
        .update({
          plan: 'free',
          drafts_limit: freeDraftLimit,
          drafts_used: 0,
          plan_expires_at: null,
          org_id: null,
        })
        .in('id', expiredFirmLikeIds)
        .neq('plan', 'free')
        .lte('plan_expires_at', nowIso)
        .select('id');
      if (updateFirmError) throw updateFirmError;
      for (const row of updatedFirmLike || []) {
        downgradedBatchIds.push(row.id);
      }
    }

    if (downgradedBatchIds.length > 0) {
      personalUsersDowngraded += downgradedBatchIds.length;
      const { error: subError } = await db
        .from('subscriptions')
        .update({ plan: 'free' })
        .in('id', downgradedBatchIds);
      if (subError) throw subError;
    }

    if (profileBatch.length < batchSize) break;
  }

  return {
    ok: true,
    checkedAt: nowIso,
    firmOrgsScanned,
    firmUsersDowngraded,
    firmPages,
    personalProfilesScanned,
    personalUsersDowngraded,
    personalPages,
    totalDowngraded: firmUsersDowngraded + personalUsersDowngraded,
  };
}

export async function handleExpirePlansCronRequest(
  req: Request,
  deps: {
    adminDb: () => any;
    cronSecret?: string;
    now?: Date;
    batchSize?: number;
  },
): Promise<Response> {
  const auth = isAuthorizedCronRequest(req, deps.cronSecret);
  if (auth.misconfigured) {
    return Response.json({ error: 'Cron secret is not configured.' }, { status: 500 });
  }
  if (!auth.authorized) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const db = deps.adminDb();
    const summary = await runExpirePlansCron(db, {
      now: deps.now,
      batchSize: deps.batchSize,
    });
    return Response.json(summary);
  } catch (error) {
    console.error('[cron/expire-plans] Failed:', error);
    return Response.json({ error: 'Failed to expire paid plans.' }, { status: 500 });
  }
}
