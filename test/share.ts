/** Pretend phones that share an account through the real server code, and edit offline and in different orders. */
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { answer, expires, Full, LIMITS, readAsk, Sql } from '../relay/src/place';
import * as S from '../src/book';
import { invite, join, leave, lock, open, readInvite, Relay, removePhone, startSharing, sync, Tools } from '../src/share';
import { fails, memoryDb, nodeCrypto as c } from './helpers';

/** The server on Node: what index.ts does, without Cloudflare. */
function fakeRelay() {
  const places = new Map<string, DatabaseSync>();
  const seen: string[] = []; // everything that ever reached the server
  const state = { now: Date.now(), seen, places, before: null as null | ((request: any) => Promise<void>), lost: false };
  const relay: Relay = async (request) => {
    const hook = state.before;
    if (hook) { state.before = null; await hook(request); }
    const body = JSON.stringify(request);
    seen.push(body);
    assert.ok(body.length <= LIMITS.body);
    const read = await readAsk(JSON.parse(body));
    assert.ok(read, `the server does not understand ${body.slice(0, 200)}`);
    if (!places.has(read.place)) places.set(read.place, new DatabaseSync(':memory:'));
    const d = places.get(read.place)!;
    const sql: Sql = (query, ...args) => d.prepare(query).all(...args) as any[];
    d.exec('BEGIN');
    try {
      const done = answer(sql, state.now, read.ask);
      d.exec('COMMIT');
      if (done.empty) places.delete(read.place);
      if (state.lost) { state.lost = false; throw new S.AppError('network'); } // done, but the answer never arrives
      return JSON.parse(JSON.stringify(done.reply));
    } catch (e) { if (d.isTransaction) d.exec('ROLLBACK'); if (e instanceof Full) return { error: 'full' }; throw e; }
  };
  const records = (place: string) => places.get(place)!.prepare('SELECT * FROM records').all() as any[];
  return { relay, state, records };
}

async function phone(relay: Relay, name: string) {
  const { db, store } = await memoryDb();
  let online = true;
  const tools: Tools = { crypto: c, store: store.sharing, relay: async (r) => { if (!online) throw new S.AppError('network'); return relay(r); } };
  const p = {
    db, store, tools, name, id: '',
    offline: (off: boolean) => { online = !off; },
    sync: () => sync(tools, p.id),
    book: () => store.load(p.id),
    /** What the person sees, whatever the order in which it arrived. */
    look: async () => { const b = await store.load(p.id); return [b.title, b.currency, b.people.map((x) => [x.name, x.hidden, x.balance, x.entries.map((e) => JSON.stringify(e.raw)).sort()]).sort()]; },
    add: async (person: string, amount: number, note = '') => { const b = await p.book(); await store.add(p.id, b.people.find((x) => x.name === person)!, { kind: 'in', amount, date: 46000, note }); },
    entry: async (note: string) => { for (const x of (await p.book()).people) for (const e of x.entries) if (e.note === note) return [x, e] as const; throw new Error(`no entry ${note}`); },
    edit: async (note: string, amount: number) => { const [x, e] = await p.entry(note); await store.update(p.id, x, e, { kind: 'in', amount, date: 46000, note }); },
    remove: async (note: string) => { const [x, e] = await p.entry(note); await store.remove(p.id, x, e); },
    share: async () => (await store.sharing.get(p.id))!,
    unsent: async () => (await store.sharing.status(p.id))!.unsent,
    names: async () => (await store.sharing.status(p.id))!.phones.map((x) => x.name).sort(),
    joinWith: async (code: string) => { p.id = await join(tools, readInvite(c, code), name); },
  };
  return p;
}
type P = Awaited<ReturnType<typeof phone>>;
/** Until nothing is new for anyone. */
const settle = async (...phones: P[]) => { for (let i = 0; i < 2; i++) for (const p of phones) await p.sync(); };
const same = async (first: P, ...others: P[]) => { const want = await first.look(); for (const p of others) assert.deepEqual(await p.look(), want, `${p.name} sees the same as ${first.name}`); };

async function pair() {
  const server = fakeRelay();
  const a = await phone(server.relay, 'Phone A');
  const b = await phone(server.relay, 'Phone B');
  a.id = await a.store.create('Secret home', [{ name: 'Emma', rows: [[100, '', 46000, 'salary'], ['', '5 euro', 'soon', 'odd'], ['', 20, 46001, 'food']] }, { name: 'Old', hidden: true }], 'EUR');
  await startSharing(a.tools, a.id, a.name);
  await b.joinWith(await invite(a.tools, a.id));
  await a.sync();
  return { server, a, b };
}

async function basics() {
  const { server, a, b } = await pair();
  await same(a, b);
  assert.deepEqual((await b.book()).people[0].entries.map((e) => e.raw), [[100, '', 46000, 'salary'], ['', '5 euro', 'soon', 'odd'], ['', 20, 46001, 'food']]);
  assert.deepEqual([await a.names(), await b.names()], [['Phone A', 'Phone B'], ['Phone A', 'Phone B']]);

  // everyone can add, change and delete; the counter of the backup hears about what arrives, and about nothing else
  await b.add('Emma', 7, 'from b');
  assert.equal(await b.unsent(), 1);
  assert.equal(await b.sync(), 'same');
  assert.equal(await b.unsent(), 0);
  const before = await a.store.changes();
  assert.equal(await a.sync(), 'changed');
  assert.equal(await a.store.changes(), before + 1);
  assert.equal(await a.sync(), 'same');
  assert.equal(await a.store.changes(), before + 1);
  await a.edit('from b', 8);
  await a.remove('food');
  await a.store.addPerson(await a.book(), 'Lucas');
  await a.add('Lucas', 3, 'first');
  await a.store.setCurrency(await a.book(), 'USD');
  await settle(a, b);
  await same(a, b);
  assert.deepEqual([(await b.book()).currency, (await b.book()).people.map((p) => p.balance)], ['USD', [108, 0, 3]]);
  await fails(a.store.remove(a.id, (await b.book()).people[0], { row: 3 } as any), 'changed'); // already deleted

  // nothing readable ever reached the server, and sizes say little
  const all = server.state.seen.join('\n');
  const { place, key, token, secret } = await a.share();
  for (const word of ['Secret', 'Emma', 'Lucas', 'salary', 'from b', 'Phone A', 'EUR', 'USD', key, key.toUpperCase(), secret]) {
    assert.ok(!all.includes(word), word);
    assert.ok(!all.includes(Buffer.from(word).toString('hex')), word);
  }
  for (const uid of (await a.db.all('SELECT uid FROM entries')).map((r) => r.uid)) assert.ok(!all.includes(uid));
  const rows = server.records(place);
  assert.ok(rows.every((r) => (r.blob.length / 2 - 28) % 256 === 0));
  assert.equal(rows.length, 1 + 2 + 3 + 5, 'one record each: a new version replaces the old one');
  const kept = JSON.stringify([rows, server.state.places.get(place)!.prepare('SELECT * FROM phones').all()]);
  assert.ok(!kept.includes(token), 'the server keeps only a hash of the token');

  // an account that is not shared never touches the server, and is stored as before
  const asked = server.state.seen.length;
  const own = await a.store.create('Mine', [{ name: 'X', rows: [[1, '', '', 'x']] }]);
  const [x] = (await a.store.load(own)).people;
  await a.store.remove(own, x, x.entries[0]);
  assert.equal(await sync(a.tools, own), 'off');
  assert.equal(server.state.seen.length, asked);
  assert.equal((await a.db.all('SELECT count(*) n FROM entries WHERE person = ?', [x.id]))[0].n, 0);

  // a backup of a shared account comes back as a separate one that is not shared
  const [made] = await b.store.restore(a.db);
  assert.equal(await b.store.sharing.status(made.id), null);
  assert.ok(S.sameTotals(await a.book(), await b.store.load(made.id)));
}

async function conflicts() {
  const { a, b } = await pair();
  a.offline(true); b.offline(true);
  await fails(a.sync(), 'network');
  // both change the same entry: the latest change wins, whoever sends first
  await a.edit('salary', 1); await tick(); await b.edit('salary', 2);
  // deleted on one phone and changed later on the other: it stays. The other way round it is gone
  await a.remove('food'); await tick(); await b.edit('food', 30);
  await a.add('Emma', 50, 'new a'); await b.add('Emma', 60, 'new b');
  a.offline(false); b.offline(false);
  await settle(a, b);
  await same(a, b);
  assert.deepEqual((await a.book()).people[0].entries.map((e) => [e.note, e.in]).sort(), [['food', 30], ['new a', 50], ['new b', 60], ['odd', 0], ['salary', 2]]);
  a.offline(true); b.offline(true);
  await b.edit('food', 31); await tick(); await a.remove('food');
  a.offline(false); b.offline(false);
  await settle(b, a);
  await same(a, b);
  await assert.rejects(a.entry('food'));

  // a phone whose clock is far behind still wins with a change made after it saw the other one
  const real = Date.now;
  Date.now = () => real() - 864e5 * 30;
  try { await a.edit('salary', 77); } finally { Date.now = real; }
  await settle(b, a);
  assert.equal((await b.entry('salary'))[1].in, 77);

  // an entry changed again while the first change was on its way stays unsent, and arrives too
  const { server, a: a2, b: b2 } = await pair();
  await a2.edit('salary', 5);
  server.state.before = async () => { await tick(); await a2.edit('salary', 6); };
  await a2.sync(); await a2.sync(); await b2.sync();
  assert.equal((await b2.entry('salary'))[1].in, 6);
  // the other phone was faster: this one first reads, then sends
  await a2.edit('salary', 7); await b2.edit('odd', 8);
  server.state.before = async () => { await b2.sync(); };
  await a2.sync(); await b2.sync();
  await same(a2, b2);
  // the server saved it, but the answer was lost: sending it again changes nothing
  await a2.add('Emma', 9, 'once');
  server.state.lost = true;
  await fails(a2.sync(), 'network');
  assert.equal(await a2.unsent(), 1);
  await settle(a2, b2);
  await same(a2, b2);
  assert.equal((await b2.book()).people[0].entries.filter((e) => e.note === 'once').length, 1);
}
const tick = () => new Promise((r) => setTimeout(r, 2));

/** Random edits on three phones that are online now and then. In the end all see the same. */
async function chaos() {
  let seed = 7;
  const random = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const { server, a, b } = await pair();
  const d = await phone(server.relay, 'Phone D');
  await d.joinWith(await invite(b.tools, b.id));
  const phones = [a, b, d];
  for (let i = 0; i < 400; i++) {
    const p = phones[random(3)];
    const people = (await p.book()).people;
    const x = people[random(people.length)];
    const e = x.entries[random(x.entries.length || 1)];
    const draft = { kind: random(2) ? 'in' as const : 'out' as const, amount: random(1000) + 1, date: 46000 + random(50), note: `n${i}` };
    const what = random(10);
    if (what < 4) await p.store.add(p.id, x, draft);
    else if (what < 6 && e) await p.store.update(p.id, x, e, draft);
    else if (what < 7 && e) await p.store.remove(p.id, x, e);
    else if (what === 7 && people.length < 8) await p.store.addPerson(await p.book(), `${p.name} ${i}`);
    else await p.sync();
  }
  await settle(...phones);
  await same(a, b, d);
  for (const p of phones) assert.equal(await p.unsent(), 0);
  const late = await phone(server.relay, 'Late');
  await late.joinWith(await invite(d.tools, d.id));
  await same(a, late);
}

async function invitations() {
  const { server, a } = await pair();
  const code = await invite(a.tools, a.id);
  assert.match(code, /^[A-Z0-9:-]+$/); // the smallest kind of QR code
  const d = await phone(server.relay, 'Phone D');
  // the answer is lost on the way: the same phone may try again, another one may not
  const joining = readInvite(c, code);
  server.state.lost = true;
  await fails(join(d.tools, joining, d.name), 'network');
  assert.deepEqual(await d.store.list(), []);
  await fails(join(d.tools, readInvite(c, code), d.name), 'badinvite');
  d.id = await join(d.tools, joining, d.name);
  await same(a, d);
  await fails(d.joinWith(await invite(a.tools, a.id)), 'already');
  // only the newest code works, and only for ten minutes
  const e = await phone(server.relay, 'Phone E');
  const first = await invite(a.tools, a.id);
  const second = await invite(a.tools, a.id);
  await fails(e.joinWith(first), 'badinvite');
  server.state.now += 10 * 60_000 + 1;
  await fails(e.joinWith(second), 'badinvite');
  await e.joinWith(await invite(a.tools, a.id));
  const f = await phone(server.relay, 'Phone F');
  await f.joinWith(await invite(e.tools, e.id));
  await fails(invite(a.tools, a.id), 'crowded');
  for (const bad of ['', 'https://example.com', code.replace(/.$/, ''), `${code}:1`]) assert.throws(() => readInvite(c, bad), (x: any) => x.code === 'badinvite');
  assert.throws(() => readInvite(c, code.replace('SHARE1', 'SHARE2')), (x: any) => x.code === 'newer');
  await fails(e.joinWith(code.replace(/:[0-9A-F]{32}:/, `:${'0'.repeat(32)}:`)), 'badinvite');
}

async function removing() {
  const { server, a, b } = await pair();
  const d = await phone(server.relay, 'Phone D');
  await d.joinWith(await invite(a.tools, a.id));
  await settle(a, b, d);
  const old = await a.share();
  // d is offline with a change that nobody has yet
  await d.add('Emma', 4, 'offline d');
  // someone else writes just before the move: it starts again and loses nothing
  let hit = false;
  const watch = async (r: any): Promise<void> => { if (r.do === 'move') { hit = true; await b.add('Emma', 5, 'just before'); await b.sync(); } else server.state.before = watch; };
  server.state.before = watch;
  const bUid = (await b.share()).me;
  await b.add('Emma', 6, 'sent by b'); await b.remove('food'); await b.sync();
  const bOld = await b.share();
  await removePhone(a.tools, a.id, bUid);
  assert.ok(hit);
  const now = await a.share();
  assert.ok(now.place !== old.place && now.key !== old.key && now.token !== old.token);
  // the server no longer lets the removed phone in; it keeps what it had, no longer shared
  assert.deepEqual(await server.relay({ do: 'sync', place: old.place, token: bOld.token, epoch: '', after: 0, put: [] }), { error: 'removed' });
  const had = await b.look();
  assert.equal(await b.sync(), 'ended');
  assert.deepEqual([await b.look(), await b.store.sharing.status(b.id), await b.sync()], [had, null, 'off']);
  assert.equal((await b.db.all('SELECT count(*) n FROM entries WHERE gone = 1'))[0].n, 0, 'what was deleted while shared is cleared');
  await b.remove('salary');
  assert.equal((await b.db.all('SELECT count(*) n FROM entries WHERE gone = 1'))[0].n, 0);
  // the phone that stays finds its way, with its change
  await settle(d, a);
  await same(a, d);
  assert.ok(await a.entry('offline d') && await a.entry('just before') && await a.entry('sent by b'));
  assert.deepEqual([await a.names(), await d.names()], [['Phone A', 'Phone D'], ['Phone A', 'Phone D']]);
  assert.equal(server.records(old.place).length, 0, 'the old place holds no records');
  // even with all the server has, the removed phone cannot open the way to the new place
  const { moved } = server.state.places.get(old.place)!.prepare('SELECT moved FROM place').get() as any;
  const move = await open(c, old.key, moved);
  assert.ok(!(bUid in move.to) && Object.keys(move.to).length === 2);
  assert.ok(!JSON.stringify(move).includes(now.key));
  for (const r of server.records(now.place)) await assert.rejects(open(c, old.key, r.blob));
  // the way to the new place stays, however long a phone was away: without it that phone would start the old place again
  const oldSql: Sql = (q, ...args) => server.state.places.get(old.place)!.prepare(q).all(...args) as any[];
  assert.equal(expires(oldSql), Infinity);
  // it can come back with a new code
  await b.joinWith(await invite(d.tools, d.id));
  await settle(a, b, d);
  await same(a, b, d);
  assert.equal((await b.store.list()).length, 2);

  // the answer to the move is lost: the phone finds its own way to the new place
  server.state.before = async function lose(r: any) { if (r.do === 'move') server.state.lost = true; else server.state.before = lose; };
  await fails(removePhone(a.tools, a.id, (await b.share()).me), 'network');
  await settle(a, d);
  await same(a, d);
  assert.deepEqual([await a.names(), await b.sync()], [['Phone A', 'Phone D'], 'ended']);

  // leaving: the others go on, and with the last one the server forgets the account
  const last = (await a.share()).place;
  await d.add('Emma', 1, 'last words');
  // the connection breaks while leaving: the phone is still in the list, and still shares
  const dUid = (await d.share()).me;
  server.state.before = async function cut(r: any) { if (r.do === 'leave') throw new S.AppError('network'); server.state.before = cut; };
  await fails(leave(d.tools, d.id), 'network');
  await settle(d, a);
  assert.deepEqual([await a.names(), await d.names()], [['Phone A', 'Phone D'], ['Phone A', 'Phone D']]);
  // the server did it, but the answer was lost: the next try finds that it is done
  server.state.before = async function lose(r: any) { if (r.do === 'leave') server.state.lost = true; else server.state.before = lose; };
  await fails(leave(d.tools, d.id), 'network');
  await a.sync();
  assert.ok(!(await a.store.sharing.phones(a.id)).some((p) => p.uid === dUid));
  await leave(d.tools, d.id);
  await a.sync();
  assert.ok(await a.entry('last words'));
  assert.deepEqual([await a.names(), await d.store.sharing.status(d.id)], [['Phone A'], null]);
  await same(a, d);
  assert.ok(server.state.places.has(last));
  await leave(a.tools, a.id);
  assert.ok(!server.state.places.has(last));

  // removing a shared account from a phone leaves nothing behind
  const again = await pair();
  await again.a.store.removeBook(again.a.id);
  for (const table of ['accounts', 'people', 'entries', 'shares', 'phones', 'unsent']) assert.equal((await again.a.db.all(`SELECT count(*) n FROM ${table}`))[0].n, 0, table);
}

/** A phone joins in the same moment as another one is removed. It gets no key, so it must say so and keep no half account. */
async function joinDuringRemoval() {
  const { server, a, b } = await pair();
  const d = await phone(server.relay, 'Phone D');
  const code = await invite(a.tools, a.id);
  let turn = 0;
  const { relay } = d.tools;
  d.tools.relay = async (r) => {
    // After it has read everything, and before it can say its name.
    if (r.do === 'sync' && ++turn === 2) await removePhone(a.tools, a.id, (await b.share()).me);
    return relay(r);
  };
  await fails(d.joinWith(code), 'badinvite');
  assert.deepEqual(await d.store.list(), []);
  await d.joinWith(await invite(a.tools, a.id));
  await settle(a, d);
  await same(a, d);
}

async function lostServer() {
  // after a year without contact the server deletes the place. Any phone brings it back, and both can use it
  const { server, a, b } = await pair();
  const { place, epoch } = await a.share();
  const d = server.state.places.get(place)!;
  const sql: Sql = (q, ...args) => d.prepare(q).all(...args) as any[];
  assert.ok(expires(sql)! > server.state.now + 364 * 864e5);
  server.state.now += 100 * 864e5;
  await a.sync();
  assert.ok(expires(sql)! > server.state.now + 364 * 864e5, 'using it starts the year again');
  server.state.places.delete(place);
  await a.add('Emma', 1, 'a later'); await b.add('Emma', 2, 'b later');
  await settle(b, a);
  await same(a, b);
  assert.ok(await a.entry('b later') && await b.entry('a later'));
  assert.notEqual((await a.share()).epoch, epoch);
  assert.deepEqual(await a.names(), ['Phone A', 'Phone B']);
  const later = await phone(server.relay, 'Later');
  await later.joinWith(await invite(b.tools, b.id));
  await same(a, later); // everything is on the server again, not only what changed since

  // records that were changed, or put in the place of others, are refused and not skipped
  const at = server.state.places.get(place)!;
  await b.add('Emma', 3, 'one'); await b.add('Emma', 4, 'two'); await b.sync();
  const [r1, r2] = at.prepare('SELECT slot, blob FROM records ORDER BY seq DESC LIMIT 2').all() as any[];
  const put = at.prepare('UPDATE records SET blob = ? WHERE slot = ?');
  put.run(r2.blob, r1.slot);
  await fails(a.sync(), 'unknown');
  put.run(r1.blob.replace(/^../, (x: string) => (x === '00' ? '11' : '00')), r1.slot);
  await fails(a.sync(), 'unknown');
  const share = await a.share();
  put.run(await lock(c, share.key, { v: 2 }), r1.slot);
  await fails(a.sync(), 'newer');
  put.run(r1.blob, r1.slot);
  assert.equal(await a.sync(), 'changed');
  await same(a, b);
}

async function large() {
  // more than one request and more than one answer, a very long description, and characters of every kind
  const server = fakeRelay();
  const a = await phone(server.relay, 'A');
  const b = await phone(server.relay, 'B');
  const rows = Array.from({ length: 1250 }, (_, i) => [i + 0.01, '', 46000, i % 200 ? `n${i}` : `€漢😀"\\${'é'.repeat(32_000)}${i}`]);
  a.id = await a.store.create('Large', [{ name: 'Emma', rows }]);
  await startSharing(a.tools, a.id, a.name);
  await b.joinWith(await invite(a.tools, a.id));
  await same(a, b);
  assert.deepEqual((await b.book()).people[0].entries.map((e) => e.raw), rows);
  // a description that is too long is refused before anything is shared, instead of stopping the sync later
  const long = await a.store.create('Long', [{ name: 'Emma', rows: [[1, '', '', 'x'.repeat(300_000)]] }]);
  await fails(startSharing(a.tools, long, a.name), 'sharefull');
  assert.equal(await a.store.sharing.get(long), null);
  // the longest text the form takes, of the characters that need the most room
  await a.store.add(a.id, (await a.book()).people[0], { kind: 'in', amount: 1, date: null, note: `x${'\u0001'.repeat(39_998)}x` });
  await settle(a, b);
  await same(a, b);
  const place = (await a.share()).place;
  const tokens = await a.share();
  const ask = (body: object) => server.relay({ place, token: tokens.token, ...body });
  assert.equal((await ask({ do: 'sync', token: '0'.repeat(64), epoch: '', after: 0, put: [] })).error, 'removed');
  // too much for one place: refused as a whole
  const full = (await ask({ do: 'sync', epoch: tokens.epoch, after: tokens.after, put: [] })).after;
  server.state.places.get(place)!.exec(`UPDATE place SET bytes = ${LIMITS.bytes}`);
  await a.add('Emma', 1, 'too much');
  await fails(a.sync(), 'sharefull');
  assert.equal((await ask({ do: 'sync', epoch: tokens.epoch, after: tokens.after, put: [] })).after, full);
  assert.equal(await a.unsent(), 1);
  for (const bad of [null, {}, { place: 'x' }, { place, do: 'sync', token: 'x' }, { place, do: 'create', phones: [] }, { place, do: 'nope', token: '0'.repeat(64) },
    { place, do: 'sync', token: '0'.repeat(64), epoch: '', after: -1, put: [] }, { place, do: 'sync', token: '0'.repeat(64), epoch: '', after: 0, put: [{ slot: 'x', blob: '00' }] }]) assert.equal(await readAsk(bad), null);
}

export async function shareTests() {
  await basics();
  await conflicts();
  await chaos();
  await invitations();
  await removing();
  await joinDuringRemoval();
  await lostServer();
  await large();
}
