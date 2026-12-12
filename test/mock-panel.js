'use strict';
// A fake panel that behaves like the real one (as seen in the saved pages): login at /admin, task list at
// /admin/repository/task/ with a RunAll button; some minutes later the result columns TaskStatus / TaskMessage appear.
const http = require('http');

const TASKS = [
  ['5DD8FF5B-739F-42FB-8B3F-0FE04703CC72', 'بهینه سازی فرم چاپ'],
  ['E0262D9F-F847-4C00-B4E8-4E2E8F17B616', 'بهینه سازی تحلیل فروش محصولات'],
  ['D7679B20-160E-42A6-8070-000000000003', 'بهینه سازی گزارشات تحلیل فروش جزییات محصولات'],
  ['D7679B20-160E-42A6-8070-000000000004', 'بهینه سازی گزارشات تحلیل فروش محصولات']
];
const cell = (n, v) => `<grid-cell class="sp-g-cell" data-name="${n}"><label>${v}</label></grid-cell>`;
const beforeRows = () => TASKS.map((t, i) => `<grid-row id="Grid${i + 1}" class="sp-g-row">${cell('Row', i + 1)}${cell('TaskCode', t[0])}${cell('TaskTitle', t[1])}${cell('Run', '▶')}</grid-row>`).join('');
const afterRows = (o) => TASKS.map((t, i) => {
  let msg = i === 0 ? '1:Error:خطا در فرآیند اجرا دستورات:Error Add Object' : i === 1 ? '1:OK:Empty' : '1:';
  if (o.failRow && i === 2) msg = '1:Error:Timeout expired';
  return `<grid-row id="Grid${i + 1}" class="sp-g-row">${cell('Row', i + 1)}${cell('TaskTitle', t[1])}${cell('TaskStatus', 'Success')}${cell('TaskMessage', msg)}</grid-row>`;
}).join('');

// opts: { delayMs, badPassword, expireOpenOnce, expireWaitOnce, failRow, batches, refreshAll }
// flakyOnce: the failing row fails only in the first RunAll (like a passing error on long lists)
// batches: like the real panel on long lists - the first RunAll only does the first row, then the list is refreshed and
// the rest waits for a second click. refreshAll: after the last batch the list shows all rows again (as pending).
function start(port, opts) {
  const sessions = new Set();
  const state = { expireOpen: !!opts.expireOpenOnce, expireWait: !!opts.expireWaitOnce, logins: 0, runs: 0, stage: 0 };
  const listRows = () => (!opts.batches ? beforeRows() : state.stage === 0 ? rowsOf([0]) : state.stage === 1 ? rowsOf([1, 2, 3]) : opts.refreshAll ? beforeRows() : '');
  const rowsOf = (idx) => idx.map((i) => `<grid-row id="Grid${i + 1}" class="sp-g-row">${cell('Row', i + 1)}${cell('TaskCode', TASKS[i][0])}${cell('TaskTitle', TASKS[i][1])}${cell('Run', '▶')}</grid-row>`).join('');
  const listHtml = () => `<grid id="Grid"><grid-section class="sp-g-header">${cell('Row', 'ردیف')}${cell('TaskCode', 'کد')}${cell('TaskTitle', 'عنوان')}${cell('Run', 'اجرا')}</grid-section><grid-section class="sp-g-body">${listRows()}</grid-section></grid>`;
  const sidOf = (req) => (/sid=([a-z0-9]+)/.exec(req.headers.cookie || '') || [])[1];
  const loginPage = (msg) => `<!doctype html><meta charset=utf-8><body><form>
    <input type=text id=username><input type=password id=password>
    <div id="divLogin">${msg || ''}</div><div class="sp-f-message" style="display:none">نام کاربری مورد نیاز است</div>
    <button class="zr-login-submit" type="button" onclick="go()">ورود</button></form>
    <script>async function go(){const r=await fetch('/user/login/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({u:username.value,p:password.value})});const j=await r.json();if(j.ok)location.reload();else document.getElementById('divLogin').textContent=j.msg}</script>`;
  const shell = (inner) => `<!doctype html><meta charset=utf-8><body><a href="/user/logout/">خروج از سامانه</a>${inner}`;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const sid = sidOf(req);
    const logged = sessions.has(sid);
    const html = (b, h) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...(h || {}) }); res.end(b); };
    if (url.pathname === '/user/login/' && req.method === 'POST') {
      let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => {
        const b = JSON.parse(d || '{}'); state.logins++;
        if (opts.badPassword || b.u !== 'admin' || b.p !== 'secret') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ ok: false, msg: 'نام کاربری یا رمز عبور اشتباه است' })); }
        const id = Math.random().toString(36).slice(2); sessions.add(id);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': `sid=${id}; Path=/` }); res.end(JSON.stringify({ ok: true }));
      });
      return;
    }
    if (url.pathname === '/user/logout/') { sessions.delete(sid); res.writeHead(200, { 'Set-Cookie': 'sid=; Path=/; Max-Age=0', 'Content-Type': 'text/html' }); return res.end('bye'); }
    if (url.pathname === '/admin') return html(logged ? shell('<div id="nav">داشبورد</div>') : loginPage());
    if (url.pathname === '/admin/repository/task/') {
      if (logged && state.expireOpen) { state.expireOpen = false; sessions.delete(sid); }
      if (!sessions.has(sid)) return html(loginPage());
      return html(shell(`<button id="RunAll" onclick="run()">RunAll</button><div id="RunResult"><grid id="Grid"><grid-section class="sp-g-header">${cell('Row', 'ردیف')}${cell('TaskCode', 'کد')}${cell('TaskTitle', 'عنوان')}${cell('Run', 'اجرا')}</grid-section><grid-section class="sp-g-body">${beforeRows()}</grid-section></grid></div>
        <script>async function run(){const r=await fetch('/admin/repository/task/runAll/');if(r.status===401){location.reload();return}document.getElementById('RunResult').innerHTML=await r.text();setTimeout(async()=>{const l=await fetch('/admin/repository/task/list/');if(l.status===200)document.getElementById('RunResult').innerHTML=await l.text()},2500)}</script>`));
    }
    if (url.pathname === '/admin/repository/task/list/') { if (!opts.batches) { res.writeHead(404); return res.end(); } return html(listHtml()); }
    if (url.pathname === '/admin/repository/task/runAll/') {
      state.runs++;
      setTimeout(() => {
        if (state.expireWait) { state.expireWait = false; sessions.delete(sid); res.writeHead(401); return res.end(); }
        let body = afterRows(opts.flakyOnce ? { ...opts, failRow: state.runs === 1 } : opts);
        if (opts.batches) {
          const parts = body.split('</grid-row>').filter(Boolean).map((x) => x + '</grid-row>');
          body = state.stage === 0 ? parts[0] : parts.slice(1).join('');
          state.stage++;
        }
        html(`<grid id="Grid"><grid-section class="sp-g-header">${cell('Row', 'ردیف')}${cell('TaskTitle', 'عنوان')}${cell('TaskStatus', 'وضعیت')}${cell('TaskMessage', 'پیام')}</grid-section><grid-section class="sp-g-body">${body}</grid-section></grid>`);
      }, opts.delayMs || 3000);
      return;
    }
    res.writeHead(404); res.end('nf');
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, state })));
}
module.exports = { start };
