-- Multi-day sign-ups, part 2 of 2: the functions. Run AFTER 24_signup_add_person.sql. Safe to run again.
--
-- A list set to "Track across several days" works like this:
--  * staff add dates and open or close each one (the list shows as open while any date is open)
--  * people sign up themselves on the open date, typing their details (no name search)
--  * the system recognises the same person on another date by name (titles and word order are ignored),
--    phone, district, area and voice part:
--      - clear match (same name and the same phone, or same name and the same district, and no clash on the phone)
--        -> joined to the existing entry and marked present for that date
--      - no match -> a new entry
--      - doubtful match -> a "pending" entry that does NOT count as present until an admin, event manager or
--        list manager confirms "same person, merge" or "different people, keep separate"
--  * a sign-up never creates a person in the People register by itself; that stays a manager's decision
--    (the existing "Create account" / "Merge" actions) or the staff "Add person" form.

-- ---------------------------------------------------------------------------
-- Keep the original functions and wrap them, so their checks are not copied by hand
-- ---------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure::text as sig, pg_get_functiondef(p.oid) as def from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.proname = 'signup_submit' loop
    if f.def not like '%multi_day%'
       and not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = '_signup_submit_one') then
      execute format('alter function %s rename to _signup_submit_one', f.sig);
    end if;
  end loop;
  for f in select p.oid::regprocedure::text as sig, pg_get_functiondef(p.oid) as def from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.proname = 'signup_get' loop
    if f.def not like '%multi_day%'
       and not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = '_signup_get_base') then
      execute format('alter function %s rename to _signup_get_base', f.sig);
    end if;
  end loop;
  for f in select p.oid::regprocedure::text as sig, pg_get_functiondef(p.oid) as def from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.proname = 'signup_save' loop
    if f.def not like '%multi_day%'
       and not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = '_signup_save_base') then
      execute format('alter function %s rename to _signup_save_base', f.sig);
    end if;
  end loop;
end $$;

create or replace function public.signup_get(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  return public._signup_get_base(p_id)
         || jsonb_build_object('multi_day', coalesce((select multi_day from public.signup_lists where id = p_id), false));
end $$;

-- Create or change a list. "Track across several days" can only be switched while the list is still empty.
create or replace function public.signup_save(
  p_id uuid, p_title text, p_voices uuid[], p_areas uuid[],
  p_location boolean, p_lat double precision, p_lng double precision, p_radius int,
  p_rotating boolean default false, p_rotation int default 30, p_multi_day boolean default false
) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare lid uuid; was boolean;
begin
  lid := public._signup_save_base(p_id, p_title, p_voices, p_areas, p_location, p_lat, p_lng, p_radius, p_rotating, p_rotation);
  select multi_day into was from public.signup_lists where id = lid;
  if was is distinct from coalesce(p_multi_day, false) then
    if exists (select 1 from public.signup_entries where list_id = lid)
       or exists (select 1 from public.signup_days where list_id = lid) then
      raise exception 'Tracking across several days can only be switched while the list has no sign-ups and no days.';
    end if;
    update public.signup_lists set multi_day = coalesce(p_multi_day, false) where id = lid;
  end if;
  return lid;
end $$;

-- ---------------------------------------------------------------------------
-- Matching
-- ---------------------------------------------------------------------------
-- Looks for the same person among the entries already on the list.
-- Returns {level: 'clear' | 'doubtful' | 'none', entry: uuid, reason: text}
create or replace function public._signup_match(
  p_list uuid, p_name text, p_dg uuid, p_contact text, p_voice uuid, p_area uuid, p_exclude uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare k text := public.name_key(p_name); b_id uuid; b_rank int; b_why text; n_clear int;
begin
  if k = '' then return jsonb_build_object('level', 'none'); end if;
  select count(*) filter (where rank = 3), (array_agg(id order by rank desc, sim desc))[1],
         (array_agg(rank order by rank desc, sim desc))[1], (array_agg(why order by rank desc, sim desc))[1]
    into n_clear, b_id, b_rank, b_why
    from (
      select x.id, x.sim,
             case when x.same_name and not x.phone_clash and (x.same_phone or x.same_district) then 3
                  when x.same_name or x.sim >= 0.5 or (x.same_phone and x.sim >= 0.3) then 2
                  else 0 end as rank,
             case when x.same_name and not x.phone_clash and x.same_phone then 'same name and phone number'
                  when x.same_name and not x.phone_clash and x.same_district then 'same name and district'
                  when x.same_name and x.phone_clash then 'same name, different phone number'
                  when x.same_name then 'same name, nothing else to confirm it'
                  when x.same_phone then 'same phone number, similar name'
                  else 'similar name' end as why
        from (
          select e.id, similarity(e.name_key, k) as sim,
                 (e.name_key = k) as same_name,
                 (p_contact is not null and e.contact = p_contact) as same_phone,
                 (p_contact is not null and e.contact is not null and e.contact <> p_contact) as phone_clash,
                 (p_dg is not null and e.district_group_id = p_dg) as same_district
            from public.signup_entries e
           where e.list_id = p_list and not e.removed and e.match_status <> 'pending'
             and e.id is distinct from p_exclude
        ) x
    ) y
   where y.rank > 0;
  if b_id is null then return jsonb_build_object('level', 'none'); end if;
  if b_rank = 3 and n_clear = 1 then
    return jsonb_build_object('level', 'clear', 'entry', b_id, 'reason', b_why);
  end if;
  return jsonb_build_object('level', 'doubtful', 'entry', b_id,
    'reason', case when b_rank = 3 then 'more than one entry looks like this person' else b_why end);
end $$;

-- ---------------------------------------------------------------------------
-- Public sign-up: one-day lists use the original function; multi-day lists match across days
-- ---------------------------------------------------------------------------
create or replace function public.signup_submit(
  p_code text, p_title_id uuid, p_title_specify text, p_full_name text, p_area_id uuid,
  p_voice_part_id uuid, p_district text, p_contact text,
  p_lat double precision default null, p_lng double precision default null,
  p_accuracy double precision default null, p_force boolean default false
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  l public.signup_lists%rowtype; d public.signup_days%rowtype; e public.signup_entries%rowtype;
  nm text; spec text; dg uuid; c text; m jsonb; ip text; eid uuid; dist double precision; k text;
begin
  select * into l from public.signup_lists
   where code = split_part(split_part(btrim(coalesce(p_code, '')), '!', 1), '.', 1);
  if not found or not l.multi_day then
    return public._signup_submit_one(p_code, p_title_id, p_title_specify, p_full_name, p_area_id, p_voice_part_id,
                                     p_district, p_contact, p_lat, p_lng, p_accuracy, p_force);
  end if;

  if auth.uid() is null then raise exception 'Please try again.'; end if;
  perform public.rate_check('signup_submit', 20, 600);
  l := public._signup_resolve(p_code);
  perform public.rate_check_key('signup_list:' || l.id::text, 600, 600);
  ip := public._client_ip();
  if ip <> 'unknown' then perform public.rate_check_key('signup_ip:' || ip, 60, 600); end if;

  select * into d from public.signup_days sd
   where sd.list_id = l.id and sd.is_open
   order by (sd.day = (now() at time zone 'Africa/Lusaka')::date) desc, sd.day desc limit 1;
  if l.status <> 'open' or d.id is null then raise exception 'Sign-ups are closed.'; end if;

  nm := btrim(coalesce(p_full_name, ''));
  if char_length(nm) < 2 then raise exception 'Please enter your full name.'; end if;
  if char_length(nm) > 80 then raise exception 'That name is too long.'; end if;
  spec := public._clean_specify(p_title_id, p_title_specify);
  perform public._check_lookups(p_area_id, p_voice_part_id);
  if cardinality(l.allowed_area_ids) > 0 and not (p_area_id = any (l.allowed_area_ids)) then
    raise exception 'This sign-up is not open to that area.';
  end if;
  if cardinality(l.voice_part_ids) > 0 and not (p_voice_part_id = any (l.voice_part_ids)) then
    raise exception 'Please choose one of the voice parts shown.';
  end if;
  if l.location_check then
    if p_lat is null or p_lng is null then
      raise exception 'Location is needed for this sign-up. Please allow location access and try again.';
    end if;
    dist := public.distance_m(p_lat, p_lng, l.venue_lat, l.venue_lng) - least(greatest(coalesce(p_accuracy, 0), 0), 100);
    if dist > l.radius_m then raise exception 'You seem to be too far from the venue to sign up.'; end if;
  end if;

  dg := public.resolve_district(p_district);
  c := public.normalize_contact(p_contact);
  k := public.name_key(nm);

  -- The same details sent twice for the same day (a double tap, or a second try while waiting) count once
  if exists (select 1 from public.signup_entries x join public.signup_marks mk on mk.entry_id = x.id and mk.day_id = d.id
              where x.list_id = l.id and not x.removed and x.name_key = k
                and coalesce(x.contact, '') = coalesce(c, '')) then
    return jsonb_build_object('status', 'already', 'title', l.title, 'day', d.day);
  end if;

  m := public._signup_match(l.id, nm, dg, c, p_voice_part_id, p_area_id);

  if m->>'level' = 'clear' then
    select * into e from public.signup_entries where id = (m->>'entry')::uuid;
    if exists (select 1 from public.signup_marks where entry_id = e.id and day_id = d.id) then
      return jsonb_build_object('status', 'already', 'title', l.title, 'day', d.day);
    end if;
    insert into public.signup_marks (entry_id, day_id, source) values (e.id, d.id, 'public');
    update public.signup_entries
       set contact = coalesce(contact, c), area_id = coalesce(area_id, p_area_id),
           voice_part_id = coalesce(voice_part_id, p_voice_part_id), district_group_id = coalesce(district_group_id, dg),
           match_status = case when match_status = 'new' then 'matched' else match_status end
     where id = e.id;
    return jsonb_build_object('status', 'created', 'title', l.title, 'day', d.day);
  end if;

  eid := public._signup_insert(l.id, p_title_id, spec, nm, p_area_id, dg, p_voice_part_id, c, 'public', false);
  if m->>'level' = 'doubtful' then
    update public.signup_entries set match_status = 'pending', match_with = (m->>'entry')::uuid where id = eid;
  end if;
  insert into public.signup_marks (entry_id, day_id, source) values (eid, d.id, 'public');
  return jsonb_build_object('status', case when m->>'level' = 'doubtful' then 'pending' else 'created' end,
                            'title', l.title, 'day', d.day);
end $$;

-- ---------------------------------------------------------------------------
-- Days
-- ---------------------------------------------------------------------------
create or replace function public._signup_days_manager(p_list uuid) returns public.signup_lists
language plpgsql stable security definer set search_path = public, extensions as $$
declare r text; l public.signup_lists%rowtype;
begin
  r := public.need_role(array['admin', 'manager', 'list_manager']);
  select * into l from public.signup_lists where id = p_list;
  if not found then raise exception 'Sign-up list not found.'; end if;
  if r <> 'admin' and not public.signup_access(l.id) then raise exception 'You do not have access to this sign-up list.'; end if;
  if not l.multi_day then raise exception 'This list is not set to track across several days.'; end if;
  return l;
end $$;

create or replace function public._signup_sync_status(p_list uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare any_open boolean; l public.signup_lists%rowtype;
begin
  select * into l from public.signup_lists where id = p_list for update;
  any_open := exists (select 1 from public.signup_days where list_id = p_list and is_open);
  if any_open and l.status <> 'open' then
    update public.signup_lists set status = 'open', opened_at = now(), closed_at = null where id = p_list;
  elsif not any_open and l.status = 'open' then
    update public.signup_lists set status = 'closed', closed_at = now() where id = p_list;
  end if;
end $$;

create or replace function public.signup_day_add(p_list uuid, p_day date) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare l public.signup_lists%rowtype; v_id uuid;
begin
  l := public._signup_days_manager(p_list);
  if p_day is null then raise exception 'Choose a date.'; end if;
  if exists (select 1 from public.signup_days where list_id = p_list and day = p_day) then
    raise exception 'That date is already on the list.';
  end if;
  insert into public.signup_days (list_id, day, created_by) values (p_list, p_day, auth.uid()) returning signup_days.id into v_id;
  perform public.log_action('signup.day.add', 'signup', p_list::text, jsonb_build_object('list', l.title, 'day', p_day));
  return v_id;
end $$;

create or replace function public.signup_day_set_open(p_day uuid, p_open boolean) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare d public.signup_days%rowtype; l public.signup_lists%rowtype;
begin
  select * into d from public.signup_days where id = p_day for update;
  if not found then raise exception 'Day not found.'; end if;
  l := public._signup_days_manager(d.list_id);
  if d.is_open = coalesce(p_open, false) then return; end if;
  update public.signup_days set is_open = coalesce(p_open, false),
         opened_at = case when coalesce(p_open, false) then now() else opened_at end where id = d.id;
  perform public._signup_sync_status(d.list_id);
  perform public.log_action(case when p_open then 'signup.day.open' else 'signup.day.close' end, 'signup', l.id::text,
    jsonb_build_object('list', l.title, 'day', d.day));
end $$;

create or replace function public.signup_day_remove(p_day uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare d public.signup_days%rowtype; l public.signup_lists%rowtype;
begin
  select * into d from public.signup_days where id = p_day for update;
  if not found then raise exception 'Day not found.'; end if;
  l := public._signup_days_manager(d.list_id);
  if exists (select 1 from public.signup_marks where day_id = d.id) then
    raise exception 'Somebody already signed up on this day, so it cannot be removed. Close it instead.';
  end if;
  delete from public.signup_days where id = d.id;
  perform public._signup_sync_status(d.list_id);
  perform public.log_action('signup.day.remove', 'signup', l.id::text, jsonb_build_object('list', l.title, 'day', d.day));
end $$;

-- ---------------------------------------------------------------------------
-- The grid: people down, days across
-- ---------------------------------------------------------------------------
create or replace function public.signup_grid(p_list uuid) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare r text;
begin
  r := public._signup_staff(p_list);
  return jsonb_build_object(
    'days', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', d.id, 'day', d.day, 'is_open', d.is_open,
               'present', (select count(*) from public.signup_marks m join public.signup_entries e on e.id = m.entry_id
                            where m.day_id = d.id and not e.removed and e.match_status <> 'pending'),
               'pending', (select count(*) from public.signup_marks m join public.signup_entries e on e.id = m.entry_id
                            where m.day_id = d.id and not e.removed and e.match_status = 'pending')) order by d.day)
        from public.signup_days d where d.list_id = p_list), '[]'::jsonb),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'display_name', public.display_name(t.name, e.title_specify, e.full_name),
               'full_name', e.full_name, 'area', a.name, 'district', g.name, 'voice_part', v.name,
               'contact', case when r in ('admin', 'manager', 'list_manager') then e.contact else null end,
               'person_id', e.person_id, 'status', e.match_status, 'source', e.source,
               'created_at', e.created_at,
               'marks', coalesce((select jsonb_object_agg(m.day_id::text, m.marked_at) from public.signup_marks m where m.entry_id = e.id), '{}'::jsonb))
             order by lower(e.full_name))
        from public.signup_entries e
        left join public.titles t on t.id = e.title_id
        left join public.areas a on a.id = e.area_id
        left join public.district_groups g on g.id = e.district_group_id
        left join public.voice_parts v on v.id = e.voice_part_id
       where e.list_id = p_list and not e.removed), '[]'::jsonb));
end $$;

-- Staff ticks or un-ticks someone for a day
create or replace function public.signup_mark(p_entry uuid, p_day uuid, p_present boolean) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare r text; e public.signup_entries%rowtype; d public.signup_days%rowtype; l public.signup_lists%rowtype;
begin
  select * into e from public.signup_entries where id = p_entry;
  if not found or e.removed then raise exception 'Entry not found.'; end if;
  r := public._signup_staff(e.list_id);
  select * into d from public.signup_days where id = p_day and list_id = e.list_id;
  if not found then raise exception 'That day is not on this list.'; end if;
  if r = 'registrar' and not d.is_open then raise exception 'That day is closed.'; end if;
  select * into l from public.signup_lists where id = e.list_id;
  if coalesce(p_present, false) then
    insert into public.signup_marks (entry_id, day_id, source, marked_by) values (e.id, d.id, 'staff', auth.uid())
    on conflict (entry_id, day_id) do nothing;
  else
    if r = 'registrar' then raise exception 'Only a manager can take a mark away.'; end if;
    delete from public.signup_marks where entry_id = e.id and day_id = d.id;
  end if;
  perform public.log_action(case when p_present then 'signup.day.mark' else 'signup.day.unmark' end, 'signup', l.id::text,
    jsonb_build_object('list', l.title, 'person', e.full_name, 'day', d.day));
end $$;

-- ---------------------------------------------------------------------------
-- Review queue
-- ---------------------------------------------------------------------------
create or replace function public._signup_review_card(p_entry uuid) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object(
    'id', e.id, 'display_name', public.display_name(t.name, e.title_specify, e.full_name), 'full_name', e.full_name,
    'title_id', e.title_id, 'title_specify', e.title_specify,
    'area_id', e.area_id, 'area', a.name, 'district_group_id', e.district_group_id, 'district', g.name,
    'voice_part_id', e.voice_part_id, 'voice_part', v.name, 'contact', e.contact,
    'person_id', e.person_id, 'created_at', e.created_at,
    'days', coalesce((select jsonb_agg(d.day order by d.day) from public.signup_marks m join public.signup_days d on d.id = m.day_id
                       where m.entry_id = e.id), '[]'::jsonb))
    from public.signup_entries e
    left join public.titles t on t.id = e.title_id
    left join public.areas a on a.id = e.area_id
    left join public.district_groups g on g.id = e.district_group_id
    left join public.voice_parts v on v.id = e.voice_part_id
   where e.id = p_entry
$$;

create or replace function public.signup_review_list(p_list uuid) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  perform public._signup_days_manager(p_list);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'entry', public._signup_review_card(e.id),
             'existing', case when e.match_with is null then null else public._signup_review_card(e.match_with) end,
             'reason', case when e.match_with is null then 'The entry it looked like is gone.'
                            when similarity(e.name_key, (select name_key from public.signup_entries where id = e.match_with)) >= 0.99
                              then 'Same name, but the phone number or district does not confirm it is the same person.'
                            else 'The name is similar to an earlier sign-up.' end)
           order by e.created_at)
      from public.signup_entries e
     where e.list_id = p_list and not e.removed and e.match_status = 'pending'), '[]'::jsonb);
end $$;

-- p_action 'same'      -> they are one person: the days are joined onto the existing entry, the pending entry is removed.
--                         p_pick says which side's value to keep where both have one, e.g. {"contact":"pending"}.
--                         Fields not mentioned keep the existing value (and fill from the new one when empty).
-- p_action 'different' -> keep both as separate people; the pending entry now counts.
create or replace function public.signup_review_resolve(p_entry uuid, p_action text, p_pick jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare e public.signup_entries%rowtype; x public.signup_entries%rowtype; l public.signup_lists%rowtype;
        pk jsonb := coalesce(p_pick, '{}'::jsonb);
begin
  select * into e from public.signup_entries where id = p_entry for update;
  if not found then raise exception 'Entry not found.'; end if;
  l := public._signup_days_manager(e.list_id);
  if e.match_status <> 'pending' then raise exception 'This entry is not waiting for review.'; end if;

  if p_action = 'different' then
    update public.signup_entries set match_status = 'separate', match_with = null where id = e.id;
    perform public.log_action('signup.review.separate', 'signup', l.id::text, jsonb_build_object('list', l.title, 'person', e.full_name));
  elsif p_action = 'same' then
    select * into x from public.signup_entries where id = e.match_with and not removed for update;
    if not found then raise exception 'The earlier entry no longer exists. Keep this one as a separate person instead.'; end if;
    update public.signup_entries t set
        full_name  = case when pk->>'name' = 'pending' then e.full_name else t.full_name end,
        name_key   = case when pk->>'name' = 'pending' then e.name_key else t.name_key end,
        title_id   = case when pk->>'title' = 'pending' or (t.title_id is null and pk->>'title' is distinct from 'existing') then e.title_id else t.title_id end,
        title_specify = case when pk->>'title' = 'pending' or (t.title_id is null and pk->>'title' is distinct from 'existing') then e.title_specify else t.title_specify end,
        contact    = case when pk->>'contact' = 'pending' or (t.contact is null and pk->>'contact' is distinct from 'existing') then e.contact else t.contact end,
        area_id    = case when pk->>'area' = 'pending' or (t.area_id is null and pk->>'area' is distinct from 'existing') then e.area_id else t.area_id end,
        district_group_id = case when pk->>'district' = 'pending' or (t.district_group_id is null and pk->>'district' is distinct from 'existing') then e.district_group_id else t.district_group_id end,
        voice_part_id = case when pk->>'voice' = 'pending' or (t.voice_part_id is null and pk->>'voice' is distinct from 'existing') then e.voice_part_id else t.voice_part_id end,
        match_status = case when t.match_status = 'new' then 'matched' else t.match_status end
      where t.id = x.id;
    insert into public.signup_marks (entry_id, day_id, marked_at, source, marked_by)
      select x.id, m.day_id, m.marked_at, m.source, m.marked_by from public.signup_marks m where m.entry_id = e.id
      on conflict (entry_id, day_id) do nothing;
    delete from public.signup_entries where id = e.id;
    perform public.log_action('signup.review.merge', 'signup', l.id::text,
      jsonb_build_object('list', l.title, 'kept', x.full_name, 'merged', e.full_name));
  else
    raise exception 'Choose "same person" or "different people".';
  end if;
end $$;

grant execute on function public.signup_get(uuid) to authenticated;
grant execute on function public.signup_save(uuid, text, uuid[], uuid[], boolean, double precision, double precision, int, boolean, int, boolean) to authenticated;
grant execute on function public.signup_submit(text, uuid, text, text, uuid, uuid, text, text, double precision, double precision, double precision, boolean) to authenticated;
grant execute on function public.signup_day_add(uuid, date) to authenticated;
grant execute on function public.signup_day_set_open(uuid, boolean) to authenticated;
grant execute on function public.signup_day_remove(uuid) to authenticated;
grant execute on function public.signup_grid(uuid) to authenticated;
grant execute on function public.signup_mark(uuid, uuid, boolean) to authenticated;
grant execute on function public.signup_review_list(uuid) to authenticated;
grant execute on function public.signup_review_resolve(uuid, text, jsonb) to authenticated;
