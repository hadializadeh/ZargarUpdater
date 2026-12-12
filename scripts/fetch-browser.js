'use strict';
// Downloads the Chromium that is packed INTO the program (folder ./browsers), so the program does not need
// Edge or Chrome on the computer. Run automatically before `npm run dist` / `npm run release`.
const { spawnSync } = require('child_process');
const path = require('path');
const root = path.join(__dirname, '..');
const cli = require.resolve('playwright-core/cli.js');
const r = spawnSync(process.execPath, [cli, 'install', 'chromium'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: path.join(root, 'browsers') }
});
process.exit(r.status == null ? 1 : r.status);
