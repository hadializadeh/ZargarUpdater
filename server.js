'use strict';
// Zargar Updater: a small local web server (only reachable from this computer) that serves the control page.
// It is started by Electron (main.js) or directly with `node server.js` (old start.bat way).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Secrets, packExport, unpackExport } = require('./src/secrets');
const { normalizeCats, catIdOf, newCatId, slug: slugOk } = require('./src/categories');
const { Runner } = require('./src/runner');
const pkg = require('./package.json');

const APP_DIR = __dirname; // program files (ui, default sites.json); read-only when packaged
const HOST = '127.0.0.1';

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
      if (d.length > 5e6) reject(new Error('TOO_BIG'));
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
const validSite = (s) => s && typeof s === 'object' && slugOk(s.id) && String(s.name || '').trim() && /^https?:\/\/[^\s/]+/i.test(String(s.baseUrl || '').trim());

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
    c.categories = normalizeCats(c); // old files without categories get «سایت» and «اپ»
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
      categories: cfg.categories.map((c) => ({ id: c.id, name: c.name, hasGroupCreds: secrets.unlocked ? secrets.hasGroup(c.id) : null })),
      sites: cfg.sites.map((s) => {
        const type = catIdOf(s, cfg.categories);
        const credSource = secrets.unlocked ? secrets.source(s.id, type) : null; // 'own' | 'group' | null
        return { id: s.id, name: s.name, baseUrl: s.baseUrl, type, credSource, hasCreds: secrets.unlocked ? !!credSource : null, last: last[s.id] || null };
      }),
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
        case '/api/creds/delete': {
          // the site goes back to using the shared username/password of its category
          if (!slug(b.siteId)) return send(res, 400, { error: 'BAD_ID' });
          if (secrets.has(b.siteId)) secrets.remove(b.siteId);
          return send(res, 200, { ok: true });
        }
        case '/api/group-creds': {
          // username/password shared by every entry of a category (an entry with its own ones keeps them)
          if (!loadConfig().categories.some((c) => c.id === b.catId)) return send(res, 400, { error: 'BAD_CAT' });
          if (!b.username) return send(res, 400, { error: 'NO_USER' });
          if (!b.password) return send(res, 400, { error: 'NO_PASS' });
          secrets.setGroup(b.catId, b.username, b.password);
          return send(res, 200, { ok: true });
        }
        case '/api/group-creds/delete': {
          if (!secrets.unlocked) return send(res, 400, { error: 'LOCKED' });
          if (secrets.hasGroup(String(b.catId))) secrets.removeGroup(String(b.catId));
          return send(res, 200, { ok: true });
        }
        case '/api/category': {
          // add (no id) or rename (id)
          const name = String(b.name || '').trim();
          if (!name || name.length > 40) return send(res, 400, { error: 'BAD_CAT_NAME' });
          const cfg = loadConfig();
          const cats = cfg.categories;
          if (cats.some((c) => c.id !== b.id && c.name.toLowerCase() === name.toLowerCase())) return send(res, 400, { error: 'CAT_EXISTS' });
          if (b.id) {
            const c = cats.find((x) => x.id === b.id);
            if (!c) return send(res, 400, { error: 'BAD_CAT' });
            c.name = name;
          } else cats.push({ id: newCatId(), name });
          cfg.categories = cats;
          writeSites(cfg);
          return send(res, 200, { ok: true });
        }
        case '/api/category/delete': {
          if (runner.snap.running) return send(res, 400, { error: 'RUNNING' });
          const cfg = loadConfig();
          const cats = cfg.categories;
          if (!cats.some((c) => c.id === b.id)) return send(res, 400, { error: 'BAD_CAT' });
          if (cats.length <= 1) return send(res, 400, { error: 'CAT_LAST' });
          const inside = cfg.sites.filter((x) => catIdOf(x, cats) === b.id);
          if (inside.length) {
            // the entries of a deleted category must go to another one (they then use that category's shared password)
            if (!cats.some((c) => c.id === b.moveTo && c.id !== b.id)) return send(res, 400, { error: 'CAT_NEEDS_MOVE', count: inside.length });
            for (const x of inside) x.type = b.moveTo;
          }
          cfg.categories = cats.filter((c) => c.id !== b.id);
          writeSites(cfg);
          if (secrets.unlocked && secrets.hasGroup(b.id)) secrets.removeGroup(b.id);
          return send(res, 200, { ok: true, moved: inside.length });
        }
        case '/api/export': {
          // the list of entries and categories (optionally with usernames/passwords, encrypted with a password for the file)
          const cfg = loadConfig();
          const out = { format: 'zargar-updater-sites', version: 1, exportedAt: new Date().toISOString(), categories: cfg.categories, sites: cfg.sites.map((x) => ({ ...x, type: catIdOf(x, cfg.categories) })) };
          if (b.withCreds) {
            if (!secrets.unlocked) return send(res, 400, { error: 'LOCKED' });
            if (String(b.password || '').length < 6) return send(res, 400, { error: 'SHORT_PASS' });
            const own = {};
            for (const x of cfg.sites) if (secrets.has(x.id)) own[x.id] = secrets.get(x.id);
            const groups = {};
            for (const c of cfg.categories) if (secrets.hasGroup(c.id)) groups[c.id] = secrets.get('group:' + c.id);
            out.credentials = packExport({ sites: own, groups }, String(b.password));
          }
          return send(res, 200, out);
        }
        case '/api/import': {
          if (runner.snap.running) return send(res, 400, { error: 'RUNNING' });
          const d = b.data;
          if (!d || d.format !== 'zargar-updater-sites' || !Array.isArray(d.sites)) return send(res, 400, { error: 'BAD_IMPORT' });
          const replace = b.mode === 'replace';
          let creds = null;
          if (d.credentials && b.password) {
            if (!secrets.unlocked) return send(res, 400, { error: 'LOCKED' });
            creds = unpackExport(d.credentials, String(b.password)); // wrong password: stops here, nothing is changed
          }
          const cfg = loadConfig();
          // safety copy of the current list before anything changes
          fs.mkdirSync(path.join(dataRoot, 'backups'), { recursive: true });
          fs.writeFileSync(path.join(dataRoot, 'backups', 'sites-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.json'), JSON.stringify(cfg, null, 2));

          const incoming = normalizeCats({ categories: d.categories });
          let cats = replace ? incoming : cfg.categories;
          const idMap = {};
          let catsAdded = 0;
          for (const ic of incoming) {
            const ex = replace ? ic : cats.find((c) => c.id === ic.id) || cats.find((c) => c.name.toLowerCase() === ic.name.toLowerCase());
            if (ex) idMap[ic.id] = ex.id;
            else {
              cats.push(ic);
              idMap[ic.id] = ic.id;
              catsAdded++;
            }
          }
          const have = new Set(replace ? [] : cfg.sites.map((x) => x.id));
          const added = [];
          let skipped = 0;
          let invalid = 0;
          for (const x of d.sites) {
            if (!validSite(x)) {
              invalid++;
              continue;
            }
            if (have.has(x.id)) {
              skipped++;
              continue;
            }
            have.add(x.id);
            added.push({ ...x, name: String(x.name).trim(), baseUrl: String(x.baseUrl).trim().replace(/\/+$/, ''), type: idMap[x.type] || cats[0].id });
          }
          cfg.categories = cats;
          cfg.sites = replace ? added : cfg.sites.concat(added);
          writeSites(cfg);
          let credsSet = 0;
          if (creds && secrets.unlocked) {
            const batch = {};
            const okCred = (v) => v && typeof v.username === 'string' && typeof v.password === 'string' && v.username && v.password;
            for (const x of added) if (okCred((creds.sites || {})[x.id])) batch[x.id] = { username: creds.sites[x.id].username, password: creds.sites[x.id].password };
            for (const [cid, v] of Object.entries(creds.groups || {})) {
              const tid = idMap[cid];
              if (tid && okCred(v) && (replace || !secrets.hasGroup(tid))) batch['group:' + tid] = { username: v.username, password: v.password };
            }
            credsSet = Object.keys(batch).length;
            if (credsSet) secrets.setMany(batch); // one save for all (each save takes a moment)
          }
          return send(res, 200, { ok: true, added: added.length, skipped, invalid, catsAdded, credsSet, hadCreds: !!d.credentials, usedCreds: !!creds });
        }
        case '/api/site': {
          // add or edit a site / app
          if (!String(b.name || '').trim()) return send(res, 400, { error: 'BAD_NAME' });
          if (!/^https?:\/\/[^\s/]+/i.test(String(b.baseUrl || '').trim())) return send(res, 400, { error: 'BAD_URL' });
          if (!slug(b.id)) return send(res, 400, { error: 'BAD_ID' });
          const cfg = loadConfig();
          if (b.type != null && !cfg.categories.some((c) => c.id === b.type)) return send(res, 400, { error: 'BAD_TYPE' });
          const entry = { id: b.id, name: String(b.name).trim(), baseUrl: String(b.baseUrl).trim().replace(/\/+$/, ''), type: b.type || cfg.categories[0].id };
          const i = cfg.sites.findIndex((s) => s.id === b.id);
          if (i >= 0 && !b.edit) return send(res, 400, { error: 'DUPLICATE' });
          if (i >= 0) cfg.sites[i] = { ...cfg.sites[i], ...entry };
          else cfg.sites.push(entry);
          writeSites(cfg);
          return send(res, 200, { ok: true });
        }
        case '/api/site/delete': {
          if (runner.snap.running) return send(res, 400, { error: 'RUNNING' });
          const cfg = loadConfig();
          cfg.sites = cfg.sites.filter((s) => s.id !== b.id);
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
