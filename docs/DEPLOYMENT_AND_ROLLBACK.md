# Draftee 2.0 (Personal + Firm Edition) — Release Readiness & Rollback Guide

## 1. Required Database Migrations (Apply in Order via Supabase SQL Editor)
Do **not** deploy new UI routes to production before applying these additive migrations:
1. `supabase/migrations/20261226190000_draftee2_firm_foundation.sql`
   - Adds `profiles.account_track`, `profiles.onboarding_completed_at`, `profiles.active_org_id` and backfills all existing users as completed so no existing user is forced through `/welcome`.
   - Extends `organizations` and `organization_members` for Pan-India fields and multi-org membership.
   - Adds `organization_roles`, `organization_role_permissions`, `organization_invitations`, `firm_subscriptions`, `firm_audit_logs`, `matter_members`, `ethical_walls`, `seed_firm_default_roles()`, `create_firm_organization()`, and `accept_firm_organization_invitation()`.
   - Backfills existing paid Firm organizations into `firm_subscriptions` preserving seats, limits, and expiry.
2. `supabase/migrations/20261226193000_draftee2_firm_modules.sql`
   - Enables `vector` extension (`pgvector`) for Firm AI Knowledge Base embeddings (`vector(768)`).
   - Creates `clients`, `matter_timeline_events`, `firm_documents`, `firm_document_versions`, `firm_draft_versions`, `firm_draft_approvals`, `firm_draft_comments`, `firm_templates`, `knowledge_sources`, `knowledge_chunks`, `firm_time_entries`, `firm_invoices`, `firm_invoice_items`, `firm_client_payments`, and `firm_usage_records` with strict org-consistency FKs and RLS locked to server-side handlers.

## 2. Environment Variables Checklist
- Existing required variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `CRON_SECRET`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.
- New optional / recommended variables:
  - `GEMINI_EMBEDDING_MODEL=gemini-embedding-001` (uses `GEMINI_API_KEY` at 768 dimensions)
  - `NEXT_PUBLIC_SITE_URL=https://draftee.in` (used to build `/firm/join?token=...` invite links)

## 3. Third-Party Dependencies Added
- `docx` — client-side `.docx` legal draft export
- `mammoth` — DOCX text parsing support
- `@tiptap/react`, `@tiptap/starter-kit` — rich legal draft editor for Firm Edition

## 4. External Integration Readiness (eCourts)
- `src/lib/caseDataProvider.ts` provides `ManualCaseDataProvider` and the `CaseDataProvider` interface. No eCourts scraping or fake court sync is included; live sync requires an approved/licensed court data API key plugged into `getCaseDataProvider()`.

## 5. Rollback Plan
1. **Application Rollback:** Redeploy previous production commit (`afe610a`) via Vercel if UI or API regression occurs.
2. **Database Safety:** Both Draftee 2.0 migrations are strictly additive and leave Personal rows (`org_id IS NULL`) and legacy `organizations` / `profiles` intact. Rollback SQL comments at the bottom of `20261226190000_draftee2_firm_foundation.sql` can drop Stage 1 tables if explicitly needed after reverting code.
