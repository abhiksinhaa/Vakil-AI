create table if not exists public.document_ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  window_type text not null check (window_type in ('hour', 'day')),
  window_start timestamptz not null,
  call_count integer not null default 0 check (call_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, window_type, window_start)
);

alter table public.document_ai_usage enable row level security;

create or replace function public.check_document_ai_usage_limit(
  p_user_id uuid,
  p_hour_start timestamptz,
  p_day_start timestamptz,
  p_hour_limit integer,
  p_day_limit integer
)
returns table (
  allowed boolean,
  hour_count integer,
  day_count integer,
  retry_after_seconds integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hour_count integer;
  v_day_count integer;
begin
  insert into public.document_ai_usage (user_id, window_type, window_start, call_count)
  values
    (p_user_id, 'hour', p_hour_start, 0),
    (p_user_id, 'day', p_day_start, 0)
  on conflict (user_id, window_type, window_start) do nothing;

  select call_count into v_hour_count
  from public.document_ai_usage
  where user_id = p_user_id
    and window_type = 'hour'
    and window_start = p_hour_start
  for update;

  select call_count into v_day_count
  from public.document_ai_usage
  where user_id = p_user_id
    and window_type = 'day'
    and window_start = p_day_start
  for update;

  if v_hour_count >= p_hour_limit then
    return query select false,
      v_hour_count,
      v_day_count,
      greatest(1, extract(epoch from ((p_hour_start + interval '1 hour') - now()))::integer);
    return;
  end if;

  if v_day_count >= p_day_limit then
    return query select false,
      v_hour_count,
      v_day_count,
      greatest(1, extract(epoch from ((p_day_start + interval '1 day') - now()))::integer);
    return;
  end if;

  update public.document_ai_usage
  set call_count = call_count + 1, updated_at = now()
  where user_id = p_user_id
    and ((window_type = 'hour' and window_start = p_hour_start)
      or (window_type = 'day' and window_start = p_day_start));

  v_hour_count := v_hour_count + 1;
  v_day_count := v_day_count + 1;

  return query select true,
    v_hour_count,
    v_day_count,
    0;
end;
$$;

revoke all on function public.check_document_ai_usage_limit(uuid, timestamptz, timestamptz, integer, integer)
  from public;
grant execute on function public.check_document_ai_usage_limit(uuid, timestamptz, timestamptz, integer, integer)
  to service_role;

-- Rollback (non-destructive; run only if reverting this feature):
-- REVOKE ALL ON FUNCTION public.check_document_ai_usage_limit(uuid, timestamptz, timestamptz, integer, integer) FROM service_role;
-- DROP FUNCTION IF EXISTS public.check_document_ai_usage_limit(uuid, timestamptz, timestamptz, integer, integer);
-- DROP TABLE IF EXISTS public.document_ai_usage;
