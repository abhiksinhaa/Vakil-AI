-- Draftee 2.0 Stages 3-7 Schema: Clients, Enhanced Matters, Timeline, Private Firm Documents,
-- Draft Versioning/Approvals/Comments, Firm Templates, Firm AI Knowledge Base (pgvector),
-- Extended Hearings & Tasks, and Separate Firm Client Billing & Invoicing.
-- Additive, idempotent, composite-FK org-consistent, and RLS-protected.

BEGIN;

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

-- 1. Clients (with composite unique key (org_id, id) for strict cross-org FK consistency)
CREATE TABLE IF NOT EXISTS public.clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_type text NOT NULL DEFAULT 'individual'
    CHECK (client_type IN ('individual', 'company', 'organization')),
  full_name text NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 1 AND 200),
  phone text,
  email text,
  address text,
  country text NOT NULL DEFAULT 'India',
  state text,
  district text,
  city text,
  notes text,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'archived')),
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  UNIQUE (org_id, id)
);

CREATE INDEX IF NOT EXISTS clients_org_status_idx ON public.clients (org_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS clients_org_name_idx ON public.clients (org_id, lower(full_name));

ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.clients FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.clients FROM PUBLIC, anon, authenticated;

-- 2. Extend public.matters for Pan-India Firm practice + composite client consistency
ALTER TABLE public.matters
  ADD COLUMN IF NOT EXISTS client_id uuid,
  ADD COLUMN IF NOT EXISTS reference_number text,
  ADD COLUMN IF NOT EXISTS practice_area text,
  ADD COLUMN IF NOT EXISTS court_level text,
  ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT 'India',
  ADD COLUMN IF NOT EXISTS state text,
  ADD COLUMN IF NOT EXISTS district text,
  ADD COLUMN IF NOT EXISTS cnr_number text,
  ADD COLUMN IF NOT EXISTS filing_number text,
  ADD COLUMN IF NOT EXISTS assigned_partner uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS assigned_advocate uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS internal_notes text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'public.matters'::regclass AND conname = 'matters_org_id_id_unique'
  ) THEN
    ALTER TABLE public.matters ADD CONSTRAINT matters_org_id_id_unique UNIQUE (org_id, id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'public.matters'::regclass AND conname = 'matters_org_client_fkey'
  ) THEN
    ALTER TABLE public.matters
      ADD CONSTRAINT matters_org_client_fkey
      FOREIGN KEY (org_id, client_id) REFERENCES public.clients (org_id, id)
      MATCH SIMPLE ON DELETE RESTRICT;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS matters_org_client_idx ON public.matters (org_id, client_id) WHERE org_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS matters_org_practice_idx ON public.matters (org_id, practice_area) WHERE org_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.matter_timeline_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  matter_id uuid NOT NULL,
  actor_id uuid REFERENCES auth.users(id),
  event_type text NOT NULL,
  title text NOT NULL,
  description text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  FOREIGN KEY (org_id, matter_id) REFERENCES public.matters (org_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS matter_timeline_matter_idx ON public.matter_timeline_events (org_id, matter_id, created_at DESC);

ALTER TABLE public.matter_timeline_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.matter_timeline_events FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.matter_timeline_events FROM PUBLIC, anon, authenticated;

-- 3. Firm Document Management (private storage objects + version metadata)
CREATE TABLE IF NOT EXISTS public.firm_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  matter_id uuid,
  client_id uuid,
  file_name text NOT NULL,
  storage_path text NOT NULL UNIQUE,
  mime_type text NOT NULL,
  file_size bigint NOT NULL DEFAULT 0,
  classification text NOT NULL DEFAULT 'general',
  folder text NOT NULL DEFAULT 'General',
  tags text[] NOT NULL DEFAULT '{}'::text[],
  is_restricted boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  current_version integer NOT NULL DEFAULT 1,
  uploaded_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  FOREIGN KEY (org_id, matter_id) REFERENCES public.matters (org_id, id) MATCH SIMPLE ON DELETE RESTRICT,
  FOREIGN KEY (org_id, client_id) REFERENCES public.clients (org_id, id) MATCH SIMPLE ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS firm_documents_org_matter_idx ON public.firm_documents (org_id, matter_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.firm_document_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES public.firm_documents(id) ON DELETE CASCADE,
  version_number integer NOT NULL,
  storage_path text NOT NULL,
  file_size bigint NOT NULL DEFAULT 0,
  uploaded_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  UNIQUE (document_id, version_number)
);

ALTER TABLE public.firm_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.firm_document_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.firm_documents FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.firm_document_versions FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.firm_documents FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.firm_document_versions FROM PUBLIC, anon, authenticated;

-- 4. Firm Drafting Extensions: Drafts, Versions, Reviews/Approvals, Comments & Templates
ALTER TABLE public.drafts
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS client_id uuid,
  ADD COLUMN IF NOT EXISTS drafting_mode text DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN IF NOT EXISTS assigned_reviewer uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS current_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS approved_version integer,
  ADD COLUMN IF NOT EXISTS generation_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'public.drafts'::regclass AND conname = 'drafts_approval_status_check'
  ) THEN
    ALTER TABLE public.drafts
      ADD CONSTRAINT drafts_approval_status_check
      CHECK (approval_status IN ('DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'FINALIZED'));
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS public.firm_draft_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  draft_id uuid NOT NULL REFERENCES public.drafts(id) ON DELETE CASCADE,
  version_number integer NOT NULL,
  content text NOT NULL,
  generation_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  UNIQUE (draft_id, version_number)
);

CREATE TABLE IF NOT EXISTS public.firm_draft_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  draft_id uuid NOT NULL REFERENCES public.drafts(id) ON DELETE CASCADE,
  version_number integer NOT NULL,
  reviewer_id uuid REFERENCES auth.users(id),
  decision text NOT NULL CHECK (decision IN ('SUBMITTED', 'CHANGES_REQUESTED', 'APPROVED', 'FINALIZED')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp()
);

CREATE TABLE IF NOT EXISTS public.firm_draft_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  draft_id uuid NOT NULL REFERENCES public.drafts(id) ON DELETE CASCADE,
  author_id uuid REFERENCES auth.users(id),
  comment_text text NOT NULL CHECK (char_length(trim(comment_text)) BETWEEN 1 AND 4000),
  anchor_text text,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp()
);

CREATE TABLE IF NOT EXISTS public.firm_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  document_type text NOT NULL,
  jurisdiction text DEFAULT 'All India',
  practice_area text DEFAULT 'Civil',
  content text NOT NULL,
  instructions text,
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('draft', 'approved', 'archived')),
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp()
);

ALTER TABLE public.firm_draft_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.firm_draft_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.firm_draft_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.firm_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.firm_draft_versions, public.firm_draft_approvals, public.firm_draft_comments, public.firm_templates FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.firm_draft_versions, public.firm_draft_approvals, public.firm_draft_comments, public.firm_templates FROM PUBLIC, anon, authenticated;

-- 5. Firm AI Knowledge Base (RAG with pgvector)
CREATE TABLE IF NOT EXISTS public.knowledge_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  document_id uuid REFERENCES public.firm_documents(id) ON DELETE SET NULL,
  matter_id uuid,
  source_type text NOT NULL DEFAULT 'firm_precedent'
    CHECK (source_type IN (
      'previous_draft', 'approved_template', 'firm_precedent', 'standard_clause',
      'internal_note', 'drafting_guideline', 'formatting_instruction', 'reference_document'
    )),
  title text NOT NULL,
  jurisdiction text DEFAULT 'India',
  practice_area text DEFAULT 'General',
  approval_status text NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'archived')),
  is_restricted boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  chunk_count integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES auth.users(id),
  approved_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  FOREIGN KEY (org_id, matter_id) REFERENCES public.matters (org_id, id) MATCH SIMPLE ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.knowledge_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES public.knowledge_sources(id) ON DELETE CASCADE,
  matter_id uuid,
  chunk_index integer NOT NULL,
  chunk_content text NOT NULL,
  embedding extensions.vector(768),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  UNIQUE (source_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS knowledge_chunks_org_source_idx ON public.knowledge_chunks (org_id, source_id);
CREATE INDEX IF NOT EXISTS knowledge_chunks_embedding_hnsw_idx
  ON public.knowledge_chunks
  USING hnsw (embedding extensions.vector_cosine_ops);

ALTER TABLE public.knowledge_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_chunks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.knowledge_sources, public.knowledge_chunks FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.knowledge_sources, public.knowledge_chunks FROM PUBLIC, anon, authenticated;

-- Secured pgvector similarity search RPC (filters org, approval, restricted matters & ethical walls BEFORE ranking)
CREATE OR REPLACE FUNCTION public.match_firm_knowledge(
  p_org_id uuid,
  p_user_id uuid,
  p_query_embedding extensions.vector(768),
  p_matter_id uuid DEFAULT NULL,
  p_include_unapproved boolean DEFAULT false,
  p_match_count integer DEFAULT 6
)
RETURNS TABLE (
  chunk_id uuid,
  source_id uuid,
  title text,
  source_type text,
  jurisdiction text,
  matter_id uuid,
  approval_status text,
  chunk_content text,
  similarity double precision
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    kc.id AS chunk_id,
    ks.id AS source_id,
    ks.title,
    ks.source_type,
    ks.jurisdiction,
    ks.matter_id,
    ks.approval_status,
    kc.chunk_content,
    (1 - (kc.embedding OPERATOR(extensions.<=>) p_query_embedding))::double precision AS similarity
  FROM public.knowledge_chunks kc
  JOIN public.knowledge_sources ks
    ON ks.id = kc.source_id
   AND ks.org_id = kc.org_id
  LEFT JOIN public.matters m
    ON m.id = ks.matter_id
   AND m.org_id = ks.org_id
  WHERE kc.org_id = p_org_id
    AND kc.embedding IS NOT NULL
    AND ks.approval_status <> 'archived'
    AND (p_include_unapproved OR ks.approval_status = 'approved')
    AND (p_matter_id IS NULL OR ks.matter_id IS NULL OR ks.matter_id = p_matter_id)
    AND EXISTS (
      SELECT 1
      FROM public.organization_members om
      WHERE om.org_id = p_org_id
        AND om.user_id = p_user_id
        AND om.status = 'active'
    )
    AND (
      ks.matter_id IS NULL
      OR (
        m.id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM public.ethical_walls w
          WHERE w.org_id = p_org_id
            AND w.matter_id = ks.matter_id
            AND w.user_id = p_user_id
        )
        AND (
          COALESCE(m.access_scope, 'all_firm') = 'all_firm'
          OR m.created_by = p_user_id
          OR m.assigned_partner = p_user_id
          OR EXISTS (
            SELECT 1
            FROM public.matter_members mm
            WHERE mm.org_id = p_org_id
              AND mm.matter_id = ks.matter_id
              AND mm.user_id = p_user_id
          )
        )
      )
    )
  ORDER BY kc.embedding OPERATOR(extensions.<=>) p_query_embedding ASC
  LIMIT least(greatest(COALESCE(p_match_count, 6), 1), 15);
$$;

REVOKE ALL ON FUNCTION public.match_firm_knowledge(uuid, uuid, extensions.vector, uuid, boolean, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_firm_knowledge(uuid, uuid, extensions.vector, uuid, boolean, integer)
  TO service_role;

-- 6. Extended Hearings & Tasks fields for Firm coordination
ALTER TABLE public.hearings
  ADD COLUMN IF NOT EXISTS purpose text,
  ADD COLUMN IF NOT EXISTS assigned_advocate uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS courtroom text,
  ADD COLUMN IF NOT EXISTS outcome_notes text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp();

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS assigned_to uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS checklist_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp();

-- 7. Separate Firm Client Billing & Invoicing (NOT Draftee SaaS payments)
CREATE TABLE IF NOT EXISTS public.firm_time_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  matter_id uuid,
  client_id uuid,
  user_id uuid NOT NULL REFERENCES auth.users(id),
  entry_type text NOT NULL DEFAULT 'fee' CHECK (entry_type IN ('fee', 'expense', 'time')),
  description text NOT NULL,
  hours numeric(8,2) NOT NULL DEFAULT 0,
  rate_paise integer NOT NULL DEFAULT 0,
  amount_paise integer NOT NULL DEFAULT 0,
  billable boolean NOT NULL DEFAULT true,
  invoiced_id uuid,
  entry_date date NOT NULL DEFAULT CURRENT_DATE,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  FOREIGN KEY (org_id, matter_id) REFERENCES public.matters (org_id, id) MATCH SIMPLE ON DELETE RESTRICT,
  FOREIGN KEY (org_id, client_id) REFERENCES public.clients (org_id, id) MATCH SIMPLE ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.firm_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  matter_id uuid,
  invoice_number text NOT NULL,
  subtotal_paise integer NOT NULL DEFAULT 0,
  tax_paise integer NOT NULL DEFAULT 0,
  total_amount integer NOT NULL DEFAULT 0,
  paid_amount integer NOT NULL DEFAULT 0,
  due_date date,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'sent', 'partially_paid', 'paid', 'overdue', 'cancelled')),
  notes text,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  UNIQUE (org_id, invoice_number),
  FOREIGN KEY (org_id, client_id) REFERENCES public.clients (org_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (org_id, matter_id) REFERENCES public.matters (org_id, id) MATCH SIMPLE ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.firm_invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES public.firm_invoices(id) ON DELETE CASCADE,
  item_type text NOT NULL DEFAULT 'professional_fee' CHECK (item_type IN ('professional_fee', 'matter_fee', 'expense')),
  description text NOT NULL,
  quantity numeric(8,2) NOT NULL DEFAULT 1,
  unit_amount_paise integer NOT NULL DEFAULT 0,
  total_paise integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.firm_client_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES public.firm_invoices(id) ON DELETE CASCADE,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  payment_method text NOT NULL DEFAULT 'bank_transfer',
  transaction_reference text,
  receipt_number text,
  paid_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  recorded_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp()
);

ALTER TABLE public.firm_time_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.firm_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.firm_invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.firm_client_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.firm_time_entries, public.firm_invoices, public.firm_invoice_items, public.firm_client_payments FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.firm_time_entries, public.firm_invoices, public.firm_invoice_items, public.firm_client_payments FROM PUBLIC, anon, authenticated;

-- 8. Org-scoped Firm AI usage ledger (LLM/RAG telemetry)
CREATE TABLE IF NOT EXISTS public.firm_usage_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id),
  usage_type text NOT NULL DEFAULT 'draft_generation',
  quantity integer NOT NULL DEFAULT 1,
  model text,
  provider text DEFAULT 'gemini',
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  estimated_cost_inr numeric(10,4) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp()
);

CREATE INDEX IF NOT EXISTS firm_usage_records_org_idx ON public.firm_usage_records (org_id, created_at DESC);
ALTER TABLE public.firm_usage_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.firm_usage_records FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.firm_usage_records FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'public.drafts'::regclass AND conname = 'drafts_org_client_fkey'
  ) THEN
    ALTER TABLE public.drafts
      ADD CONSTRAINT drafts_org_client_fkey
      FOREIGN KEY (org_id, client_id) REFERENCES public.clients (org_id, id)
      MATCH SIMPLE ON DELETE RESTRICT;
  END IF;
END
$$;

COMMIT;

-- ============================================================================
-- ROLLBACK DOCUMENTATION (DO NOT DELETE PRODUCTION DATA)
-- ============================================================================
--
-- A. REVERSIBLE / NON-DESTRUCTIVE ROLLBACK (SAFE FOR PRODUCTION):
--    1. Application code first: redeploy the prior production commit on Vercel
--       (afe610a / deployment dpl_vHqgdajG73VV1WELKLHf77QGTsoP).
--    2. Retain all additive tables, columns, indexes, constraints, and the
--       extensions.vector extension in place. Existing Personal rows
--       (org_id IS NULL), legacy Firm rows, and historical records continue
--       working safely with zero data loss.
--    3. Optionally revoke EXECUTE on public.match_firm_knowledge(uuid, uuid,
--       extensions.vector, uuid, boolean, integer) from service_role to disable
--       vector similarity queries without removing indexed knowledge chunks.
--    4. Leave composite foreign keys (matters_org_client_fkey,
--       drafts_org_client_fkey) in place unless a verified app incompatibility
--       requires relaxing them; they do not affect Personal Edition rows.
--
-- B. DESTRUCTIVE TEARDOWN (NOT PROVIDED AS ROLLBACK SQL):
--    No destructive schema teardown SQL is included here because removing the
--    following objects permanently destroys client, matter, document, draft,
--    knowledge-base, and billing data once live traffic writes to them:
--    - Module tables: clients, matter_timeline_events, firm_documents,
--      firm_document_versions, firm_draft_versions, firm_draft_approvals,
--      firm_draft_comments, firm_templates, knowledge_sources,
--      knowledge_chunks, firm_time_entries, firm_invoices, firm_invoice_items,
--      firm_client_payments, firm_usage_records.
--    - Added columns on public.matters, public.drafts, public.hearings, and
--      public.tasks.
--    - The pgvector extension in schema extensions (required while
--      knowledge_chunks.embedding exists).
--    To recover from a failed production migration or bad state, restore from
--    the pre-migration Supabase backup / PITR checkpoint instead.
-- ============================================================================
