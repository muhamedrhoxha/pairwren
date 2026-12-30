import React, { useContext, useEffect, useState } from 'react';
import { BackHandler, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { canDrive } from './auth';
import type { Book } from './book';
import { CurrencyField } from './CurrencyPicker';
import type { Saved } from './drive';
import { useRun } from './DriveBackup';
import { readCode } from './envelope';
import { formatMoney, formatTime } from './format';
import type { Listed } from './phoneStore';
import { homeCurrency } from './region';
import { JoinForm } from './Sharing';
import { errors, t } from './strings';
import { Button, Covered, Field, MAX, Notice, PrivacyLink, T, useTheme } from './ui';

type Page = 'home' | 'new' | 'import' | 'restore' | 'join';
export type InDrive = { email: string; list: Saved[] };

/** The callbacks return '' when done or cancelled, or the message to show. A read returns null when the person cancelled. */
export function Connect({ books, driveOn, onOpen, onCreate, onReadFile, onImport, onPickBackup, onRestoreFile, onListDrive, onRestoreDrive, phoneName, onJoin }: {
  books: Listed[]; driveOn: boolean; onOpen: (id: string) => Promise<string>;
  onCreate: (title: string, names: string[], currency: string) => Promise<string>;
  onReadFile: () => Promise<Book | string | null>; onImport: (title: string, from: Book, currency: string) => Promise<string>;
  onPickBackup: () => Promise<{ uri: string; name: string } | string | null>; onRestoreFile: (uri: string, password: string) => Promise<string>;
  onListDrive: (other: boolean) => Promise<InDrive | string | null>; onRestoreDrive: (email: string, file: string, code: string) => Promise<string>;
  /** onJoin is null when there is no sharing */
  phoneName: string; onJoin: ((code: string, phoneName: string) => Promise<string>) | null;
}) {
  const c = useTheme();
  const pad = useSafeAreaInsets();
  const [page, setPage] = useState<Page>('home');
  const [currency, setCurrency] = useState(homeCurrency);
  const [from, setFrom] = useState<Book | null>(null); // old data that was read and waits for a yes
  const [file, setFile] = useState<{ uri: string; name: string } | null>(null);
  const [inDrive, setInDrive] = useState<InDrive | null>(null);
  const [chosen, setChosen] = useState<Saved | null>(null);
  const [secret, setSecret] = useState(''); // the password of a file, or the recovery code
  const [title, setTitle] = useState('');
  const [names, setNames] = useState('');
  const { error, setError, busy, run } = useRun();

  const covered = useContext(Covered);
  const go = (to: Page) => { if (busy) return; setPage(to); setFrom(null); setFile(null); setInDrive(null); setChosen(null); setSecret(''); setTitle(''); setNames(''); setCurrency(homeCurrency()); setError(''); };
  const back = () => go(from ? 'import' : file || inDrive ? 'restore' : 'home');
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => (covered || page === 'home' ? false : (back(), true)));
    return () => sub.remove();
  });
  /** Reads something and keeps it, unless the person cancelled or it failed. */
  const read = <R extends object>(key: string, work: () => Promise<R | string | null>, keep: (got: R) => void) => run(key, async () => {
    const got = await work();
    if (typeof got === 'string') return got;
    if (got) keep(got);
    return '';
  });
  const create = () => {
    const list = names.split(/[,\n]/).map((n) => n.trim()).filter(Boolean);
    if (!title.trim() || !list.length || new Set(list.map((n) => n.toLowerCase())).size < list.length) return setError(t.needNames);
    run('new', () => onCreate(title.trim(), list, currency));
  };
  const listDrive = (other: boolean) => read('drive', () => onListDrive(other), (got) => { setInDrive(got); setChosen(got.list.length === 1 ? got.list[0] : null); setSecret(''); });
  const restore = (work: () => Promise<string>) => run('restore', async () => { const m = await work(); if (!m) { setPage('home'); setFile(null); setInDrive(null); setChosen(null); setSecret(''); } return m; });

  const frame = (heading: string, children: React.ReactNode, onBack?: () => void) => (
    <ScrollView key={`${page}${!!from}`} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={{ padding: 20, paddingTop: pad.top + (onBack ? 8 : 28), paddingBottom: pad.bottom + 28, gap: 14, width: '100%', maxWidth: MAX, alignSelf: 'center' }}>
      {onBack && <Pressable onPress={onBack} hitSlop={8} accessibilityRole="button" accessibilityLabel={t.back} style={{ minHeight: 44, minWidth: 44, alignSelf: 'flex-start', justifyContent: 'center' }}><T size={28}>‹</T></Pressable>}
      <T size={30} w="800" accessibilityRole="header">{heading}</T>
      <Notice text={error} />
      {children}
    </ScrollView>
  );

  if (from) return frame(t.importReady,
    <>
      {from.people.map((p) => (
        <View key={p.id} style={{ backgroundColor: c.card, borderRadius: 12, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <T w="600">{p.name}</T>
            <T size={14} dim>{`${p.entries.length} ${p.entries.length === 1 ? t.entry : t.entries}${p.hidden ? `, ${t.hiddenTab}` : ''}`}</T>
          </View>
          <T w="600">{formatMoney(p.balance, currency)}</T>
        </View>
      ))}
      {!!from.skipped?.length && <T size={15} dim>{`${t.skipped} ${from.skipped.join(', ')}`}</T>}
      <Field label={t.namePh} value={title} onChangeText={setTitle} maxLength={200} />
      <CurrencyField value={currency} onChange={setCurrency} />
      <Button label={t.importDo} busy={busy === 'import'} onPress={() => (title.trim() ? run('import', () => onImport(title.trim(), from, currency)) : setError(t.needName))} />
      <Button label={t.cancel} tone="plain" onPress={back} />
    </>);
  if (page === 'new') return frame(t.createNew,
    <>
      <Field label={t.namePh} value={title} onChangeText={setTitle} maxLength={200} />
      <Field label={t.peoplePh} value={names} onChangeText={setNames} maxLength={2000} placeholder="Emma, Lucas, Sofia" />
      <CurrencyField value={currency} onChange={setCurrency} />
      <Button label={t.create} busy={busy === 'new'} onPress={create} />
    </>, back);
  if (page === 'join' && onJoin) return frame(t.joinTitle, <JoinForm phoneName={phoneName} onJoin={onJoin} />, back);
  if (page === 'import') return frame(t.importTitle,
    <>
      <T size={15} dim>{t.importHelp}</T>
      <Button label={t.pickFile} busy={busy === 'file'} onPress={() => read('file', onReadFile, (got) => { setFrom(got); setTitle(got.title); })} />
    </>, back);
  if (page === 'restore' && file) return frame(t.restoreTitle,
    <>
      <T size={15} dim>{file.name}</T>
      <Field label={t.password} value={secret} onChangeText={setSecret} secureTextEntry autoCapitalize="none" autoCorrect={false} />
      <Button label={t.restore} busy={busy === 'restore'} onPress={() => secret && restore(() => onRestoreFile(file.uri, secret))} />
    </>, back);
  if (page === 'restore' && inDrive) return frame(t.restoreTitle,
    <>
      <T size={15} dim>{`${inDrive.list.length ? t.driveFound : t.driveNone} ${inDrive.email}`}</T>
      {inDrive.list.map((b) => {
        const on = b.id === chosen?.id;
        return (
          <Pressable key={b.id} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => setChosen(b)}
            style={{ backgroundColor: on ? c.chosen : c.card, borderRadius: 12, padding: 14, minHeight: 50 }}><T w="600" color={on ? c.onChosen : c.ink}>{formatTime(b.at)}</T></Pressable>
        );
      })}
      {chosen && (
        <>
          <Field label={t.codeAsk} value={secret} onChangeText={setSecret} autoCapitalize="characters" autoCorrect={false} autoComplete="off" />
          {!driveOn && <T size={14} dim>{t.codeContinue}</T>}
          <Button label={t.restore} busy={busy === 'restore'} onPress={() => { const code = readCode(secret); if (code) restore(() => onRestoreDrive(inDrive.email, chosen.id, code)); else setError(errors.badcode); }} />
        </>
      )}
      {!driveOn && <Button label={t.otherAccount} tone="plain" busy={busy === 'drive'} onPress={() => listDrive(true)} />}
    </>, back);
  if (page === 'restore') return frame(t.restoreTitle,
    <>
      <T size={15} dim>{t.restoreHelp}</T>
      {canDrive && <Button label={t.fromDrive} busy={busy === 'drive'} onPress={() => listDrive(false)} />}
      <Button label={t.fromFile} tone={canDrive ? 'plain' : undefined} busy={busy === 'file'} onPress={() => read('file', onPickBackup, setFile)} />
    </>, back);

  return frame(t.connectTitle,
    <>
      {books.map((r) => (
        <Pressable key={r.id} accessibilityRole="button" onPress={() => run('open', () => onOpen(r.id))}
          style={({ pressed }) => ({ backgroundColor: c.card, borderRadius: 12, padding: 14, minHeight: 50, opacity: pressed ? 0.7 : 1 })}><T w="600">{r.title}</T></Pressable>
      ))}
      <View style={{ height: 4 }} />
      <Button label={t.createNew} onPress={() => go('new')} />
      {onJoin && <Button label={t.joinTitle} tone="plain" onPress={() => go('join')} />}
      <Button label={t.importTitle} tone="plain" onPress={() => go('import')} />
      <Button label={t.restoreTitle} tone="plain" onPress={() => go('restore')} />
      <PrivacyLink />
    </>);
}
