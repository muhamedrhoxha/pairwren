/** Asks for the phone's own fingerprint, face or PIN. */
import { authenticateAsync, getEnrolledLevelAsync, SecurityLevel } from 'expo-local-authentication';
import { Platform } from 'react-native';
import { t } from './strings';

/** False when the phone itself has no screen lock: there is nothing to ask for. */
export const canLock = async () => Platform.OS !== 'web' && (await getEnrolledLevelAsync()) !== SecurityLevel.NONE;
export async function unlock(): Promise<boolean> {
  if (!(await canLock())) return true;
  return (await authenticateAsync({ promptMessage: t.unlockPrompt })).success;
}
