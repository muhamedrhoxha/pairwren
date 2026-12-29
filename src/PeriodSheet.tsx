import React, { useState } from 'react';
import { View } from 'react-native';
import { DateField } from './DateField';
import { custom, Period, period } from './find';
import { todaySerial } from './format';
import { t } from './strings';
import { Button, Chip, Sheet } from './ui';

export function PeriodSheet({ value, onChoose, onClose }: { value: Period | null; onChoose: (p: Period | null) => void; onClose: () => void }) {
  const [from, setFrom] = useState(value?.from ?? null);
  const [to, setTo] = useState(value?.to ?? null);
  return (
    <Sheet title={t.period} close={t.close} onClose={onClose}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Chip radio label={t.allTime} on={!value} onPress={() => onChoose(null)} />
        {(['month', 'lastMonth', 'year'] as const).map((name) => <Chip key={name} radio label={t[name]} on={value?.name === name} onPress={() => onChoose(period(name, todaySerial()))} />)}
      </View>
      <DateField label={t.from} value={from} onChange={setFrom} empty={t.anyDate} />
      <DateField label={t.to} value={to} onChange={setTo} empty={t.anyDate} />
      <Button label={t.apply} onPress={() => onChoose(custom(from, to))} />
    </Sheet>
  );
}
