-- 1) District suggestions on the public sign-up form.
--    A visitor typing a district gets the names that already exist, from the first letter, a few at a time.
--    It checks the sign-up code (so only someone with the real QR or link can ask), is rate limited, and returns
--    names only. A new district can still be typed; the matching on submit files near-spellings under the right one.
-- 2) "Track across several days" is never locked:
--    * switching ON a list that already has sign-ups asks for the first day (the sign-ups are marked present for it,
--      with the time they signed up). Without a date the call answers FIRST_DAY_NEEDED:<suggested date>.
--    * switching OFF is refused while the list has two or more days or sign-ups waiting for review; with a single day
--      it is allowed and that day is dropped.
-- Run AFTER 25_signup_multi_day.sql. Safe to run again.

create or replace function public.signup_suggest_districts(p_code text, p_q text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare l public.signup_lists%rowtype; n text; ip text; res jsonb;
begin
  l := public._signup_resolve(p_code);
  ip := public._client_ip();
  if ip <> 'unknown' then perform public.rate_check_key('signup_suggest_ip:' || ip, 300, 600); end if;
  perform public.rate_check_key('signup_suggest_list:' || l.id::text, 3000, 600);
  n := left(public.normalize_district(p_q), 60);
  if char_length(n) < 1 then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', x.gid, 'name', x.gname) order by x.score desc, x.gname), '[]'::jsonb)
    into res
    from (
      select g.id as gid, g.name as gname,
             (select max(similarity(v.variant, n)) from public.district_variants v where v.group_id = g.id) as score
        from public.district_groups g
       where exists (
         select 1 from public.district_variants v
          where v.group_id = g.id
            and (v.variant like n || '%' or v.variant like '% ' || n || '%' or similarity(v.variant, n) >= 0.35))
       order by score desc, g.name
       limit 6
    ) x;
  return res;
end $$;
grant execute on function public.signup_suggest_districts(text, text) to anon, authenticated;

drop function if exists public.signup_save(uuid, text, uuid[], uuid[], boolean, double precision, double precision, int, boolean, int, boolean);
create or replace function public.signup_save(
  p_id uuid, p_title text, p_voices uuid[], p_areas uuid[],
  p_location boolean, p_lat double precision, p_lng double precision, p_radius int,
  p_rotating boolean default false, p_rotation int default 30, p_multi_day boolean default false,
  p_first_day date default null
) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare
  lid uuid; l public.signup_lists%rowtype; want boolean := coalesce(p_multi_day, false);
  n_days int; n_entries int; sug date; did uuid;
begin
  lid := public._signup_save_base(p_id, p_title, p_voices, p_areas, p_location, p_lat, p_lng, p_radius, p_rotating, p_rotation);
  select * into l from public.signup_lists where id = lid for update;
  if l.multi_day is distinct from want then
    select count(*) into n_days from public.signup_days where list_id = lid;
    select count(*) into n_entries from public.signup_entries where list_id = lid and not removed;
    if want then
      if n_entries > 0 then
        sug := (least(coalesce(l.opened_at, now()), (select min(created_at) from public.signup_entries where list_id = lid and not removed))
                at time zone 'Africa/Lusaka')::date;
        if p_first_day is null then raise exception 'FIRST_DAY_NEEDED:%', sug; end if;
        insert into public.signup_days (list_id, day, is_open, opened_at, created_by)
        values (lid, p_first_day, l.status = 'open', case when l.status = 'open' then now() end, auth.uid())
        returning id into did;
        insert into public.signup_marks (entry_id, day_id, marked_at, source, marked_by)
        select e.id, did, e.created_at, case when e.source = 'public' then 'public' else 'staff' end, e.added_by
          from public.signup_entries e where e.list_id = lid and not e.removed;
      end if;
      update public.signup_lists set multi_day = true where id = lid;
    else
      if n_days >= 2 then
        raise exception 'This list has % days, so it cannot be switched back to one day.', n_days;
      end if;
      if exists (select 1 from public.signup_entries where list_id = lid and not removed and match_status = 'pending') then
        raise exception 'Some sign-ups are waiting for review. Decide on them in Review before switching back to one day.';
      end if;
      delete from public.signup_days where list_id = lid;
      update public.signup_lists set multi_day = false where id = lid;
    end if;
    perform public.log_action('signup.multi_day', 'signup', lid::text,
      jsonb_build_object('list', l.title, 'on', want, 'first_day', p_first_day));
  end if;
  return lid;
end $$;
grant execute on function public.signup_save(uuid, text, uuid[], uuid[], boolean, double precision, double precision, int, boolean, int, boolean, date) to authenticated;
