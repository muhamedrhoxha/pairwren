# Pairwren - project notes

Simple Android and iOS app for a shared (joint) account. Accounts are kept **on the phone**, in encrypted SQLite.
Only accounts that someone shares go through a server (`relay/`), which holds encrypted records it cannot read. All others never touch it.
An optional backup (Android only for now) goes to a hidden folder of the user's own Google Drive, encrypted so that neither Google nor the makers of the app can read it.
Goal: as close to zero user data as possible. No analytics, ads or crash trackers.
Keep it minimal: no categories, budgets, charts, bank connections, receipt photos or reminders. The app is in English only.
Expo SDK 58, React Native, TypeScript. README.md covers setup, builds and the sheet format.

## Rules that protect users' data

- Hidden people (from an import) do not count towards the total.
- A backup leaves the phone only encrypted. Never send a name, an amount, the key or the recovery code, also not as a file name or in Drive metadata.
- The format in `src/envelope.ts` is permanent once people have backups: a new way to open one (a passkey) is a new slot, not a new format.
- Sharing: the key of an account travels only in the QR code. The server never gets a key, a name, an amount or a permanent id, and keeps no logs.
  Never add a log line, analytics or a readable field to a request.
- The format of a shared record (`src/share.ts`) is permanent once people share: a phone with an older app must understand it, or see a higher `v` and stop.
- Merging must give the same result on every phone in any order: only the stamp decides. A phone writes to the server only after it has read everything there (`after = head`).
- Every change to an account in `src/phoneStore.ts` calls `touch`, or the other phones never hear of it. A deleted entry in a shared account stays as an empty row with `gone`.
- The app reads the open account again after all work with the server, also when it failed (`showArrived` in `App.tsx`): saving an old number would undo another phone's change.
- The server changes before the app does, and keeps understanding older versions of the app.
- The privacy policy (`site/privacy.html`) is linked inside the app, and both stores require that. It must stay true: change it before a version that handles data differently.
- A shared record that cannot be read stops the sync with a message. Never skip it: money would be missing without anyone knowing.
- The tables in `SHARE_TABLES` hold keys and are never part of a backup. A restored account is separate and not shared.
- The server address (`EXPO_PUBLIC_RELAY_URL`) is built into the app: it must keep answering as long as anyone uses that version. A new address is added beside it.
- `quietScanner` in `app.config.ts` takes out the part of Google's QR scanner that sends usage statistics. Check it again when `expo-camera` is updated.
- Each phone writes its own file in Drive, so two phones with one Google account never write over each other. A phone without accounts sends nothing.
- The iPhone build must not contain Google's sign-in library: it collects usage data, and Apple's privacy answers say the app does not. It is left out in
  `react-native.config.js` and under `expo.autolinking.ios` in `package.json`; both are needed.
- Do not call `revokeAccess`: Google deletes the hidden folder when the app is disconnected, with the backups of the user's other phones.
- `changes` in the settings table grows in the same transaction as every change. It decides whether a backup is out of date, so every write to an account goes through `change` in `src/phoneStore.ts`, or `take` in `src/shareStore.ts` for what other phones sent.
- An uploaded backup counts only when Google returns the same size and MD5.
- The phone database opens only with SQLCipher and its key in the secure store (`src/phone.ts`). Never replace a missing key while the
  database exists, and never delete a database that cannot be opened: it is set aside, and its key is kept. The key is not tied to a fingerprint, because
  adding a new fingerprint would destroy it; `src/lock.ts` asks for the unlock separately.
- Nothing financial goes to unencrypted storage. Requests to Google send `Cache-Control: no-store`, or Android keeps the answers in
  `cache/http-cache`. Shared and picked files are deleted (`src/files.ts`). Android backup is off (`allowBackup: false`).
- `1.234` is one thousand or a decimal, depending on the phone's region and the currency. When unclear, `parseMoney` refuses instead of guessing.
- Imported files can hold dates as text. `readDates` understands them for the order and the period filter; the entry keeps its text until someone picks another date.
  The day comes first unless the account's dates show the opposite.
- A change to the phone's tables needs a new `VERSION` in `src/phoneStore.ts`, a step in `setUp`, and a test with data and a backup of the old one.
- Locking hides the screens and closes the sheets (`Covered`), but keeps them mounted: removing them loses what was typed. It has no exception
  for the file picker, share window or Google sign-in, because someone can leave the app from there.
- The app switcher shows no accounts. On Android `hidePreview` in `app.config.ts` writes it into the activity: Android 13 and newer leaves out only
  the stored picture, older versions need FLAG_SECURE, which also blocks screenshots. The switcher first shows the live app, so it is also painted over. On iOS `src/preview.ios.ts` puts a blur over the app. `expo-screen-capture`
  is left out of the Android build (`package.json`), because it would add a permission to detect screenshots.
- Every text field is a `TextBox`, never React Native's `TextInput`: on iPhone that one loses letters when someone types fast.
- A restore only adds accounts. The app cannot know whether a shared backup was saved, so it asks.
- An import only reads the old file. Show what will be left out, and compare the totals after copying.
- Never commit real people's names, sheet links or amounts. Demo data is invented.
- Run `npm test` and `npm run typecheck` before every commit.
