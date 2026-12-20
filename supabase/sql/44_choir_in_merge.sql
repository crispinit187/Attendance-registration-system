-- 44: the choir was lost when two sign-ups were merged in Review (the newer entry, which held the choir, was deleted
-- without its choir being kept), and when two people were merged in People.
--  * Review cards now show each side's choir.
--  * Merging in Review: the newer choir is kept unless "keep the earlier" is picked; it also updates the person.
--  * Merging two people keeps a choir if either has one (the kept person's first).
-- Needs 42. Run once; safe to run again. Patches the functions as they stand, and fails loudly if a piece is missing.

create or replace function pg_temp._c44_patch(p_name text, p_pairs text[]) returns void
language plpgsql as $$
declare f record; d text; n text; i int;
begin
  for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = p_name loop
    d := pg_get_functiondef(f.oid); n := d; i := 1;
    while i < array_length(p_pairs, 1) loop
      if position(p_pairs[i + 1] in n) > 0 then
        null;  -- already patched
      elsif position(p_pairs[i] in n) = 0 then
        raise exception 'Could not extend function %: expected text not found (%)', p_name, left(p_pairs[i], 60);
      else
        n := replace(n, p_pairs[i], p_pairs[i + 1]);
      end if;
      i := i + 2;
    end loop;
    if n <> d then execute n; end if;
  end loop;
end $$;

-- Review cards show the choir
select pg_temp._c44_patch('_signup_review_card', array[
  $q$'voice_part_id', e.voice_part_id, 'voice_part', v.name, 'contact', e.contact,$q$,
  $q$'voice_part_id', e.voice_part_id, 'voice_part', v.name, 'contact', e.contact,
    'choir_id', e.choir_id, 'choir', (select c.name from public.choirs c where c.id = e.choir_id),$q$
]);

-- Merging in Review keeps the choir
select pg_temp._c44_patch('signup_review_resolve', array[
  $q$    update public.signup_entries t set$q$,
  $q$    if x.choir_id is distinct from e.choir_id and e.choir_id is not null then ch := ch || jsonb_build_object('Choir', jsonb_build_object('earlier', (select name from public.choirs where id = x.choir_id), 'newer', (select name from public.choirs where id = e.choir_id), 'kept', coalesce(pk->>'choir', 'pending'))); end if;
    update public.signup_entries t set$q$,
  $q$        match_status = case when t.match_status = 'new' then 'matched' else t.match_status end$q$,
  $q$        choir_id = case when pk->>'choir' = 'existing' then coalesce(t.choir_id, e.choir_id) else coalesce(e.choir_id, t.choir_id) end,
        match_status = case when t.match_status = 'new' then 'matched' else t.match_status end$q$
]);

-- Merging two people keeps a choir
select pg_temp._c44_patch('merge_people', array[
  $q$      voice_part_id = coalesce(k.voice_part_id, m.voice_part_id),$q$,
  $q$      voice_part_id = coalesce(k.voice_part_id, m.voice_part_id),
      choir_id = coalesce(k.choir_id, m.choir_id),$q$
]);
