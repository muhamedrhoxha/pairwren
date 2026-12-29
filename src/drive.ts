/**
 * The hidden folder of this app in the user's own Google Drive. The app cannot see any other file there,
 * and the user does not see these. Everything put into it is already encrypted.
 */
import { AppError } from './book';

export type Call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: object | Uint8Array, read?: 'json' | 'bytes') => Promise<any>;
export type Saved = { id: string; at: number; size: number };

const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
/** Google's limit for sending a file in one request. Holds tens of thousands of entries. */
export const MOST = 5_000_000;

/** An empty file. When its answer gets lost, only an empty file stays behind, which listBackups leaves out. */
export const createFile = async (call: Call): Promise<string> =>
  (await call('POST', `${FILES}?fields=id`, { name: 'pairwren-backup', mimeType: 'application/octet-stream', parents: ['appDataFolder'] })).id;

/** Replaces the whole file in one step. The one before stays when it fails halfway. */
export async function upload(call: Call, id: string, data: Uint8Array, md5: string) {
  if (data.length > MOST) throw new AppError('toobig');
  const got = await call('PATCH', `${UPLOAD}/${id}?uploadType=media&fields=size,md5Checksum`, data);
  if (Number(got.size) !== data.length || got.md5Checksum !== md5) throw new AppError('unknown', 'the backup did not arrive complete');
}

/** Newest first. Each phone has its own. */
export async function listBackups(call: Call): Promise<Saved[]> {
  const got = await call('GET', `${FILES}?spaces=appDataFolder&pageSize=100&orderBy=${encodeURIComponent('modifiedTime desc')}&fields=${encodeURIComponent('files(id,modifiedTime,size)')}`);
  return (got.files ?? []).map((f: any) => ({ id: f.id, at: Date.parse(f.modifiedTime), size: Number(f.size ?? 0) })).filter((f: Saved) => f.size > 0);
}
export const download = (call: Call, id: string): Promise<Uint8Array> => call('GET', `${FILES}/${id}?alt=media`, undefined, 'bytes');
/** Skips the bin. A file that is already gone is fine. */
export const deleteFile = (call: Call, id: string) =>
  call('DELETE', `${FILES}/${id}`).catch((e) => { if (!(e instanceof AppError && e.code === 'notfound')) throw e; });
