/** Google sign-in, only for the backup. The permission covers one hidden folder of this app, nothing else in the user's Drive. */
import { GoogleSignin, isErrorWithCode, statusCodes } from '@react-native-google-signin/google-signin';
import { AppError } from './book';

/** False on iPhone: see auth.ios.ts. */
export const canDrive: boolean = true;
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';

GoogleSignin.configure({
  scopes: [SCOPE],
  iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
  webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
});

/** The email, or null when the person closed the Google window. Asks only when nobody is signed in. */
export async function signIn(): Promise<string | null> {
  const known = GoogleSignin.hasPreviousSignIn() ? GoogleSignin.getCurrentUser() ?? (await silently()) : null;
  if (known?.scopes.includes(SCOPE)) return known.user.email;
  try {
    await GoogleSignin.hasPlayServices();
    const r = await GoogleSignin.signIn();
    if (r.type !== 'success') return null;
    // Google lets people sign in without ticking the box for the permission.
    if (!r.data.scopes.includes(SCOPE)) { await signOut(); throw new AppError('scope'); }
    return r.data.user.email;
  } catch (e) {
    if (e instanceof AppError) throw e;
    if (isErrorWithCode(e) && e.code === statusCodes.IN_PROGRESS) return null;
    throw new AppError('unknown', e instanceof Error ? e.message : String(e));
  }
}
const silently = () => GoogleSignin.signInSilently().then((r) => (r.type === 'success' ? r.data : null), () => null);

/** Not revokeAccess: Google then deletes the hidden folder, with the backups of the user's other phones too. */
export const signOut = () => GoogleSignin.signOut().then(() => {}, () => {});

export async function getToken(): Promise<string> {
  try {
    if (!GoogleSignin.getCurrentUser()) await GoogleSignin.signInSilently(); // after a restart
    return (await GoogleSignin.getTokens()).accessToken;
  } catch (e) {
    throw new AppError(/network|internet|offline/i.test(String(e)) ? 'network' : 'auth');
  }
}
export const dropToken = (token: string) => GoogleSignin.clearCachedAccessToken(token).then(() => {}, () => {});
