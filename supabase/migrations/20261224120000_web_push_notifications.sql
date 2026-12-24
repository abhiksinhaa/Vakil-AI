-- Web Push & In-App Notifications schema
-- Review and run manually in Supabase SQL Editor. Do NOT auto-apply from code.
BEGIN;

CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category text NOT NULL DEFAULT 'task_reminder'
    CHECK (category IN ('task_reminder', 'product_update', 'offer', 'general')),
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 200),
  body text NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 1000),
  link text NOT NULL DEFAULT '/dashboard' CHECK (char_length(link) BETWEEN 1 AND 500),
  dedupe_key text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notifications_user_created_idx
  ON public.notifications (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS notifications_broadcast_created_idx
  ON public.notifications (created_at DESC)
  WHERE user_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS notifications_user_dedupe_key_uidx
  ON public.notifications (user_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.notification_reads (
  notification_id uuid NOT NULL REFERENCES public.notifications(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, user_id)
);

CREATE INDEX IF NOT EXISTS notification_reads_user_idx
  ON public.notification_reads (user_id, read_at DESC);

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL CHECK (char_length(p256dh) >= 16),
  auth text NOT NULL CHECK (char_length(auth) >= 8),
  user_agent text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx
  ON public.push_subscriptions (user_id);

CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  task_reminders boolean NOT NULL DEFAULT true,
  product_updates boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.notifications FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.notification_reads FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.push_subscriptions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.notification_preferences FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.notifications TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.notification_reads TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.push_subscriptions TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.notification_preferences TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'notifications'
      AND policyname = 'Users can read own or broadcast notifications'
  ) THEN
    CREATE POLICY "Users can read own or broadcast notifications"
      ON public.notifications
      FOR SELECT
      USING (user_id IS NULL OR auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'notification_reads'
      AND policyname = 'Users can view own notification reads'
  ) THEN
    CREATE POLICY "Users can view own notification reads"
      ON public.notification_reads
      FOR SELECT
      USING (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'notification_reads'
      AND policyname = 'Users can mark visible notifications read'
  ) THEN
    CREATE POLICY "Users can mark visible notifications read"
      ON public.notification_reads
      FOR INSERT
      WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
          SELECT 1
          FROM public.notifications n
          WHERE n.id = notification_id
            AND (n.user_id IS NULL OR n.user_id = auth.uid())
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'notification_reads'
      AND policyname = 'Users can delete own notification reads'
  ) THEN
    CREATE POLICY "Users can delete own notification reads"
      ON public.notification_reads
      FOR DELETE
      USING (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'push_subscriptions'
      AND policyname = 'Users can manage own push subscriptions'
  ) THEN
    CREATE POLICY "Users can manage own push subscriptions"
      ON public.push_subscriptions
      FOR ALL
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'notification_preferences'
      AND policyname = 'Users can read own notification preferences'
  ) THEN
    CREATE POLICY "Users can read own notification preferences"
      ON public.notification_preferences
      FOR SELECT
      USING (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'notification_preferences'
      AND policyname = 'Users can insert own notification preferences'
  ) THEN
    CREATE POLICY "Users can insert own notification preferences"
      ON public.notification_preferences
      FOR INSERT
      WITH CHECK (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'notification_preferences'
      AND policyname = 'Users can update own notification preferences'
  ) THEN
    CREATE POLICY "Users can update own notification preferences"
      ON public.notification_preferences
      FOR UPDATE
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
END
$$;

COMMIT;

-- Non-destructive rollback (run only to revert notification tables):
-- BEGIN;
-- DROP POLICY IF EXISTS "Users can update own notification preferences" ON public.notification_preferences;
-- DROP POLICY IF EXISTS "Users can insert own notification preferences" ON public.notification_preferences;
-- DROP POLICY IF EXISTS "Users can read own notification preferences" ON public.notification_preferences;
-- DROP POLICY IF EXISTS "Users can manage own push subscriptions" ON public.push_subscriptions;
-- DROP POLICY IF EXISTS "Users can delete own notification reads" ON public.notification_reads;
-- DROP POLICY IF EXISTS "Users can mark visible notifications read" ON public.notification_reads;
-- DROP POLICY IF EXISTS "Users can view own notification reads" ON public.notification_reads;
-- DROP POLICY IF EXISTS "Users can read own or broadcast notifications" ON public.notifications;
-- DROP TABLE IF EXISTS public.notification_reads;
-- DROP TABLE IF EXISTS public.push_subscriptions;
-- DROP TABLE IF EXISTS public.notification_preferences;
-- DROP TABLE IF EXISTS public.notifications;
-- COMMIT;
