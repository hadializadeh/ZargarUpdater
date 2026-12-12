'use strict';
// Report of one run: an HTML page (percent bars, the step where a site got stuck), a CSV for Excel and the raw JSON.
const { STEPS, labelOf } = require('./progress');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fa = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const when = (t) => fa.format(new Date(t));
const dur = (ms) => {
  const s = Math.round((ms || 0) / 1000);
  return s >= 60 ? `${Math.floor(s / 60)} دقیقه و ${s % 60} ثانیه` : `${s} ثانیه`;
};
const STATUS = { ok: ['موفق', 'ok'], failed: ['ناموفق', 'bad'], stopped: ['متوقف‌شده', 'warn'] };

function stuckText(r) {
  if (r.status === 'ok') return '—';
  const label = labelOf(r.stuckStep);
  return r.stuckStep === 'verify' ? 'پایان یافت، ولی ردیف ناموفق دارد' : `گیر کرد در «${label}» (${r.percent}٪)`;
}

function buildHtml(run, version) {
  const ok = run.sites.filter((s) => s.status === 'ok').length;
  const bad = run.sites.filter((s) => s.status === 'failed').length;
  const stopped = run.sites.filter((s) => s.status === 'stopped').length;
  const rowsHtml = run.sites
    .map((r) => {
      const [txt, cls] = STATUS[r.status] || ['—', ''];
      return `<tr><td>${esc(r.name)}</td><td><div class="bar"><i class="${cls}" style="width:${r.percent}%"></i><b>${r.percent}٪</b></div></td><td class="${cls}">${txt}</td><td>${esc(stuckText(r))}</td><td>${r.attempts}</td><td>${r.passes || '—'}</td><td>${dur(r.ms)}</td></tr>`;
    })
    .join('');
  const detail = run.sites
    .map((r) => {
      const [txt, cls] = STATUS[r.status] || ['—', ''];
      const steps = STEPS.map((s) => {
        const st = r.steps[s.key];
        const state = !st ? ['—', ''] : st.status === 'ok' ? ['انجام شد', 'ok'] : st.status === 'failed' ? ['گیر کرد', 'bad'] : ['ناتمام', 'warn'];
        return `<tr><td>${esc(s.label)}</td><td>${s.weight}٪</td><td class="${state[1]}">${state[0]}</td><td>${st && st.ms ? dur(st.ms) : '—'}</td><td>${esc((st && st.detail) || '')}</td></tr>`;
      }).join('');
      const rows = r.rows.length
        ? `<h4>ردیف‌های نتیجه</h4><table><tr><th>سایت</th><th>ردیف</th><th>عنوان</th><th>وضعیت</th><th>پیام</th></tr>${r.rows
            .map((x) => `<tr class="${x.ignored ? 'muted' : x.ok ? '' : 'badrow'}"><td>${esc(r.name)}</td><td>${esc(x.no)}</td><td>${esc(x.title)}</td><td>${esc(x.status)}${x.ignored ? ' (نادیده گرفته شد)' : x.ok ? '' : ' ✗'}${x.tries > 1 ? ' · تلاش ' + x.tries : ''}</td><td dir="ltr">${esc(x.message)}</td></tr>`)
            .join('')}</table>`
        : '';
      const shots = r.shots.map((f) => `<a href="/shots/${esc(run.id)}/${esc(f)}" target="_blank">عکس صفحه هنگام خطا (${esc(f)})</a>`).join(' · ');
      return `<section><h3>${esc(r.name)} <span class="${cls}">${txt}</span> <small dir="ltr">${esc(r.baseUrl)}</small></h3>
        <p>${r.status === 'ok' ? 'همهٔ مرحله‌ها و ردیف‌ها درست انجام شد.' : '<b>' + esc(stuckText(r)) + '</b>'}${r.error ? '<br>' + esc(r.error) : ''}${shots ? '<br>' + shots : ''}</p>
        <table><tr><th>مرحله</th><th>وزن</th><th>وضعیت</th><th>مدت</th><th>توضیح</th></tr>${steps}</table>${rows}</section>`;
    })
    .join('');
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>گزارش Zargar Updater</title><style>
  body{font:14px "Segoe UI",Tahoma,sans-serif;margin:24px;background:#f4f6fa;color:#1c1f26;line-height:1.8}
  h1{margin:0 0 4px}h3{margin:0 0 6px}h4{margin:14px 0 6px}small{color:#6b7385;font-weight:400}
  table{border-collapse:collapse;width:100%;background:#fff;margin:8px 0}th,td{border:1px solid #d5dae3;padding:6px 10px;text-align:right;vertical-align:top}th{background:#eaeef5}
  section{background:#fff;border:1px solid #d5dae3;border-radius:10px;padding:14px 16px;margin:16px 0}section table{margin:6px 0}
  .bar{position:relative;height:20px;min-width:140px;background:#e6e9ef;border-radius:10px;overflow:hidden}.bar i{display:block;height:100%}.bar b{position:absolute;inset:0;text-align:center;font-size:12px;line-height:20px}
  .bar i.ok{background:#8ed9ae}.bar i.bad{background:#f2a09a}.bar i.warn{background:#f1d28a}
  .ok{color:#1d8a52}.bad{color:#c43b30}.warn{color:#a8780b}td.ok,td.bad,td.warn{font-weight:600}.muted{color:#8b92a3}.badrow td{background:#fdeceb}
  .sum span{display:inline-block;margin-left:18px;font-size:15px}</style></head><body>
  <h1>گزارش Zargar Updater</h1><div>${when(run.startedAt)} · مدت ${dur(run.finishedAt - run.startedAt)} · نسخهٔ Zargar Updater ${esc(version)}</div>
  <p class="sum"><span class="ok">موفق: ${ok}</span><span class="bad">ناموفق: ${bad}</span><span class="warn">متوقف: ${stopped}</span><span>کل: ${run.sites.length}</span></p>
  <table><tr><th>سایت</th><th>درصد پیشرفت</th><th>وضعیت</th><th>کجا گیر کرد</th><th>تعداد تلاش</th><th>دورهای RunAll</th><th>مدت</th></tr>${rowsHtml}</table>
  ${detail}</body></html>`;
}

function buildCsv(run) {
  const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const lines = [['سایت', 'آدرس', 'وضعیت', 'درصد پیشرفت', 'مرحلهٔ گیر کرده', 'تعداد تلاش', 'مدت (ثانیه)', 'ردیف‌های ناموفق', 'خطا'].map(q).join(',')];
  for (const r of run.sites) {
    lines.push([r.name, r.baseUrl, (STATUS[r.status] || ['—'])[0], r.percent, r.status === 'ok' ? '' : labelOf(r.stuckStep), r.attempts, Math.round(r.ms / 1000), (r.failedRows || []).length, r.error].map(q).join(','));
  }
  return '\ufeff' + lines.join('\r\n');
}

// one line per result row, with the site name in the first column
function buildRowsCsv(run) {
  const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const lines = [['سایت', 'ردیف', 'عنوان', 'وضعیت', 'نتیجه', 'پیام'].map(q).join(',')];
  for (const r of run.sites) {
    for (const x of r.rows || []) lines.push([r.name, x.no, x.title, x.status, x.ignored ? 'نادیده گرفته شد' : x.ok ? 'موفق' : 'ناموفق', x.message].map(q).join(','));
  }
  return '\ufeff' + lines.join('\r\n');
}

module.exports = { buildHtml, buildCsv, buildRowsCsv, stuckText };
