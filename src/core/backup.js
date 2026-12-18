'use strict';
/**
 * Single-file encrypted vault backup.
 * File layout: { headerJson, sealed }. The header (format, version, owner username, KDF params)
 * is plaintext but authenticated: it is bound as GCM AAD, so any change to it fails verification.
 * The payload (account key material + encrypted entries) is encrypted under a key derived
 * from a backup passphrase with PBKDF2 (>= 600,000 iterations).
 */
const C = require('./crypto');

const BACKUP_FORMAT = 'aegis-box-backup';
const BACKUP_VERSION = 1;
const MIN_PASSPHRASE_LENGTH = 12;

async function createBackup({ record, entries, passphrase, now = Date.now() }) {
  if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new C.ValidationError(`Backup passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters`);
  }
  const salt = C.randomBytes(16);
  const key = await C.deriveKeyFromPassword(passphrase, salt);
  const headerJson = JSON.stringify({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    username: record.username,
    createdAt: new Date(now).toISOString(),
    kdf: { name: 'PBKDF2-SHA256', iterations: C.PBKDF2_ITERATIONS, salt: salt.toString('base64') },
  });
  let sealed;
  try {
    const payload = Buffer.from(JSON.stringify({ account: record, entries }), 'utf8');
    sealed = C.encrypt(key, payload, Buffer.from(headerJson, 'utf8'));
  } finally {
    C.wipe(key);
  }
  return Buffer.from(JSON.stringify({ headerJson, sealed }), 'utf8');
}

async function restoreBackup({ fileBuffer, passphrase, expectedUsername }) {
  let parsed;
  try {
    parsed = JSON.parse(fileBuffer.toString('utf8'));
  } catch (err) {
    throw new C.IntegrityError('Backup file is not a valid Aegis Box backup');
  }
  if (!parsed || typeof parsed.headerJson !== 'string' || !parsed.sealed) {
    throw new C.IntegrityError('Backup file is not a valid Aegis Box backup');
  }
  const header = JSON.parse(parsed.headerJson);
  if (header.format !== BACKUP_FORMAT || header.version !== BACKUP_VERSION) {
    throw new C.IntegrityError('Unsupported backup format or version');
  }
  if (header.username !== expectedUsername) {
    throw new C.AuthorizationError('This backup belongs to a different account and cannot be restored here');
  }
  const key = await C.deriveKeyFromPassword(
    passphrase,
    Buffer.from(header.kdf.salt, 'base64'),
    header.kdf.iterations
  );
  let data;
  try {
    const payload = C.decrypt(key, parsed.sealed, Buffer.from(parsed.headerJson, 'utf8'));
    data = JSON.parse(payload.toString('utf8'));
  } catch (err) {
    throw new C.IntegrityError('Backup could not be verified: wrong passphrase or the file has been modified');
  } finally {
    C.wipe(key);
  }
  if (!data.account || data.account.username !== header.username) {
    throw new C.IntegrityError('Backup contents do not match its header');
  }
  return { username: header.username, createdAt: header.createdAt, account: data.account, entries: data.entries };
}

module.exports = { BACKUP_FORMAT, BACKUP_VERSION, createBackup, restoreBackup };
