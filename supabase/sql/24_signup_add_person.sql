-- Staff "Add person" on a sign-up list.
-- For people who have no device and cannot scan the QR code: an admin, event manager, list manager or registrar
-- (each only on sign-up lists they have access to) can search the People register and add an existing person
-- to the list, or fill in the same form as the public sign-up to create a new person in the People register
-- and put them on the list in one step. A similar name or the same phone number is flagged first.
-- Public sign-ups are NOT put into the People register by this; only people added here by staff are.
-- Run AFTER 23_signup_days.sql. Safe to run again.

-- Who may work with this sign-up list as staff, and what they may do on it
create or replace function public._signup_staff(p_list uuid) returns text
language plpgsql stable security definer set search_path = public, extensions as $$
declare r text; l public.signup_lists%rowtype;
begin
  r := public.need_role(array['admin', 'registrar', 'manager', 'list_manager']);
  select * into l from public.signup_lists where id = p_list;
  if not found then raise exception 'Sign-up list not found.'; end if;
  if r <> 'admin' and not public.signup_access(l.id) then
    raise exception 'You do not have access to this sign-up list.';
  end if;
  if r = 'registrar' and l.status <> 'open' then
    raise exception 'You can only work with an open sign-up list.';
  end if;
  return r;
end $$;

-- Find people in the register to add to this list. Says who is already on the list.
create or replace function public.signup_search_people(p_list uuid, p_q text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare q text := left(btrim(coalesce(p_q, '')), 60); res jsonb;
begin
  perform public._signup_staff(p_list);
  if char_length(q) < 2 then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(
           public._person_card(x.id, null)
             || jsonb_build_object('on_list', exists (select 1 from public.signup_entries e
                                                       where e.list_id = p_list and e.person_id = x.id and not e.removed))
           order by x.score desc, x.full_name), '[]'::jsonb)
    into res
    from (
      select p.id, p.full_name, similarity(p.full_name, q) as score
        from public.people p
       where not p.archived
         and (p.full_name ilike '%' || replace(replace(q, '%', ''), '_', '') || '%'
              or similarity(p.full_name, q) >= 0.3)
       order by similarity(p.full_name, q) desc, p.full_name
       limit 12
    ) x;
  return res;
end $$;

-- Add a person to a sign-up list.
--   p_person given  -> that person from the register is put on the list (no second copy is made)
--   p_person null   -> a new person is created in the register from the form values and put on the list
-- A similar name or the same phone number among existing people returns {status:'similar'} first,
-- unless p_force is true ("it is a different person").
-- On a multi-day list p_day says which day they are marked present for.
create or replace function public.signup_add_person(
  p_list uuid, p_person uuid,
  p_title_id uuid, p_title_specify text, p_full_name text, p_area_id uuid, p_voice_part_id uuid,
  p_district text, p_contact text, p_congregation text default null,
  p_force boolean default false, p_day uuid default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r text; l public.signup_lists%rowtype; pr public.people%rowtype; nm text; spec text;
  dg uuid; cg uuid; c text; pid uuid; eid uuid; made boolean := false; sim jsonb;
  d_ok boolean := true; marked int := 0;
begin
  r := public._signup_staff(p_list);
  perform public.rate_check('signup_add_person', 60, 60);
  select * into l from public.signup_lists where id = p_list;

  if l.multi_day then
    if p_day is null then raise exception 'Choose which day this person is here for.'; end if;
    select (sd.list_id = l.id and (sd.is_open or r <> 'registrar')) into d_ok from public.signup_days sd where sd.id = p_day;
    if d_ok is null then raise exception 'That day is not on this list.'; end if;
    if not d_ok then raise exception 'That day is closed.'; end if;
  end if;

  if p_person is not null then
    select * into pr from public.people where id = p_person and not archived;
    if not found then raise exception 'Person not found.'; end if;
    pid := pr.id;
  else
    nm := btrim(coalesce(p_full_name, ''));
    if char_length(nm) < 2 then raise exception 'Please enter the full name.'; end if;
    if char_length(nm) > 80 then raise exception 'That name is too long.'; end if;
    spec := public._clean_specify(p_title_id, p_title_specify);
    perform public._check_lookups(p_area_id, p_voice_part_id);
    dg := public.resolve_district(p_district);
    c := public.normalize_contact(p_contact);

    if not coalesce(p_force, false) then
      select coalesce(jsonb_agg(public._person_card(x.id, null)
                                || jsonb_build_object('why', x.why,
                                     'on_list', exists (select 1 from public.signup_entries e
                                                         where e.list_id = p_list and e.person_id = x.id and not e.removed))
                                order by x.score desc), '[]'::jsonb)
        into sim
        from (
          select p.id, similarity(p.full_name, nm) as score,
                 case when c is not null and p.contact = c then 'same phone number' else 'similar name' end as why
            from public.people p
           where not p.archived
             and (similarity(p.full_name, nm) >= 0.5 or (c is not null and p.contact = c))
           order by similarity(p.full_name, nm) desc limit 5
        ) x;
      if jsonb_array_length(sim) > 0 then
        return jsonb_build_object('status', 'similar', 'matches', sim);
      end if;
    end if;

    cg := public.resolve_congregation(p_congregation);
    insert into public.people (title_id, title_specify, full_name, area_id, district_group_id, congregation_group_id,
                               voice_part_id, contact, created_by)
    values (p_title_id, spec, nm, p_area_id, dg, cg, p_voice_part_id, c, auth.uid())
    returning id into pid;
    select * into pr from public.people where id = pid;
    made := true;
  end if;

  select e.id into eid from public.signup_entries e where e.list_id = p_list and e.person_id = pid and not e.removed limit 1;
  if eid is null then
    eid := public._signup_insert(p_list, pr.title_id, pr.title_specify, pr.full_name, pr.area_id, pr.district_group_id,
                                 pr.voice_part_id, pr.contact, 'staff', false);
    update public.signup_entries set person_id = pid, linked_at = now() where id = eid;
  elsif not l.multi_day then
    return jsonb_build_object('status', 'already', 'person_id', pid, 'entry_id', eid);
  end if;

  if l.multi_day then
    insert into public.signup_marks (entry_id, day_id, source, marked_by) values (eid, p_day, 'staff', auth.uid())
    on conflict (entry_id, day_id) do nothing;
    get diagnostics marked = row_count;
    if marked = 0 and not made then
      return jsonb_build_object('status', 'already', 'person_id', pid, 'entry_id', eid);
    end if;
  end if;

  perform public.log_action('signup.add_person', 'signup', l.id::text,
    jsonb_build_object('list', l.title, 'person', pr.full_name, 'new_in_register', made));
  return jsonb_build_object('status', 'added', 'person_id', pid, 'entry_id', eid, 'created', made);
end $$;

grant execute on function public.signup_search_people(uuid, text) to authenticated;
grant execute on function public.signup_add_person(uuid, uuid, uuid, text, text, uuid, uuid, text, text, text, boolean, uuid) to authenticated;
