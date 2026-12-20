export type Role = 'admin' | 'manager' | 'list_manager' | 'reviewer' | 'registrar' | 'member';

export interface Account {
  id: string; email: string | null; full_name: string | null; role: Role;
  person_id: string | null; must_set_password: boolean; disabled: boolean; created_at: string;
  phone?: string | null;
  access_scope: 'all' | 'selected';   // registrars and reviewers: everything, or only what was granted
}
export interface AccountStatus { id: string; verified_at: string | null; last_sign_in_at: string | null; invited_at: string | null }
export type AccountState = 'pending' | 'setup' | 'active' | 'disabled';
export interface Lookup { id: string; name: string; sort: number; active: boolean; needs_specify?: boolean }
export interface Person {
  choir_id?: string | null;
  id: string; title_id: string | null; title_specify: string | null; full_name: string;
  area_id: string | null; district_group_id: string | null; congregation_group_id: string | null; voice_part_id: string | null;
  contact: string | null; archived: boolean; created_at: string; merged_into: string | null; from_signup?: boolean;
}
export interface EventRow { id: string; name: string; created_at: string; archived_at: string | null }
export interface ListRow {
  id: string; event_id: string; title: string; status: 'draft' | 'open' | 'closed' | 'archived';
  allowed_area_ids: string[]; location_check: boolean; venue_lat: number | null; venue_lng: number | null;
  radius_m: number; rotating_qr: boolean; rotation_seconds: number;
  opened_at: string | null; closed_at: string | null; archived_at: string | null; created_at: string;
}
export interface Snapshot {
  person_id: string; title: string | null; title_specify: string | null; full_name: string;
  display_name: string; area_id: string | null; area: string | null; district: string | null;
  voice_part_id: string | null; voice_part: string | null; contact: string | null;
}
export interface AttendanceRow {
  id: string; list_id: string; person_id: string; method: 'self' | 'registrar' | 'admin';
  marked_by_name: string | null; marked_at: string; snapshot: Snapshot;
  removed: boolean; removed_at: string | null; removed_reason: string | null;
}
export interface OpenList {
  id: string; title: string; event_name: string; location_check: boolean; rotating_qr: boolean;
  radius_m: number; allowed_area_ids: string[]; present_count: number | null; opened_at: string;
}
export interface PersonCard {
  id: string; display_name: string; area: string | null; district: string | null;
  has_account: boolean; present: boolean; was_removed: boolean;
}
export interface PresentRow {
  att_id: string; person_id: string; display_name: string; area: string | null; district: string | null;
  voice_part: string | null; marked_at: string; method: string; marked_by: string | null;
  marked_by_name: string | null; removed: boolean; removed_reason: string | null;
}
export interface QrPayload {
  mode: 'rotating' | 'static'; token: string; list_id: string; title: string;
  seconds_left?: number; rotation_seconds?: number;
}
export interface Breakdown {
  list_id: string; title: string; status: string; opened_at: string | null; total: number;
  areas: Record<string, number>; voices: Record<string, number>; districts: Record<string, number>;
}
export interface Grant { id: string; account_id: string; event_id: string | null; list_id: string | null; signup_list_id: string | null; tracker_event_id: string | null; tracker_list_id: string | null; created_at: string }
export interface AuditRow {
  id: number; at: string; actor_id: string | null; actor_name: string | null; action: string;
  target_type: string | null; target_id: string | null; details: Record<string, unknown>;
}
export interface DistrictGroup { id: string; name: string; people: number; variants: string[]; entries?: number }
export interface HistoryRow { id: string; list_id: string; list_title: string; event_name: string; marked_at: string }
export interface ProfileInput {
  title_id: string | null; title_specify: string; full_name: string; area_id: string | null;
  voice_part_id: string | null; district: string; contact: string; congregation?: string;
  /** Only used where a sign-up list asks for a choir. */
  choir_id?: string | null;
}

// ---- Sign-up lists ----
export interface SignupListRow {
  id: string; title: string; status: 'open' | 'closed'; opened_at: string | null; created_at: string; entries: number;
}
export interface SignupDetailInfo {
  id: string; title: string; status: 'open' | 'closed'; code: string;
  voice_part_ids: string[]; allowed_area_ids: string[]; location_check: boolean;
  venue_lat: number | null; venue_lng: number | null; radius_m: number; opened_at: string | null; entries: number;
  rotating_qr: boolean; rotation_seconds: number;
  /** The choirs this list asks for. Empty: the list does not ask for a choir. */
  choir_ids?: string[];
  /** Set to "Track across several days": people are matched across dates (see the sign-up grid). */
  multi_day: boolean;
}
export interface SignupQrPayload { code: string; seconds_left: number; rotation_seconds: number; title: string; entries: number }
export interface SignupEntry {
  id: string; display_name: string; title_id: string | null; title_specify: string | null; full_name: string;
  area_id: string | null; area: string | null; district: string | null;
  voice_part_id: string | null; voice_part: string | null; contact: string | null; choir_id?: string | null; choir?: string | null;
  source: 'public' | 'staff' | 'paste'; added_by_name: string | null; forced: boolean; created_at: string;
  removed: boolean; removed_reason: string | null; person_id: string | null; person_name: string | null; can_edit: boolean;
}
export interface SignupMatch { id: string; name: string; full_name: string; exact: boolean; same_district: boolean }
export interface PasteRowIn {
  title_id: string | null; title_specify: string; name: string; area_id: string | null;
  district: string; voice_part_id: string | null; contact: string; force: boolean;
}
export interface PasteResult {
  rows: { idx: number; status: 'new' | 'similar' | 'already' | 'invalid' | 'added' | 'skipped'; message: string | null }[];
  new: number; added: number; similar: number; already: number; invalid: number;
}
export interface JoinInfo {
  title: string; open: boolean; location_check: boolean;
  /** Only for rotating lists: lets the visitor take a few minutes to fill the form. */
  ticket?: string | null;
  titles: { id: string; name: string; needs_specify: boolean }[];
  areas: { id: string; name: string }[];
  voices: { id: string; name: string }[];
}
export type JoinResult =
  | { status: 'created' | 'already' | 'pending'; title: string; day?: string }
  | { status: 'similar'; match: string };

/** Someone who works on an event or sign-up list: its managers first, then the registrars and reviewers given it. */
export interface TeamMember { grant_id: string; account_id: string; name: string; email: string | null; role: Role; disabled: boolean; level?: 'event' | 'list'; list_id?: string | null; list_title?: string | null }

// ---- Trackers ----
export interface TrackerListSummary {
  id: string; title: string; expected: number | null; people: number; dates: number; last_date: string | null; present_last: number;
}
export interface TrackerEvent {
  id: string; name: string; archived_at: string | null; created_at: string; can_edit: boolean; lists: TrackerListSummary[];
}
export interface TrackerDate { id: string; on_date: string; title: string | null; removed: boolean; open: boolean; started?: boolean }
export interface TrackerRow {
  entry_id: string; person_id: string; name: string; title_id: string | null; title: string | null; title_specify: string | null;
  contact: string | null; voice: string | null; area: string | null; district: string | null; congregation: string | null;
  removed: boolean; marks: string[];
}
export interface TrackerGrid {
  list: { id: string; title: string; expected: number | null; event_id: string; event_name: string; archived: boolean };
  perms: { mark: boolean; manage: boolean; contact: boolean; override?: boolean };
  dates: TrackerDate[];
  rows: TrackerRow[];
}
export interface TrackerCard {
  id: string; name: string; title: string | null; title_specify: string | null; voice: string | null; area: string | null;
  district: string | null; congregation: string | null; entry_id: string | null; in_list: boolean; was_removed: boolean;
}
export interface TrackerPersonInput {
  name: string; title_id: string | null; title_specify: string; area_id: string | null; voice_part_id: string | null;
  district: string; congregation: string; contact: string;
}
export interface TrackerAnalytics {
  event: { id: string; name: string }; date: string | null;
  lists: { id: string; title: string; expected: number | null; people: number; present: number; dates: number; every_date: number; never: number }[];
  dates: { on_date: string; title: string | null; lists: number }[];
  trend: { list_id: string; on_date: string; present: number }[];
  voices: { list_id: string; name: string; n: number }[];
  titles: { name: string; n: number }[];
  districts: { list_id: string; name: string; n: number }[];
  congregations: { name: string; n: number }[];
  timeline: { hour: number; n: number }[];
}
export interface ImportRowIn {
  name: string; phone?: string; voice?: string; area?: string; district?: string; congregation?: string; title?: string; at?: string;
}
export interface ImportResult {
  committed: boolean;
  rows: { idx: number; name?: string; status: string; message?: string; list_id?: string }[];
  counts: { rows: number; new_people: number; existing_people: number; added_to_list: number; already_on_list: number; skipped: number; bad_phone: number; ticked: number };
  per_list: Record<string, unknown> | unknown[];
  unmapped_voices: string[];
  new_districts: { id: string; name: string; variant: string | null; people: number; suggest: { id: string; name: string } | null }[];
  new_congregations: { id: string; name: string; variant: string | null; people: number; suggest: { id: string; name: string } | null }[];
  possible_duplicates: { idx: number; name: string; contact: string; matches: { name: string; contact: string | null }[] }[];
}
export interface ImportMap { voice?: Record<string, string>; district?: Record<string, string>; congregation?: Record<string, string> }
export interface DuplicateSide {
  person_id: string; title: string | null; title_specify: string | null; full_name: string; display_name: string;
  area: string | null; district: string | null; congregation: string | null; voice_part: string | null; contact: string | null; has_account: boolean;
}
export interface DuplicatePair { a: DuplicateSide; b: DuplicateSide; same_contact: boolean; similarity: number }

export interface RecentAction { id: string; at: string; kind: string; label: string; undone: boolean; can_undo: boolean }
export interface LateMark {
  id: string; status: 'pending' | 'approved' | 'rejected'; at: string; submitted_at: string; submitted_by: string | null;
  person: string; person_id: string; list_id: string; list: string; event: string; opened_at: string | null; closed_at: string | null; list_status: string;
}
export type SyncStatus = 'ok' | 'marked' | 'already' | 'duplicate' | 'needs_approval' | 'was_removed' | 'error';
export interface SyncResult { i: number; status: SyncStatus; message?: string }
export interface PersonHistory {
  person: Record<string, unknown>;
  attendance: { id: string; event: string; list: string; marked_at: string; method: string; removed: boolean }[];
  trackers: { event: string; list: string; removed: boolean; dates: number; ticks: number; marks: { on_date: string; title: string | null; marked_at: string }[] }[];
}
export interface AuditFilter { q?: string; action?: string; from?: string; to?: string; limit?: number }

// ---- Staff "Add person" on a sign-up list ----
export interface SignupPersonHit extends PersonCard { on_list: boolean; why?: string }
export type SignupAddResult =
  | { status: 'similar'; matches: SignupPersonHit[] }
  | { status: 'already'; person_id: string; entry_id: string }
  | { status: 'added'; person_id: string; entry_id: string; created: boolean };

// ---- Multi-day sign-ups ----
export interface SignupDay { id: string; day: string; is_open: boolean; present: number; pending: number }
export interface SignupGridRow {
  id: string; display_name: string; full_name: string; area: string | null; district: string | null; voice_part: string | null;
  contact: string | null; choir_id?: string | null; choir?: string | null; person_id: string | null; status: 'new' | 'matched' | 'pending' | 'separate';
  source: 'public' | 'staff' | 'paste'; created_at: string;
  title_id: string | null; title_specify: string | null; area_id: string | null; voice_part_id: string | null;
  /** day id -> the time they were marked */
  marks: Record<string, string>;
}
export interface SignupGrid { days: SignupDay[]; rows: SignupGridRow[] }
export interface ReviewCard {
  id: string; display_name: string; full_name: string; title_id: string | null; title_specify: string | null;
  area_id: string | null; area: string | null; district_group_id: string | null; district: string | null;
  voice_part_id: string | null; voice_part: string | null; contact: string | null; person_id: string | null;
  choir_id?: string | null; choir?: string | null;
  created_at: string; days: string[];
}
export interface ReviewItem { entry: ReviewCard; existing: ReviewCard | null; reason: string }
export type PickKey = 'name' | 'title' | 'contact' | 'area' | 'district' | 'voice' | 'choir';
/** Per field: keep the earlier sign-up, the newer one, or what was typed in (name, phone and district only). */
export type ReviewPick = Partial<Record<PickKey, 'existing' | 'pending' | 'custom'>> & { values?: Partial<Record<'name' | 'contact' | 'district', string>> };

/** Everything the admin dashboard shows, from one database call. */
export interface AdminDash {
  event_id: string | null;
  events: { id: string; name: string }[];
  strip: { present_now: number; signed_today: number; signed_yesterday: number; people: number; with_accounts: number; attention: number; attention_kinds: number };
  open_lists: { id: string; title: string; event_id: string; event_name: string; opened_at: string; present: number; location_check: boolean; radius_m: number;
    rotating_qr: boolean; rotation_seconds: number; areas: string; curve: number[] }[];
  open_signups: { id: string; title: string; multi_day: boolean; day: string | null; people: number; today: number; pending: number }[];
  open_trackers: { id: string; event_id: string; title: string; event_name: string; date: string; ticks: number; expected: number | null; people: number }[];
  attention: { key: 'review' | 'duplicates' | 'late' | 'long_open'; count: number; label: string; detail: string | null; hours?: number }[];
  event_lists: { id: string; title: string; status: string; total: number }[];
  focus: { id: string; title: string; areas: { name: string; n: number }[] } | null;
  signup_focus: { id: string; title: string; multi_day: boolean; voices: { name: string; n: number }[] } | null;
  recent: AuditRow[];
}

/** The home screen data for event managers, list managers, registrars and reviewers. Every figure is limited to what that person may see. */
export interface RoleDash {
  role: 'manager' | 'list_manager' | 'registrar' | 'reviewer';
  event_id: string | null;
  events: { id: string; name: string }[];
  strip: { present_now: number; lists_open: number; lists_total: number; signed_today: number; signed_yesterday: number; arrived_hour: number;
    marked_today: number; mine_today: number; attention: number; attention_kinds: number };
  open_lists: (AdminDash['open_lists'][number] & { mine: number })[];
  arrivals: { name: string; area: string | null; at: string }[];
  mine_recent: { id: string; name: string; list: string; at: string }[];
  open_signups: AdminDash['open_signups'];
  open_trackers: AdminDash['open_trackers'];
  tracker_progress: { id: string; event_id: string; title: string; expected: number | null; people: number; dates: { date: string; ticks: number }[] } | null;
  attention: AdminDash['attention'];
  my_lists: { id: string; title: string; status: string; event_name: string; total: number }[];
  event_lists: AdminDash['event_lists'];
  event_stats: { total: number; highest: number; held: number; average: number; people: number; highest_title: string | null };
  focus: { id: string; title: string; areas: { name: string; n: number }[]; voices: { name: string; n: number }[] } | null;
  signup_focus: AdminDash['signup_focus'];
}

/** A district or congregation merge that can be undone. */
export interface GroupMerge {
  id: string; from_name: string; to_name: string; merged_at: string; by: string | null;
  people: number; entries: number; variants: string[]; target_exists: boolean; name_free: boolean;
}
export interface SplitPerson { id: string; name: string; contact: string | null; hint: boolean; area?: string | null; voice?: string | null }

// ---- Structure: Apostle Area > District > Congregation ----
export interface StructCong { id: string; name: string; people: number; mismatch: number }
export interface StructDistrict extends StructCong { congregations: StructCong[] }
export interface StructArea { id: string; name: string; people: number; mismatch: number; districts: StructDistrict[] }
export interface StructureTree { areas: StructArea[]; unassigned_districts: StructDistrict[]; unassigned_congregations: StructCong[] }
export interface StructSuggestion {
  kind: 'district' | 'congregation'; id: string; name: string; people: number; counted: number;
  candidates: { id: string; name: string; n: number }[];
}
export interface StructMismatch {
  kind: 'district' | 'congregation'; id: string; name: string; parent_name: string; field: 'area' | 'district';
  count: number; sample: { name: string; now: string }[];
}
export type StructHistory =
  | { type: 'move'; id: string; kind: 'district' | 'congregation'; child_name: string; from_name: string | null; to_name: string | null; source: 'manual' | 'suggestion'; at: string; by: string | null; can_undo: boolean }
  | { type: 'align'; id: string; kind: 'district' | 'congregation'; child_name: string; to_name: string; field: 'area' | 'district'; people: number; at: string; by: string | null; can_undo: boolean };
export interface StructureLinks { districts: Record<string, string>; congregations: Record<string, string> }

/** A district that has an Apostle Area, as offered in the dropdowns. */
export interface DistrictOptionRow { id: string; name: string; area_id: string; area: string }
export type ImportStatus = 'same' | 'unassigned' | 'other_area' | 'near' | 'new' | 'duplicate' | 'unknown_area' | 'invalid';
export interface ImportPreviewRow {
  i: number; area: string; area_id?: string; district: string; status: ImportStatus;
  group_id?: string; group_name?: string; group_area?: string | null; score?: number;
}
export interface ImportDecision { area: string; district: string; action: 'create' | 'assign' | 'variant'; target?: string }
export interface ImportBatch { id: string; made_at: string; by: string | null; created: number; assigned: number; spellings: number; undone: boolean }
