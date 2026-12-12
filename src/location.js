'use strict';
// Where the data ("database") of the program lives, and how to move it.
// Data = sites.json + the data folder (reports, screenshots, history, encrypted passwords + their key).
// The chosen place is remembered in a tiny file `location.json` that always stays in the default app-data folder.
const { app, ipcMain, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const SUB = 'ZargarUpdaterData'; // folder made inside the place the person picks
const pointerFile = () => path.join(app.getPath('userData'), 'location.json');
const hasData = (d) => {
  try {
    return fs.existsSync(path.join(d, 'sites.json'));
  } catch {
    return false;
  }
};

// called before the server starts
function resolveUserDir() {
  const def = app.getPath('userData');
  let wanted = null;
  try {
    wanted = JSON.parse(fs.readFileSync(pointerFile(), 'utf8')).dir || null;
  } catch {}
  if (wanted && hasData(wanted)) return { dir: wanted, defaultDir: def, missing: null };
  // the chosen folder is gone (unplugged drive, deleted): start with the default one but tell the person
  return { dir: def, defaultDir: def, missing: wanted };
}
const setPointer = (dir) => {
  fs.mkdirSync(path.dirname(pointerFile()), { recursive: true });
  fs.writeFileSync(pointerFile() + '.tmp', JSON.stringify({ dir }));
  fs.renameSync(pointerFile() + '.tmp', pointerFile());
};

function setupLocation({ getWindow, origin, getRunner, current }) {
  const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  const fromPage = (e) => {
    try {
      return new URL(e.senderFrame.url).origin === origin;
    } catch {
      return false;
    }
  };
  const busy = () => {
    const r = getRunner();
    return !!(r && r.snap && r.snap.running);
  };
  const restart = () =>
    setTimeout(() => {
      app.relaunch();
      app.exit(0);
    }, 900);
  const pick = (opts) => dialog.showOpenDialog(getWindow() || undefined, opts);

  ipcMain.handle('loc:get', (e) => (fromPage(e) ? { current: current.dir, defaultDir: current.defaultDir, isDefault: same(current.dir, current.defaultDir), missing: current.missing } : null));
  ipcMain.handle('loc:open', (e) => {
    if (fromPage(e)) shell.openPath(current.dir);
  });

  // move: copy everything to a new place, then use it
  ipcMain.handle('loc:move', async (e) => {
    if (!fromPage(e)) return { error: 'DENIED' };
    if (busy()) return { error: 'RUNNING' };
    const r = await pick({ title: 'پوشهٔ جدید برای اطلاعات', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    const target = path.join(r.filePaths[0], SUB);
    if (same(target, current.dir)) return { error: 'SAME' };
    if (path.resolve(target).toLowerCase().startsWith(path.resolve(current.dir).toLowerCase() + path.sep)) return { error: 'INSIDE' };
    if (hasData(target)) return { error: 'TARGET_HAS_DATA' };
    try {
      fs.mkdirSync(target, { recursive: true });
      fs.copyFileSync(path.join(current.dir, 'sites.json'), path.join(target, 'sites.json'));
      const data = path.join(current.dir, 'data');
      if (fs.existsSync(data)) fs.cpSync(data, path.join(target, 'data'), { recursive: true });
      if (!hasData(target)) throw new Error('copy check failed');
      setPointer(target); // only after the copy is complete; the old folder is left untouched
    } catch (err) {
      return { error: 'COPY_FAILED', message: String(err.message).slice(0, 200) };
    }
    restart();
    return { ok: true, path: target };
  });

  // read: use data that already exists (a moved folder, a copy from another computer, a backup)
  ipcMain.handle('loc:use', async (e) => {
    if (!fromPage(e)) return { error: 'DENIED' };
    if (busy()) return { error: 'RUNNING' };
    const r = await pick({ title: 'فایل sites.json از پوشهٔ اطلاعات را انتخاب کن', properties: ['openFile'], filters: [{ name: 'sites.json', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    const file = r.filePaths[0];
    if (path.basename(file).toLowerCase() !== 'sites.json') return { error: 'BAD_FILE' };
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!j || !Array.isArray(j.sites)) return { error: 'BAD_FILE' };
    } catch {
      return { error: 'BAD_FILE' };
    }
    const dir = path.dirname(file);
    if (same(dir, current.dir)) return { error: 'SAME' };
    setPointer(dir);
    restart();
    return { ok: true, path: dir };
  });

  // back to the default place (its data is still there)
  ipcMain.handle('loc:reset', (e) => {
    if (!fromPage(e)) return { error: 'DENIED' };
    if (busy()) return { error: 'RUNNING' };
    try {
      fs.rmSync(pointerFile(), { force: true });
    } catch {}
    restart();
    return { ok: true, path: current.defaultDir };
  });
}
module.exports = { resolveUserDir, setupLocation };
