-- Deploy the application changes before applying this migration.
-- Client writes remain available only for the allowlisted profile settings below.
BEGIN;

DO $$
DECLARE
  target_table text;
  table_columns text;
BEGIN
  FOREACH target_table IN ARRAY ARRAY[
    'profiles',
    'subscriptions',
    'organizations',
    'organization_members',
    'draft_usage'
  ]
  LOOP
    IF to_regclass(format('public.%I', target_table)) IS NULL THEN
      RAISE EXCEPTION 'Required table public.% is missing.', target_table;
    END IF;

    SELECT string_agg(format('%I', column_name), ', ' ORDER BY ordinal_position)
    INTO table_columns
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = target_table;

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

DO $$
DECLARE
  editable_columns text;
BEGIN
  SELECT string_agg(format('%I', column_name), ', ' ORDER BY ordinal_position)
  INTO editable_columns
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'profiles'
    AND column_name = ANY (ARRAY[
      'full_name',
      'advocate_name',
      'bar_council_number',
      'court_jurisdiction',
      'theme',
      'font_size',
      'language',
      'phone_number',
      'profile_photo_url',
      'state',
      'city',
      'email',
      'court_level',
      'whatsapp_number',
      'bio',
      'avatar_url',
      'response_style',
      'response_length',
      'default_ai_mode',
      'preferred_court_format',
      'preferred_draft_language',
      'default_jurisdiction',
      'preferred_date_format',
      'default_export_format',
      'auto_download_drafts',
      'cloud_backup_enabled',
      'auto_save_drafts',
      'voice_mode_enabled',
      'voice_type',
      'voice_speed',
      'auto_speak',
      'save_chat_history',
      'auto_delete_chats',
      'notify_product_updates',
      'notify_new_features',
      'notify_referrals',
      'promotional_emails',
      'two_factor_enabled',
      'updated_at'
    ]);

  IF editable_columns IS NULL THEN
    RAISE EXCEPTION 'No editable profile columns were found.';
  END IF;

  IF (
    SELECT count(*)
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name = ANY (ARRAY['full_name', 'theme', 'language', 'updated_at'])
  ) <> 4 THEN
    RAISE EXCEPTION 'Required profile setting columns are missing.';
  END IF;

  EXECUTE format(
    'GRANT UPDATE (%s) ON TABLE public.profiles TO authenticated',
    editable_columns
  );
END
$$;

COMMIT;

-- Rollback: stop writes, run these grants, then redeploy the prior application.
-- This restores broad authenticated writes and should be treated as a security risk.
-- BEGIN;
-- GRANT INSERT, UPDATE, DELETE ON TABLE public.profiles TO authenticated;
-- GRANT INSERT, UPDATE, DELETE ON TABLE public.subscriptions TO authenticated;
-- GRANT INSERT, UPDATE, DELETE ON TABLE public.organizations TO authenticated;
-- GRANT INSERT, UPDATE, DELETE ON TABLE public.organization_members TO authenticated;
-- GRANT INSERT, UPDATE, DELETE ON TABLE public.draft_usage TO authenticated;
-- COMMIT;
