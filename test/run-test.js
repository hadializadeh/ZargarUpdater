'use strict';
// Runs the engine against fake panels with a real browser. Set HU_CHROME to a chrome / msedge executable.
//   HU_CHROME=/path/to/chrome node test/run-test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const mock = require('./mock-panel');
const { Secrets } = require('../src/secrets');
const { Runner } = require('../src/runner');
const common = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'sites.json'), 'utf8')).common;

const results = [];
const check = (name, ok, extra) => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
};

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hu-test-'));
  fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
  const panels = {
    good: await mock.start(9401, { delayMs: 3000 }),
    batch: await mock.start(9402, { delayMs: 2000, batches: true }),
    batchAll: await mock.start(9403, { delayMs: 2000, batches: true, refreshAll: true }),
    expire: await mock.start(9404, { delayMs: 2000, expireOpenOnce: true, expireWaitOnce: true }),
    badpass: await mock.start(9405, { delayMs: 1000 }),
    failrow: await mock.start(9406, { delayMs: 2000, failRow: true }),
    flaky: await mock.start(9407, { delayMs: 2000, failRow: true, flakyOnce: true })
  };
  const names = { good: 'سایت سالم', batch: 'سایت دو‌دوره', batchAll: 'سایت دو‌دوره با لیست تازه', expire: 'سایت نشست‌پرنده', badpass: 'سایت رمز اشتباه', failrow: 'سایت ردیف خراب', flaky: 'سایت خطای گذرا' };
  const ports = { good: 9401, batch: 9402, batchAll: 9403, expire: 9404, badpass: 9405, failrow: 9406, flaky: 9407 };
  const sites = Object.keys(panels).map((id) => ({ id, name: names[id], baseUrl: 'http://127.0.0.1:' + ports[id] }));
  const settings = { executablePath: process.env.HU_CHROME, headless: true, loginRetries: 2, stepTimeoutSeconds: 6, waitTimeoutMinutes: 1, defaultWaitMinutes: 0.1, pauseBetweenSitesSeconds: 0, maxRunPasses: 6, settleSeconds: 6, retryFailedRounds: 2 };
  const secrets = new Secrets(path.join(tmp, 'data', 'secrets.enc'));
  secrets.autoUnlock();
  for (const s of sites) secrets.set(s.id, 'admin', s.id === 'badpass' ? 'wrong' : 'secret');

  const runner = new Runner({ dir: tmp, version: 'test', loadConfig: () => ({ settings, common, sites }), secrets });
  const seen = new Set();
  runner.on('snapshot', (snap) => {
    for (const s of snap.sites) {
      const key = s.id + '|' + s.percent + '|' + s.stepLabel + '|' + s.status;
      if (!seen.has(key)) { seen.add(key); console.log(`[${s.id.padEnd(8)}] ${String(s.percent).padStart(3)}%  ${s.status.padEnd(8)} ${s.stepLabel}`); }
    }
  });
  await runner.start(sites.map((s) => s.id), {});
  while (runner.snap.running) await new Promise((r) => setTimeout(r, 500));

  const by = Object.fromEntries(runner.snap.sites.map((s) => [s.id, s]));
  const rep = runner.getReport(runner.snap.runId);
  const rs = Object.fromEntries(rep.sites.map((s) => [s.siteId, s]));
  console.log('\n=== results ===');
  for (const s of rep.sites) console.log(s.siteId.padEnd(9), s.status.padEnd(7), String(s.percent).padStart(3) + '%', 'passes:', s.passes, 'attempts:', s.attempts, 'rows:', s.rows.length, 'shots:', s.shots.join(','), '|', (s.error || '').slice(0, 80));

  check('normal site: ok, 1 pass, 4 rows (as in v1)', rs.good.status === 'ok' && rs.good.passes === 1 && rs.good.rows.length === 4);
  check('long-list site: RunAll clicked twice, all 4 rows, ok', rs.batch.status === 'ok' && rs.batch.passes === 2 && rs.batch.rows.length === 4 && panels.batch.state.runs === 2, `passes=${rs.batch.passes} runs=${panels.batch.state.runs}`);
  check('list shows all rows again after the end: no endless loop', rs.batchAll.status === 'ok' && rs.batchAll.passes === 2 && panels.batchAll.state.runs === 2, `passes=${rs.batchAll.passes} runs=${panels.batchAll.state.runs}`);
  check('lost session: logs in again and finishes', rs.expire.status === 'ok' && rs.expire.attempts >= 2);
  check('wrong password: failed at login, screenshot saved', rs.badpass.status === 'failed' && rs.badpass.stuckStep === 'login' && rs.badpass.shots.length > 0 && fs.existsSync(path.join(tmp, 'data', 'screenshots', runner.snap.runId, rs.badpass.shots[rs.badpass.shots.length - 1])));
  check('permanently bad row: retried 2 times, then failed at verify, screenshots saved', rs.failrow.status === 'failed' && rs.failrow.stuckStep === 'verify' && rs.failrow.shots.length > 0 && rs.failrow.retryRounds === 2 && panels.failrow.state.runs === 3, `retries=${rs.failrow.retryRounds} runs=${panels.failrow.state.runs}`);
  check('passing error: fixed by the automatic second run, ok, row shows 2 tries', rs.flaky.status === 'ok' && rs.flaky.retryRounds === 1 && rs.flaky.rows.some((r) => r.tries === 2 && r.ok && !r.ignored) && panels.flaky.state.runs === 2, `retries=${rs.flaky.retryRounds} runs=${panels.flaky.state.runs}`);
  check('good site was not run twice', panels.good.state.runs === 1);
  check('one failed site did not stop the others', ['good', 'batch', 'batchAll', 'expire', 'flaky'].every((k) => rs[k].status === 'ok'));
  check('report JSON final (not partial), html + csv + rows csv written', rep.partial === false && ['.html', '.csv', '-rows.csv'].every((e) => fs.existsSync(path.join(tmp, 'data', 'reports', runner.snap.runId + e))));
  const html = fs.readFileSync(path.join(tmp, 'data', 'reports', runner.snap.runId + '.html'), 'utf8');
  check('report rows table has the site name column', html.includes('<th>سایت</th><th>ردیف</th>') && html.includes('<td>سایت سالم</td><td>1</td>'));
  check('last result remembered per site', runner.lastResults().good && runner.lastResults().good.status === 'ok');
  check('reports list has summary', runner.listReports()[0].total === 7 && runner.listReports()[0].ok === 5 && runner.listReports()[0].failed === 2);
  check('shots list', runner.listShots().length >= 2);
  fs.cpSync(path.join(tmp, 'data'), '/tmp/hu-test-data', { recursive: true, force: true });
  console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(2); });
