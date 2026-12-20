import type { Lookup } from './types';

/**
 * The name as shown in narrow columns: the title is cut to the word that matters. A title that needs a
 * word ("Minister" and then "Priest") shows only that word; other titles show as they are.
 */
export function shortName(row: { title_id: string | null; title_specify?: string | null; full_name: string }, titles: Lookup[]): string {
  const t = row.title_id ? titles.find((x) => x.id === row.title_id) : undefined;
  const word = row.title_specify?.trim();
  const lead = t ? (t.needs_specify && word ? word : t.name) : (word ?? '');
  return `${lead} ${row.full_name}`.trim();
}
