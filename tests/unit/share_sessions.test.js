// Share sessions: letting a guest session in, and cutting it off (server/share.js + server/main.js).
//   (1) after "re-issue the link", a cut-off connection is closed within a few seconds and nothing it still sends reaches the sheet
//   (2) the max-people limit is kept when a session that was away comes back (page and WebSocket alike)
//   (3) a session that has ended still gets its state, with the reason (the guest page shows why)
//   (4) a presence that arrived over a newer connection belongs to that connection: when it closes, the presence goes at once
//   (5) the host's address changes and opening the new listener fails at first: the share never says "open" without a listener;
//       the old one keeps its guests until the new one is open, and the watch tries again
//   (6) opening the new listener keeps failing: the share ends, with the reason
// It starts the real server (server/main.js) on a free loopback port with a temporary data folder, and talks to it like a page would.
// Runs alone: .tools/node/node.exe tests/unit/share_sessions.test.js   (exit 0 = pass, 1 = fail)
'use strict';

const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const Y = require('yjs');
const syncProtocol = require('y-protocols/sync');
const awarenessProtocol = require('y-protocols/awareness');
const encoding = require('lib0/encoding');
const decoding = require('lib0/decoding');

const REPO = path.resolve(__dirname, '..', '..');
const SHEET = 'team';
let failed = 0;
function check(ok, what) { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failed++; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms) { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await sleep(50); } return !!fn(); }

// ---------------------------------------------------------------- server
function startServer(tmp) {
  return new Promise((resolve, reject) => {
    const env = Object.assign({}, process.env, { VTHINK_GUEST_DOWNLOADS_DIR: path.join(tmp, 'guest-downloads') });
    const p = spawn(process.execPath, [path.join(REPO, 'server', 'main.js'), '--port', '0', '--data-dir', tmp, '--no-open', '--no-office',
      '--share-bind', '127.0.0.1', '--share-grace-ms', '600000', '--share-live-ms', '300', '--share-test', '--share-watch-ms', '300'], { cwd: REPO, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const t = setTimeout(() => reject(new Error('server did not start: ' + out)), 45000);
    p.stdout.on('data', (d) => { out += d; const m = /LISTENING (\d+)/.exec(out); if (m) { clearTimeout(t); resolve({ proc: p, port: Number(m[1]) }); } });
    p.stderr.on('data', (d) => { out += d; });
    p.on('exit', (c) => { clearTimeout(t); reject(new Error('server exited ' + c + ': ' + out)); });
  });
}

function req(port, method, pth, headers, body) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: pth, headers: Object.assign({ Host: '127.0.0.1:' + port }, headers || {}), agent: false }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: b }));
    });
    r.on('error', reject);
    if (body) r.end(body); else r.end();
  });
}

let HOST_PORT = 0, TOKEN = null;
async function control(op, body) {
  if (!TOKEN) TOKEN = JSON.parse((await req(HOST_PORT, 'GET', '/api/share/state')).body).controlToken;
  const r = await req(HOST_PORT, 'POST', '/api/share/' + op, { 'X-VT-Control': TOKEN, 'Content-Type': 'application/json' }, JSON.stringify(body || {}));
  return JSON.parse(r.body);
}
function reach(u) {
  return new Promise((resolve) => {
    const r = http.get(u, { timeout: 10000, agent: false }, (res) => { res.resume(); resolve(res.statusCode); }); // generous: a loaded machine answers slowly
    r.on('error', () => resolve(0)); r.on('timeout', () => { r.destroy(); resolve(0); });
  });
}
const sharePort = (st) => Number(/:(\d+)\//.exec(st.urls.primary)[1]);
const linkPath = (st) => new URL(st.urls.primary).pathname;

async function enter(st, cookie) {
  const r = await req(sharePort(st), 'GET', linkPath(st), cookie ? { Cookie: cookie } : {});
  const sc = r.headers['set-cookie'];
  return { status: r.status, body: r.body, cookie: sc ? String(sc[0]).split(';')[0] : cookie };
}

// ---------------------------------------------------------------- a y-websocket-like client (answers close frames: the ws package)
function client(port, cookie, clientID) {
  const doc = new Y.Doc();
  if (clientID) doc.clientID = clientID;
  const aw = new awarenessProtocol.Awareness(doc);
  aw.setLocalState(null);
  const headers = cookie ? { Cookie: cookie } : {};
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws/' + SHEET, { headers });
  ws.binaryType = 'arraybuffer';
  const c = { doc, aw, ws, open: false, closed: null };
  ws.on('open', () => {
    c.open = true;
    const e = encoding.createEncoder(); encoding.writeVarUint(e, 0); syncProtocol.writeSyncStep1(e, doc); ws.send(encoding.toUint8Array(e));
  });
  ws.on('message', (data) => {
    const dec = decoding.createDecoder(new Uint8Array(data));
    const type = decoding.readVarUint(dec);
    if (type === 0) {
      const e = encoding.createEncoder(); encoding.writeVarUint(e, 0);
      syncProtocol.readSyncMessage(dec, e, doc, 'server');
      if (encoding.length(e) > 1 && ws.readyState === ws.OPEN) ws.send(encoding.toUint8Array(e));
    } else if (type === 1) {
      awarenessProtocol.applyAwarenessUpdate(aw, decoding.readVarUint8Array(dec), 'server');
    }
  });
  ws.on('close', (code) => { c.closed = { code, at: Date.now() }; });
  ws.on('error', () => { if (!c.closed) c.closed = { code: -1, at: Date.now() }; });
  c.sendPresence = (state) => {
    aw.setLocalState(state);
    const e = encoding.createEncoder(); encoding.writeVarUint(e, 1);
    encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(aw, [doc.clientID]));
    ws.send(encoding.toUint8Array(e));
  };
  return c;
}

// ---------------------------------------------------------------- a client that never answers the close frame (raw socket)
function frame(payload) {
  const mask = crypto.randomBytes(4);
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x82, 0x80 | n]) : Buffer.from([0x82, 0x80 | 126, n >> 8, n & 255]);
  const body = Buffer.alloc(n);
  for (let i = 0; i < n; i++) body[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([head, mask, body]);
}
function rawClient(port, cookie) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1');
    const c = { sock, closedAt: null };
    let buf = '';
    sock.on('connect', () => {
      sock.write(['GET /ws/' + SHEET + ' HTTP/1.1', 'Host: 127.0.0.1:' + port, 'Upgrade: websocket', 'Connection: Upgrade',
        'Sec-WebSocket-Key: ' + crypto.randomBytes(16).toString('base64'), 'Sec-WebSocket-Version: 13', 'Cookie: ' + cookie, '', ''].join('\r\n'));
    });
    const onData = (d) => {
      buf += d.toString('latin1');
      if (buf.indexOf('\r\n\r\n') < 0) return;
      sock.removeListener('data', onData);
      sock.on('data', () => { /* frames, close frames included: never answered */ });
      if (/^HTTP\/1\.1 101/.test(buf)) resolve(c); else reject(new Error('no upgrade: ' + buf.slice(0, 40)));
    };
    sock.on('data', onData);
    sock.on('close', () => { c.closedAt = Date.now(); });
    sock.on('error', () => { /* the close above counts */ });
    c.sendUpdate = (key) => {
      const d = new Y.Doc(); d.getMap('nodes').set(key, { text: key });
      const e = encoding.createEncoder(); encoding.writeVarUint(e, 0); syncProtocol.writeUpdate(e, Y.encodeStateAsUpdate(d));
      if (!sock.destroyed) sock.write(frame(Buffer.from(encoding.toUint8Array(e))));
    };
  });
}

// ---------------------------------------------------------------- the cases
async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vthink-share-sessions-'));
  const srv = await startServer(tmp);
  HOST_PORT = srv.port;
  const opened = [];
  try {
    const host = client(HOST_PORT, null); opened.push(host);
    await until(() => host.open, 10000);

    // (1) re-issue: the cut-off connection is closed soon and what it sends after the cut does not reach the sheet
    let st = await control('start', { sheet: SHEET, ttlSec: 0 });
    let g = await enter(st);
    const raw = await rawClient(sharePort(st), g.cookie);
    raw.sendUpdate('before');
    check(await until(() => host.doc.getMap('nodes').has('before'), 5000), '(1) a guest write reaches the sheet while the guest is in');
    const t0 = Date.now();
    await control('regenerate');
    await sleep(200);
    raw.sendUpdate('after');
    await sleep(800);
    check(!host.doc.getMap('nodes').has('after'), '(1) after re-issue, a write from the cut-off connection does not reach the sheet');
    check(await until(() => raw.closedAt, 5000) && raw.closedAt - t0 < 5000, '(1) the cut-off connection is closed within a few seconds (' + (raw.closedAt ? raw.closedAt - t0 + ' ms' : 'still open') + ')');
    raw.sock.destroy();
    await control('stop');

    // (2) max people = 1: A was away, B came in; A coming back does not make two
    st = await control('start', { sheet: SHEET, ttlSec: 0, maxPeople: 1 });
    const a = await enter(st);
    check(a.status === 302, '(2) A gets in (' + a.status + ')');
    const ca = client(sharePort(st), a.cookie); opened.push(ca);
    check(await until(() => ca.open, 5000), '(2) A is connected');
    ca.ws.close();
    await until(() => ca.closed, 5000);
    const endA = Date.now() + 10000; // A no longer counts (--share-live-ms 300): wait until the host says nobody is here
    while (Date.now() < endA && JSON.parse((await req(HOST_PORT, 'GET', '/api/share/state')).body).count !== 0) await sleep(100);
    const b = await enter(st);
    check(b.status === 302, '(2) B gets in while A is away (' + b.status + ')');
    const cb = client(sharePort(st), b.cookie); opened.push(cb);
    check(await until(() => cb.open, 5000), '(2) B is connected');
    const a2 = await enter(st, a.cookie);
    check(a2.status === 403 && a2.body.includes('上限'), '(2) A opening the link again is told the limit is reached (' + a2.status + ')');
    const ca2 = client(sharePort(st), a.cookie); opened.push(ca2);
    await until(() => ca2.closed, 3000);
    check(!!ca2.closed, '(2) A reconnecting its WebSocket is not let in (' + (ca2.closed ? 'closed ' + ca2.closed.code : 'still open') + ')');
    check((await control('stop')) && true, '(2) stop');

    // (3) a kicked session asks for its state: it gets the reason
    st = await control('start', { sheet: SHEET, ttlSec: 0 });
    const k = await enter(st);
    const ck = client(sharePort(st), k.cookie); opened.push(ck);
    await until(() => ck.open, 5000);
    await sleep(300);
    const sid = (JSON.parse((await req(HOST_PORT, 'GET', '/api/share/state')).body).people[0] || {}).sid;
    const people = (await control('kick', { sid })).people || [];
    const ks = await req(sharePort(st), 'GET', '/api/share/state', { Cookie: k.cookie });
    let kj = null; try { kj = JSON.parse(ks.body); } catch (e) { /* not JSON */ }
    check(ks.status === 200 && kj && kj.ended && kj.ended.reason === 'kicked', '(3) the state of a kicked session answers with the reason (' + ks.status + ' ' + String(ks.body).slice(0, 60) + ')');
    check(people.length === 0, '(3) the kicked guest is not listed');
    await control('stop');

    // (4) a presence sent again over a newer connection goes when that connection closes, even if the older one is still open
    const watcher = client(HOST_PORT, null, 900001); opened.push(watcher);
    const w1 = client(HOST_PORT, null, 900111); opened.push(w1);
    await until(() => watcher.open && w1.open, 5000);
    w1.sendPresence({ user: { name: 'p', color: '#123456' } });
    check(await until(() => watcher.aw.getStates().has(900111), 5000), '(4) the presence is seen');
    const w2 = client(HOST_PORT, null, 900111); opened.push(w2);
    await until(() => w2.open, 5000);
    w2.aw.meta.set(900111, { clock: w1.aw.meta.get(900111).clock, lastUpdated: Date.now() });
    w2.sendPresence({ user: { name: 'p2', color: '#123456' } });
    check(await until(() => { const s = watcher.aw.getStates().get(900111); return s && s.user && s.user.name === 'p2'; }, 5000), '(4) the presence sent over the newer connection is seen');
    w2.ws.close();
    check(await until(() => !watcher.aw.getStates().has(900111), 10000), '(4) when the newer connection closes, the presence goes at once (the old way kept it about 30 s)');

    // (5) the address changes (simulated 127.0.0.1 -> 127.0.0.2) and the first two openings fail
    st = await control('start', { sheet: SHEET, ttlSec: 0 });
    const oldReach = st.urls.reach;
    const m = await enter(st);
    const cm = client(sharePort(st), m.cookie); opened.push(cm);
    await until(() => cm.open, 5000);
    await control('_sim', { failOpen: 2, address: '127.0.0.2' });
    let bad = 0, seen = 0, moved = null;
    const end5 = Date.now() + 30000;
    while (Date.now() < end5) { // every state that says "open" names a listener that answers
      const s5 = JSON.parse((await req(HOST_PORT, 'GET', '/api/share/state')).body);
      if (s5.open) {
        seen++;
        const r = await reach(s5.urls.reach);
        if (r !== 200) { // the switch may have happened between reading the state and asking: only a listener STILL named counts
          const again = JSON.parse((await req(HOST_PORT, 'GET', '/api/share/state')).body);
          if (again.open && again.urls && again.urls.reach === s5.urls.reach && (await reach(s5.urls.reach)) !== 200) bad++;
        }
        if (s5.address === '127.0.0.2' && r === 200 && !s5.moveFails) { moved = s5; break; }
      }
      await sleep(100);
    }
    check(seen > 0 && bad === 0, '(5) while moving, "open" always names a listener that answers (' + bad + ' of ' + seen + ' did not)');
    check(!!moved, '(5) after the failed tries, the share is open on the new address');
    await until(() => cm.closed, 10000); // the close frame reaches the guest a moment after the state says moved
    check(!!cm.closed && cm.closed.code === 4405, '(5) the guest of the old listener is told the address moved (' + (cm.closed ? cm.closed.code : 'still open') + ')');
    let oldGone = false; // closing the old listener completes a moment after the switch
    for (const end = Date.now() + 10000; !oldGone && Date.now() < end; await sleep(100)) oldGone = (await reach(oldReach)) !== 200;
    check(oldGone, '(5) the old listener is gone');
    await control('stop');

    // (6) the new listener can never be opened: the share ends with the reason
    await control('_sim', { address: null, failOpen: 0 });
    st = await control('start', { sheet: SHEET, ttlSec: 0 });
    await control('_sim', { failOpen: 1000, address: '127.0.0.2' });
    let s6 = null;
    const end6 = Date.now() + 30000;
    while (Date.now() < end6) { s6 = JSON.parse((await req(HOST_PORT, 'GET', '/api/share/state')).body); if (!s6.open) break; await sleep(100); }
    check(s6 && !s6.open && s6.ended && s6.ended.reason === 'unbound', '(6) the share ends with the reason "unbound" (' + JSON.stringify(s6 && { open: s6.open, ended: s6.ended }) + ')');
    await control('_sim', { failOpen: 0, address: null });
  } finally {
    for (const c of opened) { try { c.ws.terminate(); } catch (e) { /* ignore */ } }
    srv.proc.kill();
    await sleep(300);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

main().then(() => { console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); },
  (e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
