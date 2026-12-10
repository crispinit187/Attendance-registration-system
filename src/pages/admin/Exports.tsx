import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { errMsg } from '../../lib/format';
import { useLookups } from '../../lib/auth';
import { areaPass } from '../../lib/areaFilter';
import { Alert, Loading } from '../../components/ui';
import { AreaChips } from '../../components/AreaChips';
import { EventExportPanel, ExportPanel } from '../../components/ExportPanel';
import { SignupExport } from '../signups/SignupDetail';
import { GridExport, useSignupGrid } from '../signups/MultiDayTab';
import { useIsAdmin } from '../signups/common';
import { BackupPanel } from './BackupPanel';

/** One place for every download: attendance, sign-up lists and (for admins) People. Each has an Area filter and is recorded in the audit log. */
export function Exports() {
  const isAdmin = useIsAdmin();
  return (
    <div className="page wide stack" style={{ gap: 28 }}>
      <div>
        <h1 style={{ margin: 0 }}>Exports</h1>
        <p className="muted" style={{ margin: '4px 0 0' }}>Download attendance, sign-up lists{isAdmin ? ' and the People list' : ''} as Excel or PDF. Each download can be limited to chosen areas.</p>
      </div>
      <AttendanceSection />
      <SignupSection />
      {isAdmin && <PeopleSection />}
      {isAdmin && <Section title="Backup" note="Everything in the system in one file, for safekeeping."><BackupPanel /></Section>}
    </div>
  );
}

const Section = ({ title, note, children }: { title: string; note: string; children: React.ReactNode }) => (
  <section className="stack" style={{ gap: 12 }}>
    <div><h2 style={{ margin: 0 }}>{title}</h2><p className="muted small" style={{ margin: '2px 0 0' }}>{note}</p></div>
    {children}
  </section>
);

function AttendanceSection() {
  const events = useQuery({ queryKey: ['events'], queryFn: api.events, refetchInterval: 30_000 });
  const lists = useQuery({ queryKey: ['lists'], queryFn: api.lists, refetchInterval: 30_000 });
  const [eventId, setEventId] = useState('');
  const [listId, setListId] = useState('');
  useEffect(() => { if (!eventId && events.data?.length) setEventId(events.data[0]!.id); }, [events.data, eventId]);
  const els = (lists.data ?? []).filter((l) => l.event_id === eventId && l.status !== 'archived');
  useEffect(() => { if (!els.some((l) => l.id === listId)) setListId(els[0]?.id ?? ''); }, [eventId, lists.data]); // eslint-disable-line
  const ev = events.data?.find((e) => e.id === eventId);
  const list = els.find((l) => l.id === listId);
  const rows = useQuery({ queryKey: ['rows', listId, false], enabled: !!listId, queryFn: () => api.listAttendance(listId, false) });
  return (
    <Section title="Attendance" note="Who was marked present on an attendance list, or on every list of an event.">
      {events.isLoading || lists.isLoading ? <Loading /> : !events.data?.length ? (
        <div className="card muted">No events yet. Once an event has attendance lists, you can download them here.</div>
      ) : (
        <>
          <div className="row">
            <select className="input" style={{ width: 'auto' }} value={eventId} onChange={(e) => setEventId(e.target.value)} aria-label="Event">{events.data.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
            <select className="input" style={{ width: 'auto' }} value={listId} onChange={(e) => setListId(e.target.value)} aria-label="List">{els.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}</select>
          </div>
          {!els.length ? <div className="card muted">This event has no attendance lists yet.</div> : (
            <div className="grid c2">
              {list && <ExportPanel listId={list.id} title={list.title} event={ev?.name} rows={rows.data ?? []} />}
              {ev && <EventExportPanel eventId={ev.id} eventName={ev.name} lists={els} />}
            </div>
          )}
        </>
      )}
    </Section>
  );
}

function SignupSection() {
  const lists = useQuery({ queryKey: ['signup-lists'], queryFn: api.signupLists, refetchInterval: 30_000 });
  const [id, setId] = useState('');
  useEffect(() => { if (!lists.data?.some((l) => l.id === id)) setId(lists.data?.[0]?.id ?? ''); }, [lists.data, id]);
  const info = useQuery({ queryKey: ['signup', id], queryFn: () => api.signupGet(id), enabled: !!id });
  const multi = Boolean(info.data?.multi_day);
  const entries = useQuery({ queryKey: ['signup-entries', id, false], queryFn: () => api.signupEntries(id, false), enabled: !!id && !!info.data && !multi });
  const grid = useSignupGrid(multi ? id : '');
  return (
    <Section title="Sign-up lists" note="The people who signed up, with optional analytics, for one sign-up list.">
      {lists.isLoading ? <Loading /> : !lists.data?.length ? (
        <div className="card muted">No sign-up lists yet. Create one under Sign-ups and its exports will appear here.</div>
      ) : (
        <>
          <select className="input" style={{ width: 'auto', maxWidth: '100%' }} value={id} onChange={(e) => setId(e.target.value)} aria-label="Sign-up list">
            {lists.data.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
          </select>
          {info.error && <Alert>{errMsg(info.error)}</Alert>}
          {info.data && !multi && (entries.data ? <SignupExport list={info.data} rows={entries.data.filter((r) => !r.removed)} filtered={false} /> : <Loading />)}
          {info.data && multi && (grid.data ? <GridExport list={info.data} grid={grid.data} /> : <Loading />)}
        </>
      )}
    </Section>
  );
}

function PeopleSection() {
  const { areas, voices, titles } = useLookups();
  const people = useQuery({ queryKey: ['people'], queryFn: api.allPeople });
  const groups = useQuery({ queryKey: ['district-groups'], queryFn: async () => (await supabase.from('district_groups').select('id,name')).data as { id: string; name: string }[] ?? [] });
  const cgroups = useQuery({ queryKey: ['congregation-groups'], queryFn: async () => (await supabase.from('congregation_groups').select('id,name')).data as { id: string; name: string }[] ?? [] });
  const [sel, setSel] = useState<string[]>([]);
  const [contact, setContact] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const rows = useMemo(() => {
    const m = (xs: { id: string; name: string }[]) => new Map(xs.map((x) => [x.id, x.name]));
    const a = m(areas), v = m(voices), t = m(titles), d = m(groups.data ?? []), c = m(cgroups.data ?? []);
    return (people.data ?? []).filter((p) => !p.archived && !p.merged_into).map((p) => ({
      name: [p.title_id ? (p.title_specify ?? t.get(p.title_id) ?? '') : '', p.full_name].filter(Boolean).join(' '),
      area: p.area_id ? a.get(p.area_id) ?? '' : '', district: p.district_group_id ? d.get(p.district_group_id) ?? '' : '',
      congregation: p.congregation_group_id ? c.get(p.congregation_group_id) ?? '' : '', voice: p.voice_part_id ? v.get(p.voice_part_id) ?? '' : '', contact: p.contact ?? '',
    })).filter((r) => areaPass(r.area, sel));
  }, [people.data, groups.data, cgroups.data, areas, voices, titles, sel]);
  const run = async (format: 'xlsx' | 'pdf') => {
    setErr(''); setBusy(format);
    try {
      const { exportPeople } = await import('../../lib/export');
      await api.logPeopleExport(format, { rows: rows.length, contact, areas: sel.length ? sel : 'all' });
      await exportPeople(rows, { includeContact: contact, areas: sel }, format);
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(''); }
  };
  return (
    <Section title="People" note="Everyone in the People list (archived and merged people left out).">
      <div className="card flat stack">
        <AreaChips value={sel} onChange={setSel} />
        <label className="check"><input type="checkbox" checked={contact} onChange={(e) => setContact(e.target.checked)} />Include contact numbers</label>
        <p className="muted small" style={{ margin: 0 }}>{people.isLoading ? 'Loading…' : `${rows.length} ${rows.length === 1 ? 'person' : 'people'} will be exported.`} Each export is recorded in the audit log.</p>
        <div className="row">
          <button className="btn" disabled={!!busy || !rows.length} onClick={() => void run('xlsx')}>{busy === 'xlsx' ? 'Preparing…' : 'Download Excel'}</button>
          <button className="btn" disabled={!!busy || !rows.length} onClick={() => void run('pdf')}>{busy === 'pdf' ? 'Preparing…' : 'Download PDF'}</button>
        </div>
        {err && <Alert>{err}</Alert>}
      </div>
    </Section>
  );
}
