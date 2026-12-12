'use strict';
// Electron entry: starts the local server (random free port, this computer only) and shows the control page in a window.
const { app, BrowserWindow, Menu } = require('electron');
const path = require('path');
const { startServer } = require('./server');
const { setupUpdater } = require('./src/updater');
const { resolveUserDir, setupLocation } = require('./src/location');

if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
let origin = '';

async function createWindow() {
  // the data ("database": sites.json + data folder) lives outside the program: in the app-data folder, or in the
  // place chosen in Settings (see src/location.js)
  const loc = resolveUserDir();
  const srv = await startServer({ userDir: loc.dir, port: 0 });
  origin = new URL(srv.url).origin;
  setupUpdater({ getWindow: () => win, origin, isPackaged: app.isPackaged });
  setupLocation({ getWindow: () => win, origin, getRunner: () => srv.runner, current: loc });

  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 600,
    title: 'Zargar Updater',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  // the page may only show our own local address; reports open in a window of this program, anything else is refused
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(origin + '/')) return { action: 'allow', overrideBrowserWindowOptions: { width: 1100, height: 780, autoHideMenuBar: true, title: 'گزارش', webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } } };
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(origin + '/')) e.preventDefault();
  });
  win.on('closed', () => (win = null));
  await win.loadURL(srv.url);
}

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});
app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  return createWindow();
}).catch((e) => {
  console.error(e);
  app.quit();
});
app.on('window-all-closed', () => app.quit());
