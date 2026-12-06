-- 32: one-time catch-up. Gives every sign-up that is not linked to People yet the same treatment as new sign-ups
-- (see 31). Safe to run more than once: sign-ups already linked, removed or waiting for review are skipped.
select count(*) as signups_checked from (select public._signup_autolink(id) from public.signup_entries
  where person_id is null and not removed and match_status <> 'pending') q;
select count(*) as people_created_from_signups from public.people where from_signup;
