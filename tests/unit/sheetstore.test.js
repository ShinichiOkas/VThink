// Unit test: the host's sheets and their files (server/sheetstore.js) on a temporary folder. No port, no program started.
//
//   - a change is sent first (deliver), then saved shortly after; a new store reopens the sheet with it
//   - sheet ids are case-insensitive (one sheet whatever the spelling)
//   - a file that cannot be read is kept aside and the host is told; the sheet opens empty
//   - a 「クリア」 writes a snapshot of the state just before it
//
//   .tools\node\node.exe tests\unit\sheetstore.test.js        exit 0 = all passed, 1 = a check failed
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const Y = require('yjs');
const sheetstore = require('../../server/sheetstore');
const snapshotsMod = require('../../server/snapshots');

let failed = 0;
function check(ok, what) {
  console.log((ok ? 'ok   ' : 'FAIL ') + what);
  if (!ok) failed++;
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'vthink-sheetstore-'));
const SHEETS_DIR = path.join(TMP, 'sheets');
fs.mkdirSync(SHEETS_DIR);
const SHEET_RE = /^[A-Za-z0-9_-]{1,64}$/;
function makeStore(log) {
  const snapshots = snapshotsMod.create({ SHEETS_DIR, SHEET_RE });
  return sheetstore.create({ SHEETS_DIR, SHEET_RE, snapshots,
    deliver: (s, u) => log && log.push('deliver ' + s.name), afterChange: (name) => log && log.push('after ' + name) });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function addBoxes(doc, n, prefix) {
  doc.transact(() => { for (let i = 0; i < n; i++) { const m = new Y.Map(); m.set('x', i); doc.getMap('nodes').set((prefix || 'n') + i, m); } }, 'net');
}

(async () => {
  // 1. change -> deliver, then saved; reopened by a new store
  const log = [];
  let store = makeStore(log);
  let s = store.getSheet('Alpha');
  addBoxes(s.doc, 3);
  check(log[0] === 'deliver Alpha' && log[1] === 'after Alpha', 'a change is sent first, then the store notes it (' + log.join(', ') + ')');
  check(!fs.existsSync(path.join(SHEETS_DIR, 'Alpha.yjs')), 'not saved at once (shortly after)');
  await wait(sheetstore.SAVE_DEBOUNCE_MS + 150);
  check(fs.existsSync(path.join(SHEETS_DIR, 'Alpha.yjs')), 'saved shortly after the change');
  store = makeStore();
  s = store.getSheet('alpha');
  check(s.name === 'Alpha' && s.doc.getMap('nodes').size === 3, 'a new store reopens it with its 3 boxes, whatever the case of the id (' + s.name + ')');
  check(store.getSheet('ALPHA') === s, 'one sheet for every spelling');

  // 2. a file that cannot be read
  fs.writeFileSync(path.join(SHEETS_DIR, 'broken.yjs'), Buffer.from([0xff, 0xff, 0xff, 0xff, 0x01, 0x02]));
  const b = store.getSheet('broken');
  const n = store.notes.notice('broken');
  check(b.doc.getMap('nodes').size === 0 && n && n.kind === 'corrupt', 'an unreadable file: the sheet opens empty and the host is told (' + (n && n.kind) + ')');
  check(n && fs.existsSync(n.file) && !fs.existsSync(path.join(SHEETS_DIR, 'broken.yjs')), 'the unreadable file is kept aside: ' + (n && n.keptAs));

  // 3. 「クリア」 of 6 boxes: a 'clear' snapshot of the state before
  const c = store.getSheet('clr');
  addBoxes(c.doc, 6);
  await wait(sheetstore.SAVE_DEBOUNCE_MS + 150);
  c.doc.transact(() => { for (const k of Array.from(c.doc.getMap('nodes').keys())) c.doc.getMap('nodes').delete(k); }, 'net');
  const snaps = snapshotsMod.create({ SHEETS_DIR, SHEET_RE }).list('clr').filter((x) => x.reason === 'clear');
  check(snaps.length === 1 && snaps[0].nodes === 6, 'a 「クリア」 writes a snapshot of the 6 boxes before it (' + snaps.map((x) => x.name).join(',') + ')');

  store.saveAll();
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(failed ? failed + ' check(s) failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
