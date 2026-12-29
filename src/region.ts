import { getLocales } from 'expo-localization';
import { known } from './currency';
import { setMarks } from './format';

/** The currency of the phone's region, offered first for a new account. */
export const homeCurrency = () => known(getLocales()[0]?.currencyCode) ?? 'EUR';

/** Writes and reads numbers the way the phone does. Marks no keypad here can type are left out. */
export function applyRegion() {
  const { decimalSeparator: decimal, digitGroupingSeparator: group } = getLocales()[0] ?? {};
  if (decimal === ',') setMarks(',', group && group !== ',' ? group : '.');
  else setMarks('.', group && group !== '.' ? group : ',');
}
