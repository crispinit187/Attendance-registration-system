-- Reviewers can be given a sign-up list and then VIEW it: the entries, Details, Analytics and exports.
-- They cannot add, edit, merge, remove, open/close or change anything, and they do not see contact numbers.
-- A reviewer only sees the sign-up lists granted to them (the "all" setting does not apply to sign-ups).
-- Run AFTER 40. Safe to run again. Do not re-run older SQL files after it.

-- Rewrites an existing function by exact text replacement; it fails loudly if the text it expects is not there.
create or replace function pg_temp._rv_patch(p_name text, p_pairs text[]) returns void
language plpgsql as $$
declare f record; d text; n text; i int;
begin
  for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = p_name loop
    d := pg_get_functiondef(f.oid); n := d; i := 1;
    while i < array_length(p_pairs, 1) loop
      if position(p_pairs[i] in n) = 0 and position(p_pairs[i + 1] in n) = 0 then
        raise exception 'Could not extend function %: expected text not found', p_name;
      end if;
      n := replace(n, p_pairs[i], p_pairs[i + 1]);
      i := i + 2;
    end loop;
    if n <> d then execute n; end if;
  end loop;
end $$;

-- Who may see a sign-up list: reviewers only through a grant on that list
select pg_temp._rv_patch('signup_access', array[
  $q$           or (a.role in ('registrar', 'manager', 'list_manager')$q$,
  $q$           or (a.role = 'reviewer' and exists (select 1 from public.reviewer_grants g
                                               where g.account_id = a.id and g.signup_list_id = p_signup))
           or (a.role in ('registrar', 'manager', 'list_manager')$q$
]);

-- Same checks as _signup_staff, but a reviewer may pass (reading only)
create or replace function public._signup_viewer(p_list uuid) returns text
language plpgsql stable security definer set search_path = public, extensions as $$
declare r text; l public.signup_lists%rowtype;
begin
  r := public.need_role(array['admin', 'registrar', 'manager', 'list_manager', 'reviewer']);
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
revoke all on function public._signup_viewer(uuid) from public, anon;
grant execute on function public._signup_viewer(uuid) to authenticated;

-- Read functions
select pg_temp._rv_patch('_signup_get_base', array[
  $q$need_role(array['admin', 'registrar', 'manager', 'list_manager'])$q$, $q$need_role(array['admin', 'registrar', 'manager', 'list_manager', 'reviewer'])$q$,
  $q$if r in ('manager', 'list_manager') and not$q$, $q$if r in ('manager', 'list_manager', 'reviewer') and not$q$
]);
select pg_temp._rv_patch('signup_lists_overview', array[
  $q$need_role(array['admin', 'registrar', 'manager', 'list_manager'])$q$, $q$need_role(array['admin', 'registrar', 'manager', 'list_manager', 'reviewer'])$q$,
  $q$(r in ('manager', 'list_manager') and$q$, $q$(r in ('manager', 'list_manager', 'reviewer') and$q$
]);
select pg_temp._rv_patch('signup_entries', array[
  $q$need_role(array['admin', 'registrar', 'manager', 'list_manager'])$q$, $q$need_role(array['admin', 'registrar', 'manager', 'list_manager', 'reviewer'])$q$,
  $q$if r in ('manager', 'list_manager') and not$q$, $q$if r in ('manager', 'list_manager', 'reviewer') and not$q$
]);
select pg_temp._rv_patch('signup_grid',      array[$q$_signup_staff(p_list)$q$, $q$_signup_viewer(p_list)$q$]);
select pg_temp._rv_patch('signup_analytics', array[$q$_signup_staff(p_list)$q$, $q$_signup_viewer(p_list)$q$]);

-- Giving a reviewer a sign-up list
select pg_temp._rv_patch('grant_access', array[
  $q$if p_signup is not null and a.role not in ('registrar', 'manager', 'list_manager') then raise exception 'Only registrars, event managers and list managers work with sign-up lists.'; end if;$q$,
  $q$if p_signup is not null and a.role not in ('registrar', 'reviewer', 'manager', 'list_manager') then raise exception 'Only registrars, reviewers, event managers and list managers work with sign-up lists.'; end if;$q$
]);

-- Changing someone to a reviewer now keeps the sign-up lists they were given
do $$
declare d text; n text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'change_role';
  n := regexp_replace(d, E'\\s+or \\(p_role = ''reviewer'' and g\\.signup_list_id is not null\\)\\)', ')');
  if n = d and d like '%p_role = ''reviewer'' and g.signup_list_id is not null%' then
    raise exception 'Could not extend function change_role: expected text not found';
  end if;
  if n <> d then execute n; end if;
end $$;

-- Reviewers may record that they exported a sign-up list
select pg_temp._rv_patch('log_export', array[
  $q$if p_scope = 'signup' and r not in ('admin', 'manager') then$q$,
  $q$if p_scope = 'signup' and r not in ('admin', 'manager', 'reviewer') then$q$
]);
