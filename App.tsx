import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, BackHandler, Keyboard, Platform, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { signIn, signOut } from './src/auth';
import { Backup, fetchBackup, newBackup, removeBackup, send } from './src/backup';
import { AppError, Book, copyPeople, NewPerson, Person, sameTotals, toBook } from './src/book';
import { Connect } from './src/Connect';
import { crypto, md5 } from './src/crypto';
import { DEMO_ID, demoStore } from './src/demo';
import { listBackups } from './src/drive';
import { EntryForm, FormTarget } from './src/EntryForm';
import { cleanUpAll, drop, pickBackup, pickXlsx, shareXlsx } from './src/files';
import type { Period } from './src/find';
import { todaySerial } from './src/format';
import { google } from './src/google';
import { Ledger } from './src/Ledger';
import { canLock, unlock } from './src/lock';
import { backUpFile, copyBytes, openPhone, restoreBytes, restoreFile, startFresh } from './src/phone';
import { Listed, PhoneStore } from './src/phoneStore';
import { hidePreview } from './src/preview';
import { applyRegion, homeCurrency } from './src/region';
import { canShare, relay } from './src/relay';
import { DriveActions, Settings } from './src/Settings';
import { invite, join, Joining, leave as leaveShare, readInvite, removePhone, startSharing, sync } from './src/share';
import type { Status } from './src/shareStore';
import type { ShareActions } from './src/Sharing';
import type { Store } from './src/store';
import { errors, t } from './src/strings';
import { Button, Covered, MAX, Notice, T, useTheme, PrivacyLink } from './src/ui';
import { writeXlsx } from './src/writeXlsx';
import { readXlsx } from './src/xlsx';

/** Kept in the encrypted database. started: the first screen was passed. current: the open account. lastBackup: the last backup file. phoneName: what others see in a shared account. */
type Saved = { started: boolean; lock: boolean; lastBackup: number | null; showHidden: boolean; current: string | null; lastPerson: number | null; phoneName: string };
const EMPTY: Saved = { started: false, lock: true, lastBackup: null, showHidden: false, current: null, lastPerson: null, phoneName: '' };
const KEY = 'app';
const DRIVE = 'drive';
const web = Platform.OS === 'web'; // the web build only runs the demo
applyRegion();
hidePreview();
const LOCK_AFTER = 60_000; // short trips to another app do not ask again
const BACKUP_AFTER = 20_000; // several changes in a row make one backup
const SYNC_EVERY = 15_000; // shared accounts, while the app is open
const TOO_OLD = 7 * 864e5; // a backup that has failed for so long is worth a message outside Settings

export default function App() {
  return <SafeAreaProvider><Root /></SafeAreaProvider>;
}

function Root() {
  const c = useTheme();
  const [ready, setReady] = useState(false);
  const [broken, setBroken] = useState('');
  const [locked, setLocked] = useState(false);
  const [phone, setPhone] = useState<PhoneStore | null>(null);
  const [phoneBooks, setPhoneBooks] = useState<Listed[]>([]);
  const [demo, setDemo] = useState<Store | null>(null);
  const [saved, setSaved] = useState<Saved>(EMPTY);
  const [book, setBook] = useState<Book | null>(null);
  const [personId, setPersonId] = useState<number | null>(null);
  const [period, setPeriod] = useState<Period | null>(null);
  const [form, setForm] = useState<FormTarget | null>(null);
  const [settings, setSettings] = useState<{ canLock: boolean } | null>(null);
  const [notice, setNotice] = useState('');
  const [drive, setDrive] = useState<Backup | null>(null);
  const [driveFailed, setDriveFailed] = useState('');
  const driveNow = useRef<Backup | null>(null); // the same as drive, for work that outlives a render
  const driveWork = useRef<Promise<unknown>>(Promise.resolve());
  const leftAt = useRef(0);
  const [shared, setShared] = useState<Status | null>(null); // of the open account
  const [shareFailed, setShareFailed] = useState<Record<string, string>>({}); // by account: why its last sync did not work
  const [ended, setEnded] = useState<string[]>([]); // accounts another phone removed this one from, since the app started
  const shareWork = useRef<Promise<unknown>>(Promise.resolve());
  const joining = useRef<{ code: string; as: Joining } | null>(null);
  const syncWaiting = useRef<Promise<void> | null>(null);
  const shownChanges = useRef(-1); // how many changes were saved when the open account was last read for showArrived
  const openId = useRef<string | null>(null); // the open account, for work that outlives a render
  openId.current = book?.id ?? null;

  const store = demo ?? phone!;
  const explain = (e: unknown) => {
    const err = e instanceof AppError ? e : new AppError('unknown', e instanceof Error ? e.message : String(e));
    return errors[err.code] + (err.code === 'unknown' && err.message !== 'unknown' ? ` (${err.message})` : '');
  };
  /** Runs work and returns '' when done, or the message to show. */
  const attempt = async (work: () => Promise<unknown>) => { try { await work(); return ''; } catch (e) { return explain(e); } };
  /** Runs work and returns what it read, or the message to show. */
  const read = async <R,>(work: () => Promise<R>) => { try { return await work(); } catch (e) { return explain(e); } };

  // The demo is never written to the phone.
  const patch = useCallback((p: Partial<Saved>) => setSaved((old) => ({ ...old, ...p })), []);
  useEffect(() => {
    if (ready && phone && !demo) phone.setSetting(KEY, JSON.stringify(saved)).catch(() => {});
  }, [saved, ready, phone, demo]);

  const show = (b: Book) => { setBook(b); if (b.id !== DEMO_ID) patch({ current: b.id }); };
  const listPhone = useCallback(() => { phone?.list().then(setPhoneBooks, () => {}); }, [phone]);
  useEffect(() => { if (!book) listPhone(); }, [book, listPhone]);

  const refresh = async (id: string, from: Store = store) => {
    try { show(await from.load(id)); setNotice(''); } catch (e) { setNotice(explain(e)); }
  };
  const startDemo = () => {
    const made = demoStore(homeCurrency());
    setDemo(made);
    refresh(DEMO_ID, made);
  };

  /** One at a time, so a removal never crosses a sync that is on its way. */
  const aloneShare = <R,>(work: () => Promise<R>): Promise<R> => {
    const mine = shareWork.current.then(work, work);
    shareWork.current = mine.catch(() => {});
    return mine;
  };
  const tools = { relay, crypto, store: phone?.sharing! };
  const showShared = async (id: string | null) => {
    const s = id && phone && id !== DEMO_ID ? await phone.sharing.status(id) : null;
    if (openId.current === id) setShared(s);
  };
  /**
   * Shows what other phones changed. After all work with the server, also when it failed: something may have arrived before that,
   * and saving an old number again would undo it. A form that is open keeps what was typed.
   */
  const showArrived = async () => {
    const id = openId.current;
    if (!phone || !id || id === DEMO_ID) return;
    const n = await phone.changes();
    if (n !== shownChanges.current) {
      const b = await phone.load(id);
      if (openId.current !== id) return; // another account was opened meanwhile, and it reads its own numbers
      setBook(b);
      shownChanges.current = n;
    }
    await showShared(id);
  };
  /** Work with the server for the open account. */
  const withServer = <R,>(work: () => Promise<R>) => aloneShare(work).finally(() => showArrived().catch(() => {}));
  /** Sends and fetches changes of every shared account. Only accounts that are shared reach the server. */
  const syncAll = () => {
    // One that has not started yet will do for this call too. Otherwise they pile up on a slow connection.
    if (syncWaiting.current) return syncWaiting.current;
    const mine = aloneShare(async () => { syncWaiting.current = null; await syncEach(); }).catch(() => {});
    syncWaiting.current = mine;
    return mine;
  };
  const syncEach = async () => {
    if (!phone || !canShare) return;
    for (const id of await phone.sharing.list()) {
      let failed = '';
      try {
        if ((await sync(tools, id)) === 'ended') setEnded((old) => [...old, id]);
      } catch (e) { failed = explain(e); }
      setShareFailed((old) => (old[id] ?? '') === failed ? old : { ...old, [id]: failed });
    }
    await showArrived();
  };
  const syncNow = useRef(syncAll);
  syncNow.current = syncAll;
  useEffect(() => {
    if (!ready || !phone || !canShare) return;
    syncNow.current();
    const timer = setInterval(() => { if (AppState.currentState === 'active') syncNow.current(); }, SYNC_EVERY);
    return () => clearInterval(timer);
  }, [ready, phone]);
  useEffect(() => { setShared(null); showShared(book?.id ?? null).catch(() => {}); }, [book?.id]);
  const shareActions: ShareActions = {
    status: shared, phoneName: saved.phoneName,
    invite: (phoneName) => {
      const id = book!.id;
      return read(() => withServer(async () => {
        if (!(await phone!.sharing.get(id))) {
          await startSharing(tools, id, phoneName);
          setEnded((old) => old.filter((x) => x !== id));
        }
        patch({ phoneName });
        const ok = await invite(tools, id);
        return { ok, phones: (await phone!.sharing.phones(id)).map((p) => p.uid) };
      }));
    },
    look: () => syncNow.current(),
    remove: (uid) => { const id = book!.id; return attempt(() => withServer(() => removePhone(tools, id, uid))); },
    leave: () => { const id = book!.id; return attempt(() => withServer(() => leaveShare(tools, id))); },
  };

  /** One thing at a time, so turning the backup off never crosses a backup that is on its way. */
  const alone = (work: () => Promise<string>): Promise<string> => {
    const mine = driveWork.current.then(work, work);
    driveWork.current = mine;
    return mine;
  };
  const keepDrive = async (b: Backup | null, to = phone!) => {
    await to.setSetting(DRIVE, JSON.stringify(b));
    driveNow.current = b;
    setDrive(b);
  };
  /** Sends a backup to Google Drive when something changed since the last one, or when asked. */
  const backUp = (asked = false) => alone(async () => {
    const b = driveNow.current;
    if (!phone || !b) return '';
    try {
      if (asked || b.changes !== (await phone.changes())) await keepDrive(await send(google, md5, b, await copyBytes(phone, b.key), keepDrive));
      setDriveFailed('');
      return '';
    } catch (e) { const m = explain(e); setDriveFailed(m); return m; }
  });
  const driveOn = !!drive && !demo;
  useEffect(() => { if (ready && driveOn) backUp(); }, [ready, driveOn]);
  useEffect(() => {
    if (!driveOn) return;
    const timer = setTimeout(backUp, BACKUP_AFTER);
    return () => clearTimeout(timer);
  }, [book, phoneBooks, driveOn]);

  const boot = async (open: () => Promise<PhoneStore>) => {
    setBroken('');
    cleanUpAll();
    if (web) { startDemo(); setReady(true); return; }
    let p: PhoneStore;
    const s = { ...EMPTY };
    try {
      p = await open();
      const old = JSON.parse((await p.getSetting(KEY)) ?? '{}');
      for (const k of Object.keys(EMPTY)) if (k in old) (s as any)[k] = old[k];
      driveNow.current = JSON.parse((await p.getSetting(DRIVE)) ?? 'null');
      if (!(await p.list()).some((b) => b.id === s.current)) s.current = null;
    } catch (e) { setBroken(explain(e)); return; }
    if (s.started && s.lock) setLocked(true);
    setPhone(p);
    setSaved(s);
    setDrive(driveNow.current);
    if (s.current) await refresh(s.current, p);
    setReady(true);
  };
  useEffect(() => { boot(openPhone); }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') { leftAt.current = Date.now(); if (driveOn) backUp(); }
      if (state !== 'active') return;
      applyRegion(); // it can be changed in the phone's settings meanwhile
      const away = leftAt.current ? Date.now() - leftAt.current : 0;
      leftAt.current = 0;
      if (away > LOCK_AFTER && saved.lock && saved.started && !demo) setLocked(true);
      if (driveOn) backUp();
      if (ready) syncNow.current();
    });
    return () => sub.remove();
  });
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => (personId !== null && !locked ? (setPersonId(null), true) : false));
    return () => sub.remove();
  }, [personId, locked]);

  const leave = () => { setBook(null); setPersonId(null); setPeriod(null); setForm(null); setSettings(null); setNotice(''); };
  const switchBook = () => { leave(); if (demo) setDemo(null); else patch({ current: null }); };

  /** Runs a change and reloads. Returns '' when done, or the message to show in the form. */
  const change = async (work: () => Promise<unknown>): Promise<string> => {
    try {
      await work();
    } catch (e) {
      const code = e instanceof AppError ? e.code : 'unknown';
      if (book && code === 'changed') { setForm(null); await refresh(book.id); setNotice(explain(e)); return explain(e); }
      return explain(e);
    }
    setForm(null);
    if (book) await refresh(book.id);
    if (!demo) syncNow.current();
    return '';
  };

  /** Creates an account and opens it. from: the data it was copied from, to compare the totals. */
  const create = (title: string, people: NewPerson[], currency?: string, from?: Book) => attempt(async () => {
    const b = await phone!.load(await phone!.create(title, people, currency));
    leave();
    show(b);
    setNotice(from && !sameTotals(from, b) ? t.importCheck : '');
  });

  const driveActions: DriveActions = {
    state: drive, failed: driveFailed,
    signIn: () => read(async () => { const email = await signIn(); return email === null ? null : newBackup(crypto, email); }),
    cancel: () => { if (!driveNow.current) signOut(); },
    turnOn: async (b) => (await attempt(() => keepDrive(b))) || backUp(true),
    now: async () => {
      const m = await backUp(true);
      if (m !== errors.auth && m !== errors.scope) return m;
      // Google no longer accepts the old sign-in. The backup stays with its own Google account.
      return attempt(async () => {
        await signOut();
        const email = await signIn();
        if (email === null) return;
        if (email !== drive!.email) { await signOut(); throw new AppError('otheraccount'); }
        await backUp(true);
      });
    },
    code: async () => ((await unlock().catch(() => false)) ? drive!.code : null),
    turnOff: (remove) => alone(() => attempt(async () => {
      if (remove) await removeBackup(google, driveNow.current!);
      await keepDrive(null);
      setDriveFailed('');
      await signOut();
    })),
  };

  if (broken) return <Broken message={broken} onAgain={() => boot(openPhone)} onFresh={() => boot(startFresh)} />;
  if (!ready) return <View style={{ flex: 1, backgroundColor: c.field, justifyContent: 'center' }}><ActivityIndicator color={c.onField} /></View>;
  // Locking hides the screens instead of removing them, so nothing that was typed is lost.
  return (
    <Covered.Provider value={locked}>
      <View style={{ flex: 1, display: locked ? 'none' : 'flex' }}>{screen()}</View>
      {locked && <Locked onOpen={() => setLocked(false)} />}
    </Covered.Provider>
  );

  function screen() {
    if (!saved.started && !demo)
      return <Welcome onDemo={startDemo} onStart={() => patch({ started: true })} />;

    if (!book) return <><StatusBar style="auto" /><Connect books={phoneBooks} driveOn={!!drive} onOpen={(id) => attempt(async () => { show(await phone!.load(id)); setNotice(''); })}
      onCreate={(title, names, currency) => create(title, names.map((name) => ({ name })), currency)}
      onReadFile={() => read(async () => { const f = await pickXlsx(); return f && toBook(f.title, readXlsx(f.bytes)); })}
      onImport={(title, from, currency) => create(title, copyPeople(from), currency, from)}
      onPickBackup={() => read(pickBackup)}
      onRestoreFile={(uri, password) => attempt(async () => { await restoreFile(phone!, uri, password); drop(uri); listPhone(); })}
      onListDrive={(other) => read(async () => {
        if (other && !drive) await signOut();
        const email = await signIn();
        return email === null ? null : { email, list: await listBackups(google) };
      })}
      onRestoreDrive={(email, file, code) => attempt(async () => {
        const got = await fetchBackup(google, crypto, email, file, code);
        await restoreBytes(phone!, got.data, got.backup.key);
        listPhone();
        if (!driveNow.current) await keepDrive(got.backup);
      })}
      phoneName={saved.phoneName} onJoin={!canShare ? null : (code, phoneName) => attempt(async () => {
        // The same code again is another try of the same phone, which the server allows.
        if (joining.current?.code !== code) joining.current = { code, as: readInvite(crypto, code) };
        const id = await aloneShare(() => join(tools, joining.current!.as, phoneName));
        joining.current = null;
        patch({ phoneName });
        show(await phone!.load(id));
        setNotice('');
      })} /></>;

    const person = book.people.find((p) => p.id === personId);
    const visible = book.people.filter((p) => !p.hidden || p.id === personId);
    const choices = visible.length ? visible : book.people;
    const add = (kind: 'in' | 'out') => setForm({ kind, person: person ?? choices.find((p) => p.id === saved.lastPerson) ?? choices[0] });
    const exportThese = (people: Person[]) => attempt(() => shareXlsx(book.title, writeXlsx(people)));
    const stale = driveOn && driveFailed && Date.now() - (drive.at ?? 0) > TOO_OLD ? `${t.driveFails} ${driveFailed}` : '';
    const failed = shareFailed[book.id];
    // Without a connection there is nothing to say, unless something is waiting to be sent.
    const waiting = shared && failed ? (shared.unsent ? `${shared.unsent} ${shared.unsent === 1 ? t.unsentOne : t.unsent} ${failed}` : failed === errors.network || failed === errors.sharebusy ? '' : failed) : '';
    const told = notice || (ended.includes(book.id) && !shared ? errors.removed : '') || waiting || stale;
    return (
      <>
        <StatusBar style="light" />
        <Ledger key={personId ?? 'home'} book={book} person={person} showHidden={saved.showHidden} notice={told} period={period} setPeriod={setPeriod}
          onExport={async (people) => { const m = await exportThese(people); if (m) setNotice(m); }}
          onBack={() => setPersonId(null)} onPerson={(p) => setPersonId(p.id)} onAdd={add}
          onSettings={async () => setSettings({ canLock: await canLock().catch(() => false) })}
          onEntry={(p, entry) => setForm({ person: p, entry, kind: entry.out ? 'out' : 'in' })} />
        {form && <EntryForm target={form} people={choices} currency={book.currency} onClose={() => setForm(null)}
          onSave={(p, d, e) => { patch({ lastPerson: p.id }); return change(() => (e ? store.update(book.id, p, e, d) : store.add(book.id, p, d))); }}
          onDelete={(p, e) => change(() => store.remove(book.id, p, e))} />}
        {settings && <Settings demo={!!demo} currency={book.currency} onCurrency={(code) => change(() => store.setCurrency(book, code))} hasHidden={book.people.some((p) => p.hidden)}
          showHidden={saved.showHidden} setShowHidden={(showHidden) => patch({ showHidden })}
          lock={settings.canLock ? saved.lock : null} setLock={async (lock) => { if (await unlock().catch(() => false)) patch({ lock }); }}
          drive={driveActions} share={canShare && !demo ? shareActions : null} lastFile={saved.lastBackup}
          onAddPerson={async (name) => { const m = await change(() => store.addPerson(book, name)); if (!m) setSettings(null); return m; }}
          onExport={() => exportThese(book.people)}
          onBackUpFile={(password) => attempt(() => backUpFile(phone!, password))} onFileSaved={() => patch({ lastBackup: todaySerial() })}
          onDeleteBook={() => attempt(async () => {
            // Without a connection the others keep this phone in their list, and can remove it there.
            if (shared) await aloneShare(() => leaveShare(tools, book.id)).catch(() => {});
            await aloneShare(() => phone!.removeBook(book.id));
            switchBook();
          })}
          onSwitch={switchBook} onClose={() => setSettings(null)} />}
      </>
    );
  }
}

/** The dark screen with the name of the app, used before anything is open. */
function Cover({ lines, children }: { lines: string[]; children: React.ReactNode }) {
  const c = useTheme();
  const pad = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar style="light" />
      <View style={{ flex: 1, backgroundColor: c.field, justifyContent: 'flex-end', padding: 24, paddingTop: pad.top }}>
        <View style={{ width: '100%', maxWidth: MAX, alignSelf: 'center', gap: 8 }}>
          <T size={46} w="800" color={c.onField}>{t.appName}</T>
          {lines.map((line, i) => <T key={line} size={i ? 16 : 20} color={i ? c.onFieldDim : c.onField}>{line}</T>)}
        </View>
      </View>
      <View style={{ padding: 24, paddingBottom: pad.bottom + 16, gap: 12, width: '100%', maxWidth: MAX, alignSelf: 'center' }}>{children}</View>
    </View>
  );
}

const Welcome = ({ onStart, onDemo }: { onStart: () => void; onDemo: () => void }) => (
  <Cover lines={[t.tagline, t.intro]}>
    {!web && <Button label={t.start} onPress={onStart} />}
    <Button label={t.tryDemo} tone="plain" onPress={onDemo} />
    <PrivacyLink />
  </Cover>
);

function Locked({ onOpen }: { onOpen: () => void }) {
  const ask = useCallback(async () => { if (await unlock().catch(() => false)) onOpen(); }, []);
  useEffect(() => { Keyboard.dismiss(); ask(); }, []);
  return <Cover lines={[t.lockedTitle]}><Button label={t.unlock} onPress={ask} /></Cover>;
}

function Broken({ message, onAgain, onFresh }: { message: string; onAgain: () => void; onFresh: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <Cover lines={[t.brokenTitle, message]}>
      <Button label={t.tryAgain} onPress={onAgain} />
      <Button label={sure ? t.freshSure : t.fresh} tone={sure ? 'out' : 'plain'} onPress={() => (sure ? onFresh() : setSure(true))} />
      <T size={14} dim>{t.freshHelp}</T>
    </Cover>
  );
}
