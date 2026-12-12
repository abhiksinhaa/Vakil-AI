-- Phase B: server-reported Firm usage and a one-time owner welcome notice.
-- Apply after the Phase A migration and before deploying the Phase B application code.
BEGIN;

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS owner_welcome_dismissed_at timestamptz;

UPDATE public.organizations
SET owner_welcome_dismissed_at = pg_catalog.transaction_timestamp()
WHERE plan_payment_id IS NOT NULL
  AND owner_welcome_dismissed_at IS NULL;

CREATE OR REPLACE FUNCTION public.get_firm_draft_usage(
  p_org_id uuid,
  p_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  org_row public.organizations%ROWTYPE;
  now_at timestamptz := pg_catalog.clock_timestamp();
  month_offset integer;
  period_start_at timestamptz;
  next_period_start timestamptz;
  used_count integer;
  is_member boolean;
BEGIN
  SELECT *
  INTO org_row
  FROM public.organizations
  WHERE id = p_org_id;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('is_firm', false, 'reason', 'firm_not_found');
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
    RETURN pg_catalog.jsonb_build_object('is_firm', false, 'reason', 'not_active_member');
  END IF;

  IF org_row.refunded_at IS NOT NULL
     OR org_row.plan_expires_at IS NULL
     OR org_row.plan_expires_at <= now_at
     OR org_row.plan_started_at > now_at THEN
    RETURN pg_catalog.jsonb_build_object('is_firm', false, 'reason', 'firm_inactive');
  END IF;

  month_offset :=
    (extract(year FROM now_at)::integer - extract(year FROM org_row.plan_started_at)::integer) * 12
    + extract(month FROM now_at)::integer - extract(month FROM org_row.plan_started_at)::integer;
  period_start_at := org_row.plan_started_at + pg_catalog.make_interval(months => month_offset);
  IF period_start_at > now_at THEN
    month_offset := month_offset - 1;
    period_start_at := org_row.plan_started_at + pg_catalog.make_interval(months => month_offset);
  END IF;
  next_period_start := org_row.plan_started_at + pg_catalog.make_interval(months => month_offset + 1);

  SELECT count(*)::integer
  INTO used_count
  FROM public.firm_draft_reservations
  WHERE org_id = p_org_id
    AND period_start = period_start_at
    AND (
      status = 'committed'
      OR (status = 'reserved' AND expires_at > now_at)
    );

  RETURN pg_catalog.jsonb_build_object(
    'is_firm', true,
    'used', used_count,
    'limit', 500,
    'remaining', greatest(0, 500 - used_count),
    'period_start', period_start_at,
    'period_end', next_period_start
  );
END
$$;

REVOKE ALL ON FUNCTION public.get_firm_draft_usage(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_firm_draft_usage(uuid, uuid) TO service_role;

COMMIT;

-- Non-destructive rollback:
-- Revert the application code first. Keep the dismissal timestamps and usage
-- ledger; they do not grant access. If the read-only RPC must be removed:
-- BEGIN;
-- DROP FUNCTION IF EXISTS public.get_firm_draft_usage(uuid, uuid);
-- COMMIT;
