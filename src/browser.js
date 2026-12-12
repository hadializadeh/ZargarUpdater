'use strict';
// Starts the browser that Zargar Updater drives. The installed program carries its own Chromium (folder "browsers",
// packed by electron-builder), so it works on a computer without Edge / Chrome. If that folder is missing (running
// from source) the Edge / Chrome that is installed on Windows is used instead.
const fs = require('fs');
const path = require('path');

function bundledDir() {
  const dirs = [process.resourcesPath && path.join(process.resourcesPath, 'browsers'), path.join(__dirname, '..', 'browsers')].filter(Boolean);
  return dirs.find((d) => {
    try {
      return fs.readdirSync(d).some((n) => /^chromium/i.test(n));
    } catch {
      return false;
    }
  });
}

async function launch(settings, headlessOverride) {
  const bundled = bundledDir();
  if (bundled) process.env.PLAYWRIGHT_BROWSERS_PATH = bundled; // must be set before playwright-core is loaded
  const { chromium } = require('playwright-core');
  const headless = headlessOverride == null ? settings.headless !== false : !!headlessOverride;
  let lastError = null;
  if (settings.executablePath) {
    try {
      return await chromium.launch({ executablePath: settings.executablePath, headless });
    } catch (e) {
      lastError = e;
    }
  }
  if (bundled) {
    try {
      return await chromium.launch({ headless }); // the built-in Chromium
    } catch (e) {
      lastError = e;
    }
  }
  for (const channel of [...new Set([settings.browser, 'msedge', 'chrome'].filter((c) => c && c !== 'bundled'))]) {
    try {
      return await chromium.launch({ channel, headless });
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error('مرورگر داخلی برنامه باز نشد و Edge/Chrome هم پیدا نشد. ' + String(lastError && lastError.message).split('\n')[0]);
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
