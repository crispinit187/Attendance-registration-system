import { useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { errMsg } from '../../lib/format';
import { matchesAll } from '../../lib/search';
import { useLookups } from '../../lib/auth';
import type { DistrictGroup, StructArea, StructCong, StructDistrict, StructHistory, StructMismatch, StructSuggestion } from '../../lib/types';
import { Alert, Badge, ConfirmDialog, Field, Icon, Loading, Modal, useToast } from '../../components/ui';
import { GroupPeople } from '../../components/GroupPeople';
import { DistrictImport } from '../../components/DistrictImport';

type Kind = 'district' | 'congregation';
const UNASSIGNED = '';

/** How sure a suggestion is: how much of the counted people agree, and whether enough people were counted. */
function confidence(s: StructSuggestion) {
  const top = s.candidates[0];
  if (!top || s.counted === 0) return { pct: 0, level: 'none' as const, label: 'No evidence yet' };
  const pct = Math.round((top.n / s.counted) * 100);
  if (pct >= 85 && s.counted >= 10) return { pct, level: 'hi' as const, label: 'High confidence' };
  if (pct >= 65) return { pct, level: 'mid' as const, label: 'Medium confidence' };
  return { pct, level: 'lo' as const, label: 'Low confidence' };
}
const levelKind = { hi: 'ok', mid: 'accent', lo: 'danger', none: '' } as const;

/** The structure of the church as it is kept here: Apostle Area, then District, then Congregation. */
export function Structure() {
  const qc = useQueryClient();
  const toast = useToast();
  const { areas } = useLookups();
  const tree = useQuery({ queryKey: ['structure-tree'], queryFn: api.structureTree });
  const sugg = useQuery({ queryKey: ['structure-suggestions'], queryFn: api.structureSuggestions });
  const mism = useQuery({ queryKey: ['structure-mismatches'], queryFn: api.structureMismatches });
  const hist = useQuery({ queryKey: ['structure-history'], queryFn: api.structureHistory });
  const everyone = useQuery({ queryKey: ['people'], queryFn: api.allPeople, refetchInterval: 30_000 });

  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [move, setMove] = useState<{ kind: Kind; id: string; name: string; current: string } | null>(null);
  const [listFor, setListFor] = useState<{ kind: Kind; id: string; name: string; people: number } | null>(null);
  const [areaList, setAreaList] = useState<StructArea | null>(null);
  const [align, setAlign] = useState<StructMismatch | null>(null);
  const [undo, setUndo] = useState<StructHistory | null>(null);
  const [importing, setImporting] = useState(false);
  const [gone, setGone] = useState<Set<string>>(new Set());

  const reload = () => {
    for (const k of ['structure-tree', 'structure-suggestions', 'structure-mismatches', 'structure-history', 'structure-links', 'people', 'district-groups', 'congregation-groups']) void qc.invalidateQueries({ queryKey: [k] });
  };

  const allDistricts: (StructDistrict & { area: string })[] = useMemo(() => [
    ...(tree.data?.areas ?? []).flatMap((a) => a.districts.map((d) => ({ ...d, area: a.name }))),
    ...(tree.data?.unassigned_districts ?? []).map((d) => ({ ...d, area: 'Unassigned' })),
  ], [tree.data]);
  const allCongs: StructCong[] = useMemo(() => [
    ...allDistricts.flatMap((d) => d.congregations),
    ...(tree.data?.unassigned_congregations ?? []),
  ], [allDistricts, tree.data]);
  const asGroups = (list: StructCong[]): DistrictGroup[] => list.map((g) => ({ id: g.id, name: g.name, people: g.people, variants: [] }));

  const peopleText = useMemo(() => {
    const d = new Map<string, string[]>(); const c = new Map<string, string[]>();
    for (const p of everyone.data ?? []) {
      if (p.merged_into) continue;
      const bits = [p.full_name, p.contact ?? ''];
      if (p.district_group_id) d.set(p.district_group_id, [...(d.get(p.district_group_id) ?? []), ...bits]);
      if (p.congregation_group_id) c.set(p.congregation_group_id, [...(c.get(p.congregation_group_id) ?? []), ...bits]);
    }
    return { d, c };
  }, [everyone.data]);

  const term = search.trim();
  const hitC = (c: StructCong) => !term || matchesAll(term, [c.name, ...(peopleText.c.get(c.id) ?? [])]);
  const hitD = (d: StructDistrict) => !term || matchesAll(term, [d.name, ...(peopleText.d.get(d.id) ?? [])]) || d.congregations.some(hitC);
  const hitA = (a: StructArea) => !term || matchesAll(term, [a.name]) || a.districts.some(hitD);
  const isOpen = (id: string) => !!term || open.has(id);
  const flip = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const everyId = () => [...(tree.data?.areas ?? []).map((a) => a.id), ...allDistricts.map((d) => d.id), 'unassigned'];

  async function decide(s: StructSuggestion, run: () => Promise<{ mismatch?: number } | void>, done: string) {
    try {
      const r = await run();
      setGone((g) => new Set(g).add(s.kind + s.id));
      await new Promise((res) => setTimeout(res, 280));
      toast(r && r.mismatch ? `${done} ${r.mismatch} ${r.mismatch === 1 ? 'person has' : 'people have'} a different ${s.kind === 'district' ? 'area' : 'district'}, see the list below.` : done);
      reload();
      setGone((g) => { const n = new Set(g); n.delete(s.kind + s.id); return n; });
    } catch (e) { toast(errMsg(e)); }
  }

  if (tree.isLoading) return <div className="page wide"><Loading /></div>;
  const t = tree.data;
  const suggestions = sugg.data ?? [];
  const mismatches = mism.data ?? [];
  const history = hist.data ?? [];

  return (
    <div className="page wide stack">
      <h1>Structure</h1>
      <p className="muted">Each district sits under one Apostle Area, and each congregation under one district. The groups you already have are listed below. Nothing is placed or changed unless you decide it. Past events keep the structure they were saved with; a move only affects what is shown and saved from now on.</p>
      {tree.error && <Alert>{errMsg(tree.error)} If this is new, run the SQL file <code>37_structure_tree.sql</code> in Supabase first.</Alert>}

      {suggestions.length > 0 && (
        <div className="card stack">
          <div>
            <h2 style={{ margin: 0, fontSize: 17 }}>To review ({suggestions.length})</h2>
            <p className="muted small" style={{ margin: '4px 0 0' }}>These have no parent yet. The suggestion comes from counting where their people already say they belong. Accept it, choose another, or leave the group unassigned. A group left unassigned is not asked about again until it has at least doubled.</p>
          </div>
          {suggestions.map((s) => (
            <ReviewCard key={s.kind + s.id} s={s} leaving={gone.has(s.kind + s.id)}
              parents={s.kind === 'district' ? areas.map((a) => ({ id: a.id, name: a.name })) : allDistricts.map((d) => ({ id: d.id, name: `${d.name}${d.area === 'Unassigned' ? '' : ` (${d.area})`}` }))}
              onAccept={(pid, name) => decide(s, () => api.structureSetParent(s.kind, s.id, pid, 'suggestion'), `${s.name} placed under ${name}.`)}
              onPick={(pid, name) => decide(s, () => api.structureSetParent(s.kind, s.id, pid, 'manual'), `${s.name} placed under ${name}.`)}
              onLeave={() => decide(s, () => api.structureLeave(s.kind, s.id), `${s.name} left unassigned.`)} />
          ))}
        </div>
      )}

      {(t?.unassigned_districts.length ?? 0) > 0 && (
        <Alert kind="warn">{t!.unassigned_districts.length} district{t!.unassigned_districts.length === 1 ? ' has' : 's have'} no area yet, so {t!.unassigned_districts.length === 1 ? 'it is' : 'they are'} missing from the sign-up form’s district list. Place {t!.unassigned_districts.length === 1 ? 'it' : 'them'} under an area, or remove {t!.unassigned_districts.length === 1 ? 'it' : 'them'} if empty.</Alert>
      )}

      <div className="row">
        <input className="input grow" placeholder="Search areas, districts, congregations, or the people in them…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button className="btn small" onClick={() => setImporting(true)}>Import districts</button>
        <button className="btn small ghost" onClick={() => setOpen(new Set(everyId()))}>Expand all</button>
        <button className="btn small ghost" onClick={() => setOpen(new Set())}>Collapse all</button>
      </div>

      <div className="card stack" style={{ gap: 2 }}>
        {t?.areas.filter(hitA).map((a) => (
          <TreeNode key={a.id} id={a.id} icon="pin" label={a.name} count={a.people} mismatch={a.mismatch} open={isOpen(a.id)} onFlip={() => flip(a.id)} hasKids={a.districts.length > 0}
            onCount={() => setAreaList(a)} countTitle="See the people in this area"
            empty={a.districts.length === 0 ? 'No districts under this area yet.' : undefined}>
            {a.districts.filter(hitD).map((d) => (
              <DistrictNode key={d.id} d={d} open={isOpen(d.id)} onFlip={() => flip(d.id)} hitC={hitC}
                onCount={(k, c) => setListFor({ kind: k, id: c.id, name: c.name, people: c.people })}
                onMove={(k, c, cur) => setMove({ kind: k, id: c.id, name: c.name, current: cur })} parentId={a.id} />
            ))}
          </TreeNode>
        ))}
        {(!term || (t?.unassigned_districts.some(hitD) || t?.unassigned_congregations.some(hitC))) && ((t?.unassigned_districts.length ?? 0) + (t?.unassigned_congregations.length ?? 0) > 0) && (
          <TreeNode id="unassigned" icon="tag" label="Unassigned" count={(t?.unassigned_districts.reduce((n, d) => n + d.people, 0) ?? 0) + (t?.unassigned_congregations.reduce((n, d) => n + d.people, 0) ?? 0)}
            open={isOpen('unassigned')} onFlip={() => flip('unassigned')} hasKids muted>
            {t?.unassigned_districts.filter(hitD).map((d) => (
              <DistrictNode key={d.id} d={d} open={isOpen(d.id)} onFlip={() => flip(d.id)} hitC={hitC}
                onCount={(k, c) => setListFor({ kind: k, id: c.id, name: c.name, people: c.people })}
                onMove={(k, c, cur) => setMove({ kind: k, id: c.id, name: c.name, current: cur })} parentId={UNASSIGNED} />
            ))}
            {t?.unassigned_congregations.filter(hitC).map((c) => (
              <TreeNode key={c.id} id={c.id} icon="pin" label={c.name} count={c.people} mismatch={c.mismatch} open={false} onFlip={() => undefined} hasKids={false}
                onCount={() => setListFor({ kind: 'congregation', id: c.id, name: c.name, people: c.people })} countTitle="See these people"
                action={<button className="btn small ghost" onClick={() => setMove({ kind: 'congregation', id: c.id, name: c.name, current: UNASSIGNED })}>Move…</button>} />
            ))}
          </TreeNode>
        )}
        {term && !t?.areas.some(hitA) && !t?.unassigned_districts.some(hitD) && !t?.unassigned_congregations.some(hitC) && <p className="muted center" style={{ margin: '10px 0' }}>Nothing matches “{term}”.</p>}
        {t && !term && t.areas.length === 0 && allDistricts.length === 0 && <p className="muted center" style={{ margin: '10px 0' }}>No areas or districts yet. Add areas under “Areas, titles and voice parts”; districts appear here as people sign up.</p>}
      </div>

      {mismatches.length > 0 && (
        <div className="card stack">
          <div>
            <h2 style={{ margin: 0, fontSize: 17 }}>People who say something different from the tree</h2>
            <p className="muted small" style={{ margin: '4px 0 0' }}>Nothing here is wrong by itself: after a move, people’s own area or district can lag behind. Updating changes only their current details. Past attendance and sign-ups keep what they had. You can undo it below.</p>
          </div>
          {mismatches.map((m) => (
            <div className="row between" key={m.kind + m.id} style={{ gap: 12, padding: '8px 0', borderTop: '1px solid var(--border)', alignItems: 'flex-start' }}>
              <div style={{ minWidth: 0 }}>
                <div><b>{m.count}</b> {m.count === 1 ? 'person' : 'people'} in <b>{m.name}</b> {m.kind === 'district' ? 'have another area' : 'have another district'}, the tree says <b>{m.parent_name}</b></div>
                <div className="muted small">{m.sample.map((p) => `${p.name} (${p.now})`).join(', ')}{m.count > m.sample.length ? '…' : ''}</div>
              </div>
              <button className="btn small" onClick={() => setAlign(m)}>Update to {m.parent_name}</button>
            </div>
          ))}
        </div>
      )}

      {history.length > 0 && (
        <div className="card stack" style={{ gap: 8 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Earlier changes</h2>
          <p className="muted small" style={{ margin: 0 }}>Every placement and move is recorded with who did it and when. Undo puts it back, as long as the group has not been moved again since.</p>
          {history.map((h) => (
            <div className="row between" key={h.type + h.id} style={{ gap: 12, padding: '8px 0', borderTop: '1px solid var(--border)' }}>
              <div>
                {h.type === 'move'
                  ? <div><b>{h.child_name}</b> {h.from_name ? <>moved from <b>{h.from_name}</b> to <b>{h.to_name ?? 'Unassigned'}</b></> : <>placed under <b>{h.to_name ?? 'Unassigned'}</b></>} {h.source === 'suggestion' && <Badge kind="accent">suggested</Badge>}</div>
                  : <div><b>{h.people}</b> {h.people === 1 ? 'person' : 'people'} in <b>{h.child_name}</b> updated to {h.field} <b>{h.to_name}</b></div>}
                <div className="muted small">{new Date(h.at).toLocaleString()}{h.by ? ` · ${h.by}` : ''}</div>
              </div>
              <button className="btn small" disabled={!h.can_undo} title={h.can_undo ? '' : 'It has been moved again since'} onClick={() => setUndo(h)}>Undo</button>
            </div>
          ))}
        </div>
      )}

      {importing && <DistrictImport onClose={() => setImporting(false)} onDone={reload} />}

      {listFor && (
        <GroupPeople kind={listFor.kind} group={{ id: listFor.id, name: listFor.name, people: listFor.people, variants: [] }}
          groups={asGroups(listFor.kind === 'district' ? allDistricts : allCongs)} people={everyone.data ?? []}
          onClose={() => setListFor(null)} onDone={(m) => { setListFor(null); reload(); toast(m); }} />
      )}
      {areaList && <AreaPeople area={areaList} people={everyone.data ?? []} districtName={new Map(allDistricts.map((d) => [d.id, d.name]))} onClose={() => setAreaList(null)} />}

      {move && (
        <MoveDialog move={move} areas={(t?.areas ?? []).map((a) => ({ id: a.id, name: a.name }))}
          districts={allDistricts.map((d) => ({ id: d.id, name: `${d.name}${d.area === 'Unassigned' ? '' : ` (${d.area})`}` }))}
          onClose={() => setMove(null)}
          onSave={async (pid, pname) => {
            const r = await api.structureSetParent(move.kind, move.id, pid, 'manual');
            setMove(null); reload();
            toast(!r.changed ? 'No change.' : r.mismatch ? `${move.name} moved to ${pname}. ${r.mismatch} ${r.mismatch === 1 ? 'person has' : 'people have'} a different ${move.kind === 'district' ? 'area' : 'district'}, see the list below.` : `${move.name} moved to ${pname}.`);
          }} />
      )}
      {align && (
        <ConfirmDialog title={`Update ${align.count} ${align.count === 1 ? 'person' : 'people'}?`} confirmLabel="Update"
          body={<p>The {align.kind === 'district' ? 'area' : 'district'} of {align.count} {align.count === 1 ? 'person' : 'people'} in <b>{align.name}</b> will be set to <b>{align.parent_name}</b>. Their past attendance and sign-ups keep what they had. You can undo this.</p>}
          onClose={() => setAlign(null)}
          onConfirm={async () => { const r = await api.structureAlign(align.kind, align.id); reload(); toast(`${r.updated} updated.`); }} />
      )}
      {undo && (
        <ConfirmDialog title="Undo this change?" confirmLabel="Undo" onClose={() => setUndo(null)}
          body={undo.type === 'move'
            ? <p><b>{undo.child_name}</b> goes back to {undo.from_name ? <b>{undo.from_name}</b> : 'being unassigned'}.</p>
            : <p>The {undo.people} {undo.people === 1 ? 'person' : 'people'} go back to the {undo.field} they had before. Anyone changed again since stays as they are.</p>}
          onConfirm={async () => {
            if (undo.type === 'move') { await api.undoStructureMove(undo.id); toast('Undone.'); }
            else { const r = await api.undoStructureAlign(undo.id); toast(`Put back ${r.people}${r.skipped ? `. ${r.skipped} changed since, so they stayed.` : '.'}`); }
            reload();
          }} />
      )}
    </div>
  );
}

function ReviewCard({ s, parents, leaving, onAccept, onPick, onLeave }: {
  s: StructSuggestion; parents: { id: string; name: string }[]; leaving: boolean;
  onAccept: (id: string, name: string) => void; onPick: (id: string, name: string) => void; onLeave: () => void;
}) {
  const c = confidence(s);
  const top = s.candidates[0];
  const [pick, setPick] = useState(top?.id ?? '');
  const shades = ['var(--accent)', 'var(--muted)', 'var(--border)'];
  const wordPeople = s.kind === 'district' ? 'say which area they are in' : 'say which district they are in';
  return (
    <div className={`rv-card${leaving ? ' out' : ''}`}>
      <div className="row" style={{ gap: 8 }}>
        <b>{s.name}</b>
        <Badge>{s.kind === 'district' ? 'District' : 'Congregation'}</Badge>
        <Badge kind={levelKind[c.level]}>{c.level === 'none' ? c.label : `${c.label} · ${c.pct}%`}</Badge>
        <span className="muted small">{s.people} {s.people === 1 ? 'person' : 'people'}</span>
      </div>
      {top ? (
        <div className="stack" style={{ gap: 4 }}>
          <div className="small">Suggested parent: <b>{top.name}</b> <span className="muted">(counting the {s.counted} who {wordPeople})</span></div>
          <div className="rv-bar" aria-hidden="true">{s.candidates.map((x, i) => <i key={x.id} style={{ width: `${(x.n / s.counted) * 100}%`, background: shades[i] ?? shades[2] }} />)}</div>
          {s.candidates.map((x) => <div key={x.id} className="row between small muted"><span>{x.name}</span><span>{x.n} of {s.counted}</span></div>)}
          {s.counted < 10 && <div className="small" style={{ color: 'var(--danger)' }}>Only {s.counted} {s.counted === 1 ? 'person' : 'people'} counted, so this is a weak signal.</div>}
        </div>
      ) : <div className="muted small">No one in this group has said which {s.kind === 'district' ? 'area' : 'district'} they belong to yet, so there is nothing to suggest.</div>}
      <div className="row">
        {top && <button className="btn small primary" onClick={() => onAccept(top.id, top.name)}>Accept suggestion</button>}
        <select className="input" style={{ width: 'auto', minWidth: 170 }} value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Choose another parent">
          <option value="">Choose a {s.kind === 'district' ? 'area' : 'district'}…</option>
          {parents.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button className="btn small" disabled={!pick} onClick={() => onPick(pick, parents.find((p) => p.id === pick)?.name ?? '')}>Place here</button>
        <button className="btn small ghost" onClick={onLeave}>Leave unassigned</button>
      </div>
    </div>
  );
}

function TreeNode({ id, icon, label, count, mismatch, open, onFlip, hasKids, children, onCount, countTitle, action, muted, empty }: {
  id: string; icon: string; label: string; count: number; mismatch?: number; open: boolean; onFlip: () => void; hasKids: boolean;
  children?: ReactNode; onCount?: () => void; countTitle?: string; action?: ReactNode; muted?: boolean; empty?: string;
}) {
  return (
    <div className={`tr-node${open ? ' open' : ''}`} data-id={id}>
      <div className="tr-row">
        <button className="tr-chev" onClick={onFlip} disabled={!hasKids && !empty} aria-label={open ? 'Collapse' : 'Expand'} aria-expanded={open} style={{ visibility: hasKids || empty ? 'visible' : 'hidden' }}>
          <Icon name="chev" size={16} />
        </button>
        <Icon name={icon} size={16} />
        <span className="grow" style={{ fontWeight: muted ? 500 : 600, color: muted ? 'var(--muted)' : undefined }}>{label}</span>
        {!!mismatch && <Badge kind="warn">{mismatch} differ</Badge>}
        {onCount ? <button className="btn small ghost" title={countTitle} onClick={onCount}>{count}</button> : <span className="muted small" style={{ minWidth: 28, textAlign: 'right' }}>{count}</span>}
        {action}
      </div>
      {(hasKids || empty) && <div className="tr-kids"><div>{children}{empty && !hasKids && <div className="muted small" style={{ padding: '6px 12px' }}>{empty}</div>}</div></div>}
    </div>
  );
}

function DistrictNode({ d, open, onFlip, hitC, onCount, onMove, parentId }: {
  d: StructDistrict; open: boolean; onFlip: () => void; hitC: (c: StructCong) => boolean; parentId: string;
  onCount: (k: Kind, c: StructCong) => void; onMove: (k: Kind, c: StructCong, current: string) => void;
}) {
  return (
    <TreeNode id={d.id} icon="pin" label={d.name} count={d.people} mismatch={d.mismatch} open={open} onFlip={onFlip} hasKids={d.congregations.length > 0}
      onCount={() => onCount('district', d)} countTitle="See these people"
      action={<button className="btn small ghost" onClick={() => onMove('district', d, parentId)}>Move…</button>}>
      {d.congregations.filter(hitC).map((c) => (
        <TreeNode key={c.id} id={c.id} icon="pin" label={c.name} count={c.people} mismatch={c.mismatch} open={false} onFlip={() => undefined} hasKids={false}
          onCount={() => onCount('congregation', c)} countTitle="See these people"
          action={<button className="btn small ghost" onClick={() => onMove('congregation', c, d.id)}>Move…</button>} />
      ))}
    </TreeNode>
  );
}

function MoveDialog({ move, areas, districts, onClose, onSave }: {
  move: { kind: Kind; id: string; name: string; current: string };
  areas: { id: string; name: string }[]; districts: { id: string; name: string }[];
  onClose: () => void; onSave: (parent: string | null, name: string) => Promise<void>;
}) {
  const options = move.kind === 'district' ? areas : districts.filter((d) => d.id !== move.id);
  const [to, setTo] = useState(move.current);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const word = move.kind === 'district' ? 'area' : 'district';
  return (
    <Modal title={`Move ${move.name}`} onClose={onClose}>
      <div className="stack">
        <Field label={`New ${word}`}>
          <select className="input" value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">Unassigned</option>
            {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </Field>
        <p className="hint" style={{ margin: 0 }}>Past attendance and sign-ups keep the {word} they were saved with, so earlier reports do not change. From now on, this {move.kind} is shown under the new {word}. The people are not moved; if their own {word} then differs, you can update them from the list below the tree.</p>
        {err && <Alert>{err}</Alert>}
        <button className="btn primary block" disabled={busy || to === move.current} onClick={async () => {
          setBusy(true); setErr('');
          try { await onSave(to || null, options.find((o) => o.id === to)?.name ?? 'Unassigned'); } catch (e) { setErr(errMsg(e)); setBusy(false); }
        }}>{busy ? 'Moving…' : 'Move'}</button>
      </div>
    </Modal>
  );
}

function AreaPeople({ area, people, districtName, onClose }: {
  area: StructArea; people: import('../../lib/types').Person[]; districtName: Map<string, string>; onClose: () => void;
}) {
  const ids = useMemo(() => new Set(area.districts.map((d) => d.id)), [area]);
  const list = useMemo(() => people.filter((p) => !p.merged_into && p.district_group_id && ids.has(p.district_group_id)), [people, ids]);
  const [q, setQ] = useState('');
  const shown = list.filter((p) => matchesAll(q, [p.full_name, p.contact, p.district_group_id ? districtName.get(p.district_group_id) : '']));
  return (
    <Modal title={`${area.name}: ${list.length} ${list.length === 1 ? 'person' : 'people'}`} onClose={onClose}>
      <div className="stack" style={{ gap: 12 }}>
        <input className="input" placeholder="Search by name, district, phone…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <div style={{ maxHeight: 320, overflowY: 'auto' }} className="stack">
          {shown.map((p) => <div className="small" key={p.id}><b>{p.full_name}</b> <span className="muted">{[p.district_group_id ? districtName.get(p.district_group_id) : '', p.contact].filter(Boolean).join(' · ')}</span></div>)}
          {!shown.length && <span className="muted small">No one found.</span>}
        </div>
        <p className="hint" style={{ margin: 0 }}>These are the people in this area’s districts. To move people, open a district or congregation.</p>
      </div>
    </Modal>
  );
}
