-- Choirs: a configurable list (Children's, Young People's, Mixed, Senior), offered per sign-up list.
--   * choirs: managed by admins on the Setup page, like areas and voice parts.
--   * signup_lists.choir_ids: the choirs a list asks for. EMPTY = the list does not ask for a choir.
--   * On a public sign-up the choir is required when the list offers any. A member who matches someone already
--     known gets their choir updated (also on their People profile). Staff may leave it empty.
-- Run AFTER 41. Safe to run again. Do not re-run older SQL files after it.

create table if not exists public.choirs (
  id     uuid primary key default gen_random_uuid(),
  name   text not null unique,
  sort   int  not null default 0,
  active boolean not null default true
);
insert into public.choirs (name, sort) values
  ('Children''s Choir', 1), ('Young People''s Choir', 2), ('Mixed Choir', 3), ('Senior Choir', 4)
on conflict (name) do nothing;

alter table public.choirs enable row level security;
grant select on public.choirs to authenticated;
grant insert, update, delete on public.choirs to authenticated;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'choirs' and policyname = 'choirs_read') then
    create policy choirs_read on public.choirs for select to authenticated using (true);
    create policy choirs_ins  on public.choirs for insert to authenticated with check (public.app_role() = 'admin');
    create policy choirs_upd  on public.choirs for update to authenticated using (public.app_role() = 'admin') with check (public.app_role() = 'admin');
    create policy choirs_del  on public.choirs for delete to authenticated using (public.app_role() = 'admin');
  end if;
end $$;

alter table public.people         add column if not exists choir_id  uuid references public.choirs(id);
alter table public.signup_entries add column if not exists choir_id  uuid references public.choirs(id);
alter table public.signup_lists   add column if not exists choir_ids uuid[] not null default '{}';

-- The choir chosen on a form travels to the existing functions through a transaction-local setting, so their
-- bodies stay untouched: a new entry takes it, and a returning member's matched entry is updated to it.
create or replace function public._signup_entry_choir() returns trigger
language plpgsql set search_path = public as $$
declare v text := nullif(current_setting('app.signup_choir', true), '');
begin
  if v is not null and new.choir_id is null then new.choir_id := v::uuid; end if;
  return new;
end $$;
drop trigger if exists signup_entry_choir on public.signup_entries;
create trigger signup_entry_choir before insert on public.signup_entries for each row execute function public._signup_entry_choir();

create or replace function public._signup_mark_choir() returns trigger
language plpgsql security definer set search_path = public as $$
declare v text := nullif(current_setting('app.signup_choir', true), '');
begin
  if v is not null then
    update public.signup_entries set choir_id = v::uuid where id = new.entry_id and choir_id is distinct from v::uuid;
  end if;
  return new;
end $$;
drop trigger if exists signup_mark_choir on public.signup_marks;
create trigger signup_mark_choir after insert on public.signup_marks for each row execute function public._signup_mark_choir();

-- A person's profile takes the choir of their sign-up entry
create or replace function public._signup_entry_to_person_choir() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.people set choir_id = new.choir_id where id = new.person_id and choir_id is distinct from new.choir_id;
  return new;
end $$;
drop trigger if exists signup_entry_person_choir on public.signup_entries;
create trigger signup_entry_person_choir after insert or update of choir_id, person_id on public.signup_entries
  for each row when (new.choir_id is not null and new.person_id is not null) execute function public._signup_entry_to_person_choir();

-- Which choirs a sign-up list asks for (admins and event managers of that list)
create or replace function public.signup_set_choirs(p_id uuid, p_choirs uuid[]) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare r text; cs uuid[] := coalesce(p_choirs, '{}'); t text;
begin
  r := public.need_role(array['admin', 'manager']);
  if r <> 'admin' and not public.signup_access(p_id) then raise exception 'You do not have access to this sign-up list.'; end if;
  if not exists (select 1 from public.signup_lists where id = p_id) then raise exception 'Sign-up list not found.'; end if;
  if (select count(*) from public.choirs where id = any (cs)) <> cardinality(cs) then raise exception 'One of the chosen choirs does not exist.'; end if;
  update public.signup_lists set choir_ids = cs where id = p_id returning title into t;
  perform public.log_action('signup.choirs', 'signup_list', p_id::text, jsonb_build_object('title', t, 'choirs', cs));
end $$;

-- The choirs a public form shows (empty = the list does not ask)
create or replace function public.signup_choir_options(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare l public.signup_lists%rowtype;
begin
  perform public.rate_check('signup_choirs', 120, 600);
  l := public._signup_resolve(p_code);
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.sort, c.name)
                     from public.choirs c where c.id = any (l.choir_ids) and c.active), '[]'::jsonb);
end $$;

-- Public sign-up: the choir is required when the list asks for one
drop function if exists public.signup_submit(text, uuid, text, text, uuid, uuid, text, text, double precision, double precision, double precision, boolean);
create or replace function public.signup_submit(
  p_code text, p_title_id uuid, p_title_specify text, p_full_name text, p_area_id uuid,
  p_voice_part_id uuid, p_district text, p_contact text,
  p_lat double precision default null, p_lng double precision default null,
  p_accuracy double precision default null, p_force boolean default false,
  p_choir uuid default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare dp record; l public.signup_lists%rowtype; res jsonb;
begin
  select * into dp from public._district_pick(p_district, p_area_id, true);
  l := public._signup_resolve(p_code);
  if cardinality(l.choir_ids) > 0 then
    if p_choir is null then raise exception 'Please choose your choir.'; end if;
    if not (p_choir = any (l.choir_ids)) or not exists (select 1 from public.choirs where id = p_choir and active) then
      raise exception 'Please choose one of the choirs shown.';
    end if;
    perform set_config('app.signup_choir', p_choir::text, true);
  end if;
  res := public._signup_submit_core(p_code, p_title_id, p_title_specify, p_full_name, dp.o_area, p_voice_part_id, dp.o_name, p_contact, p_lat, p_lng, p_accuracy, p_force);
  perform set_config('app.signup_choir', '', true);
  return res;
end $$;

-- Staff add a person: the choir is optional
drop function if exists public.signup_add_person(uuid, uuid, uuid, text, text, uuid, uuid, text, text, text, boolean, uuid);
create or replace function public.signup_add_person(
  p_list uuid, p_person uuid,
  p_title_id uuid, p_title_specify text, p_full_name text, p_area_id uuid, p_voice_part_id uuid,
  p_district text, p_contact text, p_congregation text default null,
  p_force boolean default false, p_day uuid default null,
  p_choir uuid default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare dp record; res jsonb;
begin
  if p_choir is not null then
    if not exists (select 1 from public.choirs where id = p_choir) then raise exception 'Unknown choir.'; end if;
    perform set_config('app.signup_choir', p_choir::text, true);
  end if;
  if p_person is null then
    select * into dp from public._district_pick(p_district, p_area_id, false);
    res := public._signup_add_person_core(p_list, p_person, p_title_id, p_title_specify, p_full_name, dp.o_area, p_voice_part_id, dp.o_name, p_contact, p_congregation, p_force, p_day);
  else
    res := public._signup_add_person_core(p_list, p_person, p_title_id, p_title_specify, p_full_name, p_area_id, p_voice_part_id, p_district, p_contact, p_congregation, p_force, p_day);
  end if;
  perform set_config('app.signup_choir', '', true);
  return res;
end $$;

-- Staff edit an entry: the choir changes only when p_choir_set is true (so older screens never clear it)
drop function if exists public.signup_edit_entry(uuid, uuid, text, text, uuid, uuid, text, text, boolean);
create or replace function public.signup_edit_entry(
  p_id uuid, p_title_id uuid, p_title_specify text, p_full_name text, p_area_id uuid,
  p_voice_part_id uuid, p_district text, p_contact text, p_force boolean default false,
  p_choir uuid default null, p_choir_set boolean default false
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare dp record; res jsonb;
begin
  if p_choir_set and p_choir is not null and not exists (select 1 from public.choirs where id = p_choir) then raise exception 'Unknown choir.'; end if;
  select * into dp from public._district_pick(p_district, p_area_id, false);
  res := public._signup_edit_entry_core(p_id, p_title_id, p_title_specify, p_full_name, dp.o_area, p_voice_part_id, dp.o_name, p_contact, p_force);
  if p_choir_set and coalesce(res->>'status', '') not in ('similar') then
    update public.signup_entries set choir_id = p_choir where id = p_id;
  end if;
  return res;
end $$;

grant execute on function public.signup_submit(text, uuid, text, text, uuid, uuid, text, text, double precision, double precision, double precision, boolean, uuid) to authenticated;
grant execute on function public.signup_add_person(uuid, uuid, uuid, text, text, uuid, uuid, text, text, text, boolean, uuid, uuid) to authenticated;
grant execute on function public.signup_edit_entry(uuid, uuid, text, text, uuid, uuid, text, text, boolean, uuid, boolean) to authenticated;
grant execute on function public.signup_set_choirs(uuid, uuid[]) to authenticated;
grant execute on function public.signup_choir_options(text) to anon, authenticated;

-- Reads: the list's choirs, and each entry's choir
create or replace function pg_temp._ch_patch(p_name text, p_pairs text[]) returns void
language plpgsql as $$
declare f record; d text; n text; i int;
begin
  for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = p_name loop
    d := pg_get_functiondef(f.oid); n := d; i := 1;
    while i < array_length(p_pairs, 1) loop
      if position(p_pairs[i] in n) = 0 and position(p_pairs[i + 1] in n) = 0 then
        raise exception 'Could not extend function %: expected text not found', p_name;
      end if;
      n := replace(n, p_pairs[i], p_pairs[i + 1]);
      i := i + 2;
    end loop;
    if n <> d then execute n; end if;
  end loop;
end $$;

select pg_temp._ch_patch('signup_get', array[
  $q$jsonb_build_object('multi_day', coalesce((select multi_day from public.signup_lists where id = p_id), false))$q$,
  $q$jsonb_build_object('multi_day', coalesce((select multi_day from public.signup_lists where id = p_id), false),
                        'choir_ids', coalesce((select choir_ids from public.signup_lists where id = p_id), '{}'))$q$
]);
select pg_temp._ch_patch('signup_entries', array[
  $q$'contact', case when r in ('admin', 'manager') then e.contact else null end,$q$,
  $q$'contact', case when r in ('admin', 'manager') then e.contact else null end,
      'choir_id', e.choir_id, 'choir', (select c.name from public.choirs c where c.id = e.choir_id),$q$
]);
select pg_temp._ch_patch('signup_grid', array[
  $q$'contact', case when r in ('admin', 'manager', 'list_manager') then e.contact else null end,$q$,
  $q$'contact', case when r in ('admin', 'manager', 'list_manager') then e.contact else null end,
               'choir_id', e.choir_id, 'choir', (select c.name from public.choirs c where c.id = e.choir_id),$q$
]);
select pg_temp._ch_patch('backup_table', array[
  $q$'areas', 'titles', 'voice_parts', 'voice_aliases',$q$,
  $q$'areas', 'titles', 'voice_parts', 'voice_aliases', 'choirs',$q$
]);
