'use strict';
/**
 * In-memory session held by the Electron main process. The vault key lives only here:
 * it is never sent to the renderer, and it is zeroed when the session locks.
 */
const C = require('../core/crypto');

class Session {
  constructor() {
    this.username = null;
    this.fullName = null;
    this.vek = null;
    this.lastActivity = 0;
  }

  isUnlocked() {
    return this.vek !== null;
  }

  unlock(username, fullName, vek, now = Date.now()) {
    if (this.vek) this.lock();
    this.username = username;
    this.fullName = fullName;
    this.vek = vek;
    this.lastActivity = now;
  }

  /** Returns the vault key or throws if locked. Callers must not retain it beyond the request. */
  require() {
    if (!this.vek) throw new C.AegisError('The vault is locked. Please sign in again.', 'LOCKED');
    return this.vek;
  }

  touch(now = Date.now()) {
    if (this.vek) this.lastActivity = now;
  }

  isExpired(now, timeoutMs) {
    return this.vek !== null && now - this.lastActivity >= timeoutMs;
  }

  /** Wipes the key and clears identity. Returns the username that was signed in, or null. */
  lock() {
    const previous = this.username;
    if (this.vek) C.wipe(this.vek);
    this.vek = null;
    this.username = null;
    this.fullName = null;
    this.lastActivity = 0;
    return previous;
  }
}

module.exports = { Session };
