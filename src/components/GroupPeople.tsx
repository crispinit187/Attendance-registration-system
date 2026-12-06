import { useMemo, useState } from 'react';
import { api, type GroupKind } from '../lib/api';
import { errMsg } from '../lib/format';
import { matchesAll } from '../lib/search';
import { useLookups } from '../lib/auth';
import type { DistrictGroup, Person } from '../lib/types';
import { Alert, Badge, Field, Modal } from './ui';

const NEW = '__new__';

/** The people in one district or congregation, with a way to move some of them to another (or a new) one. */
export function GroupPeople({ kind, group, groups, people, onClose, onDone }: {
  kind: GroupKind; group: DistrictGroup; groups: DistrictGroup[]; people: Person[];
  onClose: () => void; onDone: (msg: string) => void;
}) {
  const { areas, voices, titles } = useLookups();
  const word = kind;
  const aname = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const vname = useMemo(() => new Map(voices.map((a) => [a.id, a.name])), [voices]);
  const tname = useMemo(() => new Map(titles.map((a) => [a.id, a.name])), [titles]);
  const inGroup = useMemo(() => people.filter((p) => !p.merged_into && (kind === 'title' ? (p.title_specify ?? '').trim().toLowerCase() === group.name.trim().toLowerCase() : (kind === 'district' ? p.district_group_id : p.congregation_group_id) === group.id)), [people, group.id, kind]);
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState('');
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const shown = useMemo(() => inGroup.filter((p) => matchesAll(q, [p.title_id ? (p.title_specify ?? tname.get(p.title_id)) : '', p.full_name, p.area_id ? aname.get(p.area_id) : '', p.voice_part_id ? vname.get(p.voice_part_id) : '', p.contact, p.archived && 'archived', p.from_signup && 'from sign-up'])), [inGroup, q, aname, vname, tname]);
  const flip = (id: string) => setChosen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allShown = shown.length > 0 && shown.every((p) => chosen.has(p.id));
  const ready = chosen.size > 0 && (target === NEW ? newName.trim().length >= 2 : !!target);
  const targetName = target === NEW ? newName.trim() : groups.find((g) => g.id === target)?.name ?? '';

  return (
    <Modal title={`${group.name}: ${inGroup.length} ${inGroup.length === 1 ? 'person' : 'people'}`} onClose={onClose}>
      <div className="stack" style={{ gap: 12 }}>
        <input className="input" placeholder="Search by name, area, voice, phone…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <label className="check small"><input type="checkbox" checked={allShown} onChange={() => setChosen((s) => { const n = new Set(s); shown.forEach((p) => (allShown ? n.delete(p.id) : n.add(p.id))); return n; })} />Select all shown ({shown.length})</label>
        <div style={{ maxHeight: 260, overflowY: 'auto' }} className="stack">
          {shown.map((p) => (
            <label className="check small" key={p.id} style={{ alignItems: 'flex-start' }}>
              <input type="checkbox" checked={chosen.has(p.id)} onChange={() => flip(p.id)} />
              <span><b>{p.full_name}</b> {p.archived && <Badge kind="warn">archived</Badge>}
                <span className="muted"> {[p.area_id ? `Area: ${aname.get(p.area_id) ?? ''}` : '', p.voice_part_id ? `Voice: ${vname.get(p.voice_part_id) ?? ''}` : '', p.contact ? `Phone: ${p.contact}` : ''].filter(Boolean).join(' · ')}</span></span>
            </label>
          ))}
          {!shown.length && <span className="muted small">No one found.</span>}
        </div>
        <Field label={`Move ${chosen.size} chosen ${chosen.size === 1 ? 'person' : 'people'} to`}>
          <select className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Choose a {word}…</option>
            {groups.filter((g) => g.id !== group.id).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            <option value={NEW}>New {word}…</option>
          </select>
        </Field>
        {target === NEW && <Field label={`Name of the new ${word}`}><input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={60} placeholder={`Type the ${word} name`} /></Field>}
        {err && <Alert>{err}</Alert>}
        <button className="btn primary block" disabled={!ready || busy} onClick={async () => {
          setBusy(true); setErr('');
          try {
            const r = await api.movePeopleGroup(kind, [...chosen], target === NEW ? null : target, target === NEW ? newName.trim() : null);
            onDone(`Moved ${r.moved} ${r.moved === 1 ? 'person' : 'people'} to ${r.to_name}. You can undo this on this page.`);
          } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
        }}>{ready ? `Move to ${targetName}` : 'Move'}</button>
      </div>
    </Modal>
  );
}
