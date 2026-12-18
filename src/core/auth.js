'use strict';
/**
 * Account and key management.
 * Each account has a random 256-bit Vault Encryption Key (VEK). The VEK is never stored in
 * plaintext: it is wrapped (AES-256-GCM) by a password-derived KEK and, optionally, by a
 * recovery-key-derived KEK. Changing the password re-wraps the VEK; vault data is not re-encrypted.
 */
const C = require('./crypto');

const MAX_FAILED_ATTEMPTS = 5;
const BASE_LOCK_MS = 5 * 60 * 1000;
const MAX_LOCK_MS = 60 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 12;
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;

const vekAad = (username) => Buffer.from(`aegis-box:vek:v1:${username}`, 'utf8');
const recoveryAad = (username) => Buffer.from(`aegis-box:vek-recovery:v1:${username}`, 'utf8');
const b64 = (buf) => buf.toString('base64');
const unb64 = (s) => Buffer.from(s, 'base64');

function validatePassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new C.ValidationError(`Master password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
}

function validateRegistration({ username, fullName, password }) {
  if (!USERNAME_RE.test(username || '')) {
    throw new C.ValidationError('Username must be 3-32 characters: letters, digits, _ . -');
  }
  if (!fullName || !String(fullName).trim()) {
    throw new C.ValidationError('Full name is required');
  }
  validatePassword(password);
}

/** Lockout: 5 failures lock the account for 5 minutes, doubling per further block (capped at 1 hour). */
function checkLockout(record, now) {
  if (record.lockedUntil && now < record.lockedUntil) {
    const seconds = Math.ceil((record.lockedUntil - now) / 1000);
    throw new C.AccountLockedError(`Account temporarily locked. Try again in ${seconds} seconds.`, seconds);
  }
}

function registerFailure(record, now) {
  record.failedAttempts += 1;
  if (record.failedAttempts >= MAX_FAILED_ATTEMPTS) {
    const blocks = Math.floor(record.failedAttempts / MAX_FAILED_ATTEMPTS);
    record.lockedUntil = now + Math.min(BASE_LOCK_MS * 2 ** (blocks - 1), MAX_LOCK_MS);
  }
  return Math.max(0, MAX_FAILED_ATTEMPTS - record.failedAttempts);
}

function clearFailures(record) {
  record.failedAttempts = 0;
  record.lockedUntil = null;
}

/** Wraps the VEK under a password-derived KEK with a fresh salt. Returns the new KDF block and wrap. */
async function wrapWithPassword(username, vek, password) {
  const salt = C.randomBytes(16);
  const kek = await C.deriveKeyFromPassword(password, salt);
  try {
    return {
      kdf: { name: 'PBKDF2-SHA256', iterations: C.PBKDF2_ITERATIONS, salt: b64(salt) },
      wrappedVek: C.encrypt(kek, vek, vekAad(username)),
    };
  } finally {
    C.wipe(kek);
  }
}

/** Creates a recovery key, wraps the VEK with it, and returns the display string (shown once). */
function attachRecovery(record, vek) {
  const keyBytes = C.randomBytes(32);
  const salt = C.randomBytes(16);
  const kek = C.deriveKeyFromRecoveryKey(keyBytes, salt);
  try {
    record.recovery = { salt: b64(salt), wrappedVek: C.encrypt(kek, vek, recoveryAad(record.username)) };
    return C.formatRecoveryKey(keyBytes);
  } finally {
    C.wipe(kek);
    C.wipe(keyBytes);
  }
}

async function createAccount({ username, fullName, password, withRecoveryKey = false, now = Date.now() }) {
  validateRegistration({ username, fullName, password });
  const vek = C.randomBytes(C.KEY_BYTES);
  const wrap = await wrapWithPassword(username, vek, password);
  const record = {
    username,
    fullName: String(fullName).trim(),
    createdAt: new Date(now).toISOString(),
    kdf: wrap.kdf,
    wrappedVek: wrap.wrappedVek,
    failedAttempts: 0,
    lockedUntil: null,
    recovery: null,
  };
  const recoveryKey = withRecoveryKey ? attachRecovery(record, vek) : null;
  return { record, vek, recoveryKey };
}

async function unlockWithPassword(record, password, now = Date.now()) {
  checkLockout(record, now);
  const kek = await C.deriveKeyFromPassword(password, unb64(record.kdf.salt), record.kdf.iterations);
  let vek;
  try {
    vek = C.decrypt(kek, record.wrappedVek, vekAad(record.username));
  } catch (err) {
    const remaining = registerFailure(record, now);
    throw new C.InvalidCredentialsError(
      remaining > 0
        ? `Incorrect username or master password. ${remaining} attempts remaining before lockout.`
        : 'Incorrect master password. The account is now temporarily locked.'
    );
  } finally {
    C.wipe(kek);
  }
  clearFailures(record);
  return vek;
}

/** Changes the master password after verifying the current one. Vault data is untouched. */
async function changeMasterPassword(record, currentPassword, newPassword, now = Date.now()) {
  validatePassword(newPassword);
  const vek = await unlockWithPassword(record, currentPassword, now);
  try {
    Object.assign(record, await wrapWithPassword(record.username, vek, newPassword));
    return vek;
  } catch (err) {
    C.wipe(vek);
    throw err;
  }
}

/** Sets a new master password for an already-unlocked VEK (used after recovery). */
async function setMasterPassword(record, vek, newPassword) {
  validatePassword(newPassword);
  Object.assign(record, await wrapWithPassword(record.username, vek, newPassword));
}

function enableRecoveryKey(record, vek) {
  return attachRecovery(record, vek);
}

async function recoverWithRecoveryKey(record, recoveryKeyInput, now = Date.now()) {
  checkLockout(record, now);
  if (!record.recovery) {
    throw new C.ValidationError('No recovery key is configured for this account');
  }
  const keyBytes = C.parseRecoveryKey(recoveryKeyInput);
  const kek = C.deriveKeyFromRecoveryKey(keyBytes, unb64(record.recovery.salt));
  let vek;
  try {
    vek = C.decrypt(kek, record.recovery.wrappedVek, recoveryAad(record.username));
  } catch (err) {
    const remaining = registerFailure(record, now);
    throw new C.InvalidRecoveryKeyError(`Invalid recovery key. ${remaining} attempts remaining before lockout.`);
  } finally {
    C.wipe(kek);
    C.wipe(keyBytes);
  }
  clearFailures(record);
  return vek;
}

/** Forgot-password path: verify the recovery key, then establish a new master password. */
async function resetMasterPasswordWithRecoveryKey(record, recoveryKeyInput, newPassword, now = Date.now()) {
  validatePassword(newPassword);
  const vek = await recoverWithRecoveryKey(record, recoveryKeyInput, now);
  await setMasterPassword(record, vek, newPassword);
  return vek;
}

module.exports = {
  MAX_FAILED_ATTEMPTS, MIN_PASSWORD_LENGTH,
  createAccount, unlockWithPassword, changeMasterPassword, setMasterPassword,
  enableRecoveryKey, recoverWithRecoveryKey, resetMasterPasswordWithRecoveryKey,
};
