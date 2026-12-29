// The web build only runs the demo. Accounts on the phone need the native encrypted database.
import { AppError } from './book';
import type { Listed, PhoneStore } from './phoneStore';
const none = async (): Promise<never> => { throw new AppError('unknown'); };
export const openPhone: () => Promise<PhoneStore> = none;
export const startFresh: () => Promise<PhoneStore> = none;
export const backUpFile = (_: PhoneStore, __: string): Promise<void> => none();
export const restoreFile = (_: PhoneStore, __: string, ___: string): Promise<Listed[]> => none();
export const copyBytes = (_: PhoneStore, __: string): Promise<{ data: Uint8Array; changes: number; accounts: number }> => none();
export const restoreBytes = (_: PhoneStore, __: Uint8Array, ___: string): Promise<Listed[]> => none();
