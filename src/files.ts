/** Files the user picks or shares. Copies the app makes for that hold financial data, so they never stay behind. */
import { randomUUID } from 'expo-crypto';
import { getDocumentAsync } from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';
import { Platform } from 'react-native';
import { partsOf, todaySerial } from './format';
import { ErrorCode, AppError } from './book';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_BYTES = 20_000_000;
const web = Platform.OS === 'web';
const shared = () => new Directory(Paths.cache, 'share');
const copying = () => new Directory(Paths.cache, 'copy');

export const stamp = () => { const { y, m, d } = partsOf(todaySerial()); return [y, m, d].map((n) => String(n).padStart(2, '0')).join('-'); };
export const drop = (uri: string) => { try { if (!web) new File(uri).delete(); } catch {} };
/** The app that receives a shared file may still read it after the share window closes, so it is removed at the next start. */
export const cleanUp = () => wipe(shared());
/** Also what a picker or a backup left behind when the app was closed halfway. */
export const cleanUpAll = () => { cleanUp(); wipe(copying()); wipe(new Directory(Paths.cache, 'DocumentPicker')); };
function wipe(dir: Directory) { try { if (!web && dir.exists) dir.delete(); } catch {} }

export async function shareFile(name: string, mimeType: string, fill: (file: File) => Promise<void>) {
  cleanUp();
  shared().create({ intermediates: true });
  const file = new File(shared(), name);
  try { await fill(file); } catch (e) { cleanUp(); throw e; }
  await shareAsync(file.uri, { mimeType, dialogTitle: name });
}
/** Runs work with the path for one encrypted copy, which is removed afterwards. */
export async function copies<R>(work: (file: File) => Promise<R>): Promise<R> {
  copying().create({ intermediates: true, idempotent: true });
  const file = new File(copying(), `${randomUUID()}.db`);
  try { return await work(file); } finally { drop(file.uri); }
}
export const shareXlsx = (title: string, bytes: Uint8Array) =>
  shareFile(`${title.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 60) || 'Pairwren'}-${stamp()}.xlsx`, XLSX, async (f) => { f.create(); f.write(bytes); });

/** The chosen file, or null when the person closed the picker. */
async function pick(type: string | string[], bad: ErrorCode) {
  const picked = await getDocumentAsync({ type, copyToCacheDirectory: true });
  if (picked.canceled) return null;
  const a = picked.assets[0];
  if ((a.size ?? 0) > MAX_BYTES) { drop(a.uri); throw new AppError(bad); }
  return a;
}
export async function pickXlsx(): Promise<{ title: string; bytes: Uint8Array } | null> {
  const a = await pick([XLSX, 'application/octet-stream'], 'badfile'); // some file apps do not know the .xlsx type
  if (!a) return null;
  try {
    const bytes = new Uint8Array(await (a.file ?? new File(a.uri)).arrayBuffer()); // a.file exists only on the web
    return { title: a.name.replace(/\.xlsx$/i, ''), bytes };
  } catch {
    throw new AppError('badfile');
  } finally { drop(a.uri); }
}
export const pickBackup = async () => { const a = await pick('*/*', 'badbackup'); return a && { uri: a.uri, name: a.name }; };
