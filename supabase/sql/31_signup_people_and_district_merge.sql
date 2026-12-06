-- 31: (1) merging two districts also moves the sign-up entries, which fixes
--         "violates foreign key constraint signup_entries_district_group_id_fkey";
--     (2) a new sign-up now gets a People record automatically, so the person can be marked present:
--         * a clear match with someone already in People is linked to that person (same phone and a
--           similar name, or the same name in the same district),
--         * a doubtful match is left alone for an admin to decide (the existing "add to People" button
--           warns about similar people),
--         * everyone else is created in People and labelled "from sign-up".
-- Run after 30. Safe to run more than once. Run 32 afterwards to cover sign-ups that already exist.

alter table public.people add column if not exists from_signup boolean not null default false;

create or replace function public.merge_districts(p_from uuid, p_to uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare f public.district_groups%rowtype; t public.district_groups%rowtype;
begin
  perform public.need_role(array['admin']);
  if p_from = p_to then raise exception 'Choose two different districts.'; end if;
  select * into f from public.district_groups where id = p_from;
  select * into t from public.district_groups where id = p_to;
  if f.id is null or t.id is null then raise exception 'District not found.'; end if;
  update public.district_variants set group_id = p_to where group_id = p_from;
  update public.people set district_group_id = p_to where district_group_id = p_from;
  update public.signup_entries set district_group_id = p_to where district_group_id = p_from;
  delete from public.district_groups where id = p_from;
  perform public.log_action('district.merge', 'district', p_to::text,
    jsonb_build_object('merged', f.name, 'into', t.name));
end $$;

create or replace function public._signup_autolink(p_entry uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare e public.signup_entries%rowtype; n_clear int; clear_id uuid; n_maybe int; pid uuid;
begin
  select * into e from public.signup_entries where id = p_entry;
  if not found or e.removed or e.person_id is not null or e.match_status = 'pending' then return; end if;

  select count(*) filter (where clear), (array_agg(id) filter (where clear))[1], count(*)
    into n_clear, clear_id, n_maybe
    from (
      select p.id,
             ((e.contact is not null and p.contact = e.contact and similarity(public.name_key(p.full_name), e.name_key) >= 0.5)
              or (public.name_key(p.full_name) = e.name_key and e.district_group_id is not null
                  and p.district_group_id = e.district_group_id
                  and (p.contact is null or e.contact is null or p.contact = e.contact))) as clear
        from public.people p
       where not p.archived and p.merged_into is null
         and ((e.contact is not null and p.contact = e.contact)
              or similarity(public.name_key(p.full_name), e.name_key) >= 0.5)
    ) x;

  if n_clear = 1 then
    update public.signup_entries set person_id = clear_id where id = e.id;
  elsif n_maybe = 0 then
    insert into public.people (title_id, title_specify, full_name, area_id, district_group_id, voice_part_id, contact, from_signup)
    values (e.title_id, e.title_specify, e.full_name, e.area_id, e.district_group_id, e.voice_part_id, e.contact, true)
    returning id into pid;
    update public.signup_entries set person_id = pid where id = e.id;
  end if;   -- doubtful or several matches: an admin decides with "add to People" or "merge"
end $$;

create or replace function public._signup_autolink_trg() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public._signup_autolink(new.id);
  return null;
end $$;

-- Runs when the whole sign-up has finished, so the final match decision is already saved.
drop trigger if exists signup_entries_autolink on public.signup_entries;
create constraint trigger signup_entries_autolink after insert or update of match_status, removed on public.signup_entries
  deferrable initially deferred for each row execute function public._signup_autolink_trg();
