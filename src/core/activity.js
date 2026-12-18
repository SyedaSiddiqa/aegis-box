'use strict';
/**
 * Activity log. Records carry only a fixed activity type, a username, a success flag and an
 * optional short non-sensitive detail (e.g. a file name). Passwords, keys, recovery keys and
 * file contents have no field in this schema and are never accepted.
 */
const C = require('./crypto');

const ACTIVITY_TYPES = Object.freeze({
  REGISTERED: 'Account registered',
  LOGIN_SUCCESS: 'Successful login',
  LOGIN_FAILED: 'Failed login attempt',
  ACCOUNT_LOCKED: 'Account temporarily locked',
  LOGOUT: 'Logout',
  VAULT_LOCKED: 'Vault locked',
  VAULT_UNLOCKED: 'Vault unlocked',
  PASSWORD_ADDED: 'Password entry added',
  PASSWORD_EDITED: 'Password entry edited',
  PASSWORD_DELETED: 'Password entry deleted',
  FILE_UPLOADED: 'File uploaded',
  FILE_DOWNLOADED: 'File downloaded',
  FILE_DELETED: 'File deleted',
  BACKUP_CREATED: 'Backup created',
  BACKUP_RESTORED: 'Backup restored',
  RECOVERY_KEY_USED: 'Recovery key used',
  MASTER_PASSWORD_CHANGED: 'Master password changed',
});

const MAX_DETAIL_LENGTH = 120;

function createActivity({ type, username = null, success = true, detail = null, now = Date.now() }) {
  if (!Object.prototype.hasOwnProperty.call(ACTIVITY_TYPES, type)) {
    throw new C.ValidationError(`Unknown activity type: ${type}`);
  }
  if (detail !== null && (typeof detail !== 'string' || detail.length > MAX_DETAIL_LENGTH)) {
    throw new C.ValidationError('Activity detail must be a short string');
  }
  const d = new Date(now);
  const iso = d.toISOString();
  return {
    id: C.randomBytes(8).toString('hex'),
    type,
    description: ACTIVITY_TYPES[type],
    username,
    success: Boolean(success),
    detail,
    timestamp: iso,
    date: iso.slice(0, 10),
    time: iso.slice(11, 19),
  };
}

/** Filters activity records by free-text search, type, status and date range (YYYY-MM-DD). */
function filterActivities(items, { search = '', type = null, status = null, dateFrom = null, dateTo = null } = {}) {
  const q = search.trim().toLowerCase();
  return items.filter((a) => {
    if (type && a.type !== type) return false;
    if (status === 'success' && !a.success) return false;
    if (status === 'failure' && a.success) return false;
    if (dateFrom && a.date < dateFrom) return false;
    if (dateTo && a.date > dateTo) return false;
    if (q) {
      const hay = `${a.description} ${a.username || ''} ${a.detail || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

module.exports = { ACTIVITY_TYPES, createActivity, filterActivities };
