import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { errMsg } from '../../lib/format';
import type { DistrictGroup } from '../../lib/types';
import { Alert, ConfirmDialog, Field, Loading, Modal, useToast } from '../../components/ui';
import { MergeHistory } from '../../components/MergeHistory';
import { MoveHistory } from '../../components/MoveHistory';
import { GroupPeople } from '../../components/GroupPeople';
import { matchesAll } from '../../lib/search';

/** Titles that people wrote in their own words (Deacon, Evangelist…), grouped like districts so spellings can be merged and fixed. */
export function Titles() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['title-groups'], queryFn: api.titleGroups });
  const everyone = useQuery({ queryKey: ['people'], queryFn: api.allPeople, refetchInterval: 30_000 });
  const [rename, setRename] = useState<DistrictGroup | null>(null);
  const [name, setName] = useState('');
  const [merge, setMerge] = useState<DistrictGroup | null>(null);
  const [target, setTarget] = useState<DistrictGroup | null>(null);
  const [search, setSearch] = useState('');
  const [listFor, setListFor] = useState<DistrictGroup | null>(null);
  const reload = () => {
    for (const k of ['title-groups', 'group-merges', 'people', 'people-moves', 'signup-entries', 'signup-grid']) void qc.invalidateQueries({ queryKey: [k] });
  };
  if (q.isLoading) return <div className="page wide"><Loading /></div>;
  const inGroup = (g: DistrictGroup) => (everyone.data ?? []).filter((p) => !p.merged_into && (p.title_specify ?? '').trim().toLowerCase() === g.name.toLowerCase());
  return (
    <div className="page wide stack">
      <h1>Written titles</h1>
      <p className="muted">Some titles (such as “Other”) ask people to write their own. Different spellings of the same title are grouped automatically, for example “Deacon”, “deacon ” and “Deakon”. Rename a group to fix its official spelling, or merge two groups that are really the same title. Tap a number to see those people and move some of them to another title. Every merge and move can be undone below.</p>
      {q.error && <Alert>{errMsg(q.error)}</Alert>}
      <input className="input" placeholder="Search titles, spellings or the people with them…" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="table-wrap">
        <table className="tbl">
          <thead><tr><th>Title</th><th>People</th><th>Sign-ups</th><th>Spellings seen</th><th></th></tr></thead>
          <tbody>
            {q.data?.filter((g) => matchesAll(search, [g.name, ...g.variants, ...inGroup(g).flatMap((p) => [p.full_name, p.contact])])).map((g) => (
              <tr key={g.id}>
                <td><b>{g.name}</b></td>
                <td><button className="btn small ghost" title="See these people and move them" onClick={() => setListFor(g)}>{g.people}</button></td>
                <td>{g.entries ?? 0}</td>
                <td style={{ whiteSpace: 'normal', maxWidth: 360 }} className="muted small">{g.variants.join(', ')}</td>
                <td className="row" style={{ flexWrap: 'nowrap' }}>
                  <button className="btn small" onClick={() => { setRename(g); setName(g.name); }}>Rename</button>
                  <button className="btn small ghost" onClick={() => { setMerge(g); setTarget(null); }}>Merge…</button>
                </td>
              </tr>
            ))}
            {!q.data?.length && <tr><td colSpan={5} className="muted center">No written titles yet. They appear here once someone picks a title that asks for details and types their own.</td></tr>}
          </tbody>
        </table>
      </div>
      {listFor && <GroupPeople kind="title" group={listFor} groups={q.data ?? []} people={everyone.data ?? []} onClose={() => setListFor(null)} onDone={(m) => { setListFor(null); reload(); toast(m); }} />}
      <MoveHistory kind="title" onDone={reload} />
      <MergeHistory kind="title" onDone={reload} />
      {rename && (
        <Modal title="Rename title" onClose={() => setRename(null)}>
          <form className="stack" onSubmit={async (e) => { e.preventDefault(); try { await api.renameTitleGroup(rename.id, name.trim()); setRename(null); reload(); toast('Renamed.'); } catch (x) { toast(errMsg(x)); } }}>
            <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus /></Field>
            <p className="hint" style={{ margin: 0 }}>Everyone with this title, and every sign-up, shows the new spelling. Past attendance records keep the title they had at the time.</p>
            <button className="btn primary block">Save</button>
          </form>
        </Modal>
      )}
      {merge && !target && (
        <Modal title={`Merge “${merge.name}” into…`} onClose={() => setMerge(null)}>
          <div className="stack">
            {q.data?.filter((g) => g.id !== merge.id).map((g) => <button key={g.id} className="btn block" style={{ justifyContent: 'flex-start' }} onClick={() => setTarget(g)}>{g.name}</button>)}
            {(q.data?.length ?? 0) < 2 && <p className="muted small" style={{ margin: 0 }}>There is no other title to merge into yet.</p>}
          </div>
        </Modal>
      )}
      {merge && target && (
        <ConfirmDialog title="Merge these titles?" danger confirmLabel="Merge" onClose={() => { setMerge(null); setTarget(null); }}
          body={<p>Everyone with <b>{merge.name}</b> will be changed to <b>{target.name}</b>, and the group “{merge.name}” will disappear. Its spellings will be understood as {target.name} from now on. You can undo this below.</p>}
          onConfirm={async () => { await api.mergeTitleGroups(merge.id, target.id); reload(); toast('Merged.'); }} />
      )}
    </div>
  );
}
