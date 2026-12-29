/** Sharing an account with other phones: the QR code, the list of phones, and the scanner on the other side. */
import { CameraView, useCameraPermissions } from 'expo-camera';
import QRCode from 'qrcode-generator';
import React, { useContext, useEffect, useMemo, useState } from 'react';
import { Linking, View } from 'react-native';
import { useRun } from './DriveBackup';
import type { Status } from './shareStore';
import { t } from './strings';
import { Button, Covered, Field, Notice, Sheet, T, useTheme } from './ui';

/** What Settings can do with sharing. The callbacks return '' when done, or the message to show. */
export type ShareActions = {
  /** null: not shared */
  status: Status | null; phoneName: string;
  /** Starts sharing when needed. ok: the text for the QR code. phones: who has the account already. */
  invite: (phoneName: string) => Promise<{ ok: string; phones: string[] } | string>;
  /** Looks whether the other phone has arrived. */
  look: () => Promise<unknown>;
  remove: (uid: string) => Promise<string>; leave: () => Promise<string>;
};
const WORKS_FOR = 10 * 60_000; // the server decides; this only takes the old code off the screen
const LOOK = 3000;

export function ShareSheet({ share, onClose }: { share: ShareActions; onClose: () => void }) {
  const { status } = share;
  const { error, setError, busy, run } = useRun();
  const [name, setName] = useState(share.phoneName);
  const [code, setCode] = useState<{ text: string; until: number; phones: string[] } | null>(null);
  const [sure, setSure] = useState(''); // the phone to remove, or 'leave'
  const close = () => { if (!busy) onClose(); };
  const phones = status?.phones ?? [];
  const arrived = code && phones.find((p) => !p.mine && !code.phones.includes(p.uid));

  useEffect(() => {
    if (!code || arrived) return;
    const timer = setInterval(() => { if (Date.now() > code.until) { setCode(null); setError(t.codeOver); } else share.look(); }, LOOK);
    return () => clearInterval(timer);
  });
  const show = () => {
    if (!name.trim()) return setError(t.needPhoneName);
    run('code', async () => {
      const got = await share.invite(name.trim());
      if (typeof got === 'string') return got;
      setCode({ text: got.ok, until: Date.now() + WORKS_FOR, phones: got.phones });
      return '';
    });
  };

  if (code && arrived) return (
    <Sheet title={t.share} close={t.close} onClose={close}>
      <T size={17} w="600">{`${arrived.name} ${t.arrived}`}</T>
      <Button label={t.done} onPress={() => setCode(null)} />
    </Sheet>
  );
  if (code) return (
    <Sheet title={t.share} close={t.close} onClose={close}>
      <T>{t.scanHow}</T>
      <Qr text={code.text} />
      <T size={14} dim>{t.scanOnce}</T>
    </Sheet>
  );
  return (
    <Sheet title={t.share} close={t.close} onClose={close}>
      <T size={15} dim>{t.shareHelp}</T>
      <Notice text={error} />
      {phones.map((p) => (
        <View key={p.uid} style={{ gap: 8 }}>
          <T w="600">{p.mine ? `${p.name} (${t.thisPhone})` : p.name}</T>
          {!p.mine && <Button label={sure === p.uid ? t.removeSure : t.removePhone} tone={sure === p.uid ? 'out' : 'plain'} busy={busy === p.uid}
            onPress={() => (sure === p.uid ? run(p.uid, async () => { const m = await share.remove(p.uid); setSure(''); return m; }) : setSure(p.uid))} />}
        </View>
      ))}
      {phones.length > 1 && <T size={14} dim>{t.removeHelp}</T>}
      {!status && <Field label={t.phoneName} value={name} onChangeText={setName} placeholder={t.phoneNamePh} maxLength={40} />}
      <Button label={status ? t.addPhone : t.showCode} busy={busy === 'code'} onPress={show} />
      {status && <Button label={sure === 'leave' ? t.leaveSure : t.leaveShare} tone={sure === 'leave' ? 'out' : 'plain'} busy={busy === 'leave'}
        onPress={() => (sure === 'leave' ? run('leave', async () => { const m = await share.leave(); setSure(''); if (!m) onClose(); return m; }) : setSure('leave'))} />}
    </Sheet>
  );
}

/** Always dark on white, also in dark mode: many scanners cannot read it the other way round. */
function Qr({ text }: { text: string }) {
  const [width, setWidth] = useState(0);
  const rows = useMemo(() => {
    const qr = QRCode(0, 'M');
    qr.addData(text, 'Alphanumeric');
    qr.make();
    const n = qr.getModuleCount();
    // Each row as runs of the same colour, so there are hundreds of boxes and not thousands.
    return Array.from({ length: n }, (_, y) => {
      const runs: { dark: boolean; n: number }[] = [];
      for (let x = 0; x < n; x++) { const dark = qr.isDark(y, x); const last = runs.at(-1); if (last?.dark === dark) last.n++; else runs.push({ dark, n: 1 }); }
      return runs;
    });
  }, [text]);
  const box = Math.floor(Math.min(width, 340) / (rows.length + 8)); // whole pixels, and the white edge a code needs
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} accessible accessibilityRole="image" accessibilityLabel={t.codeLabel} style={{ alignItems: 'center' }}>
      <View style={{ backgroundColor: '#FFFFFF', padding: box * 4 }}>
        {box > 0 && rows.map((runs, y) => (
          <View key={y} style={{ flexDirection: 'row' }}>{runs.map((r, i) => <View key={i} style={{ width: r.n * box, height: box, backgroundColor: r.dark ? '#000000' : '#FFFFFF' }} />)}</View>
        ))}
      </View>
    </View>
  );
}

/** Asks for the camera only here. onJoin returns '' when the account was opened, or the message to show. */
export function JoinForm({ phoneName, onJoin }: { phoneName: string; onJoin: (code: string, phoneName: string) => Promise<string> }) {
  const c = useTheme();
  const covered = useContext(Covered);
  const [permission, ask] = useCameraPermissions();
  const { error, setError, busy, run } = useRun();
  const [name, setName] = useState(phoneName);
  const [scanning, setScanning] = useState(false);
  const [code, setCode] = useState(''); // the last one read, for another try
  const start = () => {
    if (!name.trim()) return setError(t.needPhoneName);
    run('camera', async () => {
      const p = permission?.granted ? permission : await ask();
      if (p.granted) { setCode(''); setScanning(true); return ''; }
      if (!p.canAskAgain) Linking.openSettings().catch(() => {});
      return t.needCamera;
    });
  };
  const join = (text: string) => run('join', () => onJoin(text, name.trim()));
  return (
    <>
      <T size={15} dim>{t.joinHelp}</T>
      <Notice text={error} />
      {scanning ? (
        <View style={{ height: 320, borderRadius: 14, overflow: 'hidden', backgroundColor: c.card }}>
          {/* Not behind the lock screen, where it would go on looking and could join. */}
          {!covered && <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => { setScanning(false); setCode(data); join(data); }} />}
        </View>
      ) : <Field label={t.phoneName} value={name} onChangeText={setName} placeholder={t.phoneNamePh} maxLength={40} />}
      {scanning ? <Button label={t.cancel} tone="plain" onPress={() => setScanning(false)} />
        : <Button label={t.scan} busy={busy === 'camera' || busy === 'join'} onPress={start} />}
      {!scanning && !!code && !!error && <Button label={t.tryAgain} tone="plain" onPress={() => join(code)} />}
    </>
  );
}
