'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const [major, minor] = process.versions.node.split('.').map(Number);
if (major !== 24 || minor < 15) {
  console.error('Editorial evaluation requires its independent Node 24.15+ runtime. The main engine keeps Node 20.');
  process.exitCode = 1;
} else {
  const entry = path.join(__dirname, 'node_modules', 'promptfoo', 'dist', 'src', 'entrypoint.js');
  if (!fs.existsSync(entry)) {
    console.error('Promptfoo is not installed here. In tools/editorial-eval, select Node 24.15 and run npm install --ignore-scripts.');
    process.exitCode = 1;
  } else {
    const result = spawnSync(process.execPath, [entry, 'eval', '-c', path.join(__dirname, 'promptfooconfig.yaml'), '--no-cache', '--no-share'], {
      cwd: __dirname, stdio: 'inherit', env: { ...process.env, PROMPTFOO_DISABLE_TELEMETRY: '1', PROMPTFOO_DISABLE_REMOTE_GENERATION: '1', PROMPTFOO_CONFIG_DIR: path.join(__dirname, 'results', 'config') },
    });
    if (result.error) { console.error(result.error.message); process.exitCode = 1; } else process.exitCode = result.status ?? 1;
  }
}
