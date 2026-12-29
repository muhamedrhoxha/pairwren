/** What the phone has and Node has not. */
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Crypto } from '../src/envelope';
import { Db, phoneStore, setUp } from '../src/phoneStore';

export const fails = (p: Promise<any>, code: string) => assert.rejects(p, (e: any) => e.code === code);

/** The phone's SQL on Node's SQLite, without the encryption. */
export async function memoryDb() {
  const { db } = emptyDb();
  await setUp(db);
  let n = 0;
  return { db, store: phoneStore(db, () => `id${++n}`) };
}
export function emptyDb() {
  const d = new DatabaseSync(':memory:');
  const db: Db = {
    run: async (sql, args = []) => { const r = d.prepare(sql).run(...args); return { lastId: Number(r.lastInsertRowid), changes: Number(r.changes) }; },
    all: async (sql, args = []) => d.prepare(sql).all(...args) as any[],
  };
  return { db };
}

/** A database as version 1 or 2 of the tables left it. Written out, so later changes to the tables do not change it. */
export async function oldDb(version: 1 | 2) {
  const { db } = emptyDb();
  for (const sql of [
    `CREATE TABLE accounts (id TEXT PRIMARY KEY, title TEXT NOT NULL${version === 2 ? ', currency TEXT' : ''})`,
    'CREATE TABLE people (id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, name TEXT NOT NULL, hidden INTEGER NOT NULL)',
    'CREATE TABLE entries (id INTEGER PRIMARY KEY AUTOINCREMENT, person INTEGER NOT NULL, a, b, c, d)',
    'CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
    'CREATE INDEX people_account ON people (account)',
    'CREATE INDEX entries_person ON entries (person)',
    `INSERT INTO accounts VALUES ('phone-1', 'Old'${version === 2 ? ", 'USD'" : ''})`,
    "INSERT INTO people (account, name, hidden) VALUES ('phone-1', 'A', 0), ('phone-1', 'B', 1)",
    "INSERT INTO entries (person, a, b, c, d) VALUES (1, 5, '', 44432, 'x'), (1, '', '7 euro', '', 'y'), (2, 1.5, '', '', '')",
    "INSERT INTO settings VALUES ('k', 'v'), ('changes', '4')",
    `PRAGMA user_version = ${version}`,
  ]) await db.run(sql);
  return { db };
}


export const nodeCrypto: Crypto = {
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
