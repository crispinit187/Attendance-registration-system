import { useRef, useState, type ReactNode } from 'react';
import { useLookups } from '../lib/auth';
import { contactOk, errMsg, formatContactInput } from '../lib/format';
import type { ProfileInput } from '../lib/types';
import { Alert, Field, Loading } from './ui';
import { DistrictInput } from './DistrictInput';
import { Combo } from './Combobox';
import { AreaLocked, DistrictPicker, useDistricts } from './DistrictPicker';
import { api } from '../lib/api';
import { scrollToFirstError, without, type FieldErrors } from '../lib/formErrors';

export const emptyProfile: ProfileInput = {
  title_id: null, title_specify: '', full_name: '', area_id: null, voice_part_id: null, district: '', contact: '', congregation: '',
};

const LABEL: Record<string, string> = { title: 'Title', specify: 'Title details', name: 'Full name', area: 'Area', voice: 'Voice part', district: 'District', contact: 'Contact' };

export function PersonForm({ initial = emptyProfile, submitLabel, onSubmit, extra, nameOnly, compact, relaxed, voiceIds, areaIds, staff, choirIds }: {
  initial?: ProfileInput; submitLabel: string; nameOnly?: boolean; compact?: boolean;
  /** Staff adding or editing someone: the title is optional and a congregation can be entered. Members signing up still choose a title. */
  staff?: boolean;
  /** Only the name is required (used when staff edit a sign-up entry). */
  relaxed?: boolean; voiceIds?: string[]; areaIds?: string[];
  /** A sign-up list that asks for a choir: these are the choirs it offers. Staff may leave the choir empty. */
  choirIds?: string[];
  onSubmit: (v: ProfileInput) => Promise<void>; extra?: ReactNode;
}) {
  const { areas, titles, voices, choirs, ready } = useLookups();
  const [v, setV] = useState<ProfileInput>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [errs, setErrs] = useState<FieldErrors>({});
  const formRef = useRef<HTMLFormElement>(null);
  // Districts come from the structure, each with its area. If the list cannot be loaded, the form falls back to typing as before.
  const dl = useDistricts(['district-options'], () => api.districtOptions(), !nameOnly);
  const opts = areaIds?.length ? dl.options.filter((o) => areaIds.includes(o.area_id)) : dl.options;
  const chosen = opts.find((o) => o.name.toLowerCase() === v.district.trim().toLowerCase()) ?? null;
  const legacy = dl.ready && v.district.trim() !== '' && !chosen;   // a district on record that is not in the list (it has no area yet)
  if (!ready) return <Loading />;
  // the red mark of a field fades as soon as it is fixed
  const KEY: Partial<Record<keyof ProfileInput, string>> = { title_id: 'title', title_specify: 'specify', full_name: 'name', area_id: 'area', voice_part_id: 'voice', district: 'district', contact: 'contact' };
  const set = <K extends keyof ProfileInput>(k: K, val: ProfileInput[K]) => {
    setV((p) => ({ ...p, [k]: val }));
    const key = KEY[k];
    if (key) setErrs((e) => without(e, key));
  };
  const title = titles.find((t) => t.id === v.title_id);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    const bad: FieldErrors = {};
    if (v.full_name.trim().length < 2) bad.name = 'Enter the full name';
    if (relaxed && !contactOk(v.contact)) bad.contact = 'Use the form +260 977 123 456, or leave it empty';
    if (!nameOnly && !relaxed) {
      if (!staff && !v.title_id) bad.title = 'Choose a title';
      if (title?.needs_specify && !v.title_specify.trim()) bad.specify = `Say which ${title.name.toLowerCase()} (for example the office or role)`;
      if (!v.voice_part_id) bad.voice = 'Choose a voice part';
      if (dl.ready && !legacy) { if (!chosen) bad.district = 'Search for the district and select it from the list.'; }
      else {
        if (!v.area_id) bad.area = 'Choose an area';
        if (v.district.trim().length < 2) bad.district = 'Enter the district';
      }
      if (!contactOk(v.contact)) bad.contact = 'Use the form +260 977 123 456, or leave it empty';
    }
    setErrs(bad);
    if (Object.keys(bad).length) { scrollToFirstError(formRef.current); return; }
    setBusy(true);
    try { await onSubmit({ ...v, full_name: v.full_name.trim() }); }
    catch (e2) { setErr(errMsg(e2)); }
    finally { setBusy(false); }
  };

  const showChoir = Boolean(choirIds?.length) && !nameOnly;
  const voiceField = (
    <Field label="Voice part" error={errs.voice}>
      <Combo ariaLabel="Voice part" placeholder="Type or choose a voice" value={v.voice_part_id} onChange={(id) => set('voice_part_id', id)}
        options={voices.filter((a) => (a.active && (!voiceIds?.length || voiceIds.includes(a.id))) || a.id === v.voice_part_id).map((a) => ({ id: a.id, label: a.name }))} />
    </Field>
  );
  const choirField = (
    <Field label="Choir (optional)">
      <Combo ariaLabel="Choir" placeholder="Type or choose a choir" value={v.choir_id ?? null} onChange={(id) => setV((p) => ({ ...p, choir_id: id }))}
        options={choirs.filter((c) => (c.active && choirIds?.includes(c.id)) || c.id === v.choir_id).map((c) => ({ id: c.id, label: c.name }))} />
    </Field>
  );
  const voiceAndChoir = showChoir ? <div className="stack" style={{ gap: 14 }}>{choirField}{voiceField}</div> : voiceField;

  return (
    <form ref={formRef} className="stack" style={{ gap: 14 }} onSubmit={submit} noValidate>
      {!nameOnly && (
        <Field label={staff ? 'Title (optional)' : 'Title'} error={errs.title}>
          <Combo ariaLabel="Title" placeholder="Type or choose a title" value={v.title_id} onChange={(id) => set('title_id', id)}
            options={titles.filter((t) => t.active || t.id === v.title_id).map((t) => ({ id: t.id, label: t.name }))} />
        </Field>
      )}
      {title?.needs_specify && (
        <Field label={`Specify ${title.name.toLowerCase()}`} error={errs.specify}>
          <input className="input" placeholder="For example Evangelist" value={v.title_specify} maxLength={60} onChange={(e) => set('title_specify', e.target.value)} />
        </Field>
      )}
      <Field label="Full name" error={errs.name}>
        <input className="input" placeholder="First and last name" value={v.full_name} maxLength={80} autoComplete="name" onChange={(e) => set('full_name', e.target.value)} />
      </Field>
      {!nameOnly && (
        <>
          {dl.ready ? (
            <>
              <Field label="District" error={errs.district}>
                <div className="stack" style={{ gap: 8 }}>
                  <div className="note-info">Search for the district and select it from the list.</div>
                  <DistrictPicker options={opts} value={chosen?.id ?? null} legacy={legacy ? v.district : undefined}
                    onPick={(o) => setV((p) => ({ ...p, district: o?.name ?? '', area_id: o?.area_id ?? null }))} />
                  {legacy && <span className="hint">This district is not in the list yet, so its area is not set. Choose the area below, or pick a district from the list.</span>}
                </div>
              </Field>
              <div className="row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
                <div className="grow"><Field label="Area" error={errs.area}>
                  {legacy ? (
                    <Combo ariaLabel="Area" placeholder="Type or choose an area" value={v.area_id} onChange={(id) => set('area_id', id)}
                      options={areas.filter((a) => (a.active && (!areaIds?.length || areaIds.includes(a.id))) || a.id === v.area_id).map((a) => ({ id: a.id, label: a.name }))} />
                  ) : <AreaLocked name={chosen?.area ?? null} />}
                </Field></div>
                <div className="grow">{voiceAndChoir}</div>
              </div>
            </>
          ) : (
            <>
          <div className="row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
            <div className="grow"><Field label="Area" error={errs.area}>
              <Combo ariaLabel="Area" placeholder="Type or choose an area" value={v.area_id} onChange={(id) => set('area_id', id)}
                options={areas.filter((a) => (a.active && (!areaIds?.length || areaIds.includes(a.id))) || a.id === v.area_id).map((a) => ({ id: a.id, label: a.name }))} />
            </Field></div>
            <div className="grow">{voiceAndChoir}</div>
          </div>
              <Field label="District" error={errs.district}>
                <DistrictInput value={v.district} onChange={(d) => set('district', d)} compact={compact} />
              </Field>
            </>
          )}
          {staff && (
            <Field label="Congregation (optional)">
              <DistrictInput kind="congregation" value={v.congregation ?? ''} onChange={(d) => set('congregation', d)} compact />
            </Field>
          )}
          <Field label="Contact (optional)" error={errs.contact}>
            <input className="input" inputMode="tel" value={v.contact} placeholder="+260 9XX XXX XXX" autoComplete="tel"
              onChange={(e) => set('contact', formatContactInput(e.target.value))} />
          </Field>
        </>
      )}
      {extra}
      {Object.keys(errs).length > 0 && <Alert>Please fix the highlighted {Object.keys(errs).length === 1 ? 'field' : 'fields'}: {Object.keys(errs).map((k) => LABEL[k]).join(', ')}.</Alert>}
      {err && <Alert>{err}</Alert>}
      <button className="btn primary cta block" disabled={busy}>{busy ? 'Saving…' : submitLabel}</button>
    </form>
  );
}

export function profileFromPerson(p: {
  title_id: string | null; title_specify: string | null; full_name: string; area_id: string | null;
  voice_part_id: string | null; contact: string | null;
}, district: string, congregation = ''): ProfileInput {
  return {
    title_id: p.title_id, title_specify: p.title_specify ?? '', full_name: p.full_name, area_id: p.area_id,
    voice_part_id: p.voice_part_id, district, contact: p.contact ?? '', congregation,
  };
}
