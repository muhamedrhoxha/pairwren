# Pairwren

A small Android and iOS app for a joint account. There is no server and nothing to sign up for: accounts are saved encrypted on the phone.
A backup can go to the user's own Google Drive, locked so that neither Google nor the makers of the app can read it.
Built with Expo (React Native) and TypeScript.

## 1. Google setup

In [Google Cloud Console](https://console.cloud.google.com/):

1. Create a project and enable the **Google Drive API**.
2. Set up the OAuth consent screen: type **External**, scope `https://www.googleapis.com/auth/drive.appdata`. Google lists it as non-sensitive:
   it covers one hidden folder of this app, not the user's files.
3. Create three OAuth client IDs:
   - **iOS**, with `com.pairwren.app` as the bundle id.
   - **Android**, with `com.pairwren.app` as the package name and the SHA-1 of the signing key (step 2 shows where to get it).
     Its id does not go into the app, but it must exist. You need one per signing key: EAS, local debug, Play App Signing.
   - **Web application**, with no extra settings.
4. Copy `.env.example` to `.env` and fill in the iOS and Web client ids.

While the consent screen is in **Testing**, only the test users you list can sign in, and they must sign in again every 7 days.
Before a release, publish the consent screen. Google checks the name, home page and privacy policy of the app.

## 2. Build and install

    npm install
    npm install -g eas-cli
    eas login
    eas init                     # put the printed project id in .env
    eas credentials -p android   # shows the SHA-1 for the Android client id
    eas env:push preview --path .env   # .env is not in git, so give EAS the values
    eas build --profile preview --platform android   # an APK you can install
    eas build --profile preview --platform ios       # needs a paid Apple Developer account

Expo Go cannot run the app, because Google sign-in and the encrypted database are native code.
With Android Studio or Xcode installed, `npm run android` and `npm run ios` build locally.

## 3. Accounts and backups

- **On this phone**: SQLite encrypted with SQLCipher. The random key is in the phone's secure storage (Keystore or Keychain) and never leaves it.
  The app asks for the phone's fingerprint, face or PIN when it opens, and again after a minute in the background.
- **Google Drive backup** (optional): all accounts are encrypted on the phone and saved in the app's hidden folder in the user's own Drive.
  A new backup is made about 20 seconds after a change, when the app is left, and when it opens with changes that were not backed up yet.
  A **recovery code** opens it on another phone. Without the code nobody can.
- **Back up to a file** writes all accounts to one `.pairwren` file, encrypted with a password. It needs no Google account.
- **Restore** adds the accounts of a backup as new ones. Nothing on the phone is changed. After restoring from Google Drive,
  the phone goes on backing up there with the same recovery code, in a file of its own.
- **Export** writes the chosen entries to an `.xlsx` file, not encrypted, in the layout the import reads.

Each account has its own currency.

What Google can see: that the app keeps a file, its size and when it changed. A user can delete the app's data in
Google Drive under Settings, Manage apps. That removes the backups of all their phones.

### The backup in Google Drive

    PAIRWREN1
    [{"kind":"code","salt":"...","sealed":"..."}]
    the SQLCipher database

A random 256-bit key encrypts the database. Each entry in the second line, a slot, holds that key locked in one way.
The recovery code has 140 random bits; SHA-256 of it with the salt gives the AES-256-GCM key that locks the slot.
A passkey can be added later as a second slot. A version that does not know a kind of slot skips it.

## 4. Importing a spreadsheet

**Import a spreadsheet** copies an `.xlsx` file into a new account. The file is only read. A Google Sheet is first downloaded as `.xlsx`.
A preview shows each person's balance and the tabs that will be left out, before anything is created.

One tab per person. Row 1 must be `In | Out | Date | Description` in columns A-D (Albanian `Hyrje | Dalje | Data | Pershkrimi` also works).
Tabs without that header are left out. Cells are kept as they are: people on hidden tabs stay hidden and out of the total,
and an amount typed as text is shown with a "!" and not counted.

## Code

    App.tsx            state and screens
    src/book.ts        accounts, people and entries, and what an import keeps
    src/store.ts       what can be done with an account
    src/phoneStore.ts  accounts on the phone, in SQL
    src/phone.ts       opening the encrypted database, and encrypted copies of it
    src/envelope.ts    the locked backup file and the recovery code
    src/backup.ts      making and fetching a Google Drive backup
    src/drive.ts       the few requests to Google Drive
    src/google.ts      HTTP and error handling
    src/auth.ts        Google sign-in
    src/crypto.ts      the phone's cryptography
    src/lock.ts        fingerprint, face or PIN
    src/preview.ts     hiding the accounts in the app switcher
    src/currency.ts    the list of currencies
    src/region.ts      how the phone writes numbers
    src/find.ts        period, search and suggestions
    src/files.ts       picking and sharing files
    src/writeXlsx.ts   the export
    src/xlsx.ts        reading an .xlsx file for an import
    src/demo.ts        the demo account, in memory

`npm test` runs the phone's SQL on Node's SQLite (Node 22.13 or newer) without the encryption, and the backup against a pretend Google Drive. `npm run typecheck` checks types.

## License

Free for personal and other noncommercial use, under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). Commercial use is not allowed.

Copyright 2026 [Muhamed Hoxha](https://muhamedhoxha.com)
