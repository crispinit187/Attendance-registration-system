// Sign-up analytics: the numbers come from one database function; this file words them and builds the exports.
import { fmtDateTime, fmtDay, safeName } from './format';
import { newReport, type Fig, type ReportDoc } from './pdfDoc';
import { saveBook, summarySheet, type Sheet } from './book';
import { hourLabel, pct2 } from './trackerStats';

export interface Counted { name: string; n: number }
export interface SignupAnalytics {
  title: string; multi_day: boolean; day: string | null; day_count: number;
  /** The days chosen (dates), when not every day is shown; and the areas chosen, with "Not set" if picked. */
  day_dates?: string[] | null; area_filter?: string[] | null;
  total: number; pending: number; with_phone: number; matched: number; forced: number;
  districts: Counted[]; areas: Counted[]; voices: Counted[]; titles: Counted[];
  /** People per choir ("Not set" for none); only when someone has a choir. Added on this side, not by the database. */
  choirs?: Counted[];
  /** On several days: how many of each choir came each day. */
  choir_days?: { choirs: string[]; days: { day: string; counts: number[] }[] };
  sources: Partial<Record<'public' | 'staff' | 'paste', number>>;
  hours: { hour: number; n: number }[];
  days: { day: string; present: number }[];
  returning: { once: number; several: number; every: number; new_today: number | null; returning_today: number | null } | null;
}

export const SOURCE_LABEL: Record<string, string> = { public: 'QR code or link', staff: 'Added by staff', paste: 'Pasted list' };
const real = (rows: Counted[]) => rows.filter((r) => r.name !== 'Not set');
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** A plain sentence you can read out or paste into a message. */
export function signupHeadline(a: SignupAnalytics): string {
  if (!a.total) return a.pending ? `Nobody is confirmed yet on ${a.title}; ${people(a.pending)} waiting for review.` : `Nobody has signed up for ${a.title} yet.`;
  const picked = a.day_dates?.length ?? 0;
  const when = a.multi_day ? (a.day ? `on ${fmtDay(a.day, true)}` : picked > 1 ? `on ${picked} chosen days` : `across ${a.day_count} ${a.day_count === 1 ? 'day' : 'days'}`) : '';
  const d = real(a.districts)[0], v = real(a.voices)[0];
  const bits = [`${people(a.total)} ${a.multi_day ? (a.day ? 'were present' : 'came') : 'signed up'} ${when}`.replace(/\s+/g, ' ').trim() + ` (${a.title}).`];
  if (d) bits.push(`${d.name} led with ${d.n}, ${pct2(d.n, a.total)}%.`);
  if (v) bits.push(`${v.name} was the largest voice part.`);
  const c = a.choirs ? real(a.choirs)[0] : undefined;
  if (c) bits.push(`${c.name} was the largest choir, ${c.n} (${pct2(c.n, a.total)}%).`);
  if (a.multi_day && a.day && a.returning?.new_today != null) bits.push(`${a.returning.new_today} were new and ${a.returning.returning_today ?? 0} had come before.`);
  if (a.pending) bits.push(`${people(a.pending)} still waiting for review.`);
  return bits.join(' ');
}

export function signupFigures(a: SignupAnalytics): [string, string][] {
  const busiest = [...a.days].sort((x, y) => y.present - x.present)[0];
  const f: [string, string][] = [['People', String(a.total)]];
  f.push(a.multi_day ? ['Days', String(a.day_dates?.length ?? a.day_count)] : ['Busiest day', busiest ? `${fmtDay(busiest.day)} · ${busiest.present}` : '-']);
  f.push(['Districts', String(real(a.districts).length)], ['Left a phone number', `${pct2(a.with_phone, a.total)}%`]);
  if (a.multi_day && a.returning) f.push(a.day ? ['New today', String(a.returning.new_today ?? 0)] : ['Came every day', String(a.returning.every)]);
  f.push(a.multi_day ? ['Waiting for review', String(a.pending)] : ['Possible duplicates', String(a.forced)]);
  return f;
}

const rows = (list: Counted[], total: number) => list.map((r) => [r.name, r.n, `${pct2(r.n, total)}%`]);

export const scopeOf = (a: SignupAnalytics) => {
  const n = a.day_dates?.length ?? 0;
  const base = a.day ? fmtDay(a.day, true) : n > 1 ? `${n} chosen days` : a.multi_day ? 'All days' : 'All sign-ups';
  return a.area_filter?.length ? `${base}  \u00b7  Areas: ${a.area_filter.join(', ')}` : base;
};

/** The larger set of figures shown on the first page of a report. */
export function reportFigures(a: SignupAnalytics): Fig[] {
  const busiest = [...a.days].sort((x, y) => y.present - x.present)[0];
  const f: Fig[] = [{ value: String(a.total), label: 'People' }, { value: String(a.multi_day ? (a.day_dates?.length ?? a.day_count) : a.days.length), label: a.multi_day ? 'Days' : 'Dates' },
    { value: String(real(a.districts).length), label: 'Districts' }, { value: `${pct2(a.with_phone, a.total)}%`, label: 'Left a phone number' }];
  if (busiest) f.push({ value: String(busiest.present), label: `Busiest day (${fmtDay(busiest.day)})` });
  if (a.multi_day && a.returning) {
    f.push(a.day ? { value: String(a.returning.new_today ?? 0), label: 'New on this day' } : { value: String(a.returning.every), label: 'Came every day' });
    f.push({ value: String(a.matched), label: 'Matched to an earlier day' }, { value: String(a.pending), label: 'Waiting for review' });
  } else f.push({ value: String(a.forced), label: 'Possible duplicates kept' });
  return f;
}

const notesFor = (a: SignupAnalytics) => [
  'People who were removed from the list are not counted.',
  ...(a.multi_day ? ['People waiting for review are left out of every figure until a manager confirms them.'] : []),
  'Spellings of districts are grouped automatically, so small typing differences count as one place.',
  ...(a.districts.some((d) => d.name === 'Not set') ? ['Where a person gave no district, they appear as \u201cNot set\u201d.'] : []),
  ...(a.area_filter?.length ? [`Only people in these areas are counted: ${a.area_filter.join(', ')}.`] : []),
  'Times are shown in Lusaka time.',
];

/**
 * The report for one sign-up list: summary, figures, charts, then (if given) the names, then detailed tables and notes.
 * Used on its own by the Analytics tab and combined with the names by the people export.
 */
export async function analyticsReport(a: SignupAnalytics, o: { landscape?: boolean; names?: (d: ReportDoc) => void } = {}): Promise<ReportDoc> {
  const d = await newReport({ kicker: 'Sign-up report', title: a.title, subtitle: `${scopeOf(a)}  \u00b7  created ${fmtDateTime(new Date().toISOString())}`, landscape: o.landscape });
  d.summary(signupHeadline(a));
  d.section('Key figures'); d.figures(reportFigures(a));
  if (a.days.length) {
    d.section(a.multi_day ? 'People per day' : 'Sign-ups per date', undefined, 230);
    d.columns(a.days.slice(-12).map((x) => ({ label: fmtDay(x.day), value: x.present })));
    d.caption(a.multi_day ? 'People present on each day, counted once per day. People waiting for review are excluded.' : 'People who signed up on each date.');
  }
  d.section('Who came, and from where');
  const bars = (list: Counted[], title: string) => d.bars(list.slice(0, 12).map((r) => ({ label: r.name, value: r.n })), { title, total: a.total });
  if (a.choirs?.length) { d.segmented(a.choirs.map((r) => ({ label: r.name, value: r.n }))); d.caption('By choir: how many people from each choir.'); }
  bars(a.districts, 'By district'); bars(a.voices, 'By voice part'); bars(a.areas, 'By area'); bars(a.titles, 'By title');
  if (a.multi_day && a.returning) {
    d.section('How often people came', undefined, 110);
    d.segmented([{ label: 'Came once', value: a.returning.once }, { label: 'Came on some days', value: a.returning.several }, { label: 'Came every day', value: a.returning.every }]);
  }
  const sources = (['public', 'staff', 'paste'] as const).map((k) => ({ label: SOURCE_LABEL[k]!, value: a.sources[k] ?? 0 }));
  if (sources.some((x) => x.value) || a.hours.length) {
    d.section('How and when people signed up', undefined, 250);
    d.segmented(sources);
    if (a.hours.length) { d.gap(6); d.columns(a.hours.map((h) => ({ label: hourLabel(h.hour), value: h.n })), { height: 100 }); }
  }
  o.names?.(d);
  d.section('Figures in detail');
  const t = (title: string, head: string[], body: (string | number)[][]) => d.table({ title, head, rows: body, right: head.slice(1).map((_, i) => i + 1) });
  t('By district', ['District', 'People', 'Share'], rows(a.districts, a.total)); t('By area', ['Area', 'People', 'Share'], rows(a.areas, a.total));
  if (a.choirs?.length) t('By choir', ['Choir', 'People', 'Share'], rows(a.choirs, a.total));
  if (a.choir_days) t('Choir by day', ['Choir', ...a.choir_days.days.map((x) => fmtDay(x.day))], a.choir_days.choirs.map((n, i) => [n, ...a.choir_days!.days.map((x) => x.counts[i] ?? 0)]));
  t('By voice part', ['Voice part', 'People', 'Share'], rows(a.voices, a.total)); t('By title', ['Title', 'People', 'Share'], rows(a.titles, a.total));
  t('How people signed up', ['How', 'People', 'Share'], Object.entries(a.sources).map(([k, n]) => [SOURCE_LABEL[k] ?? k, n ?? 0, `${pct2(n ?? 0, a.total)}%`]));
  t(a.multi_day ? 'By day' : 'By date', ['Day', 'People'], a.days.map((x) => [fmtDay(x.day, true), x.present]));
  d.section('Notes on the data'); d.notes(notesFor(a));
  return d;
}

/** The Summary sheet and the analytics sheets, used alone and inside the people workbook. */
export function analyticsSheets(a: SignupAnalytics): Sheet[] {
  const r = a.returning;
  const one = (name: string, label: string, list: Counted[]): Sheet => ({ name, head: [label, 'People', 'Share'], rows: rows(list, a.total), widths: [30, 10, 10] });
  return [
    ...(a.choirs?.length ? [one('Choir', 'Choir', a.choirs)] : []),
    ...(a.choir_days ? [{ name: 'Choir by day', head: ['Choir', ...a.choir_days.days.map((x) => fmtDay(x.day))], rows: a.choir_days.choirs.map((n, i) => [n, ...a.choir_days!.days.map((x) => x.counts[i] ?? 0)]) as (string | number)[][], widths: [30, ...a.choir_days.days.map(() => 12)] }] : []),
    one('District', 'District', a.districts), one('Area', 'Area', a.areas), one('Voice part', 'Voice part', a.voices), one('Title', 'Title', a.titles),
    { name: 'How they signed up', head: ['How', 'People', 'Share'], rows: Object.entries(a.sources).map(([k, n]) => [SOURCE_LABEL[k] ?? k, n ?? 0, `${pct2(n ?? 0, a.total)}%`]), widths: [30, 10, 10] },
    { name: a.multi_day ? 'By day' : 'By date', head: ['Day', 'People'], rows: a.days.map((d) => [fmtDay(d.day, true), d.present]), widths: [30, 10] },
    { name: 'By hour', head: ['Hour (Lusaka time)', 'People'], rows: a.hours.map((h) => [hourLabel(h.hour), h.n]), widths: [24, 10] },
    ...(r ? [{ name: 'How often', head: ['Group', 'People'], rows: [['Came once', r.once], ['Came on some days', r.several], ['Came every day', r.every]] as (string | number)[][], widths: [30, 10] }] : []),
  ];
}
export function analyticsSummaryRows(a: SignupAnalytics): [string, string | number][] {
  return [['Sign-up list', a.title], ['Showing', scopeOf(a)], ['People', a.total], ['Waiting for review', a.pending],
    ['Left a phone number', `${a.with_phone} (${pct2(a.with_phone, a.total)}%)`], ['Matched to an earlier day', a.matched],
    ...(a.multi_day ? [] : [['Possible duplicates kept', a.forced] as [string, number]]),
    ['Exported', fmtDateTime(new Date().toISOString())], ['Summary', signupHeadline(a)]];
}

export async function exportSignupAnalytics(a: SignupAnalytics, format: 'xlsx' | 'pdf') {
  const name = safeName(`${a.title} - analytics${a.day ? ` - ${a.day}` : (a.day_dates?.length ?? 0) > 1 ? ' - chosen days' : ''}${a.area_filter?.length ? ' - chosen areas' : ''}`);
  if (format === 'xlsx') { await saveBook(`${name}.xlsx`, [summarySheet(analyticsSummaryRows(a)), ...analyticsSheets(a)]); return; }
  (await analyticsReport(a)).save(`${name}.pdf`);
}
