type AuthenticatedUser = {
  id: string;
  email?: string;
};

type FirmInvitationDependencies = {
  requireUser: (req: Request) => Promise<AuthenticatedUser>;
  adminDb: () => any;
};

async function authenticate(req: Request, deps: FirmInvitationDependencies) {
  try {
    return await deps.requireUser(req);
  } catch {
    return null;
  }
}

function relatedOrganization(value: unknown) {
  return Array.isArray(value) ? value[0] ?? null : value;
}

export async function handlePendingFirmInvites(req: Request, deps: FirmInvitationDependencies) {
  const user = await authenticate(req, deps);
  if (!user) return Response.json({ error: 'Authentication required.' }, { status: 401 });
  if (!user.email) return Response.json({ invitations: [] });

  try {
    const db = deps.adminDb();
    const email = user.email.trim().toLowerCase();
    const { data: membershipRows, error: inviteError } = await db
      .from('organization_members')
      .select('id, org_id, invited_email, created_at, organizations(name, plan_expires_at, refunded_at)')
      .eq('status', 'invited')
      .eq('invited_email', email)
      .order('created_at', { ascending: true });

    if (inviteError) throw inviteError;

    const { data: profile, error: profileError } = await db
      .from('profiles')
      .select('org_id')
      .eq('id', user.id)
      .maybeSingle();

    if (profileError) throw profileError;

    const invitations = (membershipRows ?? []).map((invite: any) => {
      const organization = relatedOrganization(invite.organizations);
      const expiresAt = organization?.plan_expires_at
        ? new Date(organization.plan_expires_at)
        : null;
      const canAccept = !!profile &&
        !profile.org_id &&
        organization?.refunded_at == null &&
        expiresAt != null &&
        expiresAt > new Date();

      return {
        id: invite.id,
        orgId: invite.org_id,
        orgName: organization?.name || 'Firm',
        invitedEmail: invite.invited_email,
        canAccept,
      };
    });

    return Response.json({ invitations });
  } catch (error) {
    console.error('[org/pending-invites]', error);
    return Response.json({ error: 'Unable to load Firm invitations.' }, { status: 500 });
  }
}

export async function handleFirmInviteResponse(req: Request, deps: FirmInvitationDependencies) {
  const user = await authenticate(req, deps);
  if (!user) return Response.json({ error: 'Authentication required.' }, { status: 401 });
  if (!user.email) return Response.json({ error: 'Your account needs an email address to respond.' }, { status: 400 });

  try {
    const body = await req.json().catch(() => ({}));
    const { inviteId, action } = body as { inviteId?: string; action?: string };
    if (
      typeof inviteId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(inviteId) ||
      !['accept', 'decline'].includes(action || '')
    ) {
      return Response.json({ error: 'A valid invitation and response are required.' }, { status: 400 });
    }

    const { data: orgId, error } = await deps.adminDb().rpc('respond_firm_invite', {
      p_invite_id: inviteId,
      p_user_id: user.id,
      p_email: user.email.trim().toLowerCase(),
      p_action: action,
    });

    if (error) {
      const message = String(error.message || '');
      if (message.includes('firm_inactive')) {
        return Response.json({ error: 'This Firm plan is expired or refunded.' }, { status: 410 });
      }
      if (message.includes('already_in_a_firm')) {
        return Response.json({ error: 'You already belong to another Firm.' }, { status: 409 });
      }
      if (message.includes('invite_not_found')) {
        return Response.json({ error: 'Invitation not found.' }, { status: 404 });
      }
      if (message.includes('invite_not_available')) {
        return Response.json({ error: 'This invitation is no longer available for your account.' }, { status: 409 });
      }
      if (error.code === '42501') {
        return Response.json({ error: 'This invitation was sent to a different email address.' }, { status: 403 });
      }
      throw error;
    }

    return Response.json({
      success: true,
      action,
      orgId,
    });
  } catch (error) {
    console.error('[org/respond-invite]', error);
    return Response.json({ error: 'Unable to respond to Firm invitation.' }, { status: 500 });
  }
}
