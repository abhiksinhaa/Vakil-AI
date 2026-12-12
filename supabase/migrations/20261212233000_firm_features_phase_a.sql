-- Phase A: Firm ownership, pooled usage, server-only writes, and safe client ACLs.
-- Apply before deploying the application changes; the new server code reads these columns.
BEGIN;

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS plan_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS plan_payment_id text,
  ADD COLUMN IF NOT EXISTS refunded_at timestamptz;

UPDATE public.organizations
SET plan_started_at = COALESCE(plan_started_at, created_at, pg_catalog.transaction_timestamp())
WHERE plan_started_at IS NULL;

ALTER TABLE public.organizations
  ALTER COLUMN plan_started_at SET DEFAULT pg_catalog.transaction_timestamp(),
  ALTER COLUMN plan_started_at SET NOT NULL,
  ALTER COLUMN seats_total SET DEFAULT 3;

UPDATE public.organizations
SET seats_total = 3
WHERE seats_total IS NULL;

ALTER TABLE public.organizations
  ALTER COLUMN seats_total SET NOT NULL;

UPDATE public.organizations o
SET plan_started_at = COALESCE(p.created_at, o.created_at, o.plan_started_at),
    plan_payment_id = p.razorpay_payment_id
FROM public.profiles pr
JOIN public.payments p
  ON p.razorpay_payment_id = pr.razorpay_payment_id
 AND lower(COALESCE(p.plan, '')) = 'firm'
WHERE pr.org_id = o.id
  AND lower(COALESCE(pr.plan, '')) = 'firm'
  AND pr.razorpay_payment_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS organizations_plan_payment_id_unique
  ON public.organizations (plan_payment_id)
  WHERE plan_payment_id IS NOT NULL;

ALTER TABLE public.organization_members
  ADD COLUMN IF NOT EXISTS joined_at timestamptz;

UPDATE public.organization_members
SET joined_at = created_at
WHERE status = 'active'
  AND joined_at IS NULL;

ALTER TABLE public.drafts
  ADD COLUMN IF NOT EXISTS org_id uuid,
  ADD COLUMN IF NOT EXISTS created_by uuid;

ALTER TABLE public.matters
  ADD COLUMN IF NOT EXISTS org_id uuid,
  ADD COLUMN IF NOT EXISTS created_by uuid;

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS org_id uuid,
  ADD COLUMN IF NOT EXISTS created_by uuid;

ALTER TABLE public.hearings
  ADD COLUMN IF NOT EXISTS org_id uuid,
  ADD COLUMN IF NOT EXISTS created_by uuid;

DO $$
DECLARE
  target_table text;
  org_constraint text;
  creator_constraint text;
BEGIN
  FOREACH target_table IN ARRAY ARRAY['drafts', 'matters', 'tasks', 'hearings']
  LOOP
    org_constraint := target_table || '_org_id_fkey';
    creator_constraint := target_table || '_created_by_fkey';

    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conrelid = format('public.%I', target_table)::regclass
        AND conname = org_constraint
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (org_id) REFERENCES public.organizations(id)',
        target_table,
        org_constraint
      );
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conrelid = format('public.%I', target_table)::regclass
        AND conname = creator_constraint
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (created_by) REFERENCES auth.users(id)',
        target_table,
        creator_constraint
      );
    END IF;
  END LOOP;
END
$$;

CREATE INDEX IF NOT EXISTS drafts_org_created_at_idx
  ON public.drafts (org_id, created_at)
  WHERE org_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS matters_org_created_at_idx
  ON public.matters (org_id, created_at)
  WHERE org_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS tasks_org_created_at_idx
  ON public.tasks (org_id, created_at)
  WHERE org_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hearings_org_created_at_idx
  ON public.hearings (org_id, created_at)
  WHERE org_id IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.organization_members
    WHERE status = 'active'
      AND user_id IS NOT NULL
    GROUP BY org_id, user_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate active organization memberships exist; review before continuing.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.organization_members
    WHERE status = 'invited'
      AND invited_email IS NOT NULL
    GROUP BY org_id, lower(invited_email)
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate pending organization invitations exist; review before continuing.';
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS organization_members_active_org_user_unique
  ON public.organization_members (org_id, user_id)
  WHERE status = 'active' AND user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS organization_members_pending_email_unique
  ON public.organization_members (org_id, lower(invited_email))
  WHERE status = 'invited' AND invited_email IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.firm_draft_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  request_id uuid NOT NULL UNIQUE,
  period_start timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'committed', 'released')),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT (pg_catalog.transaction_timestamp() + interval '5 minutes'),
  completed_at timestamptz,
  CONSTRAINT firm_draft_reservations_status_state_check
    CHECK ((status = 'reserved' AND completed_at IS NULL)
        OR (status IN ('committed', 'released') AND completed_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS firm_draft_reservations_org_period_idx
  ON public.firm_draft_reservations (org_id, period_start, status);

ALTER TABLE public.firm_draft_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.firm_draft_reservations FROM PUBLIC, anon, authenticated;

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

  IF occupied_seats >= COALESCE(org_row.seats_total, 3) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'firm_seat_limit';
  END IF;

  INSERT INTO public.organization_members (org_id, invited_email, status)
  VALUES (p_org_id, pg_catalog.lower(pg_catalog.btrim(p_invited_email)), 'invited')
  RETURNING id INTO new_invite_id;

  RETURN new_invite_id;
END
$$;

CREATE OR REPLACE FUNCTION public.reserve_firm_draft(
  p_org_id uuid,
  p_user_id uuid,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  org_row public.organizations%ROWTYPE;
  request_row public.firm_draft_reservations%ROWTYPE;
  now_at timestamptz := pg_catalog.clock_timestamp();
  v_month_offset integer;
  v_period_start timestamptz;
  v_next_period_start timestamptz;
  v_used_count integer;
  new_reservation_id uuid;
  is_member boolean;
BEGIN
  SELECT *
  INTO org_row
  FROM public.organizations
  WHERE id = p_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('allowed', false, 'reason', 'firm_not_found');
  END IF;

  SELECT org_row.owner_id = p_user_id OR EXISTS (
    SELECT 1
    FROM public.organization_members m
    WHERE m.org_id = p_org_id
      AND m.user_id = p_user_id
      AND m.status = 'active'
  )
  INTO is_member;

  IF NOT COALESCE(is_member, false) THEN
    RETURN pg_catalog.jsonb_build_object('allowed', false, 'reason', 'not_active_member');
  END IF;

  IF org_row.refunded_at IS NOT NULL
     OR org_row.plan_expires_at IS NULL
     OR org_row.plan_expires_at <= now_at
     OR org_row.plan_started_at > now_at THEN
    RETURN pg_catalog.jsonb_build_object('allowed', false, 'reason', 'firm_inactive');
  END IF;

  v_month_offset :=
    (extract(year FROM now_at)::integer - extract(year FROM org_row.plan_started_at)::integer) * 12
    + extract(month FROM now_at)::integer - extract(month FROM org_row.plan_started_at)::integer;
  v_period_start := org_row.plan_started_at + pg_catalog.make_interval(months => v_month_offset);
  IF v_period_start > now_at THEN
    v_month_offset := v_month_offset - 1;
    v_period_start := org_row.plan_started_at + pg_catalog.make_interval(months => v_month_offset);
  END IF;
  v_next_period_start := org_row.plan_started_at + pg_catalog.make_interval(months => v_month_offset + 1);

  UPDATE public.firm_draft_reservations
  SET status = 'released',
      completed_at = now_at
  WHERE org_id = p_org_id
    AND period_start = v_period_start
    AND status = 'reserved'
    AND expires_at <= now_at;

  SELECT *
  INTO request_row
  FROM public.firm_draft_reservations
  WHERE request_id = p_request_id;

  IF FOUND THEN
    IF request_row.org_id <> p_org_id
       OR request_row.user_id <> p_user_id
       OR request_row.period_start <> v_period_start
       OR request_row.status = 'released' THEN
      RETURN pg_catalog.jsonb_build_object('allowed', false, 'reason', 'invalid_request_replay');
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'allowed', true,
      'reservation_id', request_row.id,
      'used', 1,
      'remaining', 499,
      'period_start', v_period_start,
      'period_end', v_next_period_start
    );
  END IF;

  SELECT count(*)::integer
  INTO v_used_count
  FROM public.firm_draft_reservations
  WHERE org_id = p_org_id
    AND period_start = v_period_start
    AND status IN ('reserved', 'committed');

  IF v_used_count >= 500 THEN
    RETURN pg_catalog.jsonb_build_object(
      'allowed', false,
      'reason', 'firm_draft_limit',
      'used', v_used_count,
      'remaining', 0,
      'period_start', v_period_start,
      'period_end', v_next_period_start
    );
  END IF;

  INSERT INTO public.firm_draft_reservations (
    org_id,
    user_id,
    request_id,
    period_start,
    expires_at
  )
  VALUES (
    p_org_id,
    p_user_id,
    p_request_id,
    v_period_start,
    now_at + interval '5 minutes'
  )
  RETURNING id INTO new_reservation_id;

  RETURN pg_catalog.jsonb_build_object(
    'allowed', true,
    'reservation_id', new_reservation_id,
    'used', v_used_count + 1,
    'remaining', 499 - v_used_count,
    'period_start', v_period_start,
    'period_end', v_next_period_start
  );
END
$$;

CREATE OR REPLACE FUNCTION public.commit_firm_draft_reservation(p_reservation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_status text;
BEGIN
  UPDATE public.firm_draft_reservations
  SET status = 'committed',
      completed_at = pg_catalog.clock_timestamp()
  WHERE id = p_reservation_id
    AND status = 'reserved'
    AND expires_at > pg_catalog.clock_timestamp();

  IF FOUND THEN
    RETURN;
  END IF;

  SELECT status
  INTO current_status
  FROM public.firm_draft_reservations
  WHERE id = p_reservation_id;

  IF current_status = 'committed' THEN
    RETURN;
  END IF;

  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'firm_reservation_not_committable';
END
$$;

CREATE OR REPLACE FUNCTION public.release_firm_draft_reservation(p_reservation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.firm_draft_reservations
  SET status = 'released',
      completed_at = pg_catalog.clock_timestamp()
  WHERE id = p_reservation_id
    AND status = 'reserved';
END
$$;

REVOKE ALL ON FUNCTION public.create_firm_invite(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_firm_draft(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.commit_firm_draft_reservation(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_firm_draft_reservation(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_firm_invite(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_firm_draft(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.commit_firm_draft_reservation(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_firm_draft_reservation(uuid) TO service_role;

REVOKE TRUNCATE, REFERENCES, TRIGGER
  ON ALL TABLES IN SCHEMA public
  FROM anon, authenticated;

REVOKE INSERT, DELETE
  ON TABLE public.profiles
  FROM PUBLIC, anon, authenticated;

REVOKE INSERT, UPDATE, DELETE
  ON TABLE public.subscriptions, public.organizations,
           public.organization_members, public.draft_usage, public.payments,
           public.firm_draft_reservations
  FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "Users can manage own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile settings" ON public.profiles;
CREATE POLICY "Users can view own profile"
  ON public.profiles FOR SELECT TO authenticated
  USING (id = auth.uid());
CREATE POLICY "Users can update own profile settings"
  ON public.profiles FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS "Org owners can update their org" ON public.organizations;
DROP POLICY IF EXISTS "Org owners can insert orgs" ON public.organizations;
DROP POLICY IF EXISTS "Org owners can manage members" ON public.organization_members;

DROP POLICY IF EXISTS "Users can manage their own subscription" ON public.subscriptions;
DROP POLICY IF EXISTS "Users can view their own subscription" ON public.subscriptions;
CREATE POLICY "Users can view their own subscription"
  ON public.subscriptions FOR SELECT TO authenticated
  USING (id = auth.uid());

DROP POLICY IF EXISTS "Users can insert own draft usage" ON public.draft_usage;

DROP POLICY IF EXISTS "Users can manage own drafts" ON public.drafts;
DROP POLICY IF EXISTS "Users can manage personal drafts" ON public.drafts;
CREATE POLICY "Users can manage personal drafts"
  ON public.drafts FOR ALL TO authenticated
  USING (auth.uid() = user_id AND org_id IS NULL AND created_by IS NULL)
  WITH CHECK (auth.uid() = user_id AND org_id IS NULL AND created_by IS NULL);

DROP POLICY IF EXISTS "Users manage own matters" ON public.matters;
DROP POLICY IF EXISTS "Users manage personal matters" ON public.matters;
CREATE POLICY "Users manage personal matters"
  ON public.matters FOR ALL TO authenticated
  USING (auth.uid() = user_id AND org_id IS NULL AND created_by IS NULL)
  WITH CHECK (auth.uid() = user_id AND org_id IS NULL AND created_by IS NULL);

DROP POLICY IF EXISTS "Users manage own tasks" ON public.tasks;
DROP POLICY IF EXISTS "Users manage personal tasks" ON public.tasks;
CREATE POLICY "Users manage personal tasks"
  ON public.tasks FOR ALL TO authenticated
  USING (auth.uid() = user_id AND org_id IS NULL AND created_by IS NULL)
  WITH CHECK (auth.uid() = user_id AND org_id IS NULL AND created_by IS NULL);

DROP POLICY IF EXISTS "Users manage own hearings" ON public.hearings;
DROP POLICY IF EXISTS "Users manage personal hearings" ON public.hearings;
CREATE POLICY "Users manage personal hearings"
  ON public.hearings FOR ALL TO authenticated
  USING (auth.uid() = user_id AND org_id IS NULL AND created_by IS NULL)
  WITH CHECK (auth.uid() = user_id AND org_id IS NULL AND created_by IS NULL);

COMMIT;

-- Non-destructive rollback:
-- Revert the application code first. Keep additive columns, the reservation
-- ledger, and usage data; do not DROP or DELETE Firm data. The tightened RLS
-- policies and protected-table DML revokes remain in place. If restoring the
-- exact pre-migration TRUNCATE/REFERENCES/TRIGGER ACLs is explicitly required,
-- run the snapshot-specific statements below after the application rollback.
-- The following restores only the TRUNCATE/REFERENCES/TRIGGER grants present in
-- the supplied pre-migration ACL snapshot; it intentionally reintroduces risk.
-- BEGIN;
-- GRANT TRIGGER, REFERENCES, TRUNCATE ON TABLE public.matters TO authenticated;
-- GRANT TRIGGER ON TABLE public.matters TO anon;
-- GRANT TRIGGER, REFERENCES, TRUNCATE ON TABLE public.hearings TO authenticated;
-- GRANT TRIGGER, REFERENCES, TRUNCATE ON TABLE public.hearings TO anon;
-- GRANT TRIGGER, REFERENCES, TRUNCATE ON TABLE public.feedback TO authenticated;
-- GRANT TRIGGER, REFERENCES ON TABLE public.feedback TO anon;
-- GRANT TRIGGER, REFERENCES ON TABLE public.tasks TO authenticated;
-- GRANT TRUNCATE, REFERENCES, TRIGGER ON TABLE public.profiles TO anon;
-- COMMIT;
