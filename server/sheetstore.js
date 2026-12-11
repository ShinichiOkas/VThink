// The host's open sheets and their files: open (read / keep an unreadable file aside), save shortly after every change, snapshot
// before a big delete, and the notice about a sheet for the host page. Moved out of server/main.js (review S4); main.js keeps the
// connections (sync / presence messages) and is told about every change through `deliver`.
//
//   const store = require('./sheetstore').create({ SHEETS_DIR, SHEET_RE, snapshots, deliver, onOpen, afterChange })
//     deliver(s, update, origin)   called first for every change of a sheet's Y.Doc: send it to the connections (main.js)
//     onOpen(s)                    called once when a sheet is opened (main.js: listens to its presence)
//     afterChange(name, doc)       called last for every change (main.js: server/guestfiles.js onDocUpdate)
//   store.sheets                   Map name -> sheet {name, doc, awareness, conns, notice, ...}
//   store.canonSheet(name)  store.getSheet(name)  store.saveAll()  store.notes (for server/sheets.js)
//
// The saved form of a sheet (what is written / how it is read back) is server/sheetdata.js; this file decides when and where.
'use strict';

const fs = require('fs');
const path = require('path');
const Y = require('yjs');
const awarenessProtocol = require('y-protocols/awareness');
const sheetData = require('./sheetdata');
const { stamp } = require('./snapshots');

const SAVE_DEBOUNCE_MS = 200;
const MASS_DELETE_MIN = 5;   // a change removing at least this many boxes AND at least half of them (or all) is snapshotted first
const MAX_PENDING = 100000;  // updates kept since the last save (for the snapshot before a big delete)

function create(env) {
  const { SHEETS_DIR, SHEET_RE, snapshots } = env;
  const deliver = env.deliver || (() => {});
  const onOpen = env.onOpen || (() => {});
  const afterChange = env.afterChange || (() => {});
  const RETRY_MS = env.retryMs && env.retryMs.length ? env.retryMs : [1000, 2000, 5000, 10000, 30000];
  const sheets = new Map(); // name -> Sheet
  let totalChanges = 0; // changes received since start, every sheet

  function sheetFile(name) { return path.join(SHEETS_DIR, name + '.yjs'); }

  // Sheet ids are case-insensitive (C-05): Windows file names are, so /s/default and /s/Default must be ONE Y.Doc, not two documents
  // fighting over default.yjs. The canonical spelling is the one that already exists (an open sheet, else a file on disk), else as given
  // (the same rule as 新規シート, which keeps the typed case but refuses a case-insensitive duplicate: server/sheets.js).
  function canonSheet(name) {
    if (sheets.has(name)) return name;
    const lower = String(name).toLowerCase();
    for (const k of sheets.keys()) if (k.toLowerCase() === lower) return k;
    let names = [];
    try { names = fs.readdirSync(SHEETS_DIR); } catch (e) { /* no directory yet */ }
    for (const f of names) {
      if (!f.endsWith('.yjs')) continue;
      const id = f.slice(0, -4);
      if (SHEET_RE.test(id) && id.toLowerCase() === lower) return id;
    }
    return name;
  }

  // ---------------------------------------------------------------- read / keep aside (the file side)

  // a file that cannot be read is NEVER opened as an empty sheet that the first edit would save over (C-04): it is moved aside to
  // <id>.corrupt-<time>.yjs (not a sheet name, so not listed) and the host page is told where it is. If it cannot even be moved,
  // the sheet is not saved at all this session (noSave) - the original stays untouched either way.
  // copy: the file could be read except for parts that cannot be placed (kind 'incomplete'): the sheet opens with what was read, and
  // the original is copied (not moved) to the same kind of name first, so those bytes are kept before anything is written over them.
  function keepCorruptAside(name, file, err, copy) {
    const base = name + '.corrupt-' + stamp(new Date()).replace(/-\d{3}$/, '');
    let keptAs = base + '.yjs';
    for (let i = 2; fs.existsSync(path.join(SHEETS_DIR, keptAs)); i++) keptAs = base + '-' + i + '.yjs'; // never replace an earlier kept file
    const notice = { kind: copy ? 'incomplete' : 'corrupt', at: Date.now(), error: String(err && err.message || err), keptAs, file: path.join(SHEETS_DIR, keptAs), noSave: false };
    try {
      if (copy) fs.copyFileSync(file, notice.file, fs.constants.COPYFILE_EXCL);
      else fs.renameSync(file, notice.file);
    } catch (e) {
      console.error('could not ' + (copy ? 'copy ' : 'move ') + file + ' aside: ' + e.message + ' (this sheet will not be saved this session)');
      notice.keptAs = name + '.yjs'; notice.file = file; notice.noSave = true;
    }
    console.error((copy ? 'loaded only part of ' : 'failed to load ') + file + ': ' + notice.error + ' -> kept as ' + notice.file);
    return notice;
  }

  // the sheet's file as a Y.Doc: {doc, loaded (the bytes as opened, for the 'open' snapshot), notice}; doc null = start empty
  function readSheet(name) {
    let doc = null;
    const file = sheetFile(name);
    let notice = null, loaded = null;
    if (fs.existsSync(file)) {
      try {
        loaded = fs.readFileSync(file);
        const r = sheetData.read(loaded);
        doc = r.doc;
        if (r.incomplete) { // written by an older version: open what was read, keep the original, and write the readable form now
          notice = keepCorruptAside(name, file, new Error('some parts could not be placed (their earlier parts are not in the file)'), true);
          loaded = sheetData.encode(doc);
          if (!notice.noSave) {
            try { fs.writeFileSync(file + '.tmp', loaded); fs.renameSync(file + '.tmp', file); }
            catch (e) { console.error('failed to save ' + file + ': ' + e.message); }
          }
        }
      } catch (e) {
        doc = null; loaded = null; // nothing half-read survives
        notice = keepCorruptAside(name, file, e);
      }
    }
    return { doc, loaded, notice };
  }

  // ---------------------------------------------------------------- open

  function getSheet(name) {
    name = canonSheet(name);
    let s = sheets.get(name);
    if (s) return s;
    const r = readSheet(name);
    const doc = r.doc || new Y.Doc();
    const notice = r.notice, loaded = r.loaded;
    const awareness = new awarenessProtocol.Awareness(doc);
    awareness.setLocalState(null); // the server is not a user
    const ynodes = doc.getMap('nodes');
    s = { name, doc, awareness, conns: new Map(), saveTimer: null, dirty: false, notice, noSave: !!(notice && notice.noSave),
          pending: [], nodeKeys: new Set(ynodes.keys()), massDelete: 0,
          changes: 0, savedChanges: 0, saveFail: null, retryTimer: null };
    sheets.set(name, s);
    if (loaded && ynodes.size > 0 && snapshots.due(name)) snapshots.take(name, 'open', loaded, ynodes.size); // the state as it was opened

    // a change that removes most of the boxes (「クリア」, a big delete, by anyone - a guest too): note it here, the snapshot of the state
    // BEFORE it is written in the 'update' handler below (Yjs emits 'update' after 'afterTransaction')
    doc.on('afterTransaction', (tr) => {
      const keys = tr.changed.get(ynodes);
      if (!keys) return;
      const before = s.nodeKeys.size;
      let removed = 0;
      for (const k of keys) {
        if (k == null) continue;
        if (ynodes.has(k)) s.nodeKeys.add(k);
        else if (s.nodeKeys.delete(k)) removed++;
      }
      if (removed > 0 && (s.nodeKeys.size === 0 || (removed >= MASS_DELETE_MIN && removed * 2 >= before))) s.massDelete = before;
    });

    // every change: first sent to everyone (main.js), then the snapshot before a big delete, then the save is scheduled
    doc.on('update', (update, origin) => {
      deliver(s, update, origin);
      noteChange(s, update);
    });
    onOpen(s);
    return s;
  }

  // the store's part of a change: snapshot before a big delete -> remember it since the last save -> schedule the save
  function noteChange(s, update) {
    s.changes++; totalChanges++;
    if (s.massDelete) { const n = s.massDelete; s.massDelete = 0; snapshotBefore(s, n); }
    if (s.pending) { s.pending.push(update); if (s.pending.length > MAX_PENDING) s.pending = null; } // null: lost track (saves keep failing)
    scheduleSave(s);
    afterChange(s.name, s.doc); // a guest file uploaded without a name is saved to Downloads once its node is here (guestfiles.js)
  }

  // ---------------------------------------------------------------- save

  function scheduleSave(s) {
    s.dirty = true;
    if (s.saveTimer) return;
    s.saveTimer = setTimeout(() => { s.saveTimer = null; saveSheet(s); }, SAVE_DEBOUNCE_MS);
  }

  // A save that fails (the file held by another program, the disk full, the drive gone) is tried again by itself after RETRY_MS[i]
  // (the last interval repeats) - on its own timer, so new changes are still saved as soon as usual. While it fails the sheet is
  // listed in saveState().failing (main.js puts it in the host page's /api/ping; web/js/snapshots.js shows it) - review S-04.
  function saveSheet(s) {
    if (!s.dirty) return;
    if (s.noSave) return; // its file could not be read nor moved aside (C-04): never overwrite it
    s.dirty = false;
    const file = sheetFile(s.name), tmp = file + '.tmp' + process.pid;
    const seq = s.changes;
    let state;
    try {
      state = sheetData.encode(s.doc);
      fs.writeFileSync(tmp, state);
      fs.renameSync(tmp, file);
    } catch (e) {
      s.dirty = true;
      try { fs.rmSync(tmp, { force: true }); } catch (e2) { /* ignore */ }
      const f = s.saveFail || (s.saveFail = { failures: 0, since: Date.now(), error: '' });
      f.failures++; f.error = String(e && e.message || e); f.at = Date.now();
      console.error('failed to save ' + file + ': ' + f.error + ' (failed ' + f.failures + ' time(s); trying again)');
      if (!s.retryTimer) {
        const wait = RETRY_MS[Math.min(f.failures - 1, RETRY_MS.length - 1)];
        s.retryTimer = setTimeout(() => { s.retryTimer = null; saveSheet(s); }, wait);
      }
      return;
    }
    if (s.saveFail) { console.log('saved ' + file + ' after ' + s.saveFail.failures + ' failed attempt(s)'); s.saveFail = null; }
    if (s.retryTimer) { clearTimeout(s.retryTimer); s.retryTimer = null; }
    s.savedChanges = seq;
    s.pending = []; // the file now holds everything up to here
    const n = s.doc.getMap('nodes').size;
    if (n > 0 && snapshots.due(s.name)) snapshots.take(s.name, 'auto', state, n); // an empty sheet is not worth a routine snapshot
  }

  function saveAll() {
    for (const s of sheets.values()) {
      if (s.saveTimer) { clearTimeout(s.saveTimer); s.saveTimer = null; }
      if (s.retryTimer) { clearTimeout(s.retryTimer); s.retryTimer = null; }
      saveSheet(s);
    }
  }

  // for the host page (/api/ping): changes received since start (every sheet), sheets with changes not on disk yet, and the
  // sheets whose saves are failing. A sheet that is never saved (its file could not be read nor moved aside) is not "unsaved".
  function saveState() {
    let unsaved = 0;
    const failing = [];
    for (const s of sheets.values()) {
      if (s.noSave) continue;
      if (s.dirty || s.saveTimer || s.savedChanges !== s.changes) unsaved++;
      if (s.saveFail) failing.push({ sheet: s.name, failures: s.saveFail.failures, since: s.saveFail.since, error: s.saveFail.error });
    }
    return { changes: totalChanges, unsaved, failing };
  }

  // The state just BEFORE the change being applied: the file (last save) + the updates received since then, without the current one.
  function snapshotBefore(s, nodesBefore) {
    try {
      const parts = [];
      if (fs.existsSync(sheetFile(s.name)) && !s.noSave) parts.push(fs.readFileSync(sheetFile(s.name)));
      if (!s.pending) { console.error('no snapshot before the big delete in ' + s.name + ' (changes since the last save are unknown)'); return; }
      for (const u of s.pending) parts.push(u);
      if (!parts.length) return;
      const pre = parts.length === 1 ? parts[0] : Y.mergeUpdates(parts.map((x) => new Uint8Array(x)));
      const check = new Y.Doc(); Y.applyUpdate(check, pre);
      const n = check.getMap('nodes').size; check.destroy();
      if (n !== nodesBefore) console.error('snapshot before the big delete in ' + s.name + ': ' + n + ' boxes, expected ' + nodesBefore);
      const name = snapshots.take(s.name, 'clear', pre, n);
      if (name) console.log('snapshot before a big delete in ' + s.name + ': ' + name);
    } catch (e) { console.error('failed to snapshot ' + s.name + ' before a big delete: ' + e.message); }
  }

  // ---------------------------------------------------------------- host page API (server/sheets.js): snapshots + the notice

  function sheetState(id) {
    const s = sheets.get(id);
    if (s) return { state: sheetData.encode(s.doc), nodes: s.doc.getMap('nodes').size };
    try {
      const buf = fs.readFileSync(sheetFile(id));
      const d = new Y.Doc(); Y.applyUpdate(d, buf); const n = d.getMap('nodes').size; d.destroy();
      return { state: buf, nodes: n };
    } catch (e) { return null; }
  }
  const notes = {
    notice: (id) => { const s = sheets.get(id); return s && s.notice ? { kind: s.notice.kind, at: s.notice.at, keptAs: s.notice.keptAs, file: s.notice.file, noSave: s.notice.noSave, error: s.notice.error } : null; },
    dismiss: (id) => { const s = sheets.get(id); if (s) s.notice = null; },
    takeNow: (id, reason) => { const st = sheetState(id); return st ? snapshots.take(id, reason, st.state, st.nodes) : null; }
  };

  return { sheets, canonSheet, getSheet, saveSheet, saveAll, saveState, sheetFile, notes };
}

module.exports = { create, SAVE_DEBOUNCE_MS };
