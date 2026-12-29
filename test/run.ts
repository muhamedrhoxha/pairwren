import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Backup, fetchBackup, newBackup, removeBackup, send } from '../src/backup';
import { demoStore } from '../src/demo';
import { Call, listBackups, MOST } from '../src/drive';
import { codeSlot, Crypto, fromHex, newCode, openWithCode, pack, readCode, toHex, unpack } from '../src/envelope';
import { custom, inPeriod, matches, period, suggest } from '../src/find';
import { currencyOf, findCurrencies, known } from '../src/currency';
import { formatDate, formatMoney, parseDate, parseMoney, readDates, setMarks, toSerial, typed } from '../src/format';
import { strToU8, zipSync } from 'fflate';
import * as S from '../src/book';
import { Db, phoneStore, setUp } from '../src/phoneStore';
import { writeXlsx } from '../src/writeXlsx';
import { readXlsx } from '../src/xlsx';

const fails = (p: Promise<any>, code: string) => assert.rejects(p, (e: any) => e.code === code);

/** The phone's SQL on Node's SQLite, without the encryption. */
async function memoryDb() {
  const d = new DatabaseSync(':memory:');
  const db: Db = {
    run: async (sql, args = []) => { const r = d.prepare(sql).run(...args); return { lastId: Number(r.lastInsertRowid), changes: Number(r.changes) }; },
    all: async (sql, args = []) => d.prepare(sql).all(...args) as any[],
  };
  await setUp(db);
  let n = 0;
  return { db, store: phoneStore(db, () => `id${++n}`) };
}

/** Data and backups from before accounts had a currency: they were in euros. */
async function versionOne(store: any) {
  const old = async () => {
    const { db } = await memoryDb();
    await db.run('ALTER TABLE accounts DROP COLUMN currency');
    await db.run("INSERT INTO accounts VALUES ('phone-1', 'V1')");
    await db.run("INSERT INTO people (account, name, hidden) VALUES ('phone-1', 'A', 0)");
    await db.run("INSERT INTO entries (person, a, b, c, d) VALUES (1, 5, '', 44432, 'x')");
    await db.run('PRAGMA user_version = 1');
    return db;
  };
  const made = await store.restore(await old());
  const copy = await store.load(made[0].id);
  assert.deepEqual([copy.currency, copy.people[0].balance], ['EUR', 5], 'a backup of version 1');
  const db = await old();
  await setUp(db); await setUp(db);
  const up = await phoneStore(db, () => 'n').load('phone-1');
  assert.deepEqual([up.currency, up.people[0].balance], ['EUR', 5], 'a database of version 1');
}

async function phoneTests(old: S.Book) {
  const { db, store } = await memoryDb();
  await setUp(db); // a second start changes nothing
  const id = await store.create('Home', [{ name: 'A' }, { name: 'B' }]);
  let b = await store.load(id);
  const [a] = b.people;
  await store.add(id, a, { kind: 'out', amount: 1.11, date: 44432, note: ' =1+1 ' });
  await store.add(id, a, { kind: 'in', amount: 5, date: null, note: '' });
  b = await store.load(id);
  assert.deepEqual(b.people.map((p) => [p.name, p.balance]), [['A', 3.89], ['B', 0]]);
  assert.deepEqual(b.people[0].entries[0].raw, ['', 1.11, 44432, '=1+1']);
  const [first, second] = b.people[0].entries;
  await store.update(id, a, first, { kind: 'in', amount: 2, date: 44433, note: 'x' });
  await store.remove(id, a, second);
  await fails(store.remove(id, a, second), 'changed');
  await fails(store.update(id, b.people[1], first, { kind: 'in', amount: 9, date: null, note: '' }), 'changed');
  b = await store.load(id);
  assert.deepEqual(b.people[0].entries.map((e) => e.raw), [[2, '', 44433, 'x']]);
  assert.throws(() => store.addPerson(b, 'a'), (e: any) => e.code === 'duplicate');
  await store.addPerson(b, 'C');
  await fails(store.load('phone-nope'), 'notfound');

  // currency
  assert.equal(b.currency, undefined);
  await store.setCurrency(b, 'USD');
  assert.equal((await store.load(id)).currency, 'USD');
  await fails(store.setCurrency({ ...b, id: 'phone-nope' }, 'USD'), 'changed');

  // an import keeps odd cells, hidden tabs and totals, and the old account is not touched
  const copyId = await store.create('Copy', S.copyPeople(old));
  const copy = await store.load(copyId);
  assert.ok(S.sameTotals(old, copy));
  assert.deepEqual(copy.people.map((p) => [p.hidden, p.entries.map((e) => e.raw)]), old.people.map((p) => [p.hidden, p.entries.map((e) => e.raw)]));

  // a date typed as text counts in the filter, and the cell keeps its text until another date is chosen
  const texts = await store.create('Texts', [{ name: 'A', rows: [[1, '', '05/12/2026', 'x'], [2, '', 'soon', 'y']] }]);
  const read = async () => (await store.load(texts)).people[0];
  let p = await read();
  const december = period('month', toSerial(2026, 12, 28));
  assert.deepEqual(p.entries.map((e) => [e.date, inPeriod(e, december)]), [[toSerial(2026, 12, 5), true], [null, false]]);
  for (const e of p.entries) await store.update(texts, p, e, { kind: 'in', amount: 3, date: e.date, note: 'z' });
  p = await read();
  assert.deepEqual(p.entries.map((e) => e.raw), [[3, '', '05/12/2026', 'z'], [3, '', 'soon', 'z']]);
  await store.update(texts, p, p.entries[0], { kind: 'in', amount: 3, date: 46000, note: '' });
  await store.update(texts, p, p.entries[1], { kind: 'in', amount: 3, date: 46001, note: '' });
  assert.deepEqual((await read()).entries.map((e) => e.raw[2]), [46000, 46001]);
  await store.removeBook(texts);

  // a failed change leaves nothing behind, and changes made at the same time do not mix
  await assert.rejects(store.create('Half', [{ name: 'A' }, { name: null as any }]));
  assert.deepEqual((await store.list()).map((x) => x.title), ['Home', 'Copy']);
  await Promise.all([1, 2, 3, 4].map((amount) => store.add(id, a, { kind: 'in', amount, date: null, note: '' })).concat(store.add(id, a, { kind: 'in', amount: null as any, date: null, note: '' })));
  assert.equal((await store.load(id)).people[0].balance, 12);

  // restoring adds accounts and changes none
  const before = JSON.stringify(await store.load(id));
  const made = await store.restore(db);
  assert.deepEqual(made.map((m) => m.title), ['Home (restored)', 'Copy (restored)']);
  assert.ok(S.sameTotals(await store.load(id), await store.load(made[0].id)));
  assert.equal(JSON.stringify(await store.load(id)), before);
  assert.deepEqual([(await store.load(made[0].id)).currency, (await store.load(made[1].id)).currency], ['USD', undefined]);
  await versionOne(store);
  assert.equal((await store.list()).length, 5);
  await store.removeBook((await store.list())[4].id);
  await fails(store.restore((await memoryDb()).db), 'badbackup');
  // with every tab hidden the account would look empty
  const hidden = await store.create('Hidden', [{ name: 'A', hidden: true }, { name: 'B', hidden: true }]);
  assert.deepEqual((await store.load(hidden)).people.map((p) => p.hidden), [false, false]);
  await store.removeBook(hidden);
  await changesTest();
  await store.removeBook(copyId);
  assert.deepEqual((await store.list()).map((x) => x.title), ['Home', 'Home (restored)', 'Copy (restored)']);
  assert.equal((await db.all('SELECT count(*) n FROM entries WHERE person NOT IN (SELECT id FROM people)'))[0].n, 0);
  assert.equal(await store.getSetting('k'), null);
  await store.setSetting('k', '1'); await store.setSetting('k', '2');
  assert.equal(await store.getSetting('k'), '2');
}

/** The counter that tells whether a backup is out of date: every saved change, and nothing else. */
async function changesTest() {
  const { store } = await memoryDb();
  assert.equal(await store.changes(), 0);
  const id = await store.create('Home', [{ name: 'A' }]);
  const [a] = (await store.load(id)).people;
  await store.add(id, a, { kind: 'in', amount: 1, date: null, note: '' });
  assert.equal(await store.changes(), 2);
  await store.setSetting('k', '1');
  await store.list();
  await fails(store.remove(id, a, { row: 99 } as any), 'changed');
  assert.equal(await store.changes(), 2);
  await store.removeBook(id);
  assert.equal(await store.changes(), 3);
}

async function demoTests() {
  const store = demoStore('CHF');
  const load = () => store.load('');
  let b = await load();
  assert.deepEqual([b.currency, b.people.map((p) => p.balance)], ['CHF', [425.5, 236.8, -35]]);
  const [emma] = b.people;
  await store.add('', emma, { kind: 'in', amount: 10, date: null, note: ' x ' });
  await store.update('', emma, emma.entries[0], { kind: 'in', amount: 300, date: 44432, note: 'y' });
  await store.remove('', emma, emma.entries[1]);
  await fails(store.addPerson(b, 'emma'), 'duplicate');
  await store.addPerson(b, 'Mira');
  await store.setCurrency(b, 'USD');
  b = await load();
  assert.deepEqual([b.currency, b.people.map((p) => p.balance)], ['USD', [445.5, 236.8, -35, 0]]);
  assert.equal(b.people[0].entries.at(-1)!.note, 'x');
}

const nodeCrypto: Crypto = {
  random: (n) => new Uint8Array(randomBytes(n)),
  sha256: async (b) => new Uint8Array(createHash('sha256').update(b).digest()),
  seal: async (key, plain) => {
    const nonce = randomBytes(12);
    const x = createCipheriv('aes-256-gcm', key, nonce);
    return new Uint8Array(Buffer.concat([nonce, x.update(plain), x.final(), x.getAuthTag()]));
  },
  open: async (key, sealed) => {
    const x = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
    x.setAuthTag(sealed.subarray(-16));
    return new Uint8Array(Buffer.concat([x.update(sealed.subarray(12, -16)), x.final()]));
  },
};
const md5 = async (b: Uint8Array) => createHash('md5').update(b).digest('hex');

/** The few Drive requests the app makes. broken: what the next upload does wrong. */
function fakeDrive() {
  const files = new Map<string, { data: Uint8Array; at: number }>();
  const asked: string[] = [];
  const state = { broken: '' as '' | 'network' | 'cut', files, asked };
  let n = 0;
  const call: Call = async (method, url, body) => {
    asked.push(method);
    const id = url.match(/files\/([^?]+)/)?.[1] ?? '';
    if (method === 'POST') {
      assert.deepEqual((body as any).parents, ['appDataFolder']);
      files.set(`f${++n}`, { data: new Uint8Array(), at: ++n });
      return { id: `f${n - 1}` };
    }
    if (method === 'GET' && !id) {
      assert.match(url, /spaces=appDataFolder/);
      return { files: [...files].map(([k, f]) => ({ id: k, modifiedTime: new Date(f.at).toISOString(), size: String(f.data.length) })).sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime)) };
    }
    if (!files.has(id)) throw new S.AppError('notfound');
    if (method === 'GET') return files.get(id)!.data;
    if (method === 'DELETE') { files.delete(id); return {}; }
    if (state.broken === 'network') throw new S.AppError('network');
    const data = state.broken === 'cut' ? (body as Uint8Array).slice(0, 50) : (body as Uint8Array);
    files.set(id, { data, at: ++n });
    return { size: String(data.length), md5Checksum: await md5(data) };
  };
  return { call, state };
}

async function backupTests() {
  // the recovery code
  const code = newCode(nodeCrypto);
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{4}-){6}[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.notEqual(code, newCode(nodeCrypto));
  assert.equal(readCode(` ${code.toLowerCase().replace(/-/g, ' ')}\n`), code);
  assert.equal(readCode('OIL0-1111-1111-1111-1111-1111-1111'), '0110-1111-1111-1111-1111-1111-1111');
  assert.deepEqual([readCode(''), readCode(code.slice(1)), readCode(`${code}A`), readCode(code.replace(/.$/, 'U'))], [null, null, null, null]);

  // the locked file
  const key = toHex(nodeCrypto.random(32));
  assert.equal(toHex(fromHex(key)), key);
  const slot = await codeSlot(nodeCrypto, key, code);
  const later = { kind: 'passkey', salt: '', sealed: '00', id: 'x' }; // from a later version
  const data = Uint8Array.from([10, 0, 255, 10, 80]);
  const file = pack([later, slot], data);
  const open = unpack(file);
  assert.deepEqual([open.slots, [...open.data]], [[later, slot], [...data]]);
  assert.equal(await openWithCode(nodeCrypto, open.slots, code), key);
  await fails(openWithCode(nodeCrypto, open.slots, newCode(nodeCrypto)), 'badcode');
  await fails(openWithCode(nodeCrypto, [{ ...slot, sealed: slot.sealed.replace(/.$/, (x) => (x === '0' ? '1' : '0')) }], code), 'badcode');
  await fails(openWithCode(nodeCrypto, [later], code), 'badcode');
  const text = Buffer.from(file).toString('latin1');
  assert.ok(!text.includes(code) && !text.includes(key), 'neither the code nor the key is in the file');
  const bad = (bytes: Uint8Array, why: string) => assert.throws(() => unpack(bytes), (e: any) => e.code === why);
  bad(new Uint8Array(), 'badbackup'); bad(strToU8('hello\n[]\n'), 'badbackup'); bad(strToU8('PAIRWREN1\n{'), 'badbackup'); bad(strToU8('PAIRWREN1\n{}\n'), 'badbackup');
  bad(strToU8('PAIRWREN2\n[]\n'), 'newer');

  // to Google Drive and back
  const { call, state } = fakeDrive();
  const kept: Backup[] = [];
  const go = (b: Backup, bytes: number[], changes = 1, accounts = 1) => send(call, md5, b, { data: Uint8Array.from(bytes), changes, accounts }, async (x) => { kept.push(x); });
  const first = await newBackup(nodeCrypto, 'a@example.com');
  assert.deepEqual([first.file, first.changes, first.at], [null, -1, null]);
  assert.equal(await go(first, [1], 1, 0), first);
  assert.equal(state.asked.length, 0, 'a phone without accounts sends nothing');

  // the connection breaks after the file was made: the next try uses the same file, and the empty one is not offered
  state.broken = 'network';
  await fails(go(first, [1, 2]), 'network');
  assert.equal(kept.length, 1);
  assert.deepEqual([kept[0].file !== null, kept[0].changes, await listBackups(call)], [true, -1, []]);
  state.broken = 'cut';
  await assert.rejects(go(kept[0], [1, 2]), /complete/);
  state.broken = '';
  let b = await go(kept[0], [1, 2], 5);
  assert.deepEqual([b.file, b.changes, state.files.size, kept.length], [kept[0].file, 5, 1, 1]);
  b = await go(b, [3, 4, 5], 6);
  assert.equal(state.files.size, 1, 'the same phone replaces its own backup');

  // another phone, same Google account
  const [inDrive] = await listBackups(call);
  await fails(fetchBackup(call, nodeCrypto, b.email, inDrive.id, newCode(nodeCrypto)), 'badcode');
  const got = await fetchBackup(call, nodeCrypto, b.email, inDrive.id, b.code);
  assert.deepEqual([[...got.data], got.backup.key, got.backup.code, got.backup.file, got.backup.changes], [[3, 4, 5], b.key, b.code, null, -1]);
  const other = await go(got.backup, [9]);
  assert.notEqual(other.file, b.file);
  const list = await listBackups(call);
  assert.deepEqual(list.map((f) => f.id), [other.file, b.file], 'each phone has its own backup, the newest first');
  assert.deepEqual([...(await fetchBackup(call, nodeCrypto, '', other.file!, b.code)).data], [9], 'the same code opens both');

  // the user removed the app's data from their Drive
  state.files.clear();
  const again = await go(b, [7]);
  assert.ok(again.file !== b.file && state.files.size === 1);
  await fails(go(again, Array(MOST + 1).fill(0)), 'toobig');
  await removeBackup(call, again); await removeBackup(call, again); await removeBackup(call, first);
  assert.equal(state.files.size, 0);
}

function findTests(old: S.Book) {
  const day = toSerial(2026, 3, 15);
  const range = (p: any) => [p.from, p.to].map((n) => (n === null ? null : formatDate(n)));
  assert.deepEqual(range(period('month', day)), ['01/03/2026', '31/03/2026']);
  assert.deepEqual(range(period('lastMonth', day)), ['01/02/2026', '28/02/2026']);
  assert.deepEqual(range(period('lastMonth', toSerial(2028, 1, 31))), ['01/12/2027', '31/12/2027']);
  assert.deepEqual(range(period('month', toSerial(2027, 12, 1))), ['01/12/2027', '31/12/2027']);
  assert.deepEqual(range(period('year', day)), ['01/01/2026', '31/12/2026']);
  assert.deepEqual(range(custom(day, day - 1)), ['14/03/2026', '15/03/2026']);
  assert.equal(custom(null, null), null);
  const e = (note: string, date: number | null = day) => S.toEntry([1, '', date ?? '', note], 2)!;
  assert.deepEqual([day - 1, day, day + 0.9, day + 1, null].map((d) => inPeriod(e('', d), custom(day, day))), [false, true, true, false, false]);
  assert.deepEqual([day - 1, day, null].map((d) => inPeriod(e('', d), custom(day, null))), [false, true, false]);
  assert.ok(inPeriod(e('', null), null));
  assert.ok(matches(e('Caf\u00e9 Roma'), 'cafe r') && matches(e('x'), ' ') && !matches(e('x'), 'y'));
  const notes = ['Rent', 'rent', 'Car repair', 'Bakery', 'Rest'].map((n) => e(n));
  assert.deepEqual(suggest(notes, 're'), ['rent', 'Car repair', 'Rest']);
  assert.deepEqual([suggest(notes, 'rent'), suggest(notes, ' '), suggest(notes, 'air')], [[], [], []]);

  // an export can be imported again without losing anything
  const again = S.toBook('x', readXlsx(writeXlsx(old.people)));
  assert.ok(S.sameTotals(old, again));
  assert.deepEqual(again.people.map((p) => [p.hidden, p.entries.map((x) => x.raw)]), old.people.map((p) => [p.hidden, p.entries.map((x) => x.raw)]));
  const long = 'n'.repeat(40);
  const odd = S.personOf(1, 'a/b', true, [e('<&"> \u0001=1+1', null)]);
  const names = readXlsx(writeXlsx([odd, { ...odd, name: 'A:B' }, { ...odd, name: long }, { ...odd, name: long }]));
  assert.deepEqual(names.map((x) => [x.name, x.hidden]), [['a b', false], ['A B 2', false], ['n'.repeat(27), false], [`${'n'.repeat(27)} 2`, false]]);
  assert.equal(names[0].rows[1][3], '<&"> =1+1');
}

async function main() {
  // format
  for (const [t, n] of [['12,5', 12.5], ['12.50', 12.5], ['1.234,50', 1234.5], ['1,234.50', 1234.5], ['1.234', 1234], ['350 €', 350], ['0', null], ['-5', null], ['1.2.3', null], ['12,345,6', null], ['', null], ['abc', null]] as const)
    assert.equal(parseMoney(t, 'EUR'), n, t);
  const shown = (n: number, code?: string) => formatMoney(n, code).replace(/\u00a0/g, ' ');
  assert.equal(shown(1234567.5, 'EUR'), '1.234.567,50 €');
  assert.equal(shown(-1e-9, 'EUR'), '0,00 €');
  assert.equal(shown(-34.5, 'EUR'), '-34,50 €');
  assert.deepEqual([shown(0.1 + 0.2, 'EUR'), shown(1500, 'JPY'), shown(12.5, 'KWD'), shown(1234.5)], ['0,30 €', '1.500 ¥', '12,500 KWD', '1.234,50']);
  assert.deepEqual([shown(12.5, 'JPY'), shown(1.234, 'EUR')], ['12,5 ¥', '1,234 €'], 'an amount is never shown rounded');
  // decimals of the currency, and one mark before three digits
  const reads = (code: string | undefined, all: [string, number | null][]) => { for (const [text, n] of all) assert.equal(parseMoney(text, code), n, `${code} ${text}`); };
  reads('JPY', [['1500', 1500], ['1.500', 1500], ['12,5', null], ['1,500', null]]);
  reads('KWD', [['1,234', 1.234], ['1.234', 1234], ['0.123', 0.123], ['1,2345', null], ['12 KWD', 12]]);
  reads(undefined, [['12,50', 12.5], ['12,345', null]]);
  setMarks('.', ',');
  assert.deepEqual([shown(-1234.5, 'USD'), shown(1234.5, 'CHF'), shown(1500, 'JPY'), typed(12.5)], ['-$1,234.50', 'CHF 1,234.50', '¥1,500', '12.5']);
  reads('USD', [['1,234', 1234], ['1.234', null], ['$1,234.50', 1234.5], ['12,50', 12.5], ['1.234,50', 1234.5], ['1,234,567.8', 1234567.8]]);
  reads('KWD', [['1.234', 1.234], ['1,234', 1234]]);
  setMarks('.', '\u2019');
  assert.equal(shown(1234.5, 'CHF'), 'CHF 1\u2019234.50');
  reads('CHF', [['1\u2019234.50', 1234.5], ["1'234", 1234]]);
  setMarks(',', '.');
  assert.deepEqual([currencyOf('KWD')?.decimals, known('XXX'), known('toString'), known(5)], [3, undefined, undefined, undefined]);
  assert.deepEqual(findCurrencies('', ['CHF', 'EUR', 'CHF']).slice(0, 2).map((x) => x.code), ['CHF', 'EUR']);
  assert.deepEqual([findCurrencies('sao tome', [])[0].code, findCurrencies('zzz', []).length, findCurrencies('', []).length], ['STN', 0, 155]);
  assert.equal(toSerial(2021, 8, 24), 44432);
  assert.equal(formatDate(44432), '24/08/2021');
  assert.equal(parseDate('24.8.2021'), 44432);
  assert.equal(parseDate('31/02/2024'), null);
  // dates typed as text
  const show = (...texts: string[]) => readDates(texts).map((d) => d && formatDate(d));
  assert.deepEqual(show('05/12/2026', '28.12.2026.', '5-1-26', '2026-12-28', '28. 12. 2026', '28/12/2026 14:30', '1/1/99'),
    ['05/12/2026', '28/12/2026', '05/01/2026', '28/12/2026', '28/12/2026', '28/12/2026', '01/01/1999']);
  assert.deepEqual(show('12/05/2026', '12/28/2026'), ['05/12/2026', '28/12/2026'], 'month first');
  assert.deepEqual(show('12/05/2026', '12/28/2026', '28/12/2026'), ['12/05/2026', null, '28/12/2026'], 'mixed: the day comes first');
  assert.deepEqual(show('', 'soon', '31/02/2026', '1/2', '28/12.2026', '1/1/202', '12345'), [null, null, null, null, null, null, null]);

  // an imported file laid out like a real one: other cells beside the entries, a hidden tab, a tab that is no ledger
  const head = ['Hyrje', 'Dalje', 'Data', 'Pershkrimi', '', 'Totali', '=TOTAL'];
  const old = S.toBook('T', [
    { id: 7, name: "O'Neil", hidden: false, rows: [head, [], ['', '', '', '', '', "O'Neil", '=BAL'], [100, '', 44432, 'a'], ['', 30.1, 44432, 'b'], ['', 0.2, 44432, 'c']] },
    { id: 8, name: 'Notes', hidden: false, rows: [['hello']] },
    { id: 9, name: 'Old', hidden: true, rows: [['Hyrje', 'Dalje', 'Data', 'P\u00ebrshkrimi'], [350, '', 44432, ''], ['', 100, '', 'no date'], ['5 euro', '', '', '']] },
  ]);
  assert.deepEqual(old.skipped, ['Notes']);
  assert.deepEqual(old.people.map((p) => [p.name, p.balance, p.entries.length]), [["O'Neil", 69.7, 3], ['Old', 250, 3]]);
  assert.equal(old.people[1].entries[2].odd, true);
  assert.throws(() => S.toBook('x', [{ id: 1, name: 'Notes', hidden: false, rows: [['hello']] }]), (e: any) => e.code === 'noledger');
  assert.equal(S.personOf(1, 'M', false, [S.toEntry([1.001], 1)!, S.toEntry([1.001], 2)!]).balance, 2.002);

  // import from .xlsx
  const head4 = '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="G1"><f>X</f><v>9</v></c></row>';
  const xlsx = (wb: string, sheets: string[]) => zipSync(Object.fromEntries(Object.entries({
    'xl/workbook.xml': `<workbook>${wb}<sheets>${sheets.map((_, i) => `<sheet name="P&amp;${i}" sheetId="${i + 5}" ${i ? 'state="hidden" ' : ''}r:id="rId${i}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships>${sheets.map((_, i) => `<Relationship Id="rId${i}" Target="${i ? '/xl/' : ''}worksheets/s${i}.xml"/>`).join('')}</Relationships>`,
    'xl/sharedStrings.xml': '<sst><si><t>In</t></si><si><t>Out</t></si><si><t>Date</t></si><si><r><t>Descr</t></r><r><t xml:space="preserve">iption</t></r><rPh><t>no</t></rPh></si><si><t/></si><si><t>A &lt;b&gt; &#235;</t></si></sst>',
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/s${i}.xml`, s])),
  }).map(([k, v]) => [k, strToU8(v)])));
  const sheet = `<worksheet><cols><col min="1"/></cols><sheetData>${head4}<row r="3"><c r="A3" s="1"/><c r="B3"><f>1+1</f><v>38.200000000000003</v></c><c r="C3"><v>44432</v></c><c r="D3" t="s"><v>5</v></c></row><row r="4"><c r="A4"><f>B9*2</f></c><c r="D4" t="inlineStr"><is><t>=1+1</t></is></c></row></sheetData></worksheet>`;
  const book = S.toBook('F', readXlsx(xlsx('<workbookPr/>', [sheet, sheet.replace(/<(\/?)(\w)/g, '<$1x:$2')])));
  assert.deepEqual(book.people.map((p) => [p.name, p.hidden, p.out]), [['P&0', false, 38.2], ['P&1', true, 38.2]]);
  assert.deepEqual(book.people[0].entries.map((e) => e.raw), [['', 38.2, 44432, 'A <b> \u00eb'], ['=B9*2', '', '', '=1+1']]);
  assert.equal(book.people[0].entries[1].odd, true, 'an amount without a saved result is shown, not dropped');
  assert.equal(readXlsx(xlsx('<workbookPr date1904="1"/>', [sheet]))[0].rows[2][2], 44432 + 1462);
  await demoTests();
  await backupTests();
  assert.throws(() => readXlsx(strToU8('not a zip')), (e: any) => e.code === 'badfile');
  assert.throws(() => readXlsx(zipSync({ 'a.xml': strToU8('<a/>') })), (e: any) => e.code === 'badfile');
  await phoneTests(old);
  findTests(old);
  console.log('all tests passed');
}
main().catch((e) => { console.error(e); process.exit(1); });
