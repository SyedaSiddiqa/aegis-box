'use strict';
/**
 * Cryptographic primitives for Aegis Box.
 * AES-256-GCM authenticated encryption, PBKDF2-SHA256 key derivation (>= 600,000 iterations),
 * HKDF for recovery-key derivation, and strict input validation.
 */
const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const PBKDF2_ITERATIONS = 600000;
const PBKDF2_DIGEST = 'sha256';

class AegisError extends Error {
  constructor(message, code) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
  }
}
class ValidationError extends AegisError { constructor(m) { super(m, 'VALIDATION'); } }
class IntegrityError extends AegisError { constructor(m) { super(m, 'INTEGRITY'); } }
class InvalidCredentialsError extends AegisError { constructor(m) { super(m, 'INVALID_CREDENTIALS'); } }
class InvalidRecoveryKeyError extends AegisError { constructor(m) { super(m, 'INVALID_RECOVERY_KEY'); } }
class AuthorizationError extends AegisError { constructor(m) { super(m, 'FORBIDDEN'); } }
class AccountLockedError extends AegisError {
  constructor(m, retrySeconds) { super(m, 'ACCOUNT_LOCKED'); this.retrySeconds = retrySeconds; }
}

function randomBytes(n) {
  return crypto.randomBytes(n);
}

function randomInt(max) {
  return crypto.randomInt(max);
}

function assertKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
    throw new ValidationError('Invalid encryption key');
  }
}

/** Encrypts with AES-256-GCM using a fresh random 12-byte IV. */
function encrypt(key, plaintext, aad = Buffer.alloc(0)) {
  assertKey(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  if (aad.length) cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ct: ct.toString('base64'),
  };
}

/** Decrypts and VERIFIES the GCM authentication tag. Throws IntegrityError on any mismatch. */
function decrypt(key, envelope, aad = Buffer.alloc(0)) {
  assertKey(key);
  if (!envelope || typeof envelope.iv !== 'string' || typeof envelope.tag !== 'string' || typeof envelope.ct !== 'string') {
    throw new IntegrityError('Malformed encrypted envelope');
  }
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new IntegrityError('Malformed encrypted envelope');
  }
  try {
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
    if (aad.length) decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(Buffer.from(envelope.ct, 'base64')), decipher.final()]);
  } catch (err) {
    throw new IntegrityError('Authentication failed: wrong key, wrong context, or tampered data');
  }
}

function encryptJSON(key, value, aad = '') {
  return encrypt(key, Buffer.from(JSON.stringify(value), 'utf8'), Buffer.from(aad, 'utf8'));
}

function decryptJSON(key, envelope, aad = '') {
  return JSON.parse(decrypt(key, envelope, Buffer.from(aad, 'utf8')).toString('utf8'));
}

/** PBKDF2-SHA256 with a mandatory minimum of 600,000 iterations. */
function deriveKeyFromPassword(password, salt, iterations = PBKDF2_ITERATIONS) {
  if (typeof password !== 'string' || password.length === 0) {
    return Promise.reject(new ValidationError('Password is required'));
  }
  if (!Buffer.isBuffer(salt) || salt.length < 16) {
    return Promise.reject(new ValidationError('Salt must be at least 16 bytes'));
  }
  if (!Number.isInteger(iterations) || iterations < PBKDF2_ITERATIONS) {
    return Promise.reject(new ValidationError(`PBKDF2 iterations must be >= ${PBKDF2_ITERATIONS}`));
  }
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(password, salt, iterations, KEY_BYTES, PBKDF2_DIGEST, (err, key) =>
      err ? reject(err) : resolve(key));
  });
}

/** Derives a wrapping key from a high-entropy random recovery key (HKDF, no PBKDF2 needed). */
function deriveKeyFromRecoveryKey(recoveryKeyBytes, salt) {
  return Buffer.from(
    crypto.hkdfSync('sha256', recoveryKeyBytes, salt, Buffer.from('aegis-box/recovery-kek/v1'), KEY_BYTES)
  );
}

/** Recovery key shown to the user once: 32 random bytes as 64 hex chars in 8 groups. */
function formatRecoveryKey(bytes) {
  return bytes.toString('hex').toUpperCase().match(/.{1,8}/g).join('-');
}

function parseRecoveryKey(input) {
  const hex = String(input || '').replace(/[\s-]/g, '').toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(hex)) {
    throw new ValidationError('Recovery key format is invalid');
  }
  return Buffer.from(hex, 'hex');
}

/** Overwrites a Buffer with zeros (best effort; JS strings cannot be wiped). */
function wipe(buf) {
  if (Buffer.isBuffer(buf)) buf.fill(0);
}

module.exports = {
  ALGORITHM, KEY_BYTES, IV_BYTES, TAG_BYTES, PBKDF2_ITERATIONS,
  AegisError, ValidationError, IntegrityError, InvalidCredentialsError,
  InvalidRecoveryKeyError, AuthorizationError, AccountLockedError,
  randomBytes, randomInt, encrypt, decrypt, encryptJSON, decryptJSON,
  deriveKeyFromPassword, deriveKeyFromRecoveryKey,
  formatRecoveryKey, parseRecoveryKey, wipe,
};
