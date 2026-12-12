-- Phase C: explicit, email-bound invite responses and membership activation.
-- Apply after the Phase A migration and before deploying the Phase C application code.
BEGIN;

CREATE OR REPLACE FUNCTION public.create_firm_invite(
  p_org_id uuid,
  p_owner_id uuid,
  p_invited_email text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  org_row public.organizations%ROWTYPE;
  occupied_seats integer;
  new_invite_id uuid;
BEGIN
  SELECT *
  INTO org_row
  FROM public.organizations
  WHERE id = p_org_id
  FOR UPDATE;

  IF NOT FOUND OR org_row.owner_id IS DISTINCT FROM p_owner_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'firm_owner_required';
  END IF;

  IF p_invited_email IS NULL OR pg_catalog.btrim(p_invited_email) = '' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'firm_invite_email_required';
  END IF;

  IF org_row.refunded_at IS NOT NULL
     OR org_row.plan_expires_at IS NULL
     OR org_row.plan_expires_at <= pg_catalog.clock_timestamp() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'firm_inactive';
  END IF;

  SELECT count(*)::integer
  INTO occupied_seats
  FROM public.organization_members
  WHERE org_id = p_org_id
    AND status IS DISTINCT FROM 'inactive';

  IF NOT EXISTS (
    SELECT 1
    FROM public.organization_members
    WHERE org_id = p_org_id
      AND user_id = p_owner_id
      AND status = 'active'
  ) THEN
    occupied_seats := occupied_seats + 1;
  END IF;

  IF occupied_seats >= GREATEST(COALESCE(org_row.seats_total, 3), 3) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'firm_seat_limit';
  END IF;

  INSERT INTO public.organization_members (org_id, invited_email, status)
  VALUES (p_org_id, pg_catalog.lower(pg_catalog.btrim(p_invited_email)), 'invited')
  RETURNING id INTO new_invite_id;

  RETURN new_invite_id;
END
$$;

CREATE OR REPLACE FUNCTION public.respond_firm_invite(
  p_invite_id uuid,
  p_user_id uuid,
  p_email text,
  p_action text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  target_org_id uuid;
  org_row public.organizations%ROWTYPE;
  invite_row public.organization_members%ROWTYPE;
  current_org_id uuid;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('accept', 'decline') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'invalid_invite_action';
  END IF;

  IF p_email IS NULL OR pg_catalog.btrim(p_email) = '' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'invite_email_required';
  END IF;

  SELECT org_id
  INTO target_org_id
  FROM public.organization_members
  WHERE id = p_invite_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'invite_not_found';
  END IF;

  SELECT *
  INTO org_row
  FROM public.organizations
  WHERE id = target_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'firm_not_found';
  END IF;

  SELECT *
  INTO invite_row
  FROM public.organization_members
  WHERE id = p_invite_id
    AND org_id = target_org_id
  FOR UPDATE;

  IF NOT FOUND
     OR invite_row.status IS DISTINCT FROM 'invited'
     OR invite_row.user_id IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'invite_not_available';
  END IF;

  IF lower(COALESCE(invite_row.invited_email, '')) <> lower(p_email) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'invite_email_mismatch';
  END IF;

  IF p_action = 'decline' THEN
    UPDATE public.organization_members
    SET status = 'inactive'
    WHERE id = p_invite_id
      AND org_id = target_org_id;
    RETURN target_org_id;
  END IF;

  IF org_row.refunded_at IS NOT NULL
     OR org_row.plan_expires_at IS NULL
     OR org_row.plan_expires_at <= pg_catalog.clock_timestamp()
     OR org_row.plan_started_at > pg_catalog.clock_timestamp() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'firm_inactive';
  END IF;

  SELECT org_id
  INTO current_org_id
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'profile_not_found';
  END IF;

  IF current_org_id IS NOT NULL AND current_org_id <> target_org_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'already_in_a_firm';
  END IF;

  UPDATE public.organization_members
  SET user_id = p_user_id,
      status = 'active',
      joined_at = pg_catalog.clock_timestamp()
  WHERE id = p_invite_id
    AND org_id = target_org_id
    AND status = 'invited'
    AND user_id IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invite_not_available';
  END IF;

  IF current_org_id IS NULL THEN
    UPDATE public.profiles
    SET org_id = target_org_id
    WHERE id = p_user_id
      AND org_id IS NULL;

    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'profile_firm_assignment_failed';
    END IF;
  END IF;

  RETURN target_org_id;
END
$$;

REVOKE ALL ON FUNCTION public.respond_firm_invite(uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.respond_firm_invite(uuid, uuid, text, text) TO service_role;

COMMIT;

-- Non-destructive rollback:
-- Revert the application code first. Restore create_firm_invite from the Phase A
-- migration (its seat check uses COALESCE(org_row.seats_total, 3)), then drop
-- the response RPC. Accepted memberships and joined_at history are preserved:
-- BEGIN;
-- DROP FUNCTION IF EXISTS public.respond_firm_invite(uuid, uuid, text, text);
-- COMMIT;
