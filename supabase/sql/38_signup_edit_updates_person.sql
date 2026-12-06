-- 38: correcting someone from the sign-ups section now corrects the linked person in People as well.
--  * signup_edit_entry (from 28) updated only the sign-up entry, so the person kept the old area, district,
--    title, voice part, phone or name. The Structure page then flagged them again.
--  * Now every field this edit actually changed is also written to the linked person. A field that was not
--    changed is left alone, so nothing the person already had is overwritten by an old entry value.
--  * Past attendance and other sign-up lists keep what they were saved with.
--  * The audit entry says when the person was updated too. The result carries person_updated (true or false).
-- Run after 37. Safe to run more than once.

create or replace function public.signup_edit_entry(
  p_id uuid, p_title_id uuid, p_title_specify text, p_full_name text, p_area_id uuid,
  p_voice_part_id uuid, p_district text, p_contact text, p_force boolean default false
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r text; e public.signup_entries%rowtype; l public.signup_lists%rowtype; v jsonb; chk jsonb;
  n_contact text; ch jsonb := '{}'::jsonb; o_title text; n_title text;
  c_name boolean; c_title boolean; c_area boolean; c_dist boolean; c_voice boolean; c_contact boolean;
  rc int := 0; pdone boolean := false;
begin
  r := public.need_role(array['admin', 'registrar', 'manager', 'list_manager']);
  perform public.rate_check('signup_edit', 120, 60);
  select * into e from public.signup_entries where id = p_id for update;
  if not found then raise exception 'Entry not found.'; end if;
  select * into l from public.signup_lists where id = e.list_id;
  if r <> 'admin' and not public.signup_access(l.id) then raise exception 'You do not have access to this sign-up list.'; end if;
  if r = 'registrar' and l.status <> 'open' then raise exception 'Registrars can only edit while the list is open. Ask a manager.'; end if;
  if e.removed then raise exception 'This entry was removed.'; end if;

  v := public._signup_row(l, jsonb_build_object(
         'title_id', p_title_id, 'title_specify', p_title_specify, 'name', p_full_name,
         'area_id', p_area_id, 'voice_part_id', p_voice_part_id, 'district', p_district, 'contact', p_contact));
  n_contact := case when r = 'registrar' and v->>'contact' is null then e.contact else v->>'contact' end;

  chk := public._signup_check(l.id, v->>'name', nullif(v->>'dg', '')::uuid, e.id);
  if chk->>'status' <> 'new' and not coalesce(p_force, false) then
    return jsonb_build_object('status', chk->>'status', 'matches', chk->'matches');
  end if;

  c_name := e.full_name is distinct from v->>'name';
  c_title := e.title_id is distinct from nullif(v->>'title_id', '')::uuid or e.title_specify is distinct from v->>'spec';
  c_area := e.area_id is distinct from nullif(v->>'area_id', '')::uuid;
  c_dist := e.district_group_id is distinct from nullif(v->>'dg', '')::uuid;
  c_voice := e.voice_part_id is distinct from nullif(v->>'voice_id', '')::uuid;
  c_contact := e.contact is distinct from n_contact;

  -- What changed, in words, for the audit log
  if c_name then
    ch := ch || jsonb_build_object('Name', jsonb_build_object('from', e.full_name, 'to', v->>'name')); end if;
  if c_title then
    select name into o_title from public.titles where id = e.title_id;
    select name into n_title from public.titles where id = nullif(v->>'title_id', '')::uuid;
    ch := ch || jsonb_build_object('Title', jsonb_build_object('from', concat_ws(' ', o_title, e.title_specify), 'to', concat_ws(' ', n_title, v->>'spec'))); end if;
  if c_area then
    ch := ch || jsonb_build_object('Area', jsonb_build_object(
      'from', (select name from public.areas where id = e.area_id), 'to', (select name from public.areas where id = nullif(v->>'area_id', '')::uuid))); end if;
  if c_dist then
    ch := ch || jsonb_build_object('District', jsonb_build_object(
      'from', (select name from public.district_groups where id = e.district_group_id), 'to', (select name from public.district_groups where id = nullif(v->>'dg', '')::uuid))); end if;
  if c_voice then
    ch := ch || jsonb_build_object('Voice part', jsonb_build_object(
      'from', (select name from public.voice_parts where id = e.voice_part_id), 'to', (select name from public.voice_parts where id = nullif(v->>'voice_id', '')::uuid))); end if;
  if c_contact then
    ch := ch || jsonb_build_object('Phone', jsonb_build_object('from', e.contact, 'to', n_contact)); end if;

  update public.signup_entries
     set title_id = nullif(v->>'title_id', '')::uuid, title_specify = v->>'spec', full_name = v->>'name',
         name_key = public.name_key(v->>'name'), area_id = nullif(v->>'area_id', '')::uuid,
         district_group_id = nullif(v->>'dg', '')::uuid, voice_part_id = nullif(v->>'voice_id', '')::uuid,
         contact = n_contact, forced = (chk->>'status' <> 'new') or forced
   where id = e.id;

  -- The same correction for the person in People: only what this edit changed
  if e.person_id is not null and ch <> '{}'::jsonb then
    update public.people p set
        full_name = case when c_name then v->>'name' else p.full_name end,
        title_id = case when c_title then nullif(v->>'title_id', '')::uuid else p.title_id end,
        title_specify = case when c_title then v->>'spec' else p.title_specify end,
        area_id = case when c_area then nullif(v->>'area_id', '')::uuid else p.area_id end,
        district_group_id = case when c_dist then nullif(v->>'dg', '')::uuid else p.district_group_id end,
        voice_part_id = case when c_voice then nullif(v->>'voice_id', '')::uuid else p.voice_part_id end,
        contact = case when c_contact then n_contact else p.contact end,
        updated_at = now()
      where p.id = e.person_id and p.merged_into is null;
    get diagnostics rc = row_count;
    pdone := rc > 0;
  end if;

  if ch <> '{}'::jsonb then
    perform public.log_action('signup.edit', 'signup', l.id::text,
      jsonb_build_object('list', l.title, 'person', e.full_name, 'changes', ch, 'person_updated', pdone));
  end if;
  return jsonb_build_object('status', 'saved', 'changed', (select count(*) from jsonb_object_keys(ch)), 'person_updated', pdone);
end $$;
grant execute on function public.signup_edit_entry(uuid, uuid, text, text, uuid, uuid, text, text, boolean) to authenticated;
