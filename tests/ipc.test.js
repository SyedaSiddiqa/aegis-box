'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const C = require('../src/core/crypto');
const { VaultStore } = require('../src/core/store');
const { Session } = require('../src/main/session');
const { Settings } = require('../src/main/settings');
const { createHandlers, registerIpc } = require('../src/main/ipc');

jest.setTimeout(120000);
const PW = 'correct-horse-battery-staple';
const TRUSTED = 'file:///app/src/renderer/index.html';
const PRELOAD_PATH = path.join(__dirname, '..', 'src', 'preload', 'preload.js');

let dir, store, session, settings, ipc, dialog, clipboard, handlers;

function fakeIpcMain() {
  return { handlers: {}, handle(channel, fn) { this.handlers[channel] = fn; } };
}

const call = (channel, payload = {}, url = TRUSTED) =>
  ipc.handlers[channel]({ senderFrame: { url } }, payload);

async function registerAna(extra = {}) {
  return call('auth:register', { username: 'ana', fullName: 'Ana Khan', password: PW, confirmPassword: PW, ...extra });
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ipc-'));
  store = new VaultStore({ dbPath: path.join(dir, 'vault.db'), filesDir: path.join(dir, 'files') });
  session = new Session();
  settings = new Settings(path.join(dir, 'settings.json'), { defaultBackupDir: dir });
  dialog = {
    nextSave: null,
    nextOpen: null,
    async showSaveDialog() { return this.nextSave ? { canceled: false, filePath: this.nextSave } : { canceled: true }; },
    async showOpenDialog() { return this.nextOpen ? { canceled: false, filePaths: [this.nextOpen] } : { canceled: true, filePaths: [] }; },
  };
  clipboard = { text: '', writeText(t) { this.text = t; }, readText() { return this.text; } };
  handlers = createHandlers({ store, session, settings, dialog, clipboard });
  ipc = fakeIpcMain();
  registerIpc(ipc, handlers, { isTrustedUrl: (url) => url === TRUSTED });
});

afterEach(() => {
  session.lock();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('only registered channels exist, and requests from untrusted origins are refused', async () => {
  expect(ipc.handlers['admin:dump']).toBeUndefined();
  const res = await call('session:status', {}, 'https://evil.example/');
  expect(res).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
});

test('preload allowlist matches the registered IPC channels exactly', () => {
  const src = fs.readFileSync(PRELOAD_PATH, 'utf8');
  const block = src.match(/CHANNELS = Object\.freeze\(\[([\s\S]*?)\]\)/)[1];
  const preloadChannels = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
  expect(preloadChannels).toEqual(Object.keys(handlers).sort());
});

test('registration unlocks the session and never returns key material', async () => {
  const res = await registerAna({ withRecoveryKey: true });
  expect(res.ok).toBe(true);
  expect(res.data.recoveryKey).toMatch(/^[0-9A-F]{8}(-[0-9A-F]{8}){7}$/);
  expect(session.isUnlocked()).toBe(true);
  const body = JSON.stringify(res);
  expect(body).not.toContain(PW);
  expect(body).not.toContain(session.vek.toString('base64'));
  expect(body).not.toContain(session.vek.toString('hex'));
});

test('validation rejects mismatched and short passwords before reaching the core', async () => {
  const mismatch = await call('auth:register', { username: 'ana', fullName: 'A', password: PW, confirmPassword: 'other-password-x' });
  expect(mismatch).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  const short = await call('auth:register', { username: 'ana', fullName: 'A', password: 'short', confirmPassword: 'short' });
  expect(short).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
});

test('vault endpoints refuse access while locked', async () => {
  await registerAna();
  await call('session:lock');
  expect(await call('passwords:list')).toMatchObject({ ok: false, error: { code: 'LOCKED' } });
  expect(await call('files:list')).toMatchObject({ ok: false, error: { code: 'LOCKED' } });
});

test('password entries can be added, validated, updated, and deleted through IPC', async () => {
  await registerAna();
  const bad = await call('passwords:add', { siteName: '', password: 'x' });
  expect(bad).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });

  const added = await call('passwords:add', { siteName: 'GitHub', login: 'ana', password: 'gh-password-1', category: 'Work' });
  expect(added.ok).toBe(true);
  const list = await call('passwords:list');
  expect(list.data[0].password).toBeUndefined();
  expect(list.data[0].strength.label).toBeDefined();
  expect((await call('passwords:reveal', { id: added.data.id })).data.password).toBe('gh-password-1');

  await call('passwords:update', { id: added.data.id, siteName: 'GitHub', login: 'ana2', password: 'gh-password-2' });
  expect((await call('passwords:list')).data[0].login).toBe('ana2');

  await call('passwords:delete', { id: added.data.id });
  expect((await call('passwords:list')).data).toHaveLength(0);
  expect(await call('passwords:delete', { id: 'not-an-id' })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
});

test('inactivity auto-lock wipes the key and records VAULT_LOCKED', async () => {
  await registerAna();
  session.lastActivity = Date.now() - 6 * 60 * 1000; // default auto-lock is 5 minutes
  expect(await call('passwords:list')).toMatchObject({ ok: false, error: { code: 'LOCKED' } });
  expect(session.isUnlocked()).toBe(false);
  expect(session.vek).toBeNull();
  const types = store.listActivity('ana').map((a) => a.type);
  expect(types).toContain('VAULT_LOCKED');
});

test('failed sign-ins return INVALID_CREDENTIALS, then ACCOUNT_LOCKED with a retry time', async () => {
  await registerAna();
  await call('session:lock');
  let last;
  for (let i = 0; i < 5; i++) last = await call('auth:login', { username: 'ana', password: 'wrong-password-value' });
  expect(last).toMatchObject({ ok: false, error: { code: 'INVALID_CREDENTIALS' } });
  const locked = await call('auth:login', { username: 'ana', password: PW });
  expect(locked.ok).toBe(false);
  expect(locked.error.code).toBe('ACCOUNT_LOCKED');
  expect(locked.error.retrySeconds).toBeGreaterThan(0);
});

test('password generator returns a strong password and rejects bad options', async () => {
  const res = await call('passwords:generate', { length: 24, symbols: false });
  expect(res.data.password).toHaveLength(24);
  expect(res.data.strength.score).toBeGreaterThanOrEqual(3);
  expect(await call('passwords:generate', { length: 3 })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
});

test('copying a password to the clipboard clears it after 30 seconds if unchanged', async () => {
  await registerAna();
  const added = await call('passwords:add', { siteName: 'Bank', password: 'bank-password-9' });
  jest.useFakeTimers();
  try {
    const res = await call('clipboard:copyField', { id: added.data.id, field: 'password' });
    expect(res.data.clearsInSeconds).toBe(30);
    expect(clipboard.text).toBe('bank-password-9');
    jest.advanceTimersByTime(30 * 1000);
    expect(clipboard.text).toBe('');
  } finally {
    jest.useRealTimers();
  }
});

test('file upload, preview, and download work; active content types are not previewed', async () => {
  await registerAna();
  const bytes = Buffer.from([137, 80, 78, 71, 1, 2, 3]);
  const up = await call('files:upload', { name: 'photo.png', mime: 'image/png', dataBase64: bytes.toString('base64') });
  expect(up.ok).toBe(true);

  const preview = await call('files:preview', { id: up.data.id });
  expect(preview.data.dataUrl.startsWith('data:image/png;base64,')).toBe(true);

  const svg = await call('files:upload', { name: 'logo.svg', mime: 'image/svg+xml', dataBase64: Buffer.from('<svg/>').toString('base64') });
  expect(await call('files:preview', { id: svg.data.id })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });

  const out = path.join(dir, 'exported.png');
  dialog.nextSave = out;
  const dl = await call('files:download', { id: up.data.id });
  expect(dl.data).toMatchObject({ saved: true, path: out });
  expect(fs.readFileSync(out).equals(bytes)).toBe(true);
  expect(store.listActivity('ana').map((a) => a.type)).toContain('FILE_DOWNLOADED');
});

test('backup creation and restoration through dialogs; restore needs confirmation and forces sign-in', async () => {
  await registerAna();
  await call('passwords:add', { siteName: 'Kept', password: 'kept-password-1' });
  const backupPath = path.join(dir, 'vault.aegisbak');
  dialog.nextSave = backupPath;
  const created = await call('backup:create', { passphrase: 'backup-passphrase-1' });
  expect(created.data).toMatchObject({ saved: true, path: backupPath });
  expect(fs.existsSync(backupPath)).toBe(true);
  expect(fs.readFileSync(backupPath, 'utf8')).not.toContain('kept-password-1');
  expect((await call('dashboard:summary')).data.lastBackupAt).toBe(created.data.createdAt);

  await call('passwords:add', { siteName: 'Later', password: 'later-password-1' });
  dialog.nextOpen = backupPath;
  expect(await call('backup:restore', { passphrase: 'backup-passphrase-1', confirmOverwrite: false }))
    .toMatchObject({ ok: false, error: { code: 'VALIDATION' } });

  const restored = await call('backup:restore', { passphrase: 'backup-passphrase-1', confirmOverwrite: true });
  expect(restored.data).toMatchObject({ restored: true, requiresLogin: true, passwordCount: 1 });
  expect(session.isUnlocked()).toBe(false);

  const login = await call('auth:login', { username: 'ana', password: PW });
  expect(login.ok).toBe(true);
  expect((await call('passwords:list')).data.map((e) => e.siteName)).toEqual(['Kept']);
});

test('dashboard reports counts and security status without key material', async () => {
  await registerAna({ withRecoveryKey: true });
  await call('passwords:add', { siteName: 'One', password: 'one-password-1' });
  const res = await call('dashboard:summary');
  expect(res.data).toMatchObject({
    passwordCount: 1,
    fileCount: 0,
    security: { recoveryKeyEnabled: true, pbkdf2Iterations: 600000, autoLockMinutes: 5 },
  });
  expect(res.data.recentActivity.length).toBeGreaterThan(0);
});

test('sign-out is logged and locks the session', async () => {
  await registerAna();
  await call('auth:logout');
  expect(session.isUnlocked()).toBe(false);
  expect(store.listActivity('ana').map((a) => a.type)).toContain('LOGOUT');
});
