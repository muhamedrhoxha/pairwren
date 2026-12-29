/**
 * One shared account on the server: a place. Only SQL here, without anything of Cloudflare, so the app's tests run it on Node's SQLite.
 *
 * The server cannot read anything. It keeps, per place: the hashes of the tokens that may enter (one per phone), and locked
 * records. slot: a hash that stands for one record, so a new version replaces the old one. seq: the order of arrival.
 *
 * A phone may only write when it has read everything (after = head). So a record is never replaced by someone who
 * did not know the version that was there, and the phones decide which version wins, because only they can read it.
 */
type Value = string | number | null;
export type Sql = (query: string, ...args: Value[]) => Record<string, any>[];

export const LIMITS = {
  phones: 5,
  put: 100, // records in one request
  blob: 600_000, // one record, as hex
  body: 1_500_000, // one request
  page: 1_000_000, // one answer, about
  records: 40_000,
  bytes: 30_000_000, // one place
  invite: 10 * 60_000,
  unused: 365 * 864e5, // then the place is deleted
};
const DAY = 864e5;

/** What a phone asks, after the tokens were hashed. */
export type Ask =
  | { do: 'create'; epoch: string; phones: string[] }
  | { do: 'sync'; pass: string; epoch: string; after: number; put: { slot: string; blob: string }[] }
  | { do: 'invite'; pass: string; invite: string; phones: string[] }
  | { do: 'join'; pass: string; invite: string }
  | { do: 'move'; pass: string; epoch: string; after: number; blob: string; drop: string[] }
  | { do: 'leave'; pass: string; epoch: string; after: number; put: { slot: string; blob: string }[] };
/** empty: nobody is left, so the place can be deleted. */
export type Answer = { reply: Record<string, unknown>; empty?: boolean };

const TABLES = [
  'CREATE TABLE place (epoch TEXT NOT NULL, head INTEGER NOT NULL, bytes INTEGER NOT NULL, moved TEXT, seen INTEGER NOT NULL)',
  'CREATE TABLE phones (pass TEXT PRIMARY KEY, since INTEGER NOT NULL)',
  'CREATE TABLE invites (invite TEXT PRIMARY KEY, until INTEGER NOT NULL, used TEXT)',
  'CREATE TABLE records (slot TEXT PRIMARY KEY, seq INTEGER NOT NULL, blob TEXT NOT NULL)',
  'CREATE INDEX records_seq ON records (seq)',
];
const exists = (sql: Sql) => sql("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'place'").length > 0;
/**
 * When the place may be deleted, or null when there is none. Never, once the account has moved: a phone that comes back after
 * a long time must find the way. Otherwise it would start the old place again, alone or with the phone that was removed.
 * Nothing but that way is left in it.
 */
export function expires(sql: Sql): number | null {
  if (!exists(sql)) return null;
  const [{ seen, moved }] = sql('SELECT seen, moved FROM place');
  return moved === null ? seen + LIMITS.unused : Infinity;
}

const no = (error: string): Answer => ({ reply: { error } });

/** Must run as one step: all of it is saved, or nothing. */
export function answer(sql: Sql, now: number, ask: Ask): Answer {
  if (ask.do === 'create') {
    if (exists(sql)) return no('exists');
    for (const table of TABLES) sql(table);
    sql('INSERT INTO place (epoch, head, bytes, moved, seen) VALUES (?, 0, 0, NULL, ?)', ask.epoch, now);
    for (const pass of new Set(ask.phones)) sql('INSERT INTO phones (pass, since) VALUES (?, ?)', pass, now);
    return { reply: { epoch: ask.epoch } };
  }
  if (!exists(sql)) return no('missing');
  const [place] = sql('SELECT * FROM place');
  if (ask.do === 'join') {
    if (place.moved !== null) return no('invite');
    const [invite] = sql('SELECT * FROM invites WHERE invite = ? AND until > ?', ask.invite, now);
    // The same phone may ask again: the answer can get lost on the way.
    if (!invite || (invite.used !== null && invite.used !== ask.pass)) return no('invite');
    if (invite.used === ask.pass) return { reply: {} };
    if (sql('SELECT count(*) AS n FROM phones')[0].n >= LIMITS.phones) return no('crowded');
    sql('INSERT INTO phones (pass, since) VALUES (?, ?)', ask.pass, now);
    sql('UPDATE invites SET used = ? WHERE invite = ?', ask.pass, ask.invite);
    return { reply: {} };
  }

  if (!sql('SELECT 1 FROM phones WHERE pass = ?', ask.pass).length) return no('removed');
  if (now - place.seen > DAY) sql('UPDATE place SET seen = ?', now); // not on every visit: each one is a write
  const ready = 'epoch' in ask && ask.epoch === place.epoch && ask.after === place.head;
  if (ask.do === 'leave') {
    // The word that this phone is gone and the loss of its access are one step. Half of it would be a phone that nobody sees.
    if (ask.put.length) { if (!ready || place.moved !== null) return no('behind'); store(sql, place, ask.put); }
    sql('DELETE FROM phones WHERE pass = ?', ask.pass);
    return { reply: {}, empty: !sql('SELECT 1 FROM phones').length };
  }
  if (place.moved !== null) return { reply: { moved: place.moved } };

  if (ask.do === 'invite') {
    // A phone that joined but never said its name is unknown to the others. It must not take a seat for ever.
    for (const { pass } of sql('SELECT pass FROM phones WHERE since < ?', now - 6 * LIMITS.invite)) if (pass !== ask.pass && !ask.phones.includes(pass)) sql('DELETE FROM phones WHERE pass = ?', pass);
    if (sql('SELECT count(*) AS n FROM phones')[0].n >= LIMITS.phones) return no('crowded');
    sql('DELETE FROM invites'); // only the newest code works
    sql('INSERT INTO invites (invite, until, used) VALUES (?, ?, NULL)', ask.invite, now + LIMITS.invite);
    return { reply: {} };
  }
  if (ask.do === 'move') {
    if (!ready) return no('behind');
    sql('UPDATE place SET moved = ?, bytes = 0', ask.blob);
    sql('DELETE FROM records');
    sql('DELETE FROM invites');
    for (const pass of ask.drop) sql('DELETE FROM phones WHERE pass = ?', pass);
    return { reply: {} };
  }

  if (ready) {
    const head = store(sql, place, ask.put);
    return { reply: { stored: true, epoch: place.epoch, after: head, items: [], more: false } };
  }
  const from = ask.epoch === place.epoch ? ask.after : 0;
  const items: { slot: string; blob: string }[] = [];
  let after = from;
  let size = 0;
  for (const r of sql('SELECT slot, seq, blob FROM records WHERE seq > ? ORDER BY seq LIMIT 500', from)) {
    if (size && size + r.blob.length > LIMITS.page) break;
    items.push({ slot: r.slot, blob: r.blob });
    after = r.seq;
    size += r.blob.length;
  }
  if (!items.length) after = place.head;
  return { reply: { stored: false, epoch: place.epoch, after, items, more: after < place.head } };
}
/** Returns the new head. */
function store(sql: Sql, place: Record<string, any>, put: { slot: string; blob: string }[]): number {
  let { head, bytes } = place;
  if (!put.length) return head;
  for (const { slot, blob } of put) {
    const [old] = sql('SELECT length(blob) AS n FROM records WHERE slot = ?', slot);
    bytes += blob.length - (old?.n ?? 0);
    sql('INSERT INTO records (slot, seq, blob) VALUES (?, ?, ?) ON CONFLICT (slot) DO UPDATE SET seq = excluded.seq, blob = excluded.blob', slot, ++head, blob);
  }
  if (bytes > LIMITS.bytes || sql('SELECT count(*) AS n FROM records')[0].n > LIMITS.records) throw new Full();
  sql('UPDATE place SET head = ?, bytes = ?', head, bytes);
  return head;
}
/** Thrown, so that nothing of the request is kept. */
export class Full extends Error {}

const hex = (length: number) => (v: unknown): v is string => typeof v === 'string' && v.length === length && /^[0-9a-f]*$/.test(v);
const isPlace = hex(32);
const isHash = hex(64);
const isBlob = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= LIMITS.blob && /^[0-9a-f]+$/.test(v);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isEpoch = (v: unknown) => v === '' || hex(32)(v);
const listOf = (most: number, one: (v: any) => boolean) => (v: unknown): v is any[] => Array.isArray(v) && v.length <= most && v.every(one);

const hash = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Reads a request, or returns null when it is not one. Tokens and invitations are only kept as hashes. */
export async function readAsk(body: any): Promise<{ place: string; ask: Ask } | null> {
  if (!body || typeof body !== 'object' || !isPlace(body.place)) return null;
  const { place } = body;
  const phones = listOf(LIMITS.phones, isHash);
  if (body.do === 'create') {
    if (!phones(body.phones) || !body.phones.length) return null;
    const epoch = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    return { place, ask: { do: 'create', epoch, phones: body.phones } };
  }
  if (!isHash(body.token)) return null;
  const pass = await hash(body.token);
  const known = isEpoch(body.epoch) && isCount(body.after);
  const records = (most: number) => listOf(most, (r) => !!r && isHash(r.slot) && isBlob(r.blob));
  switch (body.do) {
    case 'sync':
      if (!known || !records(LIMITS.put)(body.put)) return null;
      return { place, ask: { do: 'sync', pass, epoch: body.epoch, after: body.after, put: body.put } };
    case 'invite':
      return phones(body.phones) && isHash(body.invite) ? { place, ask: { do: 'invite', pass, invite: body.invite, phones: body.phones } } : null;
    case 'join':
      return isHash(body.invite) ? { place, ask: { do: 'join', pass, invite: await hash(body.invite) } } : null;
    case 'move':
      if (!known || !isBlob(body.blob) || !phones(body.drop)) return null;
      return { place, ask: { do: 'move', pass, epoch: body.epoch, after: body.after, blob: body.blob, drop: body.drop } };
    case 'leave':
      if (body.put === undefined) return { place, ask: { do: 'leave', pass, epoch: '', after: 0, put: [] } }; // without a word to the others
      return known && records(1)(body.put) ? { place, ask: { do: 'leave', pass, epoch: body.epoch, after: body.after, put: body.put } } : null;
    default:
      return null;
  }
}
