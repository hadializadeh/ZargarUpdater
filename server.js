'use strict';
// Zargar Updater: a small local web server (only reachable from this computer) that serves the control page.
// It is started by Electron (main.js) or directly with `node server.js` (old start.bat way).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Secrets } = require('./src/secrets');
const { Runner } = require('./src/runner');
const pkg = require('./package.json');

const APP_DIR = __dirname; // program files (ui, default sites.json); read-only when packaged
const HOST = '127.0.0.1';
const TYPES = ['site', 'app']; // the two categories of an entry

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.csv': 'text/csv; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };
const send = (res, code, body, type) => {
  res.writeHead(code, { 'Content-Type': type || 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const readBody = (req) =>
  new Promise((resolve, reject) => {
    let d = '';
    req.on('data', (c) => {
      d += c;
      if (d.length > 1e6) reject(new Error('TOO_BIG'));
    });
    req.on('end', () => {
      try {
        resolve(d ? JSON.parse(d) : {});
      } catch (e) {
        reject(e);
      }
    });
  });
const slug = (s) => /^[a-z0-9_-]{1,40}$/i.test(String(s));
const typeOf = (s) => (TYPES.includes(s && s.type) ? s.type : 'site'); // old entries without a type are "site"

// userDir: where the user's own data lives (sites.json + the data folder = the local "database").
//   Electron: the per-user app data folder.   `node server.js`: the program folder (as before).
// port: 0 = any free port.
function startServer({ userDir = APP_DIR, port = 0 } = {}) {
  const sitesFile = path.join(userDir, 'sites.json');
  const dataRoot = path.join(userDir, 'data');
  fs.mkdirSync(dataRoot, { recursive: true });
  fs.mkdirSync(path.join(dataRoot, 'reports'), { recursive: true });
  fs.mkdirSync(path.join(dataRoot, 'screenshots'), { recursive: true });
  // first start of an installed program: take the default settings (with an empty site list) from the program folder
  if (!fs.existsSync(sitesFile)) fs.copyFileSync(path.join(APP_DIR, 'sites.json'), sitesFile);

  let PORT = port;
  const secrets = new Secrets(path.join(dataRoot, 'secrets.enc'), path.join(dataRoot, 'secret.key'));
  // no master password: the secrets open by themselves with the local key (an old file asks its old password once)
  secrets.autoUnlock();

  function loadConfig() {
    const c = JSON.parse(fs.readFileSync(sitesFile, 'utf8'));
    c.settings = c.settings || {};
    c.common = c.common || {};
    c.sites = Array.isArray(c.sites) ? c.sites : [];
    return c;
  }
  // ZARGAR_UPDATER_LAUNCHER: path of a module that exports makeLauncher() (used for tests / a different browser)
  const launcherPath = process.env.ZARGAR_UPDATER_LAUNCHER || process.env.HADI_UPDATER_LAUNCHER;
  const customLauncher = launcherPath ? require(path.resolve(launcherPath)).makeLauncher : undefined;
  const runner = new Runner({ dir: userDir, version: pkg.version, loadConfig, secrets, makeLauncher: customLauncher });

  // sites.json is written through a temporary file, so it can not be left half-written
  function writeSites(cfg) {
    fs.writeFileSync(sitesFile + '.tmp', JSON.stringify(cfg, null, 2));
    fs.renameSync(sitesFile + '.tmp', sitesFile);
  }

  function state() {
    const cfg = loadConfig();
    const last = runner.lastResults();
    return {
      version: pkg.version,
      userDir,
      unlocked: secrets.unlocked,
      secretsExist: secrets.exists,
      needsMigration: secrets.needsMigration,
      settings: cfg.settings,
      paths: { screenshots: path.join(dataRoot, 'screenshots'), reports: path.join(dataRoot, 'reports') },
      sites: cfg.sites.map((s) => ({ id: s.id, name: s.name, baseUrl: s.baseUrl, type: typeOf(s), hasCreds: secrets.unlocked ? secrets.has(s.id) : null, last: last[s.id] || null })),
      run: runner.snap
    };
  }

  const sse = new Set();
  let lastPush = 0;
  let pending = null;
  runner.on('snapshot', (snap) => {
    const push = () => {
      lastPush = Date.now();
      pending = null;
      const msg = `data: ${JSON.stringify({ run: snap })}\n\n`;
      for (const r of sse) r.write(msg);
    };
    // at most ~3 updates per second, but the last one always arrives
    if (!snap.running || Date.now() - lastPush > 300) push();
    else if (!pending) pending = setTimeout(push, 300);
  });

  async function api(req, res, url) {
    if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, state());
    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify({ run: runner.snap })}\n\n`);
      sse.add(res);
      req.on('close', () => sse.delete(res));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/reports') return send(res, 200, { reports: runner.listReports(300) });
    if (req.method === 'GET' && url.pathname === '/api/report') {
      const r = runner.getReport(url.searchParams.get('id'));
      return r ? send(res, 200, r) : send(res, 404, { error: 'NOT_FOUND' });
    }
    if (req.method === 'GET' && url.pathname === '/api/shots') return send(res, 200, { dir: path.join(dataRoot, 'screenshots'), shots: runner.listShots(300) });
    if (req.method !== 'POST') return send(res, 404, { error: 'NOT_FOUND' });
    const b = await readBody(req);
    try {
      switch (url.pathname) {
        case '/api/unlock': {
          const r = secrets.unlock(b.master);
          return send(res, 200, { ok: true, created: r.created });
        }
        case '/api/creds': {
          if (!slug(b.siteId)) return send(res, 400, { error: 'BAD_ID' });
          if (!b.username) return send(res, 400, { error: 'NO_USER' });
          if (!b.password) return send(res, 400, { error: 'NO_PASS' });
          secrets.set(b.siteId, b.username, b.password);
          return send(res, 200, { ok: true });
        }
        case '/api/site': {
          // add or edit a site / app
          if (!String(b.name || '').trim()) return send(res, 400, { error: 'BAD_NAME' });
          if (!/^https?:\/\/[^\s/]+/i.test(String(b.baseUrl || '').trim())) return send(res, 400, { error: 'BAD_URL' });
          if (!slug(b.id)) return send(res, 400, { error: 'BAD_ID' });
          if (b.type != null && !TYPES.includes(b.type)) return send(res, 400, { error: 'BAD_TYPE' });
          const cfg = JSON.parse(fs.readFileSync(sitesFile, 'utf8'));
          cfg.sites = Array.isArray(cfg.sites) ? cfg.sites : [];
          const entry = { id: b.id, name: String(b.name).trim(), baseUrl: String(b.baseUrl).trim().replace(/\/+$/, ''), type: b.type || 'site' };
          const i = cfg.sites.findIndex((s) => s.id === b.id);
          if (i >= 0 && !b.edit) return send(res, 400, { error: 'DUPLICATE' });
          if (i >= 0) cfg.sites[i] = { ...cfg.sites[i], ...entry };
          else cfg.sites.push(entry);
          writeSites(cfg);
          return send(res, 200, { ok: true });
        }
        case '/api/site/delete': {
          if (runner.snap.running) return send(res, 400, { error: 'RUNNING' });
          const cfg = JSON.parse(fs.readFileSync(sitesFile, 'utf8'));
          cfg.sites = (cfg.sites || []).filter((s) => s.id !== b.id);
          writeSites(cfg);
          if (secrets.unlocked) secrets.remove(b.id);
          return send(res, 200, { ok: true });
        }
        case '/api/run':
          if (runner.snap.running) return send(res, 400, { error: 'RUNNING' });
          await runner.start(Array.isArray(b.siteIds) ? b.siteIds : [], { headless: b.headless });
          return send(res, 200, { ok: true });
        case '/api/stop':
          runner.stop();
          return send(res, 200, { ok: true });
        default:
          return send(res, 404, { error: 'NOT_FOUND' });
      }
    } catch (e) {
      const code = e.code || e.message;
      return send(res, code === 'BAD_MASTER' ? 403 : 400, { error: code, names: e.names });
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      // only this computer, only by its own address (blocks DNS-rebinding), and POST only from our own page
      const hostOk = new RegExp(`^(127\\.0\\.0\\.1|localhost|\\[::1\\]):${PORT}$`).test(req.headers.host || '');
      if (!hostOk) return send(res, 403, { error: 'HOST' });
      if (req.method === 'POST' && req.headers['x-zargar-updater'] !== '1') return send(res, 403, { error: 'CSRF' });
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      const roots = { '/reports/': path.join(dataRoot, 'reports'), '/shots/': path.join(dataRoot, 'screenshots') };
      const prefix = Object.keys(roots).find((p) => url.pathname.startsWith(p));
      const root = prefix ? roots[prefix] : path.join(APP_DIR, 'ui');
      const rel = decodeURIComponent(prefix ? url.pathname.slice(prefix.length) : url.pathname === '/' ? 'index.html' : url.pathname);
      const resolved = path.resolve(path.join(root, rel));
      if (!resolved.startsWith(root + path.sep) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) return send(res, 404, 'not found', 'text/plain');
      return send(res, 200, fs.readFileSync(resolved), MIME[path.extname(resolved).toLowerCase()] || 'application/octet-stream');
    } catch (e) {
      return send(res, 500, { error: String(e.message) });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => {
      PORT = server.address().port;
      resolve({ server, port: PORT, url: `http://${HOST}:${PORT}/`, userDir, runner });
    });
  });
}

module.exports = { startServer };

// old way: `node server.js` (start.bat). Data stays in the program folder, port from sites.json.
if (require.main === module) {
  let port = 8787;
  try {
    port = Number(process.env.ZARGAR_UPDATER_PORT || process.env.HADI_UPDATER_PORT || JSON.parse(fs.readFileSync(path.join(APP_DIR, 'sites.json'), 'utf8')).settings.port || 8787);
  } catch {}
  startServer({ userDir: APP_DIR, port })
    .then((s) => console.log(`Zargar Updater ${pkg.version}  ->  ${s.url}`))
    .catch((e) => {
      console.error(e.code === 'EADDRINUSE' ? `پورت ${port} پر است؛ احتمالاً Zargar Updater از قبل باز است.` : e);
      process.exit(1);
    });
  process.on('SIGINT', () => process.exit(0));
  // a stray error in one place must not kill a long run of many sites
  process.on('uncaughtException', (e) => console.error('uncaughtException', e));
  process.on('unhandledRejection', (e) => console.error('unhandledRejection', e));
}
