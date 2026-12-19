-- 40: load districts from a list, and make the district a choice from the structure instead of free text.
--  * district_import_preview / district_import_apply / district_import_undo / district_import_history (admin only):
--    compare a list of Area + District rows with what exists, then create only what is missing. Nothing is renamed,
--    merged or deleted by an import, and every import can be undone as one batch.
--  * district_delete_empty (admin only): deletes a district only when nobody and nothing is attached to it.
--  * district_options() and signup_district_options(code): the districts that have an apostle area, for the dropdowns.
--  * signup_submit, signup_add_person and signup_edit_entry now take the area from the district's place in the tree.
--    The district must be one that exists; a district that has no area yet is refused on the public form.
--    The original functions are kept, renamed to _core, and called by the new ones.
-- Existing people, sign-ups and attendance are not touched. Run after 39. Safe to run more than once.

create table if not exists public.district_import_batches (
  id uuid primary key default gen_random_uuid(),
  made_at timestamptz not null default now(),
  made_by uuid references auth.users(id) on delete set null,
  made_by_name text,
  rows int not null default 0,
  created_ids uuid[] not null default '{}',
  assigned jsonb not null default '[]'::jsonb,     -- [{id, area_id}] districts that were Unassigned and were given an area
  variant_ids uuid[] not null default '{}',        -- spellings added to an existing district
  undone_at timestamptz
);
alter table public.district_import_batches enable row level security;   -- no policies: only the functions below touch it

-- The district a name stands for: an exact spelling already on record, or the exact name. Never guesses.
create or replace function public._district_match(p_name text) returns uuid
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(
    (select group_id from public.district_variants where variant = public.normalize_district(p_name)),
    (select id from public.district_groups where lower(name) = lower(btrim(coalesce(p_name, ''))) limit 1))
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Import: compare
-- p_rows: [{"area": "Lusaka East - Luangwa", "district": "Libala"}, ...]
-- status per row: same | unassigned | other_area | near | new | duplicate | unknown_area | invalid
-- ---------------------------------------------------------------------------------------------------------
create or replace function public.district_import_preview(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r jsonb; i int := 0; out jsonb := '[]'::jsonb; seen text[] := '{}';
  a public.areas%rowtype; g public.district_groups%rowtype; n text; nm text; gid uuid; sc real; best uuid; ga text;
begin
  perform public.need_role(array['admin']);
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'Nothing to compare.'; end if;
  if jsonb_array_length(p_rows) > 1000 then raise exception 'Please import at most 1000 rows at a time.'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    nm := left(btrim(regexp_replace(coalesce(r->>'district', ''), '\s+', ' ', 'g')), 60);
    n := public.normalize_district(nm);
    select * into a from public.areas where lower(btrim(name)) = lower(btrim(coalesce(r->>'area', ''))) limit 1;
    if char_length(n) < 2 then
      out := out || jsonb_build_object('i', i, 'area', r->>'area', 'district', nm, 'status', 'invalid'); continue;
    end if;
    if a.id is null then
      out := out || jsonb_build_object('i', i, 'area', r->>'area', 'district', nm, 'status', 'unknown_area'); continue;
    end if;
    if n || '|' || a.id::text = any (seen) or exists (select 1 from unnest(seen) s where s like n || '|%') then
      out := out || jsonb_build_object('i', i, 'area', a.name, 'area_id', a.id, 'district', nm, 'status', 'duplicate'); continue;
    end if;
    seen := seen || (n || '|' || a.id::text);

    gid := public._district_match(nm);
    if gid is not null then
      select * into g from public.district_groups where id = gid;
      select name into ga from public.areas where id = g.area_id;
      out := out || jsonb_build_object('i', i, 'area', a.name, 'area_id', a.id, 'district', nm, 'group_id', g.id, 'group_name', g.name,
        'group_area', ga, 'status', case when g.area_id = a.id then 'same' when g.area_id is null then 'unassigned' else 'other_area' end);
      continue;
    end if;

    best := null; sc := 0;
    select v.group_id, similarity(v.variant, n) into best, sc
      from public.district_variants v
     where public.district_tokens(v.variant) = public.district_tokens(n)
       and (levenshtein(v.variant, n) <= case when char_length(n) <= 6 then 1 when char_length(n) <= 10 then 2 else 3 end or similarity(v.variant, n) >= 0.6)
     order by similarity(v.variant, n) desc limit 1;
    if best is not null then
      select * into g from public.district_groups where id = best;
      select name into ga from public.areas where id = g.area_id;
      out := out || jsonb_build_object('i', i, 'area', a.name, 'area_id', a.id, 'district', nm, 'group_id', g.id, 'group_name', g.name,
        'group_area', ga, 'score', round(sc::numeric, 2), 'status', 'near');
    else
      out := out || jsonb_build_object('i', i, 'area', a.name, 'area_id', a.id, 'district', nm, 'status', 'new');
    end if;
  end loop;
  return out;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- Import: apply
-- p_rows: [{"area": "...", "district": "...", "action": "create" | "assign" | "variant", "target": "<district id>"}]
--   create  a new district under the area (only if no district with that name or spelling exists)
--   assign  give an existing Unassigned district (target) the area
--   variant remember this spelling for an existing district (target), so it is not created again
-- ---------------------------------------------------------------------------------------------------------
create or replace function public.district_import_apply(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r jsonb; a public.areas%rowtype; nm text; n text; act text; tgt uuid; gid uuid; vid uuid;
  created uuid[] := '{}'; vars uuid[] := '{}'; assigned jsonb := '[]'::jsonb;
  c_new int := 0; c_assign int := 0; c_var int := 0; skipped int := 0; bid uuid; who text; tg public.district_groups%rowtype;
begin
  perform public.need_role(array['admin']);
  perform public.rate_check('district_import', 20, 60);
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'Nothing to import.'; end if;
  if jsonb_array_length(p_rows) > 1000 then raise exception 'Please import at most 1000 rows at a time.'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    act := r->>'action';
    nm := left(btrim(regexp_replace(coalesce(r->>'district', ''), '\s+', ' ', 'g')), 60);
    n := public.normalize_district(nm);
    select * into a from public.areas where lower(btrim(name)) = lower(btrim(coalesce(r->>'area', ''))) limit 1;
    if char_length(n) < 2 or a.id is null then skipped := skipped + 1; continue; end if;

    if act = 'create' then
      if public._district_match(nm) is not null then skipped := skipped + 1; continue; end if;
      insert into public.district_groups (name, area_id) values (nm, a.id)
        on conflict (lower(name)) do nothing returning id into gid;
      if gid is null then skipped := skipped + 1; continue; end if;
      insert into public.district_variants (group_id, variant) values (gid, n) on conflict (variant) do nothing;
      created := created || gid; c_new := c_new + 1;
    elsif act = 'assign' then
      tgt := nullif(r->>'target', '')::uuid;
      select * into tg from public.district_groups where id = tgt;
      if not found or tg.area_id is not null then skipped := skipped + 1; continue; end if;
      update public.district_groups set area_id = a.id where id = tgt;
      assigned := assigned || jsonb_build_object('id', tgt, 'area_id', a.id); c_assign := c_assign + 1;
    elsif act = 'variant' then
      tgt := nullif(r->>'target', '')::uuid;
      if not exists (select 1 from public.district_groups where id = tgt) then skipped := skipped + 1; continue; end if;
      vid := null;
      insert into public.district_variants (group_id, variant) values (tgt, n) on conflict (variant) do nothing returning id into vid;
      if vid is null then skipped := skipped + 1; continue; end if;
      vars := vars || vid; c_var := c_var + 1;
    else
      skipped := skipped + 1;
    end if;
  end loop;

  select coalesce(nullif(full_name, ''), email) into who from public.accounts where id = auth.uid();
  insert into public.district_import_batches (made_by, made_by_name, rows, created_ids, assigned, variant_ids)
  values (auth.uid(), who, c_new + c_assign + c_var, created, assigned, vars) returning id into bid;
  perform public.log_action('district.import', 'district', bid::text,
    jsonb_build_object('created', c_new, 'assigned', c_assign, 'spellings', c_var, 'skipped', skipped));
  return jsonb_build_object('batch', bid, 'created', c_new, 'assigned', c_assign, 'spellings', c_var, 'skipped', skipped);
end $$;

create or replace function public.district_import_history() returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  perform public.need_role(array['admin']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'made_at', b.made_at, 'by', b.made_by_name,
           'created', cardinality(b.created_ids), 'assigned', jsonb_array_length(b.assigned), 'spellings', cardinality(b.variant_ids),
           'undone', b.undone_at is not null) order by b.made_at desc)
         from (select * from public.district_import_batches order by made_at desc limit 10) b), '[]'::jsonb);
end $$;

-- Undo one import: new districts that still have nobody attached are removed, areas that were given are taken back,
-- spellings that were added are removed. Anything that has been used since stays, and the result says how many.
create or replace function public.district_import_undo(p_batch uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  b public.district_import_batches%rowtype; gid uuid; x jsonb; removed int := 0; kept int := 0; back int := 0;
begin
  perform public.need_role(array['admin']);
  select * into b from public.district_import_batches where id = p_batch for update;
  if not found then raise exception 'That import was not found.'; end if;
  if b.undone_at is not null then raise exception 'That import was already undone.'; end if;
  foreach gid in array b.created_ids loop
    begin
      if exists (select 1 from public.people where district_group_id = gid)
         or exists (select 1 from public.signup_entries where district_group_id = gid)
         or exists (select 1 from public.congregation_groups where district_group_id = gid) then
        kept := kept + 1;
      else
        delete from public.district_groups where id = gid;
        if found then removed := removed + 1; end if;
      end if;
    exception when foreign_key_violation then kept := kept + 1;
    end;
  end loop;
  for x in select * from jsonb_array_elements(b.assigned) loop
    update public.district_groups set area_id = null where id = (x->>'id')::uuid and area_id = (x->>'area_id')::uuid;
    if found then back := back + 1; end if;
  end loop;
  delete from public.district_variants where id = any (b.variant_ids);
  update public.district_import_batches set undone_at = now() where id = p_batch;
  perform public.log_action('district.import_undo', 'district', p_batch::text,
    jsonb_build_object('removed', removed, 'kept', kept, 'areas_taken_back', back));
  return jsonb_build_object('removed', removed, 'kept', kept, 'areas_taken_back', back);
end $$;

-- Delete a district only when nothing at all is attached to it.
create or replace function public.district_delete_empty(p_id uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare g public.district_groups%rowtype; ppl int; ent int; cg int;
begin
  perform public.need_role(array['admin']);
  select * into g from public.district_groups where id = p_id;
  if not found then raise exception 'That district was not found.'; end if;
  select count(*) into ppl from public.people where district_group_id = p_id;
  select count(*) into ent from public.signup_entries where district_group_id = p_id;
  select count(*) into cg from public.congregation_groups where district_group_id = p_id;
  if ppl + ent + cg > 0 then
    raise exception 'Not deleted: % people, % sign-up entries and % congregations are still attached. Move or merge them first.', ppl, ent, cg;
  end if;
  begin
    delete from public.district_groups where id = p_id;
  exception when foreign_key_violation then
    raise exception 'Not deleted: something is still attached to this district.';
  end;
  perform public.log_action('district.delete', 'district', p_id::text, jsonb_build_object('name', g.name));
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- The districts to choose from (only those that have an apostle area)
-- ---------------------------------------------------------------------------------------------------------
create or replace function public.district_options() returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if auth.uid() is null then raise exception 'Please sign in.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'area_id', a.id, 'area', a.name) order by a.sort, a.name, g.name)
                     from public.district_groups g join public.areas a on a.id = g.area_id where a.active), '[]'::jsonb);
end $$;

create or replace function public.signup_district_options(p_code text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare l public.signup_lists%rowtype; ip text;
begin
  ip := public._client_ip();
  if ip <> 'unknown' then perform public.rate_check_key('signup_districts_ip:' || ip, 120, 600); end if;
  l := public._signup_resolve(p_code);
  return coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'area_id', a.id, 'area', a.name) order by a.sort, a.name, g.name)
                     from public.district_groups g join public.areas a on a.id = g.area_id
                    where a.active and (cardinality(l.allowed_area_ids) = 0 or a.id = any (l.allowed_area_ids))), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- The district decides the area
-- ---------------------------------------------------------------------------------------------------------
create or replace function public._district_pick(p_name text, p_area uuid, p_public boolean, out o_name text, out o_area uuid)
language plpgsql stable security definer set search_path = public, extensions as $$
declare gid uuid; g public.district_groups%rowtype;
begin
  o_name := p_name; o_area := p_area;
  if p_name is null or btrim(p_name) = '' then return; end if;     -- the original function asks for it
  gid := public._district_match(p_name);
  if gid is null then raise exception 'Please search for your district and select it from the list.'; end if;
  select * into g from public.district_groups where id = gid;
  if g.area_id is null then
    if p_public then raise exception 'That district is not ready for sign-ups yet. Please ask the registrar to help you.'; end if;
    o_name := g.name; return;                                      -- staff may keep a district that has no area yet
  end if;
  o_name := g.name; o_area := g.area_id;
end $$;

do $$ begin
  if to_regprocedure('public._signup_submit_core(text, uuid, text, text, uuid, uuid, text, text, double precision, double precision, double precision, boolean)') is null then
    alter function public.signup_submit(text, uuid, text, text, uuid, uuid, text, text, double precision, double precision, double precision, boolean) rename to _signup_submit_core;
  end if;
  if to_regprocedure('public._signup_add_person_core(uuid, uuid, uuid, text, text, uuid, uuid, text, text, text, boolean, uuid)') is null then
    alter function public.signup_add_person(uuid, uuid, uuid, text, text, uuid, uuid, text, text, text, boolean, uuid) rename to _signup_add_person_core;
  end if;
  if to_regprocedure('public._signup_edit_entry_core(uuid, uuid, text, text, uuid, uuid, text, text, boolean)') is null then
    alter function public.signup_edit_entry(uuid, uuid, text, text, uuid, uuid, text, text, boolean) rename to _signup_edit_entry_core;
  end if;
end $$;

revoke all on function public._signup_submit_core(text, uuid, text, text, uuid, uuid, text, text, double precision, double precision, double precision, boolean) from public, anon, authenticated;
revoke all on function public._signup_add_person_core(uuid, uuid, uuid, text, text, uuid, uuid, text, text, text, boolean, uuid) from public, anon, authenticated;
revoke all on function public._signup_edit_entry_core(uuid, uuid, text, text, uuid, uuid, text, text, boolean) from public, anon, authenticated;

create or replace function public.signup_submit(
  p_code text, p_title_id uuid, p_title_specify text, p_full_name text, p_area_id uuid,
  p_voice_part_id uuid, p_district text, p_contact text,
  p_lat double precision default null, p_lng double precision default null,
  p_accuracy double precision default null, p_force boolean default false
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare dp record;
begin
  select * into dp from public._district_pick(p_district, p_area_id, true);
  return public._signup_submit_core(p_code, p_title_id, p_title_specify, p_full_name, dp.o_area, p_voice_part_id, dp.o_name, p_contact, p_lat, p_lng, p_accuracy, p_force);
end $$;

create or replace function public.signup_add_person(
  p_list uuid, p_person uuid,
  p_title_id uuid, p_title_specify text, p_full_name text, p_area_id uuid, p_voice_part_id uuid,
  p_district text, p_contact text, p_congregation text default null,
  p_force boolean default false, p_day uuid default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare dp record;
begin
  if p_person is null then
    select * into dp from public._district_pick(p_district, p_area_id, false);
    return public._signup_add_person_core(p_list, p_person, p_title_id, p_title_specify, p_full_name, dp.o_area, p_voice_part_id, dp.o_name, p_contact, p_congregation, p_force, p_day);
  end if;
  return public._signup_add_person_core(p_list, p_person, p_title_id, p_title_specify, p_full_name, p_area_id, p_voice_part_id, p_district, p_contact, p_congregation, p_force, p_day);
end $$;

create or replace function public.signup_edit_entry(
  p_id uuid, p_title_id uuid, p_title_specify text, p_full_name text, p_area_id uuid,
  p_voice_part_id uuid, p_district text, p_contact text, p_force boolean default false
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare dp record;
begin
  select * into dp from public._district_pick(p_district, p_area_id, false);
  return public._signup_edit_entry_core(p_id, p_title_id, p_title_specify, p_full_name, dp.o_area, p_voice_part_id, dp.o_name, p_contact, p_force);
end $$;

grant execute on function public.signup_submit(text, uuid, text, text, uuid, uuid, text, text, double precision, double precision, double precision, boolean) to authenticated;
grant execute on function public.signup_add_person(uuid, uuid, uuid, text, text, uuid, uuid, text, text, text, boolean, uuid) to authenticated;
grant execute on function public.signup_edit_entry(uuid, uuid, text, text, uuid, uuid, text, text, boolean) to authenticated;
grant execute on function public.district_import_preview(jsonb), public.district_import_apply(jsonb), public.district_import_history(),
  public.district_import_undo(uuid), public.district_delete_empty(uuid), public.district_options() to authenticated;
grant execute on function public.signup_district_options(text) to anon, authenticated;
