import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import React, { useState } from 'react';
import { Keyboard, Platform, Pressable, View } from 'react-native';
import { formatDate, partsOf, todaySerial, toSerial } from './format';
import { t } from './strings';
import { nums, T, useTheme } from './ui';

export type DateFieldProps = { label: string; value: number | null; onChange: (v: number | null) => void; empty: string };
const toDate = (serial: number) => { const { y, m, d } = partsOf(serial); return new Date(y, m - 1, d, 12); };
const fromDate = (d: Date) => toSerial(d.getFullYear(), d.getMonth() + 1, d.getDate());

/** Opens the phone's own calendar, so there is no date format to get wrong. */
export function DateField({ label, value, onChange, empty }: DateFieldProps) {
  const c = useTheme();
  const [shown, setShown] = useState(false);
  const date = toDate(value ?? todaySerial());
  const open = () => {
    Keyboard.dismiss();
    if (Platform.OS === 'android') DateTimePickerAndroid.open({ value: date, mode: 'date', onValueChange: (_, d) => onChange(fromDate(d)) });
    else setShown(!shown);
  };
  return (
    <View style={{ gap: 6 }}>
      <T size={14} dim>{label}</T>
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 50, borderRadius: 12, borderWidth: 1, backgroundColor: c.card, borderColor: c.line }}>
        <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={`${label}, ${value === null ? empty : formatDate(value)}`} style={{ flex: 1, minHeight: 48, justifyContent: 'center', paddingLeft: 14 }}>
          <T size={17} dim={value === null} style={nums}>{value === null ? empty : formatDate(value)}</T>
        </Pressable>
        {value !== null && (
          <Pressable onPress={() => { setShown(false); onChange(null); }} accessibilityRole="button" accessibilityLabel={`${t.clear} ${label}`} style={{ width: 44, height: 48, alignItems: 'center', justifyContent: 'center' }}>
            <T dim>✕</T>
          </Pressable>
        )}
      </View>
      {shown && <DateTimePicker value={date} mode="date" display="inline" accentColor={c.in} onValueChange={(_, d) => onChange(fromDate(d))} />}
    </View>
  );
}
