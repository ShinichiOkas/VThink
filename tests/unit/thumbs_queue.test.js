// Unit test: the Office thumbnail queue keeps going after a job that fails with an error (server/thumbs.js).
//
// Runs in the test mode (VTHINK_THUMB_STUB=1: no Office program is ever started). child_process is replaced before thumbs.js is
// loaded so that starting any program fails this test. One job is made to fail by making its PNG write throw once.
//
//   .tools\node\node.exe tests\unit\thumbs_queue.test.js        exit 0 = all passed, 1 = a check failed
'use strict';

process.env.VTHINK_THUMB_STUB = '1';
const cp = require('child_process');
const started = [];
cp.spawn = (cmd) => { started.push(cmd); throw new Error('no program may be started in this test'); };
cp.execFile = (cmd, args, o, cb) => { started.push(cmd); if (typeof o === 'function') cb = o; if (cb) setImmediate(() => cb(new Error('not here'))); };

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const thumbsMod = require('../../server/thumbs');

let failed = 0;
function check(ok, what) {
  console.log((ok ? 'ok   ' : 'FAIL ') + what);
  if (!ok) failed++;
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'vthink-thumbsq-'));
const SHEETS = path.join(TMP, 'sheets');
fs.mkdirSync(path.join(SHEETS, 'a.blobs'), { recursive: true });
function blob(i) {
  const buf = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('docx ' + i)]); // looks like a zip (OOXML)
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  fs.writeFileSync(path.join(SHEETS, 'a.blobs', hash), buf);
  return hash;
}
const thumbs = thumbsMod.create({ dataDir: TMP, sheetsDir: SHEETS, sheetRe: /^[A-Za-z0-9_-]{1,64}$/, root: TMP });

function ask(hash) {
  return new Promise((resolve) => {
    const req = { method: 'GET', headers: {} };
    const res = { writeHead(code) { this.code = code; }, end(b) { let j = null; try { j = JSON.parse(String(b)); } catch (e) { /* png */ } resolve({ code: this.code, body: j }); } };
    thumbs.handle(req, res, '/thumb/' + hash, new URL('http://127.0.0.1/thumb/' + hash + '?sheet=a&ext=docx'), true);
  });
}
const tick = () => new Promise((r) => setTimeout(r, 50));
async function settle(hash) { for (let i = 0; i < 40; i++) { const r = await ask(hash); if (r.code !== 202) return r; await tick(); } return ask(hash); }

(async () => {
  const h1 = blob(1), h2 = blob(2), h3 = blob(3);
  // the first job's PNG write throws once (disk trouble, a folder that cannot be made)
  const realWrite = fs.writeFileSync;
  let thrown = 0;
  fs.writeFileSync = function (p) {
    if (!thrown && String(p).endsWith(h1 + '.png')) { thrown++; throw Object.assign(new Error('cannot write'), { code: 'EACCES' }); }
    return realWrite.apply(fs, arguments);
  };
  let r = await ask(h1);
  check(r.code === 202, 'the first file is queued (202)');
  r = await settle(h1);
  check(r.code === 404 && r.body && r.body.state === 'none', 'the failed job answers "none" afterwards (got ' + r.code + ' ' + JSON.stringify(r.body) + ')');
  fs.writeFileSync = realWrite;

  // the queue goes on with the next files
  r = await ask(h2);
  r = await settle(h2);
  check(r.code === 200, 'the next file still gets its thumbnail (got ' + r.code + ')');
  r = await ask(h3);
  r = await settle(h3);
  check(r.code === 200, 'and the one after it (got ' + r.code + ')');
  check(started.every((c) => c !== 'powershell.exe'), 'no program was started for a thumbnail (' + started.join(',') + ')');

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(failed ? failed + ' check(s) failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
