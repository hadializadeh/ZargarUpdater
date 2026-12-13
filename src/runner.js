'use strict';
// Runs the selected sites one after another (not at the same time, so the panels are not overloaded) and keeps
// a live snapshot that the web page shows.
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { runSite } = require('./engine');
const { STEPS, labelOf } = require('./progress');
const { makeLauncher: defaultLauncher } = require('./browser');
const { buildHtml, buildCsv, buildRowsCsv } = require('./report');
const { normalizeCats, catIdOf } = require('./categories');

class Runner extends EventEmitter {
  constructor({ dir, version, loadConfig, secrets, makeLauncher }) {
    super();
    this.makeLauncher = makeLauncher || defaultLauncher;
    this.dir = dir;
    this.version = version;
    this.loadConfig = loadConfig;
    this.secrets = secrets;
    this.historyFile = path.join(dir, 'data', 'history.json');
    this.reportDir = path.join(dir, 'data', 'reports');
    this.shotRoot = path.join(dir, 'data', 'screenshots');
    this.lastFile = path.join(dir, 'data', 'last.json');
    this.snap = { running: false, runId: '', sites: [], reportUrl: '' };
    this.abort = null;
  }

  history() {
    try {
      return JSON.parse(fs.readFileSync(this.historyFile, 'utf8'));
    } catch {
      return {};
    }
  }
  recordWait(siteId, ms) {
    const h = this.history();
    h[siteId] = [...(h[siteId] || []), Math.round(ms)].slice(-10);
    fs.mkdirSync(path.dirname(this.historyFile), { recursive: true });
    fs.writeFileSync(this.historyFile, JSON.stringify(h));
  }

  // last result of every site (shown in the site list)
  lastResults() {
    try {
      return JSON.parse(fs.readFileSync(this.lastFile, 'utf8'));
    } catch {
      return {};
    }
  }
  recordLast(r, runId) {
    try {
      const l = this.lastResults();
      l[r.siteId] = { at: r.finishedAt || Date.now(), status: r.status, percent: r.percent, runId, error: r.status === 'ok' ? '' : String(r.error || '').slice(0, 300) };
      fs.mkdirSync(path.dirname(this.lastFile), { recursive: true });
      fs.writeFileSync(this.lastFile, JSON.stringify(l));
    } catch {
      /* not important */
    }
  }

  publish() {
    this.emit('snapshot', this.snap);
  }
  site(id) {
    return this.snap.sites.find((s) => s.id === id);
  }
  log(s, msg, level) {
    s.log.push({ t: Date.now(), msg, level: level || 'info' });
    if (s.log.length > 200) s.log.shift();
  }

  // an event of the engine -> the snapshot
  onEvent(e) {
    const s = this.site(e.siteId);
    if (!s) return;
    s.percent = Math.max(s.percent, e.percent || 0);
    if (e.type === 'step') {
      s.step = e.step;
      s.stepLabel = labelOf(e.step);
      const st = s.steps.find((x) => x.key === e.step);
      if (st) {
        st.status = e.status === 'start' ? 'running' : e.status === 'ok' ? 'ok' : 'failed';
        if (e.ms != null) st.ms = e.ms;
        if (e.detail) st.detail = e.detail;
      }
      this.log(s, e.status === 'start' ? `شروع: ${e.label}` : e.status === 'ok' ? `انجام شد: ${e.label}${e.detail ? ' — ' + e.detail : ''}` : `خطا در «${e.label}»: ${e.detail || ''}`, e.status === 'fail' ? 'bad' : e.status === 'ok' ? 'ok' : 'info');
    } else if (e.type === 'progress') {
      s.wait = { elapsedMs: e.elapsedMs, expectedMs: e.expectedMs, estimated: e.estimated, rows: e.rows, rowsTotal: e.rowsTotal };
    } else if (e.type === 'info') {
      this.log(s, e.message, 'warn');
    } else if (e.type === 'site-done') {
      const r = e.result;
      s.status = r.status;
      s.percent = r.percent;
      s.error = r.error;
      s.stuckStep = r.stuckStep;
      s.attempts = r.attempts;
      s.rows = r.rows;
      s.ms = r.ms;
      s.wait = null;
      this.log(s, r.status === 'ok' ? 'همهٔ مرحله‌ها و ردیف‌ها درست انجام شد' : r.status === 'stopped' ? 'متوقف شد' : `ناموفق: ${r.error}`, r.status === 'ok' ? 'ok' : 'bad');
    }
    this.publish();
  }

  async start(siteIds, opts) {
    if (this.snap.running) throw new Error('RUNNING');
    const cfg = this.loadConfig();
    const sites = cfg.sites.filter((s) => siteIds.includes(s.id));
    if (!sites.length) throw new Error('NO_SITES');
    if (!this.secrets.unlocked) throw new Error('LOCKED');
    const cats = normalizeCats(cfg);
    const missing = sites.filter((s) => !this.secrets.hasFor(s.id, catIdOf(s, cats))).map((s) => s.name);
    if (missing.length) throw Object.assign(new Error('NO_CREDS'), { names: missing });

    const runId = 'run-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    this.abort = new AbortController();
    this.snap = {
      running: true,
      runId,
      startedAt: Date.now(),
      reportUrl: '',
      sites: sites.map((s) => ({
        id: s.id, name: s.name, baseUrl: s.baseUrl, status: 'queued', percent: 0, step: '', stepLabel: '', error: '', stuckStep: '', attempts: 0, rows: [], ms: 0, wait: null, log: [],
        steps: STEPS.map((x) => ({ key: x.key, label: x.label, weight: x.weight, status: 'waiting', ms: 0, detail: '' }))
      }))
    };
    this.publish();
    this.runAll(sites, cfg, opts || {}).catch((e) => console.error('run failed', e));
  }

  stop() {
    if (this.abort) this.abort.abort();
  }

  saveRun(run, partial) {
    fs.mkdirSync(this.reportDir, { recursive: true });
    const f = path.join(this.reportDir, run.id + '.json');
    fs.writeFileSync(f + '.tmp', JSON.stringify({ ...run, partial: !!partial }, null, 2));
    fs.renameSync(f + '.tmp', f);
  }

  async runAll(sites, cfg, opts) {
    const results = [];
    const runBase = { id: this.snap.runId, startedAt: this.snap.startedAt };
    let launcher = null;
    const ensureLauncher = async () => {
      // a browser that was closed / crashed in the middle is started again, so the next sites can still run
      if (launcher && launcher.browser && typeof launcher.browser.isConnected === 'function' && !launcher.browser.isConnected()) {
        await launcher.close().catch(() => {});
        launcher = null;
      }
      if (!launcher) launcher = await this.makeLauncher(cfg.settings, opts.headless);
      return launcher;
    };
    try {
      await ensureLauncher();
      for (const site of sites) {
        const s = this.site(site.id);
        if (this.abort.signal.aborted) {
          s.status = 'stopped';
          results.push(this.emptyResult(site, 'stopped', 'متوقف شد'));
          continue;
        }
        s.status = 'running';
        s.attempts = 1;
        this.publish();
        const merged = {
          ...cfg.common,
          ...(site.overrides || {}),
          selectors: { ...cfg.common.selectors, ...(site.selectors || {}) }
        };
        let r;
        try {
          await ensureLauncher();
          r = await runSite({
            site, common: merged, settings: cfg.settings, creds: this.secrets.getFor(site.id, catIdOf(site, normalizeCats(cfg))), signal: this.abort.signal,
            open: () => launcher.open(), emit: (e) => this.onEvent(e),
            historyMs: this.history()[site.id] || [], recordWait: (ms) => this.recordWait(site.id, ms),
            shotDir: path.join(this.shotRoot, this.snap.runId)
          });
        } catch (e) {
          // should not happen (runSite catches its own errors) but one site must never stop the others
          r = this.emptyResult(site, 'failed', String((e && e.message) || e).split('\n')[0]);
          s.status = 'failed';
          s.error = r.error;
          this.log(s, r.error, 'bad');
          this.publish();
        }
        results.push(r);
        this.recordLast(r, runBase.id);
        try {
          this.saveRun({ ...runBase, finishedAt: Date.now(), sites: results }, true); // the report exists even if the computer stops now
        } catch {
          /* ignore */
        }
        const pause = (cfg.settings.pauseBetweenSitesSeconds || 0) * 1000;
        if (pause && site !== sites[sites.length - 1] && !this.abort.signal.aborted) await new Promise((res) => setTimeout(res, pause));
      }
    } catch (e) {
      // the browser did not start (no Edge / Chrome): every site that did not run is marked as failed
      for (const site of sites) {
        if (results.find((r) => r.siteId === site.id)) continue;
        const s = this.site(site.id);
        s.status = 'failed';
        s.error = String(e.message || e);
        this.log(s, s.error, 'bad');
        results.push(this.emptyResult(site, 'failed', s.error));
      }
    } finally {
      if (launcher) await launcher.close().catch(() => {});
      const run = { ...runBase, finishedAt: Date.now(), sites: results };
      try {
        this.saveRun(run, false);
        fs.writeFileSync(path.join(this.reportDir, run.id + '.html'), buildHtml(run, this.version));
        fs.writeFileSync(path.join(this.reportDir, run.id + '.csv'), buildCsv(run));
        fs.writeFileSync(path.join(this.reportDir, run.id + '-rows.csv'), buildRowsCsv(run));
      } catch (e) {
        console.error('report not written', e);
      }
      this.snap.running = false;
      this.snap.finishedAt = run.finishedAt;
      this.snap.reportUrl = `/reports/${run.id}.html`;
      this.publish();
    }
  }

  emptyResult(site, status, error) {
    return { siteId: site.id, name: site.name, baseUrl: site.baseUrl, status, percent: 0, stuckStep: 'open_login', error, attempts: 0, passes: 0, steps: {}, rows: [], failedRows: [], shots: [], startedAt: Date.now(), ms: 0 };
  }

  // short summaries of the saved runs, newest first (for the reports page)
  listReports(limit) {
    let files = [];
    try {
      files = fs.readdirSync(this.reportDir).filter((f) => /^run-.*\.json$/.test(f)).sort().reverse().slice(0, limit || 200);
    } catch {
      return [];
    }
    const out = [];
    for (const f of files) {
      try {
        const r = JSON.parse(fs.readFileSync(path.join(this.reportDir, f), 'utf8'));
        const c = (st) => r.sites.filter((x) => x.status === st).length;
        out.push({
          id: r.id, startedAt: r.startedAt, finishedAt: r.finishedAt,
          running: !!r.partial && this.snap.running && this.snap.runId === r.id,
          interrupted: !!r.partial && !(this.snap.running && this.snap.runId === r.id),
          total: r.sites.length, ok: c('ok'), failed: c('failed'), stopped: c('stopped'),
          names: r.sites.map((x) => x.name),
          shots: r.sites.reduce((a, x) => a + ((x.shots || []).length), 0),
          hasHtml: fs.existsSync(path.join(this.reportDir, r.id + '.html'))
        });
      } catch {
        /* a damaged file is skipped */
      }
    }
    return out;
  }
  getReport(id) {
    if (!/^run-[0-9T-]+$/.test(String(id))) return null;
    try {
      return JSON.parse(fs.readFileSync(path.join(this.reportDir, id + '.json'), 'utf8'));
    } catch {
      return null;
    }
  }
  // error screenshots, newest first
  listShots(limit) {
    const out = [];
    try {
      for (const d of fs.readdirSync(this.shotRoot)) {
        if (!/^run-[0-9T-]+$/.test(d)) continue;
        for (const f of fs.readdirSync(path.join(this.shotRoot, d))) {
          if (!f.endsWith('.png')) continue;
          const st = fs.statSync(path.join(this.shotRoot, d, f));
          out.push({ run: d, file: f, at: st.mtimeMs, size: st.size });
        }
      }
    } catch {
      /* no screenshots yet */
    }
    return out.sort((a, b) => b.at - a.at).slice(0, limit || 300);
  }
}
module.exports = { Runner };
