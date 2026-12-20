-- 43: the public form could not load the choirs.
-- signup_choir_options was declared STABLE yet logs the request (a write), and it rate-limited by the signed-in user,
-- which a first-time visitor does not have. It now behaves like signup_district_options: volatile, limited by IP.
create or replace function public.signup_choir_options(p_code text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare l public.signup_lists%rowtype; ip text;
begin
  ip := public._client_ip();
  if ip <> 'unknown' then perform public.rate_check_key('signup_choirs_ip:' || ip, 120, 600); end if;
  l := public._signup_resolve(p_code);
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.sort, c.name)
                     from public.choirs c where c.id = any (l.choir_ids) and c.active), '[]'::jsonb);
end $$;
grant execute on function public.signup_choir_options(text) to anon, authenticated;
