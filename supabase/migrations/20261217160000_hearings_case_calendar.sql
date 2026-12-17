-- Hearings & Case Calendar (Phase 3)
-- Additive migration: creates public.cases with owner-only RLS and extends
-- public.hearings to optionally reference a case without requiring a matter.
-- Never run against production without explicit review.
BEGIN;

CREATE TABLE IF NOT EXISTS public.cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  matter_id uuid NULL REFERENCES public.matters(id) ON DELETE SET NULL,
  org_id uuid NULL REFERENCES public.organizations(id),
  created_by uuid NULL REFERENCES auth.users(id),
  court_category text NOT NULL,
  state text NULL,
  case_type_code text NOT NULL,
  case_type_custom text NULL,
  case_number text NOT NULL,
  case_year integer NULL,
  cnr text NULL,
  petitioner_name text NOT NULL,
  respondent_name text NOT NULL,
  provider text NOT NULL DEFAULT 'manual',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.cases'::regclass
      AND conname = 'cases_court_category_check'
  ) THEN
    ALTER TABLE public.cases
      ADD CONSTRAINT cases_court_category_check
      CHECK (court_category IN ('Supreme Court', 'High Court', 'District Court', 'Tribunal', 'Other'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.cases'::regclass
      AND conname = 'cases_provider_check'
  ) THEN
    ALTER TABLE public.cases
      ADD CONSTRAINT cases_provider_check
      CHECK (provider IN ('manual'));
  END IF;
END
$$;

ALTER TABLE public.cases ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.cases FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.cases FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.cases TO authenticated;

DROP POLICY IF EXISTS "Users can view own personal cases" ON public.cases;
CREATE POLICY "Users can view own personal cases"
  ON public.cases FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND org_id IS NULL AND created_by IS NULL);

DROP POLICY IF EXISTS "Active Firm members can read own Firm cases" ON public.cases;
CREATE POLICY "Active Firm members can read own Firm cases"
  ON public.cases FOR SELECT TO authenticated
  USING (
    org_id IS NOT NULL
    AND user_id = auth.uid()
    AND created_by = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      JOIN public.organization_members m
        ON m.org_id = cases.org_id
       AND m.user_id = auth.uid()
       AND m.status = 'active'
      JOIN public.organizations o ON o.id = cases.org_id
      WHERE p.id = auth.uid()
        AND p.org_id = cases.org_id
        AND o.refunded_at IS NULL
        AND o.plan_started_at <= pg_catalog.now()
        AND o.plan_expires_at > pg_catalog.now()
    )
  );

ALTER TABLE public.hearings
  ADD COLUMN IF NOT EXISTS case_id uuid NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.hearings'::regclass
      AND conname = 'hearings_case_id_fkey'
  ) THEN
    ALTER TABLE public.hearings
      ADD CONSTRAINT hearings_case_id_fkey
      FOREIGN KEY (case_id) REFERENCES public.cases(id) ON DELETE CASCADE;
  END IF;
END
$$;

ALTER TABLE public.hearings
  ALTER COLUMN matter_id DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.hearings'::regclass
      AND conname = 'hearings_matter_or_case_check'
  ) THEN
    ALTER TABLE public.hearings
      ADD CONSTRAINT hearings_matter_or_case_check
      CHECK (matter_id IS NOT NULL OR case_id IS NOT NULL);
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS cases_user_created_at_idx
  ON public.cases (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS cases_matter_id_idx
  ON public.cases (matter_id)
  WHERE matter_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS cases_org_created_at_idx
  ON public.cases (org_id, created_at)
  WHERE org_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS hearings_user_date_idx
  ON public.hearings (user_id, hearing_date);

CREATE INDEX IF NOT EXISTS hearings_case_id_idx
  ON public.hearings (case_id)
  WHERE case_id IS NOT NULL;

COMMIT;

-- Non-destructive rollback:
-- Revert the application code first. Retain existing cases and hearings rows.
-- BEGIN;
-- DROP INDEX IF EXISTS public.hearings_case_id_idx;
-- DROP INDEX IF EXISTS public.hearings_user_date_idx;
-- DROP INDEX IF EXISTS public.cases_org_created_at_idx;
-- DROP INDEX IF EXISTS public.cases_matter_id_idx;
-- DROP INDEX IF EXISTS public.cases_user_created_at_idx;
-- ALTER TABLE public.hearings DROP CONSTRAINT IF EXISTS hearings_matter_or_case_check;
-- ALTER TABLE public.hearings DROP CONSTRAINT IF EXISTS hearings_case_id_fkey;
-- DROP POLICY IF EXISTS "Active Firm members can read own Firm cases" ON public.cases;
-- DROP POLICY IF EXISTS "Users can view own personal cases" ON public.cases;
-- COMMIT;
