-- Analytics for a sign-up list: counts by district, area, voice part and title, how people signed up, sign-ups by
-- hour and by day, and (for several-day lists) who came once, several times or every day.
-- p_day null = all days. On a several-day list people waiting for review are left out of every count and are
-- reported separately. Admins, event managers and list managers on that list only (not registrars).
-- Run AFTER 26_signup_district_and_multi_day_switch.sql. Safe to run again.
create or replace function public.signup_analytics(p_list uuid, p_day uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare r text; l public.signup_lists%rowtype; dd date; n_days int;
begin
  r := public._signup_staff(p_list);
  if r = 'registrar' then raise exception 'You do not have permission to do that.'; end if;
  select * into l from public.signup_lists where id = p_list;
  if p_day is not null then
    select day into dd from public.signup_days where id = p_day and list_id = p_list;
    if dd is null then raise exception 'That day is not on this list.'; end if;
  end if;
  select count(*) into n_days from public.signup_days where list_id = p_list;

  return (
    with pop as (
      select e.id, e.area_id, e.district_group_id, e.voice_part_id, e.title_id, e.contact, e.source, e.match_status, e.forced,
             case when l.multi_day
                  then (select min(m.marked_at) from public.signup_marks m where m.entry_id = e.id and (p_day is null or m.day_id = p_day))
                  else e.created_at end as ts,
             (select count(*) from public.signup_marks m where m.entry_id = e.id) as marks
        from public.signup_entries e
       where e.list_id = p_list and not e.removed and e.match_status <> 'pending'
    ), pp as (select * from pop where ts is not null)
    select jsonb_build_object(
      'title', l.title, 'multi_day', l.multi_day, 'day', dd, 'day_count', n_days,
      'total', (select count(*) from pp),
      'pending', (select count(*) from public.signup_entries where list_id = p_list and not removed and match_status = 'pending'),
      'with_phone', (select count(*) from pp where contact is not null),
      'matched', (select count(*) from pp where match_status = 'matched'),
      'forced', (select count(*) from pp where forced),
      'districts', coalesce((select jsonb_agg(jsonb_build_object('name', nm, 'n', n) order by n desc, nm)
                               from (select coalesce(g.name, 'Not set') nm, count(*) n from pp left join public.district_groups g on g.id = pp.district_group_id group by 1) x), '[]'::jsonb),
      'areas', coalesce((select jsonb_agg(jsonb_build_object('name', nm, 'n', n) order by n desc, nm)
                           from (select coalesce(a.name, 'Not set') nm, count(*) n from pp left join public.areas a on a.id = pp.area_id group by 1) x), '[]'::jsonb),
      'voices', coalesce((select jsonb_agg(jsonb_build_object('name', nm, 'n', n) order by n desc, nm)
                            from (select coalesce(v.name, 'Not set') nm, count(*) n from pp left join public.voice_parts v on v.id = pp.voice_part_id group by 1) x), '[]'::jsonb),
      'titles', coalesce((select jsonb_agg(jsonb_build_object('name', nm, 'n', n) order by n desc, nm)
                            from (select coalesce(t.name, 'Not set') nm, count(*) n from pp left join public.titles t on t.id = pp.title_id group by 1) x), '[]'::jsonb),
      'sources', coalesce((select jsonb_object_agg(source, n) from (select source, count(*) n from pp group by 1) x), '{}'::jsonb),
      'hours', coalesce((select jsonb_agg(jsonb_build_object('hour', h, 'n', n) order by h)
                           from (select extract(hour from ts at time zone 'Africa/Lusaka')::int h, count(*) n from pp group by 1) x), '[]'::jsonb),
      'days', case when l.multi_day then coalesce((
                select jsonb_agg(jsonb_build_object('day', d.day, 'present',
                         (select count(*) from public.signup_marks m join public.signup_entries e on e.id = m.entry_id
                           where m.day_id = d.id and not e.removed and e.match_status <> 'pending')) order by d.day)
                  from public.signup_days d where d.list_id = p_list), '[]'::jsonb)
              else coalesce((select jsonb_agg(jsonb_build_object('day', dy, 'present', n) order by dy)
                               from (select (ts at time zone 'Africa/Lusaka')::date dy, count(*) n from pp group by 1) x), '[]'::jsonb) end,
      'returning', case when l.multi_day then jsonb_build_object(
          'once', (select count(*) from pop where marks = 1),
          'several', (select count(*) from pop where marks >= 2 and marks < greatest(n_days, 2)),
          'every', (select count(*) from pop where n_days >= 2 and marks >= n_days),
          'new_today', case when p_day is null then null else (select count(*) from pp where not exists
                         (select 1 from public.signup_marks m join public.signup_days d2 on d2.id = m.day_id
                           where m.entry_id = pp.id and d2.day < dd)) end,
          'returning_today', case when p_day is null then null else (select count(*) from pp where exists
                         (select 1 from public.signup_marks m join public.signup_days d2 on d2.id = m.day_id
                           where m.entry_id = pp.id and d2.day < dd)) end)
        else null end
    )
  );
end $$;
grant execute on function public.signup_analytics(uuid, uuid) to authenticated;
