// Unit test: copying many attachments never holds the whole server (server/sheets.js copy-blobs, server/guestfiles.js copies to
// Downloads). While the files are copied, timers keep running: the longest pause of a 1 ms timer stays well below the whole copy time.
//
// Temporary folders only (about 240 MB is written and removed). No port, no program started.
//
//   .tools\node\node.exe tests\unit\copy_off_loop.test.js        exit 0 = all passed, 1 = a check failed
'use strict';

const cp = require('child_process');
cp.spawn = () => { throw new Error('no program may be started in this test'); };
cp.execFile = (cmd, args, o, cb) => { if (typeof o === 'function') cb = o; if (cb) setImmediate(() => cb(new Error('not here'))); };

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { PassThrough } = require('stream');
const Y = require('yjs');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'vthink-copyloop-'));
process.env.VTHINK_GUEST_DOWNLOADS_DIR = path.join(TMP, 'dl');
const sheetsMod = require('../../server/sheets');
const guestMod = require('../../server/guestfiles');

let failed = 0;
function check(ok, what) {
  console.log((ok ? 'ok   ' : 'FAIL ') + what);
  if (!ok) failed++;
}

const SHEET_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SHEETS = path.join(TMP, 'sheets');
fs.mkdirSync(path.join(SHEETS, 'src.blobs'), { recursive: true });
const N = 30, SIZE = 8 * 1024 * 1024;
const hashes = [];
const chunk = crypto.randomBytes(SIZE);
for (let i = 0; i < N; i++) {
  const buf = Buffer.concat([Buffer.from('file ' + i + ' '), chunk]);
  const h = crypto.createHash('sha256').update(buf).digest('hex');
  fs.writeFileSync(path.join(SHEETS, 'src.blobs', h), buf);
  hashes.push(h);
}
fs.writeFileSync(path.join(SHEETS, 'dst.yjs'), Buffer.from(Y.encodeStateAsUpdate(new Y.Doc())));

const guest = guestMod.create({ dataDir: TMP, sheetsDir: SHEETS, sheetRe: SHEET_RE });
const api = sheetsMod.create({ SHEETS_DIR: SHEETS, SHEET_RE, sheets: new Map(), controlToken: () => 'tok' });

// the longest pause of a 1 ms timer while `work()` runs to its end
async function longestPause(work) {
  let last = Date.now(), most = 0;
  const t = setInterval(() => { const n = Date.now(); most = Math.max(most, n - last); last = n; }, 1);
  const t0 = Date.now();
  await work();
  const total = Date.now() - t0;
  most = Math.max(most, Date.now() - last);
  clearInterval(t);
  return { most, total };
}

function copyBlobs(from, to, list) {
  return new Promise((resolve) => {
    const req = new PassThrough();
    req.method = 'POST';
    req.url = '/api/sheets/copy-blobs';
    req.headers = { 'x-vt-control': 'tok' };
    const res = { writeHead(code) { this.code = code; }, end(b) { resolve({ code: this.code, body: JSON.parse(String(b)) }); } };
    api.handle(req, res, '/api/sheets/copy-blobs');
    req.end(JSON.stringify({ from, to, hashes: list }));
  });
}
const waitFor = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 5)); } return fn(); };

(async () => {
  // 1. copy-blobs of 30 files
  let r;
  const p1 = await longestPause(async () => { r = await copyBlobs('src', 'dst', hashes); });
  check(r.code === 200 && r.body.copied === N, 'copy-blobs copies all ' + N + ' files (' + JSON.stringify(r.body) + ')');
  check(hashes.every((h) => fs.statSync(path.join(SHEETS, 'dst.blobs', h)).size === SIZE + ('file ' + hashes.indexOf(h) + ' ').length), 'the copies are whole');
  check(p1.total > 30, 'the copy took long enough to tell (' + p1.total + ' ms)');
  check(p1.most < p1.total / 2, 'timers keep running while copy-blobs copies (longest pause ' + p1.most + ' ms of ' + p1.total + ' ms)');

  // 2. a guest's files named by the sheet: copied to Downloads without holding the server
  fs.mkdirSync(path.join(TMP, 'blob-origins'), { recursive: true });
  for (const h of hashes) fs.writeFileSync(path.join(TMP, 'blob-origins', h + '.json'), JSON.stringify({ origin: 'guest', at: 1 }));
  const doc = new Y.Doc();
  hashes.forEach((h, i) => { const c = new Y.Map(); c.set('hash', h); c.set('name', 'g' + i + '.bin'); doc.getMap('contents').set('c' + i, c); });
  const dl = path.join(TMP, 'dl', 'dst');
  const done = () => hashes.every((h, i) => { try { return fs.statSync(path.join(dl, 'g' + i + '.bin')).size > 0 && fs.existsSync(path.join(dl, 'g' + i + '.bin') + ':Zone.Identifier'); } catch (e) { return false; } });
  const p2 = await longestPause(async () => { guest.noteCopied('dst', hashes, doc); await waitFor(done, 60000); });
  check(done(), 'every guest file is in Downloads with the mark');
  check(p2.total > 30, 'the copies took long enough to tell (' + p2.total + ' ms)');
  check(p2.most < p2.total / 2, 'timers keep running while the guest files are copied (longest pause ' + p2.most + ' ms of ' + p2.total + ' ms)');

  // 3. the same again: nothing copied twice
  guest.noteCopied('dst', hashes, doc);
  await new Promise((res) => setTimeout(res, 300));
  check(fs.readdirSync(dl).filter((f) => !f.includes(':')).length === N, 'a second time copies nothing more (' + fs.readdirSync(dl).length + ' files)');

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(failed ? failed + ' check(s) failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
