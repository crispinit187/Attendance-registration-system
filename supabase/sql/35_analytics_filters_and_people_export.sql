-- 1. Sign-up analytics for chosen days (one, several or all) and chosen areas (including "Not set").
-- 2. The people shown in the "split a district" dialog also carry their area and voice part.
-- 3. A People export can be written to the audit log.
-- Run AFTER 34_move_people_between_groups.sql. Safe to run again.

-- The old two-argument version is replaced by one that also takes days and areas.
drop function if exists public.signup_analytics(uuid, uuid);
create or replace function public.signup_analytics(
  p_list uuid, p_day uuid default null, p_days uuid[] default null, p_areas uuid[] default null, p_area_unset boolean default false
) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare r text; l public.signup_lists%rowtype; dd date; dds date[]; n_days int; sel uuid[]; filt boolean; area_names jsonb;
begin
  r := public._signup_staff(p_list);
  if r = 'registrar' then raise exception 'You do not have permission to do that.'; end if;
  select * into l from public.signup_lists where id = p_list;

  sel := case when coalesce(cardinality(p_days), 0) > 0 then (select array_agg(distinct x) from unnest(p_days) x)
              when p_day is not null then array[p_day] else null end;
  if sel is not null then
    select array_agg(d.day order by d.day) into dds from public.signup_days d where d.list_id = p_list and d.id = any(sel);
    if coalesce(cardinality(dds), 0) <> cardinality(sel) then raise exception 'That day is not on this list.'; end if;
    if cardinality(dds) = 1 then dd := dds[1]; end if;
  end if;
  select count(*) into n_days from public.signup_days where list_id = p_list;

  filt := coalesce(cardinality(p_areas), 0) > 0 or coalesce(p_area_unset, false);
  area_names := case when filt then
      coalesce((select jsonb_agg(a.name order by a.name) from public.areas a where a.id = any(coalesce(p_areas, '{}'))), '[]'::jsonb)
      || case when p_area_unset then '["Not set"]'::jsonb else '[]'::jsonb end
    else null end;

  return (
    with pop as (
      select e.id, e.area_id, e.district_group_id, e.voice_part_id, e.title_id, e.contact, e.source, e.match_status, e.forced,
             case when l.multi_day
                  then (select min(m.marked_at) from public.signup_marks m where m.entry_id = e.id and (sel is null or m.day_id = any(sel)))
                  else e.created_at end as ts,
             (select count(*) from public.signup_marks m where m.entry_id = e.id) as marks
        from public.signup_entries e
       where e.list_id = p_list and not e.removed and e.match_status <> 'pending'
         and (not filt or e.area_id = any(coalesce(p_areas, '{}')) or (coalesce(p_area_unset, false) and e.area_id is null))
    ), pp as (select * from pop where ts is not null)
    select jsonb_build_object(
      'title', l.title, 'multi_day', l.multi_day, 'day', dd, 'day_count', n_days,
      'day_dates', case when sel is null then null else to_jsonb(dds) end, 'area_filter', area_names,
      'total', (select count(*) from pp),
      'pending', (select count(*) from public.signup_entries e where e.list_id = p_list and not e.removed and e.match_status = 'pending'
                    and (not filt or e.area_id = any(coalesce(p_areas, '{}')) or (coalesce(p_area_unset, false) and e.area_id is null))),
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
                           where m.day_id = d.id and not e.removed and e.match_status <> 'pending'
                             and (not filt or e.area_id = any(coalesce(p_areas, '{}')) or (coalesce(p_area_unset, false) and e.area_id is null)))) order by d.day)
                  from public.signup_days d where d.list_id = p_list and (sel is null or d.id = any(sel))), '[]'::jsonb)
              else coalesce((select jsonb_agg(jsonb_build_object('day', dy, 'present', n) order by dy)
                               from (select (ts at time zone 'Africa/Lusaka')::date dy, count(*) n from pp group by 1) x), '[]'::jsonb) end,
      'returning', case when l.multi_day then jsonb_build_object(
          'once', (select count(*) from pop where marks = 1),
          'several', (select count(*) from pop where marks >= 2 and marks < greatest(n_days, 2)),
          'every', (select count(*) from pop where n_days >= 2 and marks >= n_days),
          'new_today', case when dd is null then null else (select count(*) from pp where not exists
                         (select 1 from public.signup_marks m join public.signup_days d2 on d2.id = m.day_id
                           where m.entry_id = pp.id and d2.day < dd)) end,
          'returning_today', case when dd is null then null else (select count(*) from pp where exists
                         (select 1 from public.signup_marks m join public.signup_days d2 on d2.id = m.day_id
                           where m.entry_id = pp.id and d2.day < dd)) end)
        else null end
    )
  );
end $$;
grant execute on function public.signup_analytics(uuid, uuid, uuid[], uuid[], boolean) to authenticated;

-- The people in the split dialog, now with area and voice part.
create or replace function public.district_split_people(p_group uuid, p_name text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare k text := public.normalize_district(p_name);
begin
  perform public.need_role(array['admin']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.full_name, 'contact', x.contact, 'hint', x.hint,
                                                       'area', x.area, 'voice', x.voice) order by x.hint desc, x.full_name)
    from (select p.id, p.full_name, p.contact, a.name as area, v.name as voice,
                 (char_length(k) >= 2 and exists (select 1 from public.attendance att
                    where att.person_id = p.id and public.normalize_district(att.snapshot->>'district') = k)) as hint
            from public.people p
            left join public.areas a on a.id = p.area_id
            left join public.voice_parts v on v.id = p.voice_part_id
           where p.district_group_id = p_group and not p.archived and p.merged_into is null
           order by hint desc, p.full_name limit 3000) x), '[]'::jsonb);
end $$;
grant execute on function public.district_split_people(uuid, text) to authenticated;

-- A People export, written to the audit log (admins only).
create or replace function public.log_people_export(p_format text, p_details jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.need_role(array['admin']);
  perform public.log_action('export', 'people', 'all', coalesce(p_details, '{}'::jsonb) || jsonb_build_object('format', p_format, 'name', 'People'));
end $$;
grant execute on function public.log_people_export(text, jsonb) to authenticated;
