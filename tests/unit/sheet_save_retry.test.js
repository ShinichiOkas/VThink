// Unit test: a save that fails is tried again by itself, and the host is told while it keeps failing (server/sheetstore.js).
// Temporary folder only, no port.
//
//   - the save of the last change fails once: it is written again without any further change
//   - saves keep failing: the sheet is listed as failing (for the host page); once a save works it is not, and the file has everything
//   - a notice about the file (kept aside etc.) is not touched by save failures
//
//   .tools\node\node.exe tests\unit\sheet_save_retry.test.js        exit 0 = all passed, 1 = a check failed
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'vthink-saveretry-'));
const SHEETS_DIR = path.join(TMP, 'sheets');
fs.mkdirSync(SHEETS_DIR);
const SHEET_RE = /^[A-Za-z0-9_-]{1,64}$/;
const store = sheetstore.create({ SHEETS_DIR, SHEET_RE, snapshots: snapshotsMod.create({ SHEETS_DIR, SHEET_RE }), retryMs: [100, 200, 300] });
const target = (name) => path.join(SHEETS_DIR, name + '.yjs');
function boxesInFile(name) {
  try { const d = new Y.Doc(); Y.applyUpdate(d, fs.readFileSync(target(name))); return d.getMap('nodes').size; } catch (e) { return -1; }
}
function addBox(doc, k) { doc.transact(() => { const m = new Y.Map(); m.set('x', 1); doc.getMap('nodes').set(k, m); }, 'net'); }
async function until(fn, ms) { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)); } return !!fn(); }

// the disk: writes of the sheet file fail while `failing` is true
let failing = false, failures = 0;
const realRename = fs.renameSync;
fs.renameSync = function (from, to) {
  if (failing && String(to).endsWith('.yjs') && String(to).startsWith(SHEETS_DIR)) { failures++; throw Object.assign(new Error('the file is in use'), { code: 'EBUSY' }); }
  return realRename.apply(fs, arguments);
};
const failingNow = () => store.saveState().failing.some((x) => x.sheet === 'a');

(async () => {
  // 1. one failure: written again by itself
  const s = store.getSheet('a');
  addBox(s.doc, 'n1');
  check(await until(() => boxesInFile('a') === 1, 10000), 'an ordinary change is saved');
  failing = true; failures = 0;
  addBox(s.doc, 'n2');
  check(await until(() => failures >= 1, 10000), 'the save of the next change fails');
  failing = false;
  check(await until(() => boxesInFile('a') === 2, 10000), 'the last change is written again without another change (' + boxesInFile('a') + ' boxes in the file)');
  check(!failingNow() && store.saveState().unsaved === 0, 'nothing failing, nothing unsaved');

  // 2. failing for a while: listed for the host; then saved by itself and no longer listed
  s.notice = { kind: 'incomplete', at: 1, keptAs: 'x', file: 'x', noSave: false, error: 'e' }; // a notice about the file from opening it
  failing = true; failures = 0;
  addBox(s.doc, 'n3');
  check(await until(() => failures >= 3, 10000), 'saves keep being tried while they fail (' + failures + ')');
  const f = store.saveState().failing.find((x) => x.sheet === 'a');
  check(!!f && f.failures >= 3 && /in use/.test(f.error), 'the failing sheet is listed for the host: ' + JSON.stringify(f));
  check(store.saveState().unsaved === 1, 'the sheet counts as unsaved');
  failing = false;
  check(await until(() => boxesInFile('a') === 3, 10000), 'once the disk works again the sheet is saved by itself (' + boxesInFile('a') + ')');
  check(!failingNow() && store.saveState().unsaved === 0, 'and it is no longer listed / unsaved');
  check(store.notes.notice('a') && store.notes.notice('a').kind === 'incomplete', 'the notice about the file is still there');

  // 3. the change counter moves with every change (for "saved after this change")
  const before = store.saveState().changes;
  addBox(s.doc, 'n4');
  check(store.saveState().changes === before + 1, 'every change counts (' + before + ' -> ' + store.saveState().changes + ')');
  check(store.saveState().unsaved === 1, 'right after a change the sheet is unsaved');
  check(await until(() => store.saveState().unsaved === 0, 10000) && boxesInFile('a') === 4, 'then saved');

  store.saveAll();
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(failed ? failed + ' check(s) failed' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
