# Aegis Box – Secure Multi-User Encrypted Vault

An offline-first desktop password manager and encrypted file vault. Each user has their own account, master password, vault key, and private storage. Everything sensitive is encrypted before it reaches disk.

Built with Electron, React, TypeScript, Tailwind CSS, Lucide icons, Node.js crypto, SQLite (better-sqlite3), and Jest.

## Quick start

Requirements: Node.js 18 or newer, and a desktop OS that Electron supports.

```bash
npm install          # installs dependencies and the Electron runtime
npm start            # builds the UI bundle and launches the app
npm run dist         # builds a packaged installer with electron-builder (release/ folder)
```

Other commands:

```bash
npm test                 # run the Jest suite (54 tests)
npm run typecheck        # TypeScript check of the React UI
npm run build:renderer   # rebuild dist/renderer/index.html only
```

Your data is stored in the Electron user-data folder (`aegis-box.db` and a `files/` folder of encrypted blobs, plus `settings.json`). Find it with `app.getPath('userData')`; on Windows this is under `%APPDATA%`, on macOS under `~/Library/Application Support`, on Linux under `~/.config`.

tests/
  security.test.js      Crypto, auth, recovery, backup, activity, generator (21 tests)
  store.test.js         SQLite persistence, isolation, files, backup, recovery (11 tests)
  integrity.test.js     Activity hash chain: edits and deletions detected (3 tests)
  ipc.test.js           IPC allowlist, origin check, validation, lock, clipboard, dialogs (14 tests)
  ui/app.test.tsx       React UI: sign-in, lockout message, dashboard, password reveal, auto-lock (5 tests)
```

## Features

- **Accounts:** registration with a password strength meter, sign-in with show/hide, remember-username only, failed-attempt counter, and temporary lockout (5 failures, then 5 minutes, doubling up to 1 hour).
- **Password manager:** add, edit, delete (with confirmation), search, filter by category, copy username or password, show/hide, strength indicator. Clipboard clears after 30 seconds if unchanged.
- **Password generator:** length 8–128, character set options, cryptographically secure randomness.
- **File vault:** upload images, PDFs, Word documents, and other files up to 25 MB. Search, preview images and PDFs in memory, download (decrypted only at the location you choose), delete.
- **Activity log:** logins (including failed attempts for unknown users), lockouts, logout, auto-lock, password and file events, backups, recovery. Filter by text, type, result, and date.
- **Encrypted backup:** the whole vault in one `.aegisbak` file, protected by a passphrase. Restore verifies integrity and ownership first, requires confirmation before replacing data, and forces a fresh sign-in.
- **Recovery key:** optional, random 256-bit, shown once with copy, save, and acknowledgement. Used for forgot-password reset. Regenerating it invalidates the previous key.
- **Settings:** auto-lock (1–60 minutes), default backup folder, change master password (re-wraps the key; data is not re-encrypted), recovery-key management, vault and app information.
- **Inactivity auto-lock:** the main process wipes the vault key and the UI returns to the sign-in screen.

## Architecture

```
src/
  core/                 Security core (plain Node.js, no Electron dependency)
    crypto.js           AES-256-GCM, PBKDF2, HKDF, key-format helpers, error types
    auth.js             Account creation, password unlock, lockout, change password, recovery
    backup.js           Single-file encrypted backup and verified restore
    activity.js         Activity records (fixed types, no secret fields) and filters
    generator.js        Password generator and strength estimate
    store.js            SQLite persistence (better-sqlite3) and encrypted file storage
  main/                 Electron main process (trusted)
    main.js             Window hardening, CSP, auto-lock timer, wiring
    session.js          In-memory session holding the vault key; zeroes it on lock
    ipc.js              Allowlisted IPC handlers, origin check, validation, uniform responses
    validation.js       Strict payload validators
    settings.js         Non-secret preferences
  preload/
    preload.js          contextBridge with an allowlisted invoke and a lock event (no ipcRenderer exposed)
  renderer/             React UI (untrusted page, no keys, no Node access)
    App.tsx, context.ts, api.ts, format.ts, types.ts
    components/ui.tsx   Shared components in the navy and cream design
    screens/            Auth, Shell, Dashboard, Passwords, Files, Generator, Activity, Backup, Settings
tests/
  security.test.js      Crypto, auth, recovery, backup, activity, generator (21 tests)
  store.test.js         SQLite persistence, isolation, files, backup, recovery (11 tests)
  ipc.test.js           IPC allowlist, origin check, validation, lock, clipboard, dialogs (14 tests)
```

The renderer is bundled by Vite into a single HTML file (`dist/renderer/index.html`) so Electron can load it without a server.

## Security design

**Serving the UI.** The renderer is served from a private `app://aegis` scheme that only reads files under `dist/renderer`. The Content Security Policy forbids inline scripts and styles (`script-src 'self'`) and all network connections (`connect-src 'none'`).

**Passwords on demand.** The password list sends each entry without its password, only a strength rating. A password is decrypted only when the user asks to show or edit it.

**Activity integrity.** Each activity record stores a SHA-256 hash that covers the previous record's hash. The Activity Log page shows whether the chain verifies. Editing or deleting a record breaks the chain at that point.

**Key hierarchy.** Each account has a random 256-bit *vault key* (VEK). The VEK never leaves the main process and is never written to disk in plaintext. It is stored wrapped in two ways:

1. Wrapped by a key derived from the master password with PBKDF2-SHA256 (600,000 iterations, random 16-byte salt per account).
2. Optionally, wrapped by a key derived from the recovery key with HKDF-SHA256. The recovery key is 256 random bits, so no slow KDF is needed.

Changing the master password re-wraps the VEK under a new password-derived key. Stored data is not re-encrypted.

**Encryption.** AES-256-GCM everywhere, with a fresh random 12-byte IV per operation and a 16-byte authentication tag verified on every decrypt. Each ciphertext is bound to its context through GCM additional authenticated data (AAD):

- Wrapped vault keys are bound to the username, so one account's key cannot be used for another.
- Password entries are bound to user and entry ID.
- File data and file metadata are bound to user and file ID, each with its own IV.
- Backup headers are bound to the backup contents, so changing the header breaks verification.

**Isolation.** Each user's data is encrypted under that user's key and queries are scoped by username. Another user's key cannot decrypt the data. The tests verify this.

**Electron hardening.** Context isolation on, Node integration off, renderer sandboxed, web security on. Navigation and new windows are blocked. A Content Security Policy applies. Only the bundled UI file is trusted, and every IPC request is checked against that origin. Each channel is allowlisted, and every payload is validated before reaching the core.

**Lockout.** Failed attempts are counted per account and stored in the database. Five failures lock the account; repeated failures lock it longer. Lockout state survives restarts.

**Recovery.** The recovery key is shown once, and the app stores only its wrapped form. Entering it resets the master password and then unlocks the vault.

**Backups.** The backup file has a plaintext header (format, version, owner, KDF parameters) that is bound as AAD. Its contents are encrypted with a key derived from a passphrase using PBKDF2 (600,000 iterations). A backup can only be restored into the account it belongs to.

**Activity log.** Records have a fixed schema: type, description, username, success flag, timestamp, and a short detail such as a file name. There is no field for passwords, keys, or file contents.

## Testing

```bash
npm test
```

54 automated tests across five suites, all passing. They cover:

- AES-GCM round trip, fresh IVs, tamper detection, wrong key, wrong context
- PBKDF2 minimum iteration enforcement
- Registration, unlock, wrong password, lockout, password change, cross-user key swap
- Recovery key: unlock, wrong key, reset, absent key
- Backup: round trip, wrong passphrase, tampering, cross-account restore
- Activity: schema, unknown types, filters, hash chain (edit and delete detection)
- Generator: length, character sets, invalid options
- SQLite: persistence across reopen, lockout across restart, CRUD, isolation, no plaintext in the database or on disk, tampered file detection, backup and restore flows
- IPC: channel allowlist, origin rejection, preload allowlist matching the handlers, no key material in responses, locked-session refusal, validation, inactivity lock, clipboard auto-clear, previews refusing active content types, backup and restore dialogs, passwords not listed but revealable on request
- UI (Jest with jsdom and Testing Library): sign-in screen, lockout message, successful sign-in, password masking and reveal, auto-lock notice

The UI tests cover key flows, not every screen. Manual testing in the running app is still needed.

## Known limitations

- **Electron window not launched in the build environment.** Run `npm start` on your machine to confirm the window, dialogs, and clipboard. The `app://` scheme and CSP are the parts most worth checking.
- **Revealed passwords stay in the UI while shown.** They are cleared when the row is hidden or the view changes.
- **Memory wiping is best-effort.** Keys are zeroed on lock, but JavaScript strings cannot be wiped.
- **Backups restore the account as it was.** A backup restores the key material from when it was made, so an older master password may be needed.
- **Lockout is local.** Someone with the database file can reset the failed-attempt counter. PBKDF2 keeps offline guessing expensive.
- **Activity chain is tamper-evident, not tamper-proof.** Someone with full write access to the database could recompute the whole chain. Stronger protection needs the latest hash stored outside the database.
- **Large files.** Files are handled in memory and capped at 25 MB.
- **Times in the activity log are UTC.**
- **Single device.** There is no sync; backups are the transfer method.
- **Installer not test-built.** The electron-builder configuration is in place, but no installer has been built, and no code signing is configured.

## Troubleshooting (Windows)

- **`better-sqlite3` install fails with "Could not find any Visual Studio installation":** Use an LTS Node.js version (22.x recommended), not the newest release. Prebuilt binaries exist for LTS versions, so no compiler is needed. Alternatively install Visual Studio Build Tools with the "Desktop development with C++" workload.
- **`EPERM` errors while removing `node_modules`:** Close VS Code and any terminals, delete the `node_modules` folder, then run `npm install` again.
- **Electron says the module was compiled for a different Node version:** Run `npm run rebuild:electron` once after `npm install`. This rebuilds better-sqlite3 for Electron's own runtime.
