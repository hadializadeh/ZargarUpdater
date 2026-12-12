'use strict';
// Starts the browser that Zargar Updater drives. It uses the Microsoft Edge (or Chrome) that is already installed on
// Windows, so nothing big has to be downloaded.
async function launch(settings, headlessOverride) {
  const { chromium } = require('playwright-core');
  const headless = headlessOverride == null ? settings.headless !== false : !!headlessOverride;
  const order = [...new Set([settings.browser, 'msedge', 'chrome'].filter(Boolean))];
  let lastError = null;
  if (settings.executablePath) {
    try {
      return await chromium.launch({ executablePath: settings.executablePath, headless });
    } catch (e) {
      lastError = e;
    }
  }
  for (const channel of order) {
    try {
      return await chromium.launch({ channel, headless });
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error('Microsoft Edge یا Google Chrome پیدا نشد (یا باز نشد). یکی از آن‌ها را نصب کن یا مسیر executablePath را در sites.json بگذار. ' + String(lastError && lastError.message).split('\n')[0]);
}

// a launcher gives every site its own clean session (own cookies), so one site can never log into another
async function makeLauncher(settings, headlessOverride) {
  const browser = await launch(settings, headlessOverride);
  return {
    browser,
    async open() {
      const context = await browser.newContext({ locale: 'fa-IR', viewport: { width: 1366, height: 850 } });
      const page = await context.newPage();
      return { page, context, close: () => context.close() };
    },
    close: () => browser.close()
  };
}
module.exports = { makeLauncher };
