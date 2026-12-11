// Runs every tests/unit/*.test.js, one at a time, each in its own node process with a time limit,
// prints a table of the results, and exits 1 when any file failed (or none was found).
//
//   .tools/node/node.exe tests/unit/run.js              all files
//   .tools/node/node.exe tests/unit/run.js table sheet  only files whose name contains one of the words
//
// A test file is a standalone script: it passes when its process exits 0 (node:test does this for you).
// The time limit per file is VTHINK_UNIT_TIMEOUT_MS (default 60000). There is no list of names here:
// a new *.test.js in this folder is picked up as it is.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const DIR = __dirname;
const TIMEOUT_MS = Number(process.env.VTHINK_UNIT_TIMEOUT_MS) || 60000;
const words = process.argv.slice(2);

const files = fs.readdirSync(DIR)
  .filter((f) => f.endsWith('.test.js'))
  .filter((f) => !words.length || words.some((w) => f.includes(w)))
  .sort();

if (!files.length) {
  console.error('no tests/unit/*.test.js' + (words.length ? ' matching ' + words.join(' ') : ''));
  process.exit(1);
}

const results = [];
for (const f of files) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(DIR, f)], {
    cwd: path.resolve(DIR, '..', '..'), encoding: 'utf8', timeout: TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  const ms = Date.now() - t0;
  let status;
  if (r.error && r.error.code === 'ETIMEDOUT') status = 'TIMEOUT';
  else if (r.error) status = 'ERROR';
  else status = r.status === 0 ? 'ok' : 'FAIL';
  results.push({ f, status, ms });
  console.log('[' + status + '] ' + f + ' (' + ms + ' ms)');
  if (status !== 'ok') {
    const out = ((r.stdout || '') + (r.stderr || '')).trimEnd();
    if (out) console.log(out.split('\n').map((l) => '    ' + l).join('\n'));
    if (status === 'TIMEOUT') console.log('    did not finish within ' + TIMEOUT_MS + ' ms');
    if (status === 'ERROR') console.log('    ' + r.error.message);
    if (status === 'FAIL') console.log('    exit code ' + r.status + (r.signal ? ' signal ' + r.signal : ''));
  }
}

const w = Math.max(4, ...results.map((x) => x.f.length));
console.log('');
console.log('file'.padEnd(w) + '  result   ms');
console.log('-'.repeat(w) + '  -------  ------');
for (const x of results) console.log(x.f.padEnd(w) + '  ' + x.status.padEnd(7) + '  ' + String(x.ms).padStart(6));
const bad = results.filter((x) => x.status !== 'ok').length;
console.log('');
console.log(results.length - bad + ' passed, ' + bad + ' failed');
process.exit(bad ? 1 : 0);
