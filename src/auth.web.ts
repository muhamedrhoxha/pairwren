// The web build only runs the demo. Google sign-in is native (Android and iOS).
import { AppError } from './book';
export const canDrive = true;
export const signIn = async (): Promise<string | null> => null;
export const signOut = async () => {};
export const getToken = async (): Promise<string> => { throw new AppError('auth'); };
export const dropToken = async (_: string) => {};
