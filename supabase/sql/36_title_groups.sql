-- Titles that people type in their own words ("Deacon", "deacon", "Dcn.") are grouped like districts are:
-- similar spellings count as one title, an admin can rename a group, merge two groups, move people between them,
-- and every merge or move can be undone. A person's written title (people.title_specify and
-- signup_entries.title_specify) is always saved as the group's name, so every screen and export shows it the same way.
-- Run AFTER 35_analytics_filters_and_people_export.sql. Safe to run again.

create table if not exists public.title_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) >= 2),
  created_at timestamptz not null default now()
);
create unique index if not exists title_groups_name_key on public.title_groups (lower(name));
create table if not exists public.title_variants (
  variant text primary key,
  group_id uuid not null references public.title_groups(id) on delete cascade
);
create index if not exists title_variants_group on public.title_variants (group_id);

create table if not exists public.title_merges (
  id uuid primary key default gen_random_uuid(),
  from_name text not null,
  to_id uuid not null,
  to_name text not null,
  variants text[] not null default '{}',
  people uuid[] not null default '{}',
  entries uuid[] not null default '{}',
  merged_by uuid references auth.users(id) on delete set null,
  merged_by_name text,
  merged_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid references auth.users(id) on delete set null
);
create table if not exists public.title_moves (
  id uuid primary key default gen_random_uuid(),
  to_id uuid not null,
  to_name text not null,
  people uuid[] not null default '{}',
  people_from text[] not null default '{}',      -- the written title each person had before (same order)
  entries uuid[] not null default '{}',
  entries_from text[] not null default '{}',
  moved_by uuid references auth.users(id) on delete set null,
  moved_by_name text,
  moved_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid references auth.users(id) on delete set null
);
alter table public.title_groups enable row level security;     -- no policies: only the functions below touch these
alter table public.title_variants enable row level security;
alter table public.title_merges enable row level security;
alter table public.title_moves enable row level security;

create or replace function public.normalize_title(p text) returns text language sql immutable as $$
  select btrim(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', ' ', 'g'))
$$;
create or replace function public.title_words(p text) returns text language sql immutable as $$
  select coalesce(string_agg(w, ' ' order by w), '') from unnest(string_to_array(btrim(coalesce(p, '')), ' ')) w
$$;

-- The group a typed title belongs to (a typing slip or the same words in another order), or a new group. Returns its name.
create or replace function public.resolve_title(p_raw text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare raw text := left(btrim(coalesce(p_raw, '')), 60); k text; gid uuid; gname text; tol int;
begin
  k := left(public.normalize_title(raw), 80);
  if char_length(k) < 2 then return nullif(raw, ''); end if;
  select g.id into gid from public.title_variants v join public.title_groups g on g.id = v.group_id where v.variant = k;
  if gid is null then
    tol := case when char_length(k) < 4 then 0 when char_length(k) < 9 then 1 else 2 end;
    select g.id into gid
      from public.title_variants v join public.title_groups g on g.id = v.group_id
     where levenshtein(v.variant, k) <= tol or public.title_words(v.variant) = public.title_words(k)
     order by levenshtein(v.variant, k), g.name limit 1;
  end if;
  if gid is null then
    -- the first spelling becomes the name; plain lower case or ALL CAPS longer than an acronym is tidied to Capitals
    gname := case when raw = upper(raw) and char_length(raw) <= 4 then raw
                  when raw = lower(raw) or raw = upper(raw) then initcap(raw) else raw end;
    select id into gid from public.title_groups where lower(name) = lower(gname);
    if gid is null then insert into public.title_groups (name) values (gname) returning id into gid; end if;
  end if;
  insert into public.title_variants (variant, group_id) values (k, gid) on conflict (variant) do nothing;
  return (select name from public.title_groups where id = gid);
end $$;

-- Every place that saves a person or a sign-up goes through here, so the written title is always the group's name.
create or replace function public._clean_specify(p_title uuid, p_specify text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare t public.titles%rowtype;
begin
  if p_title is null then return null; end if;     -- a title is optional
  select * into t from public.titles where id = p_title and active;
  if not found then raise exception 'Please choose a title.'; end if;
  if t.needs_specify then
    if p_specify is null or char_length(btrim(p_specify)) < 2 then
      raise exception 'Please specify (for example Evangelist).';
    end if;
    return public.resolve_title(p_specify);
  end if;
  return null;
end $$;

-- One-time (and safe to repeat): build the groups from what is already written, most common spelling first,
-- then rewrite only the records whose written title is not yet the group's name.
do $$
declare r record;
begin
  for r in select txt from (
             select btrim(title_specify) txt, count(*) n from public.people where title_specify is not null and btrim(title_specify) <> '' group by 1
             union all
             select btrim(title_specify), count(*) from public.signup_entries where title_specify is not null and btrim(title_specify) <> '' group by 1) x
           group by txt order by sum(n) desc, txt loop
    perform public.resolve_title(r.txt);
  end loop;
  update public.people set title_specify = public.resolve_title(title_specify)
   where title_specify is not null and btrim(title_specify) <> '' and title_specify is distinct from public.resolve_title(title_specify);
  update public.signup_entries set title_specify = public.resolve_title(title_specify)
   where title_specify is not null and btrim(title_specify) <> '' and title_specify is distinct from public.resolve_title(title_specify);
end $$;

create or replace function public.title_groups_list() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.need_role(array['admin']);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', g.id, 'name', g.name,
      'people', (select count(*) from public.people p where p.merged_into is null and lower(btrim(p.title_specify)) = lower(g.name)),
      'entries', (select count(*) from public.signup_entries e where not e.removed and lower(btrim(e.title_specify)) = lower(g.name)),
      'variants', (select coalesce(jsonb_agg(v.variant order by v.variant), '[]'::jsonb) from public.title_variants v where v.group_id = g.id))
      order by g.name)
    from public.title_groups g), '[]'::jsonb);
end $$;

create or replace function public.rename_title_group(p_id uuid, p_name text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare g public.title_groups%rowtype; nm text := left(btrim(coalesce(p_name, '')), 60); k text;
begin
  perform public.need_role(array['admin']);
  select * into g from public.title_groups where id = p_id;
  if g.id is null then raise exception 'Title not found.'; end if;
  if char_length(nm) < 2 then raise exception 'Please type a name.'; end if;
  if exists (select 1 from public.title_groups where lower(name) = lower(nm) and id <> p_id) then
    raise exception 'A title called "%" already exists. Merge into it instead.', nm; end if;
  update public.people set title_specify = nm, updated_at = now() where lower(btrim(title_specify)) = lower(g.name) and title_specify is distinct from nm;
  update public.signup_entries set title_specify = nm where lower(btrim(title_specify)) = lower(g.name) and title_specify is distinct from nm;
  update public.title_groups set name = nm where id = p_id;
  k := left(public.normalize_title(nm), 80);
  if char_length(k) >= 2 then insert into public.title_variants (variant, group_id) values (k, p_id) on conflict (variant) do nothing; end if;
  perform public.log_action('title.rename', 'title', p_id::text, jsonb_build_object('from', g.name, 'to', nm));
end $$;

create or replace function public.merge_title_groups(p_from uuid, p_to uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare f public.title_groups%rowtype; t public.title_groups%rowtype; who text;
begin
  perform public.need_role(array['admin']);
  if p_from = p_to then raise exception 'Choose two different titles.'; end if;
  select * into f from public.title_groups where id = p_from;
  select * into t from public.title_groups where id = p_to;
  if f.id is null or t.id is null then raise exception 'Title not found.'; end if;
  select coalesce(nullif(full_name, ''), email) into who from public.accounts where id = auth.uid();
  insert into public.title_merges (from_name, to_id, to_name, variants, people, entries, merged_by, merged_by_name)
  values (f.name, p_to, t.name,
          array(select variant from public.title_variants where group_id = p_from),
          array(select id from public.people where lower(btrim(title_specify)) = lower(f.name)),
          array(select id from public.signup_entries where lower(btrim(title_specify)) = lower(f.name)),
          auth.uid(), who);
  update public.title_variants set group_id = p_to where group_id = p_from;
  update public.people set title_specify = t.name, updated_at = now() where lower(btrim(title_specify)) = lower(f.name);
  update public.signup_entries set title_specify = t.name where lower(btrim(title_specify)) = lower(f.name);
  delete from public.title_groups where id = p_from;
  perform public.log_action('title.merge', 'title', p_to::text, jsonb_build_object('merged', f.name, 'into', t.name));
end $$;

create or replace function public.title_merges_list() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.need_role(array['admin']);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', m.id, 'from_name', m.from_name, 'to_name', m.to_name, 'merged_at', m.merged_at, 'by', m.merged_by_name,
      'people', cardinality(m.people), 'entries', cardinality(m.entries), 'variants', to_jsonb(m.variants),
      'target_exists', exists (select 1 from public.title_groups g where g.id = m.to_id),
      'name_free', not exists (select 1 from public.title_groups g where lower(g.name) = lower(m.from_name)))
      order by m.merged_at desc)
    from (select * from public.title_merges where undone_at is null order by merged_at desc limit 100) m), '[]'::jsonb);
end $$;

create or replace function public.undo_title_merge(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare m public.title_merges%rowtype; gid uuid; np int := 0; ne int := 0;
begin
  perform public.need_role(array['admin']);
  select * into m from public.title_merges where id = p_id for update;
  if not found then raise exception 'That merge was not found.'; end if;
  if m.undone_at is not null then raise exception 'That merge was already undone.'; end if;
  if not exists (select 1 from public.title_groups where id = m.to_id) then
    raise exception 'The title it was merged into (%) no longer exists, so this cannot be undone.', m.to_name; end if;
  if exists (select 1 from public.title_groups where lower(name) = lower(m.from_name)) then
    raise exception 'A title called "%" already exists. Rename or merge it first.', m.from_name; end if;
  insert into public.title_groups (name) values (m.from_name) returning id into gid;
  update public.title_variants set group_id = gid where group_id = m.to_id and variant = any (m.variants);
  update public.people set title_specify = m.from_name, updated_at = now() where id = any (m.people) and lower(btrim(title_specify)) = lower(m.to_name);
  get diagnostics np = row_count;
  update public.signup_entries set title_specify = m.from_name where id = any (m.entries) and lower(btrim(title_specify)) = lower(m.to_name);
  get diagnostics ne = row_count;
  update public.title_merges set undone_at = now(), undone_by = auth.uid() where id = m.id;
  perform public.log_action('title.unmerge', 'title', gid::text, jsonb_build_object('restored', m.from_name, 'from', m.to_name, 'people', np));
  return jsonb_build_object('people', np, 'entries', ne);
end $$;

create or replace function public.move_people_title(p_people uuid[], p_to uuid, p_new_name text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare gid uuid; gname text; made boolean := false; nm text; who text; k text; ids uuid[]; froms text[]; eids uuid[]; efroms text[];
begin
  perform public.need_role(array['admin']);
  if p_people is null or cardinality(p_people) = 0 then raise exception 'Choose at least one person.'; end if;
  if cardinality(p_people) > 5000 then raise exception 'Please move at most 5000 people at a time.'; end if;
  if p_to is not null then
    select id, name into gid, gname from public.title_groups where id = p_to;
    if gid is null then raise exception 'That title no longer exists.'; end if;
  else
    nm := left(btrim(coalesce(p_new_name, '')), 60);
    if char_length(nm) < 2 then raise exception 'Type the name of the new title.'; end if;
    select id, name into gid, gname from public.title_groups where lower(name) = lower(nm);
    if gid is null then insert into public.title_groups (name) values (nm) returning id, name into gid, gname; made := true; end if;
    k := left(public.normalize_title(nm), 80);
    if char_length(k) >= 2 then insert into public.title_variants (variant, group_id) values (k, gid) on conflict (variant) do nothing; end if;
  end if;
  select coalesce(nullif(full_name, ''), email) into who from public.accounts where id = auth.uid();

  select array_agg(id), array_agg(title_specify) into ids, froms from public.people
   where id = any (p_people) and title_specify is not null and lower(btrim(title_specify)) <> lower(gname);
  select array_agg(id), array_agg(title_specify) into eids, efroms from public.signup_entries
   where person_id = any (coalesce(ids, '{}')) and title_specify is not null and lower(btrim(title_specify)) <> lower(gname);
  update public.people set title_specify = gname, updated_at = now() where id = any (coalesce(ids, '{}'));
  update public.signup_entries set title_specify = gname where id = any (coalesce(eids, '{}'));

  if ids is not null then
    insert into public.title_moves (to_id, to_name, people, people_from, entries, entries_from, moved_by, moved_by_name)
    values (gid, gname, ids, froms, coalesce(eids, '{}'), coalesce(efroms, '{}'), auth.uid(), who);
    perform public.log_action('title.move_people', 'title', gid::text, jsonb_build_object('to', gname, 'people', cardinality(ids), 'created', made));
  end if;
  return jsonb_build_object('moved', coalesce(cardinality(ids), 0), 'to_id', gid, 'to_name', gname, 'created', made);
end $$;

create or replace function public.title_moves_list() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.need_role(array['admin']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'to_name', m.to_name, 'people', cardinality(m.people),
            'moved_at', m.moved_at, 'by', m.moved_by_name,
            'names', (select coalesce(jsonb_agg(p.full_name order by p.full_name), '[]'::jsonb)
                        from (select full_name from public.people where id = any (m.people) order by full_name limit 4) p))
          order by m.moved_at desc)
    from (select * from public.title_moves where undone_at is null order by moved_at desc limit 50) m), '[]'::jsonb);
end $$;

create or replace function public.undo_title_move(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare m public.title_moves%rowtype; i int; back int := 0; skipped int := 0;
begin
  perform public.need_role(array['admin']);
  select * into m from public.title_moves where id = p_id for update;
  if not found then raise exception 'That move was not found.'; end if;
  if m.undone_at is not null then raise exception 'That move was already undone.'; end if;
  for i in 1 .. cardinality(m.people) loop
    if exists (select 1 from public.people where id = m.people[i] and lower(btrim(title_specify)) = lower(m.to_name)) then
      update public.people set title_specify = m.people_from[i], updated_at = now() where id = m.people[i];
      back := back + 1;
    else skipped := skipped + 1; end if;
  end loop;
  for i in 1 .. cardinality(m.entries) loop
    update public.signup_entries set title_specify = m.entries_from[i] where id = m.entries[i] and lower(btrim(title_specify)) = lower(m.to_name);
  end loop;
  update public.title_moves set undone_at = now(), undone_by = auth.uid() where id = m.id;
  perform public.log_action('title.unmove_people', 'title', m.to_id::text, jsonb_build_object('from', m.to_name, 'people', back, 'skipped', skipped));
  return jsonb_build_object('people', back, 'skipped', skipped);
end $$;

grant execute on function public.title_groups_list(), public.rename_title_group(uuid, text), public.merge_title_groups(uuid, uuid),
  public.title_merges_list(), public.undo_title_merge(uuid), public.move_people_title(uuid[], uuid, text),
  public.title_moves_list(), public.undo_title_move(uuid) to authenticated;
