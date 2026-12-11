// Attachments (images / files) of a sheet: content-addressed blobs owned by the host.
//
//   POST /blob?sheet=<name>[&name=<file name>]   raw body -> {hash, size}   (413 over the limit)
//        onStored(sheet, hash, name) is called once the blob is on disk (main.js: who added it, server/guestfiles.js)
//   GET  /blob/<sha256>?sheet=<name>[&name=<file name>&dl=1]
//
// Stored next to the sheet file: <data-dir>/sheets/<sheet>.blobs/<sha256>.
// The Y.Doc only holds {kind, hash, name, mime, size, w, h}; everyone fetches the bytes here.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HASH_RE = /^[0-9a-f]{64}$/;
const MAX_BYTES = parseInt(process.env.VTHINK_MAX_BLOB_BYTES || '', 10) || 50 * 1024 * 1024;

// Only types the browser renders as a picture are served inline; the rest is a download.
function sniffImage(buf) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 6 && buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function create(sheetsDir, sheetRe) {
  function dirOf(sheet) { return path.join(sheetsDir, sheet + '.blobs'); }

  function upload(req, res, sheet, onStored, name) {
    // Over the limit: read the rest away and answer 413 at the end. Answering while the
    // client is still sending makes the socket reset, and the client never sees the 413.
    const declared = parseInt(req.headers['content-length'] || '', 10);
    if (declared > MAX_BYTES) {
      req.on('end', () => json(res, 413, { error: 'too large', max: MAX_BYTES }));
      req.resume();
      return;
    }
    const dir = dirOf(sheet);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, '.up-' + process.pid + '-' + crypto.randomBytes(6).toString('hex'));
    const out = fs.createWriteStream(tmp);
    const h = crypto.createHash('sha256');
    let size = 0, failed = false;
    // Any failure: drop the temporary file and answer once. While the client is still sending, the rest of the body is read away
    // first (answering early resets the socket and the client never sees the answer).
    function fail(code, msg) {
      if (failed) return;
      failed = true;
      out.destroy();
      fs.rm(tmp, { force: true }, () => {});
      const answer = () => json(res, code, { error: msg, max: MAX_BYTES });
      if (!req.complete && code !== 400) { req.on('end', answer); req.resume(); }
      else answer();
    }
    // the file can fail at any point (disk full, drive gone): that is a failed upload, never a 200
    out.on('error', (e) => { console.error('blobs: could not write an upload: ' + e.message); fail(500, 'could not store'); });
    out.on('drain', () => { if (!failed) req.resume(); });
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > MAX_BYTES) { fail(413, 'too large'); return; }
      h.update(chunk);
      if (!out.write(chunk)) req.pause(); // wait for the disk
    });
    req.on('error', () => fail(400, 'upload aborted'));
    req.on('end', () => {
      if (failed) return;
      out.end((err) => {
        if (failed) return;
        if (err) { fail(500, 'could not store'); return; }
        if (out.bytesWritten !== size) { fail(500, 'could not store: wrote ' + out.bytesWritten + ' of ' + size + ' bytes'); return; }
        const hash = h.digest('hex');
        const file = path.join(dir, hash);
        let have = -1;
        try {
          try { have = fs.statSync(file).size; } catch (e) { /* not there yet */ }
          if (have === size) fs.rmSync(tmp, { force: true });
          else fs.renameSync(tmp, file); // not there, or a cut-short copy under the same name: the whole body replaces it in one step
        } catch (e) {
          fail(500, 'could not store: ' + e.message);
          return;
        }
        // onStored throwing = the upload cannot be accepted (guestfiles.js: a guest's file whose record cannot be written):
        // 500, and a file this upload put there is not kept
        if (onStored) {
          try { onStored(sheet, hash, name); } catch (e) {
            console.error('blobs: ' + e.message);
            if (have < 0) { try { fs.rmSync(file, { force: true }); } catch (e2) { console.error('blobs: ' + e2.message); } }
            json(res, 500, { error: 'could not store' });
            return;
          }
        }
        json(res, 200, { hash, size }); // only after the whole blob is on disk
      });
    });
  }

  function download(req, res, sheet, hash, url) {
    const file = path.join(dirOf(sheet), hash);
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); return; }
      const img = sniffImage(buf);
      const name = url.searchParams.get('name') || hash;
      const headers = {
        'Content-Type': img || 'application/octet-stream',
        'Content-Length': buf.length,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=31536000, immutable' // content-addressed
      };
      if (!img || url.searchParams.get('dl')) {
        headers['Content-Disposition'] = "attachment; filename=\"" + name.replace(/[^\x20-\x7e]|["\\]/g, '_') + "\"; filename*=UTF-8''" + encodeURIComponent(name);
      }
      res.writeHead(200, headers);
      res.end(buf);
    });
  }

  // Returns true when the request was a /blob request (handled here).
  return function handle(req, res, p, url, onStored) {
    if (p !== '/blob' && !p.startsWith('/blob/')) return false;
    const sheet = url.searchParams.get('sheet') || '';
    if (!sheetRe.test(sheet)) { json(res, 400, { error: 'bad sheet' }); return true; }
    if (p === '/blob') {
      if (req.method !== 'POST') { json(res, 405, { error: 'POST only' }); return true; }
      upload(req, res, sheet, onStored, url.searchParams.get('name') || '');
      return true;
    }
    const hash = p.slice('/blob/'.length);
    if (!HASH_RE.test(hash)) { json(res, 400, { error: 'bad hash' }); return true; }
    download(req, res, sheet, hash, url);
    return true;
  };
}

module.exports = { create, MAX_BYTES };
