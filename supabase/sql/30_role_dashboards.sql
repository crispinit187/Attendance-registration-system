-- 30: the home screens for event managers, list managers, registrars and reviewers, in one call.
--  * role_dashboard(p_event): every number is limited to what the signed-in person may already see
--    (their granted events, lists, sign-up lists and tracker lists). Admins use admin_dashboard instead.
-- Run after 29. Safe to run more than once.

create or replace function public.role_dashboard(p_event uuid default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  tz constant text := 'Africa/Lusaka';
  today date := (now() at time zone tz)::date;
  me uuid := auth.uid();
  r text;
  v_lists uuid[]; v_signups uuid[]; v_trackers uuid[];
  ev uuid; focus uuid; sg uuid; areas_total int;
  present_now int; s_today int; s_yesterday int; att jsonb := '[]'::jsonb; n_review int;
  long_n int; long_title text; long_hours int; first_open uuid; first_tracker uuid;
begin
  r := public.need_role(array['manager', 'list_manager', 'registrar', 'reviewer']);

  v_lists := array(select l.id from public.lists l join public.events e on e.id = l.event_id
                    where l.status <> 'archived' and e.archived_at is null and public.list_access(l.id));
  v_signups := array(select sl.id from public.signup_lists sl where public.signup_access(sl.id));
  v_trackers := array(select tl.id from public.tracker_lists tl join public.tracker_events te on te.id = tl.event_id
                       where te.archived_at is null and public.tracker_list_access(tl.id));
  select count(*) into areas_total from public.areas where active;

  ev := coalesce(
    (select l.event_id from public.lists l where l.id = any(v_lists) and l.event_id = p_event limit 1),
    (select l.event_id from public.lists l where l.id = any(v_lists) and l.status = 'open' order by l.opened_at desc nulls last limit 1),
    (select l.event_id from public.lists l where l.id = any(v_lists) order by coalesce(l.opened_at, l.created_at) desc limit 1));

  select coalesce(sum((select count(*) from public.attendance a where a.list_id = l.id and not a.removed)), 0)::int
    into present_now from public.lists l where l.id = any(v_lists) and l.status = 'open';

  select coalesce(sum(c), 0)::int into s_today from (
    select count(*) c from public.signup_marks m join public.signup_entries e on e.id = m.entry_id
      where e.list_id = any(v_signups) and not e.removed and e.match_status <> 'pending' and (m.marked_at at time zone tz)::date = today
    union all
    select count(*) from public.signup_entries e join public.signup_lists sl on sl.id = e.list_id
      where e.list_id = any(v_signups) and not sl.multi_day and not e.removed and (e.created_at at time zone tz)::date = today) q;
  select coalesce(sum(c), 0)::int into s_yesterday from (
    select count(*) c from public.signup_marks m join public.signup_entries e on e.id = m.entry_id
      where e.list_id = any(v_signups) and not e.removed and e.match_status <> 'pending' and (m.marked_at at time zone tz)::date = today - 1
    union all
    select count(*) from public.signup_entries e join public.signup_lists sl on sl.id = e.list_id
      where e.list_id = any(v_signups) and not sl.multi_day and not e.removed and (e.created_at at time zone tz)::date = today - 1) q;

  -- Needs attention (only what this person can act on)
  if r in ('manager', 'list_manager', 'registrar') then
    select count(*) into n_review from public.signup_entries where list_id = any(v_signups) and not removed and match_status = 'pending';
    if n_review > 0 then att := att || jsonb_build_array(jsonb_build_object('key', 'review', 'count', n_review, 'label', 'Sign-ups waiting for review',
      'detail', (select string_agg(distinct sl.title, ', ') from public.signup_entries e join public.signup_lists sl on sl.id = e.list_id
                  where e.list_id = any(v_signups) and not e.removed and e.match_status = 'pending'))); end if;
  end if;
  if r in ('manager', 'list_manager') then
    select count(*), min(l.title), max(extract(epoch from now() - l.opened_at) / 3600)::int into long_n, long_title, long_hours
      from public.lists l where l.id = any(v_lists) and l.status = 'open' and l.opened_at < now() - interval '8 hours';
    if long_n > 0 then att := att || jsonb_build_array(jsonb_build_object('key', 'long_open', 'count', long_n, 'hours', long_hours,
      'label', case when long_n = 1 then 'A list has been open for ' || long_hours || ' hours' else long_n || ' lists have been open for over 8 hours' end, 'detail', long_title)); end if;
  end if;

  select l.id into first_open from public.lists l where l.id = any(v_lists) and l.status = 'open' order by l.opened_at desc nulls last limit 1;

  select l.id into focus from public.lists l
   where l.id = any(v_lists) and l.event_id = ev
   order by (l.status = 'open') desc, (exists (select 1 from public.attendance a where a.list_id = l.id and not a.removed)) desc, coalesce(l.opened_at, l.created_at) desc limit 1;
  select id into sg from public.signup_lists where id = any(v_signups) order by (status = 'open') desc, created_at desc limit 1;
  select id into first_tracker from public.tracker_lists where id = any(v_trackers)
   order by (exists (select 1 from public.tracker_dates d where d.list_id = tracker_lists.id and d.is_open and d.removed_at is null)) desc, created_at desc limit 1;

  return jsonb_build_object(
    'role', r,
    'event_id', ev,
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name) order by e.created_at desc)
                          from public.events e where e.archived_at is null
                           and exists (select 1 from public.lists l where l.event_id = e.id and l.id = any(v_lists))), '[]'::jsonb),
    'strip', jsonb_build_object(
      'present_now', present_now,
      'lists_open', (select count(*) from public.lists l where l.id = any(v_lists) and l.status = 'open'),
      'lists_total', cardinality(v_lists),
      'signed_today', s_today, 'signed_yesterday', s_yesterday,
      'arrived_hour', (select count(*) from public.attendance a join public.lists l on l.id = a.list_id
                        where l.id = any(v_lists) and l.status = 'open' and not a.removed and a.marked_at > now() - interval '1 hour'),
      'marked_today', (select count(*) from public.attendance a where a.list_id = any(v_lists) and not a.removed and (a.marked_at at time zone tz)::date = today),
      'mine_today', (select count(*) from public.attendance a where a.list_id = any(v_lists) and not a.removed and a.marked_by = me and (a.marked_at at time zone tz)::date = today),
      'attention', (select coalesce(sum((x->>'count')::int), 0) from jsonb_array_elements(att) x),
      'attention_kinds', jsonb_array_length(att)),
    'open_lists', coalesce((select jsonb_agg(j order by oa desc) from (
        select l.opened_at oa, jsonb_build_object(
          'id', l.id, 'title', l.title, 'event_id', l.event_id, 'event_name', e.name, 'opened_at', l.opened_at,
          'present', (select count(*) from public.attendance a where a.list_id = l.id and not a.removed),
          'mine', (select count(*) from public.attendance a where a.list_id = l.id and not a.removed and a.marked_by = me),
          'location_check', l.location_check, 'radius_m', l.radius_m, 'rotating_qr', l.rotating_qr, 'rotation_seconds', l.rotation_seconds,
          'areas', case when cardinality(l.allowed_area_ids) = 0 or cardinality(l.allowed_area_ids) >= areas_total then 'all' else cardinality(l.allowed_area_ids)::text || ' of ' || areas_total end,
          'curve', coalesce((select jsonb_agg(c order by i) from (
              select g.i, (select count(*) from public.attendance a where a.list_id = l.id and not a.removed
                              and a.marked_at <= l.opened_at + (now() - l.opened_at) * (g.i / 12.0)::float8) c
                from generate_series(1, 12) g(i)) q), '[]'::jsonb)) j
          from public.lists l join public.events e on e.id = l.event_id
         where l.id = any(v_lists) and l.status = 'open' order by l.opened_at desc nulls last limit 3) z), '[]'::jsonb),
    'arrivals', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(p.full_name, 'Someone'), 'area', nullif(a.snapshot->>'area', ''), 'at', a.marked_at) order by a.marked_at desc)
                            from (select * from public.attendance where list_id = first_open and not removed order by marked_at desc limit 5) a
                            left join public.people p on p.id = a.person_id), '[]'::jsonb),
    'mine_recent', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', coalesce(p.full_name, 'Someone'), 'list', l.title, 'at', a.marked_at) order by a.marked_at desc)
                               from (select * from public.attendance where list_id = any(v_lists) and not removed and marked_by = me order by marked_at desc limit 4) a
                               join public.lists l on l.id = a.list_id left join public.people p on p.id = a.person_id), '[]'::jsonb),
    'open_signups', coalesce((select jsonb_agg(j order by ca desc) from (
        select sl.created_at ca, jsonb_build_object(
          'id', sl.id, 'title', sl.title, 'multi_day', sl.multi_day,
          'day', (select d.day from public.signup_days d where d.list_id = sl.id and d.is_open order by d.day desc limit 1),
          'people', (select count(*) from public.signup_entries e where e.list_id = sl.id and not e.removed and e.match_status <> 'pending'),
          'today', case when sl.multi_day
                     then (select count(*) from public.signup_marks m join public.signup_entries e on e.id = m.entry_id
                            where e.list_id = sl.id and not e.removed and e.match_status <> 'pending' and (m.marked_at at time zone tz)::date = today)
                     else (select count(*) from public.signup_entries e where e.list_id = sl.id and not e.removed and (e.created_at at time zone tz)::date = today) end,
          'pending', (select count(*) from public.signup_entries e where e.list_id = sl.id and not e.removed and e.match_status = 'pending')) j
          from public.signup_lists sl where sl.id = any(v_signups) and sl.status = 'open' order by sl.created_at desc limit 3) z), '[]'::jsonb),
    'open_trackers', coalesce((select jsonb_agg(j order by od desc) from (
        select d.on_date od, jsonb_build_object(
          'id', tl.id, 'event_id', tl.event_id, 'title', tl.title, 'event_name', te.name, 'date', d.on_date,
          'ticks', (select count(*) from public.tracker_marks mk where mk.date_id = d.id),
          'expected', tl.expected,
          'people', (select count(*) from public.tracker_entries x where x.list_id = tl.id and not x.removed)) j
          from public.tracker_dates d join public.tracker_lists tl on tl.id = d.list_id join public.tracker_events te on te.id = tl.event_id
         where tl.id = any(v_trackers) and d.is_open and d.removed_at is null order by d.on_date desc limit 3) z), '[]'::jsonb),
    'tracker_progress', (select jsonb_build_object('id', tl.id, 'event_id', tl.event_id, 'title', tl.title, 'expected', tl.expected,
          'dates', coalesce((select jsonb_agg(jsonb_build_object('date', x.on_date, 'ticks', x.n) order by x.on_date desc) from (
              select d.on_date, (select count(*) from public.tracker_marks mk where mk.date_id = d.id) n
                from public.tracker_dates d where d.list_id = tl.id and d.removed_at is null and (d.is_open or d.ever_opened)
               order by d.on_date desc limit 3) x), '[]'::jsonb),
          'people', (select count(*) from public.tracker_entries e where e.list_id = tl.id and not e.removed))
        from public.tracker_lists tl where tl.id = first_tracker),
    'attention', att,
    'my_lists', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status, 'event_name', e.name,
          'total', (select count(*) from public.attendance a where a.list_id = l.id and not a.removed))
          order by (l.status = 'open') desc, coalesce(l.opened_at, l.created_at) desc)
        from public.lists l join public.events e on e.id = l.event_id where l.id = any(v_lists)), '[]'::jsonb),
    'event_lists', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status,
          'total', (select count(*) from public.attendance a where a.list_id = l.id and not a.removed)) order by coalesce(l.opened_at, l.created_at))
        from public.lists l where l.id = any(v_lists) and l.event_id = ev), '[]'::jsonb),
    'event_stats', (select jsonb_build_object(
          'total', coalesce(sum(t), 0), 'highest', coalesce(max(t), 0), 'held', count(*) filter (where st in ('open', 'closed')),
          'average', coalesce(round(avg(t) filter (where st in ('open', 'closed'))), 0),
          'people', (select count(distinct a.person_id) from public.attendance a join public.lists l2 on l2.id = a.list_id
                      where l2.id = any(v_lists) and l2.event_id = ev and not a.removed),
          'highest_title', (select x.title from (select l3.title, (select count(*) from public.attendance a where a.list_id = l3.id and not a.removed) n
                              from public.lists l3 where l3.id = any(v_lists) and l3.event_id = ev) x order by x.n desc limit 1))
        from (select l.status st, (select count(*) from public.attendance a where a.list_id = l.id and not a.removed) t
                from public.lists l where l.id = any(v_lists) and l.event_id = ev) q),
    'focus', (select jsonb_build_object('id', l.id, 'title', l.title,
          'areas', coalesce((select jsonb_agg(jsonb_build_object('name', nm, 'n', n) order by n desc) from (
              select coalesce(nullif(a.snapshot->>'area', ''), 'Not set') nm, count(*) n from public.attendance a
               where a.list_id = l.id and not a.removed group by 1 order by 2 desc limit 6) q), '[]'::jsonb),
          'voices', coalesce((select jsonb_agg(jsonb_build_object('name', nm, 'n', n) order by n desc) from (
              select coalesce(nullif(a.snapshot->>'voice_part', ''), 'Not set') nm, count(*) n from public.attendance a
               where a.list_id = l.id and not a.removed group by 1 order by 2 desc limit 6) q), '[]'::jsonb))
        from public.lists l where l.id = focus),
    'signup_focus', (select jsonb_build_object('id', sl.id, 'title', sl.title, 'multi_day', sl.multi_day,
          'voices', coalesce((select jsonb_agg(jsonb_build_object('name', nm, 'n', n) order by n desc) from (
              select coalesce(v.name, 'Not set') nm, count(*) n from public.signup_entries e left join public.voice_parts v on v.id = e.voice_part_id
               where e.list_id = sl.id and not e.removed and e.match_status <> 'pending' group by 1 order by 2 desc limit 6) q), '[]'::jsonb))
        from public.signup_lists sl where sl.id = sg)
  );
end $$;
grant execute on function public.role_dashboard(uuid) to authenticated;
