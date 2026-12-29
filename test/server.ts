/** Checks a running server with two pretend phones and invented data: npx tsx test/server.ts http://127.0.0.1:8787/v1 */
import assert from 'node:assert/strict';
import { invite, join, leave, readInvite, removePhone, startSharing, sync } from '../src/share';
import { relayAt } from '../src/relay';
import { fails, memoryDb, nodeCrypto } from './helpers';

async function main(address: string) {
  const relay = relayAt(address);
  const phone = async () => { const { store } = await memoryDb(); return { store, tools: { relay, crypto: nodeCrypto, store: store.sharing } }; };
  const [a, b, d] = [await phone(), await phone(), await phone()];
  const rows = Array.from({ length: 230 }, (_, i) => [i + 1, '', 46000, i ? `n${i}` : 'x'.repeat(30_000)]);
  const id = await a.store.create('Test', [{ name: 'A', rows }], 'EUR');
  await startSharing(a.tools, id, 'First');
  const code = await invite(a.tools, id);
  const other = await join(b.tools, readInvite(nodeCrypto, code), 'Second');
  await fails(join(d.tools, readInvite(nodeCrypto, code), 'Third'), 'badinvite');
  const third = await join(d.tools, readInvite(nodeCrypto, await invite(b.tools, other)), 'Third');
  const look = async (p: typeof a, account: string) => (await p.store.load(account)).people.map((x) => [x.name, x.balance, x.entries.length]);
  assert.deepEqual(await look(b, other), await look(a, id));
  const [person] = (await b.store.load(other)).people;
  await b.store.add(other, person, { kind: 'out', amount: 5, date: null, note: 'b' });
  await sync(b.tools, other);
  assert.equal(await sync(a.tools, id), 'changed');
  await removePhone(a.tools, id, (await d.store.sharing.get(third))!.me);
  assert.equal(await sync(d.tools, third), 'ended');
  await sync(b.tools, other);
  assert.deepEqual(await look(b, other), await look(a, id));
  assert.deepEqual((await b.store.sharing.status(other))!.phones.map((p) => p.name).sort(), ['First', 'Second']);
  await leave(b.tools, other);
  await leave(a.tools, id); // the last one: the server deletes the account
  // not a request: refused without a word about why
  const post = (body: string) => fetch(address, { method: 'POST', body });
  assert.deepEqual([(await post('x')).status, (await post('{}')).status, (await post('x'.repeat(1_600_000))).status, (await fetch(address)).status], [400, 400, 413, 404]);
  console.log('the server works');
}
main(process.argv[2]).catch((e) => { console.error(e); process.exit(1); });
