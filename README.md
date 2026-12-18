# Aegis Box

**Secure Multi-User Encrypted Vault**

An offline desktop password manager and encrypted file vault. Every user has a separate account, master password, vault key, and private storage. Passwords and files are encrypted before they reach the disk, and nothing is sent to a server.

Built as an Information Security project with Electron, React, TypeScript, Node.js crypto, and SQLite.

---

## Table of contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Using the app](#using-the-app)
- [Architecture](#architecture)
- [Security design](#security-design)
- [Threats and mitigations](#threats-and-mitigations)
- [Testing](#testing)
- [Project structure](#project-structure)
- [Where your data is stored](#where-your-data-is-stored)
- [Building an installer](#building-an-installer)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)
- [Roadmap](#roadmap)

---

## Features

**Accounts and sign-in**
- Registration with full name, username, and master password (minimum 12 characters) with a strength meter.
- Optional recovery key, shown once, with copy, save, and acknowledgement steps.
- Sign-in with show/hide password. Only the username can be remembered, never the password.
- Failed-attempt counter. After 5 failures the account is locked for 5 minutes, and repeated lockouts last longer (up to 1 hour).

**Password manager**
- Add, edit, and delete entries (site, URL, username, password, notes, category).
- Search and category filter.
- Passwords are hidden by default and decrypted only when you click Show or Edit.
- Copy username or password. The clipboard is cleared after 30 seconds if it still holds the copied value.
- Strength rating for each entry.

**Password generator**
- Length from 8 to 128 characters, with options for uppercase, lowercase, digits, and symbols.
- Uses the operating system's cryptographic random number generator (`crypto.randomInt`).

**Encrypted file vault**
- Upload pictures, PDFs, Word documents, and other files up to 25 MB.
- Preview images and PDFs in memory. Nothing is written to disk unless you download the file.
- Download to a location you choose, or delete with confirmation.
- Active content (such as SVG) is never previewed.

**Activity log**
- Records sign-ins, failed attempts, lockouts, logout, auto-lock, password and file events, backups, and recovery key use.
- Filter by text, type, result, and date.
- Each record is part of a SHA-256 hash chain. The page shows whether the chain is intact, and it shows "Tampered" if a record was edited or deleted.

**Encrypted backup and restore**
- Back up the whole vault to one `.aegisbak` file, protected by a passphrase.
- Restore checks the passphrase, the file integrity, and ownership before anything changes.
- Restoring asks for confirmation, replaces the current contents, and signs you out so you sign in again.

**Settings**
- Auto-lock after 1 to 60 minutes of inactivity.
- Default backup folder.
- Change master password (only the key is re-wrapped; stored data is not re-encrypted).
- Generate a new recovery key (requires your current password; the old key stops working).

---

## Screenshots

> Add screenshots here before publishing, for example:
>
> - `docs/screenshots/login.png`
> - `docs/screenshots/passwords.png`
> - `docs/screenshots/backup.png`

---

## Tech stack

| Layer | Technology | Purpose |
|---|---|---|
| Desktop shell | Electron | Cross-platform desktop app |
| Security core | Node.js `crypto` | AES-256-GCM, PBKDF2, HKDF, secure random numbers |
| Database | SQLite via `better-sqlite3` | Accounts, encrypted entries, file metadata, activity log |
| User interface | React 18, TypeScript | Screens and components |
| Styling | Tailwind CSS | Navy and cream theme |
| Icons | Lucide React | Interface icons |
| Bundler | Vite | Builds the UI into `dist/renderer` |
| Tests | Jest, jsdom, Testing Library | Unit, integration, and UI tests |
| Packaging | electron-builder | Windows, macOS, and Linux installers |

---

## Getting started

### Requirements

- **Node.js 22 LTS** (recommended). Newer releases may not have prebuilt binaries for `better-sqlite3`, which makes installation fail. Check with `node -v`.
- **Windows:** if you must use a newer Node version, install Visual Studio 2022 Build Tools with the "Desktop development with C++" workload.
- An operating system supported by Electron.

### Install and run

```bash
# 1. Clone the repository
git clone https://github.com/<your-username>/aegis-box.git
cd aegis-box

# 2. Install dependencies
npm install

# 3. Rebuild the native SQLite module for Electron
npm run rebuild:electron

# 4. Run the tests (should report 54 passing)
npm test

# 5. Start the app (builds the UI, then opens the window)
npm start
```

### Other scripts

| Command | What it does |
|---|---|
| `npm start` | Builds the UI and launches the app |
| `npm test` | Runs all automated tests |
| `npm run typecheck` | Type-checks the React UI |
| `npm run build:renderer` | Builds only the UI into `dist/renderer` |
| `npm run rebuild:electron` | Rebuilds `better-sqlite3` for Electron |
| `npm run dist` | Builds an installer into `release/` |

---

## Using the app

1. **Create an account.** Enter your full name, a username, and a master password of at least 12 characters. Keep the recovery key somewhere safe and offline. It is shown only once.
2. **Add passwords.** Open **Password Manager**, click **Add password**, and use **Generate** if you want a strong one.
3. **Store files.** Open **File Vault**, click **Upload file**, and download or delete files from the list.
4. **Make a backup.** Open **Backup & Recovery**, enter a passphrase (at least 12 characters), and choose where to save the `.aegisbak` file.
5. **Restore a backup.** Sign in to the same account, enter the backup passphrase, choose the file, and confirm. You will be signed out afterward and must sign in again with the master password that was active when the backup was made.
6. **Forgot your master password?** On the sign-in screen, choose **Forgot master password?**, then enter your username, recovery key, and a new master password.

---

## Architecture

Aegis Box is split into four parts with clear trust boundaries:

```
┌────────────────────────────────────────────────────────────┐
│ Renderer (React UI)          untrusted, sandboxed          │
│   • no keys, no Node.js access                             │
│   • talks only through window.aegis                        │
└───────────────────────────▲────────────────────────────────┘
                            │ allowlisted channels (contextBridge)
┌───────────────────────────┴────────────────────────────────┐
│ Preload                      narrow bridge                 │
│   • exposes invoke() and an auto-lock event only           │
└───────────────────────────▲────────────────────────────────┘
                            │ ipcMain.handle
┌───────────────────────────┴────────────────────────────────┐
│ Main process                 trusted                       │
│   • holds the vault key in memory only                     │
│   • origin check, payload validation, uniform responses    │
│   • auto-lock timer, dialogs, clipboard                    │
└───────────────────────────▲────────────────────────────────┘
                            │ function calls
┌───────────────────────────┴────────────────────────────────┐
│ Security core (src/core)     plain Node.js                 │
│   crypto · auth · backup · activity · generator · store    │
│   SQLite (better-sqlite3) + encrypted files on disk        │
└────────────────────────────────────────────────────────────┘
```

The UI is served from a private `app://aegis` scheme, which only reads files inside `dist/renderer`. This lets the Content Security Policy forbid inline scripts and all network connections.

---

## Security design

### Key hierarchy

Each account has a random 256-bit **vault key (VEK)**. The vault key itself is never stored. It is stored wrapped (encrypted) in two ways:

1. **Password wrap:** a key derived from the master password with **PBKDF2-SHA256** (600,000 iterations, random 16-byte salt per account) encrypts the vault key.
2. **Recovery wrap (optional):** a key derived from the recovery key with **HKDF-SHA256** encrypts the same vault key. A recovery key is 256 random bits, so a slow key-derivation function is not needed.

Changing the master password re-wraps the vault key under a new derived key. Stored data is not re-encrypted.

### Encryption

- **Algorithm:** AES-256-GCM (authenticated encryption) everywhere.
- **IVs:** a fresh random 12-byte IV for every encryption. IV reuse is never possible by design.
- **Authentication:** the 16-byte GCM tag is verified on every decryption. Any change to the ciphertext is detected.
- **Context binding (AAD):** each ciphertext is bound to what it belongs to, so it cannot be moved elsewhere.

| Data | Additional authenticated data |
|---|---|
| Wrapped vault key | `aegis-box:vek:v1:<username>` |
| Recovery-wrapped vault key | `aegis-box:vek-recovery:v1:<username>` |
| Password entry | `<username>:entry:<entry-id>` |
| File metadata | `<username>:file-meta:<file-id>` |
| File contents | `<username>:file-data:<file-id>` |
| Backup contents | the backup header (authenticated as a whole) |

### Isolation

Each user's data is encrypted under that user's key, and every query is filtered by username. One user's key cannot open another user's data.

### Electron hardening

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- Navigation outside the app is blocked. New windows and webviews are refused.
- Content Security Policy: `default-src 'none'`, `script-src 'self'`, `connect-src 'none'`, `object-src 'none'`.
- Every IPC request must come from the app's own page, use an allowlisted channel, and pass payload validation.
- The preload script exposes only `invoke` and an auto-lock event. It does not expose `ipcRenderer`.

### Activity log integrity

Each activity record stores `prev_hash` and `hash`, where `hash = SHA-256(prev_hash || record)`. Editing, deleting, or reordering any record breaks the chain at that point, and the Activity Log page reports it.

---

## Threats and mitigations

| Threat | Mitigation |
|---|---|
| Online brute-force guessing of the master password | Lockout after 5 failures, increasing up to 1 hour; PBKDF2 makes each guess slow |
| Offline guessing after the database file is stolen | PBKDF2 600,000 iterations, unique salt per account |
| Reading data from a stolen database or disk | All passwords, file contents, and file metadata are AES-256-GCM encrypted |
| Modifying ciphertext (bit flipping) | GCM authentication tag verified on every decryption |
| Swapping encrypted records between users or entries | AAD binding to username and record ID |
| Reusing a nonce | Fresh random 12-byte IV for every encryption |
| Guessing the recovery key | 256 random bits; only the wrapped form is stored |
| Tampering with a backup | Authenticated header and GCM verification before restore |
| Restoring someone else's backup | Owner check and passphrase requirement |
| Editing or deleting activity records | SHA-256 hash chain, verified in the UI |
| Secrets leaking into logs | Activity schema has no field for passwords, keys, or file contents |
| Someone using an unattended, unlocked vault | Auto-lock after inactivity; the vault key is zeroed on lock |
| Password left on the clipboard | Cleared after 30 seconds, only if the value is unchanged |
| Cross-site scripting or injected scripts | Strict Content Security Policy with no inline scripts |
| Renderer gaining system access | Sandbox, context isolation, no Node.js in the renderer |
| Unauthorized IPC calls | Origin check, channel allowlist, payload validation |
| Path traversal in the `app://` handler | Resolved paths must stay inside `dist/renderer` |
| SQL injection | Parameterized queries only |
| Oversized inputs | Length limits on fields; 25 MB file limit |
| Active content in uploads (SVG scripts) | SVG is never previewed; previews allow only images and PDFs |

### Residual risks

These are not fully addressed by the application:

- **Malware or keyloggers** on the computer can capture the master password as it is typed. Encryption cannot prevent this.
- **Memory inspection:** JavaScript strings cannot be wiped from memory. Keys are zeroed on lock, on a best-effort basis.
- **Unlocked session:** someone with physical access to an unlocked vault can read what is on screen.
- **Lockout as a denial of service:** anyone can lock a known username by submitting wrong passwords.
- **Local lockout reset:** someone with the database file can reset the failed-attempt counter. PBKDF2 keeps offline guessing expensive.
- **Activity log rewrite:** someone with full write access to the database could recompute the whole hash chain. Stronger guarantees require storing the latest hash outside the database.
- **Backup file security:** a backup contains account key information, so its passphrase must be strong and the file should be stored safely.

---

## Testing

```bash
npm test
```

**54 automated tests** across five suites:

| Suite | Tests | Covers |
|---|---|---|
| `tests/security.test.js` | 21 | Encryption, tampering, IVs, PBKDF2, registration, lockout, password change, recovery, backup, activity filters, generator |
| `tests/store.test.js` | 11 | SQLite persistence, lockout across restarts, CRUD, isolation, no plaintext on disk, file tampering, backup and restore |
| `tests/integrity.test.js` | 3 | Hash chain: intact log verifies, edits and deletions are detected |
| `tests/ipc.test.js` | 14 | Channel allowlist, origin rejection, preload/handler match, validation, locked sessions, auto-lock, clipboard, dialogs, reveal-on-demand |
| `tests/ui/app.test.tsx` | 5 | Sign-in screen, lockout message, successful sign-in, password masking and reveal, auto-lock notice |

The UI tests cover key flows. Manual testing in the running app is still recommended.

---

## Project structure

```
aegis-box/
├── src/
│   ├── core/                  # Security core (plain Node.js)
│   │   ├── crypto.js          # AES-256-GCM, PBKDF2, HKDF, key formats, error types
│   │   ├── auth.js            # Accounts, unlock, lockout, password change, recovery
│   │   ├── backup.js          # Encrypted single-file backup and verified restore
│   │   ├── activity.js        # Activity records and filters
│   │   ├── generator.js       # Password generator and strength estimate
│   │   └── store.js           # SQLite persistence, encrypted files, hash chain
│   ├── main/                  # Electron main process (trusted)
│   │   ├── main.js            # Window, app:// scheme, CSP, auto-lock timer
│   │   ├── session.js         # In-memory session holding the vault key
│   │   ├── ipc.js             # Allowlisted handlers and response wrapper
│   │   ├── validation.js      # Payload validators
│   │   └── settings.js        # Non-secret preferences
│   ├── preload/
│   │   └── preload.js         # contextBridge allowlist
│   └── renderer/              # React UI (untrusted, sandboxed)
│       ├── App.tsx, context.ts, api.ts, format.ts, types.ts
│       ├── components/ui.tsx
│       └── screens/           # Auth, Shell, Dashboard, Passwords, Files,
│                              # Generator, Activity, Backup, Settings
├── tests/                     # Jest test suites (see above)
├── dist/renderer/             # Built UI (generated by Vite)
├── vite.config.ts
├── tsconfig.json
├── tailwind.config.cjs
├── babel.jest.cjs
├── package.json
├── README.md
└── REQUIREMENTS.md            # Checklist against the project proposal
```

---

## Where your data is stored

The app stores data in the Electron user-data folder:

| Platform | Location |
|---|---|
| Windows | `%APPDATA%\aegis-box\` |
| macOS | `~/Library/Application Support/aegis-box/` |
| Linux | `~/.config/aegis-box/` |

Files in that folder:

- `aegis-box.db` — the SQLite database (accounts, encrypted entries, file metadata, activity log)
- `files/` — encrypted file contents, one `.bin` file per uploaded file
- `settings.json` — auto-lock duration and backup folder (no secrets)

You can open `aegis-box.db` with [DB Browser for SQLite](https://sqlitebrowser.org/) to inspect it. Close the app first. Passwords and file contents appear only as ciphertext.

---

## Building an installer

```bash
npm run dist
```

The installer is written to the `release/` folder:

- Windows: NSIS installer
- macOS: DMG
- Linux: AppImage

Unsigned builds trigger a warning on Windows (SmartScreen) and macOS (Gatekeeper). Code signing requires a certificate, which is not configured in this project.

---

## Troubleshooting

**`better-sqlite3` fails to install with "Could not find any Visual Studio installation"**
Use Node.js 22 LTS. Prebuilt binaries are available for LTS releases, so no compiler is needed. Alternatively, install Visual Studio 2022 Build Tools with the "Desktop development with C++" workload.

**`EPERM` errors when deleting or updating `node_modules`**
Close VS Code and all terminals, delete the `node_modules` folder, and run `npm install` again.

**Electron reports that the module was compiled for a different Node version**
Run `npm run rebuild:electron` once after `npm install`.

**The window does not open after `npm start`**
Check that `dist/renderer/index.html` exists (run `npm run build:renderer`), then start again. Send the full terminal output if the problem continues.

---

## Known limitations

- The Electron window, native file dialogs, and OS clipboard behavior have been verified by automated tests only where possible. Manual testing on each target platform is recommended.
- The UI tests cover key flows, not every screen.
- Revealed passwords remain in the renderer while they are displayed.
- JavaScript strings cannot be wiped from memory.
- A backup restores the account as it was when the backup was made. The master password from that time may be needed.
- Lockout state is stored locally, so someone with the database file can reset it.
- The activity hash chain detects tampering but does not prevent a full rewrite by someone with database write access.
- Files are handled in memory and limited to 25 MB.
- Activity log times are in UTC.
- There is no sync between devices. Backups are the transfer method.
- No code signing is configured for installers.

---

## Roadmap

- Store the latest activity-chain hash outside the database.
- Stop sending stored passwords to the renderer at all, not only until they are revealed.
- Streaming encryption for files larger than 25 MB.
- UI tests for every screen, plus end-to-end tests in a running Electron window.
- Code signing and automatic updates.

---

## License

Academic project. Add a license file (for example MIT) before publishing if you plan to reuse the code.

## Acknowledgements

Built as an Information Security course project at HITMS. Uses open-source libraries listed in `package.json`.
