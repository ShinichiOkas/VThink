// Request bodies on the host's API: every route that reads a body answers the same way for a normal, an empty, an
// unreadable and a too-long body, and a request that stops half way does not stop the server.
//   routes: /api/share/*, /api/sheets/create, /api/sheets/copy-blobs, /api/blob-origin/*, /api/link, /api/linkthumbs, /api/thumbs
// It starts the real server (server/main.js) on a free loopback port with a temporary data folder, without Office.
// Runs alone: .tools/node/node.exe tests/unit/server_bodies.test.js   (exit 0 = pass, 1 = fail)
'use strict';

const fs = require('fs');
const os = require('os');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const Y = require('yjs');

const REPO = path.resolve(__dirname, '..', '..');
let failed = 0;
function check(ok, what) { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failed++; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(tmp) {
  return new Promise((resolve, reject) => {
    const env = Object.assign({}, process.env, { VTHINK_GUEST_DOWNLOADS_DIR: path.join(tmp, 'guest-downloads') });
    const p = spawn(process.execPath, [path.join(REPO, 'server', 'main.js'), '--port', '0', '--data-dir', tmp, '--no-open', '--no-office'],
      { cwd: REPO, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const t = setTimeout(() => reject(new Error('server did not start: ' + out)), 45000);
    p.stdout.on('data', (d) => { out += d; const m = /LISTENING (\d+)/.exec(out); if (m) { clearTimeout(t); resolve({ proc: p, port: Number(m[1]), log: () => out }); } });
    p.stderr.on('data', (d) => { out += d; });
    p.on('exit', (c) => { clearTimeout(t); reject(new Error('server exited ' + c + ': ' + out)); });
  });
}

let PORT = 0;
// body: undefined | string | Buffer | array of parts (sent one after another, with a pause between them)
function req(method, pth, headers, body) {
  return new Promise((resolve) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, method, path: pth, headers: Object.assign({ Host: '127.0.0.1:' + PORT }, headers || {}), agent: false }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (c) => { b += c; }); res.on('end', () => {
        let j = null; try { j = JSON.parse(b); } catch (e) { /* not json */ }
        resolve({ status: res.statusCode, body: b, json: j });
      });
    });
    r.on('error', (e) => resolve({ status: 0, error: e.code || e.message }));
    if (Array.isArray(body)) {
      (async () => { for (const part of body) { if (r.destroyed) return; r.write(part); await sleep(60); } r.end(); })();
    } else if (body != null) r.end(body); else r.end();
  });
}

// a request that says a long body follows, sends a little, and then the connection goes away
function cutShort(pth, headers) {
  return new Promise((resolve) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: pth, agent: false,
      headers: Object.assign({ Host: '127.0.0.1:' + PORT, 'Content-Length': '100000', 'Content-Type': 'application/json' }, headers || {}) });
    r.on('error', () => resolve());
    r.write('{"a":');
    setTimeout(() => { r.destroy(); resolve(); }, 150);
  });
}

async function alive() { const r = await req('GET', '/api/ping'); return r.status === 200; }

// a valid JSON text of about n bytes, sent in parts of `part` bytes
function longJson(n, part, head) {
  const s = JSON.stringify(Object.assign({}, head || {}, { pad: 'x'.repeat(n) }));
  const parts = [];
  for (let i = 0; i < s.length; i += part) parts.push(s.slice(i, i + part));
  return parts;
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vthink-bodies-'));
  const srv = await startServer(tmp);
  PORT = srv.port;
  try {
    const TOKEN = (await req('GET', '/api/share/state')).json.controlToken;
    const CTL = { 'X-VT-Control': TOKEN, 'Content-Type': 'application/json' };
    const VT = { 'X-VThink': '1', 'Content-Type': 'application/json' };
    const H = 'a'.repeat(64);

    // ---------------------------------------------------------------- /api/share/*
    let r = await req('POST', '/api/share/stop', CTL, '{}');
    check(r.status === 200 && r.json && r.json.open === false, 'share: a normal body -> 200 with the state (' + r.status + ')');
    r = await req('POST', '/api/share/stop', CTL);
    check(r.status === 200 && r.json && r.json.open === false, 'share: no body -> 200 (' + r.status + ')');
    r = await req('POST', '/api/share/stop', CTL, '{"a":');
    check(r.status === 400 && r.json && r.json.error === 'bad json', 'share: an unreadable body -> 400 bad json (' + r.status + ' ' + r.body + ')');
    r = await req('POST', '/api/share/stop', CTL, longJson(30000, 8000));
    check(r.status === 413 && r.json && r.json.error === 'too large', 'share: a body over the limit -> 413 too large (' + (r.status || r.error) + ')');
    check(await alive(), 'share: the server answers after a body over the limit');
    r = await req('POST', '/api/share/stop', { 'X-VT-Control': 'wrong' }, '{}');
    check(r.status === 403, 'share: without the control token -> 403 (' + r.status + ')');

    // ---------------------------------------------------------------- /api/sheets/create, /api/sheets/copy-blobs
    const d = new Y.Doc(); d.getMap('nodes').set('n1', 'x');
    r = await req('POST', '/api/sheets/create?title=bodies-a', { 'X-VT-Control': TOKEN, 'Content-Type': 'application/octet-stream' }, Buffer.from(Y.encodeStateAsUpdate(d)));
    check(r.status === 200 && r.json && r.json.id === 'bodies-a', 'sheets/create: a sheet body -> 200 (' + r.status + ' ' + r.body + ')');
    r = await req('POST', '/api/sheets/create?title=bodies-b', { 'X-VT-Control': TOKEN });
    check(r.status === 200 && r.json && r.json.id === 'bodies-b', 'sheets/create: no body -> 200, an empty sheet (' + r.status + ')');
    r = await req('POST', '/api/sheets/create?title=bodies-c', { 'X-VT-Control': TOKEN, 'Content-Type': 'application/octet-stream' }, Buffer.from([1, 2, 3, 4, 5]));
    check(r.status === 400 && r.json && r.json.error === 'bad sheet data', 'sheets/create: an unreadable body -> 400 bad sheet data (' + r.status + ' ' + r.body + ')');
    r = await req('POST', '/api/sheets/copy-blobs', CTL, JSON.stringify({ from: 'bodies-a', to: 'nosuch', hashes: [] }));
    check(r.status === 404 && r.json && r.json.error === 'no such sheet', 'sheets/copy-blobs: a normal body to a missing sheet -> 404 (' + r.status + ')');
    r = await req('POST', '/api/sheets/copy-blobs', CTL, JSON.stringify({ from: 'bodies-a', to: 'bodies-b', hashes: [H] }));
    check(r.status === 200 && r.json && r.json.copied === 0 && r.json.missing === 1, 'sheets/copy-blobs: a normal body -> 200 copied 0 missing 1 (' + r.body + ')');
    r = await req('POST', '/api/sheets/copy-blobs', CTL);
    check(r.status === 400 && r.json && r.json.error === 'bad json', 'sheets/copy-blobs: no body -> 400 bad json (' + r.status + ')');
    r = await req('POST', '/api/sheets/copy-blobs', CTL, '{"a":');
    check(r.status === 400 && r.json && r.json.error === 'bad json', 'sheets/copy-blobs: an unreadable body -> 400 bad json (' + r.status + ')');

    // ---------------------------------------------------------------- /api/blob-origin/*
    r = await req('POST', '/api/blob-origin/office', VT, JSON.stringify({ hash: H }));
    check(r.status === 404 && r.json && r.json.error === 'not a guest file', 'blob-origin: a normal body -> 404 not a guest file (' + r.status + ' ' + r.body + ')');
    r = await req('POST', '/api/blob-origin/office', VT);
    check(r.status === 400 && r.json && r.json.error === 'bad hash', 'blob-origin: no body -> 400 bad hash (' + r.status + ')');
    r = await req('POST', '/api/blob-origin/office', VT, '{"hash":');
    check(r.status === 400 && r.json && r.json.error === 'bad hash', 'blob-origin: an unreadable body -> 400 bad hash (' + r.status + ')');
    r = await req('POST', '/api/blob-origin/office', VT, longJson(60000, 15000, { hash: H }));
    check(r.status === 400 && r.json && r.json.error === 'bad hash', 'blob-origin: a body over the limit -> 400 bad hash (' + r.status + ' ' + r.body + ')');
    r = await req('POST', '/api/blob-origin/office', { 'Content-Type': 'application/json' }, JSON.stringify({ hash: H }));
    check(r.status === 403, 'blob-origin: without the header -> 403 (' + r.status + ')');

    // ---------------------------------------------------------------- /api/link (an address that is not a URL: nothing is fetched)
    r = await req('POST', '/api/link', VT, JSON.stringify({ url: 'not a url', sheet: 'bodies-a' }));
    check(r.status === 200 && r.json && r.json.state === 'none' && r.json.why === 'bad url', 'link: a normal body -> 200 none / bad url (' + r.status + ' ' + r.body + ')');
    r = await req('POST', '/api/link', VT);
    check(r.status === 400 && r.json && r.json.error === 'bad json', 'link: no body -> 400 bad json (' + r.status + ')');
    r = await req('POST', '/api/link', VT, '{"url":');
    check(r.status === 400 && r.json && r.json.error === 'bad json', 'link: an unreadable body -> 400 bad json (' + r.status + ')');
    r = await req('POST', '/api/link', VT, longJson(60000, 15000, { url: 'not a url', sheet: 'bodies-a' }));
    check(r.status === 400 && r.json && r.json.error === 'bad json', 'link: a body over the limit -> 400 bad json (' + r.status + ' ' + r.body + ')');

    // ---------------------------------------------------------------- /api/linkthumbs (settings)
    const LT_BAD = 'enabled / private: true|false';
    r = await req('POST', '/api/linkthumbs', VT, JSON.stringify({ private: false }));
    check(r.status === 200 && r.json && r.json.private === false, 'linkthumbs: a normal body -> 200 with the settings (' + r.status + ' ' + r.body + ')');
    r = await req('POST', '/api/linkthumbs', VT);
    check(r.status === 400 && r.json && r.json.error === LT_BAD, 'linkthumbs: no body -> 400 (' + r.status + ')');
    r = await req('POST', '/api/linkthumbs', VT, '{"private":');
    check(r.status === 400 && r.json && r.json.error === LT_BAD, 'linkthumbs: an unreadable body -> 400 (' + r.status + ')');
    r = await req('POST', '/api/linkthumbs', VT, longJson(60000, 15000, { private: false }));
    check(r.status === 400 && r.json && r.json.error === LT_BAD, 'linkthumbs: a body over the limit -> 400 (' + r.status + ' ' + r.body + ')');

    // ---------------------------------------------------------------- /api/thumbs
    r = await req('POST', '/api/thumbs', VT, JSON.stringify({ enabled: false }));
    check(r.status === 200 && r.json && r.json.enabled === false, 'thumbs: a normal body -> 200 with the settings (' + r.status + ' ' + r.body + ')');
    r = await req('POST', '/api/thumbs', VT);
    check(r.status === 400 && r.json && r.json.error === 'enabled: true|false', 'thumbs: no body -> 400 (' + r.status + ')');
    r = await req('POST', '/api/thumbs', VT, '{"enabled":');
    check(r.status === 400 && r.json && r.json.error === 'enabled: true|false', 'thumbs: an unreadable body -> 400 (' + r.status + ')');
    r = await req('POST', '/api/thumbs', VT, longJson(60000, 15000, { enabled: false }));
    check(r.status === 400 && r.json && r.json.error === 'enabled: true|false', 'thumbs: a body over the limit -> 400 (' + r.status + ' ' + r.body + ')');

    // ---------------------------------------------------------------- a request that stops half way
    await cutShort('/api/share/stop', { 'X-VT-Control': TOKEN });
    await cutShort('/api/sheets/copy-blobs', { 'X-VT-Control': TOKEN });
    await cutShort('/api/blob-origin/office', { 'X-VThink': '1' });
    await cutShort('/api/link', { 'X-VThink': '1' });
    await cutShort('/api/linkthumbs', { 'X-VThink': '1' });
    await cutShort('/api/thumbs', { 'X-VThink': '1' });
    await sleep(500);
    check(await alive(), 'after requests that stopped half way, the server still answers');
    r = await req('POST', '/api/share/stop', CTL, '{}');
    check(r.status === 200, 'after requests that stopped half way, the API still answers (' + r.status + ')');
    check(!/Unhandled|unhandled|uncaught|TypeError|ReferenceError/.test(srv.log()), 'no unhandled error in the server log');
  } finally {
    srv.proc.kill();
    await sleep(300);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

main().then(() => { console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); },
  (e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
