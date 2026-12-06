import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { errMsg } from '../lib/format';
import type { DistrictGroup } from '../lib/types';
import { Alert, Field, Modal } from './ui';

/** Take a district that was wrongly joined to another one apart again. */
export function SplitDistrict({ group, onClose, onDone }: { group: DistrictGroup; onClose: () => void; onDone: (msg: string) => void }) {
  const [name, setName] = useState('');
  const [dq, setDq] = useState('');
  const [filter, setFilter] = useState('');
  const [spell, setSpell] = useState<Set<string>>(new Set());
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [touched, setTouched] = useState(false);
  const [spellTouched, setSpellTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { const t = setTimeout(() => setDq(name.trim()), 400); return () => clearTimeout(t); }, [name]);
  const people = useQuery({ queryKey: ['split-people', group.id, dq], queryFn: () => api.districtSplitPeople(group.id, dq) });
  const list = people.data ?? [];
  // People who attended while the district still had the new name are ticked for you, until you tick or untick someone yourself.
  useEffect(() => { if (!touched) setChosen(new Set(list.filter((p) => p.hint).map((p) => p.id))); }, [list, touched]);
  // The spelling that matches the name you typed is ticked for you, until you tick or untick one yourself.
  useEffect(() => {
    if (spellTouched) return;
    const k = dq.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    setSpell(new Set(k ? group.variants.filter((v) => v === k) : []));
  }, [dq, group.variants, spellTouched]);
  const shown = useMemo(() => list.filter((p) => !filter || p.name.toLowerCase().includes(filter.toLowerCase())), [list, filter]);
  const flip = (s: Set<string>, v: string) => { const n = new Set(s); if (n.has(v)) n.delete(v); else n.add(v); return n; };
  const ok = name.trim().length >= 2 && (chosen.size > 0 || spell.size > 0);

  return (
    <Modal title={`Split “${group.name}”`} onClose={onClose}>
      <div className="stack" style={{ gap: 12 }}>
        <p className="muted small" style={{ margin: 0 }}>Use this when two different places were joined into one. Choose the name of the new district, which spellings belong to it and who lives there. Everyone else stays in {group.name}.</p>
        <Field label="Name of the new district"><input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus placeholder="For example Lusaka Middle West" /></Field>
        <Field label="Spellings that belong to the new district">
          <div className="stack" style={{ gap: 4 }}>
            {group.variants.map((v) => <label className="check small" key={v}><input type="checkbox" checked={spell.has(v)} onChange={() => { setSpellTouched(true); setSpell(flip(spell, v)); }} />{v}</label>)}
            {!group.variants.length && <span className="muted small">No spellings recorded.</span>}
          </div>
        </Field>
        <Field label={`People who move to the new district (${chosen.size} chosen)`} hint="People who attended while it was still called the new name are ticked for you.">
          <input className="input" placeholder="Search by name…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div style={{ maxHeight: 220, overflowY: 'auto', marginTop: 6 }} className="stack">
            {shown.map((p) => (
              <label className="check small" key={p.id}>
                <input type="checkbox" checked={chosen.has(p.id)} onChange={() => { setTouched(true); setChosen(flip(chosen, p.id)); }} />
                {p.name}{[p.area ? `Area: ${p.area}` : '', p.voice ? `Voice: ${p.voice}` : '', p.contact ? `Phone: ${p.contact}` : ''].filter(Boolean).map((x) => ` · ${x}`).join('')}{p.hint ? ' · attended under this name' : ''}
              </label>
            ))}
            {!shown.length && <span className="muted small">{people.isLoading ? 'Loading…' : 'No one found.'}</span>}
          </div>
        </Field>
        {err && <Alert>{err}</Alert>}
        {!ok && <p className="hint" style={{ margin: 0 }}>{name.trim().length < 2 ? 'Type the name of the new district.' : 'Tick at least one spelling or one person to move.'}</p>}
        <button className="btn primary block" disabled={!ok || busy} onClick={async () => {
          setBusy(true); setErr('');
          try {
            const r = await api.splitDistrict(group.id, name.trim(), [...spell], [...chosen]);
            onDone(`Created “${r.name}” with ${r.people} ${r.people === 1 ? 'person' : 'people'}.`);
          } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
        }}>Split</button>
      </div>
    </Modal>
  );
}
