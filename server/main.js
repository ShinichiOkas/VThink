// VThink local host server (stage 2).
//
//   node server/main.js [sheet] [--port 5170] [--data-dir <dir>] [--no-open]
//
// - Serves web/ over http://127.0.0.1:<port>. One URL = one sheet: /s/<sheetName>.
// - Real-time sync with Yjs over WebSocket at /ws/<sheetName> (y-websocket protocol:
//   sync + awareness). Presence and locks live in awareness only (never persisted).
// - The host owns the drawing: each sheet is saved to <data-dir>/sheets/<name>.yjs
//   (a Yjs state update), shortly after every change.
// - Binds 127.0.0.1 only. A LAN listener exists only while the host shares (server/share.js, stage 6).
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { WebSocketServer } = require('ws');
const Y = require('yjs');
const syncProtocol = require('y-protocols/sync');
const awarenessProtocol = require('y-protocols/awareness');
const encoding = require('lib0/encoding');
const decoding = require('lib0/decoding');

const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const SHEET_RE = /^[A-Za-z0-9_-]{1,64}$/;

// ---------- args ----------
function parseArgs(argv) {
  const o = { port: 5170, dataDir: path.join(ROOT, 'data'), open: true, sheet: 'default', host: '127.0.0.1' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port') o.port = parseInt(argv[++i], 10);
    else if (a === '--data-dir') o.dataDir = path.resolve(argv[++i]);
    else if (a === '--no-open') o.open = false;
    else if (a === '--share-bind') o.shareBind = argv[++i];        // test: put the share listener on this address (e.g. 127.0.0.1)
    else if (a === '--share-grace-ms') o.shareGraceMs = parseInt(argv[++i], 10); // test: how long the host may be gone before sharing ends
    else if (a === '--share-watch-ms') o.shareWatchMs = parseInt(argv[++i], 10);
    else if (a === '--share-live-ms') o.shareLiveMs = parseInt(argv[++i], 10);
    else if (a === '--share-test') o.shareTest = true;             // test: enables /api/share/_sim (fake IP change)
    else if (a === '--no-office') o.noOffice = true;               // test / host choice: never use Microsoft Office for thumbnails
    else if (a === '--snapshot-ms') o.snapshotMs = parseInt(argv[++i], 10); // test: how often a sheet being edited is snapshotted (default 5 min)
    else if (a === '--help' || a === '-h') o.help = true;
    else if (!a.startsWith('--')) o.sheet = a;
    else { console.error('unknown option: ' + a); process.exit(2); }
  }
  if (!Number.isInteger(o.port) || o.port < 0 || o.port > 65535) { console.error('bad --port'); process.exit(2); }
  if (!SHEET_RE.test(o.sheet)) { console.error('bad sheet name (use A-Z a-z 0-9 _ -): ' + o.sheet); process.exit(2); }
  return o;
}
const opts = parseArgs(process.argv.slice(2));
if (opts.help) {
  console.log('usage: node server/main.js [sheet] [--port 5170] [--data-dir <dir>] [--no-open]');
  process.exit(0);
}
const SHEETS_DIR = path.join(opts.dataDir, 'sheets');
fs.mkdirSync(SHEETS_DIR, { recursive: true });
const blobs = require('./blobs'); // images / attachments: <sheet>.blobs/<sha256>
const handleBlob = blobs.create(SHEETS_DIR, SHEET_RE);
const guestFiles = require('./guestfiles').create({ dataDir: opts.dataDir, sheetsDir: SHEETS_DIR, sheetRe: SHEET_RE }); // files a guest added: who added a blob, a copy in the host's Downloads (MOTW)
const handleBlobHost = (req, res, p, url) => handleBlob(req, res, p, url, (sheet, hash, name) => guestFiles.noteUpload(sheet, hash, 'host', name));
const handleBlobGuest = (req, res, p, url) => handleBlob(req, res, p, url, (sheet, hash, name) => guestFiles.noteUpload(sheet, hash, 'guest', name)); // the invitation listener: decided by the listener, not by the client
const thumbs = require('./thumbs').create({ dataDir: opts.dataDir, sheetsDir: SHEETS_DIR, sheetRe: SHEET_RE, root: ROOT, noOffice: opts.noOffice, officeAllowed: guestFiles.officeAllowed }); // Office thumbnails (/thumb/<hash>); never for a guest file unless the host allows it
const links = require('./linkthumb').create({ dataDir: opts.dataDir, sheetRe: SHEET_RE }); // link nodes: page title + picture (/api/link, /linkthumb/<hash>.png)
const handleThumb = (req, res, p, url) => thumbs.handle(req, res, p, url, false); // the invitation listener gets /thumb only
const handleLink = (req, res, p, url) => links.handle(req, res, p, url, false);   // ... and /api/link + /linkthumb (a guest never gets private addresses)
const buildInfo = require('./buildinfo').create(ROOT); // version badge / stale detection

// ---------- client bundle (Yjs + y-websocket provider), built in memory at start ----------
function buildVendorBundle() {
  const esbuild = require('esbuild');
  const r = esbuild.buildSync({
    entryPoints: [path.join(__dirname, 'vendor-entry.js')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2019'],
    write: false,
    minify: true,
    absWorkingDir: ROOT,
    logLevel: 'silent'
  });
  return Buffer.from(r.outputFiles[0].contents);
}
const VENDOR_JS = buildVendorBundle();

// ---------- sheets (Y.Doc + awareness per sheet) ----------
const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const SAVE_DEBOUNCE_MS = 200;
const MASS_DELETE_MIN = 5;   // a change removing at least this many boxes AND at least half of them (or all) is snapshotted first
const MAX_PENDING = 100000;  // updates kept since the last save (for the snapshot before a big delete)
const snapshots = require('./snapshots').create({ SHEETS_DIR, SHEET_RE, intervalMs: opts.snapshotMs });
snapshots.stamp = require('./snapshots').stamp;

const sheetData = require('./sheetdata'); // a sheet's saved form: write / read
const sheets = new Map(); // name -> Sheet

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

// a file that cannot be read is NEVER opened as an empty sheet that the first edit would save over (C-04): it is moved aside to
// <id>.corrupt-<time>.yjs (not a sheet name, so not listed) and the host page is told where it is. If it cannot even be moved,
// the sheet is not saved at all this session (noSave) - the original stays untouched either way.
// copy: the file could be read except for parts that cannot be placed (kind 'incomplete'): the sheet opens with what was read, and
// the original is copied (not moved) to the same kind of name first, so those bytes are kept before anything is written over them.
function keepCorruptAside(name, file, err, copy) {
  const base = name + '.corrupt-' + snapshots.stamp(new Date()).replace(/-\d{3}$/, '');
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

function getSheet(name) {
  name = canonSheet(name);
  let s = sheets.get(name);
  if (s) return s;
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
  if (!doc) doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null); // the server is not a user
  const ynodes = doc.getMap('nodes');
  s = { name, doc, awareness, conns: new Map(), saveTimer: null, dirty: false, notice, noSave: !!(notice && notice.noSave),
        pending: [], nodeKeys: new Set(ynodes.keys()), massDelete: 0 };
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

  doc.on('update', (update, origin) => {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_SYNC);
    syncProtocol.writeUpdate(enc, update);
    const msg = encoding.toUint8Array(enc);
    for (const ws of s.conns.keys()) send(s, ws, msg);
    if (s.massDelete) { const n = s.massDelete; s.massDelete = 0; snapshotBefore(s, n); }
    if (s.pending) { s.pending.push(update); if (s.pending.length > MAX_PENDING) s.pending = null; } // null: lost track (saves keep failing)
    scheduleSave(s);
    guestFiles.onDocUpdate(name, doc); // a guest file uploaded without a name is saved to Downloads once its node is here
  });

  awareness.on('update', ({ added, updated, removed }, origin) => {
    const changed = added.concat(updated, removed);
    if (origin && s.conns.has(origin)) {
      // a presence belongs to the connection it last came over: after a reconnect the server may still hold the old connection,
      // and the same id then arrives as 'updated' on the new one (C-11). It moves, so closing either connection does the right thing.
      const ids = s.conns.get(origin);
      for (const id of added.concat(updated)) {
        if (ids.has(id)) continue;
        for (const other of s.conns.values()) other.delete(id);
        ids.add(id);
      }
      for (const id of removed) ids.delete(id);
    }
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_AWARENESS);
    encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(awareness, changed));
    const msg = encoding.toUint8Array(enc);
    for (const ws of s.conns.keys()) send(s, ws, msg);
  });
  return s;
}

function scheduleSave(s) {
  s.dirty = true;
  if (s.saveTimer) return;
  s.saveTimer = setTimeout(() => { s.saveTimer = null; saveSheet(s); }, SAVE_DEBOUNCE_MS);
}

function saveSheet(s) {
  if (!s.dirty) return;
  if (s.noSave) return; // its file could not be read nor moved aside (C-04): never overwrite it
  s.dirty = false;
  const file = sheetFile(s.name), tmp = file + '.tmp';
  let state;
  try {
    state = sheetData.encode(s.doc);
    fs.writeFileSync(tmp, state);
    fs.renameSync(tmp, file);
  } catch (e) {
    s.dirty = true;
    console.error('failed to save ' + file + ': ' + e.message);
    return;
  }
  s.pending = []; // the file now holds everything up to here
  const n = s.doc.getMap('nodes').size;
  if (n > 0 && snapshots.due(s.name)) snapshots.take(s.name, 'auto', state, n); // an empty sheet is not worth a routine snapshot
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

// host page API (server/sheets.js): snapshots of a sheet + the notice about it
function sheetState(id) {
  const s = sheets.get(id);
  if (s) return { state: sheetData.encode(s.doc), nodes: s.doc.getMap('nodes').size };
  try {
    const buf = fs.readFileSync(sheetFile(id));
    const d = new Y.Doc(); Y.applyUpdate(d, buf); const n = d.getMap('nodes').size; d.destroy();
    return { state: buf, nodes: n };
  } catch (e) { return null; }
}
const sheetNotes = {
  notice: (id) => { const s = sheets.get(id); return s && s.notice ? { kind: s.notice.kind, at: s.notice.at, keptAs: s.notice.keptAs, file: s.notice.file, noSave: s.notice.noSave, error: s.notice.error } : null; },
  dismiss: (id) => { const s = sheets.get(id); if (s) s.notice = null; },
  takeNow: (id, reason) => { const st = sheetState(id); return st ? snapshots.take(id, reason, st.state, st.nodes) : null; }
};

function saveAll() {
  for (const s of sheets.values()) {
    if (s.saveTimer) { clearTimeout(s.saveTimer); s.saveTimer = null; }
    saveSheet(s);
  }
}

function send(s, ws, msg) {
  if (ws.readyState !== ws.OPEN) { closeConn(s, ws); return; }
  try { ws.send(msg, (err) => { if (err) closeConn(s, ws); }); }
  catch (e) { closeConn(s, ws); }
}

function closeConn(s, ws) {
  const ids = s.conns.get(ws);
  if (!ids) return;
  s.conns.delete(ws);
  // drop this connection's presence at once so its locks/cursor disappear for everyone
  awarenessProtocol.removeAwarenessStates(s.awareness, Array.from(ids), null);
  try { ws.close(); } catch (e) { /* ignore */ }
}

function onConnection(ws, sheetName) {
  const s = getSheet(sheetName);
  ws.binaryType = 'arraybuffer';
  s.conns.set(ws, new Set());

  ws.on('message', (data) => {
    // only an open connection that is still in the table is read: one being closed (kicked, link re-issued, share over) is not,
    // even while the other end has not answered the close yet (S-03)
    if (ws.readyState !== ws.OPEN || !s.conns.has(ws)) return;
    try {
      const buf = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      const dec = decoding.createDecoder(buf);
      const enc = encoding.createEncoder();
      const type = decoding.readVarUint(dec);
      if (type === MSG_SYNC) {
        encoding.writeVarUint(enc, MSG_SYNC);
        syncProtocol.readSyncMessage(dec, enc, s.doc, ws);
        if (encoding.length(enc) > 1) send(s, ws, encoding.toUint8Array(enc));
      } else if (type === MSG_AWARENESS) {
        awarenessProtocol.applyAwarenessUpdate(s.awareness, decoding.readVarUint8Array(dec), ws);
      }
    } catch (e) {
      console.error('bad message: ' + e.message);
    }
  });
  ws.on('close', () => closeConn(s, ws));
  ws.on('error', () => closeConn(s, ws));

  // sync step 1 + current presence
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, MSG_SYNC);
  syncProtocol.writeSyncStep1(enc, s.doc);
  send(s, ws, encoding.toUint8Array(enc));
  const states = s.awareness.getStates();
  if (states.size > 0) {
    const e2 = encoding.createEncoder();
    encoding.writeVarUint(e2, MSG_AWARENESS);
    encoding.writeVarUint8Array(e2, awarenessProtocol.encodeAwarenessUpdate(s.awareness, Array.from(states.keys())));
    send(s, ws, encoding.toUint8Array(e2));
  }
}

// ---------- HTTP ----------
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8'
};

function sendFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

// ---------- stage 6: temporary LAN sharing (the extra listener lives in share.js) ----------
function pingBody() {
  return { app: 'vthink', version: 2, maxBlobBytes: blobs.MAX_BYTES, thumbs: thumbs.caps(), links: links.caps(), build: buildInfo.get(), bootCodeTime: buildInfo.bootCodeTime };
}
function whoOf(sheetName, wsSet) {
  const s = sheets.get(sheetName);
  if (!s) return {};
  for (const ws of wsSet) {
    const ids = s.conns.get(ws);
    if (!ids) continue;
    for (const id of ids) { const st = s.awareness.getStates().get(id); if (st && st.user) return { name: st.user.name, color: st.user.color }; }
  }
  return {};
}
const share = require('./share').create({ opts, SHEET_RE, canonSheet, WEB, TYPES, VENDOR_JS, handleBlob: handleBlobGuest, handleThumb, handleLink, sendFile, pingBody, whoOf, onConnection });

const sheetsApi = require('./sheets').create({ SHEETS_DIR, SHEET_RE, sheets, canonSheet, snapshots, sheetNotes, controlToken: () => share.controlToken,
  onBlobsCopied: (sheet, hashes) => guestFiles.noteCopied(sheet, hashes, sheets.has(sheet) ? sheets.get(sheet).doc : null) }); // host page only: list / create sheets (a sheet copy saves a guest's files to Downloads too)

// A request can never stop the server: a malformed URL is a 400, any other failure answers that request with a 500 (C-01 / B-02:
// a guest-written attachment hash like "%E0%A4%A" made the host page ask for /blob/%E0%A4%A and decodeURIComponent threw).
const server = http.createServer((req, res) => {
  try { handleHttp(req, res); }
  catch (e) {
    console.error('request failed: ' + (e && e.stack || e));
    try { if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end(); } catch (e2) { /* ignore */ }
  }
});
function handleHttp(req, res) {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (e) { res.writeHead(400); res.end(); return; }
  if (!share.loopbackHostOk(req)) { res.writeHead(403, { 'Content-Type': 'text/plain' }); res.end('forbidden host'); return; } // DNS rebinding / cross-site
  let p;
  try { p = decodeURIComponent(url.pathname); } catch (e) { res.writeHead(400, { 'Content-Type': 'text/plain' }); res.end('bad url'); return; }
  // "?sheet=" (attachments, thumbnails, link pictures) names the sheet in its canonical case (C-05)
  const qs = url.searchParams.get('sheet');
  if (qs && SHEET_RE.test(qs)) { const c = canonSheet(qs); if (c !== qs) url.searchParams.set('sheet', c); }
  if (share.handleControl(req, res, p)) return;
  if (sheetsApi.handle(req, res, p)) return;
  if (handleBlobHost(req, res, p, url)) return;
  if (guestFiles.handle(req, res, p)) return; // host page only: /api/blob-origin/*
  if (thumbs.handle(req, res, p, url, true)) return;
  if (links.handle(req, res, p, url, true)) return;
  if (p === '/') { res.writeHead(302, { Location: '/s/' + opts.sheet }); res.end(); return; }
  if (p === '/api/ping') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(Object.assign(pingBody(), { hostPage: true })));
    return;
  }
  if (p === '/vendor/yjs.js') {
    res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-cache' });
    res.end(VENDOR_JS);
    return;
  }
  const m = /^\/s\/([^/]+)\/?$/.exec(p);
  if (m) {
    if (!SHEET_RE.test(m[1])) { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('bad sheet name (use A-Z a-z 0-9 _ -)'); return; }
    const c = canonSheet(m[1]);
    if (c !== m[1]) { res.writeHead(302, { Location: '/s/' + c + url.search, 'Cache-Control': 'no-store' }); res.end(); return; } // /s/Default -> /s/default (C-05)
    sendFile(res, path.join(WEB, 'index.html'));
    return;
  }
  const file = path.normalize(path.join(WEB, p));
  if (!file.startsWith(WEB + path.sep)) { res.writeHead(403); res.end(); return; }
  sendFile(res, file);
}

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const m = /^\/ws\/([^/?]+)/.exec(req.url || '');
  if (!m || !SHEET_RE.test(m[1]) || !share.loopbackHostOk(req)) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => { share.noteHostWs(ws); onConnection(ws, canonSheet(m[1]), { kind: 'host' }); });
});

function openBrowser(url) {
  if (!opts.open) return;
  try {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
    else if (process.platform === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  } catch (e) { console.error('could not open the browser: ' + e.message); }
}

// If a VThink host already runs on this port, just open the browser there.
function probeExisting(cb) {
  const req = http.get({ host: '127.0.0.1', port: opts.port, path: '/api/ping', timeout: 1500 }, (res) => {
    let body = '';
    res.on('data', (c) => { body += c; });
    res.on('end', () => { try { cb(JSON.parse(body).app === 'vthink'); } catch (e) { cb(false); } });
  });
  req.on('error', () => cb(false));
  req.on('timeout', () => { req.destroy(); cb(false); });
}

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    probeExisting((isVThink) => {
      const url = 'http://localhost:' + opts.port + '/s/' + opts.sheet;
      if (isVThink) {
        console.log('VThink is already running on port ' + opts.port + '. Opening ' + url);
        openBrowser(url);
        process.exit(0);
      }
      console.error('port ' + opts.port + ' is in use by another program. Try --port <n>.');
      process.exit(1);
    });
    return;
  }
  console.error(e);
  process.exit(1);
});

server.listen(opts.port, opts.host, () => {
  const port = server.address().port;
  const url = 'http://localhost:' + port + '/s/' + opts.sheet;
  console.log('VThink host server');
  console.log('  build: ' + buildInfo.line());
  console.log('  open:  ' + url);
  console.log('  data:  ' + SHEETS_DIR);
  console.log('  (only this PC can connect; press Ctrl+C to stop)');
  console.log('LISTENING ' + port);
  openBrowser(url);
});

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  share.stopAll();
  saveAll();
  for (const s of sheets.values()) for (const ws of s.conns.keys()) { try { ws.terminate(); } catch (e) { /* ignore */ } }
  server.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown);
process.on('exit', () => { if (!stopping) saveAll(); });
// last line of defence: an error nobody caught is written to the log and the sheets are saved; the host keeps serving
// (everyone on the shared drawing would otherwise be cut off, and the sheet that triggered it would crash it again on every open)
process.on('uncaughtException', (e) => {
  console.error('uncaught error (the server keeps running): ' + (e && e.stack || e));
  try { saveAll(); } catch (e2) { /* ignore */ }
});
