import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { inPeriod, matches, Period, rangeText } from './find';
import { formatDate, formatMoney } from './format';
import { PeriodSheet } from './PeriodSheet';
import { t } from './strings';
import { TextBox } from './TextBox';
import type { Book, Entry, Person } from './book';
import { Button, MAX, Notice, nums, T, useTheme } from './ui';

type Line = { p: Person; e: Entry };
const STEP = 50;
const newestFirst = (a: Line, b: Line) => (b.e.date ?? 0) - (a.e.date ?? 0) || b.e.row - a.e.row;

/** Home (no person) and one person's page share this screen. */
export function Ledger({ book, person, showHidden, notice, period, setPeriod, onExport, onBack, onPerson, onEntry, onAdd, onSettings }: {
  book: Book; person?: Person; showHidden: boolean; notice: string;
  period: Period | null; setPeriod: (p: Period | null) => void; onExport: (people: Person[]) => void;
  onBack: () => void; onPerson: (p: Person) => void; onEntry: (p: Person, e: Entry) => void; onAdd: (kind: 'in' | 'out') => void; onSettings: () => void;
}) {
  const c = useTheme();
  const money = (n: number) => formatMoney(n, book.currency);
  const pad = useSafeAreaInsets();
  // Hidden people, from an import, never count towards the total.
  const counted = person ? [person] : book.people.filter((p) => !p.hidden);
  const sum = (k: 'in' | 'out' | 'balance') => counted.reduce((n, p) => n + p[k], 0);
  const lines = counted.flatMap((p) => p.entries.map((e) => ({ p, e }))).sort(newestFirst);
  const [search, setSearch] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [limit, setLimit] = useState(person ? STEP : 8);
  const narrowed = !!period || !!search.trim();
  const found = narrowed ? lines.filter(({ e }) => inPeriod(e, period) && matches(e, search)) : lines;
  const shown = found.slice(0, narrowed ? Math.max(limit, STEP) : limit);
  const undated = period ? lines.filter(({ e }) => e.date === null && matches(e, search)).length : 0;
  const part = (k: 'in' | 'out') => found.reduce((n, { e }) => n + e[k], 0);
  const exportFound = () => {
    const keep = new Set(found.map(({ e }) => e));
    onExport(counted.map((p) => ({ ...p, entries: p.entries.filter((e) => keep.has(e)) })).filter((p) => p.entries.length));
  };
  const listed = book.people.filter((p) => showHidden || !p.hidden);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ backgroundColor: c.field, paddingTop: pad.top }}>
        <View style={[s.col, { paddingHorizontal: 20, paddingBottom: 22 }]}>
          <View style={s.bar}>
            {person && <Pressable onPress={onBack} hitSlop={10} style={s.tap} accessibilityRole="button" accessibilityLabel={t.back}><T size={28} color={c.onField}>‹</T></Pressable>}
            <T w="600" color={c.onField} numberOfLines={1} style={{ flex: 1 }}>{person ? person.name : book.title}</T>
            {!person && <Pressable onPress={onSettings} hitSlop={6} style={s.tap} accessibilityRole="button"><T size={15} color={c.onFieldDim}>{t.settings}</T></Pressable>}
          </View>
          <T size={15} color={c.onFieldDim} style={{ marginTop: 10 }}>{person ? t.balance : t.total}</T>
          <T size={44} w="800" color={c.onField} numberOfLines={1} adjustsFontSizeToFit style={nums}>{money(sum('balance'))}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 22, marginTop: 6 }}>
            <T size={15} color={c.onFieldDim} style={nums}>{t.in} {money(sum('in'))}</T>
            <T size={15} color={c.onFieldDim} style={nums}>{t.out} {money(sum('out'))}</T>
          </View>
        </View>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={[s.col, { padding: 20, paddingBottom: 28 }]} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <Notice text={notice} />
        {!person && (
          <View style={{ marginBottom: 26, marginTop: notice ? 16 : 0 }}>
            <T size={18} w="700" accessibilityRole="header" style={{ marginBottom: 4 }}>{t.people}</T>
            {listed.map((p) => (
              <Pressable key={p.id} accessibilityRole="button" onPress={() => onPerson(p)} style={({ pressed }) => [s.row, { borderColor: c.line, opacity: pressed ? 0.6 : 1 }]}>
                <View style={[s.mark, { backgroundColor: c.card }]}><T w="700">{p.name.trim().charAt(0).toUpperCase()}</T></View>
                <View style={{ flex: 1 }}>
                  <T size={17} w="600" numberOfLines={1}>{p.name}</T>
                  {p.hidden && <T size={14} dim>{t.hidden}</T>}
                </View>
                <T size={17} w="700" color={p.balance < 0 ? c.out : c.ink} style={nums}>{money(p.balance)}</T>
                <T size={20} dim>›</T>
              </Pressable>
            ))}
          </View>
        )}
        {!person && lines.length > 0 && <T size={18} w="700" accessibilityRole="header" style={{ marginBottom: 10 }}>{narrowed || limit > 8 ? t.all : t.latest}</T>}
        {lines.length > 0 && (
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 6, marginTop: person && notice ? 16 : 0 }}>
            <View style={[s.find, { flex: 1, backgroundColor: c.card }]}>
              <TextBox value={search} onChangeText={setSearch} placeholder={t.search} placeholderTextColor={c.dim} accessibilityLabel={t.search} returnKeyType="search"
                style={{ flex: 1, minHeight: 44, paddingLeft: 16, paddingVertical: 0, fontSize: 16, color: c.ink }} />
              {!!search && <Clear label={t.search} color={c.dim} onPress={() => setSearch('')} />}
            </View>
            <View style={[s.find, { backgroundColor: period ? c.chosen : c.card }]}>
              <Pressable onPress={() => setChoosing(true)} accessibilityRole="button" accessibilityLabel={`${t.period}: ${period ? periodName(period) : t.allTime}`} style={{ minHeight: 44, justifyContent: 'center', paddingLeft: 16, paddingRight: period ? 0 : 16 }}>
                <T w="600" color={period ? c.onChosen : c.ink}>{period ? periodName(period) : `${t.allTime} ▾`}</T>
              </Pressable>
              {period && <Clear label={t.period} color={c.onChosen} onPress={() => setPeriod(null)} />}
            </View>
          </View>
        )}
        {narrowed && lines.length > 0 && (
          <View style={{ paddingVertical: 8, gap: 2 }}>
            {period && <T size={14} dim style={nums}>{rangeText(period)}</T>}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <T size={18} w="700" style={[nums, { flex: 1 }]}>{`${t.total} ${money(part('in') - part('out'))}`}</T>
              {found.length > 0 && <Pressable onPress={exportFound} hitSlop={8} accessibilityRole="button" style={{ minHeight: 32, justifyContent: 'center' }}><T w="600" color={c.in}>{t.export}</T></Pressable>}
            </View>
            <T dim style={nums}>{`${t.in} ${money(part('in'))} · ${t.out} ${money(part('out'))}`}</T>
            {undated > 0 && <T size={14} dim>{`${undated} ${undated === 1 ? t.undatedOne : t.undated}`}</T>}
            {!found.length && <T dim style={{ marginTop: 8 }}>{t.none}</T>}
          </View>
        )}
        {!lines.length && <T dim style={{ marginTop: person ? 8 : 0 }}>{t.empty}</T>}
        {shown.map(({ p, e }) => {
          const net = e.in - e.out;
          return (
            <Pressable key={`${p.id}-${e.row}`} accessibilityRole="button" onPress={() => onEntry(p, e)} style={({ pressed }) => [s.row, { borderColor: c.line, opacity: pressed ? 0.6 : 1 }]}>
              <View style={{ flex: 1 }}>
                <T numberOfLines={2}>{e.note || (net < 0 ? t.out : t.in)}</T>
                <T size={14} dim style={nums}>{person ? '' : `${p.name}, `}{e.date !== null ? formatDate(e.date) : e.dateText || t.noDate}</T>
              </View>
              <T size={17} w="600" color={net < 0 ? c.out : c.in} style={nums}>{e.odd ? '! ' : ''}{net > 0 ? '+' : ''}{money(net)}</T>
            </Pressable>
          );
        })}
        {found.length > shown.length && <View style={{ marginTop: 14 }}><Button label={t.more} tone="plain" onPress={() => setLimit(Math.max(limit, narrowed ? STEP : 0) + STEP)} /></View>}
      </ScrollView>
      {choosing && <PeriodSheet value={period} onChoose={(p) => { setPeriod(p); setChoosing(false); }} onClose={() => setChoosing(false)} />}

      <View style={{ borderTopWidth: 1, borderColor: c.line, backgroundColor: c.bg }}>
        <View style={[s.col, { flexDirection: 'row', gap: 10, paddingHorizontal: 20, paddingTop: 12, paddingBottom: Math.max(pad.bottom, 12) }]}>
          <Button flex label={`+ ${t.moneyIn}`} tone="in" onPress={() => onAdd('in')} />
          <Button flex label={`− ${t.moneyOut}`} tone="out" onPress={() => onAdd('out')} />
        </View>
      </View>
    </View>
  );
}
const periodName = (p: Period) => (p.name === 'custom' ? t.period : t[p.name]);
const Clear = ({ label, color, onPress }: { label: string; color: string; onPress: () => void }) => (
  <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${t.clear} ${label}`} style={{ width: 42, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}><T color={color}>✕</T></Pressable>
);
const s = StyleSheet.create({
  find: { flexDirection: 'row', alignItems: 'center', borderRadius: 22 },
  col: { width: '100%', maxWidth: MAX, alignSelf: 'center' },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 52 },
  tap: { minHeight: 44, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 9, borderBottomWidth: 1 },
  mark: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
});
