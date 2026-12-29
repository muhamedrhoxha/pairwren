/**
 * The locked file that goes to Google Drive:
 *   PAIRWREN1 <newline> a line of JSON with the slots <newline> the encrypted database
 *
 * A random key encrypts the database. Each slot holds that key, locked in its own way, so any one of them opens the backup.
 * Today there is one way, the recovery code. A passkey can become a second slot without changing older backups:
 * slots of a kind this version does not know are kept and skipped.
 * Only the slots and the encrypted data leave the phone. Never the key, the code, a name or an amount.
 */
import { AppError } from './book';

export type Slot = { kind: string; salt: string; sealed: string; [more: string]: unknown };
/** The phone's own cryptography. The tests use the one in Node. */
export type Crypto = {
  random: (n: number) => Uint8Array;
  sha256: (b: Uint8Array) => Promise<Uint8Array>;
  /** AES-256-GCM. The result starts with the nonce and ends with the tag. */
  seal: (key: Uint8Array, plain: Uint8Array) => Promise<Uint8Array>;
  /** Fails when the key is wrong or a byte was changed. */
  open: (key: Uint8Array, sealed: Uint8Array) => Promise<Uint8Array>;
};

const NAME = 'PAIRWREN';
const VERSION = '1';
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // no I, L, O or U: they look like others
const LENGTH = 28; // 140 random bits, so guessing is hopeless and no slow password function is needed

export const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
export const fromHex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((x) => parseInt(x, 16)));
const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** Written in groups of four, easy to read aloud and to type. */
export const newCode = (c: Crypto) => [...c.random(LENGTH)].map((b) => ALPHABET[b & 31]).join('').replace(/(.{4})(?=.)/g, '$1-');
/** Forgives spaces, small letters, and O, I or L typed for 0 and 1. Null when it cannot be a code. */
export function readCode(text: string): string | null {
  const s = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return s.length === LENGTH && [...s].every((x) => ALPHABET.includes(x)) ? s.replace(/(.{4})(?=.)/g, '$1-') : null;
}

const keyOf = (c: Crypto, code: string, salt: string) => c.sha256(ascii(`pairwren recovery code|${salt}|${code}`));
/** Locks the key of the backups with a recovery code. */
export async function codeSlot(c: Crypto, key: string, code: string): Promise<Slot> {
  const salt = toHex(c.random(16));
  return { kind: 'code', salt, sealed: toHex(await c.seal(await keyOf(c, code, salt), fromHex(key))) };
}

export function pack(slots: Slot[], data: Uint8Array): Uint8Array {
  const head = ascii(`${NAME}${VERSION}\n${JSON.stringify(slots)}\n`);
  const all = new Uint8Array(head.length + data.length);
  all.set(head);
  all.set(data, head.length);
  return all;
}

export function unpack(file: Uint8Array): { slots: Slot[]; data: Uint8Array } {
  const line = (from: number, most: number) => {
    const end = file.subarray(from, from + most).indexOf(10);
    if (end < 0) throw new AppError('badbackup');
    return { text: String.fromCharCode(...file.subarray(from, from + end)), next: from + end + 1 };
  };
  const first = line(0, 20);
  if (!first.text.startsWith(NAME)) throw new AppError('badbackup');
  if (first.text !== NAME + VERSION) throw new AppError('newer');
  const second = line(first.next, 20_000);
  try {
    const slots = JSON.parse(second.text);
    if (Array.isArray(slots)) return { slots, data: file.subarray(second.next) };
  } catch {}
  throw new AppError('badbackup');
}

/** The key of the backup, as hex. */
export async function openWithCode(c: Crypto, slots: Slot[], code: string): Promise<string> {
  for (const s of slots.filter((x) => x.kind === 'code')) {
    try { return toHex(await c.open(await keyOf(c, code, s.salt), fromHex(s.sealed))); } catch {}
  }
  throw new AppError('badcode');
}
