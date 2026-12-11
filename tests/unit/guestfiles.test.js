// Unit test: files a guest added (server/guestfiles.js), with the upload of server/blobs.js, on a temporary folder.
//
//   - a long file name cut to the length limit never ends in a space or a dot
//   - when the record "a guest added this" cannot be written, the guest's upload fails (500) and the file is not kept
//   - a record that cannot be read counts as a guest's file for the Office thumbnails (the safe side)
//   - a guest file uploaded without a name waits for its node a limited time; then the sheet's changes stop looking for it
//   - (unchanged) a guest file uploaded without a name is copied to the Downloads folder once a node refers to it
//
// No program is started (child_process is replaced before the files are loaded). The Downloads folder is a temporary one.
//
//   .tools\node\node.exe tests\unit\guestfiles.test.js        exit 0 = all passed, 1 = a check failed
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'vthink-guestfiles-'));
process.env.VTHINK_GUEST_DOWNLOADS_DIR = path.join(TMP, 'dl');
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

function postAsGuest(body, name) {
  return new Promise((resolve) => {
    const req = new PassThrough();
    req.method = 'POST';
    req.headers = { 'content-length': String(body.length) };
    req.complete = false;
    req.prependListener('end', () => { req.complete = true; });
    const res = { writeHead(code) { this.code = code; }, end(b) { resolve({ code: this.code, body: b ? JSON.parse(String(b)) : null }); } };
    handleBlob(req, res, '/blob', new URL('http://127.0.0.1/blob?sheet=a' + (name ? '&name=' + encodeURIComponent(name) : '')),
      (sheet, hash, nm) => guest.noteUpload(sheet, hash, 'guest', nm));
    req.end(body);
  });
}

(async () => {
  // 1. names cut to the limit
  const h = 'a'.repeat(64);
  for (const name of ['a'.repeat(119) + ' かなかなか', 'a'.repeat(119) + '.' + 'b'.repeat(20), 'a'.repeat(118) + ' .' + 'b'.repeat(20)]) {
    const s = guestMod.safeName(name, h);
    check(s.length <= 120 && !/[\s.]$/.test(s) && s.length > 0, 'a long name cut to the limit does not end in a space or a dot: "...' + s.slice(-6) + '"');
  }
  check(guestMod.safeName('report.docx', h) === 'report.docx', 'an ordinary name is kept as it is');

  // 2. the record cannot be written: the guest's upload fails and nothing is kept
  const body = Buffer.from('PK\u0003\u0004 a guest docx');
  const originDir = path.join(TMP, 'blob-origins');
  fs.writeFileSync(originDir, 'not a folder'); // the record's folder cannot be made
  let r = await postAsGuest(body, 'g.docx');
  check(r.code === 500, 'a guest upload whose record cannot be written answers 500 (got ' + r.code + ')');
  check(!fs.existsSync(path.join(SHEETS, 'a.blobs', sha(body))), 'the guest file is not kept on the host');
  fs.rmSync(originDir);
  r = await postAsGuest(body, 'g.docx');
  check(r.code === 200 && guest.isGuest(sha(body)) && !guest.officeAllowed(sha(body)), 'once the record can be written the same upload works and counts as a guest file');

  // 3. a record that cannot be read: not for the host's Office
  const hc = sha(Buffer.from('corrupt'));
  fs.writeFileSync(path.join(originDir, hc + '.json'), '{ not json');
  check(!guest.officeAllowed(hc), 'a record that cannot be read does not let the host\'s Office open the file');
  check(guest.officeAllowed(sha(Buffer.from('no record at all'))), 'no record at all (files from before the records) still counts as the host\'s');

  // 4. without a name: copied to Downloads once a node refers to it
  const named = Buffer.from('an icon or file ' + Date.now());
  r = await postAsGuest(named, '');
  const doc = new Y.Doc();
  const c = new Y.Map(); c.set('hash', sha(named)); c.set('name', 'later.txt');
  doc.getMap('contents').set('c1', c);
  guest.onDocUpdate('a', doc);
  for (let i = 0; i < 200 && !fs.existsSync(path.join(TMP, 'dl', 'a', 'later.txt')); i++) await new Promise((res) => setTimeout(res, 10)); // copied off the event loop
  check(fs.existsSync(path.join(TMP, 'dl', 'a', 'later.txt')), 'a guest file without a name is copied to Downloads once its node is there');

  // 5. without a name and never referred to: after a while the sheet's changes stop looking for it
  const lost = Buffer.from('never placed ' + Date.now());
  r = await postAsGuest(lost, '');
  let reads = 0;
  const counting = { getMap: (k) => { reads++; return doc.getMap(k); } };
  guest.onDocUpdate('a', counting);
  check(reads > 0, 'while it may still come, a change looks for it');
  const realNow = Date.now;
  Date.now = () => realNow() + 2 * 3600 * 1000; // two hours later
  reads = 0;
  guest.onDocUpdate('a', counting);
  guest.onDocUpdate('a', counting);
  Date.now = realNow;
  check(reads === 0, 'two hours later the sheet\'s changes no longer look for it (' + reads + ' reads)');

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(failed ? failed + ' check(s) failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
