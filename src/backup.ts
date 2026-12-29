/** The automatic backup to the user's own Google Drive: encrypted here, so neither Google nor we can read it. */
import { AppError } from './book';
import { Call, createFile, deleteFile, download, upload } from './drive';
import { codeSlot, Crypto, newCode, openWithCode, pack, Slot, toHex, unpack } from './envelope';

/**
 * Kept in the encrypted database, which is not part of a backup.
 * code: the recovery code, so it can be shown again. key: what encrypts the backups; slots: the key, locked.
 * file: this phone's own file, so two phones with the same Google account never write over each other.
 * changes: how many changes were saved when the last backup was made; -1 when there is none.
 */
export type Backup = { email: string; code: string; key: string; slots: Slot[]; file: string | null; changes: number; at: number | null };

export async function newBackup(c: Crypto, email: string): Promise<Backup> {
  const code = newCode(c);
  const key = toHex(c.random(32));
  return { email, code, key, slots: [await codeSlot(c, key, code)], file: null, changes: -1, at: null };
}

type Copy = { data: Uint8Array; changes: number; accounts: number };
/**
 * Sends a new backup and returns the new state. keep saves the state halfway, as soon as the file has an id.
 * A phone without accounts sends nothing: it must not replace a backup that has them.
 */
export async function send(call: Call, md5: (b: Uint8Array) => Promise<string>, b: Backup, copy: Copy, keep: (b: Backup) => Promise<unknown>): Promise<Backup> {
  if (!copy.accounts) return b;
  const file = pack(b.slots, copy.data);
  const sum = await md5(file);
  const start = async () => { b = { ...b, file: await createFile(call) }; await keep(b); };
  if (!b.file) await start();
  try { await upload(call, b.file!, file, sum); } catch (e) {
    if (!(e instanceof AppError && e.code === 'notfound')) throw e;
    await start(); // the user removed the app's data from their Drive
    await upload(call, b.file!, file, sum);
  }
  return { ...b, changes: copy.changes, at: Date.now() };
}

/** Opens a backup with its recovery code. The state returned continues with the same code, in a file of its own. */
export async function fetchBackup(call: Call, c: Crypto, email: string, file: string, code: string): Promise<{ data: Uint8Array; backup: Backup }> {
  const { slots, data } = unpack(await download(call, file));
  const key = await openWithCode(c, slots, code);
  return { data, backup: { email, code, key, slots, file: null, changes: -1, at: null } };
}
export const removeBackup = async (call: Call, b: Backup) => { if (b.file) await deleteFile(call, b.file); };
