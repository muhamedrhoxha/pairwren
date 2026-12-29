import React, { useRef, useState } from 'react';
import { TextInputInstance, View } from 'react-native';
import { DateField } from './DateField';
import { currencyOf } from './currency';
import { suggest } from './find';
import { formatMoney, parseMoney, todaySerial, typed } from './format';
import { t } from './strings';
import type { Draft, Entry, Person } from './book';
import { Button, Chip, Field, Notice, Sheet } from './ui';

/** More than a cell of a spreadsheet can hold, so an imported text is never cut. A shared record has room for it. */
const LONGEST_NOTE = 40_000;

export type FormTarget = { person: Person; entry?: Entry; kind: 'in' | 'out' };

export function EntryForm({ target, people, currency, onClose, onSave, onDelete }: {
  target: FormTarget; people: Person[]; currency?: string; onClose: () => void;
  /** Resolves to an error message, or '' when the form is done and closed. */
  onSave: (p: Person, d: Draft, e?: Entry) => Promise<string>;
  onDelete: (p: Person, e: Entry) => Promise<string>;
}) {
  const [e, setEntry] = useState(target.entry); // none: a new entry
  const [person, setPerson] = useState(target.person);
  const [kind, setKind] = useState(target.kind);
  const known = e && !e.odd ? e.in || e.out : 0;
  const [amount, setAmount] = useState(known ? typed(known) : '');
  const money = currencyOf(currency);
  const [date, setDate] = useState(e ? e.date : todaySerial());
  const [note, setNote] = useState(e?.note ?? '');
  const [error, setError] = useState(!e?.odd ? '' : `${t.odd} ${[e.raw[0], e.raw[1]].map((v, i) => (v === '' ? '' : `${i ? t.out : t.in} ${v}`)).filter(Boolean).join(', ')}`);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const noteField = useRef<TextInputInstance>(null);

  const run = async (work: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    const message = await work();
    if (message) { setError(message); setBusy(false); }
  };
  const save = () => {
    // An amount nobody touched stays exactly as it was, also when the currency has fewer decimals.
    const n = known !== 0 && amount === typed(known) ? known : parseMoney(amount, currency);
    if (n === null) return setError(`${t.badAmount} ${formatMoney(money?.decimals === 0 ? 1250 : 12.5, currency)}`);
    run(() => onSave(person, { kind, amount: n, date, note }, e));
  };
  const step = (by: number) => setDate((date ?? todaySerial()) + by);
  /** The same amount and description as a new entry of today. Nothing is saved until Save. */
  const repeat = () => { setEntry(undefined); setDate(todaySerial()); setSure(false); setError(''); };
  const [typing, setTyping] = useState(false);
  const ideas = typing ? suggest(people.flatMap((p) => p.entries), note) : [];

  return (
    <Sheet title={e ? t.editEntry : t.newEntry} close={t.close} onClose={onClose}>
      {!e && people.length > 1 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {people.map((p) => {
            const on = p.id === person.id;
            return (
              <Chip key={p.id} label={p.name} on={on} radio onPress={() => setPerson(p)} />
            );
          })}
        </View>
      )}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button flex label={`+ ${t.moneyIn}`} tone={kind === 'in' ? 'in' : 'plain'} onPress={() => setKind('in')} />
        <Button flex label={`− ${t.moneyOut}`} tone={kind === 'out' ? 'out' : 'plain'} onPress={() => setKind('out')} />
      </View>
      <Field big label={money ? `${t.amount} (${money.symbol})` : t.amount} value={amount} onChangeText={setAmount} inputMode="decimal" placeholder={formatMoney(0, currency).replace(money?.symbol ?? '', '').trim()} autoFocus={!e}
        returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => noteField.current?.focus()} />
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}><DateField label={t.date} value={date} onChange={setDate} empty={e?.dateText || t.noDate} /></View>
        <Button label="‹" tone="plain" onPress={() => step(-1)} />
        <Button label="›" tone="plain" onPress={() => step(1)} />
      </View>
      <Field ref={noteField} label={t.note} value={note} onChangeText={(s) => { setNote(s); setTyping(true); }} maxLength={LONGEST_NOTE} placeholder={t.notePh} onSubmitEditing={save} returnKeyType="done" />
      {ideas.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: -6 }}>
          {ideas.map((s) => <Chip key={s} label={s} onPress={() => { setNote(s); setTyping(false); }} />)}
        </View>
      )}
      <Notice text={error} />
      <Button label={t.save} busy={busy} onPress={save} />
      {e && !e.odd && <Button label={t.repeat} tone="plain" onPress={repeat} />}
      {e && <Button label={sure ? t.delSure : t.del} tone={sure ? 'out' : 'plain'} onPress={() => (sure ? run(() => onDelete(person, e)) : setSure(true))} />}
    </Sheet>
  );
}
