'use strict';
const fs = require('fs');
const C = require('../core/crypto');

const MIN_AUTO_LOCK = 1;
const MAX_AUTO_LOCK = 60;

class Settings {
  constructor(file, defaults = {}) {
    this.file = file;
    this.data = { autoLockMinutes: 5, defaultBackupDir: null, lastBackupAt: {}, ...defaults };
    try {
      Object.assign(this.data, JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (_) {
      // first run or unreadable file: keep defaults
    }
  }

  get() {
    return structuredClone(this.data);
  }

  update(patch) {
    if (patch.autoLockMinutes !== undefined) {
      if (!Number.isInteger(patch.autoLockMinutes) || patch.autoLockMinutes < MIN_AUTO_LOCK || patch.autoLockMinutes > MAX_AUTO_LOCK) {
        throw new C.ValidationError(`Auto-lock must be between ${MIN_AUTO_LOCK} and ${MAX_AUTO_LOCK} minutes`);
      }
      this.data.autoLockMinutes = patch.autoLockMinutes;
    }
    if (patch.defaultBackupDir !== undefined) {
      this.data.defaultBackupDir = patch.defaultBackupDir || null;
    }
    if (patch.lastBackupAt !== undefined) {
      this.data.lastBackupAt = { ...this.data.lastBackupAt, ...patch.lastBackupAt };
    }
    this._save();
    return this.get();
  }

  _save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { Settings };
