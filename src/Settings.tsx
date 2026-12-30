import React, { useState } from 'react';
import { Switch, View } from 'react-native';
import { canDrive } from './auth';
import type { Backup } from './backup';
import { CurrencySheet, FieldButton, nameOf } from './CurrencyPicker';
import { ShowCode, TurnOff, TurnOn, useRun } from './DriveBackup';
import { formatDate, formatTime } from './format';
import { ShareActions, ShareSheet } from './Sharing';
import { t } from './strings';
import { Button, Field, Notice, PrivacyLink, Sheet, T, WebLink } from './ui';

/** What Settings can do with the Google Drive backup. failed: why the last try did not work, or ''. */
export type DriveActions = {
  state: Backup | null; failed: string;
  signIn: () => Promise<Backup | string | null>; cancel: () => void; turnOn: (b: Backup) => Promise<string>;
  now: () => Promise<string>; code: () => Promise<string | null>; turnOff: (remove: boolean) => Promise<string>;
};

/** The callbacks return '' when done, or the message to show. */
export function Settings({ demo, currency, onCurrency, hasHidden, showHidden, setShowHidden, lock, setLock, drive, share, lastFile, onAddPerson, onExport, onBackUpFile, onFileSaved, onDeleteBook, onSwitch, onClose }: {
  demo: boolean; currency?: string; onCurrency: (code: string) => Promise<string>; hasHidden: boolean; showHidden: boolean; setShowHidden: (v: boolean) => void;
  /** lock is null when this phone has no screen lock, share is null when there is no sharing */
  lock: boolean | null; setLock: (v: boolean) => void; drive: DriveActions; share: ShareActions | null; lastFile: number | null;
  onAddPerson: (name: string) => Promise<string>; onExport: () => Promise<string>; onBackUpFile: (password: string) => Promise<string>; onFileSaved: () => void;
  onDeleteBook: () => Promise<string>; onSwitch: () => void; onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const { error, setError, busy, run } = useRun();
  const [page, setPage] = useState<'' | 'currency' | 'file' | 'fileAsk' | 'on' | 'off' | 'share'>('');
  const [code, setCode] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const open = (to: typeof page) => { if (!busy) { setError(''); setPage(to); } };
  const home = () => setPage('');

  if (page === 'currency') return <CurrencySheet value={currency} onClose={home}
    onChoose={(to) => { home(); if (to !== currency) run('currency', () => onCurrency(to)); }} />;
  // The phone does not tell whether a shared file was really saved.
  if (page === 'fileAsk') return (
    <Sheet title={t.fileTitle} close={t.close} onClose={home}>
      <T size={17} w="600">{t.fileAsk}</T>
      <Button label={t.fileYes} onPress={() => { onFileSaved(); home(); }} />
      <Button label={t.fileNo} tone="plain" onPress={home} />
    </Sheet>
  );
  if (page === 'file') return (
    <Sheet title={t.fileTitle} close={t.close} onClose={() => { if (!busy) { home(); setPassword(''); setError(''); } }}>
      <T size={15} dim>{t.fileHelp}</T>
      <Field label={t.password} value={password} onChangeText={setPassword} autoCapitalize="none" autoCorrect={false} autoComplete="off" />
      <T size={15} w="600">{t.fileWarn}</T>
      <Notice text={error} />
      <Button label={t.fileDo} busy={busy === 'file'} onPress={() => (password.length < 8 ? setError(t.shortPassword)
        : run('file', async () => { const m = await onBackUpFile(password); if (!m) { setPassword(''); setPage('fileAsk'); } return m; }))} />
    </Sheet>
  );
  if (page === 'on') return <TurnOn onSignIn={drive.signIn} onConfirm={async (b) => { const m = await drive.turnOn(b); home(); setError(m); return m; }} onClose={() => { drive.cancel(); home(); }} />;
  if (page === 'off') return <TurnOff onOff={drive.turnOff} onClose={home} />;
  if (page === 'share' && share) return <ShareSheet share={share} onClose={home} />;
  if (code) return <ShowCode code={code} onClose={() => setCode(null)} />;

  const { state } = drive;
  return (
    <Sheet title={t.settings} close={t.close} onClose={onClose}>
      <Notice text={error || (state && drive.failed ? `${t.driveFails} ${drive.failed}` : '')} />
      {share && (
        <View style={{ gap: 8 }}>
          <Button label={t.share} tone="plain" onPress={() => open('share')} />
          {share.status && <T size={14} dim>{share.status.phones.map((p) => p.name).join(', ')}</T>}
        </View>
      )}
      {!demo && (
        <View style={{ gap: 8 }}>
          <T size={17} w="700">{t.backup}</T>
          {state ? (
            <>
              <View>
                <T w="600">{t.driveOn}</T>
                <T size={14} dim>{state.email}</T>
                <T size={14} dim>{`${t.lastBackup} ${state.at === null ? t.never : formatTime(state.at)}`}</T>
              </View>
              <Button label={t.backupNow} busy={busy === 'now'} onPress={() => run('now', async () => { const m = await drive.now(); return m === drive.failed ? '' : m; })} />
              <Button label={t.codeShow} tone="plain" onPress={async () => setCode(await drive.code())} />
              <Button label={t.driveOff} tone="plain" onPress={() => open('off')} />
            </>
          ) : (
            <>
              {lastFile === null && <T size={14} dim>{t.noBackup}</T>}
              {canDrive && <Button label={t.drive} onPress={() => open('on')} />}
            </>
          )}
          <Button label={t.file} tone={canDrive ? 'plain' : undefined} onPress={() => open('file')} />
          {lastFile !== null && <T size={14} dim>{`${t.lastFile} ${formatDate(lastFile)}`}</T>}
        </View>
      )}
      <View style={{ gap: 8 }}>
        <T size={17} w="700">{t.addPerson}</T>
        <T size={14} dim>{t.addPersonHelp}</T>
        <Field label={t.personPh} value={name} onChangeText={setName} maxLength={60} />
        <Button label={t.add} tone="plain" busy={busy === 'add'} onPress={() => name.trim() && run('add', () => onAddPerson(name.trim()))} />
      </View>
      <View style={{ gap: 6 }}>
        <FieldButton label={t.currency} text={nameOf(currency)} busy={busy === 'currency'} onPress={() => open('currency')} />
        <T size={14} dim>{t.currencyHelp}</T>
      </View>
      {hasHidden && <Toggle label={t.showHidden} value={showHidden} onChange={setShowHidden} />}
      {!demo && (lock === null ? <T size={14} dim>{t.noScreenLock}</T> : <Toggle label={t.lock} help={t.lockHelp} value={lock} onChange={setLock} />)}
      <View style={{ gap: 8 }}>
        {!demo && (
          <>
            <Button label={t.exportAll} tone="plain" busy={busy === 'export'} onPress={() => run('export', onExport)} />
            <T size={14} dim>{t.exportHelp}</T>
          </>
        )}
        <Button label={demo ? t.leaveDemo : t.switchBook} tone="plain" onPress={onSwitch} />
        {!demo && <Button label={sure ? t.delBookSure : t.delBook} tone={sure ? 'out' : 'plain'} busy={busy === 'delete'} onPress={() => (sure ? run('delete', onDeleteBook) : setSure(true))} />}
      </View>
      <View>
        <T size={17} w="700">{t.about}</T>
        <T size={14} dim style={{ marginTop: 8 }}>{t.madeBy}</T>
        <WebLink label={t.company} page={t.companyPage} />
        <WebLink label={t.source} page={t.sourcePage} />
        <PrivacyLink />
      </View>
    </Sheet>
  );
}

const Toggle = ({ label, help, value, onChange }: { label: string; help?: string; value: boolean; onChange: (v: boolean) => void }) => (
  <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 12 }}>
    <View style={{ flex: 1 }}><T>{label}</T>{help && <T size={14} dim>{help}</T>}</View>
    <Switch value={value} onValueChange={onChange} accessibilityLabel={label} />
  </View>
);
