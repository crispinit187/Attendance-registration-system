/**
 * Search used on the People, Districts and Congregations pages. Every word typed must be found somewhere in the
 * fields given (any order). Phone numbers match however they are written: "0977 111" finds "+260 977 111 222".
 */
const digits = (s: string) => s.replace(/\D/g, '');

export function matchesAll(query: string, fields: (string | null | undefined | false)[]): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fields.filter((f): f is string => !!f).map((f) => f.toLowerCase());
  const joined = hay.join(' | ');
  const hayDigits = hay.map(digits).filter((d) => d.length >= 3);
  return words.every((w) => {
    if (joined.includes(w)) return true;
    if (/^[\d+()-]+$/.test(w)) {
      const d = digits(w).replace(/^0+/, '');
      return d.length >= 3 && hayDigits.some((h) => h.includes(d));
    }
    return false;
  });
}
