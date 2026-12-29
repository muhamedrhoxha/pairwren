/** The account behind "Try the demo". It lives in memory only and is gone when the demo is left. */
import { AppError, assertNewName, cellsOf, Entry, personOf, toEntry, withDates } from './book';
import { todaySerial } from './format';
import type { Store } from './store';

export const DEMO_ID = 'demo';

export function demoStore(currency: string): Store {
  const t = todaySerial();
  let next = 1;
  let code = currency;
  const person = (name: string, rows: unknown[][] = []) => ({ id: next++, name, rows: rows.map((cells) => ({ id: next++, cells })) });
  const people = [
    person('Emma', [[350, '', t - 52, 'Salary'], ['', 60, t - 47, 'Electricity'], [250, '', t - 21, ''], ['', 90, t - 12, 'Second instalment'], ['', 24.5, t - 1, 'Pharmacy']]),
    person('Lucas', [[400, '', t - 50, 'Salary'], ['', 125, t - 30, 'Course'], ['', 38.2, t - 3, 'Fuel']]),
    person('Sofia', [[200, '', t - 44, ''], ['', 210, t - 9, 'Holiday'], ['', 25, '', 'Loan to Emma']]),
  ];
  const rowsOf = (id: number) => people.find((p) => p.id === id)!.rows;
  return {
    load: async () => ({
      id: DEMO_ID, title: 'Joint account (demo)', currency: code,
      people: withDates(people.map((p) => personOf(p.id, p.name, false, p.rows.map((r) => toEntry(r.cells, r.id)).filter((e): e is Entry => !!e)))),
    }),
    create: async () => { throw new AppError('unknown'); },
    add: async (_, p, d) => { rowsOf(p.id).push({ id: next++, cells: cellsOf(d) }); },
    update: async (_, p, e, d) => { rowsOf(p.id).find((r) => r.id === e.row)!.cells = cellsOf(d, e); },
    remove: async (_, p, e) => { const rows = rowsOf(p.id); rows.splice(rows.findIndex((r) => r.id === e.row), 1); },
    addPerson: async (book, name) => { assertNewName(book, name); people.push(person(name)); },
    setCurrency: async (_, to) => { code = to; },
  };
}
