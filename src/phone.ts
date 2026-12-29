/** Opens the encrypted database on the phone, and makes and reads encrypted copies of it for a backup. */
import { getRandomBytes, randomUUID } from 'expo-crypto';
import { File } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { defaultDatabaseDirectory, openDatabaseAsync, SQLiteDatabase } from 'expo-sqlite';
import { copies, shareFile, stamp } from './files';
import { countChanges, Db, Listed, PhoneStore, phoneStore, setUp, TABLES, VERSION } from './phoneStore';
import { AppError } from './book';

const FILE = 'pairwren.db';
const KEY = 'pairwren.db.key';
const folder = String(defaultDatabaseDirectory);
const dbFile = (name = FILE) => new File(`file://${folder}/${name}`);
const pathOf = (f: File) => decodeURIComponent(f.uri.replace(/^file:\/\//, ''));
const text = (s: string) => `'${s.replace(/'/g, "''")}'`;

const wrap = (d: SQLiteDatabase): Db => ({
  run: async (sql, args = []) => { const r = await d.runAsync(sql, args); return { lastId: r.lastInsertRowId, changes: r.changes }; },
  all: (sql, args = []) => d.getAllAsync(sql, args),
});

/** Fails when the key is wrong. Never opens a database without encryption: PRAGMA key does nothing in a build without SQLCipher. */
async function openEncrypted(name: string, dir: string, key: string): Promise<SQLiteDatabase> {
  const d = await openDatabaseAsync(name, { useNewConnection: true }, dir);
  try {
    if (!(await d.getAllAsync('PRAGMA cipher_version')).length) throw new AppError('unknown', 'this build has no encryption');
    await d.execAsync(`PRAGMA key = ${key}`);
    await d.getAllAsync('SELECT count(*) FROM sqlite_master');
    return d;
  } catch (e) { await d.closeAsync().catch(() => {}); throw e; }
}

let main: SQLiteDatabase | null = null;
const closeMain = async () => { await main?.closeAsync().catch(() => {}); main = null; };

export async function openPhone(): Promise<PhoneStore> {
  let key = await SecureStore.getItemAsync(KEY);
  if (!key) {
    // The key is gone but the data is there, for example after moving to a new phone. A new key could not open it.
    if (dbFile().exists) throw new AppError('nokey');
    key = [...getRandomBytes(32)].map((b) => b.toString(16).padStart(2, '0')).join('');
    await SecureStore.setItemAsync(KEY, key, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
    if ((await SecureStore.getItemAsync(KEY)) !== key) throw new AppError('unknown', 'the key could not be saved');
  }
  await closeMain(); // of an earlier try
  main = await openEncrypted(FILE, folder, `"x'${key}'"`);
  const db = wrap(main);
  await setUp(db);
  return phoneStore(db, randomUUID);
}

/**
 * Starts with an empty database. The one that cannot be opened is set aside, not deleted.
 * The new one uses the same key, so a later version of the app can still open the old one.
 */
export async function startFresh(): Promise<PhoneStore> {
  await closeMain();
  const aside = `unreadable-${Date.now()}.db`;
  // An unfinished change is in the file beside it, which SQLite finds by its name.
  for (const end of ['-journal', '-wal', '-shm', '']) { const f = dbFile(FILE + end); if (f.exists) f.move(dbFile(aside + end)); }
  if (!(await SecureStore.getItemAsync(KEY).catch(() => null))) await SecureStore.deleteItemAsync(KEY); // missing or unreadable
  return openPhone();
}

const COUNT = 'SELECT (SELECT count(*) FROM accounts) a, (SELECT count(*) FROM people) p, (SELECT count(*) FROM entries) e, (SELECT total(b) - total(a) FROM entries) t';

/** What opens a copy. SQLCipher takes text as a password, and x'...' as the key itself. */
const passwordOf = (password: string) => password.normalize('NFC');
const rawKey = (hex: string) => `x'${hex}'`;

/** Writes every account on this phone to a new encrypted file and checks it. The settings of the app are not in it. */
async function writeCopy(store: PhoneStore, file: File, secret: string) {
  const db = wrap(main!);
  const { counted, changes } = await store.alone(async () => {
    await db.run('ATTACH DATABASE ? AS backup KEY ?', [pathOf(file), secret]);
    try {
      for (const [name, columns] of Object.entries(TABLES)) {
        await db.run(`CREATE TABLE backup.${name} ${columns}`);
        await db.run(`INSERT INTO backup.${name} SELECT * FROM main.${name}`);
      }
      await db.run(`PRAGMA backup.user_version = ${VERSION}`);
      return { counted: (await db.all(COUNT))[0], changes: await countChanges(db) };
    } finally { await db.run('DETACH DATABASE backup'); }
  });
  const check = await readCopy(file, secret, (b) => b.all(COUNT));
  if (JSON.stringify(check[0]) !== JSON.stringify(counted)) throw new AppError('unknown', 'the backup does not match');
  return { changes, accounts: Number(counted.a) };
}

async function readCopy<R>(file: File, secret: string, work: (db: Db) => Promise<R>): Promise<R> {
  const path = pathOf(file);
  const cut = path.lastIndexOf('/');
  let d: SQLiteDatabase;
  try { d = await openEncrypted(path.slice(cut + 1), path.slice(0, cut), text(secret)); } catch (e) {
    throw e instanceof AppError ? e : new AppError('badpass');
  }
  try {
    const db = wrap(d);
    const [{ user_version: found }] = await db.all('PRAGMA user_version');
    if (found > VERSION) throw new AppError('newer');
    if (found < 1) throw new AppError('badbackup');
    return await work(db);
  } finally { await d.closeAsync().catch(() => {}); }
}

/** A backup file for the person to keep somewhere. Opens the share window. */
export const backUpFile = (store: PhoneStore, password: string) =>
  shareFile(`Pairwren-backup-${stamp()}.pairwren`, 'application/octet-stream', async (file) => { await writeCopy(store, file, passwordOf(password)); });
export const restoreFile = (store: PhoneStore, uri: string, password: string) => readCopy(new File(uri), passwordOf(password), store.restore);

/** The same copy, as bytes and locked with a random key. */
export const copyBytes = (store: PhoneStore, key: string) => copies(async (file) => {
  const made = await writeCopy(store, file, rawKey(key));
  return { ...made, data: await file.bytes() };
});
export const restoreBytes = (store: PhoneStore, data: Uint8Array, key: string): Promise<Listed[]> => copies(async (file) => {
  file.create();
  file.write(data);
  return readCopy(file, rawKey(key), store.restore);
});
