/**
 * The iPhone version has no Google Drive backup yet. Google's sign-in library for iPhone sends usage data about people to Google,
 * so it is left out of that build (`react-native.config.js`). Never import it here.
 */
import { AppError } from './book';
export const canDrive = false;
export const signIn = async (): Promise<string | null> => null;
export const signOut = async () => {};
export const getToken = async (): Promise<string> => { throw new AppError('auth'); };
export const dropToken = async (_: string) => {};
