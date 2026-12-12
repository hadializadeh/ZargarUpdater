'use strict';
// Steps of one site, their weights (they add up to 100 %) and the time estimate of the long waiting step.
const STEPS = [
  { key: 'open_login', label: 'باز کردن صفحهٔ لاگین', weight: 10 },
  { key: 'login', label: 'ورود به پنل', weight: 20 },
  { key: 'open_update', label: 'رفتن به فرم آپدیت', weight: 10 },
  { key: 'run', label: 'اجرای RunAll', weight: 5 },
  { key: 'wait_result', label: 'انتظار برای نتیجه', weight: 45 },
  { key: 'verify', label: 'بررسی نتیجهٔ ردیف‌ها', weight: 10 }
];
const TOTAL = STEPS.reduce((a, s) => a + s.weight, 0);
const stepOf = (key) => STEPS.find((s) => s.key === key);
const labelOf = (key) => (stepOf(key) ? stepOf(key).label : key);

// percent when `done` steps are finished and the current one is `fraction` (0..1) through
function percentOf(doneKeys, currentKey, fraction) {
  let p = 0;
  for (const s of STEPS) if (doneKeys.has(s.key)) p += s.weight;
  const cur = stepOf(currentKey);
  if (cur && !doneKeys.has(currentKey)) p += cur.weight * Math.max(0, Math.min(1, fraction || 0));
  return Math.round((p / TOTAL) * 100);
}

// expected duration of the waiting step: the median of the previous runs of this site
function expectedWaitMs(historyMs, defaultMinutes) {
  const h = (historyMs || []).filter((x) => x > 0).sort((a, b) => a - b);
  if (!h.length) return { ms: defaultMinutes * 60000, estimated: true };
  return { ms: h[Math.floor(h.length / 2)], estimated: false };
}

module.exports = { STEPS, TOTAL, stepOf, labelOf, percentOf, expectedWaitMs };
