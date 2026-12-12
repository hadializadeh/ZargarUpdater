'use strict';
// One site, from login to the checked result. Every step reports its start / end and the overall percent.
//
// v2: RunAll can be clicked more than once. On big lists the panel runs only part of the rows, then refreshes the
// list and waits for another click. So after every pass the page is watched for a while; when a refreshed list shows
// rows that have not been done yet, RunAll is clicked again (until nothing is left, nothing new happens, or the
// maximum number of passes is reached).
const fs = require('fs');
const path = require('path');
const { percentOf, labelOf, expectedWaitMs } = require('./progress');

class StopError extends Error {}
class StepError extends Error {
  constructor(step, message) {
    super(message);
    this.step = step;
  }
}
class SessionLost extends Error {
  constructor(step) {
    super('نشست پرید (صفحهٔ لاگین دوباره آمد)');
    this.step = step;
  }
}

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new StopError('stopped'));
    let t;
    const onAbort = () => {
      clearTimeout(t);
      reject(new StopError('stopped'));
    };
    t = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });

// Persian / Arabic letter variants and spaces are made equal before names are compared
const norm = (s) => String(s || '').replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim().toLowerCase();
const join = (base, p) => base.replace(/\/+$/, '') + '/' + String(p).replace(/^\/+/, '');

async function waitAny(page, map, timeoutMs, signal) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    for (const [k, s] of Object.entries(map)) {
      if (await page.locator(s).first().isVisible().catch(() => false)) return k;
    }
    await sleep(300, signal);
  }
  return null;
}

// ctx: { site, common, settings, creds, open(), emit(), signal, historyMs[], recordWait(), shotDir }
async function runSite(ctx) {
  const { site, common, settings, creds, signal } = ctx;
  const sel = common.selectors;
  const T = (settings.stepTimeoutSeconds || 30) * 1000;
  const retries = Math.max(0, settings.loginRetries == null ? 3 : settings.loginRetries);
  const maxPasses = Math.max(1, settings.maxRunPasses || 10);
  const retryRounds = Math.max(0, settings.retryFailedRounds == null ? 2 : settings.retryFailedRounds);
  const stallMs = Math.max(5, settings.resultStallSeconds || 20) * 1000;
  const settleMs = Math.max(0, settings.settleSeconds == null ? 10 : settings.settleSeconds) * 1000;
  const loginUrl = join(site.baseUrl, common.loginPath);
  const updateUrl = join(site.baseUrl, common.updatePath);
  const logoutUrl = join(site.baseUrl, common.logoutPath || '/user/logout/');

  const result = { siteId: site.id, name: site.name, baseUrl: site.baseUrl, status: 'running', percent: 0, stuckStep: '', error: '', attempts: 1, passes: 0, steps: {}, rows: [], failedRows: [], shots: [], startedAt: Date.now(), ms: 0 };
  const done = new Set();
  let current = '';
  let lastProgressEmit = 0;
  const emit = (e) => ctx.emit({ siteId: site.id, percent: result.percent, ...e });
  const setPercent = (p) => {
    if (p > result.percent) result.percent = p;
  };
  const begin = (key, extraLabel) => {
    current = key;
    result.steps[key] = { ...(result.steps[key] || {}), key, label: labelOf(key), status: 'running', startedAt: Date.now() };
    emit({ type: 'step', step: key, label: labelOf(key) + (extraLabel || ''), status: 'start' });
  };
  const finish = (key, detail) => {
    done.add(key);
    const s = result.steps[key];
    s.status = 'ok';
    s.ms = (s.ms || 0) + (Date.now() - s.startedAt);
    s.detail = detail || '';
    setPercent(percentOf(done, key, 1));
    emit({ type: 'step', step: key, label: labelOf(key), status: 'ok', ms: s.ms, detail });
  };
  const info = (message) => emit({ type: 'info', message, step: current });
  const progress = (key, fraction, extra) => {
    setPercent(percentOf(done, key, fraction));
    const now = Date.now();
    if (now - lastProgressEmit > 900) {
      lastProgressEmit = now;
      emit({ type: 'progress', step: key, ...extra });
    }
  };

  let session = null;
  // screenshot of the page for the person to look at later; never throws
  const shot = async (tag) => {
    try {
      const page = session && session.page;
      if (!page || page.isClosed()) return;
      fs.mkdirSync(ctx.shotDir, { recursive: true });
      const d = new Date();
      const hms = [d.getHours(), d.getMinutes(), d.getSeconds()].map((x) => String(x).padStart(2, '0')).join('-');
      const f = `${site.id}-${tag || current || 'error'}-${hms}.png`;
      try {
        await page.screenshot({ path: path.join(ctx.shotDir, f), fullPage: true, timeout: 10000 });
      } catch {
        await page.screenshot({ path: path.join(ctx.shotDir, f), timeout: 10000 }); // very tall pages: only what is on screen
      }
      result.shots.push(f);
      let at = '';
      try {
        at = page.url();
      } catch {
        /* ignore */
      }
      if (at) result.pageUrl = at;
    } catch {
      /* no screenshot */
    }
  };

  try {
    session = await ctx.open();
    const { page, context } = session;
    page.setDefaultTimeout(T);

    const isLoggedIn = async () => (await page.locator(sel.loggedIn).count().catch(() => 0)) > 0 && !(await page.locator(sel.password).first().isVisible().catch(() => false));
    const logoutAndClear = async () => {
      info('خروج از پنل و پاک کردن نشست');
      await page.goto(logoutUrl, { waitUntil: 'domcontentloaded', timeout: T }).catch(() => {});
      await context.clearCookies().catch(() => {});
    };

    // ---- open the login page, log in (retries with a logout in between)
    const login = async () => {
      begin('open_login');
      try {
        await page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: T });
      } catch (e) {
        throw new StepError('open_login', 'صفحهٔ لاگین باز نشد: ' + String(e.message).split('\n')[0]);
      }
      if (await isLoggedIn()) {
        finish('open_login', 'از قبل وارد شده بود');
        begin('login');
        return finish('login', 'از قبل وارد شده بود');
      }
      const seen = await waitAny(page, { form: sel.username }, T, signal);
      if (!seen) throw new StepError('open_login', 'فیلد نام کاربری در صفحهٔ لاگین پیدا نشد');
      finish('open_login');

      begin('login');
      await page.locator(sel.username).fill(creds.username);
      await page.locator(sel.password).fill(creds.password);
      await page.locator(sel.loginButton).first().click();
      const end = Date.now() + T;
      while (Date.now() < end) {
        if (await isLoggedIn()) return finish('login');
        await sleep(400, signal);
      }
      const msg = (await page.locator(sel.loginMessage).allInnerTexts().catch(() => [])).map((t) => t.trim()).filter(Boolean).join(' | ');
      throw new StepError('login', 'ورود انجام نشد' + (msg ? ': ' + msg : ' (نام کاربری یا رمز اشتباه است، یا پنل جواب نداد)'));
    };

    const gotoUpdate = async () => {
      begin('open_update');
      try {
        await page.goto(updateUrl, { waitUntil: 'domcontentloaded', timeout: T });
      } catch (e) {
        throw new StepError('open_update', 'فرم آپدیت باز نشد: ' + String(e.message).split('\n')[0]);
      }
      const seen = await waitAny(page, { run: sel.runAll, login: sel.password }, T, signal);
      if (seen === 'login') throw new SessionLost('open_update');
      if (!seen) throw new StepError('open_update', 'دکمهٔ RunAll در فرم آپدیت پیدا نشد');
      finish('open_update');
    };

    // ---- reading the result list
    const ignore = (common.ignoreTasks || []).map(norm);
    const failPatterns = (common.failPatterns || []).map((p) => String(p).toLowerCase());
    const okWord = String(common.successStatus || 'Success').toLowerCase();
    const readList = () =>
      page
        .evaluate(
          ({ rowSel, statusSel }) =>
            [...document.querySelectorAll(rowSel)].map((r) => {
              const o = {};
              r.querySelectorAll('grid-cell').forEach((c) => {
                o[c.getAttribute('data-name') || 'col'] = c.textContent.trim();
              });
              o.__hasStatus = !!r.querySelector(statusSel);
              return o;
            }),
          { rowSel: sel.resultRow, statusSel: sel.statusCell }
        )
        .catch(() => []);
    const keyOf = (o) => norm(o.TaskTitle) || norm(o.TaskCode);
    const isIgnored = (o) => ignore.includes(norm(o.TaskTitle)) || (!!o.TaskCode && ignore.includes(norm(o.TaskCode)));
    const judge = (o) => {
      const message = o.TaskMessage || '';
      const status = o.TaskStatus || '';
      const bad = status.toLowerCase() !== okWord || failPatterns.some((p) => message.toLowerCase().includes(p));
      return { title: o.TaskTitle || o.TaskCode || '', status, message, ignored: isIgnored(o), ok: !bad };
    };

    // everything that was done so far, over all passes (kept even if the session is lost and the login repeated)
    const doneRows = new Map();
    let pass = 0;
    let retryMode = false;
    let firstPassesDone = false;
    let retryDone = 0;
    let firstListRows = null;
    let prevPendingSig = null;
    let waitTotal = 0;
    let rowsExpected = 0;

    const clickRun = async () => {
      pass++;
      result.passes = pass;
      begin('run', pass > 1 ? ` (دور ${pass})` : '');
      rowsExpected = await page.locator(sel.resultRow).count();
      if (firstListRows === null) firstListRows = rowsExpected;
      await page.locator(sel.runAll).click();
      finish('run', `ردیف‌های لیست: ${rowsExpected}` + (pass > 1 ? ` · دور ${pass}` : ''));
    };

    // wait until the result cells exist (or the list was already refreshed after we saw results); returns the result rows
    const waitResult = async () => {
      begin('wait_result', pass > 1 ? ` (دور ${pass})` : '');
      const t0 = Date.now();
      const exp = expectedWaitMs(ctx.historyMs, settings.defaultWaitMinutes || 5);
      const deadline = t0 + (settings.waitTimeoutMinutes || 20) * 60000;
      const want = Math.max(rowsExpected, 1);
      let stable = 0;
      let lastSeen = [];
      let lastN = -1;
      let lastChange = Date.now();
      for (;;) {
        if (Date.now() > deadline) throw new StepError('wait_result', `نتیجه تا ${settings.waitTimeoutMinutes || 20} دقیقه نیامد`);
        if (page.isClosed()) throw new StepError('wait_result', 'صفحه بسته شد');
        if (await page.locator(sel.password).first().isVisible().catch(() => false)) throw new SessionLost('wait_result');
        const n = await page.locator(sel.statusCell).count().catch(() => 0); // result cells exist only after the update finished
        if (n > 0) {
          const withStatus = (await readList()).filter((o) => o.__hasStatus);
          if (withStatus.length) lastSeen = withStatus;
        }
        if (n === 0 && lastSeen.length) break; // the list was refreshed right after the results: we already have them
        if (n !== lastN) {
          lastN = n;
          lastChange = Date.now();
        } else if (n > 0 && Date.now() - lastChange > stallMs) break; // result cells only appear when the update is over; they stopped growing
        stable = n >= want ? stable + 1 : 0;
        if (stable >= 2) break;
        const elapsed = Date.now() - t0;
        progress('wait_result', Math.min(0.95, Math.max(elapsed / exp.ms, (n / want) * 0.95)), { elapsedMs: elapsed, expectedMs: exp.ms, estimated: exp.estimated, rows: n, rowsTotal: want });
        await sleep(1000, signal);
      }
      const finalRows = (await readList()).filter((o) => o.__hasStatus);
      const rows = finalRows.length >= lastSeen.length ? finalRows : lastSeen;
      const waited = Date.now() - t0;
      waitTotal += waited;
      finish('wait_result', `${Math.round(waited / 1000)} ثانیه` + (pass > 1 ? ` · دور ${pass}` : ''));
      return rows;
    };

    const pendingNow = async () =>
      (await readList()).filter((o) => !o.__hasStatus && keyOf(o) && !isIgnored(o) && !(doneRows.has(keyOf(o)) && doneRows.get(keyOf(o)).ok));

    // after a pass: watch the page for a while; a refreshed list with rows that are not done yet means "click again"
    const settle = async () => {
      const end = Date.now() + settleMs;
      let last = '';
      let same = 0;
      for (;;) {
        if (await page.locator(sel.password).first().isVisible().catch(() => false)) throw new SessionLost('wait_result');
        const p = await pendingNow();
        const sig = p.map(keyOf).sort().join('|');
        if (p.length) {
          same = sig === last ? same + 1 : 0;
          last = sig;
          if (same >= 2) return p; // stays the same for 2 checks: this is the new list
        } else {
          last = '';
          same = 0;
        }
        if (Date.now() >= end) return p.length ? p : [];
        await sleep(700, signal);
      }
    };

    // add the rows of one pass to everything collected; the number of tries of a row is counted.
    // In a retry round a row that already succeeded is never made "failed" again by a later flaky answer.
    const mergeRows = (got) => {
      for (const o of got) {
        const k = keyOf(o) || String(doneRows.size);
        const j = judge(o);
        const prev = doneRows.get(k);
        if (prev) {
          prev.tries = (prev.tries || 1) + 1;
          if (retryMode && prev.ok && !j.ok) continue;
        }
        j.tries = prev ? prev.tries : 1;
        doneRows.set(k, j);
      }
    };

    // click RunAll until the list has nothing left to do
    const passes = async () => {
      const cap = pass + maxPasses;
      prevPendingSig = null;
      for (;;) {
        await clickRun();
        mergeRows(await waitResult());
        if (pass >= cap) break;
        info(`دور ${pass} تمام شد؛ بررسی می‌شود که لیست تازه شده و ردیف مانده دارد یا نه`);
        const pend = await settle();
        if (!pend.length) break;
        const sig = pend.map(keyOf).sort().join('|');
        if (sig === prevPendingSig) {
          info('لیست باقی‌مانده تغییری نکرد؛ کلیک دوباره فایده ندارد');
          break;
        }
        prevPendingSig = sig;
        info(`لیست تازه شد (${pend.length} ردیف مانده)؛ RunAll دوباره زده می‌شود`);
      }
    };

    // the whole work of a site; it can be entered again after a lost session and goes on where it stopped
    const work = async () => {
      if (!firstPassesDone) {
        await passes();
        firstPassesDone = true;
      }
      // with long lists some rows give a passing error; running the update again (as by hand) makes them pass
      while (retryDone < retryRounds) {
        const failed = [...doneRows.values()].filter((r) => !r.ignored && !r.ok);
        if (!failed.length) break;
        retryDone++;
        info(`${failed.length} ردیف خطا داد (${failed.slice(0, 3).map((r) => r.title).join('، ')}${failed.length > 3 ? '، …' : ''})؛ تلاش دوباره ${retryDone} از ${retryRounds}: فرم آپدیت دوباره باز و RunAll زده می‌شود`);
        await shot(`before-retry-${retryDone}`);
        retryMode = true;
        await gotoUpdate();
        await passes();
      }
    };

    // ---- the main sequence; a lost session (login page came back) means: log out, log in again, go on with what is left
    for (let round = 0; ; round++) {
      result.attempts = round + 1;
      try {
        let loginTry = 0;
        for (;;) {
          try {
            await login();
            break;
          } catch (e) {
            if (!(e instanceof StepError) || (e.step !== 'login' && e.step !== 'open_login') || loginTry >= retries) throw e;
            loginTry++;
            info(`${e.message}؛ تلاش دوباره ${loginTry} از ${retries}`);
            await shot(`${e.step}-try${loginTry}`);
            await logoutAndClear();
            await sleep(1500, signal);
          }
        }
        await gotoUpdate();
        await work();
        break;
      } catch (e) {
        if (e instanceof SessionLost && round < retries) {
          info(`${e.message}؛ ورود دوباره (${round + 1} از ${retries})`);
          await shot(`session-lost-${round + 1}`);
          await logoutAndClear();
          continue;
        }
        throw e;
      }
    }
    result.waitMs = waitTotal;

    // ---- judge the collected rows
    begin('verify');
    result.rows = [...doneRows.values()].map((r, i) => ({ no: String(i + 1), ...r }));
    // rows still in the list that never ran (the panel did not take them)
    const left = await pendingNow();
    for (const o of left) result.rows.push({ no: String(result.rows.length + 1), title: o.TaskTitle || o.TaskCode || '', status: '—', message: 'اجرا نشد (بعد از دورهای RunAll هنوز در لیست مانده)', ignored: false, ok: false });
    result.failedRows = result.rows.filter((r) => !r.ignored && !r.ok);
    const counted = result.rows.filter((r) => !r.ignored);
    finish('verify', `${counted.length - result.failedRows.length} از ${counted.length} ردیف موفق` + (result.rows.length > counted.length ? ` (${result.rows.length - counted.length} ردیف نادیده گرفته شد)` : '') + (pass > 1 ? ` · ${pass} دور RunAll` : '')
      + (result.rows.filter((r) => r.ok && r.tries > 1 && !r.ignored).length ? ` · ${result.rows.filter((r) => r.ok && r.tries > 1 && !r.ignored).length} ردیف بعد از تلاش دوباره موفق شد` : '')
      + (firstListRows && result.rows.length < firstListRows ? ` · هشدار: لیست اولیه ${firstListRows} ردیف داشت ولی نتیجهٔ ${result.rows.length} ردیف خوانده شد` : ''));
    result.listRows = firstListRows || 0;
    result.retryRounds = retryDone;
    if (!counted.length) {
      result.status = 'failed';
      result.stuckStep = 'verify';
      result.error = 'هیچ ردیف نتیجه‌ای خوانده نشد';
    } else if (result.failedRows.length) {
      result.status = 'failed';
      result.stuckStep = 'verify';
      result.error = result.failedRows.map((r) => `ردیف ${r.no} (${r.title}): ${r.status || '—'} ${r.message}`).join(' | ');
    } else {
      result.status = 'ok';
    }
    if (result.status !== 'ok') await shot('verify');
    if (result.status === 'ok' && result.waitMs) ctx.recordWait(result.waitMs);
  } catch (e) {
    if (e instanceof StopError || (signal && signal.aborted)) {
      result.status = 'stopped';
      result.stuckStep = current;
      result.error = 'متوقف شد';
    } else {
      result.status = 'failed';
      result.stuckStep = e.step || current;
      result.error = String(e.message || e).split('\n')[0];
      if (result.steps[result.stuckStep]) result.steps[result.stuckStep].status = 'failed';
      emit({ type: 'step', step: result.stuckStep, label: labelOf(result.stuckStep), status: 'fail', detail: result.error });
      await shot(result.stuckStep || 'error');
    }
  } finally {
    if (session && session.close) await session.close().catch(() => {});
    result.ms = Date.now() - result.startedAt;
    result.finishedAt = Date.now();
  }
  emit({ type: 'site-done', result });
  return result;
}

module.exports = { runSite };
