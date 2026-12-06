-- 33: districts and congregations
--  * every merge is remembered (who moved, which spellings) so it can be undone later, with no time limit;
--  * "split": take a district that was wrongly joined to another one apart again;
--  * the automatic spelling match is stricter: "Lusaka Middle West" is no longer treated as "Lusaka West".
-- Run after 32. Safe to run more than once.

create table if not exists public.group_merges (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('district', 'congregation')),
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
alter table public.group_merges enable row level security;   -- no policies: read and written only through the functions below

-- Same words in any order ("West Lusaka" = "Lusaka West")
create or replace function public.district_words(p text) returns text language sql immutable as $$
  select coalesce(string_agg(w, ' ' order by w), '') from unnest(string_to_array(btrim(coalesce(p, '')), ' ')) w
$$;

-- Stricter spelling match: a typing slip (a few letters) or the same words in another order. A different extra word
-- ("Middle") is a different place, and it no longer matches just because most letters are shared.
create or replace function public.resolve_district(p_raw text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare n text; gid uuid; tol int;
begin
  n := left(public.normalize_district(p_raw), 80);
  if char_length(n) < 2 then
    raise exception 'Please enter your district.';
  end if;

  select group_id into gid from public.district_variants where variant = n;
  if gid is not null then return gid; end if;

  tol := case when char_length(n) <= 6 then 1 when char_length(n) <= 10 then 2 else 3 end;

  select v.group_id into gid
    from public.district_variants v
   where public.district_tokens(v.variant) = public.district_tokens(n)
     and (levenshtein(v.variant, n) <= tol or public.district_words(v.variant) = public.district_words(n))
   order by levenshtein(v.variant, n), similarity(v.variant, n) desc
   limit 1;

  if gid is null then
    insert into public.district_groups (name) values (initcap(n))
      on conflict (lower(name)) do nothing
      returning id into gid;
    if gid is null then
      select id into gid from public.district_groups where lower(name) = lower(initcap(n));
    end if;
  end if;

  insert into public.district_variants (group_id, variant) values (gid, n)
    on conflict (variant) do nothing;
  return gid;
end $$;

create or replace function public._cong_find(p_n text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare gid uuid; tol int;
begin
  if char_length(coalesce(p_n, '')) < 2 then return null; end if;
  select group_id into gid from public.congregation_variants where variant = p_n;
  if gid is not null then return gid; end if;
  tol := case when char_length(p_n) <= 6 then 1 when char_length(p_n) <= 10 then 2 else 3 end;
  select v.group_id into gid
    from public.congregation_variants v
   where public.district_tokens(v.variant) = public.district_tokens(p_n)
     and (levenshtein(v.variant, p_n) <= tol or public.district_words(v.variant) = public.district_words(p_n))
   order by levenshtein(v.variant, p_n), similarity(v.variant, p_n) desc
   limit 1;
  return gid;
end $$;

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
  delete from public.congregation_groups where id = p_from;
  perform public.log_action('congregation.merge', 'congregation', p_to::text, jsonb_build_object('merged', f.name, 'into', t.name));
end $$;

-- Merges that can still be undone, newest first
create or replace function public.group_merges_list(p_kind text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.need_role(array['admin']);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', m.id, 'from_name', m.from_name, 'to_name', m.to_name, 'merged_at', m.merged_at, 'by', m.merged_by_name,
      'people', cardinality(m.people), 'entries', cardinality(m.entries), 'variants', to_jsonb(m.variants),
      'target_exists', case when m.kind = 'district' then exists (select 1 from public.district_groups g where g.id = m.to_id)
                            else exists (select 1 from public.congregation_groups g where g.id = m.to_id) end,
      'name_free', case when m.kind = 'district' then not exists (select 1 from public.district_groups g where lower(g.name) = lower(m.from_name))
                        else not exists (select 1 from public.congregation_groups g where lower(g.name) = lower(m.from_name)) end)
      order by m.merged_at desc)
    from (select * from public.group_merges where kind = p_kind and undone_at is null order by merged_at desc limit 100) m), '[]'::jsonb);
end $$;

create or replace function public.undo_group_merge(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare m public.group_merges%rowtype; gid uuid; np int := 0; ne int := 0;
begin
  perform public.need_role(array['admin']);
  select * into m from public.group_merges where id = p_id for update;
  if not found then raise exception 'That merge was not found.'; end if;
  if m.undone_at is not null then raise exception 'That merge was already undone.'; end if;

  if m.kind = 'district' then
    if not exists (select 1 from public.district_groups where id = m.to_id) then
      raise exception 'The district it was merged into (%) no longer exists, so this cannot be undone.', m.to_name; end if;
    if exists (select 1 from public.district_groups where lower(name) = lower(m.from_name)) then
      raise exception 'A district called "%" already exists. Rename or merge it first.', m.from_name; end if;
    insert into public.district_groups (name) values (m.from_name) returning id into gid;
    update public.district_variants set group_id = gid where group_id = m.to_id and variant = any (m.variants);
    update public.people set district_group_id = gid where id = any (m.people) and district_group_id = m.to_id;
    get diagnostics np = row_count;
    update public.signup_entries set district_group_id = gid where id = any (m.entries) and district_group_id = m.to_id;
    get diagnostics ne = row_count;
  else
    if not exists (select 1 from public.congregation_groups where id = m.to_id) then
      raise exception 'The congregation it was merged into (%) no longer exists, so this cannot be undone.', m.to_name; end if;
    if exists (select 1 from public.congregation_groups where lower(name) = lower(m.from_name)) then
      raise exception 'A congregation called "%" already exists. Rename or merge it first.', m.from_name; end if;
    insert into public.congregation_groups (name) values (m.from_name) returning id into gid;
    update public.congregation_variants set group_id = gid where group_id = m.to_id and variant = any (m.variants);
    update public.people set congregation_group_id = gid where id = any (m.people) and congregation_group_id = m.to_id;
    get diagnostics np = row_count;
  end if;

  update public.group_merges set undone_at = now(), undone_by = auth.uid() where id = m.id;
  perform public.log_action(m.kind || '.unmerge', m.kind, gid::text, jsonb_build_object('restored', m.from_name, 'from', m.to_name, 'people', np));
  return jsonb_build_object('people', np, 'entries', ne);
end $$;

-- Splitting: people in a district, with a hint for those who attended while it still had the other name
create or replace function public.district_split_people(p_group uuid, p_name text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare k text := public.normalize_district(p_name);
begin
  perform public.need_role(array['admin']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.full_name, 'contact', x.contact, 'hint', x.hint)
                     order by x.hint desc, x.full_name)
    from (select p.id, p.full_name, p.contact,
                 (char_length(k) >= 2 and exists (select 1 from public.attendance a
                    where a.person_id = p.id and public.normalize_district(a.snapshot->>'district') = k)) as hint
            from public.people p where p.district_group_id = p_group and not p.archived and p.merged_into is null
            order by 4 desc, 2 limit 3000) x), '[]'::jsonb);
end $$;

create or replace function public.split_district(p_from uuid, p_name text, p_variants text[], p_people uuid[]) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare f public.district_groups%rowtype; nm text; gid uuid; np int := 0; ne int := 0; nv int := 0; own text;
begin
  perform public.need_role(array['admin']);
  select * into f from public.district_groups where id = p_from;
  if f.id is null then raise exception 'District not found.'; end if;
  nm := initcap(public.normalize_district(p_name));
  if char_length(nm) < 2 then raise exception 'Please type the name of the new district.'; end if;
  if exists (select 1 from public.district_groups where lower(name) = lower(nm)) then
    raise exception 'A district called "%" already exists. Merge into it instead.', nm; end if;
  insert into public.district_groups (name) values (nm) returning id into gid;

  update public.district_variants set group_id = gid
   where group_id = p_from and variant = any (coalesce(p_variants, '{}'));
  get diagnostics nv = row_count;
  own := left(public.normalize_district(p_name), 80);
  if not exists (select 1 from public.district_variants where variant = own) then
    insert into public.district_variants (group_id, variant) values (gid, own);
  end if;

  update public.people set district_group_id = gid
   where district_group_id = p_from and id = any (coalesce(p_people, '{}'));
  get diagnostics np = row_count;
  update public.signup_entries set district_group_id = gid
   where district_group_id = p_from and person_id = any (coalesce(p_people, '{}'));
  get diagnostics ne = row_count;

  perform public.log_action('district.split', 'district', gid::text,
    jsonb_build_object('from', f.name, 'new', nm, 'people', np, 'spellings', nv));
  return jsonb_build_object('id', gid, 'name', nm, 'people', np, 'entries', ne, 'spellings', nv);
end $$;

grant execute on function public.group_merges_list(text), public.undo_group_merge(uuid),
  public.district_split_people(uuid, text), public.split_district(uuid, text, text[], uuid[]) to authenticated;
