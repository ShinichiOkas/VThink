// Unit test: snapshot ("控え") names, the "is one due" check and pruning (server/snapshots.js), on a temporary folder.
//
//   - a name written now still reads as "now" after the PC's time zone changes (names are in UTC; older local-time names still read)
//   - when the newest routine snapshot looks like it is in the future (the clock went back), a new one is still due
//   - the snapshot taken before a big 「クリア」 is not pushed out by many small ones after it (the one with more boxes is kept)
//   - routine snapshots: the newest 20 + one per day of the last 7 days (unchanged)
//
//   .tools\node\node.exe tests\unit\snapshots_names.test.js        exit 0 = all passed, 1 = a check failed
'use strict';

process.env.TZ = 'Asia/Tokyo';
const fs = require('fs');
const os = require('os');
const path = require('path');
const snapshotsMod = require('../../server/snapshots');

let failed = 0;
function check(ok, what) {
  console.log((ok ? 'ok   ' : 'FAIL ') + what);
  if (!ok) failed++;
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'vthink-snapnames-'));
const SHEET_RE = /^[A-Za-z0-9_-]{1,64}$/;
const snaps = snapshotsMod.create({ SHEETS_DIR: TMP, SHEET_RE, intervalMs: 60 * 1000 });
const hdir = (id) => path.join(TMP, id + '.history');
const bytes = (i) => Buffer.from('state-' + i);
function localName(d, reason, n) { return snapshotsMod.stamp(d) + '_' + reason + '_n' + n + '.yjs'; } // the older, local-time form

// 1. a name written now reads as now, also after the time zone changed
let name = snaps.take('tz', 'auto', bytes('a'), 3);
check(!!name, 'a snapshot is written: ' + name);
let l = snaps.list('tz');
check(l.length === 1 && Math.abs(l[0].at - Date.now()) < 5000, 'it reads as taken now');
process.env.TZ = 'America/Los_Angeles';
l = snaps.list('tz');
check(Math.abs(l[0].at - Date.now()) < 5000, 'after the time zone changed it still reads as taken now (off by ' + Math.round((l[0].at - Date.now()) / 60000) + ' min)');
check(!snaps.due('tz'), 'after the time zone changed no new routine snapshot is due yet (taken just now)');
process.env.TZ = 'Asia/Tokyo';

// 2. older names in local time still read, and mixed names sort by their real time
fs.mkdirSync(hdir('mix'), { recursive: true });
const t0 = Date.now() - 3 * 3600 * 1000;
fs.writeFileSync(path.join(hdir('mix'), localName(new Date(t0), 'auto', 1)), bytes('old'));
snaps.take('mix', 'auto', bytes('new'), 2);
l = snaps.list('mix');
check(l.length === 2 && l[0].nodes === 2 && l[1].nodes === 1, 'a new name sorts before an older local-time name (' + l.map((x) => x.name).join(', ') + ')');
check(l[1] && Math.abs(l[1].at - t0) < 1000, 'the older local-time name still reads as its time');

// 3. the newest routine snapshot looks like it is in the future (the clock went back): one is due
fs.mkdirSync(hdir('back'), { recursive: true });
fs.writeFileSync(path.join(hdir('back'), localName(new Date(Date.now() + 2 * 3600 * 1000), 'auto', 4)), bytes('future'));
check(snaps.due('back'), 'a snapshot is due when the newest one is dated in the future');

// 4. 「クリア」 of 100 boxes, then 20 small ones: the one of 100 boxes is still there
snaps.take('clr', 'clear', bytes('c100'), 100);
for (let i = 0; i < 20; i++) snaps.take('clr', 'clear', bytes('c1-' + i), 1);
l = snaps.list('clr');
check(l.some((x) => x.reason === 'clear' && x.nodes === 100), 'the snapshot of 100 boxes before a 「クリア」 is kept after 20 small ones (' + l.length + ' kept)');
check(l.filter((x) => x.nodes === 1).length === 20, 'the newest 20 small ones are kept too');
// ... and more small ones still do not grow without end
for (let i = 0; i < 10; i++) snaps.take('clr', 'clear', bytes('c1b-' + i), 1);
l = snaps.list('clr');
check(l.length === 21 && l.some((x) => x.nodes === 100), 'kept: the newest 20 + the bigger one (' + l.length + ')');

// 5. routine: 25 from today + one at noon of each of the 10 days before -> the newest 20 + days -1..-6
fs.mkdirSync(hdir('ret'), { recursive: true });
const now = new Date();
const midnight = new Date(now); midnight.setHours(0, 0, 1, 0);
const base = new Date(Math.max(now.getTime() - 30 * 60000, midnight.getTime()));
for (let i = 0; i < 25; i++) fs.writeFileSync(path.join(hdir('ret'), localName(new Date(base.getTime() + i * 1000), 'auto', 6)), bytes('r' + i));
const days = [];
for (let k = 1; k <= 10; k++) {
  const d = new Date(now); d.setDate(d.getDate() - k); d.setHours(12, 0, 0, 0);
  days.push(snapshotsMod.stamp(d).slice(0, 8));
  fs.writeFileSync(path.join(hdir('ret'), localName(d, 'auto', 6)), bytes('d' + k));
}
snaps.take('ret', 'auto', bytes('fresh'), 6);
l = snaps.list('ret');
check(l.length === 26, 'routine kept: the newest 20 + days -1..-6 (' + l.length + ')');
const olderDays = l.slice(20).map((x) => x.name.slice(0, 8)).sort();
check(JSON.stringify(olderDays) === JSON.stringify(days.slice(0, 6).sort()), 'beyond the newest 20: one per day of the last 7 days (' + olderDays.join(',') + ')');

fs.rmSync(TMP, { recursive: true, force: true });
console.log(failed ? failed + ' check(s) failed' : 'all passed');
process.exit(failed ? 1 : 0);
