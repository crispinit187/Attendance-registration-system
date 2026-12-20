/**
 * Search and filters for lists of sign-up entries (single-day entries and the multi-day grid).
 * The search looks in every field; each filter can pick a value or "Not set" (the field was left empty).
 */
import { matchesAll } from './search';

export const NOT_SET = '__not_set__';
export type FilterKey = 'title' | 'area' | 'district' | 'voice' | 'choir';
export interface Filt { q: string; title: string; area: string; district: string; voice: string; choir: string }
export const emptyFilt: Filt = { q: '', title: '', area: '', district: '', voice: '', choir: '' };
export const filtActive = (f: Filt) => Object.values(f).some(Boolean);

export interface EntryLike {
  display_name: string; title_id: string | null; title_specify: string | null;
  area: string | null; district: string | null; voice_part: string | null; contact: string | null; choir?: string | null;
}
const KEYS: FilterKey[] = ['title', 'area', 'district', 'voice', 'choir'];

export const titleOf = (r: Pick<EntryLike, 'title_id' | 'title_specify'>, names: Map<string, string>): string =>
  r.title_id ? (r.title_specify?.trim() || names.get(r.title_id) || '') : '';

export function valueOf(r: EntryLike, k: FilterKey, names: Map<string, string>): string {
  const v = k === 'title' ? titleOf(r, names) : k === 'area' ? r.area : k === 'district' ? r.district : k === 'choir' ? r.choir : r.voice_part;
  return (v ?? '').trim();
}

/** True when the entry passes the search box and every filter. Contact numbers are searched only when the viewer may see them. */
export function entryPasses(r: EntryLike, f: Filt, names: Map<string, string>, withContact: boolean): boolean {
  for (const k of KEYS) {
    const want = f[k];
    if (!want) continue;
    const have = valueOf(r, k, names);
    if (want === NOT_SET ? have !== '' : have !== want) return false;
  }
  return matchesAll(f.q, [r.display_name, titleOf(r, names), r.area, r.district, r.voice_part, r.choir, withContact && r.contact]);
}

/** The values to offer in each dropdown: what the rows actually hold, sorted. */
export function entryOptions(rows: EntryLike[], names: Map<string, string>): Record<FilterKey, string[]> {
  const out = {} as Record<FilterKey, string[]>;
  for (const k of KEYS) out[k] = [...new Set(rows.map((r) => valueOf(r, k, names)).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return out;
}
