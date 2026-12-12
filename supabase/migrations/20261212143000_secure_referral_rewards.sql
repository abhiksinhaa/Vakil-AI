-- Run the duplicate preflight query, apply this migration, then deploy the application.
-- The completion guard blocks the old endpoint from creating new completed referrals
-- during the migration-to-code deployment interval.
-- Existing referral rows are marked legacy and cannot generate new rewards.
-- Duplicate referred users must be reviewed before the unique constraint can be created.
-- Subscription payments use status='success' and a plan value; draft payments use
-- status='paid', type='single_draft', and no plan. Only basic/pro are eligible here.
BEGIN;

ALTER TABLE public.referrals
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'legacy',
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_payment_id text;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.referrals
    GROUP BY referred_user_id
    HAVING referred_user_id IS NULL OR count(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Null or duplicate referred_user_id values exist. Review with the preflight query before applying this migration.';
  END IF;
END
$$;

ALTER TABLE public.referrals
  ALTER COLUMN referred_user_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.referrals'::regclass
      AND conname = 'referrals_referred_user_id_unique'
  ) THEN
    ALTER TABLE public.referrals
      ADD CONSTRAINT referrals_referred_user_id_unique UNIQUE (referred_user_id);
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.require_verified_referral_completion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'completed' AND NEW.completed_payment_id IS NULL THEN
    RAISE EXCEPTION 'A referral can only be completed by a verified payment.';
  END IF;

  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.require_verified_referral_completion()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS require_verified_referral_completion ON public.referrals;
CREATE TRIGGER require_verified_referral_completion
  BEFORE INSERT OR UPDATE OF status, completed_payment_id ON public.referrals
  FOR EACH ROW
  EXECUTE FUNCTION public.require_verified_referral_completion();

DO $$
DECLARE
  target_table text;
  table_columns text;
BEGIN
  FOREACH target_table IN ARRAY ARRAY['referrals', 'payments', 'subscriptions']
  LOOP
    IF to_regclass(format('public.%I', target_table)) IS NULL THEN
      RAISE EXCEPTION 'Required table public.% is missing.', target_table;
    END IF;

    SELECT string_agg(format('%I', column_name), ', ' ORDER BY ordinal_position)
    INTO table_columns
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = target_table;

    IF table_columns IS NULL THEN
      RAISE EXCEPTION 'No columns found for public.%', target_table;
    END IF;

    EXECUTE format(
      'REVOKE INSERT (%1$s), UPDATE (%1$s) ON TABLE public.%2$I FROM PUBLIC, anon, authenticated',
      table_columns,
      target_table
    );
    EXECUTE format(
      'REVOKE INSERT, UPDATE, DELETE ON TABLE public.%I FROM PUBLIC, anon, authenticated',
      target_table
    );
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION public.complete_referral_on_first_verified_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  verified_at timestamptz;
  payment_time timestamptz;
BEGIN
  IF NEW.status IS DISTINCT FROM 'success'
    OR NEW.plan IS NULL
    OR NEW.plan NOT IN ('basic', 'pro') THEN
    RETURN NEW;
  END IF;

  SELECT email_confirmed_at
  INTO verified_at
  FROM auth.users
  WHERE id = NEW.user_id
  FOR UPDATE;

  IF NOT FOUND OR verified_at IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.payments p
    WHERE p.user_id = NEW.user_id
      AND p.id <> NEW.id
      AND p.status = 'success'
      AND p.plan IN ('basic', 'pro')
  ) THEN
    RETURN NEW;
  END IF;

  payment_time := COALESCE(NEW.created_at, pg_catalog.now());

  UPDATE public.referrals
  SET status = 'completed',
      completed_at = payment_time,
      completed_payment_id = NEW.razorpay_payment_id
  WHERE referred_user_id = NEW.user_id
    AND status = 'pending'
    AND created_at <= payment_time;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING
    'Referral completion failed for payment %: %',
    NEW.razorpay_payment_id,
    SQLERRM;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.complete_referral_on_first_verified_payment()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS complete_referral_on_first_verified_payment ON public.payments;
CREATE TRIGGER complete_referral_on_first_verified_payment
  AFTER INSERT ON public.payments
  FOR EACH ROW
  EXECUTE FUNCTION public.complete_referral_on_first_verified_payment();

COMMIT;

-- Rollback: this stops future automatic completions but preserves completed referral
-- records, existing rewards, the unique constraint, and client write restrictions.
-- BEGIN;
-- DROP TRIGGER IF EXISTS complete_referral_on_first_verified_payment ON public.payments;
-- DROP FUNCTION IF EXISTS public.complete_referral_on_first_verified_payment();
-- COMMIT;
