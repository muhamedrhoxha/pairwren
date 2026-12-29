import { dropToken, getToken } from './auth';
import { AppError } from './book';
import type { Call } from './drive';

async function send(token: string, [method, url, body, read = 'json']: Parameters<Call>) {
  const bytes = body instanceof Uint8Array;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), bytes || read === 'bytes' ? 120_000 : 20_000);
  try {
    const res = await fetch(url, {
      method,
      signal: ctl.signal,
      // no-store: without it Android keeps the answers in an unencrypted cache folder.
      headers: { Authorization: `Bearer ${token}`, 'Cache-Control': 'no-store', ...(body ? { 'Content-Type': bytes ? 'application/octet-stream' : 'application/json' } : {}) },
      body: body && (bytes ? (body as any) : JSON.stringify(body)),
    });
    if (res.ok && read === 'bytes') return { status: res.status, data: new Uint8Array(await res.arrayBuffer()) };
    return { status: res.status, data: await res.json().catch(() => ({})) }; // a delete has no answer
  } catch {
    throw new AppError('network');
  } finally {
    clearTimeout(timer);
  }
}

export const google: Call = async (...request) => {
  let token = await getToken();
  let res = await send(token, request);
  if (res.status === 401) {
    // Rejected before doing anything, so repeating with a fresh token is safe.
    await dropToken(token);
    token = await getToken();
    res = await send(token, request);
  }
  if (res.status < 300) return res.data;
  const err = res.data?.error ?? {};
  const text = JSON.stringify(err);
  if (res.status === 401) throw new AppError('auth');
  if (res.status === 404) throw new AppError('notfound');
  if (res.status === 429 || res.status >= 500 || /rateLimitExceeded/i.test(text)) throw new AppError('busy');
  if (/storageQuotaExceeded/.test(text)) throw new AppError('full');
  if (/insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficient authentication scopes/i.test(text)) throw new AppError('scope');
  throw new AppError('unknown', err.message);
};
