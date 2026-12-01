/** Calendar days as local YYYY-MM-DD strings. */

export function localDay(t = Date.now()): string {
  const d = new Date(t);
  const two = (v: number) => v.toString().padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

const parse = (s: string) => s.split('-').map(Number) as [number, number, number];

/** Days from a to b (b − a). */
export function daysBetween(a: string, b: string): number {
  const [ya, ma, da] = parse(a);
  const [yb, mb, db] = parse(b);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86_400_000);
}

export function shiftDay(day: string, by: number): string {
  const [y, m, d] = parse(day);
  return localDay(new Date(y, m - 1, d + by, 12).getTime());
}

/** A day's name: "W" (short) or "Wednesday, 26 Nov" (long). */
export function dayName(day: string, style: 'short' | 'long'): string {
  const [y, m, d] = parse(day);
  return new Intl.DateTimeFormat('en-IN', style === 'short' ? { weekday: 'narrow' } : { weekday: 'long', day: 'numeric', month: 'short' }).format(new Date(y, m - 1, d, 12));
}

/** Consecutive active days ending today, or yesterday if today has nothing yet. */
export function streak(active: Set<string>, today = localDay()): number {
  let n = 0;
  let cur = active.has(today) ? today : shiftDay(today, -1);
  while (active.has(cur)) {
    n++;
    cur = shiftDay(cur, -1);
  }
  return n;
}
