import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { errMsg } from '../lib/format';
import { parseCsv, readFile, type Grid } from '../lib/importParse';
import type { ImportDecision, ImportPreviewRow, ImportStatus } from '../lib/types';
import { Alert, Badge, Modal, useToast } from './ui';

const NAME: Record<ImportStatus, string> = {
  same: 'Already there, same area', unassigned: 'There, but without an area', other_area: 'There, under a different area', near: 'Looks like an existing district',
  new: 'New', duplicate: 'Listed twice', unknown_area: 'Area not found', invalid: 'Not readable',
};

/** Loads Apostle Area + District lists, shows what would change, and adds only what is new. Nothing existing is renamed or moved. */
export function DistrictImport({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const hist = useQuery({ queryKey: ['district-import-history'], queryFn: api.districtImportHistory });
  const [text, setText] = useState('');
  const [rows, setRows] = useState<ImportPreviewRow[] | null>(null);
  const [near, setNear] = useState<Record<number, 'variant' | 'create' | 'skip'>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const toRows = (g: Grid) => {
    const body = g.length && /^area/i.test(g[0]![0] ?? '') ? g.slice(1) : g;
    return body.map((r) => ({ area: (r[0] ?? '').trim(), district: (r[1] ?? '').trim() })).filter((r) => r.area || r.district);
  };
  const run = async (g: Grid) => {
    setErr(''); setBusy(true);
    try {
      const input = toRows(g);
      if (!input.length) throw new Error('Nothing to read. Use two columns: Area, District.');
      const out = await api.districtImportPreview(input);
      setRows(out);
      setNear(Object.fromEntries(out.filter((r) => r.status === 'near').map((r) => [r.i, 'variant' as const])));
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const counts = useMemo(() => {
    const c: Partial<Record<ImportStatus, number>> = {};
    for (const r of rows ?? []) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [rows]);

  const decisions = (): ImportDecision[] => (rows ?? []).flatMap((r): ImportDecision[] => {
    if (r.status === 'new') return [{ area: r.area, district: r.district, action: 'create' }];
    if (r.status === 'unassigned' && r.group_id) return [{ area: r.area, district: r.district, action: 'assign', target: r.group_id }];
    if (r.status === 'near' && r.group_id) {
      const d = near[r.i] ?? 'variant';
      if (d === 'variant') return [{ area: r.area, district: r.district, action: 'variant', target: r.group_id }];
      if (d === 'create') return [{ area: r.area, district: r.district, action: 'create' }];
    }
    return [];
  });
  const todo = decisions();

  const apply = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api.districtImportApply(todo);
      toast(`${r.created} added, ${r.assigned} placed under an area, ${r.spellings} spelling${r.spellings === 1 ? '' : 's'} recorded.`);
      setRows(null); setText('');
      void qc.invalidateQueries({ queryKey: ['district-import-history'] }); void qc.invalidateQueries({ queryKey: ['district-options'] });
      onDone();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const undo = async (id: string) => {
    try {
      const r = await api.districtImportUndo(id);
      toast(`Undone: ${r.removed} removed${r.kept ? `, ${r.kept} kept because they are in use` : ''}.`);
      void qc.invalidateQueries({ queryKey: ['district-import-history'] }); onDone();
    } catch (e) { toast(errMsg(e)); }
  };

  const shown = (rows ?? []).filter((r) => r.status !== 'same');
  return (
    <Modal title="Import districts" onClose={onClose}>
      <div className="stack" style={{ gap: 14 }}>
        {!rows ? (
          <>
            <p className="muted small" style={{ margin: 0 }}>Paste or upload two columns: <b>Area</b>, <b>District</b> (one district per line). You see what would change before anything is saved. Existing districts are never renamed or moved.</p>
            <textarea className="input" rows={8} placeholder={'Area, District\nLusaka East - Luangwa, Kabulonga'} value={text} onChange={(e) => setText(e.target.value)} />
            <div className="row" style={{ gap: 8 }}>
              <button className="btn primary" disabled={busy || !text.trim()} onClick={() => void run(parseCsv(text))}>{busy ? 'Checking…' : 'Check the list'}</button>
              <label className="btn ghost">Upload a file
                <input type="file" accept=".csv,.xlsx,.txt" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) readFile(f).then(run).catch((x) => setErr(errMsg(x))); }} />
              </label>
            </div>
            {(hist.data?.length ?? 0) > 0 && (
              <div className="stack" style={{ gap: 6 }}>
                <b style={{ fontSize: 14 }}>Earlier imports</b>
                {hist.data!.map((h) => (
                  <div className="row between" key={h.id} style={{ gap: 12, padding: '6px 0', borderTop: '1px solid var(--border)' }}>
                    <div className="small">{new Date(h.made_at).toLocaleString()}{h.by ? ` · ${h.by}` : ''}<br /><span className="muted">{h.created} added, {h.assigned} placed, {h.spellings} spelling{h.spellings === 1 ? '' : 's'}</span></div>
                    {h.undone ? <Badge>Undone</Badge> : <button className="btn small" onClick={() => void undo(h.id)}>Undo</button>}
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {(Object.keys(counts) as ImportStatus[]).map((k) => <Badge key={k} kind={k === 'new' ? 'ok' : k === 'near' || k === 'other_area' || k === 'unknown_area' || k === 'invalid' ? 'danger' : ''}>{counts[k]} · {NAME[k]}</Badge>)}
            </div>
            <div className="stack" style={{ gap: 0, maxHeight: 320, overflowY: 'auto' }}>
              {shown.map((r) => (
                <div key={r.i} className="row between" style={{ gap: 10, padding: '7px 0', borderTop: '1px solid var(--border)', alignItems: 'flex-start' }}>
                  <div style={{ minWidth: 0 }}>
                    <div><b>{r.district || '(blank)'}</b> <span className="muted small">{r.area}</span></div>
                    <div className="muted small">
                      {NAME[r.status]}
                      {r.status === 'near' && <> · “{r.group_name}”{r.group_area ? ` (${r.group_area})` : ''}</>}
                      {r.status === 'other_area' && <> · now under {r.group_area}, left as it is</>}
                      {r.status === 'unassigned' && <> · will be placed under {r.area}</>}
                    </div>
                  </div>
                  {r.status === 'near' && (
                    <select className="input" style={{ width: 'auto' }} value={near[r.i] ?? 'variant'} onChange={(e) => setNear((n) => ({ ...n, [r.i]: e.target.value as 'variant' }))}>
                      <option value="variant">Same district, record this spelling</option>
                      <option value="create">Different district, add it</option>
                      <option value="skip">Skip</option>
                    </select>
                  )}
                </div>
              ))}
              {shown.length === 0 && <p className="muted" style={{ margin: 0 }}>Everything in this list is already in the system.</p>}
            </div>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn primary" disabled={busy || todo.length === 0} onClick={() => void apply()}>{busy ? 'Saving…' : `Apply ${todo.length} change${todo.length === 1 ? '' : 's'}`}</button>
              <button className="btn ghost" onClick={() => setRows(null)}>Back</button>
            </div>
          </>
        )}
        {err && <Alert>{err}{/permission|does not exist|function/i.test(err) ? ' If this is new, run the SQL file 40_district_import_and_pick.sql in Supabase first.' : ''}</Alert>}
      </div>
    </Modal>
  );
}
