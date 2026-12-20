# Attendance Registration System

React website (hosted free on GitHub Pages) + Supabase (database, login, live updates, one small server function).

Roles: **member** (scans a QR to mark themselves), **registrar** (registers people at the venue, including people with no phone), **reviewer** (reports and exports for the events/lists an admin grants), **admin** (everything).

> Never put the Supabase **service_role key**, the **database password** or the **Gmail app password** in the code, in GitHub or in chat. The website only ever uses the public **anon** key.

---

## 1. Create the Supabase project
1. supabase.com → **New project**. Choose a name, a strong database password (save it in a password manager, you will not need it again) and the region closest to your users.
2. Wait about two minutes until it says the project is ready.

## 2. Create the database
In Supabase open **SQL Editor → New query**. Paste the whole contents of each file, **in this order**, and press **Run** after each one (each should say “Success”):

1. `supabase/sql/01_tables.sql`
2. `supabase/sql/02_functions.sql`
3. `supabase/sql/03_security_and_seed.sql`

Already running an older database? Instead run the newer files you have not run yet, in order: `05_event_and_entry_delete.sql`, `06_event_archive.sql`, `07_signup_rotating_qr.sql`, `08_member_undo.sql`, `09_account_status.sql`, `10_realtime.sql`, `11_access_scope.sql`, `12_event_manager.sql`, `13_change_role.sql`. (A fresh install does not need them; 01 to 03 already include everything.)

## 3. Login settings (Authentication)
- **URL Configuration**: Site URL = your final website address **without a trailing slash**, e.g. `https://YOURNAME.github.io/attendance-registration`. Add the same address (and `http://localhost:5173` for local testing) to **Redirect URLs**.
- **Sign In / Providers → Email**: keep *Confirm email* **on**. Minimum password length 8.
- **Emails → Templates**: for each of **Confirm signup**, **Invite user**, **Reset password** paste the matching file from `supabase/email-templates/` (HTML body). Subjects: “Confirm your email”, “You have been invited”, “Reset your password”.
- **Emails → SMTP Settings** (Gmail): turn on custom SMTP. Host `smtp.gmail.com`, port `465`, username = your Gmail address, password = a Google **App password** (Google Account → Security → 2-Step Verification → App passwords). Type it only into this Supabase screen. Sender = the same Gmail address.
  Gmail allows roughly 500 emails a day, which is plenty for sign-ups. Supabase's built-in sender is limited to a few emails an hour, so do set up SMTP before inviting people.
- **Sign In / Providers → Allow anonymous sign-ins**: turn **on**. The public sign-up page uses a hidden, temporary visitor session (no account, no password) so the database can rate-limit it. Keep the Turnstile check on as well.
- **Rate Limits**: raise **Anonymous sign-ins** (default 30 per hour per IP) to about 300, because a whole congregation may sign up from one venue network. Leave the rest at defaults.
- **Attack protection → CAPTCHA** (the “human check”): choose **Cloudflare Turnstile**. At dash.cloudflare.com → Turnstile → *Add widget* (domains: your GitHub Pages host and `localhost`), then paste the **secret key** into Supabase and keep the **site key** for step 7. This is free and shows no puzzles to normal users.

## 4. Deploy the invite function
This lets an admin create reviewer/registrar/admin accounts by email. It needs the Supabase CLI on your computer (one time):

```
npm install -g supabase
supabase login
supabase link --project-ref YOUR-PROJECT-REF
supabase functions deploy admin-create-user
```
(The project ref is the code in your project URL.) The function reads its secret key from Supabase itself; you do not enter any key.

## 5. Create the first admin
1. **Authentication → Users → Add user → Create new user**: your email and a temporary password, tick **Auto Confirm User**.
2. Open `supabase/sql/04_make_first_admin.sql`, replace `YOUR_EMAIL_HERE` with that email, paste it into the SQL Editor and Run. It should show one row with role `admin`.
3. On first sign-in the site asks you to choose your own password.

## 6. Live updates
Step 2 (`03_security_and_seed.sql`) already switches on live updates for the tables the screens watch (attendance, sign-ups, lists, events, people, accounts, audit log). If you ran an older version, run `10_realtime.sql` once. Screens refresh by themselves; timers are only a backup.

## 7. Put the site on GitHub Pages
1. Create a GitHub repository and push this folder to it (`.env` files are ignored by `.gitignore`).
2. Repo **Settings → Pages → Source: GitHub Actions**.
3. Repo **Settings → Secrets and variables → Actions → Variables** → add three **variables** (they are public values):
   - `VITE_SUPABASE_URL` (Supabase → Project Settings → API → Project URL)
   - `VITE_SUPABASE_ANON_KEY` (same page → the **anon / public** key. *Not* the service_role key)
   - `VITE_TURNSTILE_SITE_KEY` (the Cloudflare site key; leave empty to hide the human check)
4. Push to `main`. The workflow in `.github/workflows/deploy.yml` builds and publishes. The address appears under Settings → Pages.

## Working on it locally
```
copy .env.example .env.local     (then fill the three values)
npm install
npm run dev
```
`npm run build` type-checks and builds.

## How it behaves (quick reference)
- **One open list at a time**, enforced by the database. Opening a second one is refused with the name of the one that is open.
- **QR codes**: static (downloadable PNG from the list page) or **rotating** (shown live on the venue screen; photos of it stop working). Optional **location check** (default 200 m, set per list) and **area limits** per list.
- **Details at the time**: every attendance record stores a copy of the person's details, so editing a profile never changes history.
- **Removing** someone from a list (admin or registrar) and **archive → delete** of lists always ask for confirmation and are written to the **audit log**, as is every export.
- **Districts** are free text; similar spellings are grouped automatically (Lusaka East and Lusaka West are never mixed up). Admins can rename or merge groups.
- **Sign-up lists** (Sign-ups in the menu) are separate from attendance lists. An admin makes a list, picks which voice parts are offered (optional area limits and location check), and opens it. The public scans the QR code or opens the shared link (`#/join/<code>`), types title, name, area, district, voice part and optional contact, and needs no account. One switch opens or closes sign-ups (admin only, logged); a closed list shows "Sign-ups are closed" on the same link. Only one sign-up list is open at a time, independent of attendance lists. A sign-up list can optionally use a **rotating QR code** (admin sets the seconds, default 30): it is shown live on a venue screen (Show on screen), the screen shows no countdown or timing text, a photo stops working once the code moves on, and the shared link is not available for that list. A visitor who has opened the page can take up to about 10 minutes to fill the form.
- **Sign-up duplicates**: names are compared ignoring case, punctuation, titles and word order. Same name in the same district (or either district blank) is "already signed up" and blocked; a very similar name or the same name in another district asks "That is me / I am a different person". Staff can force an entry, which gets a "possible duplicate" badge.
- **Paste a list** (admin and registrar): one person per line, optional district, voice part, area and phone after the name; a preview flags duplicates before anything is saved. Staff can still paste or add while sign-ups are closed.
- **Entries** stay in their own section. Admin can **Create account** (adds the person and sends an invite) or **Merge into existing person**. Registrars see only the open list, never contact numbers, and can edit or remove only entries they added.
- **Link sharing**: Copy link / Share, or **Make a new link** (the old link and printed QR stop working). The link has exactly the same protections as the QR code, including the location check. Attendance lists also get a Copy link for static QR codes (not rotating ones).
- Members created by a registrar have no account. When an admin later creates an account for them (Accounts → Create account → Member → link person) all their records connect.

## Security notes
- Real protection is in the database (Row Level Security + functions). The website cannot do anything the signed-in role is not allowed to.
- Roles live in the `accounts` table, not in anything a user can edit.
- Sign-in, sign-up and password reset are protected by the Turnstile check and Supabase rate limits; marking attendance and searching are rate limited inside the database.
- Supabase free projects pause after about a week of no activity; opening the site (or the dashboard) wakes them.

## Access types and open lists

Registrars and reviewers each have an access type, set by the admin on the Accounts page (the three dots on a row, then Access):

- **All events and lists**: everything, including future ones (and every sign-up list for registrars).
- **Only what I select**: just the events, lists and, for registrars, sign-up lists the admin adds. Access can be added or removed at any time.

Several attendance lists and several sign-up lists can be open at the same time. If you run an older database, run `11_access_scope.sql` once and redeploy the function: `npx supabase functions deploy admin-create-user`.

## Event managers

An event manager is a fourth kind of staff account, for people who run some events and sign-up lists. Only an admin creates them and chooses what each one can work with (Accounts, the ⋯ menu on their row, Access and permissions: whole events and sign-up lists).

Inside what they were given, an event manager can create and edit lists, open and close registration, archive and delete lists, create and manage sign-up lists, mark and remove attendance, add people, see contact numbers and export to Excel or PDF. They cannot create events, and they have no Accounts, People, Setup, Districts or Audit log pages. They cannot give anyone access.

Each event and sign-up list shows "Managed by" with its event manager, plus the registrars and reviewers who were given it. Only an admin can change that team (Manage team on the event or sign-up list).

If you run an older database, run `12_event_manager.sql` once and redeploy the function: `npx supabase functions deploy admin-create-user`.

## Changing a role

An admin can switch an existing account to another role (Accounts, the ⋯ menu on the row, Change role). The sign-in, history and details stay. Access that still fits the new role is kept; the rest is removed, and the dialog says what will happen first. You cannot change your own role. Run `13_change_role.sql` once on an existing database.

## Trackers (Stage 1)
A separate **Trackers** section for events where people are ticked against dates without needing accounts. A tracker event holds lists (for example East, West, South, North); each list is a grid of people with a column per date.

**Setting up an existing system**
1. Run `supabase/sql/14_trackers.sql` once in the Supabase SQL Editor (it can safely be run twice). A brand new project runs 01, 02, 03, then 14.
2. Redeploy the invite function (it now knows the *list manager* role): `npx supabase functions deploy admin-create-user`.
3. Run `npm install` (new package `read-excel-file`, used for .xlsx import), then rebuild and push as usual.

**Roles**
- *List manager* (new): works with the tracker lists an admin gives them; adds date columns, imports spreadsheets, ticks people, removes and restores people, sees phone numbers.
- Event managers can be given tracker events. Registrars tick and add people; reviewers view only. Registrars and reviewers never see phone numbers.
- Give access from Accounts → Access and permissions, or from a tracker event's *Manage team* box.

**Spreadsheet import** (list or whole event): choose a .xlsx or .csv, match the columns, match unknown voice spellings (remembered afterwards), review new districts and congregations, preview, then Import. Imported people are saved in People. Nothing is merged automatically; look-alikes appear in **People → Possible duplicates**.

**Also new**: Congregations page (same spelling-matching as districts), optional Title, Events pages now show events first with lists, team and analytics inside each event, and a PDF analytics report for both attendance and tracker events.

## Stage 2: offline, undo, history, follow-up, search
**Setting up an existing system**: run `supabase/sql/15_stage2.sql` once in the Supabase SQL Editor (safe to run twice; a new project runs 01, 02, 03, 14, 15), then rebuild and push. No new packages. The app now has a manifest and a service worker, so it can be installed to a phone's home screen.

- **Working offline.** Open a tracker list or the registrar page while online once; it is remembered on that device. With no connection, ticks and registrar marks are saved on the device, shown in a banner, and sent automatically when the connection returns (or with *Send now*). Each mark carries its own id, so sending twice never records twice. Offline marking works for lists already opened and, for registrars, people already found by search. Adding brand-new people needs a connection.
- **Late marks.** A registrar mark made offline counts if it was made while the list was open (2 minutes of clock tolerance). One made before it opened or after it closed waits on the admin dashboard under *Late marks*, to approve or reject. Tracker ticks have no open window, so they always count and keep the time they were made.
- **My recent actions** (clock button in the header, for admins, managers, list managers and registrars): the last 3 days of what you did, with Undo for 24 hours (ticks, registrations, marks). Undo of a mark keeps the record as removed, and every undo is in the audit log.
- **Attendance history** per person: People → History (events and trackers).
- **Absent follow-up**: on a tracker list, *Absent* shows who missed a date (or the last 3), with Call and WhatsApp links for people who can see phone numbers, copy and CSV download.
- **Audit log** now searches by name, action or detail text, with a type filter and date range.
- **Search anywhere**: Ctrl+K (Cmd+K on Mac) or the magnifier in the header.

## List managers (single lists)

Run `supabase/sql/16_list_manager.sql` after `15_stage2.sql`. A list manager can now be given tracker lists, **one attendance list** (not a whole event) and sign-up lists, from Accounts → Access and permissions. On those lists they can open and close, show the QR and venue screen, mark people, remove and restore attendees, see phone numbers, export, and for sign-ups paste/review entries and turn them into people. They cannot create, edit or delete lists or events, give access, or approve late marks (admin only). Event managers can now also turn sign-up entries into people.

## Open and close dates (tracker)

Run `supabase/sql/17_open_close_dates.sql` after `16_list_manager.sql`. Every tracker date column is **closed** until an admin, event manager or list manager opens it (tap "Closed" under the date). Only open columns can be ticked or unticked, so nobody can back-date a tick. Several columns can be open at once. An admin can still tick a closed column; it is shown as an override and logged. A tick made offline while a column was open is accepted when it syncs later (judged by the time it was made); one made while closed is refused and listed as held. Importing into a closed column stays allowed for admins, event managers and list managers. Existing columns become closed when you run the SQL.

## Dates that have not started

Run `supabase/sql/18_started_dates.sql` after `17_open_close_dates.sql`. A tracker date counts in attendance figures (percentages, "attended every date", the trend, the absent follow-up, a person's history, the "N dates" counts) only once it has been **opened at least once** or already has ticks. A future date you only added, and never opened, is left out. It shows "Not opened" under its heading. Columns that existed before open/close keep counting because they have ticks.

## Round 3 changes (run `19`, `20`, `21` in the SQL editor, in order, after `18`)
- **Manage team** now lists people given only one list (shown as "only the list X"). (`19_tracker_team_lists.sql`)
- **Adding people to a tracker list:** people already on the list show first inside the panel with tick toggles, "Add as new person" comes after, and the new-person form warns before creating a name that is already on the list.
- **Typing dropdowns** for title, voice part, area, district and congregation: matches narrow as you type. District and congregation still accept a brand-new name. (`20_suggest_one_letter.sql` lets suggestions start from the first letter.)
- **Exports for one date:** both export dialogs have a Date picker (default All dates). With one date the files and the analytics report cover that day only; "Also list the people who were absent" is optional.
- **PDF exports** restyled (ink header bar, zebra rows, vector tick marks, footer with page numbers).
- **My account** (`/account`, person icon in the top bar for staff and admins): edit name and phone, change password (current password required), change email (a confirmation link goes to the new address; the old one keeps working until it is confirmed). (`21_my_account.sql` adds the phone column and keeps `accounts.email` in step with Auth.)
  - In Supabase, Authentication, Email templates, the **Change email address** template link must go to `{{ .SiteURL }}/#/auth/confirm?token_hash={{ .TokenHash }}&type=email_change`, like your other templates.
  - Authentication, Providers, Email: "Secure email change" on means both old and new addresses must confirm. Built-in email is rate-limited, so use custom SMTP in production.
- **Theme switch** blends with a circular reveal from the button (a plain fade on older browsers, none if the device asks for reduced motion).

## My recent actions (run `22_recent_actions.sql` after 21)
The panel now lists a week of your actions with "Load more", and records the actions that were missing: removing or restoring a person, adding, changing, removing or restoring a date column, opening or closing a column, and changing a title. Undo (24 hours) now also covers removing or restoring a person and opening or closing a column; date add, change and remove are listed but cannot be undone. Adding a person with dates says how many dates were chosen. Imports are not listed here (they stay in the audit log). Do not re-run `17_open_close_dates.sql` after 22.

## Expected number on a tracker list
The expected number is optional. Leave it empty and the analytics and PDF report compare attendance with the people registered on that list; set it and they compare with the expected number (no hidden default of 200).

## Phone layout
On phones the top bar keeps search and light/dark and puts recent actions, My account and sign out in a "..." menu. The admin bottom tabs show four sections and a "More" tab for the rest. The page can no longer grow wider than the screen.

## Add person on a sign-up list, and multi-day sign-ups (run `23`, `24`, `25` after `22`)
- **Add person** (button at the top of a sign-up list): admins, event managers, list managers and registrars can add someone who has no device, on lists they have access to. Search People first and add an existing person (no second copy), or fill in the form to create them in People and on the list in one step. A similar name or the same phone number is flagged first. Each addition is saved in the audit log. Sign-ups from the QR code or link never go into People by themselves.
- **Track across several days** (a list setting, only while the list is empty): managers add dates and open or close each one; people sign up on the open date. The same person on another date is recognised (name ignoring titles and word order, phone, district, area, voice part): a clear match is marked present for that day, no match is a new entry, and a doubtful match waits in **Review** (not counted) until an admin, event manager or list manager chooses "same person, merge" (picking which phone or district to keep) or "different people". The Days tab shows people down and days across with the time marked, summary figures, and Excel/PDF export.

## District suggestions on the sign-up form, and switching multi-day on or off (run `26` after `25`)
- The public sign-up form suggests existing districts from the first letter (a few at a time, rate limited, only for someone with the real QR or link). A new district can still be typed.
- "Track across several days" is never locked. Switching it on for a list that already has sign-ups asks which day they were made on (suggested: the day the list was opened) and marks everyone present for it. Switching it off is refused while the list has two or more days or sign-ups waiting for review.

## Sign-up analytics (run `27_signup_analytics.sql` after 26)
Each sign-up list has an **Analytics** tab for admins, event managers and list managers: a generated headline sentence, figure cards, bars with percentages by district, area, voice part and title, how people signed up, sign-ups by hour, and per-day figures. On a several-day list there is a day filter, a who-came-how-often chart and new-versus-returning for a chosen day; people waiting for review are left out. **PDF report** and **Excel** (one sheet each for summary, district, area, voice part, title, how they signed up, day and hour) follow the day chosen.

## One look for every PDF and Excel file
Every PDF the system makes is drawn by one shared builder, `src/lib/pdfDoc.ts`: Times for the title, headings and sentences, Helvetica for figures and tables, black on white with a single deep blue, numbered sections, hairline tables with no fills, flat thin charts, a running header and a page number. Every Excel file is written by `src/lib/book.ts`: a Summary sheet first, then the data sheets with a bold header row. Sign-up exports have an **Include analytics** option (on by default) that puts the figures, charts and detailed tables in the same file as the names, with a tick and the time marked for each day. New exports should use these two files so they cannot drift from the look.

## Editing a sign-up and merging two sign-ups (run `28_signup_edit_and_merge.sql` after 27)
- **Edit:** every person on a sign-up list (the Entries tab and the Days grid) has an **Edit** button for correcting name, title, area, voice part, district and phone. Admins, event managers and list managers can edit at any time; registrars while the list is open. Registrars never see phone numbers, so an empty phone box leaves the number as it is. Each change is written to the audit log with the old and new value. The Days grid now shows the voice part.
- **Merging:** when a sign-up looks like someone already on a several-day list, it waits in **Review**. For every detail that differs (name, phone, district, area, voice part) you choose the earlier value, the newer value (chosen first, as it is usually the correction) or type another one (name, phone and district). Phone numbers have a **Call** button. The choices are saved in the audit log. A sign-up confirmed as the same person by name and phone or district, but with a different area, voice part, district or title, now also goes to Review instead of silently keeping the old details.

## Admin dashboard (run `29_admin_dashboard.sql` after 28)
The admin home shows the live picture in one screen: quick actions, four key figures (present now, signed up today against yesterday, people on record, things needing attention), what is open right now (attendance list with its arrivals curve, sign-up list, tracker date), a list of things that need attention with a button for each, attendance across the event, area participation, sign-ups by voice part and the latest activity. All numbers come from one database call, `admin_dashboard`, which only admins may run. It refreshes by itself every 15 seconds and whenever something changes. Movement is soft and is switched off for people who ask their device for reduced motion.

## Home screens for event managers, list managers, registrars and reviewers (run `30_role_dashboards.sql` after 29)
Each role now opens on its own home screen, built from one database call, `role_dashboard`, which limits every figure to the events, lists, sign-up lists and tracker lists that person has been given.
- **Event manager** (`/manage`): present now, lists open, sign-ups today, things to act on (sign-ups to review, a list open too long), the open attendance list, sign-up and tracker, attendance across the event, areas and voice parts.
- **List manager** (`/manage`): the live count and arrivals for their open list, the latest arrivals, areas, and their lists with Open and Manage.
- **Registrar** (`/registrar`): the open list with their own count, Mark someone present (the marking screen is now at `/registrar/mark`), the venue screen, open sign-ups and their last marks with Undo.
- **Reviewer** (`/review`): read only overview with attendance across the event, tracker progress, areas and voice parts. The attendance table and reports are at `/review/attendance`.
Late marks stay admin-only, so they appear only on the admin dashboard.

## People from sign-ups, and merging districts (run `31_signup_people_and_district_merge.sql` after 30, then `32_signup_people_backfill.sql` once)
- A new sign-up now gets a People record straight away, so the person can be marked present. A clear match with someone already in People (same phone and a similar name, or the same name in the same district) is linked to that person instead. A doubtful match (a similar name and nothing else to confirm it) is left alone: an admin decides with "add to People" or "merge". Sign-ups waiting for review are not created until they are resolved.
- People created this way carry a "from sign-up" label, and the People page has an "Only from sign-ups" filter. Spelling mistakes show up on the Possible duplicates page and can be merged there.
- `32` does the same for the sign-ups that were already in the system. It is safe to run more than once.
- Merging two districts now also moves the sign-up entries, which fixes the "violates foreign key constraint" error.

## Undo a merge, split a district, stricter spelling match (run `33_district_undo_split.sql` after 32)
- Every district and congregation merge is now remembered, with no time limit. The Districts and Congregations pages list earlier merges, each with an Undo that brings the group back with the people, sign-ups and spellings that were moved. Anyone edited or moved again since stays where they are. Merges done before this update cannot be undone, because nothing was recorded.
- Districts has a Split button for a district that wrongly joined two places: name the new district, tick the spellings that belong to it, and choose the people. People who attended while it still had that name are ticked for you.
- The automatic spelling match no longer joins names that differ by a whole extra word, so "Lusaka Middle West" is no longer treated as "Lusaka West". Typing slips and the same words in another order still match. Congregations follow the same rule.

## Search everywhere, and moving people between districts or congregations (run `34_move_people_between_groups.sql` after 33)
- The People search looks in every column: name, title, area, district, congregation, voice part, phone, account status, "archived" and "from sign-up". Every word typed must be found somewhere, in any order, and phone numbers match however they are written ("0977 111" finds "+260 977 111 222").
- Districts and Congregations have a search box too. It searches the group name, its spellings and the names and phone numbers of the people in it.
- The number of people in a district or congregation is a button. It opens the list of those people (searchable, with "select all shown") and moves the chosen ones to another group or to a new one typed by hand. A typed name is used exactly as written. For districts the people's sign-ups move with them.
- Each move is remembered and listed under "Earlier moves of people", with an Undo. People who were changed again since stay where they are.

## Search and "Not set" filters on sign-ups and People (no SQL to run)

The sign-up Entries tab and the multi-day Days grid search every field (name, title, area, district, voice part, and phone for staff who may see it) and have Title, Area, Voice part and District filters, each with a "Not set" choice for people who left that field empty. People has the same kind of filters (title, area, district, congregation, voice part) and a "No phone number" box. A title is optional, so "Not set" is a normal value, not an error. In the sign-up analytics, "Not set" on any bar can be tapped to see who left that field empty, with an Edit button to fill it in if it is known.

## Area and day pickers, Exports page, written titles (run `35_analytics_filters_and_people_export.sql` after 34, then `36_title_groups.sql`)

- **Analytics:** the day picker now allows one, several or all days, and there is an Area picker (several areas, plus "Not set"). The figures, charts, PDF and Excel all follow the choice.
- **At a glance (Days tab):** choose which days the figures and bars cover.
- **Exports:** every export (attendance list, whole event, sign-up entries, multi-day grid, analytics and People) has an Area picker, and the file says which areas it covers. The Exports page has three sections: Attendance, Sign-up lists and People (admins). People exports are recorded in the audit log.
- **Written titles** (admin menu): titles people type themselves (for titles that ask for details) are grouped like districts. Similar spellings join one group, a group can be renamed or merged, people can be moved to another title from the number on each row, and every merge or move can be undone. The written title is always saved as the group's name. SQL 36 groups the titles already in People and sign-ups when it runs; it is safe to run again. A group that joined two different titles is fixed by moving the wrongly joined people to a new title.
- **Group and split dialogs** now label each detail: Area, Voice and Phone.

## Removing someone from a multi-day sign-up list (no SQL to run)

On the Days grid, admins and event managers get a **Remove** button on each row. It asks for a reason, which is saved in the audit log. Removed people stop counting for every day and appear under "Removed from this list", where **Restore** brings them back with the days they were marked.

## Missing fields on the sign-up and person forms (no SQL to run)

When someone taps the button with something missing or wrong, the page scrolls to the first such field, marks every one of them in red with a short message, and keeps a summary banner at the bottom. Each red mark fades away as soon as that field is fixed. The fields marked follow the form: Title is required on the public sign-up form and on member profiles, but optional when staff add someone; staff editing a sign-up only need a name. This covers the public sign-up page, the member details and profile forms, and the staff add-person and edit forms.

## Structure: Apostle Area, District, Congregation (run `37_structure_tree.sql` after 36)

The admin menu has a **Structure** page. Each district sits under one Apostle Area (the existing Areas list) and each congregation under one district. It is a strict tree: one parent each, and a group with no parent shows under **Unassigned**.

- **Tree:** open and close any branch (smooth animation), with people counts, a search box (names of groups, and of the people in them, including phone numbers) and Expand all / Collapse all. Tap a count to open the people in that area, district or congregation; for a district or congregation they can be moved on from there. Each district and congregation has a **Move…** button.
- **To review:** groups without a parent get a suggested parent, worked out by counting where their people already say they belong (a district from its people's areas, a congregation from its people's districts). Each card shows the evidence and a confidence level: High (at least 85% agree and at least 10 people counted), Medium (at least 65%), Low otherwise. You accept the suggestion, choose another parent, or leave the group unassigned. A group left unassigned is remembered and not asked about again until it has at least doubled in size. Nothing is placed without your decision.
- **Moving a group:** choosing a new parent is a single change to its parent link. The people do not move. Past attendance keeps the area and district saved with it, and sign-up entries keep the district they were made with, so earlier reports do not change; the live tree, new events and new sign-ups use the new parent.
- **People who say something different:** after a move, some people's own area (or district) still shows the old one. They are listed with a one-tap **Update** to set them to what the tree says. Nothing is changed automatically, and the person form shows no warnings. On People, such a record carries a small "differs from tree" badge.
- **Earlier changes:** every placement, move and update is recorded (what, who, when) with an **Undo**. A move can be undone as long as the group has not been moved again since.
- Merging two districts (or congregations) now carries the children over to the one that remains, which also takes the parent when it had none.

## Correcting someone from the sign-ups section now corrects People too (run `38_signup_edit_updates_person.sql` after 37)

Editing a sign-up used to change only the sign-up entry, so the person in People kept the old area (or district, title, voice part, phone, name) and the Structure page flagged them again. Now every field the edit actually changed is also changed on the linked person; fields you did not touch are left alone. Past attendance and other sign-up lists keep what they were saved with, and the audit log notes that the person was updated. People who were edited before this update and are still out of step appear under "People who say something different from the tree" on the Structure page, with an Update button.

## Full backup (SQL 39)

Run `supabase/sql/39_full_backup.sql` after 38. The free Supabase plan makes no automatic backups, so Exports has an admin-only **Backup** section.

- **Back up now** reads every table through `backup_table(name)` (admin only, a fixed list of tables) and builds one zip on the admin's own device: `backup.xlsx` (readable), `csv/` (one file per table, with real ids), `data.json` (everything) and `manifest.json` (restore order).
- Accounts hold name, email, role and access only. The audit log, sign-up list secrets, rate-limit data and offline queues are not included.
- Each backup is recorded in `backup_log` and in the audit log. The admin dashboard shows a warning when there is no backup or the last one is 7 or more days old.
- Restore by importing the CSV files in the order given in `manifest.json`. Sign-in accounts live in Supabase Auth and are invited again from the Accounts page.

## Sign-up Details tab

A **Details** tab sits after Analytics and before QR and settings (for staff who manage the list). It shows what an export holds, inside the system: the district, area, voice part and title tables with counts and shares, how people signed up, the numbers by day or date, the most regular attenders (multi-day lists) and the full searchable names list. It follows the same day and area pickers as Analytics. Tapping a district, area or voice part row lists its people. Phone numbers are hidden until "Show phone numbers" is ticked. Downloads stay under Exports.

## District list on sign-up

Sign-up forms (public and staff) choose the **District** from a searchable list taken from the Structure page; the **Apostle Area** fills in from the district and cannot be edited. The server enforces this too: it ignores any area sent with the form, and refuses a district that is not in the list. A district with no area is not offered on the public form until it is placed under an area on the Structure page.

- Run `supabase/sql/40_district_import_and_pick.sql` in Supabase (after 39). Do not re-run older SQL files after it.
- **Structure → Import districts** loads Area + District lists. It shows what is already there, what is new and what looks like an existing district, before anything is saved. It never renames or moves existing districts, and every import can be undone.
- If the list cannot be loaded, the forms fall back to typing the district and choosing the area.

## Reviewers and sign-up lists

A reviewer can be given a sign-up list (on the Accounts page, or from the list's Team panel) and can then **view** it: entries, Details, Analytics and exports. They cannot add, edit, merge, remove, open or close anything, and contact numbers are hidden from them. A reviewer only sees the sign-up lists given to them; the "All events and lists" setting does not apply to sign-ups. This is enforced in the database (`41_reviewer_signups_readonly.sql`), not only by hiding buttons.

## Choirs (run `42_choirs.sql` after 41)

Choir is a configurable dropdown placed just before Voice part. The names (Children's Choir, Young People's Choir, Mixed Choir, Senior Choir) are managed in Setup.
- Each sign-up list chooses which choirs it offers, in the list settings, in the same way as Apostle areas. A list with none ticked does not ask for a choir. New lists start with all ticked; existing lists start with none.
- On the public form the choir is required whenever the list offers choirs. A returning member who matches an existing person updates their choir, and the person's profile follows. For staff adding or editing a person it is optional.
- Details has a Choir filter, a Choir column and a "By choir" table (people, not days). Exports and the full backup include it. People shows it read-only.
- Run order: 41, then 42. Do not re-run older SQL files afterwards.

## Choir when merging (run `44_choir_in_merge.sql` after 43)

Merging two sign-ups in Review now keeps the choir: the newer answer is used unless the earlier one is picked, and the person's profile follows. Review cards show each side's choir. Merging two people in People keeps a choir if either has one.
