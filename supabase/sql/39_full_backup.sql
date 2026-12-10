-- 39: full backup of the system's data, made on the admin's own device, with a record of when it was last done.
--  * backup_table(name): admins only. Returns every row of one table (from a fixed list) as JSON. Accounts are limited to
--    name, email, role and access. Nothing secret is included: no sign-up list secrets, no rate-limit data, no
--    offline sync queues and no audit log.
--  * log_backup(rows, tables, details): admins only. Records who made a backup and when, and writes it to the audit log.
--  * last_backup(): admins only. When the last backup was made, by whom, and how many rows it held. Null if never.
-- Run after 38. Safe to run more than once.

create table if not exists public.backup_log (
  id uuid primary key default gen_random_uuid(),
  made_at timestamptz not null default now(),
  made_by uuid references auth.users(id) on delete set null,
  made_by_name text,
  row_count int not null default 0,
  table_count int not null default 0,
  details jsonb not null default '{}'::jsonb
);
alter table public.backup_log enable row level security;   -- no policies: only the functions below touch it

create or replace function public.backup_table(p_name text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  ok text[] := array[
    'areas', 'titles', 'voice_parts', 'voice_aliases',
    'district_groups', 'district_variants', 'congregation_groups', 'congregation_variants', 'title_groups', 'title_variants',
    'people', 'people_not_duplicates', 'accounts', 'reviewer_grants',
    'events', 'lists', 'attendance', 'late_marks',
    'signup_lists', 'signup_days', 'signup_entries', 'signup_marks',
    'tracker_events', 'tracker_lists', 'tracker_dates', 'tracker_date_windows', 'tracker_entries', 'tracker_marks',
    'group_merges', 'people_moves', 'title_merges', 'title_moves', 'structure_moves', 'structure_left', 'structure_aligns'];
  n bigint; r jsonb;
begin
  perform public.need_role(array['admin']);
  if p_name is null or not (p_name = any (ok)) then raise exception 'That table is not part of the backup.'; end if;
  if to_regclass('public.' || quote_ident(p_name)) is null then return '[]'::jsonb; end if;   -- an optional part not installed yet

  if p_name = 'accounts' then
    select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) into r
      from (select id, email, full_name, role, person_id, disabled, access_scope, created_at from public.accounts order by created_at, id) t;
    return r;
  end if;

  execute format('select count(*) from public.%I', p_name) into n;
  if n > 200000 then raise exception 'The table % is too large for one backup (% rows).', p_name, n; end if;
  execute format('select coalesce(jsonb_agg(to_jsonb(t)), %L::jsonb) from public.%I t', '[]', p_name) into r;
  return r;
end $$;

create or replace function public.log_backup(p_rows int, p_tables int, p_details jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare who text; bid uuid; at timestamptz;
begin
  perform public.need_role(array['admin']);
  select coalesce(nullif(full_name, ''), email) into who from public.accounts where id = auth.uid();
  insert into public.backup_log (made_by, made_by_name, row_count, table_count, details)
  values (auth.uid(), who, greatest(coalesce(p_rows, 0), 0), greatest(coalesce(p_tables, 0), 0), coalesce(p_details, '{}'::jsonb))
  returning id, made_at into bid, at;
  perform public.log_action('export', 'backup', bid::text,
    jsonb_build_object('name', 'Full backup', 'format', 'zip', 'contact', true, 'rows', p_rows, 'tables', p_tables));
  return jsonb_build_object('id', bid, 'made_at', at);
end $$;

create or replace function public.last_backup() returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare b public.backup_log%rowtype;
begin
  perform public.need_role(array['admin']);
  select * into b from public.backup_log order by made_at desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('made_at', b.made_at, 'by', b.made_by_name, 'rows', b.row_count, 'tables', b.table_count);
end $$;

grant execute on function public.backup_table(text), public.log_backup(int, int, jsonb), public.last_backup() to authenticated;
