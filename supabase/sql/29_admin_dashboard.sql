-- 29: everything the admin dashboard shows, in one call.
--  * admin_dashboard(p_event): admins only. Returns the live numbers, what is open right now (attendance lists, sign-up lists,
--    tracker dates), the things that need attention, the chart data for one event, and the latest activity.
--    p_event is the event to chart; when empty it uses the event of the newest open list, else the newest event.
-- Run after 28. Safe to run more than once.

create or replace function public.admin_dashboard(p_event uuid default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  tz constant text := 'Africa/Lusaka';
  today date := (now() at time zone tz)::date;
  ev uuid; focus uuid; sg uuid; n_dups int := 0; n_review int; n_late int; areas_total int;
  present_now int; s_today int; s_yesterday int; att jsonb := '[]'::jsonb;
  long_n int; long_title text; long_hours int;
begin
  perform public.need_role(array['admin']);

  ev := coalesce(p_event,
    (select l.event_id from public.lists l join public.events e on e.id = l.event_id
      where l.status = 'open' and e.archived_at is null order by l.opened_at desc nulls last limit 1),
    (select id from public.events where archived_at is null order by created_at desc limit 1));
  select count(*) into areas_total from public.areas where active;

  select coalesce(sum((select count(*) from public.attendance a where a.list_id = l.id and not a.removed)), 0)::int
    into present_now from public.lists l where l.status = 'open';

  -- Sign-ups of today and yesterday (a person counts once per day): several-day lists by mark, one-day lists by when they signed up
  select coalesce(sum(c), 0)::int into s_today from (
    select count(*) c from public.signup_marks m join public.signup_entries e on e.id = m.entry_id
      where not e.removed and e.match_status <> 'pending' and (m.marked_at at time zone tz)::date = today
    union all
    select count(*) from public.signup_entries e join public.signup_lists sl on sl.id = e.list_id
      where not sl.multi_day and not e.removed and (e.created_at at time zone tz)::date = today) q;
  select coalesce(sum(c), 0)::int into s_yesterday from (
    select count(*) c from public.signup_marks m join public.signup_entries e on e.id = m.entry_id
      where not e.removed and e.match_status <> 'pending' and (m.marked_at at time zone tz)::date = today - 1
    union all
    select count(*) from public.signup_entries e join public.signup_lists sl on sl.id = e.list_id
      where not sl.multi_day and not e.removed and (e.created_at at time zone tz)::date = today - 1) q;

  -- Needs attention
  select count(*) into n_review from public.signup_entries where not removed and match_status = 'pending';
  select count(*) into n_late from public.late_marks where status = 'pending';
  begin n_dups := coalesce(jsonb_array_length(public.people_duplicates()), 0); exception when others then n_dups := 0; end;
  select count(*), min(l.title), max(extract(epoch from now() - l.opened_at) / 3600)::int into long_n, long_title, long_hours
    from public.lists l where l.status = 'open' and l.opened_at < now() - interval '8 hours';

  if n_review > 0 then att := att || jsonb_build_array(jsonb_build_object('key', 'review', 'count', n_review, 'label', 'Sign-ups waiting for review',
    'detail', (select string_agg(distinct sl.title, ', ') from public.signup_entries e join public.signup_lists sl on sl.id = e.list_id where not e.removed and e.match_status = 'pending'))); end if;
  if n_dups > 0 then att := att || jsonb_build_array(jsonb_build_object('key', 'duplicates', 'count', n_dups, 'label', 'Possible duplicate people', 'detail', 'Same name or phone, different records')); end if;
  if n_late > 0 then att := att || jsonb_build_array(jsonb_build_object('key', 'late', 'count', n_late, 'label', 'Late marks to approve',
    'detail', (select string_agg(distinct l.title, ', ') from public.late_marks lm join public.lists l on l.id = lm.list_id where lm.status = 'pending'))); end if;
  if long_n > 0 then att := att || jsonb_build_array(jsonb_build_object('key', 'long_open', 'count', long_n, 'hours', long_hours,
    'label', case when long_n = 1 then 'A list has been open for ' || long_hours || ' hours' else long_n || ' lists have been open for over 8 hours' end, 'detail', long_title)); end if;

  -- The list whose area figures are shown: the open one, else the latest with attendance
  select l.id into focus from public.lists l
   where l.event_id = ev and l.status <> 'archived'
   order by (l.status = 'open') desc,
            (exists (select 1 from public.attendance a where a.list_id = l.id and not a.removed)) desc,
            coalesce(l.opened_at, l.created_at) desc limit 1;
  -- The sign-up list whose voice parts are shown: the open one, else the newest
  select id into sg from public.signup_lists order by (status = 'open') desc, created_at desc limit 1;

  return jsonb_build_object(
    'event_id', ev,
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by created_at desc) from public.events where archived_at is null), '[]'::jsonb),
    'strip', jsonb_build_object(
      'present_now', present_now, 'signed_today', s_today, 'signed_yesterday', s_yesterday,
      'people', (select count(*) from public.people where not archived and merged_into is null),
      'with_accounts', (select count(*) from public.accounts a where a.person_id is not null and not a.disabled),
      'attention', (select coalesce(sum((x->>'count')::int), 0) from jsonb_array_elements(att) x),
      'attention_kinds', jsonb_array_length(att)),
    'open_lists', coalesce((select jsonb_agg(j order by oa desc) from (
        select l.opened_at oa, jsonb_build_object(
          'id', l.id, 'title', l.title, 'event_id', l.event_id, 'event_name', e.name, 'opened_at', l.opened_at,
          'present', (select count(*) from public.attendance a where a.list_id = l.id and not a.removed),
          'location_check', l.location_check, 'radius_m', l.radius_m, 'rotating_qr', l.rotating_qr, 'rotation_seconds', l.rotation_seconds,
          'areas', case when cardinality(l.allowed_area_ids) = 0 or cardinality(l.allowed_area_ids) >= areas_total then 'all' else cardinality(l.allowed_area_ids)::text || ' of ' || areas_total end,
          'curve', coalesce((select jsonb_agg(c order by i) from (
              select g.i, (select count(*) from public.attendance a where a.list_id = l.id and not a.removed
                              and a.marked_at <= l.opened_at + (now() - l.opened_at) * (g.i / 12.0)::float8) c
                from generate_series(1, 12) g(i)) q), '[]'::jsonb)) j
          from public.lists l join public.events e on e.id = l.event_id
         where l.status = 'open' order by l.opened_at desc nulls last limit 3) z), '[]'::jsonb),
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
          from public.signup_lists sl where sl.status = 'open' order by sl.created_at desc limit 3) z), '[]'::jsonb),
    'open_trackers', coalesce((select jsonb_agg(j order by od desc) from (
        select d.on_date od, jsonb_build_object(
          'id', tl.id, 'event_id', tl.event_id, 'title', tl.title, 'event_name', te.name, 'date', d.on_date,
          'ticks', (select count(*) from public.tracker_marks mk where mk.date_id = d.id),
          'expected', tl.expected,
          'people', (select count(*) from public.tracker_entries x where x.list_id = tl.id and not x.removed)) j
          from public.tracker_dates d join public.tracker_lists tl on tl.id = d.list_id join public.tracker_events te on te.id = tl.event_id
         where d.is_open and d.removed_at is null and te.archived_at is null order by d.on_date desc limit 3) z), '[]'::jsonb),
    'attention', att,
    'event_lists', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status,
          'total', (select count(*) from public.attendance a where a.list_id = l.id and not a.removed)) order by coalesce(l.opened_at, l.created_at))
        from public.lists l where l.event_id = ev and l.status <> 'archived'), '[]'::jsonb),
    'focus', (select jsonb_build_object('id', l.id, 'title', l.title,
          'areas', coalesce((select jsonb_agg(jsonb_build_object('name', nm, 'n', n) order by n desc) from (
              select coalesce(nullif(a.snapshot->>'area', ''), 'Not set') nm, count(*) n from public.attendance a
               where a.list_id = l.id and not a.removed group by 1 order by 2 desc limit 6) q), '[]'::jsonb))
        from public.lists l where l.id = focus),
    'signup_focus', (select jsonb_build_object('id', sl.id, 'title', sl.title, 'multi_day', sl.multi_day,
          'voices', coalesce((select jsonb_agg(jsonb_build_object('name', nm, 'n', n) order by n desc) from (
              select coalesce(v.name, 'Not set') nm, count(*) n from public.signup_entries e left join public.voice_parts v on v.id = e.voice_part_id
               where e.list_id = sl.id and not e.removed and e.match_status <> 'pending' group by 1 order by 2 desc limit 6) q), '[]'::jsonb))
        from public.signup_lists sl where sl.id = sg),
    'recent', coalesce((select jsonb_agg(to_jsonb(r) order by r.id desc) from (
        select id, at, actor_id, actor_name, action, target_type, target_id, details from public.audit_log order by id desc limit 5) r), '[]'::jsonb)
  );
end $$;
grant execute on function public.admin_dashboard(uuid) to authenticated;
