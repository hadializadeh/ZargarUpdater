'use strict';
// Downloads the Chromium that is packed INTO the program (folder ./browsers), so the program does not need
// Edge or Chrome on the computer. Run automatically before `npm run dist` / `npm run release`.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const cli = path.join(root, 'node_modules', 'playwright-core', 'cli.js');
if (!fs.existsSync(cli)) {
  console.error('playwright-core is not installed (run npm install first): ' + cli);
  process.exit(1);
}
const browsers = path.join(root, 'browsers');
fs.mkdirSync(browsers, { recursive: true });
const r = spawnSync(process.execPath, [cli, 'install', 'chromium'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsers }
});
if (r.status !== 0) process.exit(r.status == null ? 1 : r.status);
const got = fs.readdirSync(browsers).filter((n) => /^chromium/i.test(n));
console.log('browsers folder:', got.join(', ') || '(empty!)');
process.exit(got.length ? 0 : 1);
