// Thumbnails of attachments made on the host PC with the Microsoft Office installed there (PowerPoint / Word / Excel).
//
//   GET  /thumb/<sha256>?sheet=<name>&ext=<pptx|docx|xlsx|...>
//        200 image/png          the thumbnail (cached: <data-dir>/thumbs/<sha256>.png)
//        202 {state:'pending'}  queued / being made: ask again in a couple of seconds
//        404 {state:'none'}     no thumbnail will come (no Office, switched off, unsupported, failed)
//   GET  /api/thumbs            {office:{ppt,word,excel}, enabled}                      (host page only, see main.js)
//   POST /api/thumbs {enabled}  host setting, header X-VThink: 1 required              (host page only, see main.js)
//
// The blob stays where blobs.js keeps it; only its hash + an extension HINT come from the client, the content is checked
// (zip / OLE / RTF signature) before an Office program ever sees it. The file may come from a guest of an invitation, so:
// the host can switch the whole thing off (default on), Office opens it read-only / no macros / no window / no prompts
// (tools/office-thumb.ps1), one job at a time, a time limit after which the Office program WE started is killed.
// No Office (or not Windows, or --no-office): everything answers 404 {state:'none'} and the client keeps the file icon.
// A file a GUEST added (server/guestfiles.js) never goes to Office on its own: 404 {state:'none', why:'guest'} until the host
// allows that one file (right-click on its card). An already made PNG is still served.
// Test switch: env VTHINK_THUMB_STUB=1 -> Office counts as installed, but NO program is ever started: a job writes a fixed
// PNG and its hash is listed in GET /api/thumbs {stubRuns} (the e2e asserts who reached the runner).
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const HASH_RE = /^[0-9a-f]{64}$/;
const KIND_OF_EXT = {
  pptx: 'ppt', ppt: 'ppt', pptm: 'ppt', ppsx: 'ppt', pps: 'ppt', potx: 'ppt',
  docx: 'word', doc: 'word', docm: 'word', dotx: 'word', rtf: 'word',
  xlsx: 'excel', xls: 'excel', xlsm: 'excel', xlsb: 'excel'
};
const PROG_ID = { ppt: 'PowerPoint.Application', word: 'Word.Application', excel: 'Excel.Application' };
const IMAGE_NAME = { ppt: 'POWERPNT.EXE', word: 'WINWORD.EXE', excel: 'EXCEL.EXE' };
const TIMEOUT_MS = parseInt(process.env.VTHINK_THUMB_TIMEOUT_MS || '', 10) || 60000; // a cold Word takes ~30 s on its own

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

// the file must look like what its extension says (an Office program is never fed an arbitrary file)
function looksLike(kind, ext, head) {
  const zip = head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b;
  const ole = head.length >= 8 && head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0;
  const rtf = head.toString('latin1', 0, 5) === '{\\rtf';
  if (ext === 'rtf') return rtf;
  if (/x$|m$|b$/.test(ext) || ext === 'ppsx' || ext === 'potx' || ext === 'dotx') return zip; // OOXML (and xlsb)
  return ole; // legacy ppt / doc / xls / pps
}

function create(opts) {
  const dataDir = opts.dataDir, sheetsDir = opts.sheetsDir, sheetRe = opts.sheetRe;
  const thumbDir = path.join(dataDir, 'thumbs');
  const settingsFile = path.join(dataDir, 'settings.json');
  const script = path.join(opts.root, 'tools', 'office-thumb.ps1');
  const stub = process.env.VTHINK_THUMB_STUB === '1';
  const noOffice = !stub && (!!opts.noOffice || process.platform !== 'win32');
  const officeAllowed = opts.officeAllowed || (() => true);
  const stubRuns = [];

  // ---- host setting (default on) ----
  let settings = { thumbsEnabled: true };
  try { settings = Object.assign(settings, JSON.parse(fs.readFileSync(settingsFile, 'utf8'))); } catch (e) { /* none yet */ }
  function saveSettings() {
    try { // read-merge-write: linkthumb.js keeps its own keys in the same file
      let disk = {};
      try { disk = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) || {}; } catch (e) { /* none yet */ }
      disk.thumbsEnabled = settings.thumbsEnabled;
      fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(settingsFile, JSON.stringify(disk));
    } catch (e) { console.error('settings: ' + e.message); }
  }

  // ---- which Office programs are installed (COM ProgID in the registry), asked once ----
  const office = { ppt: false, word: false, excel: false };
  let detected = noOffice || stub;
  if (stub) { office.ppt = office.word = office.excel = true; }
  else if (!noOffice) {
    let left = 3;
    Object.keys(PROG_ID).forEach((k) => {
      execFile('reg', ['query', 'HKCR\\' + PROG_ID[k] + '\\CLSID'], { windowsHide: true, timeout: 8000 }, (err) => {
        office[k] = !err;
        if (--left === 0) { detected = true; console.log('thumbs: Office ' + Object.keys(office).filter((x) => office[x]).join(', ') + (Object.values(office).some(Boolean) ? '' : '(none)')); }
      });
    });
  }
  function caps() { const c = { office: Object.assign({}, office), enabled: !!settings.thumbsEnabled, detected }; if (stub) c.stubRuns = stubRuns.slice(); return c; }

  // ---- the queue: one Office job at a time ----
  const state = new Map(); // hash -> 'queued' | 'running' | 'failed'
  const queue = [];
  let busy = false;
  const failMarker = (hash) => path.join(thumbDir, hash + '.fail');
  const thumbFile = (hash) => path.join(thumbDir, hash + '.png');

  function listPids(kind) {
    return new Promise((ok) => {
      execFile('tasklist', ['/FI', 'IMAGENAME eq ' + IMAGE_NAME[kind], '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 8000 }, (err, out) => {
        const pids = [];
        String(out || '').split(/\r?\n/).forEach((l) => { const m = /^"[^"]*","(\d+)"/.exec(l); if (m) pids.push(parseInt(m[1], 10)); });
        ok(pids);
      });
    });
  }
  // pids of the Office program of `kind` that were started by automation (command line has -Embedding / /automation), i.e. not opened by a person
  function listAutomationPids(kind) {
    return new Promise((ok) => {
      const q = "Get-CimInstance Win32_Process -Filter \"Name='" + IMAGE_NAME[kind] + "'\" | Where-Object { $_.CommandLine -match '(?i)-Embedding|/automation' } | ForEach-Object { $_.ProcessId }";
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', q], { windowsHide: true, timeout: 15000 }, (err, out) => {
        ok(String(out || '').split(/\r?\n/).map((s) => parseInt(s, 10)).filter((n) => n > 0));
      });
    });
  }
  function kill(pid) { return new Promise((ok) => execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 8000 }, () => ok())); }

  // never throws: any error is a failed job (marked, so it is not tried again)
  async function runJob(job) {
    let ok = false;
    try { ok = await makeThumb(job); } catch (e) { console.error('thumbs: ' + e.message); ok = false; }
    if (!ok) { // do not try this content again (until the marker is removed)
      try { fs.mkdirSync(thumbDir, { recursive: true }); fs.writeFileSync(failMarker(job.hash), job.kind); } catch (e) { /* ignore */ }
    }
    return ok;
  }

  async function makeThumb(job) {
    if (stub) { // test: never start a program; a 1x1 PNG
      stubRuns.push(job.hash);
      fs.mkdirSync(thumbDir, { recursive: true });
      fs.writeFileSync(thumbFile(job.hash), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
      return true;
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vthink-thumb-'));
    const inFile = path.join(tmp, 'in.' + job.ext), outFile = path.join(tmp, 'out.png');
    let ok = false;
    try {
      fs.copyFileSync(job.src, inFile);
      const before = await listPids(job.kind);
      await new Promise((done) => {
        const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Kind', job.kind, '-In', inFile, '-Out', outFile],
          { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] });
        let finished = false;
        const timer = setTimeout(async () => {
          if (finished) return;
          console.error('thumbs: time limit for ' + job.hash.slice(0, 8) + ' (' + job.kind + '): stopping it');
          // the Office program we started (its pid is in out.png.pid; if not written yet: any new process when none ran before)
          let pids = [];
          try { pids.push(parseInt(fs.readFileSync(outFile + '.pid', 'utf8'), 10)); } catch (e) { /* not yet */ }
          if (!pids.length) { // new since we began AND started by automation (COM), never a program the user opened
            await new Promise((r) => setTimeout(r, 1500));
            pids = await listAutomationPids(job.kind);
          }
          await kill(ps.pid);
          for (const p of pids) if (p > 0 && before.indexOf(p) < 0) await kill(p);
          if (!finished) { finished = true; done(); }
        }, TIMEOUT_MS);
        ps.on('exit', (code) => { if (finished) return; finished = true; clearTimeout(timer); ok = code === 0; done(); });
        ps.on('error', () => { if (finished) return; finished = true; clearTimeout(timer); done(); });
      });
      if (ok && fs.existsSync(outFile) && fs.statSync(outFile).size > 0) {
        fs.mkdirSync(thumbDir, { recursive: true });
        const tmpPng = thumbFile(job.hash) + '.tmp' + process.pid;
        fs.copyFileSync(outFile, tmpPng);
        fs.renameSync(tmpPng, thumbFile(job.hash));
      } else ok = false;
    } catch (e) {
      console.error('thumbs: ' + e.message);
      ok = false;
    } finally {
      for (let i = 0; i < 5; i++) { try { fs.rmSync(tmp, { recursive: true, force: true }); break; } catch (e) { await new Promise((r) => setTimeout(r, 400)); } }
    }
    return ok;
  }

  // one job at a time; a job that fails in any way is 'failed' and the queue goes on (busy is always given back)
  async function pump() {
    if (busy) return;
    busy = true;
    try {
      while (queue.length) {
        const job = queue.shift();
        state.set(job.hash, 'running');
        let ok = false;
        try { ok = await runJob(job); } catch (e) { console.error('thumbs: ' + e.message); }
        if (ok) state.delete(job.hash); else state.set(job.hash, 'failed');
      }
    } finally { busy = false; }
  }

  function enqueue(job) {
    state.set(job.hash, 'queued');
    queue.push(job);
    pump();
  }

  function thumb(req, res, hash, sheet, url) {
    const none = (why) => json(res, 404, { state: 'none', why });
    if (req.method !== 'GET') { json(res, 405, { error: 'GET only' }); return; }
    if (!sheetRe.test(sheet)) { json(res, 400, { error: 'bad sheet' }); return; }
    const src = path.join(sheetsDir, sheet + '.blobs', hash);
    if (!fs.existsSync(src)) { none('no such blob'); return; } // a sheet only gets thumbnails of its own attachments
    const done = thumbFile(hash);
    if (fs.existsSync(done)) {
      fs.readFile(done, (err, buf) => {
        if (err) { none('unreadable'); return; }
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': buf.length, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=31536000, immutable' });
        res.end(buf);
      });
      return;
    }
    if (!settings.thumbsEnabled) { none('off'); return; }
    if (!officeAllowed(hash)) { none('guest'); return; } // a guest's file: the host's Office opens it only when the host asks (guestfiles.js)
    if (!detected) { json(res, 202, { state: 'pending' }); return; } // still asking the registry
    const ext = (url.searchParams.get('ext') || '').toLowerCase();
    const kind = KIND_OF_EXT[ext];
    if (!kind) { none('unsupported'); return; }
    if (!office[kind]) { none('no office'); return; }
    const st = state.get(hash);
    if (st === 'queued' || st === 'running') { json(res, 202, { state: 'pending' }); return; }
    if (st === 'failed' || fs.existsSync(failMarker(hash))) { none('failed'); return; }
    let head = Buffer.alloc(8);
    try { const fd = fs.openSync(src, 'r'); const n = fs.readSync(fd, head, 0, 8, 0); fs.closeSync(fd); head = head.subarray(0, n); } catch (e) { none('unreadable'); return; }
    if (!looksLike(kind, ext, head)) { none('not that kind of file'); return; }
    enqueue({ hash, kind, ext, src });
    json(res, 202, { state: 'pending' });
  }

  // returns true when the request was one of ours
  function handle(req, res, p, url, hostPage) {
    if (p.startsWith('/thumb/')) {
      const hash = p.slice('/thumb/'.length);
      if (!HASH_RE.test(hash)) { json(res, 400, { error: 'bad hash' }); return true; }
      thumb(req, res, hash, url.searchParams.get('sheet') || '', url);
      return true;
    }
    if (hostPage && p === '/api/thumbs') {
      if (req.method === 'GET') { json(res, 200, caps()); return true; }
      if (req.method === 'POST') {
        if (req.headers['x-vthink'] !== '1') { json(res, 403, { error: 'missing header' }); return true; }
        let body = '';
        req.on('data', (c) => { if (body.length < 4096) body += c; });
        req.on('end', () => {
          let j = null;
          try { j = JSON.parse(body); } catch (e) { /* bad */ }
          if (!j || typeof j.enabled !== 'boolean') { json(res, 400, { error: 'enabled: true|false' }); return; }
          settings.thumbsEnabled = j.enabled;
          saveSettings();
          json(res, 200, caps());
        });
        return true;
      }
      json(res, 405, { error: 'GET or POST' });
      return true;
    }
    return false;
  }

  return { handle, caps };
}

module.exports = { create, KIND_OF_EXT };
