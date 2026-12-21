create table if not exists public.document_ai_results (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.drafts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  action_type text not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists document_ai_results_draft_created_idx
  on public.document_ai_results(draft_id, created_at desc);

alter table public.document_ai_results enable row level security;

do $migration$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'document_ai_results'
      and policyname = 'Users can read their document AI results'
  ) then
    execute 'create policy "Users can read their document AI results"
      on public.document_ai_results
      for select
      using (auth.uid() = user_id)';
  end if;

  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'document_ai_results'
      and policyname = 'Users can insert their document AI results'
  ) then
    execute 'create policy "Users can insert their document AI results"
      on public.document_ai_results
      for insert
      with check (auth.uid() = user_id)';
  end if;
end
$migration$;

-- Rollback (non-destructive; run only if reverting this feature):
-- DROP POLICY IF EXISTS "Users can insert their document AI results" ON public.document_ai_results;
-- DROP POLICY IF EXISTS "Users can read their document AI results" ON public.document_ai_results;
-- DROP INDEX IF EXISTS public.document_ai_results_draft_created_idx;
-- DROP TABLE IF EXISTS public.document_ai_results;
