'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { VaultStore } = require('../src/core/store');

jest.setTimeout(60000);
const PW = 'correct-horse-battery-staple';
let dir;
let store;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-int-'));
  store = new VaultStore({ dbPath: path.join(dir, 'v.db'), filesDir: path.join(dir, 'f') });
  await store.register({ username: 'zed', fullName: 'Zed', password: PW });
  store.logEvent('zed', 'LOGOUT');
  store.logEvent('zed', 'VAULT_LOCKED');
});
afterEach(() => {
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an untouched activity log verifies', () => {
  expect(store.verifyActivityLog()).toEqual({ valid: true, checked: 3, brokenAt: null });
});

test('an edited activity record is detected at the exact position', () => {
  const row = store.db.prepare('SELECT rowid AS r, record FROM activity ORDER BY rowid LIMIT 1 OFFSET 1').get();
  const rec = JSON.parse(row.record);
  rec.success = false;
  store.db.prepare('UPDATE activity SET record = ? WHERE rowid = ?').run(JSON.stringify(rec), row.r);
  expect(store.verifyActivityLog()).toMatchObject({ valid: false, brokenAt: 1 });
});

test('a deleted activity record is detected', () => {
  store.db.prepare('DELETE FROM activity WHERE rowid = (SELECT MIN(rowid) FROM activity)').run();
  expect(store.verifyActivityLog().valid).toBe(false);
});
