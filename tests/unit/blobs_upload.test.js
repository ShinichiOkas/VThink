// Unit test: an attachment upload answers 200 only when the whole body is on disk under its hash (server/blobs.js).
//
// Calls blobs.create(...) directly with a fake request / response on a temporary folder. It never listens on a port.
// A failing disk is imitated by making the file stream fail part-way through the body.
//
//   .tools\node\node.exe tests\unit\blobs_upload.test.js        exit 0 = all passed, 1 = a check failed
'use strict';

process.env.VTHINK_MAX_BLOB_BYTES = String(1024 * 1024); // 1 MiB: the over-the-limit case stays small
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { PassThrough } = require('stream');
const blobs = require('../../server/blobs');

let failed = 0;
function check(ok, what) {
  console.log((ok ? 'ok   ' : 'FAIL ') + what);
  if (!ok) failed++;
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'vthink-blobs-'));
const SHEETS = path.join(TMP, 'sheets');
fs.mkdirSync(SHEETS);
const handle = blobs.create(SHEETS, /^[A-Za-z0-9_-]{1,64}$/);
const DIR = path.join(SHEETS, 'a.blobs');

// the disk: after `failAfter` bytes, every write of an upload file fails (null = never)
let failAfter = null;
const realCreate = fs.createWriteStream;
fs.createWriteStream = function (p, o) {
  const ws = realCreate.call(fs, p, o);
  if (failAfter == null) return ws;
  let written = 0;
  const limit = failAfter;
  const write1 = ws._write.bind(ws);
  ws._writev = null; // one chunk at a time, through _write below
  ws._write = function (chunk, enc, cb) {
    if (written + chunk.length <= limit) { written += chunk.length; write1(chunk, enc, cb); return; }
    const part = chunk.subarray(0, Math.max(0, limit - written));
    written = limit;
    const err = Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
    if (part.length) write1(part, enc, () => cb(err)); else cb(err);
  };
  return ws;
};

function post(body, chunkSize) {
  return new Promise((resolve) => {
    const req = new PassThrough();
    req.method = 'POST';
    req.headers = { 'content-length': String(body.length) };
    req.complete = false;
    req.prependListener('end', () => { req.complete = true; });
    const res = {
      writeHead(code) { this.code = code; },
      end(b) { resolve({ code: this.code, body: b ? JSON.parse(String(b)) : null }); }
    };
    const url = new URL('http://127.0.0.1/blob?sheet=a');
    handle(req, res, '/blob', url, () => {});
    // feed the body in pieces, as a socket would
    let i = 0;
    (function feed() {
      if (i >= body.length) { req.end(); return; }
      req.write(body.subarray(i, i + chunkSize));
      i += chunkSize;
      setImmediate(feed);
    })();
  });
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const leftovers = () => (fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.startsWith('.up-')) : []);
const settle = () => new Promise((r) => setTimeout(r, 100));

(async () => {
  // 1. ordinary upload
  const a = crypto.randomBytes(300 * 1024);
  let r = await post(a, 64 * 1024);
  check(r.code === 200 && r.body.hash === sha(a) && r.body.size === a.length, 'an ordinary upload answers 200 with its hash and size');
  check(fs.existsSync(path.join(DIR, sha(a))) && fs.readFileSync(path.join(DIR, sha(a))).equals(a), 'the stored file is the whole body');

  // 2. the disk fails part-way: no 200, no file under the hash, no temporary file left
  const b = crypto.randomBytes(400 * 1024);
  failAfter = 128 * 1024;
  r = await post(b, 64 * 1024);
  failAfter = null;
  await settle();
  check(r.code === 500, 'a write that fails part-way answers 500 (got ' + r.code + ')');
  check(!fs.existsSync(path.join(DIR, sha(b))), 'no file is stored under the hash of the whole body');
  check(leftovers().length === 0, 'no temporary upload file is left (' + leftovers().join(',') + ')');

  // 3. a cut-short file already under the hash (left by an earlier version) is replaced by a whole upload
  const c = crypto.randomBytes(200 * 1024);
  fs.writeFileSync(path.join(DIR, sha(c)), c.subarray(0, 50 * 1024));
  r = await post(c, 64 * 1024);
  check(r.code === 200, 'uploading again answers 200');
  check(fs.readFileSync(path.join(DIR, sha(c))).equals(c), 'the cut-short file under the hash is replaced by the whole body');

  // 4. the same body again: still 200, file unchanged
  r = await post(a, 64 * 1024);
  check(r.code === 200 && fs.readFileSync(path.join(DIR, sha(a))).equals(a), 'uploading an existing whole file again answers 200 and keeps it');

  // 5. over the limit (streamed past it) is still 413
  const big = Buffer.alloc(1024 * 1024 + 10, 1);
  r = await post(big, 256 * 1024);
  check(r.code === 413, 'over the limit answers 413');
  await settle();
  check(leftovers().length === 0, 'no temporary upload file is left after a 413');

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(failed ? failed + ' check(s) failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
