import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { GroupMerge } from '../lib/types';
import { ConfirmDialog, useToast } from './ui';

/** Earlier merges of districts or congregations, each with an Undo. There is no time limit. */
export function MergeHistory({ kind, onDone }: { kind: 'district' | 'congregation'; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const word = kind === 'district' ? 'district' : 'congregation';
  const q = useQuery({ queryKey: ['group-merges', kind], queryFn: () => api.groupMerges(kind) });
  const [undo, setUndo] = useState<GroupMerge | null>(null);
  const rows = q.data ?? [];
  if (!rows.length) return null;
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <h2 style={{ margin: 0, fontSize: 17 }}>Earlier merges</h2>
      <p className="muted small" style={{ margin: 0 }}>Undo brings the {word} back with the people and spellings that were moved. Anyone edited or moved again since stays where they are now.</p>
      {rows.map((m) => (
        <div className="row between" key={m.id} style={{ gap: 12, padding: '8px 0', borderTop: '1px solid var(--border)' }}>
          <div>
            <div><b>{m.from_name}</b> into <b>{m.to_name}</b></div>
            <div className="muted small">{new Date(m.merged_at).toLocaleString()}{m.by ? ` · ${m.by}` : ''} · {m.people} {m.people === 1 ? 'person' : 'people'}{m.entries ? `, ${m.entries} sign-ups` : ''}</div>
            {!m.target_exists && <div className="small" style={{ color: 'var(--c4)' }}>{m.to_name} no longer exists, so this cannot be undone.</div>}
            {m.target_exists && !m.name_free && <div className="small" style={{ color: 'var(--c4)' }}>A {word} called {m.from_name} already exists. Rename or merge it first.</div>}
          </div>
          <button className="btn small" disabled={!m.target_exists || !m.name_free} onClick={() => setUndo(m)}>Undo</button>
        </div>
      ))}
      {undo && (
        <ConfirmDialog title={`Undo the merge of “${undo.from_name}”?`} confirmLabel="Undo merge" onClose={() => setUndo(null)}
          body={<p><b>{undo.from_name}</b> comes back as its own {word}. The {undo.people} {undo.people === 1 ? 'person' : 'people'} and the spellings that were moved go back to it, and {undo.to_name} keeps everyone else.</p>}
          onConfirm={async () => {
            const r = await api.undoGroupMerge(undo.id);
            toast(`Restored “${undo.from_name}” with ${r.people} ${r.people === 1 ? 'person' : 'people'}.`);
            void qc.invalidateQueries({ queryKey: ['group-merges'] });
            onDone();
          }} />
      )}
    </div>
  );
}
