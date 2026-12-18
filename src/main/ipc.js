'use strict';
/**
 * IPC layer. Every channel is allowlisted by being registered here. Each request must come from
 * the trusted renderer URL. Responses are {ok, data} or {ok:false, error:{code, message}}.
 * Key material (vault key, wrapped keys, passphrases) never appears in a response.
 */
const fs = require('fs');
const path = require('path');
const C = require('../core/crypto');
const A = require('../core/auth');
const G = require('../core/generator');
const V = require('./validation');

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 10 * 1024 * 1024;
const MAX_RESTORE_BYTES = 200 * 1024 * 1024;
const PREVIEWABLE = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'];
const CLIPBOARD_CLEAR_MS = 30 * 1000;
const BACKUP_EXT = 'aegisbak';

function safeFileName(name) {
  return path.basename(String(name)).replace(/[\\/:*?"<>|]/g, '_').slice(0, 200) || 'file';
}

function createHandlers({ store, session, settings, dialog, clipboard, fileSystem = fs, now = () => Date.now() }) {
  const autoLockMs = () => settings.get().autoLockMinutes * 60 * 1000;

  const lockSession = () => {
    const username = session.lock();
    if (username) store.logEvent(username, 'VAULT_LOCKED');
    return username;
  };

  const checkExpiry = () => {
    if (session.isExpired(now(), autoLockMs())) lockSession();
  };

  /** Every vault operation goes through here: checks inactivity, requires an unlocked session. */
  const requireUser = () => {
    checkExpiry();
    const vek = session.require();
    session.touch(now());
    return { username: session.username, vek };
  };

  const startSession = (username, fullName, vek) => {
    if (session.isUnlocked()) lockSession();
    session.unlock(username, fullName, vek, now());
  };

  const entryFields = (p) => ({
    siteName: V.text(p.siteName, 'Website / application name', { max: 120 }),
    url: V.text(p.url, 'Website URL', { max: 500, optional: true }),
    login: V.text(p.login, 'Username / email', { max: 200, optional: true }),
    password: V.text(p.password, 'Password', { max: 1000 }),
    notes: V.text(p.notes, 'Notes', { max: 2000, optional: true }),
    category: V.text(p.category, 'Category', { max: 60, optional: true }),
  });

  const USERNAME = (v) => V.pattern(v, 'Username', /^[a-zA-Z0-9_.-]{3,32}$/,
    'Username must be 3-32 characters: letters, digits, _ . -');

  return {
    // ----- session and authentication -----
    'session:status': async () => ({
      unlocked: session.isUnlocked(),
      username: session.username,
      fullName: session.fullName,
      autoLockMinutes: settings.get().autoLockMinutes,
    }),

    'session:touch': async () => {
      checkExpiry();
      session.touch(now());
      return { unlocked: session.isUnlocked() };
    },

    'session:lock': async () => {
      if (session.isUnlocked()) lockSession();
      return { unlocked: false };
    },

    'auth:register': async (p) => {
      const username = USERNAME(p.username);
      const fullName = V.text(p.fullName, 'Full name', { max: 100 });
      const password = V.text(p.password, 'Master password', { min: A.MIN_PASSWORD_LENGTH, max: 256 });
      V.same(password, p.confirmPassword, 'Master passwords do not match');
      const { vek, recoveryKey } = await store.register({
        username, fullName, password, withRecoveryKey: p.withRecoveryKey === true,
      });
      startSession(username, fullName, vek);
      return { username, fullName, recoveryKey };
    },

    'auth:login': async (p) => {
      const username = USERNAME(p.username);
      const password = V.text(p.password, 'Master password', { max: 256 });
      const vek = await store.login(username, password);
      const info = store.accountInfo(username);
      startSession(username, info.fullName, vek);
      return { username, fullName: info.fullName };
    },

    'auth:recover': async (p) => {
      const username = USERNAME(p.username);
      const recoveryKey = V.text(p.recoveryKey, 'Recovery key', { max: 100 });
      const newPassword = V.text(p.newPassword, 'New master password', { min: A.MIN_PASSWORD_LENGTH, max: 256 });
      V.same(newPassword, p.confirmPassword, 'Passwords do not match');
      const vek = await store.recoverAccount(username, recoveryKey, newPassword);
      const info = store.accountInfo(username);
      startSession(username, info.fullName, vek);
      return { username, fullName: info.fullName };
    },

    'auth:changePassword': async (p) => {
      const { username } = requireUser();
      const current = V.text(p.currentPassword, 'Current master password', { max: 256 });
      const next = V.text(p.newPassword, 'New master password', { min: A.MIN_PASSWORD_LENGTH, max: 256 });
      V.same(next, p.confirmPassword, 'New passwords do not match');
      const vek = await store.changePassword(username, current, next);
      C.wipe(vek); // the vault key is unchanged; the session keeps its copy
      return { changed: true };
    },

    'auth:logout': async () => {
      if (session.isUnlocked()) {
        const username = session.username;
        store.logEvent(username, 'LOGOUT');
        session.lock();
      }
      return { loggedOut: true };
    },

    // ----- settings and dashboard -----
    'settings:get': async () => settings.get(),

    'settings:update': async (p) => {
      requireUser();
      const patch = {};
      if (p.autoLockMinutes !== undefined) patch.autoLockMinutes = p.autoLockMinutes;
      if (p.defaultBackupDir !== undefined) {
        patch.defaultBackupDir = V.text(p.defaultBackupDir, 'Backup folder', { max: 500, optional: true }) || null;
      }
      return settings.update(patch);
    },

    'dashboard:summary': async () => {
      const { username } = requireUser();
      const info = store.accountInfo(username);
      const counts = store.counts(username);
      const s = settings.get();
      return {
        username,
        fullName: info.fullName,
        createdAt: info.createdAt,
        passwordCount: counts.passwords,
        fileCount: counts.files,
        recentActivity: store.listActivity(username).slice(0, 5),
        lastBackupAt: s.lastBackupAt[username] || null,
        security: {
          recoveryKeyEnabled: info.hasRecoveryKey,
          pbkdf2Iterations: info.pbkdf2Iterations,
          autoLockMinutes: s.autoLockMinutes,
        },
      };
    },

    // ----- password manager -----
    'passwords:list': async () => {
      const { username, vek } = requireUser();
      // Passwords are not sent to the renderer in the list; only a strength rating is.
      return store.listEntries(username, vek).map(({ password, ...rest }) => ({
        ...rest,
        strength: G.estimateStrength(password),
      }));
    },

    'passwords:reveal': async (p) => {
      const { username, vek } = requireUser();
      const id = V.pattern(p.id, 'Entry ID', V.ID_RE, 'Invalid entry ID');
      return { password: store.getEntry(username, vek, id).password };
    },

    'passwords:add': async (p) => {
      const { username, vek } = requireUser();
      const id = store.addEntry(username, vek, entryFields(p));
      return { id };
    },

    'passwords:update': async (p) => {
      const { username, vek } = requireUser();
      const id = V.pattern(p.id, 'Entry ID', V.ID_RE, 'Invalid entry ID');
      store.updateEntry(username, vek, id, entryFields(p));
      return { updated: true };
    },

    'passwords:delete': async (p) => {
      const { username, vek } = requireUser();
      store.deleteEntry(username, vek, V.pattern(p.id, 'Entry ID', V.ID_RE, 'Invalid entry ID'));
      return { deleted: true };
    },

    'clipboard:copyField': async (p) => {
      const { username, vek } = requireUser();
      const id = V.pattern(p.id, 'Entry ID', V.ID_RE, 'Invalid entry ID');
      const field = V.oneOf(p.field, 'Field', ['password', 'login']);
      const entry = store.listEntries(username, vek).find((e) => e.id === id);
      if (!entry) throw new C.ValidationError('Password entry not found');
      return scheduleClipboard(entry[field] || '');
    },

    'clipboard:copyText': async (p) => scheduleClipboard(V.text(p.text, 'Text', { max: 1000 })),

    'system:saveText': async (p) => {
      requireUser();
      const text = V.text(p.text, 'Text', { max: 5000 });
      const name = safeFileName(V.text(p.suggestedName, 'File name', { max: 100 }));
      const res = await dialog.showSaveDialog({ defaultPath: name, filters: [{ name: 'Text file', extensions: ['txt'] }] });
      if (res.canceled || !res.filePath) return { saved: false };
      fileSystem.writeFileSync(res.filePath, text, { mode: 0o600 });
      return { saved: true, path: res.filePath };
    },

    'passwords:generate': async (p) => {
      const password = G.generatePassword({
        length: V.int(p.length === undefined ? 20 : p.length, 'Length', 8, 128),
        upper: p.upper !== false,
        lower: p.lower !== false,
        digits: p.digits !== false,
        symbols: p.symbols !== false,
      });
      return { password, strength: G.estimateStrength(password) };
    },

    // ----- encrypted file vault -----
    'files:list': async () => {
      const { username, vek } = requireUser();
      return store.listFiles(username, vek);
    },

    'files:upload': async (p) => {
      const { username, vek } = requireUser();
      const name = V.text(p.name, 'File name', { max: 255 });
      const mime = V.text(p.mime, 'File type', { max: 100, optional: true }) || 'application/octet-stream';
      const data = V.base64(p.dataBase64, 'File data', Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 4);
      const buffer = Buffer.from(data, 'base64');
      const id = store.uploadFile(username, vek, { name, mime, buffer });
      return { id };
    },

    'files:preview': async (p) => {
      const { username, vek } = requireUser();
      const id = V.pattern(p.id, 'File ID', V.ID_RE, 'Invalid file ID');
      const meta = store.listFiles(username, vek).find((f) => f.id === id);
      if (!meta) throw new C.ValidationError('File not found');
      if (!PREVIEWABLE.includes(meta.mime)) {
        throw new C.ValidationError('Preview is not available for this file type. You can download it instead.');
      }
      if (meta.size > MAX_PREVIEW_BYTES) throw new C.ValidationError('File is too large to preview');
      const file = store.downloadFile(username, vek, id, { record: false });
      return { mime: meta.mime, dataUrl: `data:${meta.mime};base64,${file.buffer.toString('base64')}` };
    },

    'files:download': async (p) => {
      const { username, vek } = requireUser();
      const id = V.pattern(p.id, 'File ID', V.ID_RE, 'Invalid file ID');
      const file = store.downloadFile(username, vek, id, { record: false });
      const res = await dialog.showSaveDialog({ defaultPath: safeFileName(file.name) });
      if (res.canceled || !res.filePath) return { saved: false };
      fileSystem.writeFileSync(res.filePath, file.buffer, { mode: 0o600 });
      store.log({ type: 'FILE_DOWNLOADED', username, detail: safeFileName(file.name) });
      return { saved: true, path: res.filePath };
    },

    'files:delete': async (p) => {
      const { username, vek } = requireUser();
      store.deleteFile(username, vek, V.pattern(p.id, 'File ID', V.ID_RE, 'Invalid file ID'));
      return { deleted: true };
    },

    // ----- activity log -----
    'activity:list': async (p) => {
      const { username } = requireUser();
      const filters = {
        search: V.text(p.search, 'Search', { max: 200, optional: true }),
        type: p.type ? V.oneOf(p.type, 'Activity type', Object.keys(require('../core/activity').ACTIVITY_TYPES), { optional: true }) : null,
        status: V.oneOf(p.status || 'all', 'Status', ['all', 'success', 'failure']),
        dateFrom: p.dateFrom ? V.pattern(p.dateFrom, 'Start date', V.DATE_RE, 'Invalid start date') : null,
        dateTo: p.dateTo ? V.pattern(p.dateTo, 'End date', V.DATE_RE, 'Invalid end date') : null,
      };
      if (filters.status === 'all') filters.status = null;
      return store.listActivity(username, filters).slice(0, 500);
    },

    'activity:verify': async () => {
      requireUser();
      return store.verifyActivityLog();
    },

    // ----- encrypted backup and recovery -----
    'backup:create': async (p) => {
      const { username } = requireUser();
      const passphrase = V.text(p.passphrase, 'Backup passphrase', { min: 12, max: 256 });
      const dir = settings.get().defaultBackupDir || '';
      const stamp = new Date().toISOString().slice(0, 10);
      const res = await dialog.showSaveDialog({
        defaultPath: path.join(dir, `aegis-backup-${username}-${stamp}.${BACKUP_EXT}`),
        filters: [{ name: 'Aegis Box backup', extensions: [BACKUP_EXT] }],
      });
      if (res.canceled || !res.filePath) return { saved: false };
      const buffer = await store.createBackup(username, passphrase);
      fileSystem.writeFileSync(res.filePath, buffer, { mode: 0o600 });
      const createdAt = new Date().toISOString();
      settings.update({ lastBackupAt: { [username]: createdAt } });
      return { saved: true, path: res.filePath, sizeBytes: buffer.length, createdAt };
    },

    'backup:restore': async (p) => {
      const { username } = requireUser();
      const passphrase = V.text(p.passphrase, 'Backup passphrase', { min: 12, max: 256 });
      const confirmOverwrite = p.confirmOverwrite === true;
      const res = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [{ name: 'Aegis Box backup', extensions: [BACKUP_EXT] }],
      });
      if (res.canceled || !res.filePaths || !res.filePaths[0]) return { restored: false };
      const filePath = res.filePaths[0];
      if (fileSystem.statSync(filePath).size > MAX_RESTORE_BYTES) {
        throw new C.ValidationError('Backup file is too large');
      }
      const result = await store.restoreBackup(username, fileSystem.readFileSync(filePath), passphrase, { confirmOverwrite });
      // Restored key material may differ from the session's copy, so require a fresh sign-in.
      lockSession();
      return { restored: true, requiresLogin: true, ...result };
    },

    'recovery:regenerate': async (p) => {
      const { username } = requireUser();
      const currentPassword = V.text(p.currentPassword, 'Current master password', { max: 256 });
      const vek = await store.login(username, currentPassword);
      try {
        return { recoveryKey: store.regenerateRecoveryKey(username, vek) };
      } finally {
        C.wipe(vek);
      }
    },
  };

  function scheduleClipboard(text) {
    clipboard.writeText(text);
    setTimeout(() => {
      // Only clear if the clipboard still holds what we copied, so the user's own copies are untouched.
      if (clipboard.readText() === text) clipboard.writeText('');
    }, CLIPBOARD_CLEAR_MS);
    return { clearsInSeconds: CLIPBOARD_CLEAR_MS / 1000 };
  }
}

function toClientError(err) {
  if (err instanceof C.AegisError) {
    return { code: err.code, message: err.message, retrySeconds: err.retrySeconds };
  }
  return { code: 'INTERNAL', message: 'Something went wrong. Please try again.' };
}

/** Registers each handler with ipcMain behind the sender check and the uniform response shape. */
function registerIpc(ipcMain, handlers, { isTrustedUrl }) {
  for (const [channel, run] of Object.entries(handlers)) {
    ipcMain.handle(channel, async (event, payload) => {
      try {
        const url = (event && event.senderFrame && event.senderFrame.url) || '';
        if (!isTrustedUrl(url)) {
          throw new C.AegisError('Request from an untrusted origin was blocked', 'FORBIDDEN');
        }
        const data = await run(payload && typeof payload === 'object' ? payload : {});
        return { ok: true, data };
      } catch (err) {
        return { ok: false, error: toClientError(err) };
      }
    });
  }
}

module.exports = { createHandlers, registerIpc, safeFileName };
