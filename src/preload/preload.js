'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// Must match the handler names in src/main/ipc.js (a test enforces this).
const CHANNELS = Object.freeze([
  'session:status', 'session:touch', 'session:lock',
  'auth:register', 'auth:login', 'auth:recover', 'auth:changePassword', 'auth:logout',
  'settings:get', 'settings:update', 'dashboard:summary',
  'passwords:list', 'passwords:reveal', 'passwords:add', 'passwords:update', 'passwords:delete', 'passwords:generate',
  'clipboard:copyField', 'clipboard:copyText', 'system:saveText',
  'files:list', 'files:upload', 'files:preview', 'files:download', 'files:delete',
  'activity:list', 'activity:verify', 'backup:create', 'backup:restore', 'recovery:regenerate',
]);
const ALLOWED = new Set(CHANNELS);

function invoke(channel, payload) {
  if (!ALLOWED.has(channel)) {
    return Promise.resolve({ ok: false, error: { code: 'FORBIDDEN', message: 'Unknown request' } });
  }
  return ipcRenderer.invoke(channel, payload && typeof payload === 'object' ? payload : {});
}

function onSessionLocked(callback) {
  const handler = (_event, info) => callback(info);
  ipcRenderer.on('session:locked', handler);
  return () => ipcRenderer.removeListener('session:locked', handler);
}

contextBridge.exposeInMainWorld('aegis', Object.freeze({ invoke, onSessionLocked }));
