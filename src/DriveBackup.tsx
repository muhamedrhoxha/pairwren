/** Turning the Google Drive backup on and off, and its recovery code. */
import React, { useState } from 'react';
import { Share, View } from 'react-native';
import type { Backup } from './backup';
import { t } from './strings';
import { Button, Field, Notice, Sheet, T, useTheme } from './ui';

/** Runs one thing at a time. work returns '' when done, or the message to show. */
export function useRun() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const run = async (key: string, work: () => Promise<string>) => {
    if (busy) return;
    setBusy(key); setError('');
    setError(await work());
    setBusy('');
  };
  return { error, setError, busy, run };
}

function Code({ code }: { code: string }) {
  const c = useTheme();
  return (
    <>
      <View style={{ backgroundColor: c.card, borderRadius: 12, padding: 16 }}>
        <T size={21} w="700" selectable style={{ textAlign: 'center', letterSpacing: 1, lineHeight: 32, fontVariant: ['tabular-nums'] }}>{code.replace(/^((?:.{4}-){4})/, '$1\n')}</T>
      </View>
      <Button label={t.codeSave} tone="plain" onPress={() => { Share.share({ message: `${t.appName} ${t.codeAsk.toLowerCase()}: ${code}` }).catch(() => {}); }} />
    </>
  );
}

export function TurnOn({ onSignIn, onConfirm, onClose }: {
  /** The new backup with its code, a message, or null when the person closed the Google window. */
  onSignIn: () => Promise<Backup | string | null>; onConfirm: (b: Backup) => Promise<string>; onClose: () => void;
}) {
  const { error, setError, busy, run } = useRun();
  const [made, setMade] = useState<Backup | null>(null);
  const [typed, setTyped] = useState('');
  const close = () => { if (!busy) onClose(); };
  if (!made) return (
    <Sheet title={t.drive} close={t.close} onClose={close}>
      <T>{t.driveHelp}</T>
      <T size={15} dim>{t.driveHelp2}</T>
      <Notice text={error} />
      <Button label={t.goOn} busy={busy === 'signin'} onPress={() => run('signin', async () => { const got = await onSignIn(); if (typeof got === 'string') return got; setMade(got); return ''; })} />
    </Sheet>
  );
  const done = () => (typed.trim().toUpperCase() === made.code.slice(-4) ? run('on', () => onConfirm(made)) : setError(t.codeWrong));
  return (
    <Sheet title={t.codeTitle} close={t.close} onClose={close}>
      <T size={15}>{t.codeHelp}</T>
      <Code code={made.code} />
      <T size={15} w="600">{t.codeWarn}</T>
      <Field label={t.codeCheck} value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} autoComplete="off" maxLength={5} onSubmitEditing={done} />
      <Notice text={error} />
      <Button label={t.codeDone} busy={busy === 'on'} onPress={done} />
    </Sheet>
  );
}

export const ShowCode = ({ code, onClose }: { code: string; onClose: () => void }) => (
  <Sheet title={t.codeTitle} close={t.close} onClose={onClose}>
    <T size={15}>{t.codeHelp}</T>
    <Code code={code} />
    <T size={15} w="600">{t.codeWarn}</T>
  </Sheet>
);

export function TurnOff({ onOff, onClose }: { onOff: (remove: boolean) => Promise<string>; onClose: () => void }) {
  const { error, busy, run } = useRun();
  const [sure, setSure] = useState(false);
  const off = (remove: boolean) => run(remove ? 'delete' : 'off', async () => { const m = await onOff(remove); if (!m) onClose(); return m; });
  return (
    <Sheet title={t.driveOff} close={t.close} onClose={() => { if (!busy) onClose(); }}>
      <T size={15}>{t.offHelp}</T>
      <Notice text={error} />
      <Button label={t.offKeep} tone="plain" busy={busy === 'off'} onPress={() => off(false)} />
      <Button label={sure ? t.offSure : t.offDelete} tone={sure ? 'out' : 'plain'} busy={busy === 'delete'} onPress={() => (sure ? off(true) : setSure(true))} />
    </Sheet>
  );
}
