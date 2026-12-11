// Sheet management for the HOST page (loopback listener only; the invitation listener never serves these paths).
//
//   GET  /api/sheets                          -> {sheets: [{id, title, mtime, size}]}  newest first
//   POST /api/sheets/create?title=<text>      header X-VT-Control: <control token>
//        body: empty = a new empty sheet; otherwise a Yjs update (the whole state of the new sheet; the page builds it from the
//        current sheet = "duplicate", or from the selected part = "save the selection as a new sheet").
//        -> {id, title}                     409 when a sheet with that title exists
//   POST /api/sheets/copy-blobs  {from, to, hashes: [sha256...]}   same header   -> {copied, missing}
//        copies those attachments (content-addressed files) from one sheet's blob store to another's, on the server; a guest's file
//        among them is also saved to the host's Downloads for the new sheet (env.onBlobsCopied -> server/guestfiles.js noteCopied)
//
// A sheet id is the URL / file name part (A-Z a-z 0-9 _ -, 1..64: SHEET_RE, unchanged). What the user types is the sheet's TITLE
// (any text): when it already is a valid, unused id it is the id too; otherwise the server derives an ASCII id from it and keeps the
// title in the side file data/sheets/<id>.meta.json. (The title is NOT in the Y.Doc: opening / importing a file never renames a sheet.)
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Y = require('yjs');
const sheetData = require('./sheetdata'); // a sheet's saved form

const HASH_RE = /^[0-9a-f]{64}$/;
const MAX_STATE_BYTES = 256 * 1024 * 1024;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i; // Windows device names are not usable as file names
const MAX_TITLE = 100;

function create(env) {
  const { SHEETS_DIR, SHEET_RE, sheets, controlToken } = env;
  const canon = env.canonSheet || ((id) => id); // case-insensitive ids (C-05)

  function json(res, code, obj) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  }
  function httpErr(status, message) { const e = new Error(message); e.status = status; return e; }
  function safeEq(a, b) {
    const x = Buffer.from(String(a)), y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
  }

  function metaFile(id) { return path.join(SHEETS_DIR, id + '.meta.json'); }
  function readTitle(id) {
    try {
      const m = JSON.parse(fs.readFileSync(metaFile(id), 'utf8'));
      if (m && typeof m.title === 'string' && m.title.trim()) return m.title;
    } catch (e) { /* no side file: the title is the id */ }
    return id;
  }
  function writeAtomic(file, data) {
    const tmp = file + '.tmp-' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  }

  // every sheet the host has: files on disk + sheets only in memory (opened, not saved yet)
  function list() {
    const out = new Map();
    let names = [];
    try { names = fs.readdirSync(SHEETS_DIR); } catch (e) { /* no directory yet */ }
    for (const f of names) {
      if (!f.endsWith('.yjs')) continue;
      const id = f.slice(0, -4);
      if (!SHEET_RE.test(id)) continue;
      let st = null;
      try { st = fs.statSync(path.join(SHEETS_DIR, f)); } catch (e) { continue; }
      out.set(id, { id, title: readTitle(id), mtime: st.mtimeMs, size: st.size });
    }
    for (const id of sheets.keys()) if (!out.has(id)) out.set(id, { id, title: readTitle(id), mtime: Date.now(), size: 0 });
    // one entry per sheet whatever the case (C-05: two spellings are one sheet; the open one / the first found wins)
    const seen = new Map();
    for (const [id, v] of out) { const k = id.toLowerCase(); if (!seen.has(k) || sheets.has(id)) seen.set(k, v); }
    return Array.from(seen.values()).sort((a, b) => b.mtime - a.mtime || (a.id < b.id ? -1 : 1));
  }

  function normTitle(t) { return String(t || '').normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  // the id for a new sheet from the typed title (ASCII only, unused, case-insensitively: Windows file names)
  function idFor(title, taken) {
    let slug = title.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 56);
    if (slug && RESERVED.test(slug)) slug = 'sheet-' + slug;
    if (!slug || !SHEET_RE.test(slug)) {
      const d = new Date();
      slug = 'sheet-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
    }
    let id = slug, n = 2;
    while (taken.has(id.toLowerCase())) id = slug + '-' + (n++);
    return id;
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0, over = false;
      req.on('data', (c) => { size += c.length; if (size > MAX_STATE_BYTES) { over = true; return; } chunks.push(c); });
      req.on('end', () => over ? reject(httpErr(413, 'too large')) : resolve(Buffer.concat(chunks)));
      req.on('error', () => reject(httpErr(400, 'upload aborted')));
    });
  }

  // the files are copied off the event loop, one after another (a sheet with many large attachments never holds the server:
  // sync, sharing and every other sheet go on meanwhile - review F-8)
  async function copyBlobs(fromId, hashes, toId) {
    const src = path.join(SHEETS_DIR, fromId + '.blobs'), dst = path.join(SHEETS_DIR, toId + '.blobs');
    let names;
    try { names = (await fs.promises.readdir(src)).filter((n) => HASH_RE.test(n)); } catch (e) { names = []; }
    const have = new Set(names);
    const want = hashes === 'all' ? names : hashes;
    let copied = 0, missing = 0;
    const done = [];
    if (want.length) await fs.promises.mkdir(dst, { recursive: true });
    for (const h of want) {
      if (!have.has(h)) { missing++; continue; }
      try { await fs.promises.copyFile(path.join(src, h), path.join(dst, h)); copied++; done.push(h); } catch (e) { missing++; }
    }
    return { copied, missing, hashes: done };
  }

  async function createSheet(req, url) {
    const title = normTitle(url.searchParams.get('title'));
    if (!title) throw httpErr(400, 'title required');
    const body = await readBody(req);
    const all = list();
    const taken = new Set(all.map((s) => s.id.toLowerCase()));
    if (all.some((s) => normTitle(s.title).toLowerCase() === title.toLowerCase())) throw httpErr(409, 'a sheet with this name exists');
    const id = SHEET_RE.test(title) && !RESERVED.test(title) && !taken.has(title.toLowerCase()) ? title : idFor(title, taken);
    let state;
    if (body.length) {
      try { state = sheetData.normalise(new Uint8Array(body)); } // normalised: what the server itself would have written
      catch (e) { throw httpErr(400, 'bad sheet data'); }
    } else {
      const doc = new Y.Doc(); state = Y.encodeStateAsUpdate(doc); doc.destroy();
    }
    fs.mkdirSync(SHEETS_DIR, { recursive: true });
    const file = path.join(SHEETS_DIR, id + '.yjs');
    if (fs.existsSync(file)) throw httpErr(409, 'a sheet with this id exists');
    if (title !== id) writeAtomic(metaFile(id), JSON.stringify({ title }));
    writeAtomic(file, Buffer.from(state)); // the sheet appears in the list only now, complete
    return { id, title };
  }

  // POST /api/sheets/copy-blobs  {from, to, hashes: [sha256...]}  -> {copied, missing}: the pictures / files a copied sheet needs
  async function copyBlobsApi(req) {
    const body = await readBody(req);
    let b;
    try { b = JSON.parse(body.toString('utf8')); } catch (e) { throw httpErr(400, 'bad json'); }
    if (!b || !SHEET_RE.test(String(b.from)) || !SHEET_RE.test(String(b.to)) || !Array.isArray(b.hashes)) throw httpErr(400, 'bad request');
    b.from = canon(String(b.from)); b.to = canon(String(b.to));
    if (!fs.existsSync(path.join(SHEETS_DIR, b.to + '.yjs'))) throw httpErr(404, 'no such sheet');
    const r = await copyBlobs(b.from, b.hashes.filter((h) => typeof h === 'string' && HASH_RE.test(h)), b.to);
    // nothing was uploaded: a GUEST's file among them is saved to the host's Downloads for the new sheet here (server/guestfiles.js
    // noteCopied, B §1.13). Saving a copy there never fails the sheet copy itself.
    if (env.onBlobsCopied && r.hashes.length) { try { env.onBlobsCopied(b.to, r.hashes); } catch (e) { console.error('copy-blobs: ' + e.message); } }
    return { copied: r.copied, missing: r.missing };
  }

  // returns true when the request was for /api/sheets*
  function handle(req, res, p) {
    if (p !== '/api/sheets' && !p.startsWith('/api/sheets/')) return false;
    const sfs = req.headers['sec-fetch-site'];
    if (sfs && sfs !== 'same-origin' && sfs !== 'none') { json(res, 403, { error: 'same-origin only' }); return true; }
    if (req.method === 'GET' && p === '/api/sheets') { json(res, 200, { sheets: list() }); return true; }
    const SNAP = SNAP_ROUTES[req.method + ' ' + p];
    if (!SNAP && (req.method !== 'POST' || (p !== '/api/sheets/create' && p !== '/api/sheets/copy-blobs'))) { json(res, 404, { error: 'not found' }); return true; }
    const tok = req.headers['x-vt-control'];
    if (!tok || !safeEq(tok, controlToken())) { req.resume(); json(res, 403, { error: 'control token required' }); return true; }
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (e) { json(res, 400, { error: 'bad url' }); return true; }
    if (SNAP) { req.resume(); SNAP(req, res, url); return true; }
    (p === '/api/sheets/create' ? createSheet(req, url) : copyBlobsApi(req)).then((r) => json(res, 200, r), (e) => json(res, e.status || 500, { error: e.message }));
    return true;
  }

  // ---------------------------------------------------------------- snapshots ("控え", C-02) and the notice about a sheet (C-04)
  //   GET  /api/sheets/snapshots?id=<id>                  -> {id, snapshots: [{name, at, reason, nodes, size}], notice}
  //   GET  /api/sheets/snapshot?id=<id>&name=<name>       -> the snapshot's bytes (a whole Yjs state)
  //   POST /api/sheets/snapshots/take?id=<id>[&reason=replace] -> {name}   (reason 'restore': right before the host restores one;
  //                                                        'replace': right before the host opens a file in place of the drawing)
  //   POST /api/sheets/notice/dismiss?id=<id>             -> {ok}
  // All need the control token (the host page only; the invitation listener has no route to /api/sheets*).
  function sheetId(url) {
    const raw = String(url.searchParams.get('id') || '');
    return SHEET_RE.test(raw) ? canon(raw) : null;
  }
  const SNAP_ROUTES = {
    'GET /api/sheets/snapshots': (req, res, url) => {
      const id = sheetId(url);
      if (!id || !env.snapshots) { json(res, 400, { error: 'bad sheet' }); return; }
      json(res, 200, { id, snapshots: env.snapshots.list(id), notice: env.sheetNotes ? env.sheetNotes.notice(id) : null });
    },
    'GET /api/sheets/snapshot': (req, res, url) => {
      const id = sheetId(url), buf = id && env.snapshots ? env.snapshots.read(id, url.searchParams.get('name')) : null;
      if (!buf) { json(res, 404, { error: 'no such snapshot' }); return; }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Length': buf.length });
      res.end(buf);
    },
    'POST /api/sheets/snapshots/take': (req, res, url) => {
      const id = sheetId(url);
      if (!id || !env.sheetNotes) { json(res, 400, { error: 'bad sheet' }); return; }
      const reason = url.searchParams.get('reason') === 'replace' ? 'replace' : 'restore';
      json(res, 200, { name: env.sheetNotes.takeNow(id, reason) });
    },
    'POST /api/sheets/notice/dismiss': (req, res, url) => {
      const id = sheetId(url);
      if (id && env.sheetNotes) env.sheetNotes.dismiss(id);
      json(res, 200, { ok: true });
    }
  };

  return { handle, list };
}

module.exports = { create };
