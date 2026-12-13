'use strict';
const $ = (s) => document.querySelector(s);
const api = async (path, body) => {
  let r;
  try {
    r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Zargar-Updater': '1' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('NETWORK');
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'ERR'), j);
  return j;
};
const ERR = {
  SHORT_MASTER: 'رمز اصلی باید حداقل ۶ نویسه باشد', BAD_MASTER: 'رمز اصلی اشتباه است', LOCKED: 'نام‌کاربری‌ها قفل است؛ رمز اصلی قبلی را پایین منو (سمت چپ) یک بار وارد کن', RUNNING: 'یک اجرا در حال انجام است',
  NO_SITES: 'هیچ سایتی انتخاب نشده', NO_CREDS: 'برای این سایت‌ها نام کاربری و رمز ذخیره نشده', BAD_INPUT: 'ورودی درست نیست (نام، آدرس با http/https و شناسهٔ انگلیسی را نگاه کن)',
  DUPLICATE: 'سایتی با این شناسه از قبل هست',
  NETWORK: 'ارتباط با برنامه قطع است؛ نرم‌افزار را ببند و دوباره باز کن',
  BAD_TYPE: 'این دسته وجود ندارد',
  BAD_NAME: 'نام سایت خالی است', BAD_URL: 'آدرس درست نیست؛ باید با http:// یا https:// شروع شود', BAD_ID: 'شناسه فقط حروف انگلیسی، عدد، - و _ (حداکثر ۴۰ نویسه)',
  SAME: 'همین پوشه از قبل در حال استفاده است', INSIDE: 'پوشهٔ جدید نباید داخل پوشهٔ فعلی باشد', TARGET_HAS_DATA: 'در آن پوشه از قبل اطلاعات هست؛ برای استفاده از آن، «خواندن اطلاعات از فایل» را بزن', COPY_FAILED: 'کپی انجام نشد (دسترسی یا جای خالی را نگاه کن)', BAD_FILE: 'فایل درست نیست؛ باید فایل sites.json از پوشهٔ اطلاعات باشد', DENIED: 'مجاز نیست',
  NO_USER: 'نام کاربری را وارد کن', NO_PASS: 'رمز عبور را وارد کن',
  BAD_CAT: 'این دسته پیدا نشد', BAD_CAT_NAME: 'نام دسته خالی است یا بیشتر از ۴۰ نویسه است', CAT_EXISTS: 'دسته‌ای با این نام از قبل هست', CAT_LAST: 'آخرین دسته را نمی‌شود حذف کرد',
  CAT_NEEDS_MOVE: 'دسته‌ای که موردی در آن هست باید به دستهٔ دیگر منتقل شود', SHORT_PASS: 'رمز فایل باید حداقل ۶ نویسه باشد', BAD_FILE_PASSWORD: 'رمز فایل اشتباه است', BAD_IMPORT: 'فایل درست نیست؛ باید فایلی باشد که با «گرفتن خروجی» ساخته شده'
};
const dlgErr = (id, t) => {
  const e = $(id);
  e.textContent = t || '';
  e.hidden = !t;
};
const say = (t) => ($('#msg').textContent = t || '');
const fmt = (ms) => {
  const s = Math.max(0, Math.round((ms || 0) / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};
const dur = (ms) => {
  const s = Math.round((ms || 0) / 1000);
  return s >= 60 ? `${Math.floor(s / 60)} دقیقه و ${s % 60} ثانیه` : `${s} ثانیه`;
};
const faDate = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const when = (t) => (t ? faDate.format(new Date(t)) : '—');
const STATUS = { queued: 'در صف', running: 'در حال اجرا', ok: 'موفق', failed: 'ناموفق', stopped: 'متوقف' };
const ICON = { waiting: '○', running: '◔', ok: '✓', failed: '✗' };
const STEP_LABEL = { open_login: 'باز کردن صفحهٔ لاگین', login: 'ورود به پنل', open_update: 'رفتن به فرم آپدیت', run: 'اجرای RunAll', wait_result: 'انتظار برای نتیجه', verify: 'بررسی نتیجهٔ ردیف‌ها' };

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
const td = (content, cls) => {
  const c = el('td', cls || '');
  if (content instanceof Node) c.append(content);
  else c.textContent = content == null ? '' : content;
  return c;
};

let st = null; // state from the server
let run = null; // live snapshot of the current / last run
let page = 'sites';
let cat = 'all'; // all | <category id>
const typeLabel = (t) => ((st && st.categories.find((c) => c.id === t)) || { name: t }).name;
const countIn = (id) => st.sites.filter((s) => s.type === id).length;
const matches = (s) => {
  const q = $('#q').value.trim().toLowerCase();
  return (cat === 'all' || s.type === cat) && (!q || s.name.toLowerCase().includes(q) || s.baseUrl.toLowerCase().includes(q) || s.id.toLowerCase().includes(q));
};
const selected = new Set(JSON.parse(localStorage.getItem('hu.selected') || '[]'));
const saveSel = () => localStorage.setItem('hu.selected', JSON.stringify([...selected]));
const isRunning = () => !!(run && run.running);

// ---------------------------------------------------------------- navigation
function go() {
  const p = (location.hash || '#sites').slice(1);
  page = ['sites', 'runs', 'reports', 'settings'].includes(p) ? p : 'sites';
  for (const a of document.querySelectorAll('nav a')) a.classList.toggle('on', a.dataset.page === page);
  for (const s of document.querySelectorAll('.page')) s.hidden = s.id !== 'page-' + page;
  if (!st) return;
  if (page === 'sites') renderSites();
  if (page === 'runs') renderRuns();
  if (page === 'reports') loadReports();
  if (page === 'settings') renderSettings();
}
window.addEventListener('hashchange', () => {
  say('');
  go();
});
for (const d of document.querySelectorAll('dialog')) d.addEventListener('close', () => say(''));

// ---------------------------------------------------------------- side bar
function renderSide() {
  $('#ver').textContent = 'نسخهٔ ' + st.version;
  // no password anymore; only a file made with the old master password asks for it ONE last time
  $('#lockMsg').textContent = st.unlocked ? 'نام‌کاربری‌ها باز است ✓' : 'یک بار، رمز اصلی قبلی را وارد کن تا برای همیشه برداشته شود';
  $('#unlockBtn').textContent = 'برداشتن رمز';
  $('#master').placeholder = 'رمز اصلی قبلی';
  $('#master').hidden = $('#unlockBtn').hidden = st.unlocked;
  $('#runDot').hidden = !isRunning();
}

// ---------------------------------------------------------------- 1) site management
function renderSites() {
  if (cat !== 'all' && !st.categories.some((c) => c.id === cat)) cat = 'all';
  renderCatFilter();
  const list = st.sites.filter(matches);
  const body = $('#sitesTable tbody');
  body.textContent = '';
  const busy = isRunning();
  for (const site of list) {
    const tr = el('tr');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = selected.has(site.id);
    cb.disabled = busy;
    cb.addEventListener('change', () => {
      cb.checked ? selected.add(site.id) : selected.delete(site.id);
      saveSel();
      syncSelection();
    });
    const credTxt = site.hasCreds === null ? 'قفل است' : site.credSource === 'own' ? 'رمز اختصاصی' : site.credSource === 'group' ? 'رمز گروه' : 'ثبت نشده';
    const credCell = el('span', 'pill' + (site.hasCreds ? ' ok' : site.hasCreds === false ? ' failed' : ''), credTxt);
    const lastCell = el('div');
    if (site.last) {
      lastCell.append(el('span', 'pill ' + site.last.status, STATUS[site.last.status] || site.last.status), el('span', 'sub', ' ' + when(site.last.at)));
      if (site.last.error) lastCell.title = site.last.error;
    } else lastCell.append(el('span', 'sub', 'هنوز آپدیت نشده'));
    const acts = el('div');
    const mk = (label, fn, dis) => {
      const b = el('button', 'small', label);
      b.disabled = !!dis;
      b.addEventListener('click', fn);
      acts.append(b);
    };
    mk(site.credSource === 'own' ? 'تغییر رمز اختصاصی' : 'ثبت رمز اختصاصی', () => openCred({ kind: 'site', id: site.id, name: site.name, own: site.credSource === 'own', catName: typeLabel(site.type) }), !st.unlocked);
    mk('ویرایش', () => openSite(site), busy);
    mk('حذف', async () => {
      if (!confirm(`«${site.name}» حذف شود؟ (نام کاربری و رمزش هم پاک می‌شود)`)) return;
      try {
        await api('/api/site/delete', { id: site.id });
        selected.delete(site.id);
        saveSel();
      } catch (e) {
        say(ERR[e.message] || e.message);
      }
      refresh();
    }, busy);
    tr.append(td(cb, 'c'), td(site.name), td(el('span', 'pill cat type-' + site.type, typeLabel(site.type))), td(site.baseUrl, 'url'), td(credCell), td(lastCell), td(acts, 'acts'));
    body.append(tr);
  }
  $('#sitesEmpty').hidden = list.length > 0;
  $('#sitesEmpty').textContent = st.sites.length ? 'موردی پیدا نشد.' : 'هنوز سایت یا اپی اضافه نشده. با «افزودن سایت / اپ» شروع کن.';
  $('#sitesTable').hidden = list.length === 0;
  syncSelection(list);
}
function syncSelection(list) {
  list = list || st.sites.filter(matches);
  const n = [...selected].filter((id) => st.sites.some((s) => s.id === id)).length;
  $('#runBtn').textContent = n ? `شروع آپدیت ${n} سایت انتخاب‌شده` : 'شروع آپدیت انتخاب‌شده‌ها';
  $('#runBtn').disabled = isRunning() || !n;
  $('#all').checked = list.length > 0 && list.every((s) => selected.has(s.id));
  $('#all').disabled = isRunning();
  $('#visible').disabled = isRunning();
}
$('#q').addEventListener('input', () => st && renderSites());
$('#all').addEventListener('change', () => {
  st.sites.filter(matches).forEach((s) => ($('#all').checked ? selected.add(s.id) : selected.delete(s.id)));
  saveSel();
  renderSites();
});
$('#runBtn').addEventListener('click', async () => {
  say('');
  try {
    await api('/api/run', { siteIds: [...selected], headless: !$('#visible').checked });
    location.hash = '#runs';
  } catch (e) {
    say((ERR[e.message] || e.message) + (e.names ? ': ' + e.names.join('، ') : ''));
  }
});

// category filter buttons (built from the categories of the settings)
function renderCatFilter() {
  const box = $('#cats');
  box.textContent = '';
  const mkBtn = (id, name, n) => {
    const b = el('button', cat === id ? 'on' : '', name + ' ');
    b.append(el('span', 'n', n));
    b.addEventListener('click', () => {
      cat = id;
      renderSites();
    });
    box.append(b);
  };
  mkBtn('all', 'همه', st.sites.length);
  for (const c of st.categories) mkBtn(c.id, c.name, countIn(c.id));
}

// add / edit site or app (pop-up)
function openSite(site) {
  $('#siteTitle').textContent = site ? 'ویرایش' : 'افزودن سایت یا اپ';
  $('#fType').textContent = '';
  for (const c of st.categories) {
    const o = el('option', '', c.name);
    o.value = c.id;
    $('#fType').append(o);
  }
  $('#fType').value = site ? site.type : cat !== 'all' ? cat : st.categories[0].id;
  $('#fName').value = site ? site.name : '';
  $('#fUrl').value = site ? site.baseUrl : '';
  $('#fId').value = site ? site.id : '';
  $('#fId').readOnly = !!site;
  $('#siteDlg').dataset.edit = site ? '1' : '';
  dlgErr('#siteErr', '');
  $('#siteDlg').showModal();
  $('#fName').focus();
}
$('#addBtn').addEventListener('click', () => openSite(null));
const slugFrom = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  } catch {
    return '';
  }
};
$('#siteForm').addEventListener('submit', async (e) => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  e.preventDefault();
  let id = $('#fId').value.trim() || slugFrom($('#fUrl').value);
  if (!id) id = 'item-' + Date.now().toString(36);
  try {
    await api('/api/site', { id, type: $('#fType').value, name: $('#fName').value, baseUrl: $('#fUrl').value, edit: !!$('#siteDlg').dataset.edit });
    $('#siteDlg').close();
    say('');
    refresh();
  } catch (err) {
    dlgErr('#siteErr', 'ثبت نشد: ' + (ERR[err.message] || err.message));
  }
});

// credentials
// who = { kind: 'site' | 'group', id, name, own, catName }; a site's own username/password beats the one of its category
function openCred(who) {
  const group = who.kind === 'group';
  $('#credTitle').textContent = group ? `نام کاربری و رمز همهٔ «${who.name}»` : 'نام کاربری و رمز اختصاصی ' + who.name;
  $('#credHint').textContent = group
    ? 'همهٔ موردهای این دسته (که رمز اختصاصی ندارند) از این استفاده می‌کنند.'
    : `اگر ثبت نکنی از رمز گروه «${who.catName}» استفاده می‌شود. این فقط برای همین یک مورد است.`;
  $('#credReset').textContent = group ? 'حذف رمز گروه' : 'حذف رمز اختصاصی (استفاده از رمز گروه)';
  $('#credReset').hidden = !who.own;
  $('#credUser').value = '';
  $('#credPass').value = '';
  $('#credDlg').dataset.kind = who.kind;
  $('#credDlg').dataset.id = who.id;
  dlgErr('#credErr', '');
  $('#credDlg').showModal();
  $('#credUser').focus();
}
$('#credForm').addEventListener('submit', async (e) => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  e.preventDefault();
  const group = $('#credDlg').dataset.kind === 'group';
  const id = $('#credDlg').dataset.id;
  try {
    if (e.submitter && e.submitter.value === 'reset') await api(group ? '/api/group-creds/delete' : '/api/creds/delete', group ? { catId: id } : { siteId: id });
    else await api(group ? '/api/group-creds' : '/api/creds', group ? { catId: id, username: $('#credUser').value, password: $('#credPass').value } : { siteId: id, username: $('#credUser').value, password: $('#credPass').value });
    $('#credDlg').close();
    say('');
    $('#credPass').value = '';
    refresh();
  } catch (err) {
    dlgErr('#credErr', 'ثبت نشد: ' + (ERR[err.message] || err.message));
  }
});

$('#unlockBtn').addEventListener('click', async () => {
  try {
    await api('/api/unlock', { master: $('#master').value });
    $('#master').value = '';
    say('');
  } catch (e) {
    $('#lockMsg').textContent = ERR[e.message] || e.message;
    return;
  }
  refresh();
});
$('#master').addEventListener('keydown', (e) => e.key === 'Enter' && $('#unlockBtn').click());

// ---------------------------------------------------------------- 2) running process
function renderRuns() {
  const has = run && run.sites && run.sites.length;
  $('#runsEmpty').hidden = !!has;
  $('#stopBtn').hidden = !isRunning();
  $('#runReport').hidden = !(run && run.reportUrl);
  if (run && run.reportUrl) $('#runReport').href = run.reportUrl;
  const box = $('#runCards');
  box.textContent = '';
  const sum = $('#runSummary');
  sum.textContent = '';
  if (!has) return;
  const sites = run.sites;
  const n = (s) => sites.filter((x) => x.status === s).length;
  const finished = sites.filter((x) => ['ok', 'failed', 'stopped'].includes(x.status)).length;
  const head = el('div', 'overall', isRunning() ? `در حال اجرا: ${finished} از ${sites.length} سایت تمام شده` : `اجرا تمام شد: ${finished} از ${sites.length} سایت`);
  head.append(el('span', 'sub', `موفق ${n('ok')} · ناموفق ${n('failed')}` + (n('stopped') ? ` · متوقف ${n('stopped')}` : '') + ` · شروع ${when(run.startedAt)}`));
  sum.append(head);
  for (const rs of sites) {
    const status = rs.status;
    const card = el('div', 'card ' + status);
    const top = el('div', 'top');
    top.append(el('span', 'name', rs.name), el('span', 'pill ' + status, STATUS[status] || status));
    card.append(top, el('div', 'url', rs.baseUrl));
    if (status !== 'queued') {
      const pb = el('div', 'pbar');
      const i = el('i');
      i.style.width = rs.percent + '%';
      pb.append(i, el('b', '', rs.percent + '٪'));
      card.append(pb);
      if (status === 'running') card.append(el('div', 'waitinfo', 'مرحله: ' + (rs.stepLabel || '…')));
      if (status === 'running' && rs.wait) {
        const w = rs.wait;
        card.append(el('div', 'waitinfo', `انتظار برای نتیجه: ${fmt(w.elapsedMs)} از حدود ${fmt(w.expectedMs)}${w.estimated ? ' (تخمین اولیه)' : ''} · ردیف‌های آماده: ${w.rows} از ${w.rowsTotal}`));
      }
      if (status === 'failed' || status === 'stopped') {
        card.append(el('div', 'stuck', rs.stuckStep === 'verify' ? 'کار تمام شد ولی ردیف ناموفق دارد' : `گیر کرد در «${STEP_LABEL[rs.stuckStep] || rs.stuckStep}» (${rs.percent}٪)`));
        if (rs.error) card.append(el('div', 'waitinfo', rs.error));
      }
      const ul = el('ul', 'steps');
      for (const s of rs.steps) {
        const li = el('li', s.status);
        li.append(el('span', 'ic', ICON[s.status] || '○'), el('span', '', s.label), el('span', 'w', s.weight + '٪'));
        const d = [s.detail, s.ms ? fmt(s.ms) : ''].filter(Boolean).join(' · ');
        if (d) li.append(el('span', 'd', d));
        ul.append(li);
      }
      card.append(ul);
      if (rs.rows && rs.rows.length) {
        const t = el('table', 'rows');
        for (const r of rs.rows) {
          const tr = el('tr', r.ignored ? 'ign' : r.ok ? '' : 'bad');
          const c = (x) => {
            const d = el('td', '', x);
            d.dir = 'auto';
            return d;
          };
          tr.append(c(rs.name), c(r.no), c(r.title), c((r.ignored ? 'نادیده گرفته شد' : r.status) + (r.tries > 1 ? ' · تلاش ' + r.tries : '')), c(r.message));
          t.append(tr);
        }
        card.append(t);
      }
      if (rs.log && rs.log.length) {
        const log = el('div', 'log');
        for (const l of rs.log.slice(-30)) log.append(el('div', l.level, new Date(l.t).toLocaleTimeString('fa-IR') + '  ' + l.msg));
        card.append(log);
        requestAnimationFrame(() => (log.scrollTop = log.scrollHeight));
      }
    }
    box.append(card);
  }
}
$('#stopBtn').addEventListener('click', () => api('/api/stop', {}));

// ---------------------------------------------------------------- 3) reports
let openReport = null;
async function loadReports() {
  try {
    const { reports } = await api('/api/reports');
    const body = $('#reportsTable tbody');
    body.textContent = '';
    $('#reportsEmpty').hidden = reports.length > 0;
    $('#reportsTable').hidden = reports.length === 0;
    for (const r of reports) {
      const tr = el('tr', openReport === r.id ? 'sel' : '');
      const names = r.names.length > 3 ? r.names.slice(0, 3).join('، ') + ` و ${r.names.length - 3} سایت دیگر` : r.names.join('، ');
      const sitesCell = el('div');
      sitesCell.append(el('div', '', names), el('div', 'sub', r.total + ' سایت' + (r.running ? ' · در حال اجرا' : r.interrupted ? ' · ناتمام ماند' : '')));
      const open = el('button', 'small', 'جزئیات');
      open.addEventListener('click', () => showReport(r.id));
      tr.append(td(when(r.startedAt)), td(sitesCell), td(r.ok, ''), td(r.failed + (r.shots ? ` (${r.shots} عکس)` : '')), td(r.finishedAt && !r.running ? dur(r.finishedAt - r.startedAt) : '—'), td(open));
      body.append(tr);
    }
    if (openReport && reports.some((r) => r.id === openReport)) showReport(openReport, true);
  } catch (e) {
    say(e.message);
  }
}
async function showReport(id, keep) {
  openReport = id;
  const box = $('#reportDetail');
  let r;
  try {
    r = await api('/api/report?id=' + encodeURIComponent(id));
  } catch {
    box.textContent = 'گزارش پیدا نشد.';
    return;
  }
  if (!keep) for (const tr of document.querySelectorAll('#reportsTable tbody tr')) tr.classList.remove('sel');
  box.textContent = '';
  const c = (s) => r.sites.filter((x) => x.status === s).length;
  const head = el('div');
  head.append(el('h3', '', 'گزارش اجرا: ' + when(r.startedAt)));
  const counts = el('div', 'counts');
  counts.append(el('span', 'ok', 'موفق: ' + c('ok')), el('span', 'bad', 'ناموفق: ' + c('failed')), el('span', 'warn', 'متوقف: ' + c('stopped')), el('span', '', 'کل: ' + r.sites.length));
  head.append(counts);
  const dl = el('div');
  for (const [txt, href] of [['صفحهٔ HTML', `/reports/${r.id}.html`], ['CSV سایت‌ها', `/reports/${r.id}.csv`], ['CSV ردیف‌ها (با نام سایت)', `/reports/${r.id}-rows.csv`]]) {
    const a = el('a', 'chip', txt);
    a.href = href;
    a.target = '_blank';
    dl.append(a);
  }
  head.append(dl);
  box.append(head);

  // sites
  box.append(el('h3', '', 'سایت‌ها'));
  const t1 = el('table');
  t1.innerHTML = '';
  const h1 = el('tr');
  for (const x of ['سایت', 'وضعیت', 'درصد', 'کجا گیر کرد', 'تلاش', 'دور RunAll', 'مدت', 'عکس خطا']) h1.append(el('th', '', x));
  const th1 = el('thead');
  th1.append(h1);
  t1.append(th1);
  const tb1 = el('tbody');
  for (const s of r.sites) {
    const stuck = s.status === 'ok' ? '—' : s.stuckStep === 'verify' ? 'پایان یافت، ولی ردیف ناموفق دارد' : `گیر کرد در «${STEP_LABEL[s.stuckStep] || s.stuckStep}»` + (s.error ? ' — ' + s.error.slice(0, 160) : '');
    const shots = el('div');
    for (const f of s.shots || []) {
      const a = el('a', 'chip', f.replace(/^.*?-(?=[a-z_]+-\d)/i, '').replace('.png', ''));
      a.addEventListener('click', () => viewShot(r.id, f));
      shots.append(a);
    }
    const tr = el('tr');
    tr.append(td(s.name), td(el('span', 'pill ' + s.status, STATUS[s.status] || s.status)), td((s.percent || 0) + '٪'), td(stuck), td(s.attempts || ''), td(s.passes || '—'), td(dur(s.ms)), td(shots));
    tb1.append(tr);
  }
  t1.append(tb1);
  const wrap1 = el('div', 'tablebox');
  wrap1.append(t1);
  box.append(wrap1);

  // result rows of every site, the site name is in the first column
  const all = [];
  for (const s of r.sites) for (const x of s.rows || []) all.push({ site: s.name, ...x });
  const hh = el('h3', '', 'ردیف‌های نتیجه (همهٔ سایت‌ها)');
  const only = el('label', 'sub', ' فقط ردیف‌های ناموفق');
  const onlyCb = el('input');
  onlyCb.type = 'checkbox';
  only.prepend(onlyCb);
  hh.append(' ', only);
  box.append(hh);
  const wrap2 = el('div', 'tablebox');
  const t2 = el('table');
  const h2 = el('tr');
  for (const x of ['سایت', 'ردیف', 'عنوان', 'وضعیت', 'پیام']) h2.append(el('th', '', x));
  const th2 = el('thead');
  th2.append(h2);
  const tb2 = el('tbody');
  t2.append(th2, tb2);
  wrap2.append(t2);
  box.append(wrap2);
  const paint = () => {
    tb2.textContent = '';
    for (const x of all.filter((y) => !onlyCb.checked || (!y.ignored && !y.ok))) {
      const tr = el('tr', x.ignored ? 'muted' : x.ok ? '' : 'badrow');
      tr.append(td(x.site), td(x.no), td(x.title), td((x.ignored ? 'نادیده گرفته شد' : x.status + (x.ok ? '' : ' ✗')) + (x.tries > 1 ? ' · تلاش ' + x.tries : '')), td(x.message, 'msg'));
      tb2.append(tr);
    }
    if (!tb2.children.length) {
      const tr = el('tr');
      const c = td(onlyCb.checked ? 'ردیف ناموفقی نیست.' : 'ردیفی ثبت نشده.');
      c.colSpan = 5;
      tr.append(c);
      tb2.append(tr);
    }
  };
  onlyCb.addEventListener('change', paint);
  paint();
}

// error screenshots
function viewShot(runId, file) {
  $('#shotName').textContent = `${runId}/${file}`;
  $('#shotImg').src = `/shots/${runId}/${file}`;
  $('#shotDlg').showModal();
}
$('#shotClose').addEventListener('click', () => $('#shotDlg').close());
async function loadShots() {
  const { dir, shots } = await api('/api/shots');
  $('#shotsDir').textContent = dir;
  const g = $('#shotsGrid');
  g.textContent = '';
  $('#shotsEmpty').hidden = shots.length > 0;
  for (const s of shots) {
    const d = el('div', 'shot');
    const img = el('img');
    img.loading = 'lazy';
    img.src = `/shots/${s.run}/${s.file}`;
    const cap = el('div');
    cap.append(el('div', '', s.file.replace('.png', '')), el('div', 'sub', when(s.at)));
    d.append(img, cap);
    d.addEventListener('click', () => viewShot(s.run, s.file));
    g.append(d);
  }
}
for (const b of document.querySelectorAll('#page-reports .tabs button')) {
  b.addEventListener('click', () => {
    for (const x of document.querySelectorAll('#page-reports .tabs button')) x.classList.toggle('on', x === b);
    $('#tab-runs').hidden = b.dataset.tab !== 'runs';
    $('#tab-shots').hidden = b.dataset.tab !== 'shots';
    if (b.dataset.tab === 'shots') loadShots().catch((e) => say(e.message));
  });
}

// ---------------------------------------------------------------- live updates
function afterRunFinished() {
  // the selection is cleared when the process is over, so the next run starts from a clean list
  selected.clear();
  saveSel();
  if (run && run.runId) localStorage.setItem('hu.clearedRun', run.runId);
}
async function refresh() {
  st = await api('/api/state');
  run = st.run;
  if (!isRunning() && run && run.runId && localStorage.getItem('hu.clearedRun') !== run.runId) afterRunFinished(); // finished while this page was closed
  renderSide();
  go();
}
const es = new EventSource('/api/events');
es.onmessage = (m) => {
  const wasRunning = isRunning();
  run = JSON.parse(m.data).run;
  if (!st) return;
  st.run = run;
  if (wasRunning && !run.running) {
    afterRunFinished();
    refresh(); // new last-update times in the site list
    return;
  }
  renderSide();
  if (page === 'runs') renderRuns();
  if (page === 'sites') (wasRunning !== isRunning() ? renderSites : syncSelection)();
};
refresh().catch((e) => say(e.message));


// ---------------------------------------------------------------- program update (only inside the installed program)
(function () {
  const U = window.zargarUpdate;
  if (!U) return; // opened in a normal browser: no update button
  const btn = $('#updBtn');
  const dlg = $('#updDlg');
  const text = $('#updText');
  const bar = $('#updBar');
  const doBtn = $('#updDo');
  let action = null;
  btn.hidden = false;
  const show = (msg, o) => {
    o = o || {};
    text.textContent = msg;
    text.classList.toggle('err', !!o.err);
    bar.hidden = o.percent == null;
    if (o.percent != null) bar.value = o.percent;
    doBtn.hidden = !o.btn;
    doBtn.textContent = o.btn || '';
    doBtn.disabled = !!o.busy;
    action = o.action || null;
    $('#updClose').disabled = !!o.busy && o.lockClose;
  };
  const check = () => {
    show('در حال بررسی آخرین نسخه…', { busy: true });
    U.check();
  };
  U.onStatus((s) => {
    switch (s.state) {
      case 'checking':
        return show('در حال بررسی آخرین نسخه…', { busy: true });
      case 'latest':
        return show('نرم‌افزار شما آخرین نسخه را دارد ✓', { btn: 'بررسی دوباره', action: check });
      case 'available':
        return show(`نسخهٔ جدید ${s.version} آماده است.`, { btn: 'دانلود و آماده‌سازی', action: () => { show('در حال دانلود…', { percent: 0, busy: true, lockClose: false }); U.download(); } });
      case 'downloading':
        return show(`در حال دانلود… ${s.percent}٪`, { percent: s.percent, busy: true });
      case 'downloaded':
        return show(`نسخهٔ ${s.version} دانلود شد. برای نصب، نرم‌افزار بسته و دوباره باز می‌شود.`, {
          btn: 'نصب و راه‌اندازی دوباره',
          action: () => {
            if (isRunning() && !confirm('یک فرایند آپدیت در حال اجراست و با نصب متوقف می‌شود. ادامه می‌دهی؟')) return;
            U.install();
          }
        });
      case 'dev':
        return show('این نسخه از روی سورس اجرا شده؛ بروزرسانی فقط در نسخهٔ نصب‌شده کار می‌کند.');
      case 'error':
        return show('خطا در بروزرسانی: ' + s.message, { err: true, btn: 'تلاش دوباره', action: check });
    }
  });
  doBtn.addEventListener('click', () => action && action());
  $('#updClose').addEventListener('click', () => dlg.close());
  btn.addEventListener('click', async () => {
    const i = await U.info();
    $('#updCur').textContent = i ? i.version : '';
    dlg.showModal();
    check();
  });
})();


// ---------------------------------------------------------------- settings: where the data is kept
async function renderLocation() {
  const S = window.zargarSettings;
  $('#setBtns').hidden = !S;
  $('#setPath').textContent = st ? st.userDir : '';
  $('#setNote').textContent = S ? 'با انتقال، همهٔ اطلاعات در پوشه‌ای به نام ZargarUpdaterData کپی می‌شود و برنامه دوباره باز می‌شود. پوشهٔ قبلی دست‌نخورده می‌ماند و خودت می‌توانی پاکش کنی.' : 'تغییر محل فقط در نسخهٔ نصب‌شدهٔ برنامه ممکن است.';
  if (!S) return;
  const l = await S.location();
  if (!l) return;
  $('#setPath').textContent = l.current;
  $('#setReset').hidden = l.isDefault;
  $('#setWarn').hidden = !l.missing;
  $('#setWarn').textContent = l.missing ? `پوشهٔ انتخاب‌شده پیدا نشد (${l.missing}). فعلاً از محل پیش‌فرض استفاده می‌شود؛ اگر حافظه یا پوشه را وصل کردی، «خواندن اطلاعات از فایل» را بزن.` : '';
}
(function () {
  const S = window.zargarSettings;
  if (!S) return;
  const out = (t, bad) => {
    $('#setMsg').textContent = t;
    $('#setMsg').classList.toggle('err', !!bad);
  };
  const act = async (fn, okText) => {
    out('');
    if (isRunning()) return out(ERR.RUNNING, true);
    const r = await fn();
    if (!r || r.canceled) return;
    if (r.error) return out((ERR[r.error] || r.error) + (r.message ? ': ' + r.message : ''), true);
    out(okText + ' ' + r.path + ' — برنامه دوباره باز می‌شود…');
    for (const b of document.querySelectorAll('#setBtns button')) b.disabled = true;
  };
  $('#setOpen').addEventListener('click', () => S.open());
  $('#setMove').addEventListener('click', () => act(() => S.move(), 'اطلاعات منتقل شد به'));
  $('#setUse').addEventListener('click', () => act(() => S.use(), 'اطلاعات از این پوشه خوانده می‌شود:'));
  $('#setReset').addEventListener('click', () => act(() => S.reset(), 'برگشت به محل پیش‌فرض:'));
})();


// ---------------------------------------------------------------- settings: tabs
let stab = 'cats';
function showStab() {
  for (const b of document.querySelectorAll('#setTabs button')) b.classList.toggle('on', b.dataset.stab === stab);
  for (const id of ['cats', 'group', 'backup', 'loc']) $('#stab-' + id).hidden = id !== stab;
}
for (const b of document.querySelectorAll('#setTabs button')) {
  b.addEventListener('click', () => {
    stab = b.dataset.stab;
    showStab();
  });
}
function renderSettings() {
  showStab();
  renderCatsTable();
  renderGroupTable();
  renderLocation();
}
const say2 = (id, t, bad) => {
  $(id).textContent = t || '';
  $(id).classList.toggle('err', !!bad);
};

// ---------------------------------------------------------------- settings: categories
function renderCatsTable() {
  const body = $('#catsTable tbody');
  body.textContent = '';
  for (const c of st.categories) {
    const tr = el('tr');
    const acts = el('div');
    const edit = el('button', 'small', 'ویرایش');
    edit.addEventListener('click', () => openCat(c));
    const del = el('button', 'small', 'حذف');
    del.disabled = st.categories.length <= 1;
    if (del.disabled) del.title = 'آخرین دسته را نمی‌شود حذف کرد';
    del.addEventListener('click', () => deleteCat(c));
    acts.append(edit, del);
    tr.append(td(c.name), td(countIn(c.id)), td(acts, 'acts'));
    body.append(tr);
  }
}
function openCat(c) {
  $('#catTitle').textContent = c ? 'ویرایش دسته' : 'افزودن دسته';
  $('#catName').value = c ? c.name : '';
  $('#catDlg').dataset.id = c ? c.id : '';
  dlgErr('#catErr', '');
  $('#catDlg').showModal();
  $('#catName').focus();
}
$('#catAdd').addEventListener('click', () => openCat(null));
$('#catForm').addEventListener('submit', async (e) => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  e.preventDefault();
  try {
    await api('/api/category', { id: $('#catDlg').dataset.id || undefined, name: $('#catName').value });
    $('#catDlg').close();
    refresh();
  } catch (err) {
    dlgErr('#catErr', 'ثبت نشد: ' + (ERR[err.message] || err.message));
  }
});
async function deleteCat(c) {
  say2('#catsMsg', '');
  if (isRunning()) return say2('#catsMsg', ERR.RUNNING, true);
  const n = countIn(c.id);
  if (!n) {
    if (!confirm(`دستهٔ «${c.name}» حذف شود؟` + (st.unlocked && c.hasGroupCreds ? ' (رمز گروهش هم پاک می‌شود)' : ''))) return;
    try {
      await api('/api/category/delete', { id: c.id });
    } catch (e) {
      say2('#catsMsg', ERR[e.message] || e.message, true);
    }
    return refresh();
  }
  // it has entries: they must move to another category first
  $('#catDelTitle').textContent = `حذف دستهٔ «${c.name}»`;
  $('#catDelText').textContent = `${n} سایت/اپ در این دسته هست. بعد از حذف به دستهٔ زیر می‌روند و از رمز گروه آن دسته استفاده می‌کنند (مگر رمز اختصاصی داشته باشند).`;
  $('#catMoveTo').textContent = '';
  for (const o of st.categories.filter((x) => x.id !== c.id)) {
    const opt = el('option', '', o.name);
    opt.value = o.id;
    $('#catMoveTo').append(opt);
  }
  $('#catDelDlg').dataset.id = c.id;
  dlgErr('#catDelErr', '');
  $('#catDelDlg').showModal();
}
$('#catDelForm').addEventListener('submit', async (e) => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  e.preventDefault();
  try {
    await api('/api/category/delete', { id: $('#catDelDlg').dataset.id, moveTo: $('#catMoveTo').value });
    $('#catDelDlg').close();
    refresh();
  } catch (err) {
    dlgErr('#catDelErr', 'حذف نشد: ' + (ERR[err.message] || err.message));
  }
});

// ---------------------------------------------------------------- settings: one username/password for a whole category
function renderGroupTable() {
  const body = $('#groupTable tbody');
  body.textContent = '';
  for (const c of st.categories) {
    const items = st.sites.filter((x) => x.type === c.id);
    const own = items.filter((x) => x.credSource === 'own').length;
    const pill = el('span', 'pill' + (c.hasGroupCreds ? ' ok' : c.hasGroupCreds === false ? ' failed' : ''), c.hasGroupCreds === null ? 'قفل است' : c.hasGroupCreds ? 'ثبت شده' : 'ثبت نشده');
    const acts = el('div');
    const set = el('button', 'small', c.hasGroupCreds ? 'تغییر رمز گروه' : 'ثبت رمز گروه');
    set.disabled = !st.unlocked;
    set.addEventListener('click', () => openCred({ kind: 'group', id: c.id, name: c.name, own: !!c.hasGroupCreds }));
    acts.append(set);
    const tr = el('tr');
    tr.append(td(c.name), td(pill), td(items.length), td(own), td(acts, 'acts'));
    body.append(tr);
  }
}

// ---------------------------------------------------------------- settings: export / import of the list
$('#expCreds').addEventListener('change', () => ($('#expPassRow').hidden = !$('#expCreds').checked));
$('#expBtn').addEventListener('click', async () => {
  say2('#backupMsg', '');
  const withCreds = $('#expCreds').checked;
  try {
    const data = await api('/api/export', { withCreds, password: $('#expPass').value });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = `zargar-sites-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    say2('#backupMsg', `خروجی ساخته شد: ${data.sites.length} مورد و ${data.categories.length} دسته` + (withCreds ? ' (با رمزهای رمزنگاری‌شده)' : ' (بدون رمزها)'));
  } catch (e) {
    say2('#backupMsg', ERR[e.message] || e.message, true);
  }
});

let impData = null;
$('#impPick').addEventListener('click', () => $('#impFile').click());
$('#impFile').addEventListener('change', async () => {
  const f = $('#impFile').files[0];
  impData = null;
  $('#impOpts').hidden = true;
  $('#impInfo').textContent = '';
  say2('#backupMsg', '');
  $('#impName').textContent = f ? f.name : '';
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!d || d.format !== 'zargar-updater-sites' || !Array.isArray(d.sites)) throw new Error('BAD_IMPORT');
    impData = d;
    const nc = Array.isArray(d.categories) ? d.categories.length : 2;
    $('#impInfo').textContent = `در فایل: ${d.sites.length} مورد و ${nc} دسته` + (d.credentials ? ' · شامل نام‌کاربری و رمزهاست (رمزنگاری‌شده)' : ' · بدون رمز') + (d.exportedAt ? ' · ساخته‌شده: ' + when(d.exportedAt) : '');
    $('#impPassRow').hidden = !d.credentials;
    $('#impPass').value = '';
    $('#impOpts').hidden = false;
  } catch {
    say2('#backupMsg', ERR.BAD_IMPORT, true);
  }
});
$('#impGo').addEventListener('click', async () => {
  say2('#backupMsg', '');
  if (!impData) return;
  if (isRunning()) return say2('#backupMsg', ERR.RUNNING, true);
  const replace = $('#impMode').value === 'replace';
  if (replace && !confirm('کل فهرست فعلی سایت‌ها و دسته‌ها با فایل جایگزین می‌شود. (پیش از آن یک پشتیبان در پوشهٔ data\\backups ذخیره می‌شود.) ادامه می‌دهی؟')) return;
  try {
    const r = await api('/api/import', { data: impData, mode: replace ? 'replace' : 'merge', password: $('#impPass').value });
    const parts = [`${r.added} مورد وارد شد`];
    if (r.catsAdded) parts.push(`${r.catsAdded} دستهٔ جدید`);
    if (r.skipped) parts.push(`${r.skipped} مورد با شناسهٔ تکراری رد شد`);
    if (r.invalid) parts.push(`${r.invalid} مورد نامعتبر رد شد`);
    if (r.usedCreds) parts.push(`${r.credsSet} نام‌کاربری/رمز وارد شد`);
    else if (r.hadCreds) parts.push('فایل رمز داشت ولی رمز فایل وارد نشد؛ رمزها وارد نشدند');
    say2('#backupMsg', parts.join(' · '));
    impData = null;
    $('#impOpts').hidden = true;
    $('#impInfo').textContent = '';
    $('#impName').textContent = '';
    $('#impFile').value = '';
    refresh();
  } catch (e) {
    say2('#backupMsg', ERR[e.message] || e.message, true);
  }
});
