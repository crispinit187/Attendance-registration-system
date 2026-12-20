import { supabase } from './supabase';
import type { SignupAnalytics } from './signupAnalytics';
import type { DistrictOptionRow, ImportBatch, ImportDecision, ImportPreviewRow, StructHistory, StructMismatch, StructSuggestion, StructureLinks, StructureTree } from './types';

/** What a group of spellings stands for: a district, a congregation, or a written title. */
export type GroupKind = 'district' | 'congregation' | 'title';
import type {
  Account, AccountStatus, DuplicatePair, ImportMap, ImportResult, ImportRowIn, TrackerAnalytics, TrackerCard, TrackerEvent, TrackerGrid, TrackerPersonInput, AttendanceRow, AuditFilter, AuditRow, LateMark, PersonHistory, RecentAction, SyncResult, Breakdown, DistrictGroup, EventRow, Grant, HistoryRow, ListRow,
  Lookup, OpenList, PasteResult, PasteRowIn, Person, PersonCard, PresentRow, ProfileInput, QrPayload,
  SignupDetailInfo, SignupEntry, SignupListRow, SignupMatch, SignupQrPayload, TeamMember,
  ReviewItem, ReviewPick, AdminDash, RoleDash, GroupMerge, SplitPerson, SignupAddResult, SignupGrid, SignupPersonHit,
} from './types';

async function fn(action: string, id: string) {
  const { data, error } = await supabase.functions.invoke('admin-create-user', { body: { action, id } });
  if (error) {
    let msg = error.message;
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* keep */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data as { ok: true };
}

async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}
async function must<T>(q: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data as T;
}

const profileArgs = (p: ProfileInput) => ({
  p_title_id: p.title_id, p_title_specify: p.title_specify || null, p_full_name: p.full_name,
  p_area_id: p.area_id, p_voice_part_id: p.voice_part_id, p_district: p.district || null, p_contact: p.contact || null,
});
// create_person / update_person also take the congregation
const profileArgsC = (p: ProfileInput) => ({ ...profileArgs(p), p_congregation: p.congregation || null });

type ChoirRow = { choir?: string | null; area_id: string | null; status?: string; removed?: boolean; marks?: Record<string, string> };
async function choirSource(multi: boolean, list: string): Promise<{ rows: ChoirRow[]; days: { id: string; day: string }[] }> {
  if (multi) { const g = await rpc<SignupGrid>('signup_grid', { p_list: list }); return { rows: g.rows, days: g.days }; }
  return { rows: await rpc<SignupEntry[]>('signup_entries', { p_list: list, p_include_removed: false }), days: [] };
}
/** Adds the people-per-choir counts (and, on several days, choir by day) to the analytics. */
function withChoirs(a: SignupAnalytics, src: { rows: ChoirRow[]; days: { id: string; day: string }[] }, dayIds: string[], areaIds: string[], areaUnset: boolean): SignupAnalytics {
  const inArea = (r: ChoirRow) => (!areaIds.length && !areaUnset) || (r.area_id ? areaIds.includes(r.area_id) : areaUnset);
  const chosen = dayIds.length ? src.days.filter((d) => dayIds.includes(d.id)) : src.days;
  const people = src.rows.filter((r) => r.status !== 'pending' && !r.removed && inArea(r) && (!a.multi_day || chosen.some((d) => r.marks?.[d.id])));
  if (!people.some((r) => r.choir)) return a;
  const NOT = 'Not set';
  const count = (rs: ChoirRow[]) => { const m = new Map<string, number>(); for (const r of rs) { const k = r.choir?.trim() || NOT; m.set(k, (m.get(k) ?? 0) + 1); } return m; };
  const order = (m: Map<string, number>) => [...m].map(([name, n]) => ({ name, n })).sort((x, y) => (x.name === NOT ? 1 : y.name === NOT ? -1 : y.n - x.n || x.name.localeCompare(y.name)));
  const out: SignupAnalytics = { ...a, choirs: order(count(people)) };
  if (a.multi_day && chosen.length > 1) {
    const names = out.choirs!.map((c) => c.name);
    const shown = [...chosen].sort((x, y) => x.day.localeCompare(y.day)).filter((d) => people.some((r) => r.marks?.[d.id]));
    out.choir_days = { choirs: names, days: shown.map((d) => { const m = count(people.filter((r) => r.marks?.[d.id])); return { day: d.day, counts: names.map((n) => m.get(n) ?? 0) }; }) };
  }
  return out;
}

export const api = {
  // lookups
  areas: () => must<Lookup[]>(supabase.from('areas').select('*').order('sort').order('name')),
  titles: () => must<Lookup[]>(supabase.from('titles').select('*').order('sort').order('name')),
  voiceParts: () => must<Lookup[]>(supabase.from('voice_parts').select('*').order('sort').order('name')),
  choirs: () => must<Lookup[]>(supabase.from('choirs').select('*').order('sort').order('name')),
  saveLookup: async (table: 'areas' | 'titles' | 'voice_parts' | 'choirs', row: Partial<Lookup> & { name: string }) => {
    const { id, ...rest } = row;
    const q = id ? supabase.from(table).update(rest).eq('id', id) : supabase.from(table).insert(rest);
    const { error } = await q;
    if (error) throw new Error(error.message.includes('duplicate') ? 'That name already exists.' : error.message);
  },
  deleteLookup: async (table: 'areas' | 'titles' | 'voice_parts' | 'choirs', id: string) => {
    const { error } = await supabase.from(table).delete().eq('id', id);
    if (error) throw new Error(/foreign key|violates/i.test(error.message) ? 'It is in use, so it cannot be deleted. Switch it to inactive instead.' : error.message);
  },

  // accounts & profile
  myAccount: async (uid: string) => (await supabase.from('accounts').select('*').eq('id', uid).maybeSingle()).data as Account | null,
  myPerson: async (pid: string) => (await supabase.from('people').select('*').eq('id', pid).maybeSingle()).data as Person | null,
  saveMyProfile: (p: ProfileInput) => rpc('save_my_profile', profileArgs(p)),
  clearMustSetPassword: () => rpc('clear_must_set_password'),
  districtOptions: () => rpc<DistrictOptionRow[]>('district_options'),
  districtImportPreview: (rows: { area: string; district: string }[]) => rpc<ImportPreviewRow[]>('district_import_preview', { p_rows: rows }),
  districtImportApply: (rows: ImportDecision[]) => rpc<{ batch: string; created: number; assigned: number; spellings: number; skipped: number }>('district_import_apply', { p_rows: rows }),
  districtImportHistory: () => rpc<ImportBatch[]>('district_import_history'),
  districtImportUndo: (id: string) => rpc<{ removed: number; kept: number; areas_taken_back: number }>('district_import_undo', { p_batch: id }),
  districtDeleteEmpty: (id: string) => rpc<void>('district_delete_empty', { p_id: id }),
  suggestDistricts: (q: string) => rpc<{ id: string; name: string }[]>('suggest_districts', { p_q: q }),
  myHistory: () => rpc<HistoryRow[]>('my_history'),

  // attendance
  openLists: () => rpc<OpenList[]>('get_open_lists'),
  markMine: (list: string, token: string, pos?: { lat: number; lng: number; accuracy: number }) =>
    rpc<{ status: string; list_title: string; attendance_id: string }>('mark_my_attendance', {
      p_list: list, p_token: token, p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null, p_accuracy: pos?.accuracy ?? null,
    }),
  markManual: (list: string, person: string) => rpc<{ status: string; attendance_id: string }>('mark_attendance_manual', { p_list: list, p_person: person }),
  undo: (att: string) => rpc('undo_attendance', { p_att: att }),
  removeAtt: (att: string, reason: string) => rpc('remove_attendance', { p_att: att, p_reason: reason }),
  restoreAtt: (att: string) => rpc('restore_attendance', { p_att: att }),
  listPresent: (list: string, includeRemoved = false) => rpc<PresentRow[]>('list_present', { p_list: list, p_include_removed: includeRemoved }),
  qr: (list: string) => rpc<QrPayload>('get_qr_payload', { p_list: list }),

  // people
  searchPeople: (q: string, list: string | null) => rpc<PersonCard[]>('search_people', { p_q: q, p_list: list }),
  createPerson: (p: ProfileInput, force: boolean) =>
    rpc<{ status: 'similar'; matches: PersonCard[] } | { status: 'created'; id: string }>('create_person', { ...profileArgsC(p), p_force: force }),
  updatePerson: (id: string, p: ProfileInput) => rpc('update_person', { p_id: id, ...profileArgsC(p) }),
  archivePerson: (id: string) => rpc('archive_person', { p_id: id }),
  restorePerson: (id: string) => rpc('restore_person', { p_id: id }),
  deletePerson: (id: string) => rpc('delete_person', { p_id: id }),
  mergePeople: (keep: string, merge: string) => rpc('merge_people', { p_keep: keep, p_merge: merge }),
  duplicates: () => rpc<DuplicatePair[]>('people_duplicates'),
  dismissDuplicate: (a: string, b: string) => rpc('dismiss_duplicate', { p_a: a, p_b: b }),
  congregations: () => rpc<DistrictGroup[]>('congregation_overview'),
  suggestCongregations: (q: string) => rpc<{ id: string; name: string }[]>('suggest_congregations', { p_q: q }),
  renameCongregation: (id: string, name: string) => rpc('rename_congregation', { p_id: id, p_name: name }),
  mergeCongregations: (from: string, to: string) => rpc('merge_congregations', { p_from: from, p_to: to }),
  deleteCongregation: (id: string) => rpc('delete_congregation', { p_id: id }),
  allPeople: () => must<Person[]>(supabase.from('people').select('*').order('full_name')),

  // events & lists
  events: () => must<EventRow[]>(supabase.from('events').select('*').order('created_at', { ascending: false })),
  lists: () => must<ListRow[]>(supabase.from('lists').select('*').order('created_at', { ascending: false })),
  createEvent: (name: string) => rpc<string>('create_event', { p_name: name }),
  archiveEvent: (id: string) => rpc('archive_event', { p_id: id }),
  unarchiveEvent: (id: string) => rpc('unarchive_event', { p_id: id }),
  deleteEvent: (id: string, confirm: string) => rpc('delete_event', { p_id: id, p_confirm: confirm }),
  renameEvent: (id: string, name: string) => rpc('rename_event', { p_id: id, p_name: name }),
  saveList: (v: {
    id: string | null; event: string; title: string; allowed: string[]; location: boolean;
    lat: number | null; lng: number | null; radius: number; rotating: boolean; rotation: number;
  }) => rpc<string>('save_list', {
    p_id: v.id, p_event: v.event, p_title: v.title, p_allowed: v.allowed, p_location: v.location,
    p_lat: v.lat, p_lng: v.lng, p_radius: v.radius, p_rotating: v.rotating, p_rotation: v.rotation,
  }),
  openListById: (id: string) => rpc('open_list', { p_id: id }),
  closeList: (id: string) => rpc('close_list', { p_id: id }),
  archiveList: (id: string) => rpc('archive_list', { p_id: id }),
  unarchiveList: (id: string) => rpc('unarchive_list', { p_id: id }),
  deleteList: (id: string, confirm: string) => rpc('delete_list', { p_id: id, p_confirm: confirm }),
  listAttendance: async (list: string, includeRemoved: boolean) => {
    let q = supabase.from('attendance').select('*').eq('list_id', list).order('marked_at', { ascending: false });
    if (!includeRemoved) q = q.eq('removed', false);
    return must<AttendanceRow[]>(q);
  },
  eventAttendance: (listIds: string[]) =>
    must<AttendanceRow[]>(supabase.from('attendance').select('*').in('list_id', listIds).eq('removed', false)),
  breakdown: (event: string) => rpc<Breakdown[]>('event_breakdown', { p_event: event }),

  // accounts admin
  accounts: () => must<Account[]>(supabase.from('accounts').select('*').order('created_at', { ascending: false })),
  setDisabled: (id: string, disabled: boolean) => rpc('set_account_disabled', { p_id: id, p_disabled: disabled }),
  linkAccount: (account: string, person: string) => rpc('link_account_person', { p_account: account, p_person: person }),
  grants: () => must<Grant[]>(supabase.from('reviewer_grants').select('*')),
  grant: (account: string, event: string | null, list: string | null, signup: string | null = null) => rpc('grant_access', { p_account: account, p_event: event, p_list: list, p_signup: signup }),
  changeRole: (id: string, role: string) => rpc<{ from: string; to: string; access_removed: number; scope: string }>('change_role', { p_id: id, p_role: role }),
  setScope: (id: string, scope: 'all' | 'selected') => rpc('set_account_scope', { p_id: id, p_scope: scope }),
  revokeGrant: (id: string) => rpc('revoke_grant', { p_id: id }),
  eventTeam: (event: string) => rpc<TeamMember[]>('event_team', { p_event: event }),
  signupTeam: (signup: string) => rpc<TeamMember[]>('signup_team', { p_signup: signup }),
  accountStatuses: () => rpc<AccountStatus[]>('account_statuses'),
  verifyAccount: (id: string) => fn('verify', id),
  resendInvite: (id: string) => fn('resend', id),
  deleteAccount: async (id: string) => {
    const { data, error } = await supabase.functions.invoke('admin-create-user', { body: { action: 'delete', id } });
    if (error) {
      let msg = error.message;
      try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* keep */ }
      throw new Error(msg);
    }
    if (data?.error) throw new Error(data.error);
    return data as { ok: true };
  },
  grantTracker: (account: string, event: string | null, list: string | null) => rpc('grant_tracker_access', { p_account: account, p_event: event, p_list: list }),
  trackerTeam: (event: string, list: string | null = null) => rpc<TeamMember[]>('tracker_team', { p_event: event, p_list: list }),
  invite: async (v: { email: string; full_name: string; role: string; person_id?: string | null; scope?: 'all' | 'selected' }) => {
    const { data, error } = await supabase.functions.invoke('admin-create-user', { body: v });
    if (error) {
      let msg = error.message;
      try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* keep */ }
      throw new Error(msg);
    }
    if (data?.error) throw new Error(data.error);
    return data as { ok: true };
  },

  // districts / audit / exports
  districts: () => rpc<DistrictGroup[]>('district_overview'),
  renameDistrict: (id: string, name: string) => rpc('rename_district', { p_id: id, p_name: name }),
  mergeDistricts: (from: string, to: string) => rpc('merge_districts', { p_from: from, p_to: to }),
  movePeopleGroup: (kind: GroupKind, people: string[], to: string | null, newName: string | null) =>
    kind === 'title'
      ? rpc<{ moved: number; to_id: string; to_name: string; created: boolean }>('move_people_title', { p_people: people, p_to: to, p_new_name: newName })
      : rpc<{ moved: number; to_id: string; to_name: string; created: boolean }>('move_people_group', { p_kind: kind, p_people: people, p_to: to, p_new_name: newName }),
  peopleMoves: (kind: GroupKind) => (kind === 'title' ? rpc<unknown[]>('title_moves_list') : rpc<unknown[]>('people_moves_list', { p_kind: kind })),
  undoPeopleMove: (id: string, kind: GroupKind = 'district') =>
    rpc<{ people: number; skipped: number }>(kind === 'title' ? 'undo_title_move' : 'undo_people_move', { p_id: id }),
  groupMerges: (kind: GroupKind) => (kind === 'title' ? rpc<GroupMerge[]>('title_merges_list') : rpc<GroupMerge[]>('group_merges_list', { p_kind: kind })),
  undoGroupMerge: (id: string, kind: GroupKind = 'district') =>
    rpc<{ people: number; entries: number }>(kind === 'title' ? 'undo_title_merge' : 'undo_group_merge', { p_id: id }),
  // structure tree (Apostle Area > District > Congregation)
  structureTree: () => rpc<StructureTree>('structure_tree'),
  structureSuggestions: () => rpc<StructSuggestion[]>('structure_suggestions'),
  structureSetParent: (kind: 'district' | 'congregation', child: string, parent: string | null, source: 'manual' | 'suggestion' = 'manual') =>
    rpc<{ changed: boolean; mismatch: number; parent_name: string | null }>('structure_set_parent', { p_kind: kind, p_child: child, p_parent: parent, p_source: source }),
  structureLeave: (kind: 'district' | 'congregation', child: string) => rpc<void>('structure_leave', { p_kind: kind, p_child: child }),
  structureHistory: () => rpc<StructHistory[]>('structure_history'),
  undoStructureMove: (id: string) => rpc('undo_structure_move', { p_id: id }),
  structureMismatches: () => rpc<StructMismatch[]>('structure_mismatches'),
  structureAlign: (kind: 'district' | 'congregation', child: string) => rpc<{ updated: number }>('structure_align', { p_kind: kind, p_child: child }),
  undoStructureAlign: (id: string) => rpc<{ people: number; skipped: number }>('undo_structure_align', { p_id: id }),
  structureLinks: () => rpc<StructureLinks>('structure_links'),
  // titles people wrote in their own words (grouped like districts)
  titleGroups: () => rpc<DistrictGroup[]>('title_groups_list'),
  renameTitleGroup: (id: string, name: string) => rpc('rename_title_group', { p_id: id, p_name: name }),
  mergeTitleGroups: (from: string, to: string) => rpc('merge_title_groups', { p_from: from, p_to: to }),
  districtSplitPeople: (group: string, name: string) => rpc<SplitPerson[]>('district_split_people', { p_group: group, p_name: name }),
  splitDistrict: (from: string, name: string, variants: string[], people: string[]) =>
    rpc<{ name: string; people: number; entries: number; spellings: number }>('split_district', { p_from: from, p_name: name, p_variants: variants, p_people: people }),
  auditSearch: (f: AuditFilter) => rpc<AuditRow[]>('audit_search', { p_q: f.q || null, p_action: f.action || null, p_from: f.from || null, p_to: f.to || null, p_limit: f.limit ?? 300 }),
  recentActions: (before?: string) => rpc<RecentAction[]>('my_recent_actions', { p_limit: 40, p_before: before ?? null }),
  undoAction: (id: string) => rpc('undo_action', { p_id: id }),
  trackerSync: (ops: unknown[]) => rpc<SyncResult[]>('tracker_sync_marks', { p_ops: ops }),
  attendanceSync: (ops: unknown[]) => rpc<SyncResult[]>('attendance_sync', { p_ops: ops }),
  lateMarks: (status = 'pending') => rpc<LateMark[]>('late_marks_list', { p_status: status }),
  decideLate: (id: string, approve: boolean) => rpc('decide_late_mark', { p_id: id, p_approve: approve }),
  personHistory: (id: string) => rpc<PersonHistory>('person_history', { p_person: id }),
  audit: (limit = 300) => must<AuditRow[]>(supabase.from('audit_log').select('*').order('at', { ascending: false }).limit(limit)),
  logExport: (scope: 'list' | 'event' | 'signup' | 'tracker_event' | 'tracker_list', target: string, format: string, details: Record<string, unknown> = {}) =>
    rpc('log_export', { p_scope: scope, p_target: target, p_format: format, p_details: details }),

  // trackers
  trackerOverview: () => rpc<TrackerEvent[]>('tracker_overview'),
  trackerEvent: (id: string) => rpc<TrackerEvent>('tracker_event_get', { p_event: id }),
  trackerCreateEvent: (name: string) => rpc<string>('tracker_create_event', { p_name: name }),
  trackerRenameEvent: (id: string, name: string) => rpc('tracker_rename_event', { p_id: id, p_name: name }),
  trackerArchive: (id: string, archived: boolean) => rpc('tracker_set_archived', { p_id: id, p_archived: archived }),
  trackerDeleteEvent: (id: string, confirm: string) => rpc('tracker_delete_event', { p_id: id, p_confirm: confirm }),
  trackerSaveList: (id: string | null, event: string, title: string, expected: number | null) =>
    rpc<string>('tracker_save_list', { p_id: id, p_event: event, p_title: title, p_expected: expected }),
  trackerDeleteList: (id: string, confirm: string) => rpc('tracker_delete_list', { p_id: id, p_confirm: confirm }),
  trackerGrid: (list: string) => rpc<TrackerGrid>('tracker_grid', { p_list: list }),
  trackerAddDate: (list: string, date: string, title: string, all: boolean) =>
    rpc<{ added: number }>('tracker_add_date', { p_list: list, p_date: date, p_title: title || null, p_all: all }),
  trackerUpdateDate: (id: string, date: string, title: string) => rpc('tracker_update_date', { p_date: id, p_on: date, p_title: title || null }),
  trackerRemoveDate: (id: string) => rpc('tracker_remove_date', { p_date: id }),
  trackerSetDateOpen: (id: string, open: boolean) => rpc<{ open: boolean }>('tracker_set_date_open', { p_date: id, p_open: open }),
  trackerRestoreDate: (id: string) => rpc('tracker_restore_date', { p_date: id }),
  trackerMark: (entry: string, date: string, on: boolean) => rpc('tracker_set_mark', { p_entry: entry, p_date: date, p_on: on, p_at: null }),
  trackerSearch: (list: string, q: string) => rpc<TrackerCard[]>('tracker_search_people', { p_list: list, p_q: q }),
  trackerAddEntry: (list: string, person: string, dates: string[]) =>
    rpc<{ status: 'added' | 'already' | 'restored'; entry_id: string }>('tracker_add_entry', { p_list: list, p_person: person, p_dates: dates }),
  trackerCreatePerson: (list: string, p: TrackerPersonInput, dates: string[], force: boolean) =>
    rpc<{ status: 'created'; entry_id: string; person_id: string } | { status: 'similar'; matches: TrackerCard[] }>('tracker_create_person', {
      p_list: list, p_name: p.name, p_title_id: p.title_id, p_title_specify: p.title_specify || null, p_area_id: p.area_id,
      p_voice_part_id: p.voice_part_id, p_district: p.district || null, p_congregation: p.congregation || null,
      p_contact: p.contact || null, p_dates: dates, p_force: force,
    }),
  trackerSetTitle: (person: string, title: string | null, specify: string) => rpc('tracker_set_title', { p_person: person, p_title_id: title, p_specify: specify || null }),
  trackerRemoveEntry: (id: string) => rpc('tracker_remove_entry', { p_entry: id }),
  trackerRestoreEntry: (id: string) => rpc('tracker_restore_entry', { p_entry: id }),
  trackerAnalytics: (event: string, list: string | null, date: string | null) =>
    rpc<TrackerAnalytics>('tracker_analytics', { p_event: event, p_list: list, p_date: date }),
  trackerImport: (event: string | null, list: string | null, rows: ImportRowIn[], date: string | null, dateTitle: string, map: ImportMap, commit: boolean) =>
    rpc<ImportResult>('tracker_import', { p_event: event, p_list: list, p_rows: rows, p_date: date, p_date_title: dateTitle || null, p_map: map, p_commit: commit }),

  // sign-up lists
  signupLists: () => rpc<SignupListRow[]>('signup_lists_overview'),
  signupGet: (id: string) => rpc<SignupDetailInfo>('signup_get', { p_id: id }),
  signupSave: (v: {
    id: string | null; title: string; voices: string[]; areas: string[]; location: boolean;
    lat: number | null; lng: number | null; radius: number; rotating: boolean; rotation: number; multiDay?: boolean; firstDay?: string | null;
  }) => rpc<string>('signup_save', {
    p_id: v.id, p_title: v.title, p_voices: v.voices, p_areas: v.areas, p_location: v.location,
    p_lat: v.lat, p_lng: v.lng, p_radius: v.radius, p_rotating: v.rotating, p_rotation: v.rotation,
    p_multi_day: v.multiDay ?? false, p_first_day: v.firstDay ?? null,
  }),
  signupQr: (id: string) => rpc<SignupQrPayload>('signup_qr_payload', { p_id: id }),
  signupSetOpen: (id: string, open: boolean) => rpc('signup_set_open', { p_id: id, p_open: open }),
  signupNewLink: (id: string) => rpc<string>('signup_new_link', { p_id: id }),
  signupDelete: (id: string, confirm: string) => rpc('signup_delete', { p_id: id, p_confirm: confirm }),
  signupEntries: (list: string, includeRemoved: boolean) =>
    rpc<SignupEntry[]>('signup_entries', { p_list: list, p_include_removed: includeRemoved }),
  signupPaste: (list: string, rows: PasteRowIn[], commit: boolean) =>
    rpc<PasteResult>('signup_paste', { p_list: list, p_rows: rows, p_commit: commit }),
  signupUpdate: (id: string, p: ProfileInput, force: boolean) =>
    rpc<{ status: 'saved' | 'similar' | 'already'; matches?: SignupMatch[]; person_updated?: boolean }>('signup_edit_entry', { p_id: id, ...profileArgs(p), p_force: force, ...(p.choir_id !== undefined ? { p_choir: p.choir_id, p_choir_set: true } : {}) }),
  signupSetChoirs: (id: string, choirs: string[]) => rpc('signup_set_choirs', { p_id: id, p_choirs: choirs }),
  signupRemove: (id: string, reason: string) => rpc('signup_remove_entry', { p_id: id, p_reason: reason }),
  signupDeleteEntry: (id: string) => rpc('signup_delete_entry', { p_id: id }),
  signupRestore: (id: string) => rpc('signup_restore_entry', { p_id: id }),
  signupToPerson: (id: string, force: boolean) =>
    rpc<{ status: 'similar'; matches: PersonCard[] } | { status: 'created'; id: string }>('signup_to_person', { p_entry: id, p_force: force }),
  signupMergeInto: (entry: string, person: string) => rpc('signup_merge_into', { p_entry: entry, p_person: person }),

  // staff add a person to a sign-up list
  signupSearchPeople: (list: string, q: string) => rpc<SignupPersonHit[]>('signup_search_people', { p_list: list, p_q: q }),
  signupAddPerson: (list: string, person: string | null, p: ProfileInput | null, force: boolean, day: string | null) =>
    rpc<SignupAddResult>('signup_add_person', {
      p_list: list, p_person: person,
      p_title_id: p?.title_id ?? null, p_title_specify: p?.title_specify || null, p_full_name: p?.full_name ?? null,
      p_area_id: p?.area_id ?? null, p_voice_part_id: p?.voice_part_id ?? null, p_district: p?.district ?? null,
      p_contact: p?.contact || null, p_congregation: p?.congregation || null, p_force: force, p_day: day,
      ...(p?.choir_id ? { p_choir: p.choir_id } : {}),
    }),

  // multi-day sign-ups
  roleDashboard: (event: string | null) => rpc<RoleDash>('role_dashboard', { p_event: event }),
  adminDashboard: (event: string | null) => rpc<AdminDash>('admin_dashboard', { p_event: event }),
  /** days: the days to look at (null or empty = all); areaIds and areaUnset pick areas (none = every area). */
  signupAnalytics: async (list: string, days: string[] | null, areaIds: string[] = [], areaUnset = false): Promise<SignupAnalytics> => {
    const a = await rpc<SignupAnalytics>('signup_analytics', { p_list: list, p_days: days?.length ? days : null, p_areas: areaIds.length ? areaIds : null, p_area_unset: areaUnset });
    // The choir figures come from the same people as the names tables, so they always agree with them. Never blocks the rest.
    try { return withChoirs(a, await choirSource(a.multi_day, list), days ?? [], areaIds, areaUnset); } catch { return a; }
  },
  backupTable: (name: string) => rpc<Record<string, unknown>[]>('backup_table', { p_name: name }),
  logBackup: (rows: number, tables: number, details: Record<string, unknown> = {}) => rpc<{ id: string; made_at: string }>('log_backup', { p_rows: rows, p_tables: tables, p_details: details }),
  lastBackup: () => rpc<{ made_at: string; by: string | null; rows: number; tables: number } | null>('last_backup'),
  logPeopleExport: (format: string, details: Record<string, unknown> = {}) => rpc('log_people_export', { p_format: format, p_details: details }),
  signupGrid: (list: string) => rpc<SignupGrid>('signup_grid', { p_list: list }),
  signupDayAdd: (list: string, day: string) => rpc<string>('signup_day_add', { p_list: list, p_day: day }),
  signupDayOpen: (day: string, open: boolean) => rpc('signup_day_set_open', { p_day: day, p_open: open }),
  signupDayRemove: (day: string) => rpc('signup_day_remove', { p_day: day }),
  signupMark: (entry: string, day: string, present: boolean) => rpc('signup_mark', { p_entry: entry, p_day: day, p_present: present }),
  signupReviewList: (list: string) => rpc<ReviewItem[]>('signup_review_list', { p_list: list }),
  signupReviewResolve: (entry: string, action: 'same' | 'different', pick: ReviewPick = {}) =>
    rpc('signup_review_resolve', { p_entry: entry, p_action: action, p_pick: pick }),
};
