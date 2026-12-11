// Unit test: a guest's file is copied to the host's Downloads folder once per sheet (server/guestfiles.js). The record of where it
// was saved is looked up by the sheet's name; that works for every name a sheet may have, also the names every plain object already
// answers to (Object.prototype's own names that are sheet names).
//
//   .tools\node\node.exe tests\unit\guest_saved_keys.test.js        exit 0 = all passed, 1 = a check failed
'use strict';

const cp = require('child_process');
cp.spawn = () => { throw new Error('no program may be started in this test'); };
cp.execFile = (cmd, args, o, cb) => { if (typeof o === 'function') cb = o; if (cb) setImmediate(() => cb(new Error('not here'))); };

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { PassThrough } = require('stream');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'vthink-guestkeys-'));
process.env.VTHINK_GUEST_DOWNLOADS_DIR = path.join(TMP, 'dl');
process.env.VTHINK_NO_REVEAL = '1';
const guestMod = require('../../server/guestfiles');
const blobs = require('../../server/blobs');

let failed = 0;
function check(ok, what) {
  console.log((ok ? 'ok   ' : 'FAIL ') + what);
  if (!ok) failed++;
}

const SHEET_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SHEETS = path.join(TMP, 'sheets');
fs.mkdirSync(SHEETS);
const guest = guestMod.create({ dataDir: TMP, sheetsDir: SHEETS, sheetRe: SHEET_RE });
const handleBlob = blobs.create(SHEETS, SHEET_RE);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

function postAsGuest(sheet, body, name) {
  return new Promise((resolve) => {
    const req = new PassThrough();
    req.method = 'POST';
    req.headers = { 'content-length': String(body.length) };
    req.complete = false;
    req.prependListener('end', () => { req.complete = true; });
    const res = { writeHead(code) { this.code = code; }, end(b) { resolve({ code: this.code, body: b ? JSON.parse(String(b)) : null }); } };
    handleBlob(req, res, '/blob', new URL('http://127.0.0.1/blob?sheet=' + sheet + '&name=' + encodeURIComponent(name)),
      (s, hash, nm) => guest.noteUpload(s, hash, 'guest', nm));
    req.end(body);
  });
}
function call(method, p, body) {
  return new Promise((resolve) => {
    const req = new PassThrough();
    req.method = method;
    req.headers = { 'x-vthink': '1' };
    const res = { writeHead(code) { this.code = code; }, end(b) { resolve({ code: this.code, body: b ? JSON.parse(String(b)) : null }); } };
    guest.handle(req, res, p);
    req.end(body ? JSON.stringify(body) : '');
  });
}
const files = (sheet) => { try { return fs.readdirSync(path.join(TMP, 'dl', sheet)); } catch (e) { return []; } };

(async () => {
  const names = Object.getOwnPropertyNames(Object.prototype).filter((n) => SHEET_RE.test(n));
  for (const sheet of names) {
    const body = Buffer.from('a guest file for ' + sheet);
    const r = await postAsGuest(sheet, body, 'note.txt');
    if (r.code !== 200) { check(false, sheet + ': the upload works (' + r.code + ')'); continue; }
    const a = await call('POST', '/api/blob-origin/reveal', { sheet, hash: sha(body), name: 'note.txt' });
    const b = await call('POST', '/api/blob-origin/reveal', { sheet, hash: sha(body), name: 'note.txt' });
    check(a.code === 200 && b.code === 200 && a.body.path === b.body.path, sheet + ': asked again, the same saved copy (' + (a.body && a.body.path) + ' / ' + (b.body && b.body.path) + ')');
    check(files(sheet).length === 1, sheet + ': one copy in the folder (' + files(sheet).join(', ') + ')');
    const g = await call('GET', '/api/blob-origin/' + sha(body));
    check(g.code === 200 && Object.prototype.hasOwnProperty.call(g.body.saved, sheet), sheet + ': the record says where it was saved');
  }

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(failed ? failed + ' check(s) failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
