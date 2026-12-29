import { readDates } from './format';

/** An account: its people, and the money in and out of each. */
export type Entry = {
  row: number; // its id
  in: number;
  out: number;
  date: number | null; // days, counted like a spreadsheet does
  dateText: string; // when an imported date was typed as text
  note: string;
  odd: boolean; // from an import: both amounts, or an amount typed as text
  raw: unknown[];
};
export type Person = { id: number; name: string; hidden: boolean; entries: Entry[]; in: number; out: number; balance: number };
/** skipped: tabs of an imported file without the In / Out / Date / Description header. currency: missing when nobody chose one. */
export type Book = { id: string; title: string; currency?: string; people: Person[]; skipped?: string[] };
/** One tab of an imported file: In, Out, Date and Description in columns A-D. */
export type Tab = { id: number; name: string; hidden: boolean; rows: unknown[][] };
/** rows: the In, Out, Date and Description cells of entries to start with, copied as they are. */
export type NewPerson = { name: string; hidden?: boolean; rows?: unknown[][] };
export type Draft = { kind: 'in' | 'out'; amount: number; date: number | null; note: string };

export type ErrorCode = 'auth' | 'scope' | 'otheraccount' | 'full' | 'network' | 'busy' | 'notfound' | 'changed' | 'noledger' | 'duplicate' | 'badfile' | 'badbackup' | 'badpass' | 'badcode' | 'newer' | 'toobig' | 'nokey' | 'sharebusy' | 'sharefull' | 'crowded' | 'badinvite' | 'already' | 'removed' | 'unknown';
export class AppError extends Error {
  constructor(public code: ErrorCode, message: string = code) {
    super(message);
  }
}

// The Albanian headers belong to files made before the app existed.
const HEADERS = [['hyrje', 'in', 'income'], ['dalje', 'out', 'expense'], ['data', 'date'], ['pershkrimi', 'description', 'note']];
const plain = (v: unknown) => String(v ?? '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const isLedger = (header: unknown[] = []) => HEADERS.every((names, i) => names.includes(plain(header[i])));
/** Three decimals: some currencies have them. Only removes the noise of adding fractions. */
const cents = (n: number) => Math.round(n * 1000) / 1000;
const blank = (v: unknown) => v === undefined || v === null || v === '';

export function toEntry(cells: unknown[], row: number): Entry | null {
  const [a, b, c, d] = [0, 1, 2, 3].map((i) => (blank(cells[i]) ? '' : cells[i]));
  if ([a, b, c, d].every(blank)) return null;
  const num = (v: unknown) => (typeof v === 'number' ? v : 0);
  return {
    row,
    in: num(a),
    out: num(b),
    date: typeof c === 'number' ? c : null,
    dateText: typeof c === 'string' ? c : '',
    note: String(d),
    odd: (!blank(a) && !blank(b)) || [a, b].some((v) => !blank(v) && typeof v !== 'number'),
    raw: [a, b, c, d],
  };
}

export function personOf(id: number, name: string, hidden: boolean, entries: Entry[]): Person {
  const sum = (k: 'in' | 'out') => cents(entries.reduce((t, e) => t + e[k], 0));
  return { id, name, hidden, entries, in: sum('in'), out: sum('out'), balance: cents(sum('in') - sum('out')) };
}

/** Understands dates that were typed as text, for the order and the period filter. The entry itself stays as it is. */
export function withDates(people: Person[]): Person[] {
  const texts = people.flatMap((p) => p.entries).filter((e) => e.dateText);
  readDates(texts.map((e) => e.dateText)).forEach((date, i) => { texts[i].date = date; });
  return people;
}

/** What an imported file holds. Nothing is saved yet. */
export function toBook(title: string, tabs: Tab[]): Book {
  const people = tabs.filter((t) => isLedger(t.rows[0]))
    .map((t) => personOf(t.id, t.name, t.hidden, t.rows.slice(1).map((r, i) => toEntry(r, i + 2)).filter((e): e is Entry => !!e)));
  if (!people.length) throw new AppError('noledger');
  return { id: '', title, people: withDates(people), skipped: tabs.filter((t) => !isLedger(t.rows[0])).map((t) => t.name) };
}

/** The four cells of an entry. A date that was typed as text stays as it is when no other date is chosen. */
export const cellsOf = (d: Draft, old?: Entry) => [d.kind === 'in' ? d.amount : '', d.kind === 'out' ? d.amount : '', old?.dateText && d.date === old.date ? old.dateText : d.date ?? '', d.note.trim()];

/** With everyone hidden, an account would look empty. */
export const someVisible = (people: NewPerson[]) => (people.every((p) => p.hidden) ? people.map((p) => ({ ...p, hidden: false })) : people);

/** What to copy from an imported file. */
export const copyPeople = (from: Book): NewPerson[] => from.people.map((p) => ({ name: p.name, hidden: p.hidden, rows: p.entries.map((e) => e.raw) }));
export const sameTotals = (a: Book, b: Book) =>
  a.people.length === b.people.length && a.people.every((p, i) =>
    p.name === b.people[i].name && p.in === b.people[i].in && p.out === b.people[i].out && p.entries.length === b.people[i].entries.length);

export function assertNewName(book: Book, name: string) {
  if (book.people.some((p) => plain(p.name) === plain(name))) throw new AppError('duplicate');
}
