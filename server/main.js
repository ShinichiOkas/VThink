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
const datalock = require('./datalock'); // one server per data folder (<data-dir>/vthink.lock)
const BOOT = require('crypto').randomBytes(8).toString('hex'); // this start of the server (host page /api/ping `boot`, the data folder lock)
let dataLock = null;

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

// ---------- sheets (Y.Doc + awareness per sheet: server/sheetstore.js; the connections are here) ----------
const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const snapshots = require('./snapshots').create({ SHEETS_DIR, SHEET_RE, intervalMs: opts.snapshotMs });
const store = require('./sheetstore').create({ SHEETS_DIR, SHEET_RE, snapshots, deliver: deliverUpdate, onOpen: watchPresence,
  afterChange: (name, doc) => guestFiles.onDocUpdate(name, doc) }); // a guest file uploaded without a name is saved to Downloads once its node is here
const sheets = store.sheets; // name -> Sheet
const canonSheet = store.canonSheet;
const getSheet = store.getSheet;
const sheetNotes = store.notes; // host page API (server/sheets.js): snapshots of a sheet + the notice about it
const saveAll = store.saveAll;

// every change of a sheet: sent to everyone connected to it (the store then snapshots / schedules the save)
function deliverUpdate(s, update) {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, MSG_SYNC);
  syncProtocol.writeUpdate(enc, update);
  const msg = encoding.toUint8Array(enc);
  for (const ws of s.conns.keys()) send(s, ws, msg);
}

// presence (cursors, locks) of a sheet: which connection it came over, sent to everyone
function watchPresence(s) {
  const awareness = s.awareness;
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
    // host page only (the share listener answers pingBody() alone): which start of the server this is (boot), and the saves
    // (changes received since start, sheets not on disk yet, failing saves)
    res.end(JSON.stringify(Object.assign(pingBody(), { hostPage: true, boot: BOOT, save: store.saveState() })));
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

// the /api/ping answer of a server on this PC's port (null: no answer / not JSON)
function pingPort(port, timeoutMs, cb) {
  const req = http.get({ host: '127.0.0.1', port, path: '/api/ping', timeout: timeoutMs }, (res) => {
    let body = '';
    res.on('data', (c) => { body += c; });
    res.on('end', () => { try { cb(JSON.parse(body)); } catch (e) { cb(null); } });
  });
  req.on('error', () => cb(null));
  req.on('timeout', () => { req.destroy(); cb(null); });
}

// If a VThink host already runs on this port, just open the browser there.
function probeExisting(cb) { pingPort(opts.port, 1500, (p) => cb(!!(p && p.app === 'vthink'))); }

// One server per data folder (review S-11, server/datalock.js). When another VThink is using this data folder and answers on its
// port with the same boot token, its page is opened instead (like a second start on the same port). A holder that is gone, or that
// does not answer as that server (a reused process id), is taken over.
function takeDataLock(then) {
  const l = datalock.acquire(opts.dataDir, { port: opts.port, boot: BOOT });
  if (l.ok) { dataLock = l; then(); return; }
  const held = l.held || {};
  pingPort(held.port, 5000, (p) => {
    if (p && p.app === 'vthink' && p.boot && p.boot === held.boot) {
      const url = 'http://localhost:' + held.port + '/s/' + opts.sheet;
      console.log('VThink is already running with this data folder (' + opts.dataDir + ') on port ' + held.port + '. Opening ' + url);
      openBrowser(url);
      process.exit(0);
    }
    console.error('the data folder lock names process ' + held.pid + ' (port ' + held.port + '), which does not answer as VThink: taking it over');
    dataLock = datalock.acquire(opts.dataDir, { port: opts.port, boot: BOOT }, { force: true });
    then();
  });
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

takeDataLock(() => server.listen(opts.port, opts.host, () => {
  const port = server.address().port;
  if (dataLock) dataLock.update({ port });
  const url = 'http://localhost:' + port + '/s/' + opts.sheet;
  console.log('VThink host server');
  console.log('  build: ' + buildInfo.line());
  console.log('  open:  ' + url);
  console.log('  data:  ' + SHEETS_DIR);
  console.log('  (only this PC can connect; press Ctrl+C to stop)');
  console.log('LISTENING ' + port);
  openBrowser(url);
}));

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
process.on('exit', () => { if (!stopping) saveAll(); if (dataLock) dataLock.release(); });
// last line of defence: an error nobody caught is written to the log and the sheets are saved; the host keeps serving
// (everyone on the shared drawing would otherwise be cut off, and the sheet that triggered it would crash it again on every open)
process.on('uncaughtException', (e) => {
  console.error('uncaught error (the server keeps running): ' + (e && e.stack || e));
  try { saveAll(); } catch (e2) { /* ignore */ }
});
