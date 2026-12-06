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
import { SplitDistrict } from '../../components/SplitDistrict';

export function Districts() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['districts'], queryFn: api.districts });
  const [rename, setRename] = useState<DistrictGroup | null>(null);
  const [name, setName] = useState('');
  const [merge, setMerge] = useState<DistrictGroup | null>(null);
  const [target, setTarget] = useState<DistrictGroup | null>(null);
  const [search, setSearch] = useState('');
  const [listFor, setListFor] = useState<DistrictGroup | null>(null);
  const everyone = useQuery({ queryKey: ['people'], queryFn: api.allPeople, refetchInterval: 30_000 });
  const [split, setSplit] = useState<DistrictGroup | null>(null);
  const reload = () => { void qc.invalidateQueries({ queryKey: ['districts'] }); void qc.invalidateQueries({ queryKey: ['district-groups'] }); void qc.invalidateQueries({ queryKey: ['group-merges'] }); void qc.invalidateQueries({ queryKey: ['people'] }); void qc.invalidateQueries({ queryKey: ['people-moves'] }); };
  if (q.isLoading) return <div className="page wide"><Loading /></div>;
  return (
    <div className="page wide stack">
      <h1>Districts</h1>
      <p className="muted">Members type districts in their own way. Similar spellings are grouped automatically (for example “Kitwe”, “kitwe ” and “Kitwee”). Rename a group to fix its official name, merge two groups that are really the same place, or split a group that joined two different places. Every merge can be undone below.</p>
      {q.error && <Alert>{errMsg(q.error)}</Alert>}
      <input className="input" placeholder="Search districts, spellings or the people in them…" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="table-wrap">
        <table className="tbl">
          <thead><tr><th>District</th><th>People</th><th>Spellings seen</th><th></th></tr></thead>
          <tbody>
            {q.data?.filter((g) => matchesAll(search, [g.name, ...g.variants, ...(everyone.data ?? []).filter((p) => !p.merged_into && (p.district_group_id) === g.id).flatMap((p) => [p.full_name, p.contact])])).map((g) => (
              <tr key={g.id}>
                <td><b>{g.name}</b></td><td><button className="btn small ghost" title="See these people and move them" onClick={() => setListFor(g)}>{g.people}</button></td>
                <td style={{ whiteSpace: 'normal', maxWidth: 360 }} className="muted small">{g.variants.join(', ')}</td>
                <td className="row" style={{ flexWrap: 'nowrap' }}>
                  <button className="btn small" onClick={() => { setRename(g); setName(g.name); }}>Rename</button>
                  <button className="btn small ghost" onClick={() => { setMerge(g); setTarget(null); }}>Merge…</button>
                  <button className="btn small ghost" onClick={() => setSplit(g)}>Split…</button>
                </td>
              </tr>
            ))}
            {!q.data?.length && <tr><td colSpan={4} className="muted center">No districts yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {listFor && <GroupPeople kind="district" group={listFor} groups={q.data ?? []} people={everyone.data ?? []} onClose={() => setListFor(null)} onDone={(m) => { setListFor(null); reload(); toast(m); }} />}
      <MoveHistory kind="district" onDone={reload} />
      <MergeHistory kind="district" onDone={reload} />
      {split && <SplitDistrict group={split} onClose={() => setSplit(null)} onDone={(m) => { setSplit(null); reload(); toast(m); }} />}
      {rename && (
        <Modal title="Rename district" onClose={() => setRename(null)}>
          <form className="stack" onSubmit={async (e) => { e.preventDefault(); try { await api.renameDistrict(rename.id, name.trim()); setRename(null); reload(); toast('Renamed.'); } catch (x) { toast(errMsg(x)); } }}>
            <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus /></Field>
            <p className="hint" style={{ margin: 0 }}>Past attendance records keep the spelling they had at the time.</p>
            <button className="btn primary block">Save</button>
          </form>
        </Modal>
      )}
      {merge && !target && (
        <Modal title={`Merge “${merge.name}” into…`} onClose={() => setMerge(null)}>
          <div className="stack">
            {q.data?.filter((g) => g.id !== merge.id).map((g) => <button key={g.id} className="btn block" style={{ justifyContent: 'flex-start' }} onClick={() => setTarget(g)}>{g.name}</button>)}
          </div>
        </Modal>
      )}
      {merge && target && (
        <ConfirmDialog title="Merge these districts?" danger confirmLabel="Merge" onClose={() => { setMerge(null); setTarget(null); }}
          body={<p>Everyone in <b>{merge.name}</b> will be moved to <b>{target.name}</b>, and the group “{merge.name}” will disappear. Its spellings will be understood as {target.name} from now on.</p>}
          onConfirm={async () => { await api.mergeDistricts(merge.id, target.id); reload(); toast('Merged.'); }} />
      )}
    </div>
  );
}
