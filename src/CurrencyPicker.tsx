import React, { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { currencyOf, findCurrencies } from './currency';
import { homeCurrency } from './region';
import { t } from './strings';
import { Field, Sheet, T, useTheme } from './ui';

export const nameOf = (code?: string) => { const c = currencyOf(code); return c ? `${c.name} (${c.symbol})` : t.currencyNone; };

/** Looks like a field, opens something. */
export function FieldButton({ label, text, busy, onPress }: { label: string; text: string; busy?: boolean; onPress: () => void }) {
  const c = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <T size={14} dim>{label}</T>
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${label}, ${text}`}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 50, borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, backgroundColor: c.card, borderColor: c.line, opacity: pressed ? 0.7 : 1 })}>
        <T size={17} numberOfLines={1} style={{ flex: 1 }}>{text}</T>
        {busy ? <ActivityIndicator color={c.dim} /> : <T dim>▾</T>}
      </Pressable>
    </View>
  );
}

export function CurrencyField({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <FieldButton label={t.currency} text={nameOf(value)} onPress={() => setOpen(true)} />
      {open && <CurrencySheet value={value} onClose={() => setOpen(false)} onChoose={(code) => { onChange(code); setOpen(false); }} />}
    </>
  );
}

export function CurrencySheet({ value, onChoose, onClose }: { value?: string; onChoose: (code: string) => void; onClose: () => void }) {
  const c = useTheme();
  const [search, setSearch] = useState('');
  const found = findCurrencies(search, [value, homeCurrency(), 'EUR', 'USD', 'GBP']);
  return (
    <Sheet title={t.currency} close={t.close} onClose={onClose}>
      <Field label={t.currencyFind} value={search} onChangeText={setSearch} autoCorrect={false} />
      <View>
        {found.map((x) => (
          <Pressable key={x.code} onPress={() => onChoose(x.code)} accessibilityRole="radio" accessibilityState={{ checked: x.code === value }}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, borderBottomWidth: 1, borderColor: c.line, opacity: pressed ? 0.6 : 1 })}>
            <T w={x.code === value ? '700' : '400'} style={{ flex: 1 }}>{x.name}</T>
            <T dim>{x.symbol === x.code ? x.code : `${x.code}  ${x.symbol}`}</T>
            {x.code === value && <T w="700" color={c.in}>✓</T>}
          </Pressable>
        ))}
        {!found.length && <T dim>{t.currencyNoMatch}</T>}
      </View>
    </Sheet>
  );
}
