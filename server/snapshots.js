// Snapshots ("控え") of each sheet, kept by the host next to the sheet (C-02: there was no history, a guest's 「クリア」 could not be undone).
//
//   <data-dir>/sheets/<id>.history/<yyyymmdd-hhmmss-mmm>Z_<reason>_n<nodes>.yjs      a whole Yjs state of the sheet at that time
//   (the time is UTC, so a change of the PC's time zone does not reorder them; names written before 2026-12-12 have no Z and are
//   in the PC's local time - they are still read as such)
//
// reasons: auto    while the sheet is edited, at most every `intervalMs` (default 5 min), the state just saved
//          open    when a sheet with something in it is opened and the newest auto/open one is older than the interval
//          clear   right BEFORE a change that removed most of the boxes (「クリア」, a big delete): the state before it
//          restore right before the host restores a snapshot (the restore itself is also one Ctrl+Z step on the host's page)
//          replace right before the host replaces the drawing with a file (「ファイルから開く」; asked for by the page, as restore)
// Kept: per group (auto+open / clear+restore+replace, pruned separately so routine snapshots never push out the one taken before a clear)
// the newest `keepRecent` (20) plus the newest one of each of the last `keepDays` (7) days. In the clear+restore group, a snapshot
// with more boxes than every newer one is kept too (at most `keepRecent` of those): many small 「クリア」 after a big one never push
// out the big one. A snapshot whose bytes equal the newest of its group is not written again.
//
// Only the host page reaches these (server/sheets.js /api/sheets/snapshots*, loopback + control token); the invitation listener has no route.
'use strict';

const fs = require('fs');
const path = require('path');
const { writeAtomic } = require('./lib/fsx'); // a file whole or not at all

const NAME_RE = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(\d{3})(Z?)_(auto|open|clear|restore|replace)_n(\d{1,9})\.yjs$/;
const GROUP = { auto: 'routine', open: 'routine', clear: 'guard', restore: 'guard', replace: 'guard' };

function pad(n, w) { return String(n).padStart(w || 2, '0'); }
// local time (the kept-aside name of an unreadable sheet file, server/main.js; snapshot names before 2026-12-12)
function stamp(d) {
  return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + '-' + pad(d.getMilliseconds(), 3);
}
// UTC, with a Z: the snapshot names
function stampUtc(d) {
  return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + '-' + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + '-' + pad(d.getUTCMilliseconds(), 3) + 'Z';
}
function parse(name) {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  const f = [+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]];
  const at = m[8] ? Date.UTC(f[0], f[1], f[2], f[3], f[4], f[5], f[6]) : new Date(f[0], f[1], f[2], f[3], f[4], f[5], f[6]).getTime();
  return { name, at, reason: m[9], nodes: +m[10], day: stamp(new Date(at)).slice(0, 8) }; // day: in the PC's local time now
}

function create(env) {
  const { SHEETS_DIR, SHEET_RE } = env;
  const intervalMs = env.intervalMs > 0 ? env.intervalMs : 5 * 60 * 1000;
  const keepRecent = env.keepRecent || 20, keepDays = env.keepDays || 7;

  function dirOf(id) { return path.join(SHEETS_DIR, id + '.history'); }

  // [{name, at, reason, nodes, size}] newest first
  function list(id) {
    if (!SHEET_RE.test(id)) return [];
    let names = [];
    try { names = fs.readdirSync(dirOf(id)); } catch (e) { return []; }
    const out = [];
    for (const n of names) {
      const p = parse(n);
      if (!p) continue;
      try { p.size = fs.statSync(path.join(dirOf(id), n)).size; } catch (e) { continue; }
      out.push(p);
    }
    return out.sort((a, b) => b.at - a.at || (a.name < b.name ? 1 : -1));
  }

  function read(id, name) {
    if (!SHEET_RE.test(id) || !NAME_RE.test(String(name))) return null; // never a path from the client unchecked
    try { return fs.readFileSync(path.join(dirOf(id), name)); } catch (e) { return null; }
  }

  // the newest auto/open snapshot is older than the interval (or there is none)
  function due(id) {
    const l = list(id).filter((x) => GROUP[x.reason] === 'routine');
    if (!l.length) return true;
    const age = Date.now() - l[0].at;
    return age >= intervalMs || age < 0; // dated in the future: the clock went back - do not wait for it to catch up
  }

  // write one; returns its name, or null when it was the same as the newest of its group (or could not be written)
  function take(id, reason, state, nodes) {
    const r = keep(id, reason, state, nodes);
    return r && !r.same ? r.name : null;
  }
  // the same, telling the two apart: {name} written | {name, same: true} the newest of its group already holds this state |
  // null not written (the host page's 「置き換え」 / 「戻す」 do not go on without a 控え)
  function keep(id, reason, state, nodes) {
    if (!SHEET_RE.test(id) || !GROUP[reason] || !state) return null;
    const buf = Buffer.from(state);
    const same = list(id).find((x) => GROUP[x.reason] === GROUP[reason]);
    if (same && same.size === buf.length) {
      const old = read(id, same.name);
      if (old && old.equals(buf)) return { name: same.name, same: true };
    }
    const dir = dirOf(id);
    try {
      fs.mkdirSync(dir, { recursive: true });
      let t = Date.now(), name;
      do { name = stampUtc(new Date(t++)) + '_' + reason + '_n' + Math.max(0, nodes | 0) + '.yjs'; } while (fs.existsSync(path.join(dir, name)));
      writeAtomic(path.join(dir, name), buf);
      prune(id);
      return { name };
    } catch (e) {
      console.error('failed to write a snapshot of ' + id + ': ' + e.message);
      return null;
    }
  }

  function prune(id) {
    const all = list(id), dir = dirOf(id);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const firstDay = new Date(today.getTime() - (keepDays - 1) * 86400000);
    const dayMin = stamp(firstDay).slice(0, 8);
    for (const g of ['routine', 'guard']) {
      const l = all.filter((x) => GROUP[x.reason] === g); // newest first
      const keep = new Set(l.slice(0, keepRecent).map((x) => x.name));
      const days = new Set();
      for (const x of l) if (x.day >= dayMin && !days.has(x.day)) { days.add(x.day); keep.add(x.name); }
      if (g === 'guard') { // the state before a big 「クリア」 outlives the small ones after it
        let most = -1, n = 0;
        for (const x of l) if (x.nodes > most && n < keepRecent) { most = x.nodes; n++; keep.add(x.name); }
      }
      for (const x of l) if (!keep.has(x.name)) { try { fs.unlinkSync(path.join(dir, x.name)); } catch (e) { /* ignore */ } }
    }
  }

  return { list, read, take, keep, due, intervalMs, NAME_RE };
}

module.exports = { create, NAME_RE, stamp, stampUtc, parse };
