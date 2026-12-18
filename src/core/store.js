'use strict';
const crypto = require('crypto');
/**
 * SQLite persistence layer (better-sqlite3).
 * - accounts:        account key material (wrapped vault keys only, never the vault key itself)
 * - password_entries: each entry encrypted as one AES-256-GCM blob, AAD bound to user + entry id
 * - files:           encrypted metadata in the DB; encrypted file bytes stored as separate .bin files
 * - activity:        non-sensitive activity records
 */
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const C = require('./crypto');
const A = require('./auth');
const B = require('./backup');
const Act = require('./activity');

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const ENTRY_FIELDS = ['siteName', 'url', 'login', 'password', 'notes', 'category'];

const GENESIS_HASH = '0'.repeat(64);
const chainHash = (prev, record) =>
  crypto.createHash('sha256').update(prev).update(JSON.stringify(record)).digest('hex');

const randomHex = (n) => C.randomBytes(n).toString('hex');
const nowIso = () => new Date().toISOString();

function sanitizeEntry(data) {
  if (!data || typeof data !== 'object') throw new C.ValidationError('Entry data is required');
  const out = {};
  for (const f of ENTRY_FIELDS) out[f] = typeof data[f] === 'string' ? data[f].slice(0, 2000) : '';
  if (!out.siteName.trim()) throw new C.ValidationError('Website / application name is required');
  if (!out.password) throw new C.ValidationError('Password is required');
  return out;
}

class VaultStore {
  constructor({ dbPath, filesDir }) {
    this.dbPath = dbPath;
    this.filesDir = filesDir;
    fs.mkdirSync(filesDir, { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        username TEXT PRIMARY KEY,
        record   TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS password_entries (
        id         TEXT PRIMARY KEY,
        username   TEXT NOT NULL REFERENCES accounts(username) ON DELETE CASCADE,
        blob       TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS files (
        id         TEXT PRIMARY KEY,
        username   TEXT NOT NULL REFERENCES accounts(username) ON DELETE CASCADE,
        meta_blob  TEXT NOT NULL,
        disk_name  TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS activity (
        id        TEXT PRIMARY KEY,
        username  TEXT,
        timestamp TEXT NOT NULL,
        record    TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        hash      TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_activity_ts ON activity(timestamp);
    `);
  }

  close() {
    this.db.close();
  }

  // ---------- internal helpers ----------
  _getRecord(username) {
    const row = this.db.prepare('SELECT record FROM accounts WHERE username = ?').get(username);
    return row ? JSON.parse(row.record) : null;
  }

  _saveRecord(record) {
    this.db.prepare(
      'INSERT INTO accounts (username, record) VALUES (?, ?) ON CONFLICT(username) DO UPDATE SET record = excluded.record'
    ).run(record.username, JSON.stringify(record));
  }

  _requireRecord(username) {
    const record = this._getRecord(username);
    if (!record) throw new C.ValidationError('Account not found');
    return record;
  }

  log(input) {
    const a = Act.createActivity(input);
    const last = this.db.prepare('SELECT hash FROM activity ORDER BY rowid DESC LIMIT 1').get();
    const prevHash = last ? last.hash : GENESIS_HASH;
    const hash = chainHash(prevHash, a);
    this.db.prepare('INSERT INTO activity (id, username, timestamp, record, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?)')
      .run(a.id, a.username, a.timestamp, JSON.stringify(a), prevHash, hash);
    return a;
  }

  /** Recomputes the activity hash chain. Detects edited, deleted, or reordered records. */
  verifyActivityLog() {
    const rows = this.db.prepare('SELECT record, prev_hash, hash FROM activity ORDER BY rowid ASC').all();
    let prev = GENESIS_HASH;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.prev_hash !== prev || chainHash(prev, JSON.parse(r.record)) !== r.hash) {
        return { valid: false, checked: rows.length, brokenAt: i };
      }
      prev = r.hash;
    }
    return { valid: true, checked: rows.length, brokenAt: null };
  }

  /** Records a session event such as LOGOUT or VAULT_LOCKED. */
  logEvent(username, type) {
    return this.log({ type, username });
  }

  // ---------- accounts & authentication ----------
  async register({ username, fullName, password, withRecoveryKey = false }) {
    if (this._getRecord(username)) throw new C.ValidationError('Username is already taken');
    const { record, vek, recoveryKey } = await A.createAccount({ username, fullName, password, withRecoveryKey });
    this._saveRecord(record);
    this.log({ type: 'REGISTERED', username });
    return { vek, recoveryKey };
  }

  async login(username, password) {
    const record = this._getRecord(username);
    if (!record) {
      this.log({ type: 'LOGIN_FAILED', username, success: false });
      throw new C.InvalidCredentialsError('Incorrect username or master password.');
    }
    try {
      const vek = await A.unlockWithPassword(record, password);
      this._saveRecord(record);
      this.log({ type: 'LOGIN_SUCCESS', username });
      return vek;
    } catch (err) {
      this._saveRecord(record);
      const locked = err instanceof C.AccountLockedError;
      this.log({ type: locked ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED', username, success: false });
      throw err;
    }
  }

  async changePassword(username, currentPassword, newPassword) {
    const record = this._requireRecord(username);
    try {
      const vek = await A.changeMasterPassword(record, currentPassword, newPassword);
      this._saveRecord(record);
      this.log({ type: 'MASTER_PASSWORD_CHANGED', username });
      return vek;
    } catch (err) {
      this._saveRecord(record);
      throw err;
    }
  }

  async recoverAccount(username, recoveryKey, newPassword) {
    const record = this._getRecord(username);
    if (!record) throw new C.InvalidRecoveryKeyError('Invalid recovery key.');
    try {
      const vek = await A.resetMasterPasswordWithRecoveryKey(record, recoveryKey, newPassword);
      this._saveRecord(record);
      this.log({ type: 'RECOVERY_KEY_USED', username });
      return vek;
    } catch (err) {
      this._saveRecord(record);
      this.log({ type: 'RECOVERY_KEY_USED', username, success: false });
      throw err;
    }
  }

  /** Generates a new recovery key, replacing the previous one. Returns the display string once. */
  regenerateRecoveryKey(username, vek) {
    const record = this._requireRecord(username);
    const key = A.enableRecoveryKey(record, vek);
    this._saveRecord(record);
    return key;
  }

  accountInfo(username) {
    const r = this._requireRecord(username);
    return {
      username: r.username,
      fullName: r.fullName,
      createdAt: r.createdAt,
      hasRecoveryKey: Boolean(r.recovery),
      pbkdf2Iterations: r.kdf.iterations,
    };
  }

  counts(username) {
    const passwords = this.db.prepare('SELECT COUNT(*) AS n FROM password_entries WHERE username = ?').get(username).n;
    const files = this.db.prepare('SELECT COUNT(*) AS n FROM files WHERE username = ?').get(username).n;
    return { passwords, files };
  }

  // ---------- password entries ----------
  addEntry(username, vek, data) {
    this._requireRecord(username);
    const entry = sanitizeEntry(data);
    const id = randomHex(12);
    const ts = nowIso();
    const blob = JSON.stringify(C.encryptJSON(vek, entry, `${username}:entry:${id}`));
    this.db.prepare(
      'INSERT INTO password_entries (id, username, blob, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, username, blob, ts, ts);
    this.log({ type: 'PASSWORD_ADDED', username, detail: entry.siteName.slice(0, 120) });
    return id;
  }

  updateEntry(username, vek, id, data) {
    const entry = sanitizeEntry(data);
    const blob = JSON.stringify(C.encryptJSON(vek, entry, `${username}:entry:${id}`));
    const res = this.db.prepare(
      'UPDATE password_entries SET blob = ?, updated_at = ? WHERE id = ? AND username = ?'
    ).run(blob, nowIso(), id, username);
    if (res.changes === 0) throw new C.ValidationError('Password entry not found');
    this.log({ type: 'PASSWORD_EDITED', username, detail: entry.siteName.slice(0, 120) });
  }

  deleteEntry(username, vek, id) {
    const row = this.db.prepare('SELECT blob FROM password_entries WHERE id = ? AND username = ?').get(id, username);
    if (!row) throw new C.ValidationError('Password entry not found');
    const name = C.decryptJSON(vek, JSON.parse(row.blob), `${username}:entry:${id}`).siteName;
    this.db.prepare('DELETE FROM password_entries WHERE id = ? AND username = ?').run(id, username);
    this.log({ type: 'PASSWORD_DELETED', username, detail: String(name).slice(0, 120) });
  }

  /** Decrypts one entry. Used only when the user asks to reveal or edit it. */
  getEntry(username, vek, id) {
    const row = this.db.prepare('SELECT blob FROM password_entries WHERE id = ? AND username = ?').get(id, username);
    if (!row) throw new C.ValidationError('Password entry not found');
    return C.decryptJSON(vek, JSON.parse(row.blob), `${username}:entry:${id}`);
  }

  listEntries(username, vek) {
    const rows = this.db.prepare(
      'SELECT id, blob, created_at, updated_at FROM password_entries WHERE username = ? ORDER BY updated_at DESC'
    ).all(username);
    return rows.map((r) => ({
      id: r.id,
      ...C.decryptJSON(vek, JSON.parse(r.blob), `${username}:entry:${r.id}`),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  // ---------- encrypted file vault ----------
  uploadFile(username, vek, { name, mime = 'application/octet-stream', buffer }) {
    this._requireRecord(username);
    if (!name || !String(name).trim()) throw new C.ValidationError('File name is required');
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new C.ValidationError('File is empty');
    if (buffer.length > MAX_FILE_BYTES) throw new C.ValidationError('File exceeds the 25 MB limit');

    const id = randomHex(12);
    const diskName = `${id}.bin`;
    const ts = nowIso();
    // Fresh IV per encryption: data and metadata each get their own envelope.
    const data = C.encrypt(vek, buffer, Buffer.from(`${username}:file-data:${id}`, 'utf8'));
    const meta = C.encryptJSON(vek, { name: String(name).slice(0, 255), mime, size: buffer.length, uploadedAt: ts },
      `${username}:file-meta:${id}`);
    fs.writeFileSync(path.join(this.filesDir, diskName), JSON.stringify(data), { mode: 0o600 });
    this.db.prepare('INSERT INTO files (id, username, meta_blob, disk_name, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, username, JSON.stringify(meta), diskName, ts);
    this.log({ type: 'FILE_UPLOADED', username, detail: String(name).slice(0, 120) });
    return id;
  }

  listFiles(username, vek) {
    const rows = this.db.prepare('SELECT id, meta_blob FROM files WHERE username = ?').all(username);
    return rows
      .map((r) => ({ id: r.id, ...C.decryptJSON(vek, JSON.parse(r.meta_blob), `${username}:file-meta:${r.id}`) }))
      .sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : -1));
  }

  downloadFile(username, vek, id, { record = true } = {}) {
    const row = this.db.prepare('SELECT meta_blob, disk_name FROM files WHERE id = ? AND username = ?').get(id, username);
    if (!row) throw new C.ValidationError('File not found');
    const meta = C.decryptJSON(vek, JSON.parse(row.meta_blob), `${username}:file-meta:${id}`);
    const env = JSON.parse(fs.readFileSync(path.join(this.filesDir, row.disk_name), 'utf8'));
    const buffer = C.decrypt(vek, env, Buffer.from(`${username}:file-data:${id}`, 'utf8')); // verifies GCM tag
    if (record) this.log({ type: 'FILE_DOWNLOADED', username, detail: meta.name.slice(0, 120) });
    return { name: meta.name, mime: meta.mime, buffer };
  }

  deleteFile(username, vek, id) {
    const row = this.db.prepare('SELECT meta_blob, disk_name FROM files WHERE id = ? AND username = ?').get(id, username);
    if (!row) throw new C.ValidationError('File not found');
    const name = C.decryptJSON(vek, JSON.parse(row.meta_blob), `${username}:file-meta:${id}`).name;
    this.db.prepare('DELETE FROM files WHERE id = ? AND username = ?').run(id, username);
    fs.rmSync(path.join(this.filesDir, row.disk_name), { force: true });
    this.log({ type: 'FILE_DELETED', username, detail: name.slice(0, 120) });
  }

  // ---------- activity ----------
  listActivity(username = null, filters = {}) {
    const rows = username
      ? this.db.prepare('SELECT record FROM activity WHERE username = ? ORDER BY timestamp DESC').all(username)
      : this.db.prepare('SELECT record FROM activity ORDER BY timestamp DESC').all();
    return Act.filterActivities(rows.map((r) => JSON.parse(r.record)), filters);
  }

  // ---------- encrypted backup ----------
  async createBackup(username, passphrase) {
    const record = this._requireRecord(username);
    const entries = {
      passwords: this.db.prepare(
        'SELECT id, blob, created_at, updated_at FROM password_entries WHERE username = ?'
      ).all(username),
      files: this.db.prepare('SELECT id, meta_blob, disk_name, created_at FROM files WHERE username = ?')
        .all(username)
        .map((r) => ({
          ...r,
          data: JSON.parse(fs.readFileSync(path.join(this.filesDir, r.disk_name), 'utf8')),
        })),
    };
    const file = await B.createBackup({ record, entries, passphrase });
    this.log({ type: 'BACKUP_CREATED', username });
    return file;
  }

  /**
   * Restores a backup into `username`'s vault. The backup is fully verified first (passphrase,
   * integrity, owner). If the vault already has data, the caller must pass confirmOverwrite: true.
   * Restoring replaces the account's key material and all entries and files with the backup contents.
   */
  async restoreBackup(username, fileBuffer, passphrase, { confirmOverwrite = false } = {}) {
    const data = await B.restoreBackup({ fileBuffer, passphrase, expectedUsername: username });
    const hasExisting = this._getRecord(username) !== null;
    if (hasExisting && !confirmOverwrite) {
      throw new C.ValidationError('Restoring replaces the current vault. Confirm the overwrite to continue.');
    }

    const oldFiles = this.db.prepare('SELECT disk_name FROM files WHERE username = ?').all(username);
    for (const f of oldFiles) fs.rmSync(path.join(this.filesDir, f.disk_name), { force: true });

    const restore = this.db.transaction(() => {
      this.db.prepare('DELETE FROM accounts WHERE username = ?').run(username); // cascades entries and files
      this._saveRecord(data.account);
      for (const p of data.entries.passwords) {
        this.db.prepare('INSERT INTO password_entries (id, username, blob, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
          .run(p.id, username, p.blob, p.created_at, p.updated_at);
      }
      for (const f of data.entries.files) {
        fs.writeFileSync(path.join(this.filesDir, f.disk_name), JSON.stringify(f.data), { mode: 0o600 });
        this.db.prepare('INSERT INTO files (id, username, meta_blob, disk_name, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(f.id, username, f.meta_blob, f.disk_name, f.created_at);
      }
    });
    restore();
    this.log({ type: 'BACKUP_RESTORED', username });
    return { createdAt: data.createdAt, passwordCount: data.entries.passwords.length, fileCount: data.entries.files.length };
  }
}

module.exports = { VaultStore, MAX_FILE_BYTES };
