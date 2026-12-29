/**
 * Sharing an account between phones, through a server that cannot read it (relay/). Without anything of the phone itself,
 * so the tests run two pretend phones against the real server code.
 *
 * Every record is locked with the key of the account before it leaves the phone. The key travels only in the QR code.
 * The server gets: a random place, hashes that stand for records, the locked records, and a token per phone.
 */
import { x25519 } from '@noble/curves/ed25519.js';
import { strFromU8, strToU8 } from 'fflate';
import { AppError } from './book';
import { Crypto, fromHex, toHex } from './envelope';
import { isStamp, Kind, Phone, Rec, Share, ShareStore, stampOf } from './shareStore';

/** Sends one request to the server and returns its answer. Fails with network or busy. */
export type Relay = (request: Record<string, unknown>) => Promise<any>;
export type Tools = { relay: Relay; crypto: Crypto; store: ShareStore };

const VERSION = 1; // of a record. A higher one was written by a newer version of the app.
const MOST_PHONES = 5;
const BATCH = 100; // the server takes no more in one request
const BATCH_SIZE = 700_000;
const SMALLEST = 256;
const LONGEST = 262_144; // one record. As hex it must stay under what the server takes

const hashText = async (c: Crypto, s: string) => toHex(await c.sha256(strToU8(s)));
const passOf = (c: Crypto, token: string) => hashText(c, token); // the server does the same with the token
const slotOf = (c: Crypto, key: string, uid: string) => hashText(c, `pairwren record|${key}|${uid}`);

/** Filled up with spaces to 256 bytes, or 512, 1024 and so on, so the size says little. JSON ignores them. */
export async function lock(c: Crypto, key: string, data: unknown): Promise<string> {
  const plain = strToU8(JSON.stringify(data));
  if (plain.length > LONGEST) throw new AppError('sharefull');
  let size = SMALLEST;
  while (size < plain.length) size *= 2;
  const full = new Uint8Array(size).fill(32);
  full.set(plain);
  return c.seal(fromHex(key), full).then(toHex);
}
export const open = async (c: Crypto, key: string, sealed: string) => JSON.parse(strFromU8(await c.open(fromHex(key), fromHex(sealed))));

const written = (r: Rec) => ({ v: VERSION, kind: r.kind, uid: r.uid, stamp: r.stamp, ...(r.gone ? { gone: true } : {}), data: r.data });
const lockRec = async (c: Crypto, key: string, r: Rec) => ({ slot: await slotOf(c, key, r.uid), blob: await lock(c, key, written(r)) });

const text = (v: unknown) => typeof v === 'string';
const GOOD: Record<Kind, (d: any, gone: boolean) => boolean> = {
  account: (d) => text(d.title) && (d.currency === null || text(d.currency)),
  phone: (d, gone) => gone || (text(d.name) && /^[0-9a-f]{64}$/.test(d.lock) && /^[0-9a-f]{64}$/.test(d.pass)),
  person: (d, gone) => gone || (text(d.name) && typeof d.hidden === 'boolean'),
  entry: (d) => text(d.person) && Array.isArray(d.cells) && d.cells.length === 4 && d.cells.every((v: unknown) => text(v) || Number.isFinite(v)),
};
/** Fails loudly: a record that is skipped would be money that is missing without anyone knowing. */
async function openRec(c: Crypto, key: string, { slot, blob }: { slot: string; blob: string }): Promise<Rec> {
  const bad = new AppError('unknown', 'a shared record could not be read');
  let r: any;
  try { r = await open(c, key, blob); } catch { throw bad; }
  if (r?.v > VERSION) throw new AppError('newer');
  const gone = r?.gone === true;
  // The server could put a record in the place of another one, but the id inside gives it away.
  if (!r || !Object.hasOwn(GOOD, r.kind) || !text(r.uid) || !isStamp(r.stamp) || !r.data || !GOOD[r.kind as Kind](r.data, gone) || (await slotOf(c, key, r.uid)) !== slot) throw bad;
  return { kind: r.kind, uid: r.uid, stamp: r.stamp, gone, data: r.data };
}

const failure = (error: string) => new AppError(
  error === 'busy' || error === 'behind' ? 'sharebusy' : error === 'full' ? 'sharefull' : error === 'crowded' ? 'crowded' : error === 'invite' ? 'badinvite' : 'unknown', error);
const ask = async (relay: Relay, request: Record<string, unknown>) => { const r = await relay(request); if (r.error) throw failure(r.error); return r; };

const newPlace = (c: Crypto) => ({ place: toHex(c.random(16)), key: toHex(c.random(32)) });
/** This phone, as the others will know it. */
const newMe = (c: Crypto) => {
  const secret = c.random(32);
  return { me: toHex(c.random(16)), token: toHex(c.random(32)), secret: toHex(secret), lock: toHex(x25519.getPublicKey(secret)) };
};
const introduce = async (c: Crypto, me: ReturnType<typeof newMe>, name: string): Promise<Phone> => ({ uid: me.me, name, lock: me.lock, pass: await passOf(c, me.token) });

/** Starts sharing an account. Nothing is sent yet: sync does that. */
export async function startSharing({ crypto: c, store }: Tools, account: string, phoneName: string) {
  // An imported description can be too long for the server. Better to say so now than to stop halfway. 100: room for a stamp.
  if ((await store.everything(account)).some((r) => strToU8(JSON.stringify(written(r))).length > LONGEST - 100)) throw new AppError('sharefull');
  const me = newMe(c);
  await store.start(account, { ...newPlace(c), ...me, epoch: '', after: 0 }, await introduce(c, me, phoneName));
}

/** How a removal reaches the phones that stay: the new key, locked for each of them alone. The removed phone cannot open any. */
type Move = { v: number; from: string; to: Record<string, string> };
const moveKey = async (c: Crypto, shared: Uint8Array, from: string, to: string) => hashText(c, `pairwren move|${toHex(shared)}|${from}|${to}`);

/** The new place, or null when it is not for this phone. */
async function openMove(c: Crypto, share: Share, moved: string): Promise<Pick<Share, 'place' | 'key' | 'token'> | null> {
  const m: Move = await open(c, share.key, moved);
  if (m.v > VERSION) throw new AppError('newer');
  const mine = m.to[share.me];
  if (!mine) return null;
  const secret = fromHex(share.secret);
  const { place, key, token } = await open(c, await moveKey(c, x25519.getSharedSecret(secret, fromHex(m.from)), m.from, toHex(x25519.getPublicKey(secret))), mine);
  return { place, key, token };
}

/** same: nothing new. changed: the account looks different now. ended: this phone was removed. off: it was not shared. */
export type Synced = 'same' | 'changed' | 'ended' | 'off';

/** Reads what is new and sends what is waiting, until both sides have the same. */
export async function sync({ relay, crypto: c, store }: Tools, account: string): Promise<Synced> {
  let changed = false;
  let more = true; // the first request only reads when this phone knows nothing yet
  for (let turn = 0; turn < 5000; turn++) {
    const share = await store.get(account);
    if (!share) return 'off';
    const { place, key, token, epoch, after } = share;
    if (turn === 0) more = epoch === '';
    const recs: Rec[] = [];
    const put: { slot: string; blob: string }[] = [];
    if (!more) {
      let size = 0;
      for (const r of await store.unsent(account, BATCH)) {
        const locked = await lockRec(c, key, r);
        size += locked.blob.length;
        if (put.length && size > BATCH_SIZE) break;
        recs.push(r); put.push(locked);
      }
    }
    const r = await relay({ do: 'sync', place, token, epoch, after, put });
    if (r.error === 'missing') {
      // Shared for the first time, or not used for a year. Every phone may come in again, with the token it has.
      const made = await relay({ do: 'create', place, phones: (await store.phones(account)).map((p) => p.pass) });
      if (made.error && made.error !== 'exists') throw failure(made.error); // exists: another phone was just ahead
      continue;
    }
    if (r.error === 'removed') { await store.end(account); return 'ended'; }
    if (r.error) throw failure(r.error);
    if (r.moved) {
      const to = await openMove(c, share, r.moved);
      if (!to) { await store.end(account); return 'ended'; }
      await store.move(account, { ...to, epoch: '', after: 0 });
      more = true;
      continue;
    }
    if (r.stored) {
      if (!put.length) return changed ? 'changed' : 'same';
      await store.sent(account, recs, after + put.length);
      continue;
    }
    const got: Rec[] = [];
    for (const item of r.items) got.push(await openRec(c, key, item));
    if (await store.merge(account, got, r.epoch, r.after)) changed = true;
    more = r.more;
  }
  throw new AppError('sharebusy');
}

const CODE = 'PAIRWREN-SHARE1';
/** What the QR code holds. Capitals and digits only, which makes the smallest code. */
const writeCode = (place: string, key: string, invite: string) => `${CODE}:${place}:${key}:${invite}`.toUpperCase();
function readCode(code: string) {
  const [name, place, key, invite, ...rest] = code.trim().split(':');
  if (/^PAIRWREN-SHARE\d+$/.test(name) && name !== CODE) throw new AppError('newer');
  if (name !== CODE || rest.length || !/^[0-9A-F]{32}$/.test(place ?? '') || !/^[0-9A-F]{64}$/.test(key ?? '') || !/^[0-9A-F]{64}$/.test(invite ?? '')) throw new AppError('badinvite');
  return { place: place.toLowerCase(), key: key.toLowerCase(), invite: invite.toLowerCase() };
}

/** The text for a QR code that lets one more phone in, once, for ten minutes. An earlier code stops working. */
export async function invite(tools: Tools, account: string): Promise<string> {
  const { relay, crypto: c, store } = tools;
  if ((await sync(tools, account)) === 'ended') throw new AppError('removed');
  const share = await store.get(account);
  if (!share) throw new AppError('notfound');
  const phones = await store.phones(account);
  if (phones.length >= MOST_PHONES) throw new AppError('crowded');
  const secret = toHex(c.random(32));
  const r = await ask(relay, { do: 'invite', place: share.place, token: share.token, invite: await hashText(c, secret), phones: phones.map((p) => p.pass) });
  if (r.moved) throw new AppError('sharebusy');
  return writeCode(share.place, share.key, secret);
}

export type Joining = ReturnType<typeof readCode> & { me: ReturnType<typeof newMe> };
/** Reads a scanned code. Keep the result for another try: the server lets the same phone in twice, but no other. */
export const readInvite = (c: Crypto, code: string): Joining => ({ ...readCode(code), me: newMe(c) });

/** Brings the account to this phone, all of it or nothing. Returns its id. */
export async function join(tools: Tools, { place, key, invite: secret, me }: Joining, phoneName: string): Promise<string> {
  const { relay, crypto: c, store } = tools;
  for (const account of await store.list()) if ((await store.get(account))?.place === place) throw new AppError('already');
  let r = await relay({ do: 'join', place, token: me.token, invite: secret });
  if (r.error) throw failure(r.error === 'missing' ? 'invite' : r.error);
  const { uid, ...data } = await introduce(c, me, phoneName);
  const mine: Rec = { kind: 'phone', uid, stamp: stampOf(Date.now(), uid), gone: false, data };
  const recs = new Map<string, Rec>(); // by id: a record that changes meanwhile comes twice, the newest last
  let [epoch, after, all] = ['', 0, false];
  // Reads everything, and then says its name in the same breath: a phone that nobody knows would get no key when another one is removed.
  for (let turn = 0; turn < 5000; turn++) {
    r = await relay({ do: 'sync', place, token: me.token, epoch, after, put: all ? [await lockRec(c, key, mine)] : [] });
    if (r.moved || r.error === 'removed' || r.error === 'missing') throw new AppError('badinvite');
    if (r.error) throw failure(r.error);
    if (r.stored) return store.join({ place, key, ...me, epoch, after: r.after }, [...recs.values(), mine]);
    if (epoch && r.epoch !== epoch) recs.clear(); // another copy, which is read from its start
    for (const item of r.items) { const rec = await openRec(c, key, item); recs.set(rec.uid, rec); }
    ({ epoch, after } = r);
    all = !r.more;
  }
  throw new AppError('sharebusy');
}

/** Removes another phone: the rest goes on in a new place with a new key, and the old place keeps only the way there. */
export async function removePhone(tools: Tools, account: string, uid: string): Promise<void> {
  const { relay, crypto: c, store } = tools;
  for (let turn = 0; turn < 3; turn++) {
    if ((await sync(tools, account)) === 'ended') throw new AppError('removed');
    const share = await store.get(account);
    if (!share) throw new AppError('notfound');
    if (uid === share.me) throw new AppError('unknown', 'a phone cannot remove itself');
    const phones = await store.phones(account);
    const gone = phones.find((p) => p.uid === uid);
    if (!gone) return; // someone else was faster

    const to = newPlace(c);
    const stay: (Phone & { token: string })[] = [];
    for (const p of phones) if (p !== gone) { const token = toHex(c.random(32)); stay.push({ ...p, token, pass: await passOf(c, token) }); }
    const news: Rec[] = [{ kind: 'phone', uid, stamp: await store.stamp(account), gone: true, data: {} }];
    for (const { uid: id, name, lock: l, pass } of stay) news.push({ kind: 'phone', uid: id, stamp: await store.stamp(account), gone: false, data: { name, lock: l, pass } });
    const mine = stay.find((p) => p.uid === share.me);
    if (!mine) throw new AppError('unknown', 'this phone is not in the list');

    // First everything goes to the new place. Until the old one says so, nobody uses it.
    const { epoch } = await ask(relay, { do: 'create', place: to.place, phones: stay.map((p) => p.pass) });
    const changed = new Set(news.map((r) => r.uid));
    const all = [...news, ...(await store.everything(account)).filter((r) => !changed.has(r.uid))];
    let after = 0;
    let put: { slot: string; blob: string }[] = [];
    let size = 0;
    const flush = async () => {
      if (!put.length) return;
      const r = await ask(relay, { do: 'sync', place: to.place, token: mine.token, epoch, after, put });
      if (!r.stored) throw new AppError('sharebusy');
      after += put.length;
      put = []; size = 0;
    };
    for (const r of all) {
      const locked = await lockRec(c, to.key, r);
      if (put.length === BATCH || size + locked.blob.length > BATCH_SIZE) await flush();
      put.push(locked);
      size += locked.blob.length;
    }
    await flush();

    const once = c.random(32);
    const from = toHex(x25519.getPublicKey(once));
    const move: Move = { v: VERSION, from, to: {} };
    for (const p of stay) move.to[p.uid] = await lock(c, await moveKey(c, x25519.getSharedSecret(once, fromHex(p.lock)), from, p.lock), { ...to, token: p.token });
    const r = await relay({ do: 'move', place: share.place, token: share.token, epoch: share.epoch, after: share.after, blob: await lock(c, share.key, move), drop: [gone.pass] });
    if (!r.error && !r.moved) return store.move(account, { ...to, token: mine.token, epoch, after }, news);
    // Another phone changed something in between. The new place was not used, so start again.
    for (const p of stay) await relay({ do: 'leave', place: to.place, token: p.token }).catch(() => {});
    if (r.error && r.error !== 'behind') throw failure(r.error);
  }
  throw new AppError('sharebusy');
}

/** Stops sharing on this phone. The account stays here, and the other phones go on. */
export async function leave(tools: Tools, account: string): Promise<void> {
  const { relay, crypto: c, store } = tools;
  for (let turn = 0; turn < 3; turn++) {
    await sync(tools, account); // sends what is waiting
    const share = await store.get(account);
    if (!share) return; // removed by another phone, or an earlier try got through
    const { place, key, token, epoch, after, me } = share;
    const gone: Rec = { kind: 'phone', uid: me, stamp: await store.stamp(account), gone: true, data: {} };
    // Not kept on this phone: when it does not get through, the phone simply still shares.
    const r = await relay({ do: 'leave', place, token, epoch, after, put: [await lockRec(c, key, gone)] });
    if (r.error === 'behind') continue;
    if (r.error && r.error !== 'removed' && r.error !== 'missing') throw failure(r.error);
    return store.end(account);
  }
  throw new AppError('sharebusy');
}
