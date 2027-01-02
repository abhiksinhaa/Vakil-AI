import { createHash } from 'node:crypto';
import { listUserFirmWorkspaces, resolveFirmAccess } from './workspace';
import { recordFirmAuditLog } from './audit';
import { normalizeFirmTier } from './pricing';

export type OnboardingDeps = {
  requireUser: (req: Request) => Promise<{ id: string; email?: string | null; user_metadata?: Record<string, unknown> }>;
  adminDb: () => any;
};

function unauthorized() {
  return Response.json({ error: 'Authentication required.' }, { status: 401 });
}

async function authenticate(req: Request, deps: OnboardingDeps) {
  try {
    return await deps.requireUser(req);
  } catch {
    return null;
  }
}

export function hashInvitationToken(rawToken: string): string {
  return createHash('sha256').update(rawToken.trim(), 'utf8').digest('hex');
}

function isMissingOnboardingColumns(error: any): boolean {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    message.includes('account_track') ||
    message.includes('onboarding_completed_at') ||
    message.includes('active_org_id')
  );
}

export function hasActivePersonalPaidPlan(profile: any, now = new Date()): boolean {
  const plan = String(profile?.plan || 'free').trim().toLowerCase();
  if (plan !== 'basic' && plan !== 'pro' && plan !== 'premium') return false;
  if (!profile?.plan_expires_at) return true;
  const expiryMs = Date.parse(String(profile.plan_expires_at));
  return Number.isFinite(expiryMs) && expiryMs > now.getTime();
}

export function isFirmOnlyProfile(profile: any, firmCount: number, now = new Date()): boolean {
  const hasFirmContext =
    profile?.account_track === 'firm' ||
    firmCount > 0 ||
    Boolean(profile?.org_id);
  if (!hasFirmContext) return false;
  return !hasActivePersonalPaidPlan(profile, now);
}

async function loadProfileForWorkspace(db: any, userId: string) {
  const richProfile = await db
    .from('profiles')
    .select('id, plan, plan_expires_at, account_track, onboarding_completed_at, active_org_id, org_id, full_name')
    .eq('id', userId)
    .maybeSingle();

  if (richProfile.error) {
    if (!isMissingOnboardingColumns(richProfile.error)) throw richProfile.error;
    const legacyProfile = await db
      .from('profiles')
      .select('id, plan, plan_expires_at, org_id, full_name')
      .eq('id', userId)
      .maybeSingle();
    if (legacyProfile.error) throw legacyProfile.error;
    return legacyProfile.data;
  }
  return richProfile.data;
}

/**
 * GET /api/workspaces
 * Returns user's onboarding status, Personal workspace summary, and all Firm memberships.
 */
export async function handleGetWorkspaces(req: Request, deps: OnboardingDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const db = deps.adminDb();
    const profile = await loadProfileForWorkspace(db, user.id);

    const firms = await listUserFirmWorkspaces(db, user.id);
    const activeOrgId = profile?.active_org_id ?? profile?.org_id ?? null;
    const now = new Date();
    const hasPersonalSubscription = hasActivePersonalPaidPlan(profile, now);
    const isFirmOnly = isFirmOnlyProfile(profile, firms.length, now);
    const resolvedActiveFirm = activeOrgId
      ? firms.find((f) => f.orgId === activeOrgId) ?? (isFirmOnly && firms.length > 0 ? firms[0] : null)
      : isFirmOnly && firms.length > 0
        ? firms[0]
        : null;

    const hasExplicitOnboardingColumn = Boolean(profile && 'onboarding_completed_at' in profile);
    const needsOnboarding = Boolean(
      (!profile && firms.length === 0) ||
      (profile &&
        hasExplicitOnboardingColumn &&
        profile.onboarding_completed_at === null &&
        firms.length === 0 &&
        !profile.org_id),
    );

    return Response.json({
      needsOnboarding,
      accountTrack: profile?.account_track ?? (firms.length > 0 ? 'firm' : 'lawyer'),
      onboardingCompletedAt: profile?.onboarding_completed_at ?? null,
      isFirmOnly,
      hasPersonalSubscription,
      activeWorkspace: resolvedActiveFirm
        ? { type: 'firm' as const, orgId: resolvedActiveFirm.orgId }
        : { type: 'personal' as const, orgId: null },
      personal: {
        plan: profile?.plan || 'free',
        name: profile?.full_name || user.email?.split('@')[0] || 'Personal Edition',
      },
      firms,
    });
  } catch (error) {
    console.error('[workspaces/get]', error);
    return Response.json({ error: 'Unable to load workspaces.' }, { status: 500 });
  }
}

/**
 * POST /api/workspaces
 * Switches active workspace between Personal (orgId: null) and an authorized Firm (orgId: uuid).
 * Prevents Firm-only accounts from switching into an unauthorized Personal workspace.
 */
export async function handleSwitchWorkspace(req: Request, deps: OnboardingDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const orgId = typeof body?.orgId === 'string' && body.orgId.trim() ? body.orgId.trim() : null;
    const db = deps.adminDb();

    if (orgId) {
      const authz = await resolveFirmAccess(db, user.id, orgId, undefined, {
        requireActiveSubscription: false,
      });
      if (!authz.access) {
        return Response.json({ error: authz.error || 'Firm access denied.' }, { status: authz.status || 403 });
      }
    } else {
      const [profile, firms] = await Promise.all([
        loadProfileForWorkspace(db, user.id),
        listUserFirmWorkspaces(db, user.id),
      ]);
      if (isFirmOnlyProfile(profile, firms.length)) {
        return Response.json(
          { error: 'Firm-only accounts cannot switch to Personal Edition.' },
          { status: 403 },
        );
      }
    }

    const now = new Date().toISOString();
    const { error } = await db
      .from('profiles')
      .update({
        active_org_id: orgId,
        updated_at: now,
      })
      .eq('id', user.id);

    if (error && !isMissingOnboardingColumns(error)) throw error;

    return Response.json({
      success: true,
      activeWorkspace: orgId ? { type: 'firm', orgId } : { type: 'personal', orgId: null },
    });
  } catch (error) {
    console.error('[workspaces/switch]', error);
    return Response.json({ error: 'Unable to switch workspace.' }, { status: 500 });
  }
}

/**
 * POST /api/onboarding/account-type
 * Saves Lawyer / Advocate / Firm account selection.
 * Lawyer & Advocate mark onboarding complete immediately; Firm proceeds to /firm/onboarding.
 */
export async function handleSelectAccountTrack(req: Request, deps: OnboardingDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const accountTrack = String(body?.accountTrack || '').trim().toLowerCase();
    if (!['lawyer', 'advocate', 'firm'].includes(accountTrack)) {
      return Response.json(
        { error: 'Please select Lawyer, Advocate, or Law Firm / Chamber.' },
        { status: 400 },
      );
    }

    const db = deps.adminDb();
    const now = new Date().toISOString();
    const updatePayload: Record<string, unknown> = {
      account_track: accountTrack,
      updated_at: now,
    };

    if (accountTrack === 'lawyer' || accountTrack === 'advocate') {
      updatePayload.onboarding_completed_at = now;
      updatePayload.active_org_id = null;
    }

    const { error } = await db
      .from('profiles')
      .update(updatePayload)
      .eq('id', user.id);

    if (error) {
      if (isMissingOnboardingColumns(error)) {
        return Response.json({
          success: true,
          accountTrack,
          nextPath: accountTrack === 'firm' ? '/firm/onboarding' : '/dashboard',
        });
      }
      throw error;
    }

    return Response.json({
      success: true,
      accountTrack,
      nextPath: accountTrack === 'firm' ? '/firm/onboarding' : '/dashboard',
    });
  } catch (error) {
    console.error('[onboarding/account-type]', error);
    return Response.json({ error: 'Unable to save account selection.' }, { status: 500 });
  }
}

const VALID_ORG_TYPES = new Set(['law_firm', 'chamber', 'legal_practice', 'other']);

/**
 * POST /api/firm/onboarding
 * Transactionally creates a Firm organization, owner membership, 10 RBAC roles,
 * initial trial/tier subscription, and audit record.
 */
export async function handleCreateFirmOrganization(req: Request, deps: OnboardingDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const firmName = typeof body?.name === 'string' ? body.name.trim() : '';
    const rawType = typeof body?.organizationType === 'string' ? body.organizationType.trim().toLowerCase() : 'law_firm';
    const organizationType = VALID_ORG_TYPES.has(rawType) ? rawType : 'law_firm';
    const country = typeof body?.country === 'string' && body.country.trim() ? body.country.trim() : 'India';
    const state = typeof body?.state === 'string' ? body.state.trim() : '';
    const district = typeof body?.district === 'string' ? body.district.trim() : '';
    const city = typeof body?.city === 'string' ? body.city.trim() : '';
    const address = typeof body?.address === 'string' ? body.address.trim() : '';
    const email = typeof body?.email === 'string' ? body.email.trim() : (user.email || '');
    const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
    const website = typeof body?.website === 'string' ? body.website.trim() : '';
    const teamSize = typeof body?.teamSize === 'string' ? body.teamSize.trim() : '';
    const practiceAreas = Array.isArray(body?.practiceAreas)
      ? body.practiceAreas.map((v: unknown) => String(v).trim()).filter(Boolean).slice(0, 20)
      : [];
    const logoUrl = typeof body?.logoUrl === 'string' ? body.logoUrl.trim() : '';
    const firmTier = normalizeFirmTier(body?.firmTier);

    if (firmName.length < 2 || firmName.length > 120) {
      return Response.json(
        { error: 'Please enter a valid firm name (2 to 120 characters).' },
        { status: 400 },
      );
    }
    if (!state) {
      return Response.json(
        { error: 'Please select a State / Union Territory.' },
        { status: 400 },
      );
    }

    const db = deps.adminDb();
    const [profile, firms] = await Promise.all([
      loadProfileForWorkspace(db, user.id),
      listUserFirmWorkspaces(db, user.id),
    ]);
    if (
      profile?.account_track &&
      profile.account_track !== 'firm' &&
      firms.length === 0 &&
      !profile.org_id
    ) {
      return Response.json(
        { error: 'Personal-only accounts cannot create a Firm workspace directly. Accept a Firm invitation to join an organization.' },
        { status: 403 },
      );
    }

    const { data: orgId, error } = await db.rpc('create_firm_organization', {
      p_owner_id: user.id,
      p_name: firmName,
      p_organization_type: organizationType,
      p_country: country,
      p_state: state || null,
      p_district: district || null,
      p_city: city || null,
      p_address: address || null,
      p_email: email || null,
      p_phone: phone || null,
      p_website: website || null,
      p_team_size: teamSize || null,
      p_practice_areas: practiceAreas,
      p_logo_url: logoUrl || null,
      p_firm_tier: firmTier,
    });

    if (error) throw error;
    if (!orgId) {
      throw new Error('Organization onboarding returned no ID.');
    }

    return Response.json({
      success: true,
      orgId,
      nextPath: '/firm/dashboard',
    });
  } catch (error) {
    console.error('[firm/onboarding]', error);
    return Response.json({ error: 'Unable to create organization right now.' }, { status: 500 });
  }
}

/**
 * GET /api/firm/invitations/accept?token=...
 * Validates a token invitation for preview without mutating membership.
 */
export async function handlePreviewFirmInviteToken(req: Request, deps: OnboardingDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const url = new URL(req.url);
    const rawToken = url.searchParams.get('token')?.trim() || '';
    if (!rawToken) {
      return Response.json({ error: 'Invitation token is required.' }, { status: 400 });
    }

    const tokenHash = hashInvitationToken(rawToken);
    const db = deps.adminDb();
    const { data: invite, error } = await db
      .from('organization_invitations')
      .select('id, org_id, email, role_slug, expires_at, status, revoked_at, accepted_at, organizations(name, organization_type), organization_roles(name)')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (error) throw error;
    if (!invite) {
      return Response.json({ error: 'Invitation not found.' }, { status: 404 });
    }
    if (invite.status === 'revoked' || invite.revoked_at) {
      return Response.json({ error: 'This invitation has been revoked.' }, { status: 410 });
    }
    if (invite.status === 'accepted' || invite.accepted_at) {
      return Response.json({ error: 'This invitation has already been accepted.' }, { status: 409 });
    }
    if (new Date(invite.expires_at) <= new Date()) {
      return Response.json({ error: 'This invitation has expired.' }, { status: 410 });
    }

    const org = Array.isArray(invite.organizations) ? invite.organizations[0] : invite.organizations;
    const role = Array.isArray(invite.organization_roles) ? invite.organization_roles[0] : invite.organization_roles;
    const userEmail = (user.email || '').trim().toLowerCase();

    return Response.json({
      invitation: {
        id: invite.id,
        orgId: invite.org_id,
        orgName: org?.name || 'Law Firm',
        organizationType: org?.organization_type || 'law_firm',
        invitedEmail: invite.email,
        roleSlug: invite.role_slug,
        roleName: role?.name || invite.role_slug,
        expiresAt: invite.expires_at,
        emailMatches: Boolean(userEmail && userEmail === String(invite.email || '').trim().toLowerCase()),
      },
    });
  } catch (error) {
    console.error('[firm/invitations/preview]', error);
    return Response.json({ error: 'Unable to validate invitation.' }, { status: 500 });
  }
}

/**
 * POST /api/firm/invitations/accept
 * Accepts a token invitation securely via PostgreSQL transaction.
 */
export async function handleAcceptFirmInviteToken(req: Request, deps: OnboardingDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  if (!user.email) {
    return Response.json({ error: 'An email address is required to accept a firm invitation.' }, { status: 400 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const rawToken = typeof body?.token === 'string' ? body.token.trim() : '';
    if (!rawToken) {
      return Response.json({ error: 'Invitation token is required.' }, { status: 400 });
    }

    const db = deps.adminDb();
    const tokenHash = hashInvitationToken(rawToken);
    const { data: orgId, error } = await db.rpc('accept_firm_organization_invitation', {
      p_token_hash: tokenHash,
      p_user_id: user.id,
      p_user_email: user.email.trim().toLowerCase(),
    });

    if (error) {
      const msg = String(error.message || '');
      if (msg.includes('invitation_not_found')) {
        return Response.json({ error: 'Invitation not found.' }, { status: 404 });
      }
      if (msg.includes('invitation_revoked')) {
        return Response.json({ error: 'This invitation has been revoked.' }, { status: 410 });
      }
      if (msg.includes('invitation_expired')) {
        return Response.json({ error: 'This invitation has expired.' }, { status: 410 });
      }
      if (msg.includes('invitation_already_accepted')) {
        return Response.json({ error: 'This invitation was already accepted.' }, { status: 409 });
      }
      if (msg.includes('invitation_email_mismatch')) {
        return Response.json({ error: 'Please sign in with the invited email address to accept.' }, { status: 403 });
      }
      if (msg.includes('already_firm_member')) {
        return Response.json({ error: 'You are already an active member of this firm.' }, { status: 409 });
      }
      if (msg.includes('firm_seat_limit_reached')) {
        return Response.json({ error: 'This firm has reached its seat limit. Ask the Firm Owner to add seats.' }, { status: 409 });
      }
      if (msg.includes('firm_inactive')) {
        return Response.json({ error: 'This firm workspace is currently inactive.' }, { status: 403 });
      }
      throw error;
    }

    if (orgId) {
      await recordFirmAuditLog(db, {
        orgId: String(orgId),
        actorId: user.id,
        entityType: 'organization_member',
        entityId: user.id,
        action: 'member.joined_via_invite',
      });
    }

    return Response.json({
      success: true,
      orgId,
      nextPath: '/firm/dashboard',
    });
  } catch (error) {
    console.error('[firm/invitations/accept]', error);
    return Response.json({ error: 'Unable to accept invitation right now.' }, { status: 500 });
  }
}
