import { ChoirDays, Donut } from './AnalyticsTab';
import { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { errMsg, fmtDay } from '../../lib/format';
import { pct2 } from '../../lib/trackerStats';
import { SOURCE_LABEL, signupFigures, signupHeadline, type Counted, type SignupAnalytics } from '../../lib/signupAnalytics';
import type { SignupDay, SignupDetailInfo } from '../../lib/types';
import { Alert, Loading } from '../../components/ui';
import { DayChips } from '../../components/DayChips';
import { AreaChips } from '../../components/AreaChips';
import { useLookups } from '../../lib/auth';
import { areaIds, areaPass } from '../../lib/areaFilter';
import { titleOf, valueOf, type EntryLike, type FilterKey } from '../../lib/entryFilter';
import { matchesAll } from '../../lib/search';
import { dayStarted } from '../../lib/signupDays';
import { shortName } from '../../lib/shortName';
import { useSignupGrid } from './MultiDayTab';

type Row = EntryLike & { id: string; full_name: string; marks?: Record<string, string> };
type Focus = { key: Exclude<FilterKey, 'title'>; name: string };
const FIELD: Record<Focus['key'], string> = { district: 'District', area: 'Area', voice: 'Voice part', choir: 'Choir' };

const Block = ({ title, note, children, id }: { title: string; note?: string; children: React.ReactNode; id?: string }) => (
  <div className="card flat stack" style={{ gap: 10 }} id={id}><h3 style={{ margin: 0 }}>{title}</h3>{note && <p className="muted small" style={{ margin: 0 }}>{note}</p>}{children}</div>
);

function Breakdown({ label, rows, total, onOpen }: { label: string; rows: Counted[]; total: number; onOpen?: (name: string) => void }) {
  if (!rows.length) return <p className="muted small" style={{ margin: 0 }}>No data yet.</p>;
  return (
    <div className="dtl">
      <table className="tbl">
        <thead><tr><th>{label}</th><th style={{ textAlign: 'right' }}>People</th><th style={{ textAlign: 'right' }}>Share</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <td className="wrapcell">{onOpen ? <button type="button" className="dtl-link" onClick={() => onOpen(r.name)} title="See the people in this row">{r.name}</button> : r.name}</td>
              <td style={{ textAlign: 'right' }}>{r.n}</td><td style={{ textAlign: 'right' }}>{pct2(r.n, total)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What the export holds, shown inside the system: the same tables and names, following the day and area choices. */
export function DetailsTab({ list, days: dayOptions }: { list: SignupDetailInfo; days: SignupDay[] }) {
  const multi = list.multi_day;
  const [days, setDays] = useState<string[]>([]);
  const [areas, setAreas] = useState<string[]>([]);
  const [phones, setPhones] = useState(false);
  const [search, setSearch] = useState('');
  const [focus, setFocus] = useState<Focus | null>(null);
  const namesRef = useRef<HTMLDivElement>(null);
  const { areas: lookupAreas, titles } = useLookups();
  const tnames = useMemo(() => new Map(titles.map((t) => [t.id, t.name])), [titles]);
  const aid = areaIds(areas, lookupAreas);

  const q = useQuery({
    queryKey: ['signup-analytics', list.id, days, areas], queryFn: () => api.signupAnalytics(list.id, days, aid.ids, aid.unset),
    refetchInterval: 30_000, placeholderData: (prev) => prev,
  });
  const grid = useSignupGrid(multi ? list.id : '');
  const entries = useQuery({ queryKey: ['signup-entries', list.id, false], queryFn: () => api.signupEntries(list.id, false), enabled: !multi, refetchInterval: 30_000 });

  const sel = useMemo(() => (days.length ? dayOptions.filter((d) => days.includes(d.id)) : dayOptions), [dayOptions, days]);
  const rows: Row[] = useMemo(() => {
    const src: Row[] = multi
      ? (grid.data?.rows ?? []).filter((r) => r.status !== 'pending' && (!days.length || days.some((d) => r.marks[d]))) as Row[]
      : (entries.data ?? []).filter((e) => !e.removed) as Row[];
    return src.filter((r) => areaPass(r.area, areas)).sort((a, b) => a.full_name.localeCompare(b.full_name));
  }, [multi, grid.data, entries.data, days, areas]);
  const started = useMemo(() => sel.filter((d) => dayStarted(d)), [sel]);
  const came = (r: Row) => (r.marks ? sel.filter((d) => r.marks![d.id]) : []);

  const shown = rows.filter((r) => (!focus || valueOf(r, focus.key, tnames) === (focus.name === 'Not set' ? '' : focus.name))
    && matchesAll(search, [r.full_name, titleOf(r, tnames), r.area, r.district, r.voice_part, phones && r.contact]));
  const hasChoir = rows.some((r) => r.choir);
  const regular = useMemo(() => (multi ? rows.map((r) => ({ r, n: came(r).length })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || a.r.full_name.localeCompare(b.r.full_name)).slice(0, 15) : []), [rows, sel, multi]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <Alert>{errMsg(q.error ?? 'Could not load the details.')}</Alert>;
  const a: SignupAnalytics = q.data;
  const figs = signupFigures(a);
  const open = (key: Focus['key']) => (name: string) => {
    setFocus({ key, name }); setSearch('');
    setTimeout(() => namesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };
  const sources = (['public', 'staff', 'paste'] as const).map((k) => ({ name: SOURCE_LABEL[k]!, n: a.sources[k] ?? 0 })).filter((x) => x.n > 0);
  // People per choir (only when someone has one): counted from the names below, so they follow the day and area choices
  const choirRows: Counted[] = (() => {
    const m = new Map<string, number>();
    for (const r of rows) { const k = r.choir?.trim() || 'Not set'; m.set(k, (m.get(k) ?? 0) + 1); }
    if (![...m.keys()].some((k) => k !== 'Not set')) return [];
    return [...m].map(([name, n]) => ({ name, n })).sort((x, y) => (x.name === 'Not set' ? 1 : y.name === 'Not set' ? -1 : y.n - x.n || x.name.localeCompare(y.name)));
  })();
  const dayRows: Counted[] = a.days.map((d) => ({ name: fmtDay(d.day, true), n: d.present }));

  return (
    <div className="stack">
      <div>
        <h2 style={{ margin: 0 }}>Details</h2>
        <p className="muted small" style={{ margin: '2px 0 0' }}>The tables and names an export holds, shown here. Downloads are under Exports.</p>
      </div>
      <div className="card flat stack" style={{ gap: 12 }}>
        {multi && <DayChips days={dayOptions} value={days} onChange={setDays} />}
        <AreaChips value={areas} onChange={setAreas} only={list.allowed_area_ids} />
        <label className="check small"><input type="checkbox" checked={phones} onChange={(e) => setPhones(e.target.checked)} />Show phone numbers</label>
      </div>

      <p className="headline" style={{ margin: 0 }}>{signupHeadline(a)}</p>
      <div className="statrow">{figs.map(([label, value]) => <div className="stat" key={label}><b>{value}</b><span>{label}</span></div>)}</div>

      <div className="dtl-grid">
        <Block title="By district" note="Tap a district to see its people."><Breakdown label="District" rows={a.districts} total={a.total} onOpen={open('district')} /></Block>
        <Block title="By area" note="Tap an area to see its people."><Breakdown label="Area" rows={a.areas} total={a.total} onOpen={open('area')} /></Block>
        {choirRows.length > 0 && <Block title="By choir" note="Tap a choir to see its people."><Donut label="By choir" parts={choirRows.map((c) => ({ label: c.name, n: c.n }))} /><Breakdown label="Choir" rows={choirRows} total={rows.length} onOpen={open('choir')} /></Block>}
        {a.choir_days && <Block title="Choir by day" note="People from each choir who came each day."><ChoirDays data={a.choir_days} /></Block>}
        <Block title="By voice part" note="Tap a voice part to see its people."><Breakdown label="Voice part" rows={a.voices} total={a.total} onOpen={open('voice')} /></Block>
        <Block title="By title"><Breakdown label="Title" rows={a.titles} total={a.total} /></Block>
        <Block title="How people signed up"><Breakdown label="How" rows={sources} total={a.total} /></Block>
        <Block title={multi ? 'By day' : 'By date'}>
          {dayRows.length ? <Breakdown label="Day" rows={dayRows} total={a.total} /> : <p className="muted small" style={{ margin: 0 }}>No data yet.</p>}
        </Block>
      </div>

      {multi && (
        <Block title="Most regular attenders" note={`Ranked by the days they came${days.length ? ' among the chosen days' : ''}. The first 15 are shown.`}>
          {!regular.length ? <p className="muted small" style={{ margin: 0 }}>No data yet.</p> : (
            <div className="dtl">
              <table className="tbl">
                <thead><tr><th>#</th><th>Name</th><th className="hide-sm">District</th><th style={{ textAlign: 'right' }}>Days came</th></tr></thead>
                <tbody>{regular.map(({ r, n }, i) => <tr key={r.id}><td>{i + 1}</td><td className="wrapcell"><span className="hide-sm">{r.full_name}</span><span className="sm-inline">{shortName(r, titles)}</span>{r.district && <div className="sub sm-only">{r.district}</div>}</td><td className="hide-sm">{r.district ?? ''}</td><td style={{ textAlign: 'right' }}>{n} of {started.length}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </Block>
      )}

      <div ref={namesRef} style={{ scrollMarginTop: 80 }}>
        <Block title={`Names (${shown.length}${shown.length !== rows.length ? ` of ${rows.length}` : ''})`} note="The full list of people, the same as in the export.">
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <input className="input" style={{ flex: '1 1 240px' }} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search name, title, area, district, voice${phones ? ', phone' : ''}`} aria-label="Search names" />
            {focus && <button type="button" className="chip on" onClick={() => setFocus(null)} title="Show everyone again">{FIELD[focus.key]}: {focus.name} ✕</button>}
          </div>
          {!shown.length ? <p className="muted small" style={{ margin: 0 }}>No one matches.</p> : (
            <div className="table-wrap" style={{ maxHeight: '60dvh', overflowY: 'auto' }}>
              <table className="tbl entgrid">
                <thead><tr><th className="hide-sm">#</th><th className="namecell">Name</th><th>Title</th><th>Area</th><th>District</th>{hasChoir && <th>Choir</th>}<th>Voice</th>{phones && <th>Phone</th>}{multi && <><th>Days came</th><th>Which days</th></>}</tr></thead>
                <tbody>
                  {shown.map((r, i) => {
                    const c = came(r);
                    return (
                      <tr key={r.id}>
                        <td className="hide-sm">{i + 1}</td><td className="namecell"><span className="nm">{r.full_name}</span>{r.district && <div className="sub sm-only">{r.district}</div>}</td><td>{titleOf(r, tnames)}</td><td>{r.area ?? ''}</td><td className="hide-sm">{r.district ?? ''}</td>{hasChoir && <td>{r.choir ?? ''}</td>}<td>{r.voice_part ?? ''}</td>
                        {phones && <td>{r.contact ?? ''}</td>}
                        {multi && <><td>{c.length} of {started.length}</td><td>{c.map((d) => fmtDay(d.day)).join(', ')}</td></>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Block>
      </div>

      <Block title="Notes on the data">
        <ul className="small muted" style={{ margin: 0, paddingLeft: 18 }}>
          <li>People who were removed are not counted.</li>
          {multi && <li>People waiting for review are left out until a manager confirms them.</li>}
          <li>Spellings of districts are grouped automatically, so small typos count as one place.</li>
          <li>Phone numbers are hidden unless you tick “Show phone numbers”.</li>
        </ul>
      </Block>
    </div>
  );
}
