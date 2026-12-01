-- Multi-day sign-ups, part 1 of 2: the tables. A sign-up list can be set to "Track across several days":
-- staff add dates and open or close each one, people sign up on the open date, and the same person
-- signing up again on another date is recognised (see 25_signup_multi_day.sql).
-- Ordinary one-day sign-up lists are not touched. Run AFTER 22_recent_actions.sql. Safe to run again.

alter table public.signup_lists add column if not exists multi_day boolean not null default false;

create table if not exists public.signup_days (
  id         uuid primary key default gen_random_uuid(),
  list_id    uuid not null references public.signup_lists(id) on delete cascade,
  day        date not null,
  is_open    boolean not null default false,
  opened_at  timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (list_id, day)
);
create index if not exists signup_days_list on public.signup_days (list_id);

-- match_status (multi-day lists only):
--   new       first time this person signed up
--   matched   recognised on a later day and joined to the existing entry
--   pending   doubtful match: waits for a manager and does not count as present until confirmed
--   separate  a manager confirmed it is a different person from the look-alike
alter table public.signup_entries add column if not exists match_status text not null default 'new';
alter table public.signup_entries drop constraint if exists signup_entries_match_status_check;
alter table public.signup_entries add constraint signup_entries_match_status_check
  check (match_status in ('new', 'matched', 'pending', 'separate'));
alter table public.signup_entries add column if not exists match_with uuid references public.signup_entries(id) on delete set null;
create index if not exists signup_entries_pending on public.signup_entries (list_id) where match_status = 'pending';

-- One row per person per day they were present
create table if not exists public.signup_marks (
  id        uuid primary key default gen_random_uuid(),
  entry_id  uuid not null references public.signup_entries(id) on delete cascade,
  day_id    uuid not null references public.signup_days(id) on delete cascade,
  marked_at timestamptz not null default now(),
  source    text not null check (source in ('public', 'staff')),
  marked_by uuid references auth.users(id) on delete set null,
  unique (entry_id, day_id)
);
create index if not exists signup_marks_day on public.signup_marks (day_id);

-- Everything goes through the functions; nobody reads these tables directly
alter table public.signup_days  enable row level security;
alter table public.signup_marks enable row level security;
