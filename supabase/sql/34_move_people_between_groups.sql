-- 34: move chosen people to another district or congregation (existing or new), and undo it.
--  * move_people_group(kind, people, to_id, new_name): admins only. A new name is used exactly as typed.
--    For districts the people's sign-up entries move with them.
--  * every move is remembered; people_moves_list / undo_people_move bring those people back to where they were.
-- Run after 33. Safe to run more than once.

create table if not exists public.people_moves (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('district', 'congregation')),
  to_id uuid not null,
  to_name text not null,
  people uuid[] not null default '{}',
  people_from uuid[] not null default '{}',     -- the group each person was in before (same order, null when none)
  entries uuid[] not null default '{}',
  entries_from uuid[] not null default '{}',
  moved_by uuid references auth.users(id) on delete set null,
  moved_by_name text,
  moved_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid references auth.users(id) on delete set null
);
alter table public.people_moves enable row level security;   -- no policies: only the functions below touch it

create or replace function public.move_people_group(p_kind text, p_people uuid[], p_to uuid, p_new_name text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare gid uuid; gname text; made boolean := false; nm text; who text; ids uuid[]; froms uuid[]; eids uuid[]; efroms uuid[]; k text;
begin
  perform public.need_role(array['admin']);
  if p_kind not in ('district', 'congregation') then raise exception 'Unknown kind.'; end if;
  if p_people is null or cardinality(p_people) = 0 then raise exception 'Choose at least one person.'; end if;
  if cardinality(p_people) > 5000 then raise exception 'Please move at most 5000 people at a time.'; end if;

  if p_to is not null then
    if p_kind = 'district' then select id, name into gid, gname from public.district_groups where id = p_to;
    else select id, name into gid, gname from public.congregation_groups where id = p_to; end if;
    if gid is null then raise exception 'That % no longer exists.', p_kind; end if;
  else
    nm := initcap(btrim(coalesce(p_new_name, '')));
    if char_length(nm) < 2 then raise exception 'Type the name of the new %.', p_kind; end if;
    if p_kind = 'district' then
      select id, name into gid, gname from public.district_groups where lower(name) = lower(nm);
      if gid is null then insert into public.district_groups (name) values (nm) returning id, name into gid, gname; made := true; end if;
      k := left(public.normalize_district(nm), 80);
      if char_length(k) >= 2 then insert into public.district_variants (group_id, variant) values (gid, k) on conflict (variant) do nothing; end if;
    else
      select id, name into gid, gname from public.congregation_groups where lower(name) = lower(nm);
      if gid is null then insert into public.congregation_groups (name) values (nm) returning id, name into gid, gname; made := true; end if;
      k := left(public.normalize_congregation(nm), 80);
      if char_length(k) >= 2 then insert into public.congregation_variants (group_id, variant) values (gid, k) on conflict (variant) do nothing; end if;
    end if;
  end if;

  select coalesce(nullif(full_name, ''), email) into who from public.accounts where id = auth.uid();

  if p_kind = 'district' then
    select array_agg(id), array_agg(district_group_id) into ids, froms from public.people
     where id = any (p_people) and district_group_id is distinct from gid;
    select array_agg(id), array_agg(district_group_id) into eids, efroms from public.signup_entries
     where person_id = any (coalesce(ids, '{}')) and district_group_id is distinct from gid;
    update public.people set district_group_id = gid, updated_at = now() where id = any (coalesce(ids, '{}'));
    update public.signup_entries set district_group_id = gid where id = any (coalesce(eids, '{}'));
  else
    select array_agg(id), array_agg(congregation_group_id) into ids, froms from public.people
     where id = any (p_people) and congregation_group_id is distinct from gid;
    update public.people set congregation_group_id = gid, updated_at = now() where id = any (coalesce(ids, '{}'));
  end if;

  if ids is not null then
    insert into public.people_moves (kind, to_id, to_name, people, people_from, entries, entries_from, moved_by, moved_by_name)
    values (p_kind, gid, gname, ids, froms, coalesce(eids, '{}'), coalesce(efroms, '{}'), auth.uid(), who);
    perform public.log_action(p_kind || '.move_people', p_kind, gid::text,
      jsonb_build_object('to', gname, 'people', cardinality(ids), 'created', made));
  end if;
  return jsonb_build_object('moved', coalesce(cardinality(ids), 0), 'to_id', gid, 'to_name', gname, 'created', made);
end $$;

create or replace function public.people_moves_list(p_kind text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.need_role(array['admin']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'to_name', m.to_name, 'people', cardinality(m.people),
            'moved_at', m.moved_at, 'by', m.moved_by_name,
            'names', (select coalesce(jsonb_agg(p.full_name order by p.full_name), '[]'::jsonb)
                        from (select full_name from public.people where id = any (m.people) order by full_name limit 4) p))
          order by m.moved_at desc)
    from (select * from public.people_moves where kind = p_kind and undone_at is null order by moved_at desc limit 50) m), '[]'::jsonb);
end $$;

create or replace function public.undo_people_move(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare m public.people_moves%rowtype; i int; back int := 0; skipped int := 0; ok boolean;
begin
  perform public.need_role(array['admin']);
  select * into m from public.people_moves where id = p_id for update;
  if not found then raise exception 'That move was not found.'; end if;
  if m.undone_at is not null then raise exception 'That move was already undone.'; end if;

  for i in 1 .. cardinality(m.people) loop
    -- only people who are still where the move put them go back; a missing old group means "no group"
    if m.kind = 'district' then
      ok := exists (select 1 from public.people where id = m.people[i] and district_group_id = m.to_id);
      if ok then
        update public.people set district_group_id = case when exists (select 1 from public.district_groups where id = m.people_from[i]) then m.people_from[i] end, updated_at = now() where id = m.people[i];
        back := back + 1;
      else skipped := skipped + 1; end if;
    else
      ok := exists (select 1 from public.people where id = m.people[i] and congregation_group_id = m.to_id);
      if ok then
        update public.people set congregation_group_id = case when exists (select 1 from public.congregation_groups where id = m.people_from[i]) then m.people_from[i] end, updated_at = now() where id = m.people[i];
        back := back + 1;
      else skipped := skipped + 1; end if;
    end if;
  end loop;
  if m.kind = 'district' then
    for i in 1 .. cardinality(m.entries) loop
      update public.signup_entries set district_group_id = case when exists (select 1 from public.district_groups where id = m.entries_from[i]) then m.entries_from[i] end
       where id = m.entries[i] and district_group_id = m.to_id;
    end loop;
  end if;

  update public.people_moves set undone_at = now(), undone_by = auth.uid() where id = m.id;
  perform public.log_action(m.kind || '.unmove_people', m.kind, m.to_id::text, jsonb_build_object('from', m.to_name, 'people', back, 'skipped', skipped));
  return jsonb_build_object('people', back, 'skipped', skipped);
end $$;

grant execute on function public.move_people_group(text, uuid[], uuid, text), public.people_moves_list(text), public.undo_people_move(uuid) to authenticated;
