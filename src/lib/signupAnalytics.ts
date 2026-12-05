// Sign-up analytics: the numbers come from one database function; this file words them and builds the exports.
import { download, fmtDateTime, fmtDay, safeName } from './format';
import { hourLabel, pct } from './trackerStats';

export interface Counted { name: string; n: number }
export interface SignupAnalytics {
  title: string; multi_day: boolean; day: string | null; day_count: number;
  total: number; pending: number; with_phone: number; matched: number; forced: number;
  districts: Counted[]; areas: Counted[]; voices: Counted[]; titles: Counted[];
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
  const when = a.multi_day ? (a.day ? `on ${fmtDay(a.day, true)}` : `across ${a.day_count} ${a.day_count === 1 ? 'day' : 'days'}`) : '';
  const d = real(a.districts)[0], v = real(a.voices)[0];
  const bits = [`${people(a.total)} ${a.multi_day ? (a.day ? 'were present' : 'came') : 'signed up'} ${when}`.replace(/\s+/g, ' ').trim() + ` (${a.title}).`];
  if (d) bits.push(`${d.name} led with ${d.n}, ${pct(d.n, a.total)}%.`);
  if (v) bits.push(`${v.name} was the largest voice part.`);
  if (a.multi_day && a.day && a.returning?.new_today != null) bits.push(`${a.returning.new_today} were new and ${a.returning.returning_today ?? 0} had come before.`);
  if (a.pending) bits.push(`${people(a.pending)} still waiting for review.`);
  return bits.join(' ');
}

export function signupFigures(a: SignupAnalytics): [string, string][] {
  const busiest = [...a.days].sort((x, y) => y.present - x.present)[0];
  const f: [string, string][] = [['People', String(a.total)]];
  f.push(a.multi_day ? ['Days', String(a.day_count)] : ['Busiest day', busiest ? `${fmtDay(busiest.day)} · ${busiest.present}` : '-']);
  f.push(['Districts', String(real(a.districts).length)], ['Left a phone number', `${pct(a.with_phone, a.total)}%`]);
  if (a.multi_day && a.returning) f.push(a.day ? ['New today', String(a.returning.new_today ?? 0)] : ['Came every day', String(a.returning.every)]);
  f.push(a.multi_day ? ['Waiting for review', String(a.pending)] : ['Possible duplicates', String(a.forced)]);
  return f;
}

const rows = (list: Counted[], total: number) => list.map((r) => [r.name, r.n, `${pct(r.n, total)}%`]);
const barRows = (list: Counted[], total: number, max = 12) => list.slice(0, max).map((r) => ({ label: r.name, value: r.n, of: Math.max(1, list[0]?.n ?? 1), text: `${r.n} · ${pct(r.n, total)}%` }));

export async function exportSignupAnalytics(a: SignupAnalytics, format: 'xlsx' | 'pdf') {
  const scope = a.day ? fmtDay(a.day, true) : a.multi_day ? 'All days' : 'All sign-ups';
  const name = safeName(`${a.title} - analytics${a.day ? ` - ${a.day}` : ''}`);
  const sources = Object.entries(a.sources).map(([k, n]) => [SOURCE_LABEL[k] ?? k, n ?? 0, `${pct(n ?? 0, a.total)}%`]);
  const byDay = a.days.map((d) => [fmtDay(d.day, true), d.present]);
  const byHour = a.hours.map((h) => [hourLabel(h.hour), h.n]);
  const returning = a.returning ? [['Came once', a.returning.once], ['Came on some days', a.returning.several], ['Came every day', a.returning.every]] : [];

  if (format === 'xlsx') {
    const { default: writeXlsxFile } = await import('write-excel-file/browser');
    const sheet = (title: string, head: string[], body: (string | number)[][], widths: number[]) => ({
      sheet: title, data: [head.map((h) => ({ value: h, fontWeight: 'bold' as const })), ...body.map((r) => r.map((c) => ({ value: c })))] as never,
      columns: widths.map((width) => ({ width })), stickyRowsCount: 1,
    });
    const summary: (string | number)[][] = [['Sign-up list', a.title], ['Showing', scope], ['People', a.total], ['Waiting for review', a.pending],
      ['Left a phone number', `${a.with_phone} (${pct(a.with_phone, a.total)}%)`], ['Joined to someone from an earlier day', a.matched],
      ...(a.multi_day ? [['Days', a.day_count]] : [['Possible duplicates kept', a.forced]]), ...returning,
      ['Exported', fmtDateTime(new Date().toISOString())], ['Summary', signupHeadline(a)]];
    const blob = await writeXlsxFile([
      sheet('Summary', ['Item', 'Value'], summary, [38, 70]),
      sheet('District', ['District', 'People', 'Share'], rows(a.districts, a.total), [30, 10, 10]),
      sheet('Area', ['Area', 'People', 'Share'], rows(a.areas, a.total), [30, 10, 10]),
      sheet('Voice part', ['Voice part', 'People', 'Share'], rows(a.voices, a.total), [30, 10, 10]),
      sheet('Title', ['Title', 'People', 'Share'], rows(a.titles, a.total), [30, 10, 10]),
      sheet('How they signed up', ['How', 'People', 'Share'], sources as (string | number)[][], [30, 10, 10]),
      sheet(a.multi_day ? 'By day' : 'By date', ['Day', 'People'], byDay as (string | number)[][], [30, 10]),
      sheet('By hour', ['Hour (Lusaka time)', 'People'], byHour as (string | number)[][], [24, 10]),
    ]).toBlob();
    download(blob, `${name}.xlsx`);
    return;
  }
  const { renderReport } = await import('./trackerExport');
  await renderReport({
    kicker: 'SIGN-UP REPORT',
    title: a.title, subtitle: `${scope} · created ${fmtDateTime(new Date().toISOString())}`,
    headline: signupHeadline(a), stats: signupFigures(a).slice(0, 5),
    bars: { title: 'People by district', rows: barRows(real(a.districts).length ? a.districts : [], a.total) },
    extraBars: [
      { title: 'People by area', rows: barRows(a.areas, a.total) },
      { title: 'People by voice part', rows: barRows(a.voices, a.total) },
      { title: 'People by title', rows: barRows(a.titles, a.total) },
      { title: a.multi_day ? 'People per day' : 'People per date', rows: a.days.map((d) => ({ label: fmtDay(d.day), value: d.present, of: Math.max(1, ...a.days.map((x) => x.present)), text: String(d.present) })) },
    ],
    sections: [
      { title: 'By district', head: ['District', 'People', 'Share'], body: rows(a.districts, a.total) },
      { title: 'By area', head: ['Area', 'People', 'Share'], body: rows(a.areas, a.total) },
      { title: 'By voice part', head: ['Voice part', 'People', 'Share'], body: rows(a.voices, a.total) },
      { title: 'By title', head: ['Title', 'People', 'Share'], body: rows(a.titles, a.total) },
      { title: 'How people signed up', head: ['How', 'People', 'Share'], body: sources },
      { title: a.multi_day ? 'By day' : 'By date', head: ['Day', 'People'], body: byDay },
      { title: 'Who came how often', head: ['Group', 'People'], body: returning },
      { title: 'When people signed up (Lusaka time)', head: ['Hour', 'People'], body: byHour },
    ],
    file: `${name}.pdf`,
  });
}
