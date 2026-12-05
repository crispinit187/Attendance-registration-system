// Exports for trackers (Excel grid, PDF grid) and the PDF analytics report (used by trackers and attendance events).
import type { Breakdown, TrackerAnalytics, TrackerGrid } from './types';
import { fmtDateTime, safeName } from './format';
import { newReport, type BarRow, type Fig } from './pdfDoc';
import { saveBook, summarySheet } from './book';
import { baseOf, fmtD, fmtShort, headline, hourLabel, pct, sumBy, totals } from './trackerStats';

type Cell = string | number | null;

export interface GridExportOpts {
  /** One date (YYYY-MM-DD) or null for all dates. */
  date?: string | null;
  /** With one date chosen: also list the people who were not there. */
  includeAbsent?: boolean;
}

function gridTable(grids: TrackerGrid[], contact: boolean, marks: string, opts: GridExportOpts = {}) {
  const multi = grids.length > 1;
  const only = opts.date ?? null;
  const dateKeys = only ? [only] : [...new Set(grids.flatMap((g) => g.dates.filter((d) => !d.removed && d.started !== false).map((d) => d.on_date)))].sort();
  const head = ['#', 'Name', ...(multi ? ['List'] : []), 'Voice', 'Area', 'District', 'Congregation', ...(contact ? ['Phone'] : []), ...dateKeys.map(fmtShort), 'Total'];
  const body: Cell[][] = [];
  let everyone = 0;
  for (const g of grids) {
    const idOf = new Map(g.dates.filter((d) => !d.removed).map((d) => [d.on_date, d.id]));
    for (const r of g.rows.filter((x) => !x.removed)) {
      everyone++;
      const m = new Set(r.marks);
      const flags = dateKeys.map((k) => { const id = idOf.get(k); return id && m.has(id) ? marks : ''; });
      const total = dateKeys.filter((k) => { const id = idOf.get(k); return id && m.has(id); }).length;
      if (only && !opts.includeAbsent && total === 0) continue;
      body.push([body.length + 1, [r.title, r.title_specify ? `(${r.title_specify})` : '', r.name].filter(Boolean).join(' '),
        ...(multi ? [g.list.title] : []), r.voice ?? '', r.area ?? '', r.district ?? '', r.congregation ?? '',
        ...(contact ? [r.contact ?? ''] : []), ...flags, total]);
    }
  }
  const firstDate = head.length - 1 - dateKeys.length;   // index of the first date column
  const present = dateKeys.map((_, i) => body.filter((row) => row[firstDate + i] === marks).length);
  return { head, body, dateKeys, present, everyone, firstDate };
}

export async function exportTrackerGrid(eventName: string, grids: TrackerGrid[], contact: boolean, format: 'xlsx' | 'pdf', opts: GridExportOpts = {}) {
  const listTitle = grids.length === 1 ? grids[0]!.list.title : 'All lists';
  const dayLabel = opts.date ? fmtD(opts.date) : 'All dates';
  const name = safeName(`${eventName} - ${listTitle}${opts.date ? ` - ${opts.date}` : ''}`);
  const { head, body, present, everyone, firstDate, dateKeys } = gridTable(grids, contact, format === 'xlsx' ? '✓' : 'Yes', opts);
  const people = everyone;
  const sum = present.reduce((x, y) => x + y, 0);
  if (format === 'xlsx') {
    await saveBook(`${name}.xlsx`, [
      summarySheet([['Event', eventName], ['List', listTitle], ['Showing', dayLabel], ['People on list', people],
        ...(opts.date ? [['Present', present[0] ?? 0], ['Absent', Math.max(0, people - (present[0] ?? 0))]] as [string, Cell][] : [['Dates', dateKeys.length]] as [string, Cell][]),
        ['Exported', fmtDateTime(new Date().toISOString())]]),
      { name: listTitle, head, rows: body, widths: head.map((h) => (h === 'Name' ? 28 : h === '#' ? 5 : 14)) },
    ]);
    return;
  }
  const figs: Fig[] = opts.date
    ? [['People on list', String(people)], ['Present', String(present[0] ?? 0)], ['Absent', String(Math.max(0, people - (present[0] ?? 0)))], ['Attendance', `${pct(present[0] ?? 0, people)}%`]].map(([label, value]) => ({ label: label!, value: value! }))
    : [['People on list', String(people)], ['Dates', String(dateKeys.length)], ['Average present', dateKeys.length ? String(Math.round(sum / dateKeys.length)) : '0'],
       ['Average attendance', `${pct(dateKeys.length ? sum / dateKeys.length : 0, people)}%`]].map(([label, value]) => ({ label: label!, value: value! }));
  const d = await newReport({ kicker: eventName, title: listTitle, landscape: true,
    subtitle: opts.date ? `Attendance for ${dayLabel}${opts.includeAbsent ? '  \u00b7  present and absent' : '  \u00b7  people present'}` : 'Attendance: names and ticks  \u00b7  all dates',
    footer: `${eventName}  \u00b7  ${listTitle}  \u00b7  exported ${fmtDateTime(new Date().toISOString())}` });
  d.figures(figs);
  d.table({ head, rows: body, ticks: dateKeys.map((_, i) => firstDate + i), right: [head.length - 1],
    foot: head.map((_, i) => (i === 1 ? 'Present' : i >= firstDate && i < firstDate + dateKeys.length ? String(present[i - firstDate] ?? 0) : '')) });
  d.save(`${name}.pdf`);
}

// ---------------------------------------------------------------------------------------------
// PDF analytics report
interface Section { title: string; head: string[]; body: Cell[][]; note?: string }
export interface Report {
  title: string; subtitle: string; headline: string;
  stats: [string, string][];
  bars?: { title: string; rows: { label: string; value: number; of: number; text: string }[] };
  kicker?: string;
  extraBars?: { title: string; rows: { label: string; value: number; of: number; text: string }[] }[];
  sections: Section[]; file: string;
}

export async function renderReport(r: Report) {
  const d = await newReport({ kicker: r.kicker ?? 'Attendance report', title: r.title.replace(/ · attendance report$/i, ''), subtitle: r.subtitle.replace(/ · /g, '  \u00b7  ') });
  d.summary(r.headline);
  d.section('Key figures'); d.figures(r.stats.map(([label, value]): Fig => ({ label, value })));
  for (const bars of [r.bars, ...(r.extraBars ?? [])]) {
    if (!bars?.rows.length) continue;
    d.section(bars.title); d.bars(bars.rows as BarRow[]);
  }
  const parts = r.sections.filter((x) => x.body.length);
  if (parts.length) {
    d.section('Figures in detail');
    for (const x of parts) d.table({ title: x.title, head: x.head, rows: x.body, right: x.head.slice(1).map((_, i) => i + 1) });
  }
  d.save(r.file);
}

export async function trackerReportPdf(a: TrackerAnalytics) {
  const t = totals(a);
  const voices = sumBy(a.voices), titles = sumBy(a.titles);
  const nameOf = new Map(a.lists.map((l) => [l.id, l.title]));
  await renderReport({
    title: `${a.event.name} · attendance report`,
    subtitle: `${a.date ? fmtD(a.date) : 'All dates'} · ${a.lists.length} list(s) · created ${fmtDateTime(new Date().toISOString())}`,
    headline: headline(a),
    stats: [['Attended', String(t.present)], ['Registered', String(t.people)], [`Of ${t.basis}`, `${pct(t.present, t.expected)}%`],
      ['Came every date', String(a.lists.reduce((s, l) => s + l.every_date, 0))], ['Never ticked', String(a.lists.reduce((s, l) => s + l.never, 0))]],
    bars: { title: t.basis === 'registered' ? 'Attendance against the people registered' : 'Attendance against what was expected', rows: a.lists.map((l) => ({ label: l.title, value: l.present, of: baseOf(l), text: `${l.present} of ${baseOf(l)} ${l.expected != null ? 'expected' : 'registered'} (${pct(l.present, baseOf(l))}%)` })) },
    sections: [
      { title: 'Lists', head: ['List', 'Registered', 'Attended', 'Expected', 'Every date', 'Never'], body: a.lists.map((l) => [l.title, l.people, l.present, l.expected ?? '-', l.every_date, l.never]) },
      { title: 'Attendance by date', head: ['List', 'Date', 'Present'], body: a.trend.map((x) => [nameOf.get(x.list_id) ?? '', fmtD(x.on_date), x.present]) },
      { title: 'By voice part', head: ['Voice part', 'People'], body: voices.map((v) => [v.name, v.n]) },
      { title: 'By title', head: ['Title', 'People'], body: titles.map((v) => [v.name, v.n]) },
      { title: 'By district', head: ['List', 'District', 'People'], body: a.districts.sort((x, y) => (nameOf.get(x.list_id) ?? '').localeCompare(nameOf.get(y.list_id) ?? '') || y.n - x.n).map((d) => [nameOf.get(d.list_id) ?? '', d.name, d.n]) },
      { title: 'By congregation', head: ['Congregation', 'People'], body: a.congregations.map((c) => [c.name, c.n]) },
      { title: 'When people were registered', head: ['Hour (Lusaka time)', 'Ticks'], body: a.timeline.map((h) => [hourLabel(h.hour), h.n]) },
    ],
    file: `${safeName(a.event.name + ' report')}.pdf`,
  });
}

/** The same style of report for an attendance event, built from its per-list breakdown. */
export async function attendanceReportPdf(eventName: string, rows: Breakdown[], registered?: number) {
  const total = rows.reduce((s, r) => s + r.total, 0);
  const merge = (pick: (b: Breakdown) => Record<string, number>) => {
    const m = new Map<string, number>();
    for (const b of rows) for (const [k, v] of Object.entries(pick(b))) m.set(k, (m.get(k) ?? 0) + v);
    return [...m.entries()].sort((x, y) => y[1] - x[1]);
  };
  const max = Math.max(1, ...rows.map((r) => r.total));
  await renderReport({
    title: `${eventName} · attendance report`,
    subtitle: `${rows.length} list(s) · created ${fmtDateTime(new Date().toISOString())}`,
    headline: `${total} attendance record(s) across ${rows.length} list(s)${registered ? `, ${registered} different people` : ''}.`,
    stats: [['Records', String(total)], ['Lists', String(rows.length)], ['Busiest list', rows.length ? [...rows].sort((a, b) => b.total - a.total)[0]!.title : '-']],
    bars: { title: 'Attendance by list', rows: rows.map((r) => ({ label: r.title, value: r.total, of: max, text: `${r.total}` })) },
    sections: [
      { title: 'Lists', head: ['List', 'Status', 'Present'], body: rows.map((r) => [r.title, r.status, r.total]) },
      { title: 'By area', head: ['Area', 'People'], body: merge((b) => b.areas) },
      { title: 'By voice part', head: ['Voice part', 'People'], body: merge((b) => b.voices) },
      { title: 'By district', head: ['District', 'People'], body: merge((b) => b.districts) },
    ],
    file: `${safeName(eventName + ' report')}.pdf`,
  });
}
