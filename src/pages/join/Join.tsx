import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { joinApi, type JoinForm, type Position } from '../../lib/join';
import { contactOk, errMsg, fmtDay, formatContactInput } from '../../lib/format';
import type { JoinInfo } from '../../lib/types';
import { Alert, BrandLabel, FieldError, Icon, Loading } from '../../components/ui';
import { scrollToFirstError, without, type FieldErrors } from '../../lib/formErrors';
import { Turnstile, turnstileEnabled } from '../../components/Turnstile';
import { Combo, SuggestInput } from '../../components/Combobox';
import { AreaLocked, DistrictPicker, useDistricts } from '../../components/DistrictPicker';

const empty: JoinForm = { title_id: null, title_specify: '', full_name: '', area_id: null, voice_part_id: null, district: '', contact: '', choir_id: null };

const LABEL: Record<string, string> = { title: 'Title', specify: 'Title details', name: 'Full name', area: 'Area', choir: 'Choir', voice: 'Voice part', district: 'District', contact: 'Contact' };

type Outcome = { kind: 'created' | 'already' | 'pending'; name: string; day?: string } | { kind: 'similar'; match: string } | null;

function getPosition(): Promise<Position> {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('This browser cannot share its location, which this sign-up needs.'));
    navigator.geolocation.getCurrentPosition(
      (p) => res({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => rej(new Error('Location is needed for this sign-up. Please allow location access and try again.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
  });
}

const friendly = (e: unknown) => {
  const m = errMsg(e);
  return /captcha/i.test(m) ? 'The human check failed. Please try again.' : m;
};

/** The public sign-up page: opened from the QR code or the shared link. No account needed. */
export function Join() {
  const { code = '' } = useParams();
  // A rotating list gives the page a ticket on the first load. It is used from then on, so the
  // visitor can take a few minutes over the form after the screen's code has moved on.
  const ticket = useRef<string | null>(null);
  const info = useQuery({
    queryKey: ['join-info', code],
    queryFn: async () => { const r = await joinApi.info(ticket.current ?? code); if (r.ticket) ticket.current = r.ticket; return r; },
    refetchInterval: 20_000, retry: false,
  });
  const [f, setF] = useState<JoinForm>(empty);
  // The district list (each district comes with its area). If it cannot be loaded, the form falls back to typing as before.
  const dl = useDistricts(['join-districts', code], () => joinApi.districtOptions(ticket.current ?? code), Boolean(info.data?.open));
  const choirQ = useQuery({ queryKey: ['join-choirs', code], queryFn: () => joinApi.choirOptions(ticket.current ?? code), retry: 1, enabled: Boolean(info.data?.open), staleTime: 5 * 60_000 });
  const choirs = choirQ.data ?? [];
  const choirFailed = choirQ.isError;
  // When the list offers just one choir, it is chosen for them
  useEffect(() => { if (choirs.length === 1 && !f.choir_id) setF((x) => (x.choir_id ? x : { ...x, choir_id: choirs[0]!.id })); }, [choirs, f.choir_id]);
  const chosen = dl.options.find((o) => o.name === f.district && o.area_id === f.area_id) ?? null;
  const [token, setToken] = useState<string | null>(null);
  const [reset, setReset] = useState(0);
  const [hasSession, setHasSession] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [errs, setErrs] = useState<FieldErrors>({});
  const formRef = useRef<HTMLFormElement>(null);
  const [out, setOut] = useState<Outcome>(null);
  // the red mark of a field fades as soon as it is fixed
  const KEY: Partial<Record<keyof JoinForm, string>> = { title_id: 'title', title_specify: 'specify', full_name: 'name', area_id: 'area', voice_part_id: 'voice', district: 'district', contact: 'contact', choir_id: 'choir' };
  const set = <K extends keyof JoinForm>(k: K, v: JoinForm[K]) => {
    setF((p) => ({ ...p, [k]: v }));
    const key = KEY[k];
    if (key) setErrs((e) => without(e, key));
  };

  const send = async (d: JoinInfo, force: boolean) => {
    setErr('');
    const title = d.titles.find((t) => t.id === f.title_id);
    const bad: FieldErrors = {};
    if (!f.title_id) bad.title = 'Choose your title';
    if (title?.needs_specify && !f.title_specify.trim()) bad.specify = `Say which ${title.name.toLowerCase()} you are (for example Evangelist)`;
    if (f.full_name.trim().length < 2) bad.name = 'Enter your full name';
    if (dl.ready) {
      if (!chosen) bad.district = 'Search for your district and select it from the list.';
    } else {
      if (!f.area_id) bad.area = 'Choose your area';
      if (f.district.trim().length < 2) bad.district = 'Enter your district';
    }
    if (choirs.length > 0 && !f.choir_id) bad.choir = 'Choose your choir';
    if (!f.voice_part_id) bad.voice = 'Choose your voice part';
    if (!contactOk(f.contact)) bad.contact = 'Use the form +260 977 123 456, or leave it empty';
    setErrs(bad);
    if (Object.keys(bad).length) { scrollToFirstError(formRef.current); return; }
    if (turnstileEnabled && !hasSession && !token) return setErr('Please wait for the human check to finish, then try again.');
    setBusy(true);
    try {
      const pos = d.location_check ? await getPosition() : null;
      const r = await joinApi.submit(ticket.current ?? code, { ...f, full_name: f.full_name.trim(), district: f.district.trim() }, token, pos, force);
      setHasSession(true);
      if (r.status === 'similar') setOut({ kind: 'similar', match: r.match });
      else setOut({ kind: r.status, name: f.full_name.trim(), day: r.day });
    } catch (e) {
      setErr(friendly(e));
      setReset((n) => n + 1);                       // a human-check token can only be used once
      void joinApi.hasSession().then(setHasSession);
    } finally { setBusy(false); }
  };

  const again = () => { setF(empty); setOut(null); setErr(''); setErrs({}); };
  const d = info.data;

  return (
    <div className="auth-wrap">
      <div className="auth-card stack" style={{ gap: 18 }}>
        <BrandLabel short size={30} />

        {info.isLoading ? <Loading /> : info.error || !d ? (
          <div className="card bigstate">
            <div className="ico warn"><Icon name="lock" size={22} /></div>
            <div style={{ fontWeight: 600, fontSize: 16, marginBottom: 6 }}>This link is not working</div>
            <div className="muted" style={{ fontSize: 14, lineHeight: 1.55 }}>{info.error ? errMsg(info.error) : 'Please ask for the current link or QR code.'}</div>
          </div>
        ) : (
          <>
            <div className="stack" style={{ gap: 8 }}>
              <div><span className={`statusline ${d.open ? 'ok' : 'warn'}`}>{d.open ? 'Sign-ups open' : 'Sign-ups closed'}</span></div>
              <h1 className="joinhead">{d.title}</h1>
              <p className="auth-sub">{d.open ? 'Type your details to sign up. No account needed.' : 'This list is not taking sign-ups right now.'}</p>
            </div>

            {!d.open ? (
              <>
                <div className="card bigstate">
                  <div className="ico warn"><Icon name="lock" size={22} /></div>
                  <div style={{ fontWeight: 600, fontSize: 16, marginBottom: 6 }}>Sign-ups are closed</div>
                  <div className="muted" style={{ fontSize: 14, lineHeight: 1.55 }}>If you still need to sign up, ask your registrar or an admin to open the list.</div>
                </div>
                <p className="muted center" style={{ fontSize: 12, margin: 0 }}>The same link works again as soon as an admin opens sign-ups.</p>
              </>
            ) : out && out.kind !== 'similar' ? (
              <div className="card bigstate">
                <div className="ico ok"><Icon name="check" size={24} /></div>
                <div style={{ fontWeight: 600, fontSize: 18, marginBottom: 6 }}>{out.kind === 'created' ? 'You are signed up' : out.kind === 'pending' ? 'Thank you, we have your details' : 'You are already on the list'}</div>
                <div className="muted" style={{ fontSize: 14, lineHeight: 1.55, marginBottom: 16 }}>
                  {out.kind === 'created'
                    ? `Thank you, ${out.name.split(/\s+/)[0]}. ${out.day ? `You are down for ${fmtDay(out.day, true)} on ${d.title}.` : `Your details were added to ${d.title}.`}`
                    : out.kind === 'pending'
                      ? `Thank you, ${out.name.split(/\s+/)[0]}. Your details for ${out.day ? fmtDay(out.day, true) : d.title} were received. The organisers will check them against earlier sign-ups, and you do not need to do anything more.`
                      : out.day ? `You are already signed in for ${fmtDay(out.day, true)}, so there is nothing more to do.`
                      : `Someone with this name is already signed up for ${d.title}, so there is nothing more to do.`}
                </div>
                <button className="btn block" onClick={again}>Sign up someone else</button>
              </div>
            ) : (
              <form ref={formRef} className="stack" style={{ gap: 14 }} noValidate onSubmit={(e) => { e.preventDefault(); void send(d, false); }}>
                {d.location_check && <Alert kind="info">This sign-up checks that you are near the venue, so your phone will ask to share its location.</Alert>}

                <div className={`field ${errs.title ? 'has-error' : ''}`} data-invalid={errs.title ? 'true' : undefined}>
                  <span>Title</span>
                  <div className="choices">
                    {d.titles.map((t) => (
                      <button type="button" key={t.id} className={`choice round ${f.title_id === t.id ? 'on' : ''}`} aria-pressed={f.title_id === t.id}
                        onClick={() => set('title_id', t.id)}>{t.name}</button>
                    ))}
                  </div>
                  <FieldError message={errs.title} />
                </div>
                {d.titles.find((t) => t.id === f.title_id)?.needs_specify && (
                  <label className={`field ${errs.specify ? 'has-error' : ''}`} data-invalid={errs.specify ? 'true' : undefined}><span>Which {d.titles.find((t) => t.id === f.title_id)!.name.toLowerCase()}?</span>
                    <input className="input" placeholder="For example Evangelist" maxLength={60} value={f.title_specify} onChange={(e) => set('title_specify', e.target.value)} />
                    <FieldError message={errs.specify} />
                  </label>
                )}

                <label className={`field ${errs.name ? 'has-error' : ''}`} data-invalid={errs.name ? 'true' : undefined}><span>Full name</span>
                  <input className="input" placeholder="First and last name" maxLength={80} autoComplete="name" value={f.full_name} onChange={(e) => set('full_name', e.target.value)} />
                  <FieldError message={errs.name} />
                </label>

                {dl.ready ? (
                  <>
                    <div className={`field ${errs.district ? 'has-error' : ''}`} data-invalid={errs.district ? 'true' : undefined}><span>District</span>
                      <div className="note-info">Search for your district and select it from the list.</div>
                      <DistrictPicker options={dl.options} value={chosen?.id ?? null}
                        onPick={(o) => { setF((x) => ({ ...x, district: o?.name ?? '', area_id: o?.area_id ?? null })); setErrs((e) => without(e, 'district')); }} />
                      <FieldError message={errs.district} />
                    </div>
                    <div className="field"><span>Area</span><AreaLocked name={chosen?.area ?? null} /></div>
                  </>
                ) : (
                <div className="row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
                  <label className={`field grow ${errs.area ? 'has-error' : ''}`} data-invalid={errs.area ? 'true' : undefined}><span>Area</span>
                    <Combo ariaLabel="Area" placeholder="Type or choose" value={f.area_id} onChange={(id) => set('area_id', id)}
                      options={d.areas.map((a) => ({ id: a.id, label: a.name }))} />
                    <FieldError message={errs.area} />
                  </label>
                  <label className={`field grow ${errs.district ? 'has-error' : ''}`} data-invalid={errs.district ? 'true' : undefined}><span>District</span>
                    <SuggestInput kind="district" value={f.district} onChange={(v) => set('district', v)} placeholder="Type your district"
                      fetcher={(q) => joinApi.suggestDistricts(ticket.current ?? code, q)} />
                    <FieldError message={errs.district} />
                  </label>
                </div>
                )}

                {choirFailed && <p className="note-info">The choir list could not be loaded. Please refresh the page, or tell the organiser if it keeps happening.</p>}
                {choirs.length > 0 && (
                  <div className={`field ${errs.choir ? 'has-error' : ''}`} data-invalid={errs.choir ? 'true' : undefined}>
                    <span>Choir</span>
                    <Combo ariaLabel="Choir" placeholder="Choose your choir" value={f.choir_id ?? null} onChange={(id) => set('choir_id', id)}
                      options={choirs.map((c) => ({ id: c.id, label: c.name }))} />
                    <FieldError message={errs.choir} />
                  </div>
                )}

                <div className={`field ${errs.voice ? 'has-error' : ''}`} data-invalid={errs.voice ? 'true' : undefined}>
                  <span>Voice part</span>
                  <div className="choices two">
                    {d.voices.map((v) => (
                      <button type="button" key={v.id} className={`choice ${f.voice_part_id === v.id ? 'on' : ''}`} aria-pressed={f.voice_part_id === v.id}
                        onClick={() => set('voice_part_id', v.id)}>{v.name}</button>
                    ))}
                  </div>
                  <FieldError message={errs.voice} />
                </div>

                <label className={`field ${errs.contact ? 'has-error' : ''}`} data-invalid={errs.contact ? 'true' : undefined}><span>Contact (optional)</span>
                  <input className="input" inputMode="tel" placeholder="+260 9XX XXX XXX" autoComplete="tel" value={f.contact}
                    onChange={(e) => set('contact', formatContactInput(e.target.value))} />
                  <FieldError message={errs.contact} />
                </label>

                {out?.kind === 'similar' && (
                  <div className="alert info stack" style={{ gap: 10 }}>
                    <div><b>A very similar name is already on this list:</b> {out.match}</div>
                    <div className="muted" style={{ fontSize: 14 }}>If that is you, you are already signed up and need to do nothing more.</div>
                    <div className="row">
                      <button type="button" className="btn primary" disabled={busy} onClick={() => setOut({ kind: 'already', name: f.full_name.trim() })}>That is me</button>
                      <button type="button" className="btn" disabled={busy} onClick={() => void send(d, true)}>I am a different person</button>
                    </div>
                  </div>
                )}

                {!hasSession && <Turnstile onToken={setToken} resetKey={reset} />}
                {Object.keys(errs).length > 0 && <Alert>Please fix the highlighted {Object.keys(errs).length === 1 ? 'field' : 'fields'}: {Object.keys(errs).map((k) => LABEL[k]).join(', ')}.</Alert>}
                {err && <Alert>{err}</Alert>}
                <button className="btn primary cta block" disabled={busy}>{busy ? 'Signing you up…' : 'Sign up'}</button>
                <p className="muted center" style={{ fontSize: 12, margin: 0, lineHeight: 1.5 }}>Names are checked automatically so nobody is counted twice.</p>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
