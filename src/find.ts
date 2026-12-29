/** Period, search and description suggestions. Everything here only reads. */
import { formatDate, partsOf, toSerial } from './format';
import type { Entry } from './book';

/** Both ends count. null means open: no start, or no end. */
export type Period = { name: 'month' | 'lastMonth' | 'year' | 'custom'; from: number | null; to: number | null };

export function period(name: 'month' | 'lastMonth' | 'year', today: number): Period {
  const { y, m } = partsOf(today);
  // toSerial accepts month 0 and 13, and day 0 is the last day of the month before.
  if (name === 'month') return { name, from: toSerial(y, m, 1), to: toSerial(y, m + 1, 0) };
  if (name === 'lastMonth') return { name, from: toSerial(y, m - 1, 1), to: toSerial(y, m, 0) };
  return { name, from: toSerial(y, 1, 1), to: toSerial(y, 12, 31) };
}
/** Dates chosen the wrong way round are swapped. Without any date there is no period. */
export function custom(from: number | null, to: number | null): Period | null {
  if (from === null && to === null) return null;
  return from !== null && to !== null && from > to ? { name: 'custom', from: to, to: from } : { name: 'custom', from, to };
}
export function rangeText({ from, to }: Period) {
  if (from === to && from !== null) return formatDate(from);
  return from === null ? `Until ${formatDate(to!)}` : to === null ? `From ${formatDate(from)}` : `${formatDate(from)} \u2013 ${formatDate(to)}`;
}

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
export const inPeriod = (e: Entry, p: Period | null) => {
  if (!p) return true;
  if (e.date === null) return false;
  const day = Math.floor(e.date); // an imported date can hold a time too
  return (p.from === null || day >= p.from) && (p.to === null || day <= p.to);
};
export const matches = (e: Entry, search: string) => plain(e.note).includes(plain(search));

/** Up to three earlier descriptions that contain what was typed, the most used first. */
export function suggest(entries: Entry[], typed: string): string[] {
  const want = plain(typed);
  if (!want) return [];
  const seen = new Map<string, { note: string; n: number }>();
  for (const e of entries) {
    const key = plain(e.note);
    if (key === want || !key.split(/\s+/).some((_, i, words) => words.slice(i).join(' ').startsWith(want))) continue;
    seen.set(key, { note: e.note.trim(), n: (seen.get(key)?.n ?? 0) + 1 });
  }
  return [...seen.values()].sort((a, b) => b.n - a.n).slice(0, 3).map((s) => s.note);
}
