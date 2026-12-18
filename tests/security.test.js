'use strict';
const C = require('../src/core/crypto');
const A = require('../src/core/auth');
const B = require('../src/core/backup');
const Act = require('../src/core/activity');
const G = require('../src/core/generator');

jest.setTimeout(120000);
const PW = 'correct-horse-battery-staple';

describe('AES-256-GCM primitives', () => {
  test('round trip works and ciphertext does not contain plaintext', () => {
    const key = C.randomBytes(32);
    const pt = Buffer.from('SuperSecretDocumentContent');
    const env = C.encrypt(key, pt);
    expect(Buffer.from(env.ct, 'base64').includes(pt)).toBe(false);
    expect(C.decrypt(key, env).equals(pt)).toBe(true);
  });

  test('a fresh 12-byte IV is used for every encryption', () => {
    const key = C.randomBytes(32);
    const a = C.encrypt(key, Buffer.from('x'));
    const b = C.encrypt(key, Buffer.from('x'));
    expect(Buffer.from(a.iv, 'base64').length).toBe(12);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });

  test('tampered ciphertext is detected by the auth tag', () => {
    const key = C.randomBytes(32);
    const env = C.encrypt(key, Buffer.from('file bytes'));
    const ct = Buffer.from(env.ct, 'base64');
    ct[0] ^= 0x01;
    expect(() => C.decrypt(key, { ...env, ct: ct.toString('base64') })).toThrow(C.IntegrityError);
  });

  test('tampered auth tag, wrong key and wrong AAD are all rejected', () => {
    const key = C.randomBytes(32);
    const env = C.encrypt(key, Buffer.from('data'), Buffer.from('ctx-1'));
    const tag = Buffer.from(env.tag, 'base64');
    tag[0] ^= 0xff;
    expect(() => C.decrypt(key, { ...env, tag: tag.toString('base64') }, Buffer.from('ctx-1'))).toThrow(C.IntegrityError);
    expect(() => C.decrypt(C.randomBytes(32), env, Buffer.from('ctx-1'))).toThrow(C.IntegrityError);
    expect(() => C.decrypt(key, env, Buffer.from('ctx-2'))).toThrow(C.IntegrityError);
  });

  test('PBKDF2 refuses fewer than 600,000 iterations', async () => {
    await expect(C.deriveKeyFromPassword(PW, C.randomBytes(16), 1000)).rejects.toThrow(C.ValidationError);
  });
});

describe('Authentication and key management', () => {
  test('registration then unlock returns the same vault key; no plaintext secrets in the record', async () => {
    const { record, vek } = await A.createAccount({ username: 'alice', fullName: 'Alice Ahmed', password: PW });
    const unlocked = await A.unlockWithPassword(record, PW);
    expect(unlocked.equals(vek)).toBe(true);
    expect(JSON.stringify(record)).not.toContain(PW);
    expect(JSON.stringify(record)).not.toContain(vek.toString('base64'));
  });

  test('wrong master password is rejected and the failure is counted', async () => {
    const { record } = await A.createAccount({ username: 'dana', fullName: 'Dana', password: PW });
    await expect(A.unlockWithPassword(record, 'wrong-password-value')).rejects.toThrow(C.InvalidCredentialsError);
    expect(record.failedAttempts).toBe(1);
  });

  test('account locks after repeated failures, even with the correct password', async () => {
    const { record } = await A.createAccount({ username: 'eve', fullName: 'Eve', password: PW });
    for (let i = 0; i < A.MAX_FAILED_ATTEMPTS; i++) {
      await expect(A.unlockWithPassword(record, 'wrong-password-value')).rejects.toThrow(C.InvalidCredentialsError);
    }
    await expect(A.unlockWithPassword(record, PW)).rejects.toThrow(C.AccountLockedError);
  });

  test('changing the master password keeps the vault key and invalidates the old password', async () => {
    const NEW = 'a-brand-new-long-password';
    const { record, vek } = await A.createAccount({ username: 'frank', fullName: 'Frank', password: PW });
    const same = await A.changeMasterPassword(record, PW, NEW);
    expect(same.equals(vek)).toBe(true);
    expect((await A.unlockWithPassword(record, NEW)).equals(vek)).toBe(true);
    await expect(A.unlockWithPassword(record, PW)).rejects.toThrow(C.InvalidCredentialsError);
  });

  test('user vaults are isolated: another user\'s wrapped key cannot be used', async () => {
    const alice = await A.createAccount({ username: 'alice2', fullName: 'Alice', password: PW });
    const bob = await A.createAccount({ username: 'bob2', fullName: 'Bob', password: PW });
    expect(alice.vek.equals(bob.vek)).toBe(false);
    const swapped = { ...bob.record, wrappedVek: alice.record.wrappedVek };
    await expect(A.unlockWithPassword(swapped, PW)).rejects.toThrow(C.InvalidCredentialsError);
  });
});

describe('Recovery key', () => {
  test('recovery key unlocks the vault (case and dash tolerant) and is not stored in plaintext', async () => {
    const { record, vek, recoveryKey } = await A.createAccount({
      username: 'gina', fullName: 'Gina', password: PW, withRecoveryKey: true,
    });
    expect(recoveryKey).toMatch(/^[0-9A-F]{8}(-[0-9A-F]{8}){7}$/);
    expect(JSON.stringify(record)).not.toContain(recoveryKey.replace(/-/g, ''));
    const got = await A.recoverWithRecoveryKey(record, recoveryKey.toLowerCase());
    expect(got.equals(vek)).toBe(true);
  });

  test('a wrong recovery key is rejected', async () => {
    const { record } = await A.createAccount({ username: 'hana', fullName: 'Hana', password: PW, withRecoveryKey: true });
    const other = C.formatRecoveryKey(C.randomBytes(32));
    await expect(A.recoverWithRecoveryKey(record, other)).rejects.toThrow(C.InvalidRecoveryKeyError);
  });

  test('forgot-password reset sets a new master password without losing the vault key', async () => {
    const NEW = 'reset-password-after-recovery';
    const { record, vek, recoveryKey } = await A.createAccount({
      username: 'ivan', fullName: 'Ivan', password: PW, withRecoveryKey: true,
    });
    const got = await A.resetMasterPasswordWithRecoveryKey(record, recoveryKey, NEW);
    expect(got.equals(vek)).toBe(true);
    expect((await A.unlockWithPassword(record, NEW)).equals(vek)).toBe(true);
  });

  test('recovery is unavailable when no recovery key was generated', async () => {
    const { record } = await A.createAccount({ username: 'jay', fullName: 'Jay', password: PW });
    await expect(A.recoverWithRecoveryKey(record, C.formatRecoveryKey(C.randomBytes(32))))
      .rejects.toThrow(C.ValidationError);
  });
});

describe('Encrypted single-file backup', () => {
  test('backup round trip restores entries for the owner; file holds no plaintext', async () => {
    const { record, vek } = await A.createAccount({ username: 'kate', fullName: 'Kate', password: PW });
    const entries = [{ id: 'p1', kind: 'password', blob: C.encryptJSON(vek, { password: 'hunter2-SECRET' }, 'kate:p1') }];
    const file = await B.createBackup({ record, entries, passphrase: 'backup-passphrase-1' });
    expect(file.toString('utf8')).not.toContain('hunter2-SECRET');
    const restored = await B.restoreBackup({ fileBuffer: file, passphrase: 'backup-passphrase-1', expectedUsername: 'kate' });
    expect(restored.entries).toEqual(entries);
    expect(C.decryptJSON(vek, restored.entries[0].blob, 'kate:p1')).toEqual({ password: 'hunter2-SECRET' });
  });

  test('wrong passphrase, tampered file and cross-account restore are all refused', async () => {
    const { record } = await A.createAccount({ username: 'liam', fullName: 'Liam', password: PW });
    const file = await B.createBackup({ record, entries: [], passphrase: 'backup-passphrase-1' });
    await expect(B.restoreBackup({ fileBuffer: file, passphrase: 'not-the-passphrase', expectedUsername: 'liam' }))
      .rejects.toThrow(C.IntegrityError);

    const parsed = JSON.parse(file.toString('utf8'));
    const ct = Buffer.from(parsed.sealed.ct, 'base64');
    ct[0] ^= 0x01;
    parsed.sealed.ct = ct.toString('base64');
    await expect(B.restoreBackup({
      fileBuffer: Buffer.from(JSON.stringify(parsed)), passphrase: 'backup-passphrase-1', expectedUsername: 'liam',
    })).rejects.toThrow(C.IntegrityError);

    await expect(B.restoreBackup({ fileBuffer: file, passphrase: 'backup-passphrase-1', expectedUsername: 'mallory' }))
      .rejects.toThrow(C.AuthorizationError);
  });
});

describe('Activity log', () => {
  test('records carry only whitelisted fields and reject unknown types', () => {
    const a = Act.createActivity({ type: 'LOGIN_FAILED', username: 'nina', success: false });
    expect(Object.keys(a).sort()).toEqual(
      ['date', 'description', 'detail', 'id', 'success', 'time', 'timestamp', 'type', 'username'].sort()
    );
    expect(a.success).toBe(false);
    expect(() => Act.createActivity({ type: 'MADE_UP' })).toThrow(C.ValidationError);
    expect(() => Act.createActivity({ type: 'FILE_UPLOADED', detail: 'x'.repeat(500) })).toThrow(C.ValidationError);
  });

  test('filters by search text, type, status and date range', () => {
    const items = [
      Act.createActivity({ type: 'LOGIN_SUCCESS', username: 'oma', now: Date.parse('2026-11-01T10:00:00Z') }),
      Act.createActivity({ type: 'FILE_UPLOADED', username: 'oma', detail: 'report.pdf', now: Date.parse('2026-11-05T10:00:00Z') }),
      Act.createActivity({ type: 'LOGIN_FAILED', username: 'omar', success: false, now: Date.parse('2026-11-06T10:00:00Z') }),
    ];
    expect(Act.filterActivities(items, { search: 'report' })).toHaveLength(1);
    expect(Act.filterActivities(items, { type: 'LOGIN_FAILED' })).toHaveLength(1);
    expect(Act.filterActivities(items, { status: 'failure' })).toHaveLength(1);
    expect(Act.filterActivities(items, { dateFrom: '2026-11-02', dateTo: '2026-11-05' })).toHaveLength(1);
  });
});

describe('Password generator', () => {
  test('respects length and selected character sets', () => {
    const pw = G.generatePassword({ length: 24, upper: true, lower: true, digits: true, symbols: false });
    expect(pw).toHaveLength(24);
    expect(/[A-Z]/.test(pw) && /[a-z]/.test(pw) && /[0-9]/.test(pw)).toBe(true);
    expect(/[^a-zA-Z0-9]/.test(pw)).toBe(false);
  });

  test('invalid options are rejected and outputs differ between calls', () => {
    expect(() => G.generatePassword({ length: 4 })).toThrow(C.ValidationError);
    expect(() => G.generatePassword({ upper: false, lower: false, digits: false, symbols: false })).toThrow(C.ValidationError);
    expect(G.generatePassword()).not.toBe(G.generatePassword());
  });

  test('strength estimate increases with length and variety', () => {
    expect(G.estimateStrength('abc').score).toBeLessThan(G.estimateStrength('Tr0ub4dor&3-long-enough').score);
  });
});
