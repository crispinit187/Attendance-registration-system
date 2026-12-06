-- 28: edit a sign-up after it was submitted, and choose which details to keep when two sign-ups are the same person.
--  * signup_edit_entry: admins, event managers, list managers (any time) and registrars (while the list is open) correct someone's details.
--    Every change is written to the audit log with the old and the new value. A registrar cannot see phone numbers, so for them an
--    empty phone box means "leave it as it is".
--  * signup_grid: the days grid also carries the ids the edit form needs.
--  * signup_submit: a sign-up confirmed as an earlier person by name and phone/district, but with a different area, voice part,
--    district or title, goes to Review (as the newer details may be the correct ones) instead of silently keeping the old ones.
--  * signup_review_list / signup_review_resolve: the merge takes a choice for every field (earlier, newer or typed in) and logs it.
-- Safe to run more than once.

create or replace function public.signup_edit_entry(
  p_id uuid, p_title_id uuid, p_title_specify text, p_full_name text, p_area_id uuid,
  p_voice_part_id uuid, p_district text, p_contact text, p_force boolean default false
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r text; e public.signup_entries%rowtype; l public.signup_lists%rowtype; v jsonb; chk jsonb;
  n_contact text; ch jsonb := '{}'::jsonb; o_title text; n_title text;
begin
  r := public.need_role(array['admin', 'registrar', 'manager', 'list_manager']);
  perform public.rate_check('signup_edit', 120, 60);
  select * into e from public.signup_entries where id = p_id for update;
  if not found then raise exception 'Entry not found.'; end if;
  select * into l from public.signup_lists where id = e.list_id;
  if r <> 'admin' and not public.signup_access(l.id) then raise exception 'You do not have access to this sign-up list.'; end if;
  if r = 'registrar' and l.status <> 'open' then raise exception 'Registrars can only edit while the list is open. Ask a manager.'; end if;
  if e.removed then raise exception 'This entry was removed.'; end if;

  v := public._signup_row(l, jsonb_build_object(
         'title_id', p_title_id, 'title_specify', p_title_specify, 'name', p_full_name,
         'area_id', p_area_id, 'voice_part_id', p_voice_part_id, 'district', p_district, 'contact', p_contact));
  n_contact := case when r = 'registrar' and v->>'contact' is null then e.contact else v->>'contact' end;

  chk := public._signup_check(l.id, v->>'name', nullif(v->>'dg', '')::uuid, e.id);
  if chk->>'status' <> 'new' and not coalesce(p_force, false) then
    return jsonb_build_object('status', chk->>'status', 'matches', chk->'matches');
  end if;

  -- What changed, in words, for the audit log
  if e.full_name is distinct from v->>'name' then
    ch := ch || jsonb_build_object('Name', jsonb_build_object('from', e.full_name, 'to', v->>'name')); end if;
  if e.title_id is distinct from nullif(v->>'title_id', '')::uuid or e.title_specify is distinct from v->>'spec' then
    select name into o_title from public.titles where id = e.title_id;
    select name into n_title from public.titles where id = nullif(v->>'title_id', '')::uuid;
    ch := ch || jsonb_build_object('Title', jsonb_build_object('from', concat_ws(' ', o_title, e.title_specify), 'to', concat_ws(' ', n_title, v->>'spec'))); end if;
  if e.area_id is distinct from nullif(v->>'area_id', '')::uuid then
    ch := ch || jsonb_build_object('Area', jsonb_build_object(
      'from', (select name from public.areas where id = e.area_id), 'to', (select name from public.areas where id = nullif(v->>'area_id', '')::uuid))); end if;
  if e.district_group_id is distinct from nullif(v->>'dg', '')::uuid then
    ch := ch || jsonb_build_object('District', jsonb_build_object(
      'from', (select name from public.district_groups where id = e.district_group_id), 'to', (select name from public.district_groups where id = nullif(v->>'dg', '')::uuid))); end if;
  if e.voice_part_id is distinct from nullif(v->>'voice_id', '')::uuid then
    ch := ch || jsonb_build_object('Voice part', jsonb_build_object(
      'from', (select name from public.voice_parts where id = e.voice_part_id), 'to', (select name from public.voice_parts where id = nullif(v->>'voice_id', '')::uuid))); end if;
  if e.contact is distinct from n_contact then
    ch := ch || jsonb_build_object('Phone', jsonb_build_object('from', e.contact, 'to', n_contact)); end if;

  update public.signup_entries
     set title_id = nullif(v->>'title_id', '')::uuid, title_specify = v->>'spec', full_name = v->>'name',
         name_key = public.name_key(v->>'name'), area_id = nullif(v->>'area_id', '')::uuid,
         district_group_id = nullif(v->>'dg', '')::uuid, voice_part_id = nullif(v->>'voice_id', '')::uuid,
         contact = n_contact, forced = (chk->>'status' <> 'new') or forced
   where id = e.id;
  if ch <> '{}'::jsonb then
    perform public.log_action('signup.edit', 'signup', l.id::text, jsonb_build_object('list', l.title, 'person', e.full_name, 'changes', ch));
  end if;
  return jsonb_build_object('status', 'saved', 'changed', (select count(*) from jsonb_object_keys(ch)));
end $$;
grant execute on function public.signup_edit_entry(uuid, uuid, text, text, uuid, uuid, text, text, boolean) to authenticated;

-- The days grid also carries the ids the edit form needs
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
               'title_id', e.title_id, 'title_specify', e.title_specify, 'area_id', e.area_id, 'voice_part_id', e.voice_part_id,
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
grant execute on function public.signup_grid(uuid) to authenticated;

-- Public sign-up: a confirmed match whose details differ goes to Review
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
    -- Confirmed as the same person, but if they gave a different area, voice part, district or title this time,
    -- a manager decides which details to keep, so the newer (possibly correct) details are never lost silently.
    if (p_area_id is not null and e.area_id is not null and p_area_id <> e.area_id)
       or (p_voice_part_id is not null and e.voice_part_id is not null and p_voice_part_id <> e.voice_part_id)
       or (dg is not null and e.district_group_id is not null and dg <> e.district_group_id)
       or (p_title_id is not null and e.title_id is not null and p_title_id <> e.title_id) then
      eid := public._signup_insert(l.id, p_title_id, spec, nm, p_area_id, dg, p_voice_part_id, c, 'public', false);
      update public.signup_entries set match_status = 'pending', match_with = e.id where id = eid;
      insert into public.signup_marks (entry_id, day_id, source) values (eid, d.id, 'public');
      return jsonb_build_object('status', 'pending', 'title', l.title, 'day', d.day);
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
-- Review: say why, and merge with a choice for every field
-- ---------------------------------------------------------------------------
create or replace function public.signup_review_list(p_list uuid) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  perform public._signup_days_manager(p_list);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'entry', public._signup_review_card(e.id),
             'existing', case when e.match_with is null then null else public._signup_review_card(e.match_with) end,
             'reason', case
                when x.id is null then 'The entry it looked like is gone.'
                when x.name_key = e.name_key and ((e.contact is not null and e.contact = x.contact)
                                                   or (e.district_group_id is not null and e.district_group_id = x.district_group_id))
                  then 'The name matches and the phone number or district confirms it is the same person, but some details were typed differently this time. Choose which to keep.'
                when similarity(e.name_key, x.name_key) >= 0.99
                  then 'Same name, but the phone number or district does not confirm it is the same person.'
                else 'The name is similar to an earlier sign-up.' end)
           order by e.created_at)
      from public.signup_entries e
      left join public.signup_entries x on x.id = e.match_with
     where e.list_id = p_list and not e.removed and e.match_status = 'pending'), '[]'::jsonb);
end $$;

-- p_action 'same'      -> one person: the days are joined onto the earlier entry and the newer entry is removed.
--   p_pick chooses, per field, 'existing' (the earlier sign-up), 'pending' (the newer one) or 'custom' (typed in, for
--   name, contact and district: the typed values are in p_pick->'values'). A field not mentioned keeps the earlier value
--   and fills it from the newer one when empty.
-- p_action 'different' -> keep both as separate people; the newer entry now counts.
create or replace function public.signup_review_resolve(p_entry uuid, p_action text, p_pick jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare e public.signup_entries%rowtype; x public.signup_entries%rowtype; l public.signup_lists%rowtype;
        pk jsonb := coalesce(p_pick, '{}'::jsonb); vals jsonb := coalesce(p_pick->'values', '{}'::jsonb);
        v_name text; v_contact text; v_dg uuid; ch jsonb := '{}'::jsonb; picked text;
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

    if pk->>'name' = 'custom' then
      v_name := btrim(coalesce(vals->>'name', ''));
      if char_length(v_name) < 2 or char_length(v_name) > 80 or public.name_key(v_name) = '' then raise exception 'Please type a valid name.'; end if;
    end if;
    if pk->>'contact' = 'custom' then
      v_contact := public.normalize_contact(vals->>'contact');
      if coalesce(btrim(vals->>'contact'), '') <> '' and v_contact is null then raise exception 'That phone number does not look right.'; end if;
    end if;
    if pk->>'district' = 'custom' and char_length(btrim(coalesce(vals->>'district', ''))) >= 2 then
      v_dg := public.resolve_district(vals->>'district');
    end if;

    -- Record what is kept where the two differ
    if x.full_name is distinct from e.full_name then ch := ch || jsonb_build_object('Name', jsonb_build_object('earlier', x.full_name, 'newer', e.full_name, 'kept', coalesce(pk->>'name', 'existing'))); end if;
    if x.contact is distinct from e.contact and e.contact is not null then ch := ch || jsonb_build_object('Phone', jsonb_build_object('earlier', x.contact, 'newer', e.contact, 'kept', coalesce(pk->>'contact', 'existing'))); end if;
    if x.district_group_id is distinct from e.district_group_id and e.district_group_id is not null then ch := ch || jsonb_build_object('District', jsonb_build_object('earlier', (select name from public.district_groups where id = x.district_group_id), 'newer', (select name from public.district_groups where id = e.district_group_id), 'kept', coalesce(pk->>'district', 'existing'))); end if;
    if x.area_id is distinct from e.area_id and e.area_id is not null then ch := ch || jsonb_build_object('Area', jsonb_build_object('earlier', (select name from public.areas where id = x.area_id), 'newer', (select name from public.areas where id = e.area_id), 'kept', coalesce(pk->>'area', 'existing'))); end if;
    if x.voice_part_id is distinct from e.voice_part_id and e.voice_part_id is not null then ch := ch || jsonb_build_object('Voice part', jsonb_build_object('earlier', (select name from public.voice_parts where id = x.voice_part_id), 'newer', (select name from public.voice_parts where id = e.voice_part_id), 'kept', coalesce(pk->>'voice', 'existing'))); end if;

    update public.signup_entries t set
        full_name  = case when pk->>'name' = 'custom' then v_name when pk->>'name' = 'pending' then e.full_name else t.full_name end,
        name_key   = case when pk->>'name' = 'custom' then public.name_key(v_name) when pk->>'name' = 'pending' then e.name_key else t.name_key end,
        title_id   = case when pk->>'title' = 'pending' or pk->>'name' = 'pending' or (t.title_id is null and pk->>'title' is distinct from 'existing') then e.title_id else t.title_id end,
        title_specify = case when pk->>'title' = 'pending' or pk->>'name' = 'pending' or (t.title_id is null and pk->>'title' is distinct from 'existing') then e.title_specify else t.title_specify end,
        contact    = case when pk->>'contact' = 'custom' then v_contact
                          when pk->>'contact' = 'pending' or (t.contact is null and pk->>'contact' is distinct from 'existing') then e.contact else t.contact end,
        area_id    = case when pk->>'area' = 'pending' or (t.area_id is null and pk->>'area' is distinct from 'existing') then e.area_id else t.area_id end,
        district_group_id = case when pk->>'district' = 'custom' and v_dg is not null then v_dg
                                 when pk->>'district' = 'pending' or (t.district_group_id is null and pk->>'district' is distinct from 'existing') then e.district_group_id else t.district_group_id end,
        voice_part_id = case when pk->>'voice' = 'pending' or (t.voice_part_id is null and pk->>'voice' is distinct from 'existing') then e.voice_part_id else t.voice_part_id end,
        match_status = case when t.match_status = 'new' then 'matched' else t.match_status end
      where t.id = x.id;
    insert into public.signup_marks (entry_id, day_id, marked_at, source, marked_by)
      select x.id, m.day_id, m.marked_at, m.source, m.marked_by from public.signup_marks m where m.entry_id = e.id
      on conflict (entry_id, day_id) do nothing;
    delete from public.signup_entries where id = e.id;
    perform public.log_action('signup.review.merge', 'signup', l.id::text,
      jsonb_build_object('list', l.title, 'kept', x.full_name, 'merged', e.full_name, 'differences', ch));
  else
    raise exception 'Choose "same person" or "different people".';
  end if;
end $$;
grant execute on function public.signup_review_list(uuid) to authenticated;
grant execute on function public.signup_review_resolve(uuid, text, jsonb) to authenticated;
