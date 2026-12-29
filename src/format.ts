import { currencyOf } from './currency';

/** Dates are kept like in a spreadsheet: days since 1899-12-30. */
const EPOCH = Date.UTC(1899, 11, 30);
const pad = (n: number) => String(n).padStart(2, '0');

export const toSerial = (y: number, m: number, d: number) => Math.round((Date.UTC(y, m - 1, d) - EPOCH) / 864e5);
export const todaySerial = () => {
  const n = new Date();
  return toSerial(n.getFullYear(), n.getMonth() + 1, n.getDate());
};
export function partsOf(serial: number) {
  const d = new Date(EPOCH + Math.floor(serial) * 864e5);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}
export function formatDate(serial: number) {
  const { y, m, d } = partsOf(serial);
  return `${pad(d)}/${pad(m)}/${y}`;
}
/** A moment, in the phone's own time. */
export function formatTime(ms: number) {
  const d = new Date(ms);
  return `${formatDate(toSerial(d.getFullYear(), d.getMonth() + 1, d.getDate()))} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
/** dd/mm/yyyy (also . or -) to a serial, or null when it is not a real date. */
export function parseDate(text: string): number | null {
  const m = text.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const s = toSerial(y, mo, d);
  return y >= 1900 && formatDate(s) === `${pad(d)}/${pad(mo)}/${y}` ? s : null;
}

const NUMBERS = /^(\d{1,4})\s*([/.-])\s*(\d{1,2})\s*\2\s*(\d{1,4})\.?(?:[ T,]+\d{1,2}:\d{2}.*)?$/;
/** Serials of dates that were typed as text, null for a text that is no date. All texts of one account, because together they show the order. */
export function readDates(texts: string[]): (number | null)[] {
  const parts = texts.map((s) => { const m = s.trim().match(NUMBERS); return m && { a: Number(m[1]), b: Number(m[3]), c: Number(m[4]), yearFirst: m[1].length === 4, ok: m[1].length === 4 ? m[4].length < 3 : m[1].length < 3 && [2, 4].includes(m[4].length) }; });
  const last = parts.filter((p) => p?.ok && !p.yearFirst);
  // Month first only when some date can be read no other way and none says the opposite: this app always writes the day first.
  const monthFirst = last.some((p) => p!.b > 12) && !last.some((p) => p!.a > 12);
  return parts.map((p) => {
    if (!p?.ok) return null;
    const [y, m, d] = p.yearFirst ? [p.a, p.b, p.c] : monthFirst ? [p.c, p.a, p.b] : [p.c, p.b, p.a];
    const year = y < 100 ? y + (y < 70 ? 2000 : 1900) : y;
    const s = toSerial(year, m, d);
    const back = partsOf(s);
    return year >= 1900 && back.y === year && back.m === m && back.d === d ? s : null;
  });
}

/** How this phone writes numbers. region.ts sets it at the start. */
let marks = { decimal: ',', group: '.' };
export const setMarks = (decimal: string, group: string) => { marks = { decimal, group }; };

/** Currency decimals, or more when the amount has more, so a rounded amount is never shown as if it were exact. */
const digitsOf = (n: number, decimals: number) => {
  for (let d = decimals; d < 3; d++) if (Math.abs(n * 10 ** d - Math.round(n * 10 ** d)) < 1e-6 * 10 ** d) return d;
  return Math.max(decimals, 3);
};
/** 1234.5 -> "1.234,50 €" or "$1,234.50", the way this phone writes numbers. Without a currency: "1.234,50". */
export function formatMoney(n: number, currency?: string) {
  const c = currencyOf(currency);
  const digits = digitsOf(n, c?.decimals ?? 2);
  const [whole, part] = Math.abs(n).toFixed(digits).split('.');
  const minus = n < 0 && Number(Math.abs(n).toFixed(digits)) ? '-' : '';
  const text = whole.replace(/\B(?=(\d{3})+$)/g, marks.group) + (part ? marks.decimal + part : '');
  if (!c) return minus + text;
  return marks.decimal === ',' ? `${minus}${text}\u00a0${c.symbol}` : `${minus}${c.symbol}${/\p{L}$/u.test(c.symbol) ? '\u00a0' : ''}${text}`;
}
/** An amount as the person would type it. */
export const typed = (n: number) => String(n).replace('.', marks.decimal);
/**
 * Accepts 12,5 / 12.50 / 1.234,50 / 1,234.50. Null unless a positive amount with no more decimals than the currency has.
 * One mark before exactly three digits can mean two things: it groups thousands, unless this phone writes decimals with it.
 */
export function parseMoney(text: string, currency?: string): number | null {
  const c = currencyOf(currency);
  const decimals = c?.decimals ?? 2;
  let t = text.trim();
  if (c) for (const s of [c.symbol, c.code]) t = t.startsWith(s) ? t.slice(s.length) : t.endsWith(s) ? t.slice(0, -s.length) : t;
  t = t.replace(/[\s'\u2019]/g, '');
  const m = t.match(/^(\d+|\d{1,3}(?:([.,])\d{3})(?:\2\d{3})*)(?:([.,])(\d+))?$/);
  if (!m || (m[2] && m[2] === m[3])) return null;
  let [, whole, , mark, part = ''] = m;
  if (!m[2] && part.length === 3 && mark !== marks.decimal && /^[1-9]\d{0,2}$/.test(whole)) [whole, part] = [whole + part, ''];
  if (part.length > decimals) return null;
  const n = Number(`${whole.replace(/[.,]/g, '')}.${part || '0'}`);
  return n > 0 && n < 1e10 ? n : null;
}
