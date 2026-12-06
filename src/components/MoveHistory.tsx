import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type GroupKind } from '../lib/api';
import { ConfirmDialog, useToast } from './ui';

interface MoveRow { id: string; to_name: string; people: number; moved_at: string; by: string | null; names: string[] }

/** Earlier moves of people between districts or congregations, each with an Undo. */
export function MoveHistory({ kind, onDone }: { kind: GroupKind; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['people-moves', kind], queryFn: () => api.peopleMoves(kind) });
  const [undo, setUndo] = useState<MoveRow | null>(null);
  const rows = (q.data ?? []) as MoveRow[];
  if (!rows.length) return null;
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <h2 style={{ margin: 0, fontSize: 17 }}>Earlier moves of people</h2>
      <p className="muted small" style={{ margin: 0 }}>Undo sends those people back to where they were. Anyone changed again since stays where they are now.</p>
      {rows.map((m) => (
        <div className="row between" key={m.id} style={{ gap: 12, padding: '8px 0', borderTop: '1px solid var(--border)' }}>
          <div>
            <div><b>{m.people} {m.people === 1 ? 'person' : 'people'}</b> moved to <b>{m.to_name}</b></div>
            <div className="muted small">{new Date(m.moved_at).toLocaleString()}{m.by ? ` · ${m.by}` : ''} · {m.names.join(', ')}{m.people > m.names.length ? '…' : ''}</div>
          </div>
          <button className="btn small" onClick={() => setUndo(m)}>Undo</button>
        </div>
      ))}
      {undo && (
        <ConfirmDialog title="Undo this move?" confirmLabel="Undo move" onClose={() => setUndo(null)}
          body={<p>{undo.people} {undo.people === 1 ? 'person goes' : 'people go'} back to where {undo.people === 1 ? 'they were' : 'they were'} before being moved to <b>{undo.to_name}</b>.</p>}
          onConfirm={async () => {
            const r = await api.undoPeopleMove(undo.id, kind);
            toast(`Moved back ${r.people} ${r.people === 1 ? 'person' : 'people'}${r.skipped ? `. ${r.skipped} changed since, so they stayed.` : '.'}`);
            void qc.invalidateQueries({ queryKey: ['people-moves'] });
            onDone();
          }} />
      )}
    </div>
  );
}
