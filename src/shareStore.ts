/**
 * What a phone keeps for accounts it shares, and how changes of several phones come together. Only SQL here, like phoneStore.ts.
 *
 * Everything in a shared account is a record with a permanent id and a stamp: the time of its last change and the phone
 * that made it. Of two versions of a record the one with the later stamp wins, on every phone, in whatever order they arrive.
 * A deletion is a version too, so a deleted entry stays deleted unless it was changed later.
 */
import { AppError } from './book';
import type { Db, Row } from './phoneStore';

export type Kind = 'account' | 'phone' | 'person' | 'entry';
/** data: what a record holds, by kind. A deleted record holds nothing. */
export type Rec = { kind: Kind; uid: string; stamp: string; gone: boolean; data: Row };
/**
 * place: where the account is on the server. key: encrypts it, and never goes to the server. token: lets this phone in.
 * me: this phone's id in this account. secret: opens what another phone locks for this one only.
 * epoch: which copy of the account on the server this phone knows, '' for none. after: how far it has read there.
 */
export type Share = { place: string; key: string; token: string; me: string; secret: string; epoch: string; after: number };
/** lock: the public half of its secret. pass: the hash of its token, to let it in again when the server lost the account. */
export type Phone = { uid: string; name: string; lock: string; pass: string };
export type Status = { phones: { uid: string; name: string; mine: boolean }[]; unsent: number };

export type ShareStore = {
  /** The accounts that are shared. */
  list: () => Promise<string[]>;
  get: (account: string) => Promise<Share | null>;
  status: (account: string) => Promise<Status | null>;
  phones: (account: string) => Promise<Phone[]>;
  start: (account: string, share: Share, me: Phone) => Promise<void>;
  /** Adds an account that another phone shares. Returns its id on this phone. */
  join: (share: Share, recs: Rec[], me: Phone) => Promise<string>;
  /** Changes that the server does not have yet, people before their entries. */
  unsent: (account: string, most: number) => Promise<Rec[]>;
  everything: (account: string) => Promise<Rec[]>;
  /** The server has these now. A record that was changed again meanwhile stays unsent. */
  sent: (account: string, recs: Rec[], after: number) => Promise<void>;
  /** Takes in what other phones sent. Returns whether the account now looks different. */
  merge: (account: string, recs: Rec[], epoch: string, after: number) => Promise<boolean>;
  /** The account goes on in another place, with another key. */
  move: (account: string, to: Pick<Share, 'place' | 'key' | 'token' | 'epoch' | 'after'>, recs?: Rec[]) => Promise<void>;
  /** A stamp for a change made now. */
  stamp: (account: string) => Promise<string>;
  /** Says that this phone leaves. */
  leaving: (account: string) => Promise<void>;
  /** The account stays on this phone, no longer shared. */
  end: (account: string) => Promise<void>;
};

/** Never part of a backup: a restored account is a separate one that is not shared. */
export const SHARE_TABLES = {
  shares: '(account TEXT PRIMARY KEY, place TEXT NOT NULL, key TEXT NOT NULL, token TEXT NOT NULL, me TEXT NOT NULL, secret TEXT NOT NULL, epoch TEXT NOT NULL, after INTEGER NOT NULL)',
  phones: '(account TEXT NOT NULL, uid TEXT NOT NULL, name TEXT NOT NULL, lock TEXT NOT NULL, pass TEXT NOT NULL, stamp TEXT NOT NULL, gone INTEGER NOT NULL, PRIMARY KEY (account, uid))',
  unsent: '(account TEXT NOT NULL, uid TEXT NOT NULL, kind TEXT NOT NULL, stamp TEXT NOT NULL, PRIMARY KEY (account, uid))',
};
/** The title and the currency are one record in each account. */
const ACCOUNT = 'account';
const DIGITS = 15;
export const isStamp = (s: unknown): s is string => typeof s === 'string' && (s === '' || /^\d{15}-[0-9a-f]{8}$/.test(s));

export function shareStore({ db, alone, together, count, newAccount }: {
  db: Db; alone: <R>(work: () => Promise<R>) => Promise<R>; together: <R>(work: () => Promise<R>) => Promise<R>; count: () => Promise<unknown>; newAccount: () => string;
}) {
  const one = async (sql: string, args: any[]): Promise<Row | undefined> => (await db.all(sql, args))[0];
  const shareOf = async (account: string) => ((await one('SELECT place, key, token, me, secret, epoch, after FROM shares WHERE account = ?', [account])) ?? null) as Share | null;
  const setClock = (ms: number) => db.run("INSERT INTO settings (key, value) VALUES ('clock', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [String(ms)]);
  const clock = async () => Number((await one("SELECT value FROM settings WHERE key = 'clock'", []))?.value ?? 0);
  /** Later than every stamp this phone has seen, also when its clock is behind another phone's. */
  const next = async (me: string) => {
    const ms = Math.max(Date.now(), (await clock()) + 1);
    await setClock(ms);
    return `${String(ms).padStart(DIGITS, '0')}-${me.slice(0, 8)}`;
  };
  const wait = (account: string, uid: string, kind: Kind, stamp: string) =>
    db.run('INSERT OR REPLACE INTO unsent (account, uid, kind, stamp) VALUES (?, ?, ?, ?)', [account, uid, kind, stamp]);
  const settle = (account: string, uid: string) => db.run('DELETE FROM unsent WHERE account = ? AND uid = ?', [account, uid]);

  /** Marks a record as changed now. Does nothing, and returns false, when the account is not shared. */
  const touch = async (account: string, kind: 'account' | 'person' | 'entry', id?: number): Promise<boolean> => {
    const share = await shareOf(account);
    if (!share) return false;
    const stamp = await next(share.me);
    if (kind === 'account') {
      await db.run('UPDATE accounts SET stamp = ? WHERE id = ?', [stamp, account]);
      await wait(account, ACCOUNT, kind, stamp);
      return true;
    }
    const table = kind === 'person' ? 'people' : 'entries';
    await db.run(`UPDATE ${table} SET stamp = ? WHERE id = ?`, [stamp, id]);
    await wait(account, (await one(`SELECT uid FROM ${table} WHERE id = ?`, [id]))!.uid, kind, stamp);
    return true;
  };

  const FROM = {
    account: `SELECT '${ACCOUNT}' AS uid, title, currency, stamp, 0 AS gone FROM accounts WHERE id = ?`,
    phone: 'SELECT * FROM phones WHERE account = ?',
    // A person without a stamp who is gone only holds the place for one that has not arrived yet.
    person: "SELECT * FROM people WHERE account = ? AND NOT (gone = 1 AND stamp = '')",
    entry: 'SELECT e.*, p.uid AS owner FROM entries e JOIN people p ON p.id = e.person WHERE p.account = ?',
  };
  const ORDER: Kind[] = ['account', 'phone', 'person', 'entry'];
  const UID = { account: '', phone: ' AND uid = ?', person: ' AND uid = ?', entry: ' AND e.uid = ?' };
  const toRec = (kind: Kind, r: Row): Rec => ({
    kind, uid: r.uid, stamp: r.stamp, gone: !!r.gone,
    // A deleted entry still names its person, so every phone files it in the same place.
    data: kind === 'entry' ? { person: r.owner, cells: [r.a, r.b, r.c, r.d] } : r.gone ? {}
      : kind === 'account' ? { title: r.title, currency: r.currency } : kind === 'person' ? { name: r.name, hidden: !!r.hidden } : { name: r.name, lock: r.lock, pass: r.pass },
  });
  const find = async (account: string, kind: Kind, uid: string) => one(FROM[kind] + UID[kind], kind === 'account' ? [account] : [account, uid]);
  const readAll = async (account: string) => {
    const all: Rec[] = [];
    for (const kind of ORDER) for (const r of await db.all(`${FROM[kind]}${kind === 'person' ? ' ORDER BY id' : kind === 'entry' ? ' ORDER BY e.id' : ''}`, [account])) all.push(toRec(kind, r));
    return all;
  };
  const waitForAll = async (account: string) => { for (const r of await readAll(account)) await wait(account, r.uid, r.kind, r.stamp); };

  const personRow = async (account: string, uid: string): Promise<number> =>
    (await one('SELECT id FROM people WHERE account = ? AND uid = ?', [account, uid]))?.id
    ?? (await db.run("INSERT INTO people (account, name, hidden, uid, gone) VALUES (?, '', 0, ?, 1)", [account, uid])).lastId;

  const write = async (account: string, r: Rec) => {
    const gone = r.gone ? 1 : 0;
    if (r.kind === 'account') await db.run('UPDATE accounts SET title = ?, currency = ?, stamp = ? WHERE id = ?', [r.data.title, r.data.currency ?? null, r.stamp, account]);
    if (r.kind === 'phone') await db.run('INSERT OR REPLACE INTO phones (account, uid, name, lock, pass, stamp, gone) VALUES (?, ?, ?, ?, ?, ?, ?)', [account, r.uid, r.data.name ?? '', r.data.lock ?? '', r.data.pass ?? '', r.stamp, gone]);
    if (r.kind === 'person') await db.run('UPDATE people SET name = ?, hidden = ?, stamp = ?, gone = ? WHERE id = ?', [r.data.name ?? '', r.data.hidden ? 1 : 0, r.stamp, gone, await personRow(account, r.uid)]);
    if (r.kind === 'entry') {
      const person = await personRow(account, r.data.person);
      const old = await find(account, 'entry', r.uid);
      const cells = r.gone ? ['', '', '', ''] : r.data.cells;
      if (old) await db.run('UPDATE entries SET person = ?, a = ?, b = ?, c = ?, d = ?, stamp = ?, gone = ? WHERE id = ?', [person, ...cells, r.stamp, gone, old.id]);
      else await db.run('INSERT INTO entries (person, a, b, c, d, uid, stamp, gone) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [person, ...cells, r.uid, r.stamp, gone]);
    }
  };
  /** Returns whether the account now looks different. */
  const take = async (account: string, recs: Rec[]) => {
    let seen = await clock();
    let changed = false;
    for (const r of recs) {
      seen = Math.max(seen, Number(r.stamp.slice(0, DIGITS)));
      const have = await find(account, r.kind, r.uid);
      if (have && have.stamp > r.stamp) { await wait(account, r.uid, r.kind, have.stamp); continue; }
      await settle(account, r.uid);
      if (have && have.stamp === r.stamp) continue;
      await write(account, r);
      if (r.kind !== 'phone') changed = true;
    }
    await setClock(seen);
    if (changed) await count(); // the backup is out of date
    return changed;
  };

  const insertShare = (account: string, s: Share) =>
    db.run('INSERT INTO shares (account, place, key, token, me, secret, epoch, after) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [account, s.place, s.key, s.token, s.me, s.secret, s.epoch, s.after]);
  const introduce = async (account: string, { uid, ...data }: Phone) => {
    const stamp = await next(uid);
    await write(account, { kind: 'phone', uid, stamp, gone: false, data });
    await wait(account, uid, 'phone', stamp);
  };
  const setPlace = (account: string, epoch: string, after: number) => db.run('UPDATE shares SET epoch = ?, after = ? WHERE account = ?', [epoch, after, account]);
  /** Removes all that belongs to sharing. For work that is already part of a change. */
  const forget = async (account: string) => { for (const table of Object.keys(SHARE_TABLES)) await db.run(`DELETE FROM ${table} WHERE account = ?`, [account]); };
  const mustShare = async (account: string) => { const s = await shareOf(account); if (!s) throw new AppError('notfound'); return s; };

  const store: ShareStore = {
    list: () => alone(async () => (await db.all('SELECT account FROM shares')).map((r) => r.account)),
    get: (account) => alone(() => shareOf(account)),
    status: (account) => alone(async () => {
      const share = await shareOf(account);
      if (!share) return null;
      const phones = await db.all('SELECT uid, name FROM phones WHERE account = ? AND gone = 0 ORDER BY rowid', [account]);
      // What only concerns the phones themselves is not something the person changed.
      const [{ n }] = await db.all("SELECT count(*) n FROM unsent WHERE account = ? AND kind <> 'phone'", [account]);
      return { phones: phones.map((p) => ({ uid: p.uid, name: p.name, mine: p.uid === share.me })), unsent: n };
    }),
    phones: (account) => alone(async () => (await db.all('SELECT uid, name, lock, pass FROM phones WHERE account = ? AND gone = 0 ORDER BY rowid', [account])) as Phone[]),
    start: (account, share, me) => together(async () => {
      if (!(await one('SELECT id FROM accounts WHERE id = ?', [account]))) throw new AppError('notfound');
      await insertShare(account, share);
      await introduce(account, me);
      await waitForAll(account);
    }),
    join: (share, recs, me) => together(async () => {
      if (!recs.some((r) => r.kind === 'account')) throw new AppError('notfound');
      const account = newAccount();
      await db.run("INSERT INTO accounts (id, title, stamp) VALUES (?, '', '')", [account]);
      await insertShare(account, share);
      const first = recs.find((r) => r.kind === 'account')!;
      await write(account, first); // it may have no stamp, which never wins over what is there
      await take(account, recs);
      await introduce(account, me);
      await count();
      return account;
    }),
    unsent: (account, most) => alone(async () => {
      const recs: Rec[] = [];
      for (const { kind, uid } of await db.all("SELECT kind, uid FROM unsent WHERE account = ? ORDER BY kind = 'entry', rowid LIMIT ?", [account, most])) {
        const r = await find(account, kind, uid);
        if (r) recs.push(toRec(kind, r));
      }
      return recs;
    }),
    everything: (account) => alone(() => readAll(account)),
    sent: (account, recs, after) => together(async () => {
      for (const r of recs) await db.run('DELETE FROM unsent WHERE account = ? AND uid = ? AND stamp = ?', [account, r.uid, r.stamp]);
      await db.run('UPDATE shares SET after = ? WHERE account = ?', [after, account]);
    }),
    merge: (account, recs, epoch, after) => together(async () => {
      const share = await mustShare(account);
      // Another copy than the one this phone knew: it may lack anything, so all of it is compared again.
      if (share.epoch !== epoch) await waitForAll(account);
      const changed = await take(account, recs);
      await setPlace(account, epoch, after);
      return changed;
    }),
    move: (account, to, recs = []) => together(async () => {
      await take(account, recs);
      await db.run('UPDATE shares SET place = ?, key = ?, token = ? WHERE account = ?', [to.place, to.key, to.token, account]);
      await setPlace(account, to.epoch, to.after);
    }),
    stamp: (account) => together(async () => next((await mustShare(account)).me)),
    leaving: (account) => together(async () => {
      const { me } = await mustShare(account);
      const stamp = await next(me);
      await write(account, { kind: 'phone', uid: me, stamp, gone: true, data: {} });
      await wait(account, me, 'phone', stamp);
    }),
    end: (account) => together(async () => {
      await forget(account);
      await db.run('DELETE FROM entries WHERE gone = 1 AND person IN (SELECT id FROM people WHERE account = ?)', [account]);
    }),
  };
  return { ...store, touch, forget };
}
