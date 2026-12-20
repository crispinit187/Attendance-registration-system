// Excel and PDF export. Libraries are loaded only when an export is clicked.
import type { AttendanceRow, ListRow, SignupDay, SignupEntry, SignupGridRow } from './types';
import { fmtDateTime, fmtDay, fmtTime, safeName } from './format';
import { newReport, type Fig, type ReportDoc } from './pdfDoc';
import { saveBook, summarySheet, type Sheet } from './book';
import { areaText, areaWords } from './areaFilter';
import { analyticsReport, analyticsSheets, analyticsSummaryRows, type SignupAnalytics } from './signupAnalytics';

export interface ExportOptions { includeContact: boolean; includeMethod: boolean; areas?: string[] }
type Cell = string | number | null;

function columnsFor(o: ExportOptions) {
  const head = ['#', 'Name', 'Area', 'District', 'Voice part'];
  if (o.includeContact) head.push('Contact');
  head.push('Time marked');
  if (o.includeMethod) head.push('Marked by', 'Method');
  return head;
}
function rowsFor(rows: AttendanceRow[], o: ExportOptions): Cell[][] {
  const sorted = [...rows].sort((a, b) => (a.snapshot.full_name ?? '').localeCompare(b.snapshot.full_name ?? ''));
  return sorted.map((r, i) => {
    const s = r.snapshot;
    const row: Cell[] = [i + 1, s.display_name, s.area ?? '', s.district ?? '', s.voice_part ?? ''];
    if (o.includeContact) row.push(s.contact ?? '');
    row.push(fmtDateTime(r.marked_at));
    if (o.includeMethod) row.push(r.marked_by_name ?? '', r.method === 'self' ? 'Self (QR)' : r.method === 'registrar' ? 'Registrar' : 'Admin');
    return row;
  });
}

interface Out {
  kicker: string; title: string; sub: string; head: string[]; body: Cell[][]; foot?: Cell[]; file: string; landscape: boolean;
  figs?: Fig[]; ticks?: number[]; right?: number[]; namesTitle?: string; analytics?: SignupAnalytics;
  /** The areas the file was limited to (empty = every area). */
  areas?: string[];
  /** Rows for the Excel file, where a totals row is part of the sheet. */
  sheetRows?: Cell[][]; sheet: string; facts: [string, Cell][];
}

async function xlsx(o: Out) {
  const data: Sheet = { name: o.analytics ? 'Names' : o.sheet, head: o.head, rows: o.sheetRows ?? o.body, widths: o.head.map((h) => (h === 'Name' ? 30 : h === '#' ? 5 : h === 'Days' || h === 'Total' ? 8 : 15)) };
  if (o.analytics) await saveBook(o.file, [summarySheet(analyticsSummaryRows(o.analytics)), data, ...analyticsSheets(o.analytics)]);
  else await saveBook(o.file, [summarySheet([...o.facts, ['Exported', fmtDateTime(new Date().toISOString())]]), data]);
}

async function pdf(o: Out) {
  const names = (d: ReportDoc) => { d.section(o.namesTitle ?? 'Who came', undefined, 130); d.table({ head: o.head, rows: o.body, foot: o.foot, ticks: o.ticks, right: o.right }); };
  if (o.analytics) { (await analyticsReport(o.analytics, { landscape: o.landscape, names })).save(o.file); return; }
  const d = await newReport({ kicker: o.kicker, title: o.title, subtitle: o.sub, landscape: o.landscape });
  if (o.figs?.length) d.figures(o.figs);
  d.table({ head: o.head, rows: o.body, foot: o.foot, ticks: o.ticks, right: o.right });
  d.save(o.file);
}
const run = (o: Out, format: 'xlsx' | 'pdf') => {
  if (o.areas?.length) { o.sub = `${o.sub}  \u00b7  ${areaText(o.areas)}`; o.facts = [...o.facts, ['Areas', areaWords(o.areas)]]; }
  return format === 'xlsx' ? xlsx(o) : pdf(o);
};
const fig = (value: number | string, label: string): Fig => ({ value: String(value), label });

export async function exportList(list: { title: string; event?: string }, rows: AttendanceRow[], o: ExportOptions, format: 'xlsx' | 'pdf') {
  const head = columnsFor(o);
  const body = rowsFor(rows, o);
  const name = safeName(`${list.event ? list.event + ' - ' : ''}${list.title}`);
  const sub = `${list.event ? list.event + ' · ' : ''}${rows.length} present · exported ${fmtDateTime(new Date().toISOString())}`;
  await run({ kicker: list.event ?? 'Attendance list', title: list.title, sub, head, body, file: `${name}.${format}`, landscape: head.length > 6,
    figs: [fig(rows.length, 'Present')], areas: o.areas, sheet: list.title, facts: [['List', list.title], ...(list.event ? [['Event', list.event] as [string, Cell]] : []), ['Present', rows.length]] }, format);
}

/** One row per person, one column per list, ✓ where present, plus a total. */
export async function exportEventGrid(eventName: string, lists: ListRow[], rows: AttendanceRow[], o: { includeContact: boolean; areas?: string[] }, format: 'xlsx' | 'pdf') {
  const ordered = [...lists].sort((a, b) => (a.opened_at ?? a.created_at).localeCompare(b.opened_at ?? b.created_at));
  const people = new Map<string, AttendanceRow['snapshot']>();
  const present = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!people.has(r.person_id)) people.set(r.person_id, r.snapshot);
    if (!present.has(r.person_id)) present.set(r.person_id, new Set());
    present.get(r.person_id)!.add(r.list_id);
  }
  const head = ['Name', 'Area', 'District', 'Voice part', ...(o.includeContact ? ['Contact'] : []), ...ordered.map((l) => l.title), 'Total'];
  const body: Cell[][] = [...people.entries()]
    .sort((a, b) => (a[1].full_name ?? '').localeCompare(b[1].full_name ?? ''))
    .map(([pid, s]) => {
      const set = present.get(pid)!;
      return [s.display_name, s.area ?? '', s.district ?? '', s.voice_part ?? '',
        ...(o.includeContact ? [s.contact ?? ''] : []),
        ...ordered.map((l) => (set.has(l.id) ? '✓' : '')), set.size];
    });
  const totals: Cell[] = ['Total present', '', '', '', ...(o.includeContact ? [''] : []),
    ...ordered.map((l) => rows.filter((r) => r.list_id === l.id).length), rows.length];
  const name = safeName(`${eventName} - all lists`);
  const first = 4 + (o.includeContact ? 1 : 0), ticks = ordered.map((_, i) => first + i);
  await run({ kicker: 'Attendance by list', title: eventName, sub: `${ordered.length} lists  \u00b7  ${people.size} people  \u00b7  exported ${fmtDateTime(new Date().toISOString())}`,
    head, body: body.map((r) => r.map((c) => (c === '✓' ? 'Yes' : c))), foot: totals, sheetRows: [...body, totals], file: `${name}.${format}`, landscape: true,
    figs: [fig(people.size, 'People'), fig(ordered.length, 'Lists'), fig(rows.length, 'Attendance records')], ticks, right: [head.length - 1], areas: o.areas,
    sheet: eventName, facts: [['Event', eventName], ['Lists', ordered.length], ['People', people.size], ['Attendance records', rows.length]] }, format);
}

/** A sign-up list: one row per person. */
export async function exportSignups(list: { title: string }, rows: SignupEntry[], o: { includeContact: boolean; includeSource: boolean; areas?: string[] }, format: 'xlsx' | 'pdf', analytics?: SignupAnalytics) {
  const ch = rows.some((e) => e.choir);   // a Choir column only when someone has one
  const head = ['#', 'Name', 'Area', 'District', ...(ch ? ['Choir'] : []), 'Voice part'];
  if (o.includeContact) head.push('Contact');
  head.push('Signed up');
  if (o.includeSource) head.push('How');
  const src = (e: SignupEntry) => (e.source === 'public' ? 'QR or link' : e.source === 'paste' ? 'Pasted list' : 'Added by staff');
  const body: Cell[][] = [...rows].sort((a, b) => a.full_name.localeCompare(b.full_name)).map((e, i) => {
    const r: Cell[] = [i + 1, e.display_name, e.area ?? '', e.district ?? '', ...(ch ? [e.choir ?? ''] : []), e.voice_part ?? ''];
    if (o.includeContact) r.push(e.contact ?? '');
    r.push(fmtDateTime(e.created_at));
    if (o.includeSource) r.push(src(e));
    return r;
  });
  const name = safeName(`${list.title} - sign-ups`);
  await run({ kicker: 'Sign-up list', title: list.title, sub: `${rows.length} signed up  \u00b7  exported ${fmtDateTime(new Date().toISOString())}`, head, body, file: `${name}.${format}`,
    landscape: head.length > 6, figs: [fig(rows.length, 'Signed up')], sheet: list.title, facts: [['Sign-up list', list.title], ['People', rows.length]], analytics, areas: o.areas, namesTitle: 'Who signed up' }, format);
}

/**
 * A multi-day sign-up list.
 *  - one day chosen: a plain list for that day (name, details, time marked); optionally the absent too
 *  - several days: one row per person, one column per chosen day (the time marked), then how many of those days
 * Only the chosen days are counted. With every day chosen nobody is left out.
 */
export async function exportSignupGrid(
  list: { title: string }, days: SignupDay[], rows: SignupGridRow[],
  o: { includeContact: boolean; includeWaiting: boolean; includeAbsent?: boolean; allDays?: boolean; areas?: string[] }, format: 'xlsx' | 'pdf', analytics?: SignupAnalytics,
) {
  const sorted = [...rows].sort((a, b) => a.full_name.localeCompare(b.full_name));
  const ch = rows.some((r) => r.choir);   // a Choir column only when someone has one
  const lbl = (r: SignupGridRow) => (r.status === 'pending' ? `${r.display_name} (waiting for review)` : r.display_name);
  const stamp = `exported ${fmtDateTime(new Date().toISOString())}`;
  let head: string[]; let all: Cell[][]; let sub: string; let name: string; let sheet = list.title;
  let body: Cell[][]; let foot: Cell[] | undefined; let ticks: number[]; let figs: Fig[]; let right: number[] = [];

  if (days.length === 1) {
    const d = days[0]!;
    const list1 = sorted.filter((r) => r.marks[d.id] || o.includeAbsent);
    head = ['#', 'Name', 'Area', 'District', ...(ch ? ['Choir'] : []), 'Voice part', ...(o.includeContact ? ['Contact'] : []), 'Time marked'];
    body = all = list1.map((r, i) => [i + 1, lbl(r), r.area ?? '', r.district ?? '', ...(ch ? [r.choir ?? ''] : []), r.voice_part ?? '',
      ...(o.includeContact ? [r.contact ?? ''] : []), r.marks[d.id] ? fmtTime(r.marks[d.id]) : '']);
    const present = list1.filter((r) => r.marks[d.id] && r.status !== 'pending').length;
    sub = `${fmtDay(d.day, true)} · ${present} present${o.includeAbsent ? ` · ${list1.length - list1.filter((r) => r.marks[d.id]).length} absent` : ''} · ${stamp}`;
    name = safeName(`${list.title} - ${d.day}`);
    sheet = `${list.title} ${d.day}`.slice(0, 31);
    ticks = [head.length - 1];
    figs = [fig(present, 'Present'), ...(o.includeAbsent ? [fig(list1.length - list1.filter((r) => r.marks[d.id]).length, 'Absent')] : [])];
  } else {
    const ids = new Set(days.map((d) => d.id));
    const mine = (r: SignupGridRow) => Object.keys(r.marks).filter((k) => ids.has(k)).length;
    const people = o.allDays ? sorted : sorted.filter((r) => mine(r) > 0);
    head = ['#', 'Name', 'Area', 'District', ...(ch ? ['Choir'] : []), 'Voice part', ...(o.includeContact ? ['Contact'] : []), ...days.map((d) => fmtDay(d.day)), 'Days'];
    body = people.map((r, i) => [i + 1, lbl(r), r.area ?? '', r.district ?? '', ...(ch ? [r.choir ?? ''] : []), r.voice_part ?? '',
      ...(o.includeContact ? [r.contact ?? ''] : []),
      ...days.map((d) => (r.marks[d.id] ? fmtTime(r.marks[d.id]) : '')), r.status === 'pending' ? '' : mine(r)]);
    const counted = people.filter((r) => r.status !== 'pending');
    const totals: Cell[] = ['', 'Total present', '', '', '', ...(ch ? [''] : []), ...(o.includeContact ? [''] : []),
      ...days.map((d) => counted.filter((r) => r.marks[d.id]).length), ''];
    all = [...body, totals]; foot = totals;
    const base = 5 + (ch ? 1 : 0) + (o.includeContact ? 1 : 0); ticks = days.map((_, i) => base + i); right = [head.length - 1];
    figs = [fig(counted.length, 'People'), fig(days.length, 'Days')];
    sub = `${days.length} days · ${counted.length} people · ${stamp}`;
    name = safeName(`${list.title} - ${o.allDays ? 'days' : days.map((d) => d.day).join(' ')}`);
  }
  await run({ kicker: 'Sign-up list', title: list.title, sub: sub.replace(/ · /g, '  \u00b7  '), head, body, foot, sheetRows: all, file: `${name}.${format}`, landscape: head.length > 6,
    figs, ticks, right, sheet, facts: [['Sign-up list', list.title], ['Showing', days.length === 1 ? fmtDay(days[0]!.day, true) : `${days.length} days`], ['Details', sub]],
    analytics, areas: o.areas, namesTitle: days.length === 1 ? 'Who was there' : 'Attendance by day' }, format);
}

export interface PeopleExportRow { name: string; area: string; district: string; congregation: string; voice: string; contact: string }

/** Everyone in People (or the chosen areas), one row per person. */
export async function exportPeople(rows: PeopleExportRow[], o: { includeContact: boolean; areas?: string[] }, format: 'xlsx' | 'pdf') {
  const head = ['#', 'Name', 'Area', 'District', 'Congregation', 'Voice part', ...(o.includeContact ? ['Contact'] : [])];
  const body: Cell[][] = [...rows].sort((a, b) => a.name.localeCompare(b.name)).map((r, i) => [i + 1, r.name, r.area, r.district, r.congregation, r.voice, ...(o.includeContact ? [r.contact] : [])]);
  await run({ kicker: 'People', title: 'People', sub: `${rows.length} people  \u00b7  exported ${fmtDateTime(new Date().toISOString())}`, head, body, file: `${safeName('People')}.${format}`,
    landscape: true, figs: [fig(rows.length, 'People')], areas: o.areas, sheet: 'People', facts: [['People', rows.length]], namesTitle: 'Everyone' }, format);
}
