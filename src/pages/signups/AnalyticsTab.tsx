import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { errMsg, fmtDay } from '../../lib/format';
import { pct2, hourLabel } from '../../lib/trackerStats';
import { SOURCE_LABEL, exportSignupAnalytics, signupFigures, signupHeadline, type Counted, type SignupAnalytics } from '../../lib/signupAnalytics';
import type { SignupDay, SignupDetailInfo } from '../../lib/types';
import { Alert, Loading } from '../../components/ui';
import { NotSetDialog } from './NotSetDialog';
import { DayChips } from '../../components/DayChips';
import { AreaChips } from '../../components/AreaChips';
import { useLookups } from '../../lib/auth';
import { areaIds } from '../../lib/areaFilter';
import type { FilterKey } from '../../lib/entryFilter';

// Blue, teal, red and slate only (no gold in these charts)
const TONES = ['c1', 'c3', 'c4', 'c5'];
const TONE_VAR = ['var(--c1)', 'var(--c3)', 'var(--c4)', 'var(--muted)'];

function Bar({ label, n, max, total, cls, onOpen }: { label: string; n: number; max: number; total: number; cls: string; onOpen?: () => void }) {
  return (
    <div className="hbar">
      <div className="t">
        {onOpen
          ? <button type="button" className="btn small ghost" style={{ padding: '0 6px', minHeight: 0, textDecoration: 'underline' }} onClick={onOpen} title="See who left this empty">{label}</button>
          : <span>{label}</span>}
        <span>{n} · {pct2(n, total)}%</span>
      </div>
      <div className="track"><div className={`fill ${cls}`} style={{ width: `${Math.max(n > 0 ? 2 : 0, (n / Math.max(1, max)) * 100)}%` }} /></div>
    </div>
  );
}
const Block = ({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) => (
  <div className="card flat stack" style={{ gap: 10 }}><h3 style={{ margin: 0 }}>{title}</h3>{note && <p className="muted small" style={{ margin: 0 }}>{note}</p>}{children}</div>
);
function Bars({ rows, total, cls, limit = 12, onNotSet }: { rows: Counted[]; total: number; cls: string; limit?: number; onNotSet?: () => void }) {
  if (!rows.length) return <p className="muted small" style={{ margin: 0 }}>No data yet.</p>;
  return (
    <>
      {rows.slice(0, limit).map((r) => <Bar key={r.name} label={r.name} n={r.n} max={rows[0]!.n} total={total} cls={cls} onOpen={r.name === 'Not set' ? onNotSet : undefined} />)}
      {rows.length > limit && <span className="muted small">and {rows.length - limit} more</span>}
    </>
  );
}

export function Donut({ parts, label = 'How people signed up' }: { parts: { label: string; n: number }[]; label?: string }) {
  const total = parts.reduce((s, p) => s + p.n, 0);
  if (!total) return <p className="muted small" style={{ margin: 0 }}>No data yet.</p>;
  const R = 52, C = 2 * Math.PI * R;
  let off = 0;
  return (
    <div className="row" style={{ gap: 18, flexWrap: 'wrap', alignItems: 'center' }}>
      <svg viewBox="0 0 140 140" width="140" height="140" role="img" aria-label={label}>
        <g transform="rotate(-90 70 70)">
          {parts.map((p, i) => {
            const len = (p.n / total) * C;
            const el = <circle key={p.label} cx="70" cy="70" r={R} fill="none" stroke={TONE_VAR[i % TONE_VAR.length]} strokeWidth="20" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off} />;
            off += len;
            return el;
          })}
        </g>
        <text x="70" y="68" textAnchor="middle" fontSize="22" fontWeight="700" fill="var(--text)">{total}</text>
        <text x="70" y="86" textAnchor="middle" fontSize="10" fill="var(--muted)">people</text>
      </svg>
      <div className="stack" style={{ gap: 6 }}>
        {parts.map((p, i) => <span key={p.label} className="small"><i style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, marginRight: 8, background: TONE_VAR[i % TONE_VAR.length] }} />{p.label}: <b>{p.n}</b> ({pct2(p.n, total)}%)</span>)}
      </div>
    </div>
  );
}

/** How many of each choir came on each day (several days only). */
export function ChoirDays({ data }: { data: NonNullable<SignupAnalytics['choir_days']> }) {
  return (
    <div className="dtl" style={{ overflowX: 'auto' }}>
      <table className="tbl">
        <thead><tr><th>Choir</th>{data.days.map((d) => <th key={d.day} style={{ textAlign: 'right' }}>{fmtDay(d.day)}</th>)}</tr></thead>
        <tbody>{data.choirs.map((c, i) => <tr key={c}><td className="wrapcell">{c}</td>{data.days.map((d) => <td key={d.day} style={{ textAlign: 'right' }}>{d.counts[i] ?? 0}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** Figures and charts for one sign-up list, for all days or a single day, with a PDF report and an Excel file. */
export function AnalyticsTab({ list, days: dayOptions }: { list: SignupDetailInfo; days: SignupDay[] }) {
  const [days, setDays] = useState<string[]>([]);
  const [areas, setAreas] = useState<string[]>([]);
  const { areas: lookupAreas } = useLookups();
  const aid = areaIds(areas, lookupAreas);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [notSet, setNotSet] = useState<FilterKey | null>(null);
  const q = useQuery({
    queryKey: ['signup-analytics', list.id, days, areas], queryFn: () => api.signupAnalytics(list.id, days, aid.ids, aid.unset),
    refetchInterval: 30_000, placeholderData: (prev) => prev,
  });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <Alert>{errMsg(q.error ?? 'Could not load the analytics.')}</Alert>;
  const a: SignupAnalytics = q.data;
  const figs = signupFigures(a);
  const peak = Math.max(1, ...a.days.map((d) => d.present));
  const hmax = Math.max(1, ...a.hours.map((h) => h.n));
  const parts = (['public', 'staff', 'paste'] as const).map((k) => ({ label: SOURCE_LABEL[k]!, n: a.sources[k] ?? 0 })).filter((p) => p.n > 0);
  const run = async (format: 'xlsx' | 'pdf') => {
    setErr(''); setBusy(format);
    try { await api.logExport('signup', list.id, format, { analytics: true, days: days.length || 'all', areas: areas.length ? areas : 'all' }); await exportSignupAnalytics(a, format); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(''); }
  };

  return (
    <div className="stack">
      <div className="row between">
        <h2 style={{ margin: 0 }}>Analytics</h2>
        <div className="row">
          <button className="btn" disabled={!!busy || !a.total} onClick={() => void run('pdf')}>{busy === 'pdf' ? 'Preparing…' : 'PDF report'}</button>
          <button className="btn" disabled={!!busy || !a.total} onClick={() => void run('xlsx')}>{busy === 'xlsx' ? 'Preparing…' : 'Excel'}</button>
        </div>
      </div>
      {err && <Alert>{err}</Alert>}
      <div className="card flat stack" style={{ gap: 12 }}>
        {list.multi_day && <DayChips days={dayOptions} value={days} onChange={setDays} />}
        <AreaChips value={areas} onChange={setAreas} only={list.allowed_area_ids} />
      </div>

      <p className="headline" style={{ margin: 0 }}>{signupHeadline(a)}</p>
      <div className="statrow">{figs.map(([label, value]) => <div className="stat" key={label}><b>{value}</b><span>{label}</span></div>)}</div>

      <div className="grid c2">
        <Block title="By district"><Bars rows={a.districts} total={a.total} cls="c1" onNotSet={() => setNotSet('district')} /></Block>
        <Block title="By area"><Bars rows={a.areas} total={a.total} cls="c3" onNotSet={() => setNotSet('area')} /></Block>
        <Block title="By voice part"><Bars rows={a.voices} total={a.total} cls="c1" onNotSet={() => setNotSet('voice')} /></Block>
        <Block title="By title"><Bars rows={a.titles} total={a.total} cls="c3" onNotSet={() => setNotSet('title')} /></Block>
      </div>

      {a.choirs && a.choirs.length > 0 && (
        <div className="grid c2">
          <Block title="By choir" note="Share of the people counted above.">
            <Donut label="By choir" parts={a.choirs.filter((c) => c.n > 0).map((c) => ({ label: c.name, n: c.n }))} />
            {a.choirs.some((c) => c.name === 'Not set') && <button type="button" className="btn small ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setNotSet('choir')}>See who has no choir</button>}
          </Block>
          {a.choir_days && <Block title="Choir by day" note="People from each choir who came each day."><ChoirDays data={a.choir_days} /></Block>}
        </div>
      )}

      {a.days.length > 0 && (
        <Block title={a.multi_day ? 'People per day' : 'Sign-ups per date'}>
          <div className="mdbars">
            {a.days.map((d) => (
              <div className="mdbar" key={d.day}>
                <span>{fmtDay(d.day)}</span>
                <div className="track"><div className="fill" style={{ width: `${(d.present / peak) * 100}%` }} /></div>
                <b>{d.present}</b>
              </div>
            ))}
          </div>
        </Block>
      )}

      {a.multi_day && a.returning && (
        <Block title="Who came how often" note="Counted over every day, whichever day is chosen above.">
          <Donut parts={[{ label: 'Came once', n: a.returning.once }, { label: 'Came on some days', n: a.returning.several }, { label: 'Came every day', n: a.returning.every }].filter((p) => p.n > 0)} />
          {a.matched > 0 && <p className="muted small" style={{ margin: 0 }}>{a.matched} {a.matched === 1 ? 'person was' : 'people were'} recognised from an earlier day and joined to their first sign-up.</p>}
        </Block>
      )}

      <div className="grid c2">
        <Block title="How people signed up"><Donut parts={parts} /></Block>
        <Block title="When people signed up" note="Time of day, Lusaka time.">
          {a.hours.length ? (
            <div className="hours" style={{ marginBottom: 20 }}>
              {a.hours.map((h) => <div key={h.hour} style={{ height: `${Math.max(6, (h.n / hmax) * 100)}%` }} title={`${hourLabel(h.hour)}: ${h.n}`}><span>{hourLabel(h.hour)}</span></div>)}
            </div>
          ) : <p className="muted small" style={{ margin: 0 }}>No data yet.</p>}
        </Block>
      </div>

      <Block title="Notes on the data">
        <ul className="small muted" style={{ margin: 0, paddingLeft: 18 }}>
          <li>People who were removed are not counted.</li>
          {list.multi_day && <li>People waiting for review are left out of every figure until a manager confirms them.</li>}
          <li>Spellings of districts are grouped automatically, so small typos count as one place.</li>
          {[a.districts, a.areas, a.voices, a.titles].some((l) => l.some((d) => d.name === 'Not set')) && <li>Where someone left a field empty it shows as “Not set”. Tap it to see who.</li>}
        </ul>
      </Block>
      {notSet && <NotSetDialog list={list} field={notSet} days={days} areas={areas} onClose={() => setNotSet(null)} />}
    </div>
  );
}
