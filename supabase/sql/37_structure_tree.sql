-- 37: the structure tree: Apostle Area > District > Congregation.
--  * A district has one parent area, a congregation has one parent district (a strict tree).
--    No parent means "Unassigned". Nothing is ever placed without an admin deciding.
--  * structure_suggestions: for each unassigned district or congregation, counts where its people already
--    say they belong and suggests the most common parent, with the evidence.
--  * structure_set_parent / structure_leave: place a group under a parent, or leave it unassigned.
--    A "left" decision is remembered and not asked again until the group has at least doubled in size.
--  * Every placement and move is stamped (old parent, new parent, who, when) and can be undone while the
--    group still sits where that move put it.
--  * Past attendance keeps the area and district it was saved with (the snapshot); sign-up entries keep the
--    district they were made with. Moving a group only changes the live tree and what is saved from now on.
--  * structure_mismatches / structure_align: people whose own area (or district) differs from the tree can be
--    updated to match in one tap, with undo. Nothing warns people or changes them by itself.
-- Run after 36. Safe to run more than once.

alter table public.district_groups add column if not exists area_id uuid references public.areas(id) on delete set null;
alter table public.congregation_groups add column if not exists district_group_id uuid references public.district_groups(id) on delete set null;
create index if not exists district_groups_area on public.district_groups (area_id);
create index if not exists congregation_groups_district on public.congregation_groups (district_group_id);

create table if not exists public.structure_moves (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('district', 'congregation')),
  child_id uuid not null,
  child_name text not null,
  from_id uuid,
  from_name text,
  to_id uuid,
  to_name text,
  source text not null default 'manual' check (source in ('manual', 'suggestion')),
  moved_by uuid references auth.users(id) on delete set null,
  moved_by_name text,
  moved_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid references auth.users(id) on delete set null
);
alter table public.structure_moves enable row level security;   -- no policies: only the functions below touch it
create index if not exists structure_moves_child on public.structure_moves (kind, child_id, moved_at desc);

create table if not exists public.structure_left (
  kind text not null check (kind in ('district', 'congregation')),
  child_id uuid not null,
  people_at int not null default 0,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz not null default now(),
  primary key (kind, child_id)
);
alter table public.structure_left enable row level security;

create table if not exists public.structure_aligns (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('district', 'congregation')),
  child_id uuid not null,
  child_name text not null,
  field text not null check (field in ('area', 'district')),
  to_id uuid not null,
  to_name text not null,
  people uuid[] not null default '{}',
  people_from uuid[] not null default '{}',
  moved_by uuid references auth.users(id) on delete set null,
  moved_by_name text,
  moved_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid references auth.users(id) on delete set null
);
alter table public.structure_aligns enable row level security;

-- Merging keeps the tree whole: children move to the group that remains, and it adopts the parent when it had none.
create or replace function public.merge_districts(p_from uuid, p_to uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare f public.district_groups%rowtype; t public.district_groups%rowtype; who text;
begin
  perform public.need_role(array['admin']);
  if p_from = p_to then raise exception 'Choose two different districts.'; end if;
  select * into f from public.district_groups where id = p_from;
  select * into t from public.district_groups where id = p_to;
  if f.id is null or t.id is null then raise exception 'District not found.'; end if;
  select coalesce(nullif(full_name, ''), email) into who from public.accounts where id = auth.uid();
  insert into public.group_merges (kind, from_name, to_id, to_name, variants, people, entries, merged_by, merged_by_name)
  values ('district', f.name, p_to, t.name,
          array(select variant from public.district_variants where group_id = p_from),
          array(select id from public.people where district_group_id = p_from),
          array(select id from public.signup_entries where district_group_id = p_from),
          auth.uid(), who);
  update public.district_variants set group_id = p_to where group_id = p_from;
  update public.people set district_group_id = p_to where district_group_id = p_from;
  update public.signup_entries set district_group_id = p_to where district_group_id = p_from;
  update public.congregation_groups set district_group_id = p_to where district_group_id = p_from;
  if t.area_id is null and f.area_id is not null then
    update public.district_groups set area_id = f.area_id where id = p_to;
  end if;
  delete from public.district_groups where id = p_from;
  perform public.log_action('district.merge', 'district', p_to::text,
    jsonb_build_object('merged', f.name, 'into', t.name));
end $$;

create or replace function public.merge_congregations(p_from uuid, p_to uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare f public.congregation_groups%rowtype; t public.congregation_groups%rowtype; who text;
begin
  perform public.need_role(array['admin']);
  if p_from = p_to then raise exception 'Choose two different congregations.'; end if;
  select * into f from public.congregation_groups where id = p_from;
  select * into t from public.congregation_groups where id = p_to;
  if f.id is null or t.id is null then raise exception 'Congregation not found.'; end if;
  select coalesce(nullif(full_name, ''), email) into who from public.accounts where id = auth.uid();
  insert into public.group_merges (kind, from_name, to_id, to_name, variants, people, merged_by, merged_by_name)
  values ('congregation', f.name, p_to, t.name,
          array(select variant from public.congregation_variants where group_id = p_from),
          array(select id from public.people where congregation_group_id = p_from),
          auth.uid(), who);
  update public.congregation_variants set group_id = p_to where group_id = p_from;
  update public.people set congregation_group_id = p_to where congregation_group_id = p_from;
  if t.district_group_id is null and f.district_group_id is not null then
    update public.congregation_groups set district_group_id = f.district_group_id where id = p_to;
  end if;
  delete from public.congregation_groups where id = p_from;
  perform public.log_action('congregation.merge', 'congregation', p_to::text, jsonb_build_object('merged', f.name, 'into', t.name));
end $$;

-- The whole tree with people counts. "mismatch" counts people whose own area (or district) differs from the tree.
create or replace function public.structure_tree() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.need_role(array['admin']);
  return (
    with cong as (
      select g.id, g.name, g.district_group_id as parent,
             (select count(*) from public.people p where p.merged_into is null and p.congregation_group_id = g.id) as people,
             (select count(*) from public.people p where p.merged_into is null and p.congregation_group_id = g.id
                 and g.district_group_id is not null and p.district_group_id is not null and p.district_group_id <> g.district_group_id) as mismatch
        from public.congregation_groups g
    ), dist as (
      select g.id, g.name, g.area_id as parent,
             (select count(*) from public.people p where p.merged_into is null and p.district_group_id = g.id) as people,
             (select count(*) from public.people p where p.merged_into is null and p.district_group_id = g.id
                 and g.area_id is not null and p.area_id is not null and p.area_id <> g.area_id) as mismatch
        from public.district_groups g
    ), dj as (
      select d.*, coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'people', c.people, 'mismatch', c.mismatch) order by lower(c.name))
                              from cong c where c.parent = d.id), '[]'::jsonb) as congs
        from dist d
    )
    select jsonb_build_object(
      'areas', coalesce((select jsonb_agg(jsonb_build_object(
            'id', a.id, 'name', a.name,
            'people', coalesce((select sum(dj.people) from dj where dj.parent = a.id), 0),
            'mismatch', coalesce((select sum(dj.mismatch) from dj where dj.parent = a.id), 0),
            'districts', coalesce((select jsonb_agg(jsonb_build_object('id', dj.id, 'name', dj.name, 'people', dj.people, 'mismatch', dj.mismatch, 'congregations', dj.congs) order by lower(dj.name))
                                     from dj where dj.parent = a.id), '[]'::jsonb))
          order by a.sort, a.name)
          from public.areas a where a.active or exists (select 1 from dj where dj.parent = a.id)), '[]'::jsonb),
      'unassigned_districts', coalesce((select jsonb_agg(jsonb_build_object('id', dj.id, 'name', dj.name, 'people', dj.people, 'mismatch', dj.mismatch, 'congregations', dj.congs) order by lower(dj.name))
                                          from dj where dj.parent is null), '[]'::jsonb),
      'unassigned_congregations', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'people', c.people, 'mismatch', c.mismatch) order by lower(c.name))
                                              from cong c where c.parent is null), '[]'::jsonb)
    )
  );
end $$;

-- Groups still without a parent, each with where its people say they belong (top three, with counts)
create or replace function public.structure_suggestions() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.need_role(array['admin']);
  return coalesce((select jsonb_agg(s.x order by s.x->>'kind' desc, lower(s.x->>'name')) from (
    select jsonb_build_object('kind', 'district', 'id', g.id, 'name', g.name,
      'people', (select count(*) from public.people p where p.merged_into is null and p.district_group_id = g.id),
      'counted', (select count(*) from public.people p where p.merged_into is null and p.district_group_id = g.id and p.area_id is not null),
      'candidates', coalesce((select jsonb_agg(jsonb_build_object('id', c.parent, 'name', a.name, 'n', c.n) order by c.n desc, a.name)
                                from (select p.area_id as parent, count(*) as n from public.people p
                                       where p.merged_into is null and p.district_group_id = g.id and p.area_id is not null
                                       group by p.area_id order by count(*) desc, p.area_id limit 3) c
                                join public.areas a on a.id = c.parent), '[]'::jsonb)) as x
      from public.district_groups g
     where g.area_id is null
       and not exists (select 1 from public.structure_left l where l.kind = 'district' and l.child_id = g.id
                        and (select count(*) from public.people p where p.merged_into is null and p.district_group_id = g.id) < greatest(l.people_at * 2, l.people_at + 5))
    union all
    select jsonb_build_object('kind', 'congregation', 'id', g.id, 'name', g.name,
      'people', (select count(*) from public.people p where p.merged_into is null and p.congregation_group_id = g.id),
      'counted', (select count(*) from public.people p where p.merged_into is null and p.congregation_group_id = g.id and p.district_group_id is not null),
      'candidates', coalesce((select jsonb_agg(jsonb_build_object('id', c.parent, 'name', d.name, 'n', c.n) order by c.n desc, d.name)
                                from (select p.district_group_id as parent, count(*) as n from public.people p
                                       where p.merged_into is null and p.congregation_group_id = g.id and p.district_group_id is not null
                                       group by p.district_group_id order by count(*) desc, p.district_group_id limit 3) c
                                join public.district_groups d on d.id = c.parent), '[]'::jsonb)) as x
      from public.congregation_groups g
     where g.district_group_id is null
       and not exists (select 1 from public.structure_left l where l.kind = 'congregation' and l.child_id = g.id
                        and (select count(*) from public.people p where p.merged_into is null and p.congregation_group_id = g.id) < greatest(l.people_at * 2, l.people_at + 5))
  ) s), '[]'::jsonb);
end $$;

-- Place a district under an area, or a congregation under a district. A null parent makes it unassigned.
create or replace function public.structure_set_parent(p_kind text, p_child uuid, p_parent uuid, p_source text default 'manual')
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare cname text; oldp uuid; oldn text; newn text; who text; off int := 0;
begin
  perform public.need_role(array['admin']);
  if p_kind not in ('district', 'congregation') then raise exception 'Unknown kind.'; end if;
  if p_source is null or p_source not in ('manual', 'suggestion') then p_source := 'manual'; end if;

  if p_kind = 'district' then
    select name, area_id into cname, oldp from public.district_groups where id = p_child;
    if cname is null then raise exception 'That district no longer exists.'; end if;
    if p_parent is not null then
      select name into newn from public.areas where id = p_parent;
      if newn is null then raise exception 'That area no longer exists.'; end if;
    end if;
    if oldp is not null then select name into oldn from public.areas where id = oldp; end if;
  else
    select name, district_group_id into cname, oldp from public.congregation_groups where id = p_child;
    if cname is null then raise exception 'That congregation no longer exists.'; end if;
    if p_parent is not null then
      select name into newn from public.district_groups where id = p_parent;
      if newn is null then raise exception 'That district no longer exists.'; end if;
    end if;
    if oldp is not null then select name into oldn from public.district_groups where id = oldp; end if;
  end if;

  if oldp is not distinct from p_parent then
    delete from public.structure_left where kind = p_kind and child_id = p_child;
    return jsonb_build_object('changed', false, 'mismatch', 0, 'parent_name', newn);
  end if;

  if p_kind = 'district' then update public.district_groups set area_id = p_parent where id = p_child;
  else update public.congregation_groups set district_group_id = p_parent where id = p_child; end if;

  select coalesce(nullif(full_name, ''), email) into who from public.accounts where id = auth.uid();
  insert into public.structure_moves (kind, child_id, child_name, from_id, from_name, to_id, to_name, source, moved_by, moved_by_name)
  values (p_kind, p_child, cname, oldp, oldn, p_parent, newn, p_source, auth.uid(), who);
  delete from public.structure_left where kind = p_kind and child_id = p_child;

  if p_parent is not null then
    if p_kind = 'district' then
      select count(*) into off from public.people where merged_into is null and district_group_id = p_child and area_id is not null and area_id <> p_parent;
    else
      select count(*) into off from public.people where merged_into is null and congregation_group_id = p_child and district_group_id is not null and district_group_id <> p_parent;
    end if;
  end if;
  perform public.log_action('structure.set_parent', p_kind, p_child::text,
    jsonb_build_object('name', cname, 'from', oldn, 'to', newn, 'source', p_source));
  return jsonb_build_object('changed', true, 'mismatch', off, 'parent_name', newn);
end $$;

-- "Leave it unassigned": remembered, and not asked again until the group has at least doubled
create or replace function public.structure_leave(p_kind text, p_child uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare n int;
begin
  perform public.need_role(array['admin']);
  if p_kind not in ('district', 'congregation') then raise exception 'Unknown kind.'; end if;
  if p_kind = 'district' then
    select count(*) into n from public.people where merged_into is null and district_group_id = p_child;
  else
    select count(*) into n from public.people where merged_into is null and congregation_group_id = p_child;
  end if;
  insert into public.structure_left (kind, child_id, people_at, decided_by) values (p_kind, p_child, n, auth.uid())
  on conflict (kind, child_id) do update set people_at = excluded.people_at, decided_by = excluded.decided_by, decided_at = now();
end $$;

-- Every placement, move and "update to match", newest first, while it can still be undone
create or replace function public.structure_history() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.need_role(array['admin']);
  return coalesce((select jsonb_agg(h.x order by h.x->>'at' desc) from (
    (select jsonb_build_object('type', 'move', 'id', m.id, 'kind', m.kind, 'child_name', m.child_name,
        'from_name', m.from_name, 'to_name', m.to_name, 'source', m.source, 'at', m.moved_at, 'by', m.moved_by_name,
        'can_undo', case when m.kind = 'district'
              then exists (select 1 from public.district_groups g where g.id = m.child_id and g.area_id is not distinct from m.to_id)
              else exists (select 1 from public.congregation_groups g where g.id = m.child_id and g.district_group_id is not distinct from m.to_id) end) as x
       from public.structure_moves m where m.undone_at is null order by m.moved_at desc limit 100)
    union all
    (select jsonb_build_object('type', 'align', 'id', a.id, 'kind', a.kind, 'child_name', a.child_name,
        'to_name', a.to_name, 'field', a.field, 'people', cardinality(a.people), 'at', a.moved_at, 'by', a.moved_by_name,
        'can_undo', true) as x
       from public.structure_aligns a where a.undone_at is null order by a.moved_at desc limit 50)
  ) h), '[]'::jsonb);
end $$;

create or replace function public.undo_structure_move(p_id uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare m public.structure_moves%rowtype; cur uuid;
begin
  perform public.need_role(array['admin']);
  select * into m from public.structure_moves where id = p_id for update;
  if not found then raise exception 'That change was not found.'; end if;
  if m.undone_at is not null then raise exception 'That change was already undone.'; end if;
  if m.kind = 'district' then
    select area_id into cur from public.district_groups where id = m.child_id;
    if not found then raise exception 'That district no longer exists.'; end if;
    if cur is distinct from m.to_id then raise exception 'It has been moved again since, so this cannot be undone.'; end if;
    if m.from_id is not null and not exists (select 1 from public.areas where id = m.from_id) then raise exception 'The earlier area no longer exists.'; end if;
    update public.district_groups set area_id = m.from_id where id = m.child_id;
  else
    select district_group_id into cur from public.congregation_groups where id = m.child_id;
    if not found then raise exception 'That congregation no longer exists.'; end if;
    if cur is distinct from m.to_id then raise exception 'It has been moved again since, so this cannot be undone.'; end if;
    if m.from_id is not null and not exists (select 1 from public.district_groups where id = m.from_id) then raise exception 'The earlier district no longer exists.'; end if;
    update public.congregation_groups set district_group_id = m.from_id where id = m.child_id;
  end if;
  update public.structure_moves set undone_at = now(), undone_by = auth.uid() where id = m.id;
  perform public.log_action('structure.undo_move', m.kind, m.child_id::text, jsonb_build_object('name', m.child_name, 'back_to', m.from_name));
end $$;

-- Groups whose people say something different from the tree
create or replace function public.structure_mismatches() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.need_role(array['admin']);
  return coalesce((select jsonb_agg(s.x order by s.x->>'kind' desc, lower(s.x->>'name')) from (
    select x from (
      select jsonb_build_object('kind', 'district', 'id', g.id, 'name', g.name, 'parent_name', a.name, 'field', 'area',
        'count', (select count(*) from public.people p where p.merged_into is null and p.district_group_id = g.id and p.area_id is not null and p.area_id <> g.area_id),
        'sample', (select coalesce(jsonb_agg(jsonb_build_object('name', q.full_name, 'now', q.nm)), '[]'::jsonb)
                     from (select p.full_name, ar.name as nm from public.people p join public.areas ar on ar.id = p.area_id
                            where p.merged_into is null and p.district_group_id = g.id and p.area_id <> g.area_id order by p.full_name limit 6) q)) as x
        from public.district_groups g join public.areas a on a.id = g.area_id
      union all
      select jsonb_build_object('kind', 'congregation', 'id', g.id, 'name', g.name, 'parent_name', d.name, 'field', 'district',
        'count', (select count(*) from public.people p where p.merged_into is null and p.congregation_group_id = g.id and p.district_group_id is not null and p.district_group_id <> g.district_group_id),
        'sample', (select coalesce(jsonb_agg(jsonb_build_object('name', q.full_name, 'now', q.nm)), '[]'::jsonb)
                     from (select p.full_name, dd.name as nm from public.people p join public.district_groups dd on dd.id = p.district_group_id
                            where p.merged_into is null and p.congregation_group_id = g.id and p.district_group_id <> g.district_group_id order by p.full_name limit 6) q)) as x
        from public.congregation_groups g join public.district_groups d on d.id = g.district_group_id
    ) u where (u.x->>'count')::int > 0
  ) s), '[]'::jsonb);
end $$;

-- One tap: set the area (for a district's people) or the district (for a congregation's people) to what the tree says
create or replace function public.structure_align(p_kind text, p_child uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare cname text; tid uuid; tname text; who text; ids uuid[]; froms uuid[];
begin
  perform public.need_role(array['admin']);
  if p_kind = 'district' then
    select name, area_id into cname, tid from public.district_groups where id = p_child;
    if cname is null then raise exception 'That district no longer exists.'; end if;
    if tid is null then raise exception 'This district is not under an area yet.'; end if;
    select name into tname from public.areas where id = tid;
    select array_agg(id), array_agg(area_id) into ids, froms from public.people
     where merged_into is null and district_group_id = p_child and area_id is not null and area_id <> tid;
    update public.people set area_id = tid, updated_at = now() where id = any (coalesce(ids, '{}'));
  elsif p_kind = 'congregation' then
    select name, district_group_id into cname, tid from public.congregation_groups where id = p_child;
    if cname is null then raise exception 'That congregation no longer exists.'; end if;
    if tid is null then raise exception 'This congregation is not under a district yet.'; end if;
    select name into tname from public.district_groups where id = tid;
    select array_agg(id), array_agg(district_group_id) into ids, froms from public.people
     where merged_into is null and congregation_group_id = p_child and district_group_id is not null and district_group_id <> tid;
    update public.people set district_group_id = tid, updated_at = now() where id = any (coalesce(ids, '{}'));
  else
    raise exception 'Unknown kind.';
  end if;
  if ids is null then return jsonb_build_object('updated', 0); end if;
  select coalesce(nullif(full_name, ''), email) into who from public.accounts where id = auth.uid();
  insert into public.structure_aligns (kind, child_id, child_name, field, to_id, to_name, people, people_from, moved_by, moved_by_name)
  values (p_kind, p_child, cname, case when p_kind = 'district' then 'area' else 'district' end, tid, tname, ids, froms, auth.uid(), who);
  perform public.log_action('structure.align_people', p_kind, p_child::text, jsonb_build_object('name', cname, 'to', tname, 'people', cardinality(ids)));
  return jsonb_build_object('updated', cardinality(ids));
end $$;

create or replace function public.undo_structure_align(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a public.structure_aligns%rowtype; i int; back int := 0; skipped int := 0; rc int;
begin
  perform public.need_role(array['admin']);
  select * into a from public.structure_aligns where id = p_id for update;
  if not found then raise exception 'That change was not found.'; end if;
  if a.undone_at is not null then raise exception 'That change was already undone.'; end if;
  for i in 1 .. cardinality(a.people) loop
    if a.field = 'area' then
      update public.people set area_id = a.people_from[i], updated_at = now() where id = a.people[i] and area_id = a.to_id;
    else
      update public.people set district_group_id = a.people_from[i], updated_at = now() where id = a.people[i] and district_group_id = a.to_id;
    end if;
    get diagnostics rc = row_count;
    if rc > 0 then back := back + 1; else skipped := skipped + 1; end if;
  end loop;
  update public.structure_aligns set undone_at = now(), undone_by = auth.uid() where id = a.id;
  perform public.log_action('structure.unalign_people', a.kind, a.child_id::text, jsonb_build_object('name', a.child_name, 'people', back, 'skipped', skipped));
  return jsonb_build_object('people', back, 'skipped', skipped);
end $$;

-- A light map of the tree, for badges on people records (admins and managers)
create or replace function public.structure_links() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.need_role(array['admin', 'manager']);
  return jsonb_build_object(
    'districts', coalesce((select jsonb_object_agg(g.id::text, to_jsonb(g.area_id)) from public.district_groups g where g.area_id is not null), '{}'::jsonb),
    'congregations', coalesce((select jsonb_object_agg(g.id::text, to_jsonb(g.district_group_id)) from public.congregation_groups g where g.district_group_id is not null), '{}'::jsonb));
end $$;

grant execute on function public.structure_tree(), public.structure_suggestions(),
  public.structure_set_parent(text, uuid, uuid, text), public.structure_leave(text, uuid),
  public.structure_history(), public.undo_structure_move(uuid), public.structure_mismatches(),
  public.structure_align(text, uuid), public.undo_structure_align(uuid), public.structure_links() to authenticated;
