'use strict';
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, ipcMain, dialog, clipboard, protocol, session: electronSession } = require('electron');
const { VaultStore } = require('../core/store');
const { Session } = require('./session');
const { Settings } = require('./settings');
const { createHandlers, registerIpc } = require('./ipc');

// The UI is served from a private scheme so the page has a stable origin and the CSP can
// forbid inline scripts entirely. Only files under dist/renderer can be served.
const APP_SCHEME = 'app';
const APP_HOST = 'aegis';
const TRUSTED_URL = `${APP_SCHEME}://${APP_HOST}/index.html`;
const DIST_DIR = path.join(__dirname, '..', '..', 'dist', 'renderer');
const PRELOAD = path.join(__dirname, '..', 'preload', 'preload.js');
const INACTIVITY_CHECK_MS = 10 * 1000;

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "frame-src data:",
  "font-src 'self'",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

// Must run before the app is ready.
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let mainWindow = null;
let store = null;
let session = null;
let lockTimer = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#F7F5EF',
    show: false,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });
  const wc = mainWindow.webContents;
  wc.on('will-navigate', (event, url) => {
    if (url !== TRUSTED_URL) event.preventDefault();
  });
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-attach-webview', (event) => event.preventDefault());
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.loadURL(TRUSTED_URL);
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== APP_HOST) return new Response('Not found', { status: 404 });
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    const filePath = path.resolve(DIST_DIR, rel);
    if (!filePath.startsWith(DIST_DIR + path.sep)) return new Response('Not found', { status: 404 });
    try {
      const data = await fs.promises.readFile(filePath);
      return new Response(data, {
        headers: { 'content-type': MIME[path.extname(filePath)] || 'application/octet-stream' },
      });
    } catch (err) {
      return new Response('Not found', { status: 404 });
    }
  });

  electronSession.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [CSP] } });
  });

  const userData = app.getPath('userData');
  store = new VaultStore({
    dbPath: path.join(userData, 'aegis-box.db'),
    filesDir: path.join(userData, 'files'),
  });
  const settings = new Settings(path.join(userData, 'settings.json'), {
    defaultBackupDir: app.getPath('documents'),
  });
  session = new Session();

  const handlers = createHandlers({ store, session, settings, dialog, clipboard });
  registerIpc(ipcMain, handlers, { isTrustedUrl: (url) => url === TRUSTED_URL });

  createWindow();

  // Inactivity auto-lock: wipes the vault key and tells the renderer to show the sign-in screen.
  lockTimer = setInterval(() => {
    if (session.isExpired(Date.now(), settings.get().autoLockMinutes * 60 * 1000)) {
      const username = session.lock();
      if (username) {
        store.logEvent(username, 'VAULT_LOCKED');
        if (mainWindow) mainWindow.webContents.send('session:locked', { reason: 'inactivity' });
      }
    }
  }, INACTIVITY_CHECK_MS);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (lockTimer) clearInterval(lockTimer);
  if (session) session.lock();
  if (store) store.close();
});
