-- Phase D/E: read-only Firm record visibility for creators and private PDF access.
-- Apply after the Phase A/B/C migrations and before deploying this application code.
BEGIN;

DO $$
DECLARE
  target_table text;
BEGIN
  FOREACH target_table IN ARRAY ARRAY['drafts', 'matters', 'tasks', 'hearings']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', target_table);
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON public.%I',
      'Active Firm members can read own Firm records',
      target_table
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated
       USING (
         org_id IS NOT NULL
         AND user_id = auth.uid()
         AND created_by = auth.uid()
         AND EXISTS (
           SELECT 1
           FROM public.profiles p
           JOIN public.organization_members m
             ON m.org_id = %I.org_id
            AND m.user_id = auth.uid()
            AND m.status = ''active''
           JOIN public.organizations o ON o.id = %I.org_id
           WHERE p.id = auth.uid()
             AND p.org_id = %I.org_id
             AND o.refunded_at IS NULL
             AND o.plan_started_at <= pg_catalog.now()
             AND o.plan_expires_at > pg_catalog.now()
         )
       )',
      'Active Firm members can read own Firm records',
      target_table,
      target_table,
      target_table,
      target_table
    );
  END LOOP;
END
$$;

DO $$
BEGIN
  UPDATE storage.buckets
  SET public = false
  WHERE id = 'documents';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Required private storage bucket documents was not found.';
  END IF;
END
$$;

ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Block direct document downloads" ON storage.objects;
CREATE POLICY "Block direct document downloads"
  ON storage.objects AS RESTRICTIVE
  FOR SELECT TO anon, authenticated
  USING (bucket_id <> 'documents');

COMMIT;

-- Rollback: revert application code first. Firm rows and storage objects are
-- retained. Remove the added read policy from each table and the storage read
-- restriction. Restore the documents bucket's previous public flag only if the
-- production preflight showed that it was public before this migration:
-- BEGIN;
-- DROP POLICY IF EXISTS "Active Firm members can read own Firm records" ON public.drafts;
-- DROP POLICY IF EXISTS "Active Firm members can read own Firm records" ON public.matters;
-- DROP POLICY IF EXISTS "Active Firm members can read own Firm records" ON public.tasks;
-- DROP POLICY IF EXISTS "Active Firm members can read own Firm records" ON public.hearings;
-- DROP POLICY IF EXISTS "Block direct document downloads" ON storage.objects;
-- UPDATE storage.buckets SET public = true WHERE id = 'documents'; -- only if previously public
-- COMMIT;
