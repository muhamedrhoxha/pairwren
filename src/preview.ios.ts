/** Hides the accounts in the app switcher, behind a full blur. */
import { enableAppSwitcherProtectionAsync } from 'expo-screen-capture';

export const hidePreview = () => { enableAppSwitcherProtectionAsync(1).catch(() => {}); };
