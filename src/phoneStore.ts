/**
 * Accounts kept on the phone, in SQLite. Only SQL here: phone.ts opens the encrypted database,
 * and the tests run the same code on Node's SQLite.
 */
import { known } from './currency';
import { assertNewName, Book, cellsOf, Entry, NewPerson, personOf, AppError, someVisible, toEntry, withDates } from './book';
import { SHARE_TABLES, ShareStore, shareStore } from './shareStore';
import type { Store } from './store';

export type Row = Record<string, any>;
export type Db = {
  run: (sql: string, args?: any[]) => Promise<{ lastId: number; changes: number }>;
  all: (sql: string, args?: any[]) => Promise<Row[]>;
};
export type Listed = { id: string; title: string };
export type PhoneStore = Store & {
  list: () => Promise<Listed[]>;
  removeBook: (id: string) => Promise<void>;
  /** Adds every account of a backup as a new one. Nothing on the phone is changed. */
  restore: (backup: Db) => Promise<Listed[]>;
  getSetting: (key: string) => Promise<string | null>;
  setSetting: (key: string, value: string) => Promise<void>;
  /** Runs work alone, so it never lands inside another change. */
  alone: <R>(work: () => Promise<R>) => Promise<R>;
  /** Grows with every saved change, in the same step as the change. Tells whether a backup is out of date. */
  changes: () => Promise<number>;
  sharing: ShareStore;
};

const PREFIX = 'phone-';
export const isPhone = (id: string) => id.startsWith(PREFIX);

/**
 * What a backup holds. The cells have no type, so an amount typed as text in an imported file stays text.
 * uid: the permanent id, the same on every phone. stamp: when it was last changed, only in shared accounts (shareStore.ts).
 * gone: deleted. Only shared accounts keep such a row, without its contents, so the other phones hear about it.
 */
export const TABLES = {
  accounts: "(id TEXT PRIMARY KEY, title TEXT NOT NULL, currency TEXT, stamp TEXT NOT NULL DEFAULT '')", // no currency: nobody chose one
  people: "(id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, name TEXT NOT NULL, hidden INTEGER NOT NULL, uid TEXT, stamp TEXT NOT NULL DEFAULT '', gone INTEGER NOT NULL DEFAULT 0)",
  entries: "(id INTEGER PRIMARY KEY AUTOINCREMENT, person INTEGER NOT NULL, a, b, c, d, uid TEXT, stamp TEXT NOT NULL DEFAULT '', gone INTEGER NOT NULL DEFAULT 0)",
};
/** 1: the first tables, always euros. 2: a currency per account. 3: permanent ids, and accounts shared between phones. */
export const VERSION = 3;
export const NEW_UID = 'lower(hex(randomblob(16)))';

/** How many changes were saved so far. Only for work that already runs alone. */
export const countChanges = async (db: Db) => Number((await db.all("SELECT value FROM settings WHERE key = 'changes'"))[0]?.value ?? 0);

export async function setUp(db: Db) {
  const [{ user_version: found }] = await db.all('PRAGMA user_version');
  if (found > VERSION) throw new AppError('newer');
  if (found === VERSION) return;
  await db.run('BEGIN');
  try {
    if (found === 0) {
      for (const [name, columns] of Object.entries(TABLES)) await db.run(`CREATE TABLE ${name} ${columns}`);
      await db.run('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
      await db.run('CREATE INDEX people_account ON people (account)');
      await db.run('CREATE INDEX entries_person ON entries (person)');
    }
    if (found === 1) {
      await db.run('ALTER TABLE accounts ADD COLUMN currency TEXT');
      await db.run("UPDATE accounts SET currency = 'EUR'");
    }
    if (found === 1 || found === 2) {
      // In the order of TABLES: a backup copies the columns by their place.
      await db.run("ALTER TABLE accounts ADD COLUMN stamp TEXT NOT NULL DEFAULT ''");
      for (const table of ['people', 'entries']) {
        await db.run(`ALTER TABLE ${table} ADD COLUMN uid TEXT`);
        await db.run(`ALTER TABLE ${table} ADD COLUMN stamp TEXT NOT NULL DEFAULT ''`);
        await db.run(`ALTER TABLE ${table} ADD COLUMN gone INTEGER NOT NULL DEFAULT 0`);
        await db.run(`UPDATE ${table} SET uid = ${NEW_UID}`);
      }
    }
    for (const [name, columns] of Object.entries(SHARE_TABLES)) await db.run(`CREATE TABLE ${name} ${columns}`);
    await db.run('CREATE INDEX people_uid ON people (uid)');
    await db.run('CREATE INDEX entries_uid ON entries (uid)');
    await db.run(`PRAGMA user_version = ${VERSION}`);
    await db.run('COMMIT');
  } catch (e) { await db.run('ROLLBACK').catch(() => {}); throw e; }
}

export function phoneStore(db: Db, newId: () => string): PhoneStore {
  let queue: Promise<unknown> = Promise.resolve();
  const alone = <R>(work: () => Promise<R>): Promise<R> => {
    const mine = queue.then(work, work);
    queue = mine.catch(() => {});
    return mine;
  };
  /** All of it is saved, or nothing. */
  const together = <R>(work: () => Promise<R>) => alone(async () => {
    await db.run('BEGIN IMMEDIATE');
    try {
      const result = await work();
      await db.run('COMMIT');
      return result;
    } catch (e) { await db.run('ROLLBACK').catch(() => {}); throw e; }
  });
  const count = () => db.run("INSERT INTO settings (key, value) VALUES ('changes', '1') ON CONFLICT (key) DO UPDATE SET value = CAST(value AS INTEGER) + 1");
  const change = <R>(work: () => Promise<R>) => together(async () => { const result = await work(); await count(); return result; });
  const { touch, forget, ...sharing } = shareStore({ db, alone, together, count, newAccount: () => PREFIX + newId() });

  const read = async (from: Db, id: string): Promise<Book> => {
    const [account] = await from.all('SELECT * FROM accounts WHERE id = ?', [id]);
    if (!account) throw new AppError('notfound');
    const entries = new Map<number, Entry[]>();
    for (const r of await from.all('SELECT e.* FROM entries e JOIN people p ON p.id = e.person WHERE p.account = ? ORDER BY e.id', [id])) {
      if (r.gone) continue; // a backup before version 3 has no such column
      const e = toEntry([r.a, r.b, r.c, r.d], r.id);
      if (!entries.has(r.person)) entries.set(r.person, []);
      if (e) entries.get(r.person)!.push(e);
    }
    const people = await from.all('SELECT * FROM people WHERE account = ? ORDER BY id', [id]);
    // A backup of version 1 has no such column.
    const currency = 'currency' in account ? known(account.currency) : 'EUR';
    return { id, title: account.title, currency, people: withDates(people.filter((p) => !p.gone).map((p) => personOf(p.id, p.name, !!p.hidden, entries.get(p.id) ?? []))) };
  };
  const insertPerson = async (account: string, p: NewPerson) => {
    const { lastId } = await db.run(`INSERT INTO people (account, name, hidden, uid) VALUES (?, ?, ?, ${NEW_UID})`, [account, p.name, p.hidden ? 1 : 0]);
    for (const r of p.rows ?? []) await insertEntry(lastId, r);
    return lastId;
  };
  const insertEntry = async (person: number, cells: unknown[]) =>
    (await db.run(`INSERT INTO entries (person, a, b, c, d, uid) VALUES (?, ?, ?, ?, ?, ${NEW_UID})`, [person, ...[0, 1, 2, 3].map((i) => cells[i] ?? '')])).lastId;
  const insertBook = async (title: string, people: NewPerson[], currency?: string) => {
    const id = PREFIX + newId();
    await db.run('INSERT INTO accounts (id, title, currency) VALUES (?, ?, ?)', [id, title, currency ?? null]);
    for (const p of people) await insertPerson(id, p);
    return id;
  };
  const list = (from: Db) => from.all('SELECT id, title FROM accounts ORDER BY rowid') as Promise<Listed[]>;
  const must = async (done: Promise<{ changes: number }>) => { if ((await done).changes !== 1) throw new AppError('changed'); };

  return {
    alone, sharing,
    changes: () => alone(() => countChanges(db)),
    list: () => alone(() => list(db)),
    load: (id) => alone(() => read(db, id)),
    create: (title, people, currency) => change(() => insertBook(title, someVisible(people), currency)),
    add: (id, p, d) => change(async () => touch(id, 'entry', await insertEntry(p.id, cellsOf(d)))),
    update: (id, p, e, d) => change(async () => {
      await must(db.run('UPDATE entries SET a = ?, b = ?, c = ?, d = ? WHERE id = ? AND person = ? AND gone = 0', [...cellsOf(d, e), e.row, p.id]));
      await touch(id, 'entry', e.row);
    }),
    remove: (id, p, e) => change(async () => {
      await must(db.run("UPDATE entries SET a = '', b = '', c = '', d = '', gone = 1 WHERE id = ? AND person = ? AND gone = 0", [e.row, p.id]));
      if (!(await touch(id, 'entry', e.row))) await db.run('DELETE FROM entries WHERE id = ?', [e.row]);
    }),
    addPerson: (book, name) => { assertNewName(book, name); return change(async () => touch(book.id, 'person', await insertPerson(book.id, { name }))); },
    setCurrency: (book, code) => change(async () => {
      await must(db.run('UPDATE accounts SET currency = ? WHERE id = ?', [code, book.id]));
      await touch(book.id, 'account');
    }),
    removeBook: (id) => change(async () => {
      await db.run('DELETE FROM entries WHERE person IN (SELECT id FROM people WHERE account = ?)', [id]);
      await db.run('DELETE FROM people WHERE account = ?', [id]);
      await forget(id);
      await must(db.run('DELETE FROM accounts WHERE id = ?', [id]));
    }),
    restore: (backup) => change(async () => {
      const taken = new Set((await list(db)).map((b) => b.title));
      const made: Listed[] = [];
      for (const { id, title } of await list(backup)) {
        let name = title;
        for (let n = 1; taken.has(name); n++) name = `${title} (restored${n > 1 ? ` ${n}` : ''})`;
        taken.add(name);
        const from = await read(backup, id);
        made.push({ id: await insertBook(name, from.people.map((p) => ({ name: p.name, hidden: p.hidden, rows: p.entries.map((e) => e.raw) })), from.currency), title: name });
      }
      if (!made.length) throw new AppError('badbackup');
      return made;
    }),
    getSetting: (key) => alone(async () => (await db.all('SELECT value FROM settings WHERE key = ?', [key]))[0]?.value ?? null),
    setSetting: (key, value) => alone(async () => { await db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, value]); }),
  };
}
