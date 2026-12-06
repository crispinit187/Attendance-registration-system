/** Choosing areas for an export or for the analytics. An empty choice means every area; "Not set" means no area was given. */
import { NOT_SET } from './entryFilter';

export const areaPass = (area: string | null | undefined, sel: string[]): boolean =>
  !sel.length || (area?.trim() ? sel.includes(area.trim()) : sel.includes(NOT_SET));

export function areaIds(sel: string[], areas: { id: string; name: string }[]): { ids: string[]; unset: boolean } {
  return {
    ids: sel.filter((n) => n !== NOT_SET).map((n) => areas.find((a) => a.name === n)?.id).filter((x): x is string => !!x),
    unset: sel.includes(NOT_SET),
  };
}

export const areaWords = (sel: string[]): string => sel.map((x) => (x === NOT_SET ? 'Not set' : x)).join(', ');
export const areaText = (sel: string[]): string => (sel.length ? `Areas: ${areaWords(sel)}` : '');
