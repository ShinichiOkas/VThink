// Files a GUEST of an invitation added, treated like a download from the internet on the host (review C-03 / B-10).
//
// The user's decision: 「招待した側が挙げたファイルは、ホスト側にダウンロード保存してください」.
//   - Who added a blob is decided HERE, by which listener received the upload (loopback = host, share listener = guest),
//     never by anything the client writes. First uploader of a content (sha256) wins; kept in <data-dir>/blob-origins/<hash>.json
//     (by hash, so a copied sheet / a re-upload of the same bytes keeps "guest"). A sheet copy made on the server (copy-blobs, sheets.js)
//     uploads nothing: noteCopied saves the guest's files for the new sheet.
//   - Each guest file is saved as a real file in the host's Downloads folder: <Downloads>\VThink\<sheet>\<name>
//     (Windows known folder "Downloads"; data/settings.json "guestDownloadsDir" or env VTHINK_GUEST_DOWNLOADS_DIR override)
//     and marked with the Mark-of-the-Web (NTFS stream Zone.Identifier, ZoneId=3 = Internet): Windows / Office open it
//     like an internet download (Protected View).
//   - The host's Office never opens a guest file for a thumbnail on its own (server/thumbs.js asks officeAllowed()); the
//     host can allow it per file (right-click 「Office でサムネイルを作る（ゲストのファイル）」).
//
//   GET  /api/blob-origin/<hash>                 host page only -> {origin:'guest'|'host'|null, saved, officeAllowed}
//   POST /api/blob-origin/reveal {sheet, hash}   host page only, X-VThink: 1 -> shows the saved copy in Explorer
//   POST /api/blob-origin/office {hash}          host page only, X-VThink: 1 -> allow Office thumbnails for this guest file
//
// Test switch: env VTHINK_NO_REVEAL=1 -> reveal does not start Explorer, it only answers the path.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const Y = require('yjs');

const { json, readBody, HASH_RE } = require('./lib/http'); // JSON answers, request bodies, a blob's name
const { writeAtomic, writeAtomicAsync } = require('./lib/fsx'); // a file whole or not at all
const iconHash = (v) => (typeof v === 'string' && /^b:[0-9a-f]{64}$/.test(v) ? v.slice(2) : null); // an imported SVG icon (icons.js)
const DOWNLOADS_GUID = '{374DE290-123F-4565-9164-39C4925E467B}';
const MOTW = '[ZoneTransfer]\r\nZoneId=3\r\n';
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)$/i;

// a guest-written name made safe as ONE file name (no path, no stream, no device, no control characters)
function safeName(name, hash) {
  let s = String(name || '').normalize('NFC');
  s = s.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_');        // separators, ':' (stream syntax), wildcards, control chars
  s = s.replace(/[‪-‮⁦-⁩‎‏]/g, ''); // bidi overrides (an "exe.txt" that reads as "txt.exe")
  s = s.replace(/^[\s.]+/, '').replace(/[\s.]+$/, '');           // leading dots / trailing dots and spaces
  if (s.length > 120) {
    const m = /(\.[A-Za-z0-9]{1,8})$/.exec(s);
    s = s.slice(0, 120 - (m ? m[1].length : 0)).replace(/[\uD800-\uDBFF]$/, '') + (m ? m[1] : ''); // never half a surrogate pair
    s = s.replace(/[\s.]+$/, '');                                                                  // the cut can end in a space / dot again
  }
  const stem = s.replace(/\..*$/, '');
  if (!s || RESERVED.test(stem)) s = 'vthink-' + hash.slice(0, 12) + (s ? '-' + s : '');
  return s;
}

function create(opts) {
  const dataDir = opts.dataDir, sheetsDir = opts.sheetsDir, sheetRe = opts.sheetRe;
  const originDir = path.join(dataDir, 'blob-origins');
  const settingsFile = path.join(dataDir, 'settings.json');
  const noReveal = process.env.VTHINK_NO_REVEAL === '1';
  // sheet -> Map(hash -> when added): guest blobs whose name is not known yet (it comes with the node in the Y.Doc, normally at once).
  // One that no node refers to within PENDING_MS is given up (the host's right-click 「ダウンロードフォルダで開く」 still saves it), so the sheet's
  // changes stop looking for it; at most PENDING_MAX per sheet (the oldest go first).
  const pending = new Map();
  const PENDING_MS = 10 * 60 * 1000, PENDING_MAX = 1000;
  function addPending(sheet, hash) {
    let s = pending.get(sheet);
    if (!s) pending.set(sheet, s = new Map());
    s.delete(hash); s.set(hash, Date.now());
    while (s.size > PENDING_MAX) s.delete(s.keys().next().value);
  }

  // ---- origin records ----
  const recFile = (hash) => path.join(originDir, hash + '.json');
  // `saved` (sheet -> the saved copy) is looked up by a sheet's name: a table with only the names put into it
  function savedTable(v) {
    const t = Object.create(null);
    if (v && typeof v === 'object') for (const k of Object.keys(v)) if (typeof v[k] === 'string') t[k] = v[k];
    return t;
  }
  function read(hash) {
    if (!HASH_RE.test(hash)) return null;
    let r;
    try { r = JSON.parse(fs.readFileSync(recFile(hash), 'utf8')); } catch (e) { return null; }
    if (r && typeof r === 'object' && r.saved) r.saved = savedTable(r.saved);
    return r;
  }
  // a record that is there but cannot be read (null = no record at all)
  function unreadable(hash) {
    if (!HASH_RE.test(hash)) return false;
    try { JSON.parse(fs.readFileSync(recFile(hash), 'utf8')); return false; } catch (e) { return e.code !== 'ENOENT'; }
  }
  // returns false when the record could not be written
  function write(hash, rec) {
    try {
      fs.mkdirSync(originDir, { recursive: true });
      writeAtomic(recFile(hash), JSON.stringify(rec));
      return true;
    } catch (e) { console.error('guestfiles: ' + e.message); return false; }
  }
  function isGuest(hash) { const r = read(hash); return !!(r && r.origin === 'guest'); }
  // no record: a file from before the records were kept (the host's). A record that cannot be read: not for the host's Office.
  function officeAllowed(hash) { const r = read(hash); if (!r) return !unreadable(hash); return r.origin !== 'guest' || !!r.officeAllowed; }

  // ---- the Downloads folder ----
  let knownDownloads = null; // resolved once (Windows known folder), else %USERPROFILE%\Downloads
  function resolveKnown() {
    if (process.platform !== 'win32') return;
    execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', '/v', DOWNLOADS_GUID],
      { windowsHide: true, timeout: 8000 }, (err, out) => {
        if (err) return;
        const m = /REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m.exec(String(out || ''));
        if (!m) return;
        const p = m[1].replace(/%([^%]+)%/g, (all, v) => process.env[v] != null ? process.env[v] : all);
        if (path.isAbsolute(p) && !/%/.test(p)) knownDownloads = p;
      });
  }
  resolveKnown();
  function baseDir() {
    let configured = process.env.VTHINK_GUEST_DOWNLOADS_DIR || '';
    if (!configured) { try { configured = (JSON.parse(fs.readFileSync(settingsFile, 'utf8')) || {}).guestDownloadsDir || ''; } catch (e) { /* none */ } }
    if (configured) return path.resolve(configured); // configured = the folder itself (no extra VThink level)
    return path.join(knownDownloads || path.join(os.homedir(), 'Downloads'), 'VThink');
  }

  // copy the blob to <base>\<sheet>\<name> (no overwrite: "name (2).ext"), mark it as from the internet.
  // Resolves the saved file (or null). The copy runs off the event loop (a large file never holds the server; it is also started
  // from the Y.Doc's update path, onDocUpdate - review F-8); one copy per sheet + blob at a time.
  const saving = new Map(); // sheet + '\n' + hash -> Promise
  let line = Promise.resolve(); // the copies run one after another (many at once only fight over the disk)
  function saveCopy(sheet, hash, name) {
    const key = sheet + '\n' + hash;
    if (saving.has(key)) return saving.get(key);
    const p = line.then(() => copyOut(sheet, hash, name)).finally(() => saving.delete(key));
    line = p.catch(() => null);
    saving.set(key, p);
    return p;
  }
  async function copyOut(sheet, hash, name) {
    const rec = read(hash);
    if (!rec || rec.origin !== 'guest') return null;
    if (rec.saved && rec.saved[sheet] && fs.existsSync(rec.saved[sheet])) return rec.saved[sheet];
    const src = path.join(sheetsDir, sheet + '.blobs', hash);
    if (!fs.existsSync(src)) return null;
    const dir = path.join(baseDir(), sheet);
    const fname = safeName(name, hash);
    const dot = fname.lastIndexOf('.'), stem = dot > 0 ? fname.slice(0, dot) : fname, ext = dot > 0 ? fname.slice(dot) : '';
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      let file = null;
      for (let i = 1; i < 1000 && !file; i++) {
        const cand = path.join(dir, i === 1 ? fname : stem + ' (' + i + ')' + ext);
        if (path.dirname(cand) !== dir) return null; // never outside the folder
        try { await fs.promises.copyFile(src, cand, fs.constants.COPYFILE_EXCL); file = cand; } catch (e) { if (e.code !== 'EEXIST') throw e; }
      }
      if (!file) return null;
      try { await fs.promises.writeFile(file + ':Zone.Identifier', MOTW); } // Mark-of-the-Web (NTFS alternate data stream)
      catch (e) { console.error('guestfiles: could not mark ' + file + ' as from the internet: ' + e.message); }
      const now = read(hash) || rec; // read again: another sheet's copy of the same blob may have been noted meanwhile
      now.saved = savedTable(now.saved);
      now.saved[sheet] = file;
      try { // as write(), off the event loop
        await fs.promises.mkdir(originDir, { recursive: true });
        await writeAtomicAsync(recFile(hash), JSON.stringify(now));
      } catch (e) { console.error('guestfiles: ' + e.message); }
      console.log('guestfiles: a guest file saved to ' + file);
      return file;
    } catch (e) {
      console.error('guestfiles: could not save a guest file: ' + e.message);
      return null;
    }
  }

  // called by blobs.js when a blob is on disk. origin is decided by main.js from the listener ('host' | 'guest').
  // What counts is the blob's RECORDED origin (the first uploader), not who sends it now: a guest's blob the host carries into
  // another of its sheets (Ctrl+C / Ctrl+V, 取り込む) is copied for that sheet too; a host-first blob never is.
  // A guest's upload whose record cannot be written throws: blobs.js then answers 500 and does not keep the file (a guest file
  // must never be on the host without the record that says so).
  function noteUpload(sheet, hash, origin, name) {
    let rec = read(hash);
    if (!rec) { // first uploader wins
      rec = { origin, at: Date.now() };
      if (!write(hash, rec) && origin === 'guest') throw new Error('could not record a guest file');
    }
    if (rec.origin !== 'guest') return;
    if (name) saveCopy(sheet, hash, name);
    else addPending(sheet, hash); // the name arrives with the node
  }

  // a guest blob uploaded without a name (VThink's own clip payload / a JSON file, clipboard.js / saveload.js): saved once the sheet
  // refers to it - a content's `hash` (under the content's `name`), or an imported SVG icon "b:<hash>" in a content's `icon`
  // (old data: in a node's `icon`), saved as icon-<hash8>.svg (an icon has no file name of its own; its label is not one)
  function onDocUpdate(sheet, doc) {
    const s = pending.get(sheet);
    if (!s) return;
    const old = Date.now() - PENDING_MS;
    for (const [h, t] of s) if (t < old) s.delete(h); // given up: no node came for it
    if (!s.size) { pending.delete(sheet); return; }
    const take = (hash, name) => { if (typeof hash === 'string' && s.has(hash)) { s.delete(hash); saveCopy(sheet, hash, name); } };
    const icon = (v) => { const h = iconHash(v); if (h) take(h, 'icon-' + h.slice(0, 8) + '.svg'); };
    const contents = doc.getMap('contents');
    contents.forEach((c) => { if (c && typeof c.get === 'function') take(c.get('hash'), c.get('name')); }); // a file's own name first
    if (s.size) contents.forEach((c) => { if (c && typeof c.get === 'function') icon(c.get('icon')); });
    if (s.size) doc.getMap('nodes').forEach((n) => { if (n && typeof n.get === 'function') icon(n.get('icon')); });
  }

  // called by sheets.js after POST /api/sheets/copy-blobs put blobs into a NEW sheet's store on the server (「名前を付けて保存… >
  // VThink のシートとして保存」, the whole sheet or the selection): nothing is uploaded, so noteUpload never runs. The guest-origin
  // ones among them are saved for that sheet now, named from the new sheet's own Y.Doc by the rules of onDocUpdate (doc: the sheet's
  // open Y.Doc, else it is read from <sheet>.yjs, which the page wrote just before). A host-origin blob / one with no record: nothing
  // (no record is written here: the origin is only ever decided by an upload's listener).
  function noteCopied(sheet, hashes, doc) {
    const guest = (hashes || []).filter((h) => HASH_RE.test(h) && isGuest(h));
    if (!guest.length) return;
    guest.forEach((h) => addPending(sheet, h));
    let own = null;
    if (!doc) {
      try {
        own = new Y.Doc();
        Y.applyUpdate(own, fs.readFileSync(path.join(sheetsDir, sheet + '.yjs')));
      } catch (e) { console.error('guestfiles: could not read ' + sheet + ': ' + e.message); if (own) own.destroy(); return; } // stays pending: saved once the sheet refers to it
    }
    try { onDocUpdate(sheet, doc || own); } finally { if (own) own.destroy(); }
  }

  function reveal(file) {
    if (noReveal || process.platform !== 'win32') return false;
    try { spawn('explorer.exe', ['/select,"' + file + '"'], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref(); return true; } // the name has no '"' (safeName)
    catch (e) { return false; }
  }

  // the body as JSON; null when it is not JSON, too long or broke off
  function readJson(req) {
    return readBody(req, 4096).then((b) => JSON.parse(b.toString('utf8'))).catch(() => null);
  }

  // host page only (main.js calls this on the loopback listener; the share listener never routes /api/blob-origin)
  function handle(req, res, p) {
    if (!p.startsWith('/api/blob-origin/')) return false;
    const rest = p.slice('/api/blob-origin/'.length);
    if (req.method === 'GET') {
      if (!HASH_RE.test(rest)) { json(res, 400, { error: 'bad hash' }); return true; }
      const r = read(rest);
      json(res, 200, { origin: r ? r.origin : null, saved: r && r.saved ? r.saved : {}, officeAllowed: !!(r && r.officeAllowed), downloads: baseDir() });
      return true;
    }
    if (req.method !== 'POST') { json(res, 405, { error: 'GET or POST' }); return true; }
    if (req.headers['x-vthink'] !== '1') { json(res, 403, { error: 'missing header' }); return true; }
    readJson(req).then((j) => {
      const hash = j && String(j.hash || '');
      if (!HASH_RE.test(hash)) { json(res, 400, { error: 'bad hash' }); return; }
      const rec = read(hash);
      if (!rec || rec.origin !== 'guest') { json(res, 404, { error: 'not a guest file' }); return; }
      if (rest === 'office') {
        rec.officeAllowed = true; write(hash, rec);
        json(res, 200, { ok: true, officeAllowed: true });
        return;
      }
      if (rest === 'reveal') {
        const sheet = String(j.sheet || '');
        if (!sheetRe.test(sheet)) { json(res, 400, { error: 'bad sheet' }); return; }
        saveCopy(sheet, hash, j.name || '').then((saved) => {
          const file = saved || (rec.saved && Object.values(rec.saved).find((f) => fs.existsSync(f)));
          if (!file) { json(res, 404, { error: 'no saved copy' }); return; }
          json(res, 200, { ok: true, path: file, revealed: reveal(file) });
        });
        return;
      }
      json(res, 404, { error: 'not found' });
    });
    return true;
  }

  return { noteUpload, noteCopied, onDocUpdate, isGuest, officeAllowed, handle, baseDir, safeName };
}

module.exports = { create, safeName };
