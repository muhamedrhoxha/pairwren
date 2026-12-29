/** The way to the server for shared accounts. What it gets is already locked: see share.ts. */
import { AppError } from './book';
import type { Relay } from './share';

/** Built into the app, so it must never change once people share accounts. Without it the app offers no sharing. */
const ADDRESS = process.env.EXPO_PUBLIC_RELAY_URL ?? '';
export const canShare = !!ADDRESS;

export const relayAt = (address: string): Relay => async (request) => {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 30_000);
  let status = 0;
  let data: any;
  try {
    const res = await fetch(address, {
      method: 'POST',
      signal: ctl.signal,
      // no-store: without it Android keeps the answers in an unencrypted cache folder.
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      body: JSON.stringify(request),
    });
    status = res.status;
    data = await res.json().catch(() => null);
  } catch { throw new AppError('network'); } finally { clearTimeout(timer); }
  if (status === 429 || status >= 500) throw new AppError('sharebusy');
  // Only the server's own words count. A hotel's sign-in page must not look like "this phone was removed".
  if (!data || typeof data !== 'object') throw new AppError('network');
  if (status !== 200) throw new AppError('unknown', `server ${status}`);
  return data;
};
export const relay = relayAt(ADDRESS);
