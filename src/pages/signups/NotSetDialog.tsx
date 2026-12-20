import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { errMsg } from '../../lib/format';
import { useLookups } from '../../lib/auth';
import { areaPass } from '../../lib/areaFilter';
import { valueOf, type EntryLike, type FilterKey } from '../../lib/entryFilter';
import type { SignupDetailInfo } from '../../lib/types';
import { Alert, Loading, Modal, useToast } from '../../components/ui';
import { EditPersonDialog, type EditTarget } from './EditPersonDialog';

export const FIELD_NAME: Record<FilterKey, string> = { title: 'title', area: 'area', district: 'district', voice: 'voice part', choir: 'choir' };

type Row = EntryLike & EditTarget & { id: string };

/** The people behind a "Not set" bar in the analytics: who left that field empty, with a quick way to fill it in. */
export function NotSetDialog({ list, field, days, areas, onClose }: { list: SignupDetailInfo; field: FilterKey; days: string[]; areas: string[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { titles } = useLookups();
  const tnames = useMemo(() => new Map(titles.map((t) => [t.id, t.name])), [titles]);
  const [editing, setEditing] = useState<Row | null>(null);
  const q = useQuery({
    queryKey: ['signup-notset', list.id, days],
    queryFn: async (): Promise<Row[]> => {
      if (list.multi_day) {
        const g = await api.signupGrid(list.id);
        return g.rows.filter((r) => r.status !== 'pending' && (!days.length || days.some((d) => r.marks[d]))) as Row[];
      }
      return (await api.signupEntries(list.id, false)) as Row[];
    },
  });
  const rows = (q.data ?? []).filter((r) => valueOf(r, field, tnames) === '' && areaPass(r.area, areas));
  const refresh = () => {
    for (const k of ['signup-notset', 'signup-analytics', 'signup-entries', 'signup-grid']) void qc.invalidateQueries({ queryKey: [k] });
  };
  return (
    <Modal title={`No ${FIELD_NAME[field]} given`} onClose={onClose}>
      <div className="stack" style={{ gap: 10 }}>
        {q.error && <Alert>{errMsg(q.error)}</Alert>}
        {q.isLoading ? <Loading /> : !rows.length ? (
          <p className="muted" style={{ margin: 0 }}>Everyone now has a {FIELD_NAME[field]}.</p>
        ) : (
          <>
            <p className="muted small" style={{ margin: 0 }}>
              {rows.length} {rows.length === 1 ? 'person' : 'people'} left the {FIELD_NAME[field]} empty. That is fine when it is not known. Use Edit only if you do know it.
            </p>
            {rows.map((r) => (
              <div className="item" key={r.id}>
                <div className="grow">
                  <b>{r.display_name}</b>
                  <div className="muted small">{[r.area, r.district, r.voice_part, r.contact].filter(Boolean).join(' · ') || 'Nothing else filled in'}</div>
                </div>
                <button className="btn small" onClick={() => setEditing(r)}>Edit</button>
              </div>
            ))}
          </>
        )}
      </div>
      {editing && <EditPersonDialog target={editing} list={list} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); toast('Saved.'); }} />}
    </Modal>
  );
}
