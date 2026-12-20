import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { errMsg, fmtDay, fmtTime } from '../../lib/format';
import { dayStarted } from '../../lib/signupDays';
import { shortName } from '../../lib/shortName';
import type { PickKey, ReviewCard, ReviewItem, ReviewPick, SignupDay, SignupDetailInfo, SignupGrid, SignupGridRow } from '../../lib/types';
import { Alert, Badge, ConfirmDialog, Icon, Loading, useToast } from '../../components/ui';
import { formatContactInput, contactOk } from '../../lib/format';
import { EditPersonDialog } from './EditPersonDialog';
import { useCanEdit } from './common';
import { useLookups } from '../../lib/auth';
import { EntryFilterBar } from '../../components/EntryFilterBar';
import { emptyFilt, entryOptions, entryPasses, type Filt } from '../../lib/entryFilter';
import { DayChips } from '../../components/DayChips';
import { AreaChips } from '../../components/AreaChips';
import { areaIds, areaPass } from '../../lib/areaFilter';

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** Rows that count: waiting-for-review sign-ups are shown but never counted as present. */
export const confirmedRows = (g: SignupGrid) => g.rows.filter((r) => r.status !== 'pending');

export function useSignupGrid(listId: string) {
  return useQuery({ queryKey: ['signup-grid', listId], queryFn: () => api.signupGrid(listId), enabled: Boolean(listId), refetchInterval: 8_000 });
}

/** People down, days across. Staff open and close each day; each tick shows the time the person was marked. */
export function MultiDayTab({ list, canManage, canFix, readOnly = false }: { list: SignupDetailInfo; canManage: boolean; canFix: boolean; readOnly?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useSignupGrid(list.id);
  const [f, setF] = useState<Filt>(emptyFilt);
  const [glance, setGlance] = useState<string[]>([]);
  const { titles } = useLookups();
  const tnames = useMemo(() => new Map(titles.map((t) => [t.id, t.name])), [titles]);
  const [showWaiting, setShowWaiting] = useState(true);
  const [newDay, setNewDay] = useState(today());
  const [unmark, setUnmark] = useState<{ row: SignupGridRow; day: SignupDay } | null>(null);
  const [removing, setRemoving] = useState<SignupDay | null>(null);
  const [editing, setEditing] = useState<SignupGridRow | null>(null);
  const [dropping, setDropping] = useState<SignupGridRow | null>(null);
  const canRemove = useCanEdit();   // admins and event managers
  const removedQ = useQuery({ queryKey: ['signup-entries', list.id, true], queryFn: () => api.signupEntries(list.id, true), enabled: canRemove });
  const removedRows = (removedQ.data ?? []).filter((r) => r.removed);
  const [busy, setBusy] = useState('');
  const g = q.data;
  const reload = () => { void qc.invalidateQueries({ queryKey: ['signup-entries'] }); void qc.invalidateQueries({ queryKey: ['signup-grid'] }); void qc.invalidateQueries({ queryKey: ['signup'] }); void qc.invalidateQueries({ queryKey: ['signup-review'] }); };
  const run = async (key: string, f: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try { await f(); if (ok) toast(ok); reload(); } catch (e) { toast(errMsg(e)); } finally { setBusy(''); }
  };

  const confirmed = useMemo(() => (g ? confirmedRows(g) : []), [g]);
  const opts = useMemo(() => entryOptions(g?.rows ?? [], tnames), [g, tnames]);
  const sel = useMemo(() => (g ? (glance.length ? g.days.filter((d) => glance.includes(d.id)) : g.days) : []), [g, glance]);
  const stats = useMemo(() => {
    if (!g) return null;
    const subset = glance.length > 0;
    // A day that has not started (a later date, not open, nobody marked) is left out of the average and of "came every day".
    const started = sel.filter((d) => dayStarted(d));
    const notStarted = sel.filter((d) => !started.includes(d));
    const days = started.length;
    const here = (r: SignupGridRow) => sel.some((d) => r.marks[d.id]);
    const total = started.reduce((n, d) => n + d.present, 0);
    const every = days > 0 ? confirmed.filter((r) => started.every((d) => r.marks[d.id])).length : 0;
    return {
      people: subset ? confirmed.filter(here).length : confirmed.length, days, notStarted, avg: days ? Math.round((total / days) * 10) / 10 : 0, every,
      waiting: subset ? g.rows.filter((r) => r.status === 'pending' && here(r)).length : g.rows.length - confirmed.length,
    };
  }, [g, confirmed, sel, glance]);

  if (q.isLoading) return <Loading />;
  if (q.error || !g || !stats) return <Alert>{errMsg(q.error ?? 'Could not load the days.')}</Alert>;
  const shown = g.rows.filter((r) => (showWaiting || r.status !== 'pending') && entryPasses(r, f, tnames, canManage));
  const peak = Math.max(1, ...sel.map((d) => d.present));
  const hasChoir = g.rows.some((r) => r.choir);
  const dayLocked = (d: SignupDay) => !canManage && !d.is_open;

  return (
    <div className="stack">
      <div className="card stack" style={{ gap: 12 }}>
        <div className="row between">
          <h3 style={{ margin: 0 }}>Days</h3>
          {canManage && (
            <div className="row" style={{ gap: 8 }}>
              <input className="input" type="date" value={newDay} onChange={(e) => setNewDay(e.target.value)} style={{ width: 'auto' }} aria-label="Date to add" />
              <button className="btn primary" disabled={!newDay || busy === 'add'} onClick={() => void run('add', () => api.signupDayAdd(list.id, newDay), 'Day added.')}><Icon name="plus" size={16} />Add day</button>
            </div>
          )}
        </div>
        {g.days.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>{canManage ? 'No days yet. Add the first date, then open it so people can sign up.' : 'No days yet. A manager adds the dates.'}</p>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {g.days.map((d) => (
              <div className="item" key={d.id}>
                <div className="grow">
                  <b>{fmtDay(d.day, true)}</b>
                  <div className="muted small">{d.present} present{d.pending ? ` · ${d.pending} waiting for review` : ''}</div>
                </div>
                <Badge kind={d.is_open ? 'ok' : ''}>{d.is_open ? 'Open' : 'Closed'}</Badge>
                {canManage && (
                  <>
                    <button className={`btn small ${d.is_open ? 'danger' : 'primary'}`} disabled={busy === d.id}
                      onClick={() => void run(d.id, () => api.signupDayOpen(d.id, !d.is_open), d.is_open ? 'Day closed.' : 'Day open. The QR code and link now sign people in for it.')}>
                      {d.is_open ? 'Close' : 'Open'}
                    </button>
                    {d.present + d.pending === 0 && <button className="btn small ghost" onClick={() => setRemoving(d)}>Remove</button>}
                  </>
                )}
              </div>
            ))}
          </div>
        )}
        <p className="muted small" style={{ margin: 0 }}>The QR code and link sign people in for the open day. When no day is open they show a “closed” message.</p>
      </div>

      {g.days.length > 0 && (
        <div className="card stack" style={{ gap: 12 }}>
          <h3 style={{ margin: 0 }}>At a glance</h3>
          {g.days.length > 1 && <DayChips days={g.days} value={glance} onChange={setGlance} label="Show figures for" />}
          <div className="statrow">
            <div className="stat"><b>{stats.people}</b><span>people</span></div>
            <div className="stat"><b>{stats.avg}</b><span>average per day</span></div>
            <div className="stat"><b>{stats.every}</b><span>{glance.length ? 'came on every chosen day' : 'came every day'}</span></div>
            <div className="stat"><b>{stats.waiting}</b><span>waiting for review</span></div>
          </div>
          {stats.notStarted.length > 0 && <p className="muted small" style={{ margin: 0 }}>{stats.notStarted.map((d) => fmtDay(d.day)).join(', ')} {stats.notStarted.length === 1 ? 'has' : 'have'} not started yet, so {stats.notStarted.length === 1 ? 'it is' : 'they are'} left out of the average and “came every day”.</p>}
          <div className="mdbars">
            {sel.map((d) => (
              <div className="mdbar" key={d.id}>
                <span>{fmtDay(d.day)}</span>
                <div className="track"><div className="fill" style={{ width: `${(d.present / peak) * 100}%` }} /></div>
                <b>{d.present}</b>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card">
        <div className="row between" style={{ marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>Attendance</h3>
          {stats.waiting > 0 && <label className="check small"><input type="checkbox" checked={showWaiting} onChange={(e) => setShowWaiting(e.target.checked)} />Show people waiting for review</label>}
        </div>
        <EntryFilterBar f={f} setF={setF} opts={opts} shown={shown.length} total={g.rows.length} withContact={canManage} />
        {!shown.length ? (
          <p className="muted center" style={{ padding: 24 }}>{g.rows.length ? 'Nobody matches those filters.' : 'Nobody has signed up yet. Open a day and show the QR code, or add people by hand.'}</p>
        ) : (
          <div className="table-wrap" style={{ maxHeight: '64dvh', overflow: 'auto' }}>
            <table className="tbl mdgrid">
              <thead>
                <tr>
                  <th className="namecell">Name</th>
                  <th className="hide-sm">Area</th><th className="hide-sm">District</th>{hasChoir && <th className="hide-sm">Choir</th>}<th className="hide-sm">Voice</th>{canManage && <th className="hide-sm">Contact</th>}
                  {g.days.map((d) => <th className="daycol" key={d.id}>{fmtDay(d.day)}{d.is_open && <div className="muted small">open</div>}</th>)}
                  <th className="daycol">Days</th>
                  <th className="sm-cell">Area</th>{hasChoir && <th className="sm-cell">Choir</th>}<th className="sm-cell">Voice</th>{canManage && <th className="sm-cell">Contact</th>}{canFix && <th />}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const wait = r.status === 'pending';
                  return (
                    <tr key={r.id}>
                      <td className="namecell"><span className="nm"><span className="hide-sm">{r.display_name}</span><span className="sm-inline">{shortName(r, titles)}</span> {wait && <Badge kind="warn">waiting for review</Badge>}</span>{r.district && <div className="sub sm-only">{r.district}</div>}</td>
                      <td className="hide-sm">{r.area}</td><td className="hide-sm">{r.district}</td>{hasChoir && <td className="hide-sm">{r.choir}</td>}<td className="hide-sm">{r.voice_part}</td>{canManage && <td className="hide-sm">{r.contact}</td>}
                      {g.days.map((d) => {
                        const at = r.marks[d.id];
                        return (
                          <td className="daycol" key={d.id}>
                            <button className={`mdcell ${at ? 'on' : ''} ${at && wait ? 'wait' : ''}`} disabled={readOnly || wait || dayLocked(d) || busy === `${r.id}${d.id}` || (Boolean(at) && !canManage)}
                              aria-label={`${r.display_name}, ${fmtDay(d.day)}: ${at ? 'present' : 'not marked'}`}
                              onClick={() => (at ? setUnmark({ row: r, day: d }) : void run(`${r.id}${d.id}`, () => api.signupMark(r.id, d.id, true)))}>
                              {at ? <><Icon name="check" size={14} /><span>{fmtTime(at)}</span></> : '·'}
                            </button>
                          </td>
                        );
                      })}
                      <td className="daycol"><b>{wait ? '–' : Object.keys(r.marks).length}</b></td>
                      <td className="sm-cell">{r.area}</td>{hasChoir && <td className="sm-cell">{r.choir}</td>}<td className="sm-cell">{r.voice_part}</td>{canManage && <td className="sm-cell">{r.contact}</td>}
                      {canFix && <td><div className="row" style={{ flexWrap: 'nowrap', gap: 6 }}>
                        <button className="btn small" onClick={() => setEditing(r)}>Edit</button>
                        {canRemove && <button className="btn small danger" onClick={() => setDropping(r)}>Remove</button>}
                      </div></td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small swipe-hint" style={{ margin: '10px 0 0' }}>Swipe sideways to see more days and details. The name stays in place.</p>
        <p className="muted small" style={{ margin: '10px 0 0' }}>Tap an empty box to mark someone present. Waiting-for-review sign-ups do not count until a manager confirms them in Review.</p>
      </div>

      {canRemove && removedRows.length > 0 && (
        <div className="card stack" style={{ gap: 8 }}>
          <h3 style={{ margin: 0 }}>Removed from this list ({removedRows.length})</h3>
          <p className="muted small" style={{ margin: 0 }}>They do not count anywhere. Restore brings someone back with the days they were marked.</p>
          {removedRows.map((r) => (
            <div className="item" key={r.id}>
              <div className="grow">
                <b>{r.display_name}</b>
                <div className="muted small">{r.removed_reason ? `Removed: ${r.removed_reason}` : 'Removed'}</div>
              </div>
              <button className="btn small" onClick={() => void run(`restore${r.id}`, () => api.signupRestore(r.id), 'Restored.')} disabled={busy === `restore${r.id}`}>Restore</button>
            </div>
          ))}
        </div>
      )}

      {(canManage || readOnly) && <GridExport list={list} grid={g} />}

      {editing && <EditPersonDialog target={editing} list={list} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); toast('Saved.'); }} />}
      {dropping && (
        <ConfirmDialog title={`Remove ${dropping.display_name}?`} danger askReason confirmLabel="Remove"
          body={<p>They stop counting on this list for every day. The removal and your reason are saved in the audit log, and you can restore them later from “Removed from this list”.</p>}
          onClose={() => setDropping(null)}
          onConfirm={async (reason) => { await api.signupRemove(dropping.id, reason); toast('Removed.'); reload(); }} />
      )}
      {unmark && (
        <ConfirmDialog title={`Take away ${unmark.row.display_name}'s mark?`} danger confirmLabel="Take away"
          body={<p>They will no longer show as present on {fmtDay(unmark.day.day, true)}. This is saved in the audit log.</p>}
          onClose={() => setUnmark(null)}
          onConfirm={async () => { await api.signupMark(unmark.row.id, unmark.day.id, false); reload(); }} />
      )}
      {removing && (
        <ConfirmDialog title={`Remove ${fmtDay(removing.day, true)}?`} danger confirmLabel="Remove day"
          body={<p>Nobody has signed up on this day yet, so nothing is lost.</p>}
          onClose={() => setRemoving(null)}
          onConfirm={async () => { await api.signupDayRemove(removing.id); reload(); }} />
      )}
    </div>
  );
}

export function GridExport({ list, grid }: { list: SignupDetailInfo; grid: SignupGrid }) {
  const [contact, setContact] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [absent, setAbsent] = useState(false);
  const [withStats, setWithStats] = useState(true);
  const [mode, setMode] = useState<'all' | 'pick'>('all');
  const [picked, setPicked] = useState<string[]>([]);
  const [areas, setAreas] = useState<string[]>([]);
  const { areas: lookupAreas } = useLookups();
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const days = mode === 'all' ? grid.days : grid.days.filter((d) => picked.includes(d.id));
  const single = days.length === 1;
  const flip = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const run = async (format: 'xlsx' | 'pdf') => {
    setErr(''); setBusy(format);
    try {
      const { exportSignupGrid } = await import('../../lib/export');
      const rows = (waiting ? grid.rows : confirmedRows(grid)).filter((r) => areaPass(r.area, areas));
      const aid = areaIds(areas, lookupAreas);
      await api.logExport('signup', list.id, format, { rows: rows.length, contact, days: days.length, all_days: mode === 'all', analytics: withStats, areas: areas.length ? areas : 'all' });
      const stats = withStats ? await api.signupAnalytics(list.id, mode === 'pick' ? days.map((d) => d.id) : null, aid.ids, aid.unset) : undefined;
      await exportSignupGrid({ title: list.title }, days, rows, { includeContact: contact, includeWaiting: waiting, includeAbsent: absent, allDays: mode === 'all', areas }, format, stats);
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(''); }
  };
  return (
    <div className="card flat stack">
      <h3 style={{ margin: 0 }}>Export</h3>
      <p className="muted small" style={{ margin: 0 }}>One row per person and one column per day, with the time they were marked. Each export is recorded in the audit log.</p>
      <AreaChips value={areas} onChange={setAreas} only={list.allowed_area_ids} />
      <div className="stack" style={{ gap: 8 }}>
        <b className="small">Days</b>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className={`btn small ${mode === 'all' ? 'primary' : ''}`} onClick={() => setMode('all')}>All days</button>
          <button type="button" className={`btn small ${mode === 'pick' ? 'primary' : ''}`} onClick={() => setMode('pick')}>Choose days</button>
        </div>
        {mode === 'pick' && (
          <div className="row" style={{ gap: 8 }}>
            {grid.days.map((d) => (
              <button type="button" key={d.id} className={`btn small ${picked.includes(d.id) ? 'primary' : ''}`} aria-pressed={picked.includes(d.id)} onClick={() => flip(d.id)}>{fmtDay(d.day)}</button>
            ))}
          </div>
        )}
        <span className="muted small">{mode === 'pick' && days.length === 0 ? 'Pick at least one day.' : single ? `One day: a simple list for ${fmtDay(days[0]!.day, true)}.` : `${days.length} days: people down, days across.`}</span>
      </div>
      {single && <label className="check"><input type="checkbox" checked={absent} onChange={(e) => setAbsent(e.target.checked)} />Also list people who were absent</label>}
      <label className="check"><input type="checkbox" checked={withStats} onChange={(e) => setWithStats(e.target.checked)} />Include analytics (figures, charts and tables) in the same file</label>
      <label className="check"><input type="checkbox" checked={contact} onChange={(e) => setContact(e.target.checked)} />Include contact numbers</label>
      <label className="check"><input type="checkbox" checked={waiting} onChange={(e) => setWaiting(e.target.checked)} />Include people still waiting for review</label>
      <div className="row">
        <button className="btn" disabled={!!busy || !grid.rows.length || days.length === 0} onClick={() => void run('xlsx')}>{busy === 'xlsx' ? 'Preparing…' : 'Download Excel'}</button>
        <button className="btn" disabled={!!busy || !grid.rows.length || days.length === 0} onClick={() => void run('pdf')}>{busy === 'pdf' ? 'Preparing…' : 'Download PDF'}</button>
      </div>
      {err && <Alert>{err}</Alert>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Review: doubtful matches wait here until a manager decides
// ---------------------------------------------------------------------------
export function ReviewTab({ list }: { list: SignupDetailInfo }) {
  const q = useQuery({ queryKey: ['signup-review', list.id], queryFn: () => api.signupReviewList(list.id), refetchInterval: 10_000 });
  if (q.isLoading) return <Loading />;
  if (q.error) return <Alert>{errMsg(q.error)}</Alert>;
  if (!q.data?.length) return <div className="card hero muted">Nothing is waiting. When a sign-up looks like someone already on the list but cannot be matched for certain, it appears here and does not count as present until you decide.</div>;
  return (
    <div className="stack">
      <p className="muted small" style={{ margin: 0 }}>These sign-ups might be someone who already signed up. Until you decide, they do not count as present.</p>
      {q.data.map((it) => <ReviewCardView key={it.entry.id} item={it} listId={list.id} />)}
    </div>
  );
}

type PickField = { key: PickKey; label: string; get: (c: ReviewCard) => string | null; custom?: 'name' | 'contact' | 'district' };
const FIELDS: PickField[] = [
  { key: 'name', label: 'Name', get: (c) => c.display_name, custom: 'name' },
  { key: 'contact', label: 'Phone', get: (c) => c.contact, custom: 'contact' },
  { key: 'district', label: 'District', get: (c) => c.district, custom: 'district' },
  { key: 'area', label: 'Area', get: (c) => c.area },
  { key: 'choir', label: 'Choir', get: (c) => c.choir ?? null },
  { key: 'voice', label: 'Voice part', get: (c) => c.voice_part },
];
type Choice = 'existing' | 'pending' | 'custom';
const telHref = (n: string) => `tel:${n.replace(/[^\d+]/g, '')}`;

/** Two sign-ups that may be one person. Where they differ, staff choose per detail which to keep (or type another). */
function ReviewCardView({ item, listId }: { item: ReviewItem; listId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { entry, existing } = item;
  const differs = (f: PickField) => { const a = existing ? f.get(existing) : null, b = f.get(entry); return Boolean(a && b && a !== b); };
  // The newer sign-up is usually the correction, so it is chosen first; staff can change any of them
  const [pick, setPick] = useState<Partial<Record<PickKey, Choice>>>(() => Object.fromEntries(FIELDS.filter(differs).map((f) => [f.key, 'pending'])));
  const [typed, setTyped] = useState({ name: '', contact: '', district: '' });
  const [busy, setBusy] = useState('');
  const done = () => { void qc.invalidateQueries({ queryKey: ['signup-review', listId] }); void qc.invalidateQueries({ queryKey: ['signup-grid'] }); void qc.invalidateQueries({ queryKey: ['signup'] }); };
  const days = (c: ReviewCard) => (c.days.length ? c.days.map((d) => fmtDay(d)).join(', ') : '—');

  const problem = (): string => {
    for (const f of FIELDS) {
      if (pick[f.key] !== 'custom' || !f.custom) continue;
      const t = typed[f.custom].trim();
      if (f.custom === 'name' && t.length < 2) return 'Type the name you want to keep.';
      if (f.custom === 'contact' && (!t || !contactOk(t))) return 'Type the phone number like +260 977 123 456.';
      if (f.custom === 'district' && t.length < 2) return 'Type the district you want to keep.';
    }
    return '';
  };
  const act = async (action: 'same' | 'different') => {
    if (action === 'same') { const bad = problem(); if (bad) return toast(bad); }
    setBusy(action);
    try {
      const p: ReviewPick = { ...pick };
      if (pick.name === 'pending') p.title = 'pending';   // the newer name brings its title with it
      const values: NonNullable<ReviewPick['values']> = {};
      for (const f of FIELDS) if (pick[f.key] === 'custom' && f.custom) values[f.custom] = typed[f.custom].trim();
      if (Object.keys(values).length) p.values = values;
      await api.signupReviewResolve(entry.id, action, action === 'same' ? p : {});
      toast(action === 'same' ? 'Merged with the details you chose.' : 'Kept as a separate person.');
      done();
    } catch (e) { toast(errMsg(e)); setBusy(''); }
  };

  // a choir row is only worth showing when someone has one
  const same = FIELDS.filter((f) => !differs(f) && (f.key !== 'choir' || f.get(entry) || (existing && f.get(existing))));
  const diff = FIELDS.filter(differs);
  return (
    <div className="card stack" style={{ gap: 14 }}>
      <div>
        <b>Is {entry.display_name} the same person as {existing ? existing.display_name : 'an earlier sign-up'}?</b>
        <div className="muted small">{item.reason}</div>
      </div>

      {diff.length > 0 && (
        <div className="stack" style={{ gap: 10 }}>
          <div className="muted small">These details are different. Choose which to keep if they are the same person. If you are unsure, call the number to confirm.</div>
          {diff.map((f) => {
            const a = existing ? f.get(existing) : null, b = f.get(entry);
            const set = (c: Choice) => setPick((p) => ({ ...p, [f.key]: c }));
            const opt = (c: 'existing' | 'pending', who: string, v: string | null) => (
              <div className={`pickopt ${pick[f.key] === c ? 'on' : ''}`}>
                <label>
                  <input type="radio" name={`${entry.id}-${f.key}`} checked={pick[f.key] === c} onChange={() => set(c)} />
                  <span><small>{who}</small><b>{v}</b></span>
                </label>
                {f.key === 'contact' && v && <a className="btn small" href={telHref(v)}>Call</a>}
              </div>
            );
            return (
              <fieldset className="pickgroup" key={f.key}>
                <legend>{f.label}</legend>
                {opt('existing', 'Earlier sign-up', a)}
                {opt('pending', 'Newer sign-up', b)}
                {f.custom && (
                  <div className={`pickopt ${pick[f.key] === 'custom' ? 'on' : ''}`}>
                    <label>
                      <input type="radio" name={`${entry.id}-${f.key}`} checked={pick[f.key] === 'custom'} onChange={() => set('custom')} />
                      <span><small>Type another</small></span>
                    </label>
                    <input className="input" inputMode={f.custom === 'contact' ? 'tel' : 'text'} placeholder={f.custom === 'contact' ? '+260 9XX XXX XXX' : f.label}
                      value={typed[f.custom]} onFocus={() => set('custom')}
                      onChange={(e) => setTyped((t) => ({ ...t, [f.custom!]: f.custom === 'contact' ? formatContactInput(e.target.value) : e.target.value }))} />
                  </div>
                )}
              </fieldset>
            );
          })}
        </div>
      )}

      <div className="stack" style={{ gap: 2 }}>
        {same.map((f) => {
          const a = existing ? f.get(existing) : null, b = f.get(entry);
          return <div className="pickrow" key={f.key}><span className="muted">{f.label}</span><span>{a ?? b ?? '—'}{!a && b ? <span className="muted small"> (from the newer sign-up)</span> : null}</span></div>;
        })}
        <div className="pickrow"><span className="muted">Came on</span><span>{existing ? days(existing) : '—'} {existing ? '+' : ''} {days(entry)}</span></div>
      </div>

      <div className="row">
        <button className="btn primary" disabled={!!busy || !existing} onClick={() => void act('same')}>{busy === 'same' ? 'Merging…' : 'Same person, merge'}</button>
        <button className="btn" disabled={!!busy} onClick={() => void act('different')}>{busy === 'different' ? 'Saving…' : 'Different people, keep separate'}</button>
      </div>
    </div>
  );
}
