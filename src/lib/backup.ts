// Full backup, made on the admin's own device: every table is read one by one, then packed into a single zip with
//  - backup.xlsx   a readable workbook (People, Sign-ups, Attendance, Structure, Accounts)
//  - csv/*.csv     one file per table, with the real ids, for restoring
//  - data.json     the same tables as one lossless file
//  - manifest.json and README.txt
import { api } from './api';
import { download, fmtDateTime } from './format';
import { bookBlob, summarySheet, type Sheet } from './book';

/** Parents come before the tables that point at them, which is also the order to restore in. */
export const BACKUP_TABLES = [
  'areas', 'titles', 'voice_parts', 'voice_aliases', 'choirs',
  'district_groups', 'district_variants', 'congregation_groups', 'congregation_variants', 'title_groups', 'title_variants',
  'people', 'people_not_duplicates', 'accounts', 'reviewer_grants',
  'events', 'lists', 'attendance', 'late_marks',
  'signup_lists', 'signup_days', 'signup_entries', 'signup_marks',
  'tracker_events', 'tracker_lists', 'tracker_dates', 'tracker_date_windows', 'tracker_entries', 'tracker_marks',
  'group_merges', 'people_moves', 'title_merges', 'title_moves', 'structure_moves', 'structure_left', 'structure_aligns',
] as const;

type Row = Record<string, unknown>;
type Cell = string | number | null;

/** A value as it is written in a CSV file. Lists use the Postgres form {a,b}, so the files can be imported as they are. */
function csvValue(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) {
    return `{${v.map((x) => {
      if (x === null) return 'NULL';
      const s = typeof x === 'object' ? JSON.stringify(x) : String(x);
      return s === '' || /[",{}\s\\]/.test(s) || /^null$/i.test(s) ? `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : s;
    }).join(',')}}`;
  }
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
const csvField = (s: string) => (/[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s);

export function toCsv(rows: Row[]): string {
  if (!rows.length) return '';
  const cols: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
  const lines = [cols.map(csvField).join(',')];
  for (const r of rows) lines.push(cols.map((c) => csvField(csvValue(r[c]))).join(','));
  return lines.join('\r\n') + '\r\n';
}

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const byId = (rows: Row[] | undefined, key = 'id') => new Map((rows ?? []).map((r) => [str(r[key]), r]));
const when = (v: unknown) => (v ? fmtDateTime(String(v)) : '');
const named = (m: Map<string, Row>, id: unknown, field = 'name') => (id ? str(m.get(str(id))?.[field]) : '');

/** The readable workbook: names instead of ids. */
function readableSheets(d: Record<string, Row[]>, made: Date, who: string): Sheet[] {
  const areas = byId(d.areas), titles = byId(d.titles), voices = byId(d.voice_parts), choirs = byId(d.choirs);
  const dgroups = byId(d.district_groups), cgroups = byId(d.congregation_groups);
  const events = byId(d.events), lists = byId(d.lists), slists = byId(d.signup_lists), sdays = byId(d.signup_days);
  const people = (d.people ?? []).filter((p) => !p.merged_into);

  const total = BACKUP_TABLES.reduce((n, t) => n + (d[t]?.length ?? 0), 0);
  const summary = summarySheet([
    ['Backup made', fmtDateTime(made.toISOString())], ['Made by', who],
    ['Tables', BACKUP_TABLES.length], ['Rows in all tables', total],
    ['People on record', people.length],
    ['', ''],
    ...BACKUP_TABLES.map((t): [string, Cell] => [t, d[t]?.length ?? 0]),
  ]);

  const peopleSheet: Sheet = {
    name: 'People', head: ['Title', 'Name', 'Area', 'District', 'Congregation', 'Choir', 'Voice part', 'Phone', 'Archived', 'Added'],
    widths: [14, 28, 18, 18, 18, 18, 14, 16, 10, 18],
    rows: [...people].sort((a, b) => str(a.full_name).localeCompare(str(b.full_name))).map((p) => [
      p.title_id ? (str(p.title_specify) || named(titles, p.title_id)) : '', str(p.full_name), named(areas, p.area_id),
      named(dgroups, p.district_group_id), named(cgroups, p.congregation_group_id), named(choirs, p.choir_id), named(voices, p.voice_part_id),
      str(p.contact), p.archived ? 'Yes' : '', when(p.created_at)]),
  };

  const daysByEntry = new Map<string, string[]>();
  for (const m of d.signup_marks ?? []) {
    const day = str(sdays.get(str(m.day_id))?.day);
    if (!day) continue;
    const k = str(m.entry_id);
    daysByEntry.set(k, [...(daysByEntry.get(k) ?? []), day]);
  }
  const signupSheet: Sheet = {
    name: 'Sign-ups', head: ['List', 'Name', 'Title', 'Area', 'District', 'Choir', 'Voice part', 'Phone', 'Status', 'Source', 'Removed', 'Signed up', 'Days marked'],
    widths: [24, 28, 14, 18, 18, 18, 14, 16, 12, 10, 10, 18, 30],
    rows: [...(d.signup_entries ?? [])].sort((a, b) => str(a.list_id).localeCompare(str(b.list_id)) || str(a.full_name).localeCompare(str(b.full_name))).map((e) => [
      named(slists, e.list_id, 'title'), str(e.full_name), e.title_id ? (str(e.title_specify) || named(titles, e.title_id)) : '', named(areas, e.area_id),
      named(dgroups, e.district_group_id), named(choirs, e.choir_id), named(voices, e.voice_part_id), str(e.contact), str(e.match_status), str(e.source), e.removed ? 'Yes' : '',
      when(e.created_at), (daysByEntry.get(str(e.id)) ?? []).sort().join(', ')]),
  };

  const attendanceSheet: Sheet = {
    name: 'Attendance', head: ['Event', 'List', 'Name', 'Area', 'District', 'Voice part', 'Phone', 'Marked at', 'Method', 'Marked by', 'Removed'],
    widths: [22, 24, 28, 18, 18, 14, 16, 18, 10, 20, 10],
    rows: [...(d.attendance ?? [])].sort((a, b) => str(a.list_id).localeCompare(str(b.list_id)) || str(a.marked_at).localeCompare(str(b.marked_at))).map((a) => {
      const s = (a.snapshot ?? {}) as Row;
      const l = lists.get(str(a.list_id));
      return [named(events, l?.event_id), str(l?.title), str(s.display_name ?? s.full_name), str(s.area), str(s.district), str(s.voice_part), str(s.contact),
        when(a.marked_at), str(a.method), str(a.marked_by_name), a.removed ? 'Yes' : ''];
    }),
  };

  const inDistrict = new Map<string, number>(), inCong = new Map<string, number>();
  for (const p of people) {
    if (p.district_group_id) inDistrict.set(str(p.district_group_id), (inDistrict.get(str(p.district_group_id)) ?? 0) + 1);
    if (p.congregation_group_id) inCong.set(str(p.congregation_group_id), (inCong.get(str(p.congregation_group_id)) ?? 0) + 1);
  }
  const structure: Cell[][] = [];
  const congsOf = (did: string) => (d.congregation_groups ?? []).filter((c) => str(c.district_group_id) === did).sort((a, b) => str(a.name).localeCompare(str(b.name)));
  const districtRows = (areaName: string, ds: Row[]) => {
    for (const g of [...ds].sort((a, b) => str(a.name).localeCompare(str(b.name)))) {
      const cs = congsOf(str(g.id));
      if (!cs.length) structure.push([areaName, str(g.name), '', inDistrict.get(str(g.id)) ?? 0, null]);
      for (const c of cs) structure.push([areaName, str(g.name), str(c.name), inDistrict.get(str(g.id)) ?? 0, inCong.get(str(c.id)) ?? 0]);
    }
  };
  for (const a of [...(d.areas ?? [])].sort((x, y) => Number(x.sort ?? 0) - Number(y.sort ?? 0) || str(x.name).localeCompare(str(y.name)))) {
    districtRows(str(a.name), (d.district_groups ?? []).filter((g) => str(g.area_id) === str(a.id)));
  }
  districtRows('Unassigned', (d.district_groups ?? []).filter((g) => !g.area_id || !areas.has(str(g.area_id))));
  for (const c of (d.congregation_groups ?? []).filter((c) => !c.district_group_id || !dgroups.has(str(c.district_group_id)))) {
    structure.push(['Unassigned', '', str(c.name), null, inCong.get(str(c.id)) ?? 0]);
  }
  const structureSheet: Sheet = { name: 'Structure', head: ['Area', 'District', 'Congregation', 'People in district', 'People in congregation'], widths: [22, 22, 24, 18, 22], rows: structure };

  const accountSheet: Sheet = {
    name: 'Accounts', head: ['Name', 'Email', 'Role', 'Disabled'], widths: [28, 32, 14, 10],
    rows: [...(d.accounts ?? [])].sort((a, b) => str(a.full_name).localeCompare(str(b.full_name))).map((a) => [str(a.full_name), str(a.email), str(a.role), a.disabled ? 'Yes' : '']),
  };
  return [summary, peopleSheet, signupSheet, attendanceSheet, structureSheet, accountSheet];
}

const README = `FULL BACKUP
===========
This file holds names and phone numbers. Keep it private, and keep a copy somewhere safe (for example your Google Drive),
not only on this device.

What is inside
  backup.xlsx    Readable workbook: People, Sign-ups, Attendance, Structure and Accounts, with names instead of ids.
  csv/           One CSV file per table, with the real ids. Lists are written the Postgres way, like {id1,id2}.
  data.json      Every table in one lossless file (the safest copy for a full restore).
  manifest.json  When it was made and how many rows each table had.

Restoring
  1. Restore in the order of manifest.json (tables are listed parents first: areas before districts before people ...).
  2. In Supabase, open Table Editor, choose the table, then Insert > Import data from CSV and pick the matching file.
     An empty table has no CSV file.
  3. Login accounts cannot be restored from here: people sign in through Supabase Auth. Accounts.xlsx lists who had an
     account and which role, so each one can be invited again from the Accounts page.
  4. Past attendance keeps the details saved at the time, so restoring attendance does not change old reports.
`;

export interface BackupResult { rows: number; tables: number; file: string }

/** Reads every table, builds the files and downloads one zip. onProgress is called as each table arrives. */
export async function makeBackup(who: string, onProgress: (done: number, total: number, label: string) => void): Promise<BackupResult> {
  const total = BACKUP_TABLES.length;
  const data: Record<string, Row[]> = {};
  for (let i = 0; i < total; i += 1) {
    const t = BACKUP_TABLES[i]!;
    onProgress(i, total, t);
    data[t] = ((await api.backupTable(t)) ?? []) as Row[];
  }
  onProgress(total, total, 'Packing the files');
  const made = new Date();
  const counts = Object.fromEntries(BACKUP_TABLES.map((t) => [t, data[t]?.length ?? 0]));
  const rows = Object.values(counts).reduce((a, b) => a + b, 0);

  const xlsx = new Uint8Array(await (await bookBlob(readableSheets(data, made, who))).arrayBuffer());
  const { zipSync, strToU8 } = await import('fflate');
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
    'backup.xlsx': [xlsx, { level: 0 }],
    'data.json': strToU8(JSON.stringify({ made_at: made.toISOString(), tables: data })),
    'manifest.json': strToU8(JSON.stringify({ made_at: made.toISOString(), made_by: who, restore_order: BACKUP_TABLES, rows: counts }, null, 2)),
    'README.txt': strToU8(README),
  };
  for (const t of BACKUP_TABLES) if (data[t]?.length) files[`csv/${t}.csv`] = strToU8(toCsv(data[t]!));
  const zipped = zipSync(files as never, { level: 6 });

  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${made.getFullYear()}-${p(made.getMonth() + 1)}-${p(made.getDate())}_${p(made.getHours())}${p(made.getMinutes())}`;
  const file = `Attendance_backup_${stamp}.zip`;
  download(new Blob([zipped as BlobPart], { type: 'application/zip' }), file);
  return { rows, tables: total, file };
}
