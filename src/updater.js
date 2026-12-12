'use strict';
// Updates of the program itself from the GitHub Releases of this repository (electron-updater).
// The page has a button that opens a pop-up; the pop-up talks to these handlers (see preload.js).
const { app, ipcMain } = require('electron');

function setupUpdater({ getWindow, origin, isPackaged }) {
  let autoUpdater = null;
  if (isPackaged) {
    ({ autoUpdater } = require('electron-updater'));
    autoUpdater.autoDownload = false; // the person decides in the pop-up
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowPrerelease = false;
  }
  const send = (s) => {
    const w = getWindow();
    if (w && !w.isDestroyed()) w.webContents.send('update:status', s);
  };
  // only our own page may use these handlers
  const fromPage = (e) => {
    try {
      return new URL(e.senderFrame.url).origin === origin;
    } catch {
      return false;
    }
  };
  const msg = (e) => String((e && e.message) || e).split('\n')[0].slice(0, 300);

  if (autoUpdater) {
    autoUpdater.on('checking-for-update', () => send({ state: 'checking' }));
    autoUpdater.on('update-available', (i) => send({ state: 'available', version: i.version }));
    autoUpdater.on('update-not-available', (i) => send({ state: 'latest', version: i.version }));
    autoUpdater.on('download-progress', (p) => send({ state: 'downloading', percent: Math.round(p.percent || 0), speed: p.bytesPerSecond || 0 }));
    autoUpdater.on('update-downloaded', (i) => send({ state: 'downloaded', version: i.version }));
    autoUpdater.on('error', (e) => send({ state: 'error', message: msg(e) }));
  }

  ipcMain.handle('update:info', (e) => (fromPage(e) ? { version: app.getVersion(), packaged: isPackaged } : null));
  ipcMain.handle('update:check', async (e) => {
    if (!fromPage(e)) return;
    if (!autoUpdater) return send({ state: 'dev' }); // running from source: nothing to update
    try {
      await autoUpdater.checkForUpdates();
    } catch (err) {
      send({ state: 'error', message: msg(err) });
    }
  });
  ipcMain.handle('update:download', async (e) => {
    if (!fromPage(e) || !autoUpdater) return;
    try {
      await autoUpdater.downloadUpdate();
    } catch (err) {
      send({ state: 'error', message: msg(err) });
    }
  });
  ipcMain.handle('update:install', (e) => {
    if (!fromPage(e) || !autoUpdater) return;
    autoUpdater.quitAndInstall(false, true); // closes the program, installs, starts the new version
  });
}
module.exports = { setupUpdater };
