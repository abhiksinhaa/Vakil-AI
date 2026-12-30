-- Draftee 2.0 Stage 1: Multi-organization workspaces, onboarding, granular RBAC,
-- secure token invitations, firm subscriptions, matter access / ethical walls,
-- and append-only audit logs.
-- Strictly additive & idempotent. Preserves all existing Personal & Firm data.
-- Never run against production without explicit review.

BEGIN;

-- 1. Profile extensions (server-managed onboarding & workspace pointer)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS account_track text,
  ADD COLUMN IF NOT EXISTS onboarding_completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS active_org_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND conname = 'profiles_account_track_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_account_track_check
      CHECK (account_track IS NULL OR account_track IN ('lawyer', 'advocate', 'firm'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND conname = 'profiles_active_org_id_fkey'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_active_org_id_fkey
      FOREIGN KEY (active_org_id) REFERENCES public.organizations(id) ON DELETE SET NULL;
  END IF;
END
$$;

-- Backfill ALL existing users so they are never forced through /welcome
-- and preserve their existing org_id pointer without changing Personal plans.
UPDATE public.profiles
SET account_track = CASE
      WHEN org_id IS NOT NULL OR lower(COALESCE(plan, '')) = 'firm' THEN 'firm'
      ELSE 'lawyer'
    END,
    onboarding_completed_at = COALESCE(onboarding_completed_at, created_at, pg_catalog.transaction_timestamp()),
    active_org_id = COALESCE(active_org_id, org_id)
WHERE onboarding_completed_at IS NULL
   OR account_track IS NULL;

-- 2. Extend public.organizations additively with Pan-India & Firm profile fields
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS slug text,
  ADD COLUMN IF NOT EXISTS organization_type text NOT NULL DEFAULT 'law_firm',
  ADD COLUMN IF NOT EXISTS logo_url text,
  ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT 'India',
  ADD COLUMN IF NOT EXISTS state text,
  ADD COLUMN IF NOT EXISTS district text,
  ADD COLUMN IF NOT EXISTS city text,
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS website text,
  ADD COLUMN IF NOT EXISTS team_size text,
  ADD COLUMN IF NOT EXISTS practice_areas text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  ADD COLUMN IF NOT EXISTS firm_tier text NOT NULL DEFAULT 'law_firm',
  ADD COLUMN IF NOT EXISTS settings_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS ai_instructions text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.organizations'::regclass
      AND conname = 'organizations_organization_type_check'
  ) THEN
    ALTER TABLE public.organizations
      ADD CONSTRAINT organizations_organization_type_check
      CHECK (organization_type IN ('law_firm', 'chamber', 'legal_practice', 'other'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.organizations'::regclass
      AND conname = 'organizations_firm_tier_check'
  ) THEN
    ALTER TABLE public.organizations
      ADD CONSTRAINT organizations_firm_tier_check
      CHECK (firm_tier IN ('chambers', 'law_firm', 'enterprise'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.organizations'::regclass
      AND conname = 'organizations_status_check'
  ) THEN
    ALTER TABLE public.organizations
      ADD CONSTRAINT organizations_status_check
      CHECK (status IN ('active', 'suspended', 'archived'));
  END IF;
END
$$;

UPDATE public.organizations
SET slug = COALESCE(
      slug,
      NULLIF(regexp_replace(lower(COALESCE(name, 'firm')), '[^a-z0-9]+', '-', 'g'), '') || '-' || substr(id::text, 1, 8)
    ),
    created_by = COALESCE(created_by, owner_id)
WHERE slug IS NULL OR created_by IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS organizations_slug_unique
  ON public.organizations (slug)
  WHERE slug IS NOT NULL;

-- 3. Granular RBAC tables: organization_roles & organization_role_permissions
CREATE TABLE IF NOT EXISTS public.organization_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  slug text NOT NULL,
  name text NOT NULL,
  description text,
  is_system boolean NOT NULL DEFAULT false,
  is_default boolean NOT NULL DEFAULT false,
  hierarchy_rank integer NOT NULL DEFAULT 50,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  UNIQUE (org_id, slug),
  UNIQUE (org_id, name)
);

CREATE INDEX IF NOT EXISTS organization_roles_org_idx
  ON public.organization_roles (org_id, hierarchy_rank);

CREATE TABLE IF NOT EXISTS public.organization_role_permissions (
  role_id uuid NOT NULL REFERENCES public.organization_roles(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  permission_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  PRIMARY KEY (role_id, permission_key)
);

CREATE INDEX IF NOT EXISTS organization_role_permissions_org_perm_idx
  ON public.organization_role_permissions (org_id, permission_key);

ALTER TABLE public.organization_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_role_permissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.organization_roles FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.organization_role_permissions FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.organization_roles FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.organization_role_permissions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.organization_roles TO authenticated;
GRANT SELECT ON TABLE public.organization_role_permissions TO authenticated;

DROP POLICY IF EXISTS "Active Firm members can view firm roles" ON public.organization_roles;
CREATE POLICY "Active Firm members can view firm roles"
  ON public.organization_roles FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.organization_members m
      WHERE m.org_id = organization_roles.org_id
        AND m.user_id = auth.uid()
        AND m.status = 'active'
    )
  );

DROP POLICY IF EXISTS "Active Firm members can view role permissions" ON public.organization_role_permissions;
CREATE POLICY "Active Firm members can view role permissions"
  ON public.organization_role_permissions FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.organization_members m
      WHERE m.org_id = organization_role_permissions.org_id
        AND m.user_id = auth.uid()
        AND m.status = 'active'
    )
  );

-- 4. Extend public.organization_members additively for multi-org RBAC
ALTER TABLE public.organization_members
  ADD COLUMN IF NOT EXISTS role_id uuid REFERENCES public.organization_roles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS designation text,
  ADD COLUMN IF NOT EXISTS invited_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS suspended_at timestamptz,
  ADD COLUMN IF NOT EXISTS removed_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp();

CREATE INDEX IF NOT EXISTS organization_members_user_status_idx
  ON public.organization_members (user_id, status)
  WHERE user_id IS NOT NULL;

GRANT SELECT ON TABLE public.organization_members TO authenticated;

-- W1: drop legacy {public} policy that exposed all org member rows (including suspended/removed)
DROP POLICY IF EXISTS "Users can view members of their org" ON public.organization_members;
DROP POLICY IF EXISTS "Users can view own organization memberships" ON public.organization_members;
CREATE POLICY "Users can view own organization memberships"
  ON public.organization_members FOR SELECT TO authenticated
  USING (user_id = auth.uid());

-- W2: replace legacy {public} policy on public.organizations with active-member + valid-subscription check
DROP POLICY IF EXISTS "Org members can view their org" ON public.organizations;
DROP POLICY IF EXISTS "Active Firm members can view their active org" ON public.organizations;
CREATE POLICY "Active Firm members can view their active org"
  ON public.organizations FOR SELECT TO authenticated
  USING (
    status = 'active'
    AND refunded_at IS NULL
    AND plan_started_at IS NOT NULL
    AND plan_started_at <= pg_catalog.now()
    AND plan_expires_at IS NOT NULL
    AND plan_expires_at > pg_catalog.now()
    AND EXISTS (
      SELECT 1
      FROM public.organization_members m
      WHERE m.org_id = organizations.id
        AND m.user_id = auth.uid()
        AND m.status = 'active'
    )
  );

-- 5. Token-based invitations (organization_invitations)
CREATE TABLE IF NOT EXISTS public.organization_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  email text NOT NULL,
  role_id uuid REFERENCES public.organization_roles(id) ON DELETE SET NULL,
  role_slug text NOT NULL DEFAULT 'associate_advocate',
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  invited_by uuid NOT NULL REFERENCES auth.users(id),
  accepted_by uuid REFERENCES auth.users(id),
  accepted_at timestamptz,
  revoked_at timestamptz,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp()
);

CREATE UNIQUE INDEX IF NOT EXISTS organization_invitations_pending_org_email_uidx
  ON public.organization_invitations (org_id, lower(email))
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS organization_invitations_org_status_idx
  ON public.organization_invitations (org_id, status, created_at DESC);

ALTER TABLE public.organization_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.organization_invitations FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.organization_invitations FROM PUBLIC, anon, authenticated;

-- 6. Dedicated Firm SaaS Subscriptions ledger (organization-owned, separate from profiles)
CREATE TABLE IF NOT EXISTS public.firm_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  plan_tier text NOT NULL DEFAULT 'law_firm'
    CHECK (plan_tier IN ('chambers', 'law_firm', 'enterprise')),
  billing_cycle text NOT NULL DEFAULT 'monthly'
    CHECK (billing_cycle IN ('monthly', 'annual', 'custom')),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('trialing', 'active', 'grace_period', 'past_due', 'cancelled', 'expired', 'refunded')),
  seat_limit integer NOT NULL DEFAULT 5,
  extra_seats integer NOT NULL DEFAULT 0,
  draft_limit integer NOT NULL DEFAULT 500,
  storage_limit_mb integer NOT NULL DEFAULT 5120,
  ai_credits_limit integer NOT NULL DEFAULT 500,
  amount_paise integer NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'INR',
  current_period_start timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  current_period_end timestamptz NOT NULL,
  grace_ends_at timestamptz,
  razorpay_order_id text,
  razorpay_payment_id text UNIQUE,
  razorpay_subscription_id text,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp()
);

CREATE INDEX IF NOT EXISTS firm_subscriptions_org_period_idx
  ON public.firm_subscriptions (org_id, current_period_end DESC);

ALTER TABLE public.firm_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.firm_subscriptions FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.firm_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.firm_subscriptions TO authenticated;

DROP POLICY IF EXISTS "Active Firm members can view firm subscriptions" ON public.firm_subscriptions;
CREATE POLICY "Active Firm members can view firm subscriptions"
  ON public.firm_subscriptions FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.organization_members m
      WHERE m.org_id = firm_subscriptions.org_id
        AND m.user_id = auth.uid()
        AND m.status = 'active'
    )
  );

-- Backfill existing paid / active Firm organizations cleanly into firm_subscriptions
INSERT INTO public.firm_subscriptions (
  org_id,
  plan_tier,
  billing_cycle,
  status,
  seat_limit,
  draft_limit,
  current_period_start,
  current_period_end,
  razorpay_payment_id
)
SELECT
  o.id,
  o.firm_tier,
  'monthly',
  CASE
    WHEN o.refunded_at IS NOT NULL THEN 'refunded'
    WHEN o.plan_expires_at IS NOT NULL AND o.plan_expires_at <= pg_catalog.now() THEN 'expired'
    ELSE 'active'
  END,
  COALESCE(o.seats_total, 5),
  COALESCE(o.drafts_limit, 500),
  COALESCE(o.plan_started_at, o.created_at, pg_catalog.transaction_timestamp()),
  COALESCE(o.plan_expires_at, COALESCE(o.created_at, pg_catalog.transaction_timestamp()) + interval '30 days'),
  o.plan_payment_id
FROM public.organizations o
WHERE NOT EXISTS (
  SELECT 1 FROM public.firm_subscriptions fs WHERE fs.org_id = o.id
);

-- 7. Immutable Append-Only Audit Log (never modifiable from client)
CREATE TABLE IF NOT EXISTS public.firm_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES auth.users(id),
  entity_type text NOT NULL,
  entity_id text,
  action text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp()
);

CREATE INDEX IF NOT EXISTS firm_audit_logs_org_created_idx
  ON public.firm_audit_logs (org_id, created_at DESC);

ALTER TABLE public.firm_audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.firm_audit_logs FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.firm_audit_logs FROM PUBLIC, anon, authenticated;

-- 8. Matter access & ethical walls foundation
ALTER TABLE public.matters
  ADD COLUMN IF NOT EXISTS access_scope text NOT NULL DEFAULT 'all_firm';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.matters'::regclass
      AND conname = 'matters_access_scope_check'
  ) THEN
    ALTER TABLE public.matters
      ADD CONSTRAINT matters_access_scope_check
      CHECK (access_scope IN ('all_firm', 'assigned_only', 'restricted'));
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS public.matter_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  matter_id uuid NOT NULL REFERENCES public.matters(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  access_level text NOT NULL DEFAULT 'member'
    CHECK (access_level IN ('lead_partner', 'assigned_advocate', 'member', 'reviewer', 'read_only')),
  assigned_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  UNIQUE (matter_id, user_id)
);

CREATE INDEX IF NOT EXISTS matter_members_org_user_idx
  ON public.matter_members (org_id, user_id, matter_id);

ALTER TABLE public.matter_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.matter_members FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.matter_members FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.ethical_walls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  matter_id uuid NOT NULL REFERENCES public.matters(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reason text,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.transaction_timestamp(),
  UNIQUE (matter_id, user_id)
);

CREATE INDEX IF NOT EXISTS ethical_walls_org_user_idx
  ON public.ethical_walls (org_id, user_id, matter_id);

ALTER TABLE public.ethical_walls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ethical_walls FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.ethical_walls FROM PUBLIC, anon, authenticated;

-- 9. Helper RPC to seed the 10 default Draftee Firm Edition roles & permissions
CREATE OR REPLACE FUNCTION public.seed_firm_default_roles(p_org_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('firm_owner', 'Firm Owner', 'Organization administration, billing subscription, and team governance', true, false, 10,
        ARRAY[
          'clients.view','clients.create','clients.edit','clients.archive',
          'matters.view','matters.create','matters.edit','matters.assign','matters.close',
          'drafts.view','drafts.generate','drafts.edit','drafts.review','drafts.approve','drafts.finalize',
          'documents.view','documents.upload','documents.download','documents.delete',
          'hearings.view','hearings.create','hearings.edit','hearings.delete',
          'tasks.view','tasks.create','tasks.assign','tasks.edit','tasks.delete',
          'billing.view','billing.create','billing.manage','payments.record',
          'firm.members.view','firm.members.manage','firm.roles.manage',
          'firm.settings.manage','firm.ai.manage','firm.audit.view','firm.subscription.manage'
        ]),
      ('managing_partner', 'Managing Partner', 'Broad operational and legal practice leadership across firm workflows', true, false, 20,
        ARRAY[
          'clients.view','clients.create','clients.edit','clients.archive',
          'matters.view','matters.create','matters.edit','matters.assign','matters.close',
          'drafts.view','drafts.generate','drafts.edit','drafts.review','drafts.approve','drafts.finalize',
          'documents.view','documents.upload','documents.download','documents.delete',
          'hearings.view','hearings.create','hearings.edit','hearings.delete',
          'tasks.view','tasks.create','tasks.assign','tasks.edit','tasks.delete',
          'billing.view','billing.create','billing.manage','payments.record',
          'firm.members.view','firm.members.manage','firm.ai.manage','firm.audit.view'
        ]),
      ('partner', 'Partner', 'Lead assigned matters, client management, review, and approvals', true, false, 30,
        ARRAY[
          'clients.view','clients.create','clients.edit',
          'matters.view','matters.create','matters.edit','matters.assign','matters.close',
          'drafts.view','drafts.generate','drafts.edit','drafts.review','drafts.approve','drafts.finalize',
          'documents.view','documents.upload','documents.download',
          'hearings.view','hearings.create','hearings.edit',
          'tasks.view','tasks.create','tasks.assign','tasks.edit',
          'billing.view','billing.create',
          'firm.members.view','firm.ai.manage'
        ]),
      ('senior_advocate', 'Senior Advocate', 'Handle assigned matters, draft review, and approvals', true, false, 40,
        ARRAY[
          'clients.view',
          'matters.view','matters.edit','matters.assign',
          'drafts.view','drafts.generate','drafts.edit','drafts.review','drafts.approve',
          'documents.view','documents.upload','documents.download',
          'hearings.view','hearings.create','hearings.edit',
          'tasks.view','tasks.create','tasks.assign','tasks.edit',
          'firm.members.view'
        ]),
      ('associate_advocate', 'Associate Advocate', 'Drafting, assigned matters, hearings, tasks, and document handling', true, true, 50,
        ARRAY[
          'clients.view',
          'matters.view','matters.create','matters.edit',
          'drafts.view','drafts.generate','drafts.edit',
          'documents.view','documents.upload','documents.download',
          'hearings.view','hearings.create','hearings.edit',
          'tasks.view','tasks.create','tasks.edit',
          'firm.members.view'
        ]),
      ('junior_advocate', 'Junior Advocate', 'Restricted matter drafting and assigned tasks without approval rights', true, false, 60,
        ARRAY[
          'clients.view',
          'matters.view',
          'drafts.view','drafts.generate','drafts.edit',
          'documents.view','documents.upload',
          'hearings.view',
          'tasks.view','tasks.create','tasks.edit'
        ]),
      ('paralegal', 'Paralegal / Legal Assistant', 'Operational matter support, document uploads, and task execution', true, false, 70,
        ARRAY[
          'clients.view',
          'matters.view',
          'documents.view','documents.upload','documents.download',
          'hearings.view','hearings.create',
          'tasks.view','tasks.create','tasks.edit'
        ]),
      ('clerk', 'Clerk', 'Court scheduling, hearing calendar updates, and filing tasks', true, false, 80,
        ARRAY[
          'matters.view',
          'documents.view',
          'hearings.view','hearings.create','hearings.edit',
          'tasks.view','tasks.edit'
        ]),
      ('receptionist', 'Receptionist', 'Client intake contact details and appointment scheduling only', true, false, 90,
        ARRAY[
          'clients.view','clients.create',
          'hearings.view',
          'tasks.view'
        ]),
      ('finance_accountant', 'Finance / Accountant', 'Client invoicing, payment recording, and billing operations only', true, false, 100,
        ARRAY[
          'clients.view',
          'billing.view','billing.create','billing.manage','payments.record'
        ])
    ) AS v(slug, name, description, is_system, is_default, hierarchy_rank, perms)
  LOOP
    INSERT INTO public.organization_roles (
      org_id, slug, name, description, is_system, is_default, hierarchy_rank
    )
    VALUES (
      p_org_id, r.slug, r.name, r.description, r.is_system, r.is_default, r.hierarchy_rank
    )
    ON CONFLICT (org_id, slug) DO UPDATE
      SET name = EXCLUDED.name,
          description = EXCLUDED.description,
          hierarchy_rank = EXCLUDED.hierarchy_rank;

    INSERT INTO public.organization_role_permissions (role_id, org_id, permission_key)
    SELECT role_row.id, p_org_id, perm
    FROM public.organization_roles role_row,
         unnest(r.perms) AS perm
    WHERE role_row.org_id = p_org_id
      AND role_row.slug = r.slug
    ON CONFLICT (role_id, permission_key) DO NOTHING;
  END LOOP;
END
$$;

-- Seed roles for all existing organizations & link existing members safely
DO $$
DECLARE
  org_rec record;
BEGIN
  FOR org_rec IN SELECT id, owner_id FROM public.organizations
  LOOP
    PERFORM public.seed_firm_default_roles(org_rec.id);

    UPDATE public.organization_members m
    SET role_id = r.id
    FROM public.organization_roles r
    WHERE m.org_id = org_rec.id
      AND r.org_id = org_rec.id
      AND m.role_id IS NULL
      AND r.slug = CASE
        WHEN m.user_id = org_rec.owner_id OR lower(COALESCE(m.role, '')) IN ('owner', 'admin', 'firm_owner') THEN 'firm_owner'
        ELSE 'associate_advocate'
      END;
  END LOOP;
END
$$;

-- 10. Transactional Organization Onboarding RPC
CREATE OR REPLACE FUNCTION public.create_firm_organization(
  p_owner_id uuid,
  p_name text,
  p_organization_type text DEFAULT 'law_firm',
  p_country text DEFAULT 'India',
  p_state text DEFAULT NULL,
  p_district text DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_email text DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_website text DEFAULT NULL,
  p_team_size text DEFAULT NULL,
  p_practice_areas text[] DEFAULT '{}'::text[],
  p_logo_url text DEFAULT NULL,
  p_firm_tier text DEFAULT 'law_firm'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org_id uuid;
  v_owner_role_id uuid;
  v_owner_email text;
  v_slug text;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_seats integer;
  v_drafts integer;
  v_storage integer;
BEGIN
  IF p_owner_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'owner_required';
  END IF;
  IF p_name IS NULL OR pg_catalog.btrim(p_name) = '' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'firm_name_required';
  END IF;

  -- Resolve owner email for organization_members.invited_email (NOT NULL, no default in production)
  SELECT NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(u.email, ''))), '')
  INTO v_owner_email
  FROM auth.users u
  WHERE u.id = p_owner_id;

  v_owner_email := COALESCE(
    v_owner_email,
    NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_email, ''))), '')
  );

  IF v_owner_email IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'owner_email_required';
  END IF;

  v_org_id := gen_random_uuid();
  v_slug := COALESCE(
    NULLIF(regexp_replace(lower(pg_catalog.btrim(p_name)), '[^a-z0-9]+', '-', 'g'), ''),
    'firm'
  ) || '-' || substr(v_org_id::text, 1, 8);

  -- Unified Draftee Firm Edition: 5 included seats, 500 shared pooled drafts/month
  v_seats := 5;
  v_drafts := 500;
  v_storage := 10240;

  INSERT INTO public.organizations (
    id, name, slug, owner_id, created_by, organization_type, logo_url,
    country, state, district, city, address, email, phone, website,
    team_size, practice_areas, timezone, firm_tier,
    seats_total, drafts_limit, plan_started_at, plan_expires_at, status,
    created_at, updated_at
  )
  VALUES (
    v_org_id,
    pg_catalog.btrim(p_name),
    v_slug,
    p_owner_id,
    p_owner_id,
    COALESCE(NULLIF(p_organization_type, ''), 'law_firm'),
    NULLIF(pg_catalog.btrim(COALESCE(p_logo_url, '')), ''),
    COALESCE(NULLIF(pg_catalog.btrim(COALESCE(p_country, '')), ''), 'India'),
    NULLIF(pg_catalog.btrim(COALESCE(p_state, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_district, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_city, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_address, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_email, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_phone, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_website, '')), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_team_size, '')), ''),
    COALESCE(p_practice_areas, '{}'::text[]),
    'Asia/Kolkata',
    'law_firm',
    v_seats,
    v_drafts,
    v_now,
    v_now + interval '14 days',
    'active',
    v_now,
    v_now
  );

  PERFORM public.seed_firm_default_roles(v_org_id);

  SELECT id INTO v_owner_role_id
  FROM public.organization_roles
  WHERE org_id = v_org_id AND slug = 'firm_owner'
  LIMIT 1;

  INSERT INTO public.organization_members (
    org_id, user_id, invited_email, role, role_id, status, joined_at, created_at, updated_at
  )
  VALUES (
    v_org_id, p_owner_id, v_owner_email, 'owner', v_owner_role_id, 'active', v_now, v_now, v_now
  );

  INSERT INTO public.firm_subscriptions (
    org_id, plan_tier, billing_cycle, status,
    seat_limit, draft_limit, storage_limit_mb, ai_credits_limit,
    current_period_start, current_period_end, created_at, updated_at
  )
  VALUES (
    v_org_id,
    'law_firm',
    'monthly',
    'trialing',
    v_seats,
    v_drafts,
    v_storage,
    v_drafts,
    v_now,
    v_now + interval '14 days',
    v_now,
    v_now
  );

  UPDATE public.profiles
  SET account_track = COALESCE(account_track, 'firm'),
      onboarding_completed_at = COALESCE(onboarding_completed_at, v_now),
      active_org_id = v_org_id,
      updated_at = v_now
  WHERE id = p_owner_id;

  INSERT INTO public.firm_audit_logs (
    org_id, actor_id, entity_type, entity_id, action, metadata, created_at
  )
  VALUES (
    v_org_id,
    p_owner_id,
    'organization',
    v_org_id::text,
    'organization.created',
    pg_catalog.jsonb_build_object(
      'firm_tier', 'law_firm',
      'organization_type', COALESCE(NULLIF(p_organization_type, ''), 'law_firm')
    ),
    v_now
  );

  RETURN v_org_id;
END
$$;

-- 11. Transactional Token Invitation Acceptance RPC (multi-org aware)
CREATE OR REPLACE FUNCTION public.accept_firm_organization_invitation(
  p_token_hash text,
  p_user_id uuid,
  p_user_email text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_inv public.organization_invitations%ROWTYPE;
  v_org public.organizations%ROWTYPE;
  v_role_id uuid;
  v_occupied_seats integer;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_email text := lower(pg_catalog.btrim(COALESCE(p_user_email, '')));
BEGIN
  IF p_token_hash IS NULL OR pg_catalog.btrim(p_token_hash) = '' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'invitation_token_required';
  END IF;
  IF p_user_id IS NULL OR v_email = '' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'user_email_required';
  END IF;

  SELECT *
  INTO v_inv
  FROM public.organization_invitations
  WHERE token_hash = pg_catalog.btrim(p_token_hash)
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'invitation_not_found';
  END IF;
  IF v_inv.status = 'revoked' OR v_inv.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'invitation_revoked';
  END IF;
  IF v_inv.status = 'accepted' OR v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'invitation_already_accepted';
  END IF;
  IF v_inv.expires_at <= v_now THEN
    UPDATE public.organization_invitations SET status = 'expired' WHERE id = v_inv.id;
    RAISE EXCEPTION USING ERRCODE = '22007', MESSAGE = 'invitation_expired';
  END IF;
  IF lower(pg_catalog.btrim(v_inv.email)) <> v_email THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'invitation_email_mismatch';
  END IF;

  SELECT *
  INTO v_org
  FROM public.organizations
  WHERE id = v_inv.org_id
  FOR UPDATE;

  IF NOT FOUND OR v_org.status <> 'active' OR v_org.refunded_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'firm_inactive';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.organization_members m
    WHERE m.org_id = v_inv.org_id
      AND m.user_id = p_user_id
      AND m.status = 'active'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'already_firm_member';
  END IF;

  SELECT count(*)::integer
  INTO v_occupied_seats
  FROM public.organization_members m
  WHERE m.org_id = v_inv.org_id
    AND m.status = 'active';

  IF v_occupied_seats >= COALESCE(v_org.seats_total, 5) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'firm_seat_limit_reached';
  END IF;

  v_role_id := v_inv.role_id;
  IF v_role_id IS NULL THEN
    SELECT id INTO v_role_id
    FROM public.organization_roles
    WHERE org_id = v_inv.org_id
      AND slug = COALESCE(NULLIF(v_inv.role_slug, ''), 'associate_advocate')
    LIMIT 1;
  END IF;

  INSERT INTO public.organization_members (
    org_id, user_id, invited_email, role, role_id, invited_by, status, joined_at, created_at, updated_at
  )
  VALUES (
    v_inv.org_id,
    p_user_id,
    v_email,
    COALESCE(NULLIF(v_inv.role_slug, ''), 'associate_advocate'),
    v_role_id,
    v_inv.invited_by,
    'active',
    v_now,
    v_now,
    v_now
  )
  ON CONFLICT (org_id, user_id) WHERE (status = 'active' AND user_id IS NOT NULL)
  DO NOTHING;

  UPDATE public.organization_invitations
  SET status = 'accepted',
      accepted_by = p_user_id,
      accepted_at = v_now
  WHERE id = v_inv.id;

  UPDATE public.profiles
  SET onboarding_completed_at = COALESCE(onboarding_completed_at, v_now),
      account_track = COALESCE(account_track, 'firm'),
      active_org_id = v_inv.org_id,
      updated_at = v_now
  WHERE id = p_user_id;

  INSERT INTO public.firm_audit_logs (
    org_id, actor_id, entity_type, entity_id, action, metadata, created_at
  )
  VALUES (
    v_inv.org_id,
    p_user_id,
    'organization_member',
    p_user_id::text,
    'invitation.accepted',
    pg_catalog.jsonb_build_object('invitation_id', v_inv.id, 'role_slug', v_inv.role_slug),
    v_now
  );

  RETURN v_inv.org_id;
END
$$;

-- 12. Harden RLS policies on existing Firm-capable tables to block ethical-wall bypasses
DO $$
DECLARE
  target_table text;
BEGIN
  FOREACH target_table IN ARRAY ARRAY['drafts', 'tasks', 'hearings']
  LOOP
    IF to_regclass(format('public.%I', target_table)) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Active Firm members can read own Firm records', target_table);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated
         USING (
           org_id IS NOT NULL
           AND user_id = auth.uid()
           AND created_by = auth.uid()
           AND (
             matter_id IS NULL
             OR NOT EXISTS (
               SELECT 1
               FROM public.ethical_walls w
               WHERE w.org_id = %I.org_id
                 AND w.matter_id = %I.matter_id
                 AND w.user_id = auth.uid()
             )
           )
           AND EXISTS (
             SELECT 1
             FROM public.organization_members m
             JOIN public.organizations o ON o.id = %I.org_id
             WHERE m.org_id = %I.org_id
               AND m.user_id = auth.uid()
               AND m.status = ''active''
               AND o.status = ''active''
               AND o.refunded_at IS NULL
               AND o.plan_started_at <= pg_catalog.now()
               AND o.plan_expires_at > pg_catalog.now()
           )
         )',
        'Active Firm members can read own Firm records',
        target_table,
        target_table,
        target_table,
        target_table,
        target_table
      );
    END IF;
  END LOOP;

  IF to_regclass('public.matters') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Active Firm members can read own Firm records" ON public.matters;
    CREATE POLICY "Active Firm members can read own Firm records"
      ON public.matters FOR SELECT TO authenticated
      USING (
        org_id IS NOT NULL
        AND user_id = auth.uid()
        AND created_by = auth.uid()
        AND NOT EXISTS (
          SELECT 1
          FROM public.ethical_walls w
          WHERE w.org_id = matters.org_id
            AND w.matter_id = matters.id
            AND w.user_id = auth.uid()
        )
        AND EXISTS (
          SELECT 1
          FROM public.organization_members m
          JOIN public.organizations o ON o.id = matters.org_id
          WHERE m.org_id = matters.org_id
            AND m.user_id = auth.uid()
            AND m.status = 'active'
            AND o.status = 'active'
            AND o.refunded_at IS NULL
            AND o.plan_started_at <= pg_catalog.now()
            AND o.plan_expires_at > pg_catalog.now()
        )
      );
  END IF;

  IF to_regclass('public.cases') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Active Firm members can read own Firm cases" ON public.cases;
    CREATE POLICY "Active Firm members can read own Firm cases"
      ON public.cases FOR SELECT TO authenticated
      USING (
        org_id IS NOT NULL
        AND user_id = auth.uid()
        AND created_by = auth.uid()
        AND (
          matter_id IS NULL
          OR NOT EXISTS (
            SELECT 1
            FROM public.ethical_walls w
            WHERE w.org_id = cases.org_id
              AND w.matter_id = cases.matter_id
              AND w.user_id = auth.uid()
          )
        )
        AND EXISTS (
          SELECT 1
          FROM public.organization_members m
          JOIN public.organizations o ON o.id = cases.org_id
          WHERE m.org_id = cases.org_id
            AND m.user_id = auth.uid()
            AND m.status = 'active'
            AND o.status = 'active'
            AND o.refunded_at IS NULL
            AND o.plan_started_at <= pg_catalog.now()
            AND o.plan_expires_at > pg_catalog.now()
        )
      );
  END IF;
END
$$;

-- 13. Tier-aware transactional draft reservation & usage RPCs (replaces hardcoded 500 cap)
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
  v_draft_limit integer;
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

  IF org_row.status <> 'active'
     OR org_row.refunded_at IS NOT NULL
     OR org_row.plan_started_at IS NULL
     OR org_row.plan_expires_at IS NULL
     OR org_row.plan_expires_at <= now_at
     OR org_row.plan_started_at > now_at THEN
    RETURN pg_catalog.jsonb_build_object('allowed', false, 'reason', 'firm_inactive');
  END IF;

  v_draft_limit := greatest(1, COALESCE(org_row.drafts_limit, 500));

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
    SELECT count(*)::integer INTO v_used_count
    FROM public.firm_draft_reservations
    WHERE org_id = p_org_id
      AND period_start = v_period_start
      AND status IN ('reserved', 'committed');
    RETURN pg_catalog.jsonb_build_object(
      'allowed', true,
      'reservation_id', request_row.id,
      'used', v_used_count,
      'limit', v_draft_limit,
      'remaining', greatest(0, v_draft_limit - v_used_count),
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

  IF v_used_count >= v_draft_limit THEN
    RETURN pg_catalog.jsonb_build_object(
      'allowed', false,
      'reason', 'firm_draft_limit',
      'used', v_used_count,
      'limit', v_draft_limit,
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
    'limit', v_draft_limit,
    'remaining', greatest(0, v_draft_limit - (v_used_count + 1)),
    'period_start', v_period_start,
    'period_end', v_next_period_start
  );
END
$$;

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
  v_draft_limit integer;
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

  IF org_row.status <> 'active'
     OR org_row.refunded_at IS NOT NULL
     OR org_row.plan_started_at IS NULL
     OR org_row.plan_expires_at IS NULL
     OR org_row.plan_expires_at <= now_at
     OR org_row.plan_started_at > now_at THEN
    RETURN pg_catalog.jsonb_build_object('is_firm', false, 'reason', 'firm_inactive');
  END IF;

  v_draft_limit := greatest(1, COALESCE(org_row.drafts_limit, 500));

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
    'limit', v_draft_limit,
    'remaining', greatest(0, v_draft_limit - used_count),
    'period_start', period_start_at,
    'period_end', next_period_start
  );
END
$$;

-- 14. Transactional member reactivation enforcing seat limit under FOR UPDATE lock
CREATE OR REPLACE FUNCTION public.reactivate_firm_member(
  p_org_id uuid,
  p_member_id uuid,
  p_actor_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org public.organizations%ROWTYPE;
  v_member public.organization_members%ROWTYPE;
  v_active_seats integer;
  v_pending_invites integer;
  v_now timestamptz := pg_catalog.clock_timestamp();
BEGIN
  SELECT * INTO v_org
  FROM public.organizations
  WHERE id = p_org_id
  FOR UPDATE;

  IF NOT FOUND OR v_org.status <> 'active' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'firm_inactive';
  END IF;

  SELECT * INTO v_member
  FROM public.organization_members
  WHERE id = p_member_id
    AND org_id = p_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'member_not_found';
  END IF;
  IF v_member.user_id = v_org.owner_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'cannot_modify_owner';
  END IF;
  IF v_member.status <> 'suspended' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'member_not_suspended';
  END IF;

  SELECT count(*)::integer INTO v_active_seats
  FROM public.organization_members
  WHERE org_id = p_org_id
    AND status = 'active';

  SELECT count(*)::integer INTO v_pending_invites
  FROM public.organization_invitations
  WHERE org_id = p_org_id
    AND status = 'pending'
    AND expires_at > v_now;

  IF v_active_seats + v_pending_invites >= COALESCE(v_org.seats_total, 5) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'firm_seat_limit_reached';
  END IF;

  UPDATE public.organization_members
  SET status = 'active',
      suspended_at = NULL,
      updated_at = v_now
  WHERE id = p_member_id
    AND org_id = p_org_id;

  INSERT INTO public.firm_audit_logs (
    org_id, actor_id, entity_type, entity_id, action, created_at
  )
  VALUES (
    p_org_id, p_actor_id, 'organization_member', p_member_id::text, 'member.active', v_now
  );
END
$$;

REVOKE ALL ON FUNCTION public.seed_firm_default_roles(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seed_firm_default_roles(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.create_firm_organization(
  uuid, text, text, text, text, text, text, text, text, text, text, text, text[], text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_firm_organization(
  uuid, text, text, text, text, text, text, text, text, text, text, text, text[], text, text
) TO service_role;

REVOKE ALL ON FUNCTION public.accept_firm_organization_invitation(text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_firm_organization_invitation(text, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.reserve_firm_draft(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_firm_draft(uuid, uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_firm_draft_usage(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_firm_draft_usage(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.reactivate_firm_member(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reactivate_firm_member(uuid, uuid, uuid) TO service_role;

COMMIT;

-- ============================================================================
-- ROLLBACK DOCUMENTATION (DO NOT DELETE PRODUCTION DATA)
-- ============================================================================
--
-- A. REVERSIBLE / NON-DESTRUCTIVE ROLLBACK (SAFE FOR PRODUCTION):
--    1. Application code first: redeploy the prior production commit on Vercel
--       (afe610a / deployment dpl_vHqgdajG73VV1WELKLHf77QGTsoP).
--    2. Retain all additive tables, columns, indexes, and backfilled rows in
--       place. Existing Personal rows (org_id IS NULL), legacy Firm rows, and
--       historical subscription records continue working safely with zero loss.
--    3. Only if rolling back permanently to legacy application code:
--       - Re-apply the prior function definitions for reserve_firm_draft (from
--         20261212233000_firm_features_phase_a.sql) and get_firm_draft_usage
--         (from 20261212235000_firm_features_phase_b.sql).
--       - Re-apply the prior Firm SELECT RLS policies on drafts, matters, tasks,
--         hearings (from 20261213000500_firm_admin_dashboard_pdfs.sql) and cases
--         (from 20261217160000_hearings_case_calendar.sql) if legacy behavior is
--         required.
--       - Optionally revoke EXECUTE on new RPCs (create_firm_organization,
--         accept_firm_organization_invitation, reactivate_firm_member,
--         seed_firm_default_roles) from service_role without dropping tables.
--       - Only revoke SELECT on public.organization_members from authenticated
--         if pre-migration grants confirmed authenticated did not already have
--         SELECT before this migration ran.
--       - Legacy policies "Users can view members of their org" (on
--         public.organization_members) and "Org members can view their org"
--         (on public.organizations) were replaced by tighter active-member
--         authenticated policies; do not restore them unless legacy rollback
--         explicitly requires it.
--    4. Keep profiles.account_track, onboarding_completed_at, active_org_id and
--       backfilled firm_subscriptions rows intact so no user data is lost.
--
-- B. DESTRUCTIVE TEARDOWN (NOT PROVIDED AS ROLLBACK SQL):
--    No destructive schema teardown SQL is included here because removing the
--    following objects permanently destroys customer/firm data once live traffic
--    writes to them:
--    - Stage 1 tables: organization_roles, organization_role_permissions,
--      organization_invitations, firm_subscriptions, firm_audit_logs,
--      matter_members, ethical_walls.
--    - Added columns on public.profiles, public.organizations,
--      public.organization_members, and public.matters.
--    To recover from a failed production migration or bad state, restore from
--    the pre-migration Supabase backup / PITR checkpoint instead.
-- ============================================================================
