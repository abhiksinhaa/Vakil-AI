-- Razorpay Subscriptions (Autopay) & idempotent webhook event ledger.
-- Migration SQL only: review and apply manually; never enroll existing users automatically.

BEGIN;

CREATE TABLE IF NOT EXISTS public.autopay_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  razorpay_subscription_id text NOT NULL UNIQUE,
  razorpay_plan_id text NOT NULL,
  plan text NOT NULL CHECK (plan IN ('basic', 'pro', 'test')),
  granted_plan text NOT NULL CHECK (granted_plan IN ('basic', 'pro')),
  billing_cycle text NOT NULL CHECK (billing_cycle IN ('monthly', 'annual')),
  status text NOT NULL CHECK (
    status IN ('created', 'authenticated', 'active', 'pending', 'halted', 'cancelled', 'completed')
  ),
  is_test boolean NOT NULL DEFAULT false,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  start_at timestamptz,
  current_start timestamptz,
  current_end timestamptz,
  last_payment_id text,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

-- Enforce at most one live/pending/halted autopay subscription per user.
-- Abandoned 'created' rows are excluded so failed/dismissed checkout attempts never block retries.
CREATE UNIQUE INDEX IF NOT EXISTS autopay_subscriptions_one_live_per_user_idx
  ON public.autopay_subscriptions (user_id)
  WHERE status IN ('authenticated', 'active', 'pending', 'halted');

CREATE INDEX IF NOT EXISTS autopay_subscriptions_user_created_idx
  ON public.autopay_subscriptions (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS autopay_subscriptions_last_payment_idx
  ON public.autopay_subscriptions (last_payment_id)
  WHERE last_payment_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.razorpay_webhook_events (
  event_key text PRIMARY KEY,
  event_type text NOT NULL,
  entity_id text,
  received_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS razorpay_subscription_id text;

CREATE INDEX IF NOT EXISTS payments_razorpay_subscription_id_idx
  ON public.payments (razorpay_subscription_id)
  WHERE razorpay_subscription_id IS NOT NULL;

ALTER TABLE public.autopay_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.razorpay_webhook_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own autopay subscriptions" ON public.autopay_subscriptions;
CREATE POLICY "Users can view own autopay subscriptions"
  ON public.autopay_subscriptions FOR SELECT TO authenticated
  USING (user_id = auth.uid());

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.autopay_subscriptions
  FROM PUBLIC, anon, authenticated;

REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.razorpay_webhook_events
  FROM PUBLIC, anon, authenticated;

COMMIT;

-- Non-destructive rollback:
-- BEGIN;
-- DROP INDEX IF EXISTS public.payments_razorpay_subscription_id_idx;
-- ALTER TABLE public.payments DROP COLUMN IF EXISTS razorpay_subscription_id;
-- DROP TABLE IF EXISTS public.razorpay_webhook_events;
-- DROP TABLE IF EXISTS public.autopay_subscriptions;
-- COMMIT;
