-- Track billing_cycle and index paid plan expiry checks.
-- Do NOT mutate or delete any existing user rows; review legacy rows separately with the read-only SELECT below.
--
-- Diagnostic SELECT (read-only) for paid users with missing or past expiry:
-- SELECT
--   p.id AS user_id,
--   p.email,
--   p.plan AS profile_plan,
--   s.plan AS subscription_plan,
--   p.plan_expires_at,
--   p.org_id,
--   o.plan_expires_at AS org_plan_expires_at,
--   o.refunded_at AS org_refunded_at,
--   CASE
--     WHEN o.id IS NOT NULL AND o.refunded_at IS NOT NULL THEN 'firm_refunded'
--     WHEN o.id IS NOT NULL AND o.plan_expires_at IS NULL THEN 'firm_missing_expiry'
--     WHEN o.id IS NOT NULL AND o.plan_expires_at <= pg_catalog.now() THEN 'firm_expired'
--     WHEN lower(COALESCE(p.plan, 'free')) <> 'free' AND p.plan_expires_at IS NULL THEN 'missing_expiry'
--     WHEN lower(COALESCE(p.plan, 'free')) <> 'free' AND p.plan_expires_at <= pg_catalog.now() THEN 'expired'
--     WHEN lower(COALESCE(p.plan, 'free')) = 'free' AND p.org_id IS NULL AND lower(COALESCE(s.plan, 'free')) <> 'free' THEN 'stale_subscription'
--     ELSE 'unknown'
--   END AS issue_type
-- FROM public.profiles p
-- LEFT JOIN public.subscriptions s ON s.id = p.id
-- LEFT JOIN public.organizations o ON o.id = p.org_id
-- WHERE (
--     lower(COALESCE(p.plan, 'free')) <> 'free'
--     AND (p.plan_expires_at IS NULL OR p.plan_expires_at <= pg_catalog.now())
--   )
--   OR (
--     p.org_id IS NOT NULL
--     AND (o.id IS NULL OR o.refunded_at IS NOT NULL OR o.plan_expires_at IS NULL OR o.plan_expires_at <= pg_catalog.now())
--   )
--   OR (
--     lower(COALESCE(p.plan, 'free')) = 'free'
--     AND p.org_id IS NULL
--     AND lower(COALESCE(s.plan, 'free')) <> 'free'
--   )
-- ORDER BY COALESCE(o.plan_expires_at, p.plan_expires_at) ASC NULLS FIRST, p.id ASC;

BEGIN;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS billing_cycle text;

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS billing_cycle text;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS billing_cycle text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND conname = 'profiles_billing_cycle_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_billing_cycle_check
      CHECK (billing_cycle IS NULL OR billing_cycle IN ('monthly', 'annual'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.organizations'::regclass
      AND conname = 'organizations_billing_cycle_check'
  ) THEN
    ALTER TABLE public.organizations
      ADD CONSTRAINT organizations_billing_cycle_check
      CHECK (billing_cycle IS NULL OR billing_cycle IN ('monthly', 'annual'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.payments'::regclass
      AND conname = 'payments_billing_cycle_check'
  ) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_billing_cycle_check
      CHECK (billing_cycle IS NULL OR billing_cycle IN ('monthly', 'annual'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS profiles_paid_expiry_idx
  ON public.profiles (plan_expires_at, id)
  WHERE lower(COALESCE(plan, 'free')) <> 'free' AND plan_expires_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS organizations_expiry_idx
  ON public.organizations (plan_expires_at, id)
  WHERE refunded_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS payments_razorpay_payment_id_unique_idx
  ON public.payments (razorpay_payment_id)
  WHERE razorpay_payment_id IS NOT NULL;

COMMIT;

-- Non-destructive rollback:
-- BEGIN;
-- DROP INDEX IF EXISTS public.profiles_paid_expiry_idx;
-- DROP INDEX IF EXISTS public.organizations_expiry_idx;
-- DROP INDEX IF EXISTS public.payments_razorpay_payment_id_unique_idx;
-- ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_billing_cycle_check;
-- ALTER TABLE public.organizations DROP CONSTRAINT IF EXISTS organizations_billing_cycle_check;
-- ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_billing_cycle_check;
-- ALTER TABLE public.profiles DROP COLUMN IF EXISTS billing_cycle;
-- ALTER TABLE public.organizations DROP COLUMN IF EXISTS billing_cycle;
-- ALTER TABLE public.payments DROP COLUMN IF EXISTS billing_cycle;
-- COMMIT;
