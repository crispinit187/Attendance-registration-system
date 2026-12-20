import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { errMsg, fmtDay, initials } from '../../lib/format';
import type { ProfileInput, SignupDay, SignupDetailInfo, SignupPersonHit } from '../../lib/types';
import { Alert, Badge, Loading, Modal } from '../../components/ui';
import { PersonForm } from '../../components/PersonForm';

/**
 * Staff add someone who has no device (or cannot scan the code) to a sign-up list.
 * Search the People register first and add an existing person, so nobody gets a second copy; if they are not there,
 * the same form as the public sign-up creates them in the register and puts them on the list in one step.
 */
export function AddPersonDialog({ list, days, isManager, onClose, onChanged }: {
  list: SignupDetailInfo; days: SignupDay[]; isManager: boolean; onClose: () => void; onChanged: () => void;
}) {
  // Registrars can only use days that are open; managers can also fill in a day that has closed
  const usable = days.filter((d) => d.is_open || isManager);
  const [day, setDay] = useState<string>(() => usable.find((d) => d.is_open)?.id ?? usable[0]?.id ?? '');
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  const [mode, setMode] = useState<'search' | 'new'>('search');
  const [done, setDone] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const [formKey, setFormKey] = useState(0);
  const [similar, setSimilar] = useState<{ v: ProfileInput; matches: SignupPersonHit[] } | null>(null);
  const [busy, setBusy] = useState('');
  const needDay = list.multi_day;
  const dayId = needDay ? day : null;

  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 220); return () => clearTimeout(t); }, [q]);
  const res = useQuery({ queryKey: ['signup-people', list.id, dq], enabled: dq.length >= 2 && mode === 'search', queryFn: () => api.signupSearchPeople(list.id, dq) });

  const note = (s: string) => { setDone((d) => [s, ...d].slice(0, 4)); onChanged(); };
  const addExisting = async (p: SignupPersonHit) => {
    setErr(''); setBusy(p.id);
    try {
      const r = await api.signupAddPerson(list.id, p.id, null, false, dayId);
      if (r.status === 'already') setErr(`${p.display_name} is already on this list${needDay ? ' for that day' : ''}.`);
      else { note(`${p.display_name} added.`); void res.refetch(); setSimilar(null); }
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(''); }
  };
  const create = async (v: ProfileInput, force: boolean) => {
    setErr('');
    const r = await api.signupAddPerson(list.id, null, v, force, dayId);
    if (r.status === 'similar') { setSimilar({ v, matches: r.matches }); return; }
    if (r.status === 'already') { setErr('That person is already on this list.'); return; }
    setSimilar(null); setFormKey((n) => n + 1);
    note(`${v.full_name} added to the People register and to this list.`);
  };

  return (
    <Modal title={`Add a person to ${list.title}`} onClose={onClose}>
      <div className="stack" style={{ gap: 14 }}>
        <p className="muted small" style={{ margin: 0 }}>
          For people who have no device or cannot scan the code. Someone already in the register is added without making a second copy; a new person is added to the register and to this list together.
        </p>

        {needDay && (
          usable.length === 0
            ? <Alert kind="warn">There is no day to add people to yet. A manager must add a day and open it first.</Alert>
            : (
              <label className="field"><span>Present on</span>
                <select className="input" value={day} onChange={(e) => setDay(e.target.value)}>
                  {usable.map((d) => <option key={d.id} value={d.id}>{fmtDay(d.day, true)}{d.is_open ? '' : ' (closed)'}</option>)}
                </select>
              </label>
            )
        )}

        <div className="tabs" role="tablist" style={{ ['--i' as string]: mode === 'search' ? 0 : 1, ['--n' as string]: 2 }}>
          <button type="button" role="tab" aria-selected={mode === 'search'} className={mode === 'search' ? 'on' : ''} onClick={() => { setMode('search'); setSimilar(null); }}>Find in People</button>
          <button type="button" role="tab" aria-selected={mode === 'new'} className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}>New person</button>
        </div>

        {done.length > 0 && <Alert kind="ok">{done.map((d, i) => <div key={i}>{d}</div>)}</Alert>}
        {err && <Alert>{err}</Alert>}

        {(!needDay || usable.length > 0) && (mode === 'search' ? (
          <div className="stack" style={{ gap: 10 }}>
            <input className="input" placeholder="Search by name…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
            {dq.length >= 2 && res.isLoading ? <Loading /> : null}
            {dq.length >= 2 && res.data?.length === 0 && (
              <div className="muted small">No one found with that name. <button type="button" className="linkbtn" onClick={() => setMode('new')}>Add them as a new person</button></div>
            )}
            {res.data?.map((p) => (
              <div className="item" key={p.id}>
                <div className="avatar">{initials(p.display_name)}</div>
                <div className="grow"><b>{p.display_name}</b><div className="muted small">{[p.area, p.district].filter(Boolean).join(' · ')}{p.has_account ? ' · has an account' : ''}</div></div>
                {p.on_list && !needDay ? <Badge kind="ok">On the list</Badge>
                  : <button type="button" className="btn small primary" disabled={busy === p.id} onClick={() => void addExisting(p)}>{busy === p.id ? 'Adding…' : needDay && p.on_list ? 'Mark present' : 'Add to list'}</button>}
              </div>
            ))}
          </div>
        ) : (
          <div className="stack" style={{ gap: 14 }}>
            {similar && (
              <div className="alert warn stack" style={{ gap: 10 }}>
                <b>Is this someone who is already in People?</b>
                {similar.matches.map((m) => (
                  <div className="item" key={m.id}>
                    <div className="avatar">{initials(m.display_name)}</div>
                    <div className="grow"><b>{m.display_name}</b>
                      <div className="muted small">{[m.area, m.district].filter(Boolean).join(' · ')}{m.why ? ` · ${m.why}` : ''}</div></div>
                    {m.on_list && !needDay ? <Badge kind="ok">On the list</Badge>
                      : <button type="button" className="btn small primary" disabled={busy === m.id} onClick={() => void addExisting(m)}>That is them</button>}
                  </div>
                ))}
                <button type="button" className="btn" onClick={async () => { try { await create(similar.v, true); } catch (e) { setErr(errMsg(e)); } }}>
                  None of them: add as a new person
                </button>
              </div>
            )}
            <PersonForm key={formKey} staff choirIds={list.choir_ids} submitLabel="Add to People and to this list" onSubmit={(v) => create(v, false)} />
          </div>
        ))}
      </div>
    </Modal>
  );
}
