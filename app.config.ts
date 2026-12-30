import type { ExpoConfig } from 'expo/config';
import { withAndroidManifest, withMainActivity } from 'expo/config-plugins';

// Permanent after the first store upload: never change it.
const APP_ID = 'com.pairwren.app';

// Both plugins write the same iOS setting, so both need the same text: false in one removes it for the other.
const faceIDPermission = 'Unlock the app so only you can see your accounts.';

/**
 * Keeps the accounts out of Android's app switcher. Android 13 can leave out only the picture it stores. Before it,
 * the only way is FLAG_SECURE, which also blocks screenshots. Right after leaving the app, the switcher shows the live
 * app instead of a picture, so everything, sheets too, is painted over while another app is in front.
 */
const hidePreview = (config: ExpoConfig) => withMainActivity(config, (c) => {
  const insertAfter = (line: string, code: string) => {
    if (c.modResults.contents.split(line).length !== 2) throw new Error(`MainActivity has changed: hidePreview does not find "${line}"`);
    c.modResults.contents = c.modResults.contents.replace(line, line + code);
  };
  insertAfter('super.onCreate(null)', `
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) setRecentsScreenshotEnabled(false)
    else window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)`);
  insertAfter('class MainActivity : ReactActivity() {', `
  // Android 10 and newer. In split screen the app stays readable next to the other one.
  override fun onTopResumedActivityChanged(isTop: Boolean) {
    super.onTopResumedActivityChanged(isTop)
    val cover = !isTop && !isInMultiWindowMode
    for (view in android.view.inspector.WindowInspector.getGlobalWindowViews())
      view.foreground = if (cover) android.graphics.drawable.ColorDrawable(0xFF0E3B43.toInt()) else null
  }
`);
  return c;
});

/**
 * The camera only scans the QR code of a shared account. Google's scanner reads it on the phone, but would also send statistics
 * about its use to Google. Without these parts it has no way to send them. And a tablet without a camera can still use the app.
 */
const quietScanner = (config: ExpoConfig) => withAndroidManifest(config, (c) => {
  const { manifest } = c.modResults;
  const app = manifest.application![0] as any;
  manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
  const remove = (kind: 'service' | 'receiver', name: string) => {
    const android = `com.google.android.datatransport.runtime.${name}`;
    app[kind] = [...(app[kind] ?? []).filter((x: any) => x.$['android:name'] !== android), { $: { 'android:name': android, 'tools:node': 'remove' } }];
  };
  remove('service', 'backends.TransportBackendDiscovery');
  remove('service', 'scheduling.jobscheduling.JobInfoSchedulerService');
  remove('receiver', 'scheduling.jobscheduling.AlarmManagerSchedulerBroadcastReceiver');
  (manifest as any)['uses-feature'] = [...((manifest as any)['uses-feature'] ?? []).filter((x: any) => !/hardware\.camera/.test(x.$['android:name'])),
    ...['android.hardware.camera', 'android.hardware.camera.autofocus'].map((name) => ({ $: { 'android:name': name, 'android:required': 'false' } }))];
  return c;
});

const config: ExpoConfig = {
  name: 'Pairwren',
  slug: 'joint-account-app',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: { supportsTablet: false, bundleIdentifier: APP_ID, config: { usesNonExemptEncryption: false } },
  android: {
    package: APP_ID,
    allowBackup: false, // financial data stays out of Google's automatic backup
    // Added by Expo for apps that need them. This one uses only its own folder and the phone's file picker, and never draws over other apps.
    blockedPermissions: ['android.permission.SYSTEM_ALERT_WINDOW', 'android.permission.READ_EXTERNAL_STORAGE', 'android.permission.WRITE_EXTERNAL_STORAGE'],
    adaptiveIcon: { backgroundColor: '#0E3B43', foregroundImage: './assets/android-icon-foreground.png' },
  },
  web: { favicon: './assets/favicon.png', output: 'single' },
  extra: process.env.EAS_PROJECT_ID ? { eas: { projectId: process.env.EAS_PROJECT_ID } } : {},
  plugins: [
    ['expo-sqlite', { useSQLCipher: true }],
    ['expo-secure-store', { faceIDPermission }],
    ['expo-local-authentication', { faceIDPermission }],
    ['expo-camera', { cameraPermission: 'Scan the code of an account that someone shares with you.', microphonePermission: false, recordAudioAndroid: false }],
  ],
};
export default quietScanner(hidePreview(config));
