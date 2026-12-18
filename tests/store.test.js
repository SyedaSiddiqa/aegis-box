'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const C = require('../src/core/crypto');
const { VaultStore } = require('../src/core/store');

jest.setTimeout(120000);
const PW = 'correct-horse-battery-staple';
const SECRET_ENTRY_PW = 'Sup3r-Secret-Entry-Pass!';
let dir;
let store;

const open = () => new VaultStore({ dbPath: path.join(dir, 'vault.db'), filesDir: path.join(dir, 'files') });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-'));
  store = open();
});
afterEach(() => {
  try { store.close(); } catch (_) { /* already closed */ }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('register and login persist across reopening the database; lockout survives restart', async () => {
  const { vek } = await store.register({ username: 'alice', fullName: 'Alice', password: PW });
  for (let i = 0; i < 5; i++) {
    await expect(store.login('alice', 'wrong-password-value')).rejects.toThrow(C.InvalidCredentialsError);
  }
  store.close();
  store = open();
  await expect(store.login('alice', PW)).rejects.toThrow(C.AccountLockedError);
  expect(vek).toBeDefined();
  const types = store.listActivity('alice').map((a) => a.type);
  expect(types).toContain('REGISTERED');
  expect(types.filter((t) => t === 'LOGIN_FAILED')).toHaveLength(5);
  expect(types).toContain('ACCOUNT_LOCKED');
});

test('failed attempts for unknown users are logged without revealing whether the account exists', async () => {
  await expect(store.login('ghost', PW)).rejects.toThrow(C.InvalidCredentialsError);
  const failed = store.listActivity(null, { status: 'failure' });
  expect(failed.some((a) => a.username === 'ghost' && a.type === 'LOGIN_FAILED')).toBe(true);
});

test('password entries are encrypted at rest and fully CRUD-capable', async () => {
  const { vek } = await store.register({ username: 'bob', fullName: 'Bob', password: PW });
  const id = store.addEntry('bob', vek, { siteName: 'GitHub', url: 'https://github.com', login: 'bob', password: SECRET_ENTRY_PW, category: 'Work' });
  let list = store.listEntries('bob', vek);
  expect(list).toHaveLength(1);
  expect(list[0].password).toBe(SECRET_ENTRY_PW);

  store.updateEntry('bob', vek, id, { siteName: 'GitHub', login: 'bob2', password: 'new-pass-value-1' });
  list = store.listEntries('bob', vek);
  expect(list[0].login).toBe('bob2');
  expect(list[0].password).toBe('new-pass-value-1');

  store.deleteEntry('bob', vek, id);
  expect(store.listEntries('bob', vek)).toHaveLength(0);
  expect(() => store.deleteEntry('bob', vek, id)).toThrow(C.ValidationError);
});

test('user vaults are isolated: another user cannot read entries or files', async () => {
  const alice = await store.register({ username: 'alice3', fullName: 'Alice', password: PW });
  const bob = await store.register({ username: 'bob3', fullName: 'Bob', password: PW });
  store.addEntry('alice3', alice.vek, { siteName: 'Bank', login: 'a', password: SECRET_ENTRY_PW });
  store.uploadFile('alice3', alice.vek, { name: 'tax.pdf', buffer: Buffer.from('private') });
  expect(store.listEntries('bob3', bob.vek)).toHaveLength(0);
  expect(() => store.listEntries('alice3', bob.vek)).toThrow(C.IntegrityError);
  expect(store.listFiles('bob3', bob.vek)).toHaveLength(0);
});

test('entries and files contain no plaintext on disk or in the database file', async () => {
  const { vek } = await store.register({ username: 'carl', fullName: 'Carl', password: PW });
  store.addEntry('carl', vek, { siteName: 'Mail', login: 'carl', password: SECRET_ENTRY_PW });
  const fileText = 'TOP-SECRET-FILE-CONTENT-XYZ';
  const id = store.uploadFile('carl', vek, { name: 'plan.txt', mime: 'text/plain', buffer: Buffer.from(fileText) });
  store.close();

  const dbBytes = Buffer.concat(['vault.db', 'vault.db-wal', 'vault.db-shm']
    .map((f) => path.join(dir, f)).filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f)));
  const diskBytes = fs.readFileSync(path.join(dir, 'files', `${id}.bin`));
  for (const blob of [dbBytes, diskBytes]) {
    expect(blob.includes(SECRET_ENTRY_PW)).toBe(false);
    expect(blob.includes(fileText)).toBe(false);
  }
  store = open();
});

test('file upload, list, download round trip; tampered file on disk is detected', async () => {
  const { vek } = await store.register({ username: 'dina', fullName: 'Dina', password: PW });
  const content = Buffer.from([0, 1, 2, 3, 250, 251, 252, 253]);
  const id = store.uploadFile('dina', vek, { name: 'photo.png', mime: 'image/png', buffer: content });
  const listed = store.listFiles('dina', vek);
  expect(listed[0]).toMatchObject({ id, name: 'photo.png', mime: 'image/png', size: content.length });

  const got = store.downloadFile('dina', vek, id);
  expect(got.buffer.equals(content)).toBe(true);

  const diskPath = path.join(dir, 'files', `${id}.bin`);
  const env = JSON.parse(fs.readFileSync(diskPath, 'utf8'));
  const ct = Buffer.from(env.ct, 'base64');
  ct[0] ^= 0x01;
  fs.writeFileSync(diskPath, JSON.stringify({ ...env, ct: ct.toString('base64') }));
  expect(() => store.downloadFile('dina', vek, id)).toThrow(C.IntegrityError);
});

test('delete file removes both the DB row and the encrypted file on disk', async () => {
  const { vek } = await store.register({ username: 'erin', fullName: 'Erin', password: PW });
  const id = store.uploadFile('erin', vek, { name: 'notes.docx', buffer: Buffer.from('x') });
  const diskPath = path.join(dir, 'files', `${id}.bin`);
  expect(fs.existsSync(diskPath)).toBe(true);
  store.deleteFile('erin', vek, id);
  expect(fs.existsSync(diskPath)).toBe(false);
  expect(store.listFiles('erin', vek)).toHaveLength(0);
});

test('activity log records file and password events and supports filtering', async () => {
  const { vek } = await store.register({ username: 'finn', fullName: 'Finn', password: PW });
  const pid = store.addEntry('finn', vek, { siteName: 'Site', login: 'f', password: 'p-value-long-1' });
  const fid = store.uploadFile('finn', vek, { name: 'a.pdf', buffer: Buffer.from('a') });
  store.downloadFile('finn', vek, fid);
  store.deleteFile('finn', vek, fid);
  store.deleteEntry('finn', vek, pid);
  const types = store.listActivity('finn').map((a) => a.type);
  for (const t of ['PASSWORD_ADDED', 'FILE_UPLOADED', 'FILE_DOWNLOADED', 'FILE_DELETED', 'PASSWORD_DELETED']) {
    expect(types).toContain(t);
  }
  expect(store.listActivity('finn', { search: 'a.pdf' }).length).toBeGreaterThanOrEqual(3);
});

test('recovery key restores access and records RECOVERY_KEY_USED', async () => {
  const { recoveryKey } = await store.register({ username: 'gus', fullName: 'Gus', password: PW, withRecoveryKey: true });
  const vek = await store.recoverAccount('gus', recoveryKey, 'brand-new-password-1');
  expect(vek).toBeDefined();
  await expect(store.login('gus', 'brand-new-password-1')).resolves.toBeDefined();
  expect(store.listActivity('gus').map((a) => a.type)).toContain('RECOVERY_KEY_USED');
});

test('backup round trip restores into the owner vault; overwrite requires confirmation', async () => {
  const { vek } = await store.register({ username: 'hugo', fullName: 'Hugo', password: PW });
  store.addEntry('hugo', vek, { siteName: 'Kept', login: 'h', password: 'kept-password-1' });
  const fid = store.uploadFile('hugo', vek, { name: 'kept.txt', buffer: Buffer.from('kept content') });
  const backup = await store.createBackup('hugo', 'backup-passphrase-1');

  store.addEntry('hugo', vek, { siteName: 'Later', login: 'h', password: 'later-password-1' });
  store.deleteFile('hugo', vek, fid);

  await expect(store.restoreBackup('hugo', backup, 'backup-passphrase-1')).rejects.toThrow(C.ValidationError);
  const result = await store.restoreBackup('hugo', backup, 'backup-passphrase-1', { confirmOverwrite: true });
  expect(result).toMatchObject({ passwordCount: 1, fileCount: 1 });

  const names = store.listEntries('hugo', vek).map((e) => e.siteName);
  expect(names).toEqual(['Kept']);
  const restored = store.listFiles('hugo', vek);
  expect(store.downloadFile('hugo', vek, restored[0].id).buffer.toString()).toBe('kept content');
  expect(store.listActivity('hugo').map((a) => a.type)).toContain('BACKUP_RESTORED');
});

test('a backup cannot be restored into another account or with the wrong passphrase', async () => {
  await store.register({ username: 'ivy', fullName: 'Ivy', password: PW });
  await store.register({ username: 'jack', fullName: 'Jack', password: PW });
  const backup = await store.createBackup('ivy', 'backup-passphrase-1');
  await expect(store.restoreBackup('jack', backup, 'backup-passphrase-1', { confirmOverwrite: true }))
    .rejects.toThrow(C.AuthorizationError);
  await expect(store.restoreBackup('ivy', backup, 'wrong-passphrase-1', { confirmOverwrite: true }))
    .rejects.toThrow(C.IntegrityError);
});
