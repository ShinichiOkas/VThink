// Stage 6a: temporary LAN sharing ("invite"). See docs/stage6-invite-notes.md.
//
// - The host UI always lives on the loopback listener (server/main.js). Only while a share
//   is open, a SECOND listener is opened on one chosen network interface (random port).
// - Its public surface: /j/<token> (enter), then that sheet's page/assets/ws/blob, /__reach.
// - The share listener is closed (and its websockets cut) on stop / expiry / host leaving /
//   process exit. Control API (/api/share/*) exists on loopback only (control token + Host/Origin).
'use strict';
const ICON_SVG_RE = /^\/icons\/svg\/[A-Za-z0-9_.-]+\.svg$/;

const http = require('http');
const os = require('os');
const dns = require('dns');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { WebSocketServer } = require('ws');

// websocket close codes the guest page understands
const CLOSE = { kicked: 4401, expired: 4402, ended: 4403, revoked: 4404, moved: 4405, full: 4406, unbound: 4403 }; // 4400-4499: y-websocket stops reconnecting
const REASON_TEXT = {
  kicked: 'ホストによりこのセッションから外されました。',
  expired: '共有の期限が切れました。ホストに新しいリンクを頼んでください。',
  ended: 'ホストが共有を終了しました。',
  revoked: 'このリンクは無効になりました。ホストに新しいリンクを頼んでください。',
  moved: 'ホストの接続先が変わりました。新しいリンクを受け取ってください。',
  unbound: 'ホストの接続先が変わり、共有を開き直せませんでした。ホストに新しいリンクを頼んでください。',
  full: '参加人数の上限に達しています。'
};
const DROP_GRACE_MS = 1000; // a connection told to close is cut for good after this, answered or not
const MOVE_TRIES = 3;       // the new listener after an address change: this many failed openings in a row end the share

function classify(addr) {
  const p = addr.split('.').map(Number);
  if (p[0] === 127) return 'loopback';
  if (p[0] === 169 && p[1] === 254) return 'linklocal';
  if (p[0] === 10) return 'private';
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return 'private';
  if (p[0] === 192 && p[1] === 168) return 'private';
  return 'other';
}

function parseCookies(h) {
  const o = {};
  String(h || '').split(';').forEach((kv) => {
    const i = kv.indexOf('=');
    if (i > 0) o[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
  });
  return o;
}

function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function rid() { return crypto.randomBytes(16).toString('base64url'); }

function infoPage(res, code, text) {
  const body = '<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">' +
    '<title>VThink</title><style>body{font:16px system-ui,sans-serif;margin:0;display:flex;align-items:center;justify-content:center;height:100vh;background:#f4f4f4}' +
    '.b{background:#fff;border:1px solid #ccc;border-radius:8px;padding:28px 36px;max-width:420px}h1{font-size:18px;margin:0 0 12px}</style></head>' +
    '<body><div class="b"><h1>VThink</h1><p id="msg">' + text.replace(/[<>&]/g, '') + '</p></div></body></html>';
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.end(body);
}

function create(env) {
  const opts = env.opts;
  const controlToken = crypto.randomBytes(16).toString('hex');
  const watchMs = opts.shareWatchMs || 3000;

  let share = null;      // the open share, or null
  let lastEnded = null;  // {reason, at} of the last closed share (shown once to the host)
  let simAddress = null; // test mode: pretend the interface now has this address
  let simFailOpen = 0;   // test mode: this many next listener openings fail
  let graceTimer = null;
  const hostConns = new Set();
  const hits = new Map(); // /j/ rate limit: remote -> {n, t}

  // ---------- interfaces ----------
  function localAddrs() {
    const s = new Set(['127.0.0.1', '::1']);
    const o = os.networkInterfaces();
    for (const k of Object.keys(o)) for (const a of o[k]) s.add(a.address);
    return s;
  }

  function listInterfaces() {
    if (opts.shareBind) {
      const addr = simAddress || opts.shareBind;
      return [{ name: 'test', address: addr, cls: 'test', preselect: true }];
    }
    const out = [];
    const o = os.networkInterfaces();
    for (const name of Object.keys(o)) {
      for (const a of o[name]) {
        if (a.family !== 'IPv4' || a.internal) continue;
        const cls = classify(a.address);
        if (cls === 'linklocal' || cls === 'loopback') continue;
        out.push({ name, address: a.address, cls, preselect: false });
      }
    }
    const first = out.find((x) => x.cls === 'private');
    if (first) first.preselect = true; // only private ones are ever preselected
    return out;
  }

  // ---------- host-facing state ----------
  // A session counts while it has a connection, or had one very recently (reload / redirect gap).
  function live(s) { return !s.ended && (s.wsSet.size > 0 || Date.now() - (s.lastSeen || s.createdAt) < (opts.shareLiveMs != null ? opts.shareLiveMs : 30000)); }

  function participants() {
    if (!share) return [];
    const list = [];
    for (const s of share.sessions.values()) {
      if (!live(s)) continue;
      const who = env.whoOf(share.sheet, s.wsSet);
      list.push({ sid: s.sid, name: who.name || '（入室中）', color: who.color || '#888', connected: s.wsSet.size > 0 });
    }
    return list;
  }

  function activeCount() {
    if (!share) return 0;
    let n = 0;
    for (const s of share.sessions.values()) if (live(s)) n++;
    return n;
  }

  // May this session (null: a new one) be in now? Entering (/j/) and the WebSocket both ask here. The max-people limit counts the
  // OTHER live sessions: a session that still counts keeps its place, one that was away long enough takes a free place or none.
  function admit(sh, s) {
    if (s && s.ended) return false;
    if (!sh.maxPeople || (s && live(s))) return true;
    let n = 0;
    for (const o of sh.sessions.values()) if (o !== s && live(o)) n++;
    return n < sh.maxPeople;
  }

  // Ends a session and cuts its connections: told why (the close code), then cut for good shortly after even if the other end never
  // answers. From the moment of the call, the sheet takes nothing more from them (server/main.js reads only open connections).
  function dropSession(s, reason) {
    if (!s.ended) s.ended = { reason, at: Date.now() };
    const code = CLOSE[s.ended.reason] || CLOSE.ended;
    for (const ws of Array.from(s.wsSet)) dropWs(ws, code, s.ended.reason);
  }
  function dropWs(ws, code, reason) {
    try { ws.close(code, reason); } catch (e) { /* ignore */ }
    setTimeout(() => { try { ws.terminate(); } catch (e) { /* ignore */ } }, DROP_GRACE_MS).unref();
  }

  function stateForHost() {
    const st = {
      role: 'host', open: !!share, controlToken, now: Date.now(), testMode: !!opts.shareTest,
      interfaces: listInterfaces(), ended: lastEnded
    };
    if (share) {
      Object.assign(st, {
        sheet: share.sheet, startedAt: share.startedAt, expiresAt: share.expiresAt, address: share.address,
        iface: share.iface, port: share.port, maxPeople: share.maxPeople, urls: share.urls,
        people: participants(), count: activeCount(), ipChange: share.ipChange, moveFails: share.moveFails,
        diag: { selfTest: share.selfTest, fw: share.fw, external: share.external, warnings: warnings() }
      });
    }
    return st;
  }

  function warnings() {
    const w = [];
    if (!share) return w;
    if (share.selfTest && !share.selfTest.ok) {
      w.push('この PC から共有 URL へ接続できませんでした（' + share.selfTest.code + '）。VPN クライアントやファイアウォールなど、どこかが止めている可能性が高く、他の端末からも届かないと思われます（原因までは分かりません）。');
      if (listInterfaces().some((c) => c.name !== share.iface && c.cls === 'other')) w.push('VPN に接続中の可能性があります。VPN クライアントがローカル LAN への接続を止めることがあります。VPN を切るか、VPN 側のネットワークを選んでみてください。');
    }
    if (share.fw && share.fw.blockInbound) w.push('Windows の受信は既定でブロックです。初回に出る Windows のダイアログで「許可」が要ることがあります（管理者の承認が必要な場合があります）。');
    if (share.iface && share.cls === 'other') w.push('選んだネットワークはプライベート以外（VPN の可能性）です。同じネットワークの人にだけ届きます。');
    if (share.external.hits === 0) w.push('外から届いた形跡はまだありません。別の端末で診断用の URL（/__reach）を開いて確かめてください。');
    return w;
  }

  function stateForGuest(session) {
    return { role: 'guest', sheet: session ? session.sheet : null, ended: session && session.ended ? session.ended : null, expiresAt: share ? share.expiresAt : null, now: Date.now() };
  }

  // ---------- diagnostics ----------
  function selfTest(sh) {
    const t0 = Date.now();
    const req = http.get({ host: sh.address, port: sh.port, path: '/__reach', timeout: 3000, agent: false }, (res) => {
      res.resume();
      res.on('end', () => { sh.selfTest = { ok: res.statusCode === 200, code: 'HTTP ' + res.statusCode, ms: Date.now() - t0 }; });
    });
    req.on('error', (e) => { sh.selfTest = { ok: false, code: e.code || e.message, ms: Date.now() - t0 }; });
    req.on('timeout', () => { req.destroy(); sh.selfTest = { ok: false, code: 'ETIMEDOUT', ms: Date.now() - t0 }; });
  }

  function firewallCheck(sh) {
    if (process.platform !== 'win32') { sh.fw = { checked: false }; return; }
    execFile('netsh', ['advfirewall', 'show', 'currentprofile'], { timeout: 4000, windowsHide: true }, (err, stdout) => {
      if (err) { sh.fw = { checked: false }; return; }
      const t = String(stdout);
      sh.fw = { checked: true, blockInbound: /BlockInbound/i.test(t) }; // 'LocalFirewallRules N/A (GPO-store only)' is netsh's normal wording: not used
    });
  }

  function nameUrl(sh) {
    // PC-name URL only when the name really resolves to the chosen address (multi-homed PCs resolve to many).
    const host = os.hostname();
    dns.lookup(host, { all: true, family: 4 }, (err, list) => {
      if (err || !share || share !== sh) return;
      if (list.some((x) => x.address === sh.address)) {
        sh.urls.secondary = 'http://' + host + ':' + sh.port + '/j/' + sh.token;
        sh.hostName = host;
      }
    });
  }

  function isExternal(addr) {
    const a = String(addr || '').replace(/^::ffff:/, '');
    return !localAddrs().has(a);
  }

  function buildUrls(sh) {
    const base = 'http://' + sh.address + ':' + sh.port;
    sh.urls = { primary: base + '/j/' + sh.token, secondary: sh.hostName ? 'http://' + sh.hostName + ':' + sh.port + '/j/' + sh.token : null, reach: base + '/__reach' };
  }

  // ---------- the share listener ----------
  function newSession(sh, remote) {
    const s = { sid: rid(), sheet: sh.sheet, wsSet: new Set(), ended: null, createdAt: Date.now(), remote };
    sh.sessions.set(s.sid, s);
    return s;
  }

  function sessionOf(sh, req) {
    const c = parseCookies(req.headers.cookie)['vts' + sh.port];
    if (!c) return null;
    return sh.sessions.get(c) || null;
  }

  // whatever a guest sends, a failure answers that request only (500) and never stops the host's server
  function shareHandler(sh) {
    const inner = shareHandlerInner(sh);
    return (req, res) => {
      try { inner(req, res); }
      catch (e) {
        console.error('share request failed: ' + (e && e.stack || e));
        try { if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end(); } catch (e2) { /* ignore */ }
      }
    };
  }
  function shareHandlerInner(sh) {
    return (req, res) => {
      let url;
      try { url = new URL(req.url, 'http://x'); } catch (e) { res.writeHead(400); res.end(); return; }
      let p;
      try { p = decodeURIComponent(url.pathname); } catch (e) { res.writeHead(400); res.end(); return; }
      // the sheet id is case-insensitive (C-05): "?sheet=" in another case means this invitation's sheet, written the canonical way
      const qs = url.searchParams.get('sheet');
      if (qs && qs !== sh.sheet && qs.toLowerCase() === sh.sheet.toLowerCase()) url.searchParams.set('sheet', sh.sheet);
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      // the state answers every session this listener knows, ended ones too: the guest page shows why it is over (C-12)
      if (p === '/api/share/state') {
        const known = sessionOf(sh, req);
        if (known) {
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(stateForGuest(known)));
          return;
        }
      }
      if (share !== sh) { infoPage(res, 410, REASON_TEXT.ended); return; }

      if (p === '/__reach') {
        if (isExternal(req.socket.remoteAddress)) {
          sh.external.hits++; sh.external.lastFrom = String(req.socket.remoteAddress).replace(/^::ffff:/, ''); sh.external.lastAt = Date.now();
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end('<!DOCTYPE html><meta charset="utf-8"><title>VThink</title><p style="font:18px system-ui;padding:24px">VThink のホストに届きました。</p>');
        return;
      }

      const mj = /^\/j\/([^/]+)\/?$/.exec(p);
      if (mj) { enter(sh, req, res, mj[1]); return; }

      const session = sessionOf(sh, req);
      if (!session) { infoPage(res, 403, 'このリンクは使えません。ホストに招待リンクを頼んでください。'); return; }
      if (session.ended) { infoPage(res, 410, REASON_TEXT[session.ended.reason] || REASON_TEXT.ended); return; }
      if (p === '/api/ping') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(env.pingBody()));
        return;
      }
      if (p === '/vendor/yjs.js') {
        res.writeHead(200, { 'Content-Type': env.TYPES['.js'], 'Cache-Control': 'no-cache' });
        res.end(env.VENDOR_JS);
        return;
      }
      if (p === '/blob' || p.startsWith('/blob/')) {
        if (url.searchParams.get('sheet') !== sh.sheet) { res.writeHead(403); res.end(); return; }
        if (env.handleBlob(req, res, p, url)) return;
      }
      if (p.startsWith('/thumb/')) { // thumbnails of this sheet's attachments (server/thumbs.js: strict hash, its own sheet only)
        if (url.searchParams.get('sheet') !== sh.sheet) { res.writeHead(403); res.end(); return; }
        if (env.handleThumb(req, res, p, url)) return;
      }
      if (p === '/api/link' || p.startsWith('/linkthumb/')) { // link nodes (server/linkthumb.js): POST needs the header, the picture is cache-only; the picture must be asked for with this invitation's sheet
        if (p !== '/api/link' && url.searchParams.get('sheet') !== sh.sheet) { res.writeHead(403); res.end(); return; }
        if (env.handleLink(req, res, p, url)) return;
      }
      const ms = /^\/s\/([^/]+)\/?$/.exec(p);
      if (ms) {
        if (ms[1].toLowerCase() !== sh.sheet.toLowerCase()) { infoPage(res, 403, 'この招待では開けないシートです。'); return; }
        if (ms[1] !== sh.sheet) { res.writeHead(302, { Location: '/s/' + sh.sheet, 'Cache-Control': 'no-store' }); res.end(); return; }
        env.sendFile(res, path.join(env.WEB, 'index.html'));
        return;
      }
      if (p === '/' ) { res.writeHead(302, { Location: '/s/' + sh.sheet }); res.end(); return; }
      if (p === '/app.css' || p === '/icons.css' || p.startsWith('/js/') || p === '/icons/catalog.json' || ICON_SVG_RE.test(p)) {
        const file = path.normalize(path.join(env.WEB, p));
        if (!file.startsWith(env.WEB + path.sep)) { res.writeHead(403); res.end(); return; }
        env.sendFile(res, file);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
    };
  }

  function enter(sh, req, res, token) {
    const remote = String(req.socket.remoteAddress || '');
    const now = Date.now();
    const h = hits.get(remote) || { n: 0, t: now };
    if (now - h.t > 60000) { h.n = 0; h.t = now; }
    h.n++; hits.set(remote, h);
    if (h.n > 20) { infoPage(res, 429, 'アクセスが多すぎます。しばらく待ってください。'); return; }

    if (!safeEq(token, sh.token)) {
      const old = sh.oldTokens.has(token);
      infoPage(res, old ? 410 : 404, old ? REASON_TEXT.revoked : 'このリンクは使えません。ホストに新しいリンクを頼んでください。');
      return;
    }
    if (sh.expiresAt && now >= sh.expiresAt) { infoPage(res, 410, REASON_TEXT.expired); return; }
    let s = sessionOf(sh, req);
    if (s && s.ended) s = null;
    if (!admit(sh, s)) { infoPage(res, 403, REASON_TEXT.full); return; }
    if (!s) s = newSession(sh, remote);
    const maxAge = sh.expiresAt ? Math.max(1, Math.ceil((sh.expiresAt - now) / 1000)) : 86400;
    res.writeHead(302, {
      'Set-Cookie': 'vts' + sh.port + '=' + s.sid + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + maxAge,
      Location: '/s/' + sh.sheet, 'Cache-Control': 'no-store'
    });
    res.end();
  }

  function openListener(sh, address) {
    return new Promise((resolve, reject) => {
      if (simFailOpen > 0) { simFailOpen--; reject(Object.assign(new Error('could not listen (test)'), { code: 'ETEST' })); return; }
      const server = http.createServer(shareHandler(sh));
      const wss = new WebSocketServer({ noServer: true });
      server.on('upgrade', (req, socket, head) => {
        const m = /^\/ws\/([^/?]+)/.exec(req.url || '');
        const session = share === sh ? sessionOf(sh, req) : null;
        const origin = req.headers.origin;
        let originOk = true;
        if (origin) { try { originOk = new URL(origin).host === req.headers.host; } catch (e) { originOk = false; } }
        if (!m || m[1].toLowerCase() !== sh.sheet.toLowerCase() || !session || session.ended || !originOk || (sh.expiresAt && Date.now() >= sh.expiresAt)) { socket.destroy(); return; }
        if (!admit(sh, session)) { // full: the page is told so (a close code), and does not try again by itself
          wss.handleUpgrade(req, socket, head, (ws) => dropWs(ws, CLOSE.full, 'full'));
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
          if (share !== sh || session.ended) { dropWs(ws, CLOSE[session.ended ? session.ended.reason : 'ended'] || CLOSE.ended, 'ended'); return; } // ended while upgrading
          session.wsSet.add(ws);
          ws.on('close', () => { session.wsSet.delete(ws); session.lastSeen = Date.now(); });
          env.onConnection(ws, sh.sheet, { kind: 'guest', sid: session.sid });
        });
      });
      server.once('error', reject);
      server.listen(0, address, () => resolve({ server, wss, port: server.address().port }));
    });
  }

  function closeListener(sh, reason) {
    for (const s of sh.sessions.values()) dropSession(s, reason);
    try { sh.server.close(); } catch (e) { /* ignore */ }
    // keep-alive sockets: the port must really go away
    setTimeout(() => { try { sh.server.closeAllConnections(); } catch (e) { /* ignore */ } }, 1200).unref();
  }

  function useListener(sh, l) { sh.server = l.server; sh.wss = l.wss; sh.port = l.port; }
  function dropListener(l) { try { l.server.close(); l.server.closeAllConnections(); } catch (e) { /* ignore */ } }

  function endShare(reason) {
    if (!share) return;
    const sh = share;
    share = null;
    sh.state = 'closed';
    clearInterval(sh.watch);
    clearTimeout(sh.expireTimer);
    clearTimeout(graceTimer); graceTimer = null;
    closeListener(sh, reason);
    lastEnded = { reason, at: Date.now() };
  }

  function armExpiry(sh) {
    clearTimeout(sh.expireTimer);
    if (!sh.expiresAt) return;
    sh.expireTimer = setTimeout(() => { if (share === sh) endShare('expired'); }, Math.max(0, sh.expiresAt - Date.now()));
  }

  function armWatch(sh) {
    sh.watch = setInterval(() => {
      if (share !== sh || sh.state !== 'open') return;
      const cur = listInterfaces();
      if (cur.some((c) => c.address === sh.address)) { sh.ipChange = null; return; }
      const same = cur.find((c) => c.name === sh.iface);
      sh.ipChange = { from: sh.address, to: same ? same.address : null, at: Date.now() };
      if (same) rebind(same.address).catch(() => {}); // a failure keeps the old address, so the next round tries again
    }, watchMs);
    sh.watch.unref();
  }

  // ---------- operations ----------
  async function start(body) {
    if (share) throw httpErr(409, 'already open');
    let sheet = String(body.sheet || '');
    if (!env.SHEET_RE.test(sheet)) throw httpErr(400, 'bad sheet');
    if (env.canonSheet) sheet = env.canonSheet(sheet); // sheet ids are case-insensitive (Windows file names): share the one that exists (C-05)
    const cands = listInterfaces();
    let c = body.iface ? cands.find((x) => x.address === body.iface) : cands.find((x) => x.preselect);
    if (!c) throw httpErr(400, 'no usable network interface' + (body.iface ? ' (not a candidate)' : ''));
    const ttl = Number(body.ttlSec);
    if (!(ttl >= 0)) throw httpErr(400, 'bad ttlSec');
    const maxPeople = body.maxPeople ? Math.max(1, Math.min(100, parseInt(body.maxPeople, 10) || 0)) : 0;
    const sh = {
      sheet, token: rid(), oldTokens: new Set(), address: c.address, iface: c.name, cls: c.cls, port: 0,
      startedAt: Date.now(), expiresAt: ttl > 0 ? Date.now() + ttl * 1000 : null, maxPeople,
      sessions: new Map(), selfTest: null, fw: null, external: { hits: 0, lastFrom: null, lastAt: null }, ipChange: null, urls: null, hostName: null,
      state: 'opening', moveFails: 0 // state: opening -> open <-> moving -> closed
    };
    share = sh; lastEnded = null;
    let l;
    try { l = await openListener(sh, c.address); }
    catch (e) { if (share === sh) share = null; sh.state = 'closed'; throw httpErr(500, 'could not open the listener: ' + (e.code || e.message)); }
    if (share !== sh) { dropListener(l); throw httpErr(409, 'stopped while opening'); } // stop during the await: never leave a listener behind
    useListener(sh, l);
    sh.state = 'open';
    buildUrls(sh);
    armExpiry(sh); armWatch(sh);
    selfTest(sh); firewallCheck(sh); nameUrl(sh);
    if (hostConns.size === 0) armGrace();
    return stateForHost();
  }

  // Moves the share to another address: the NEW listener is opened first; only when it is open does the share switch to it and the
  // old one close (its guests are told to take the new link). If it cannot be opened, nothing changes - the old listener stays,
  // the address stays the old one so the watch tries again - and after MOVE_TRIES failures in a row the share ends, with the reason.
  async function rebind(address) {
    const sh = share;
    if (!sh) throw httpErr(409, 'not open');
    if (sh.state !== 'open') throw httpErr(409, 'busy (' + sh.state + ')');
    const c = listInterfaces().find((x) => x.address === (address || '')) ;
    if (!c) throw httpErr(400, 'no such interface address');
    sh.state = 'moving';
    let l;
    try { l = await openListener(sh, c.address); }
    catch (e) {
      if (share !== sh) throw httpErr(409, 'stopped while reopening');
      sh.state = 'open';
      if (++sh.moveFails >= MOVE_TRIES) { endShare('unbound'); throw httpErr(500, 'could not reopen, sharing ended: ' + (e.code || e.message)); }
      throw httpErr(500, 'could not reopen: ' + (e.code || e.message));
    }
    if (share !== sh) { dropListener(l); throw httpErr(409, 'stopped while reopening'); }
    const old = { server: sh.server, sessions: sh.sessions };
    useListener(sh, l);
    sh.sessions = new Map(); // guests of the old listener need the new link; their sessions do not count
    sh.address = c.address; sh.iface = c.name; sh.cls = c.cls; sh.hostName = null; sh.selfTest = null;
    sh.external = { hits: 0, lastFrom: null, lastAt: null };
    sh.state = 'open'; sh.moveFails = 0;
    buildUrls(sh);
    closeListener(old, 'moved');
    selfTest(sh); nameUrl(sh);
    return stateForHost();
  }

  function regenerate() {
    const sh = share;
    if (!sh) throw httpErr(409, 'not open');
    sh.oldTokens.add(sh.token);
    sh.token = rid();
    for (const s of sh.sessions.values()) dropSession(s, 'revoked');
    buildUrls(sh);
    sh.hostName = null; nameUrl(sh);
    return stateForHost();
  }

  function kick(sid) {
    const sh = share;
    if (!sh) throw httpErr(409, 'not open');
    const s = sh.sessions.get(String(sid));
    if (!s || s.ended) throw httpErr(404, 'no such participant');
    dropSession(s, 'kicked');
    return stateForHost();
  }

  // ---------- host-leaving rule ----------
  function armGrace() {
    clearTimeout(graceTimer);
    graceTimer = setTimeout(() => { if (share && hostConns.size === 0) endShare('ended'); }, opts.shareGraceMs != null ? opts.shareGraceMs : 20000);
  }
  function noteHostWs(ws) {
    hostConns.add(ws);
    clearTimeout(graceTimer); graceTimer = null;
    ws.on('close', () => { hostConns.delete(ws); if (share && hostConns.size === 0) armGrace(); });
  }

  // ---------- loopback control API ----------
  function httpErr(status, message) { const e = new Error(message); e.status = status; return e; }

  function loopbackHostOk(req) {
    const h = String(req.headers.host || '');
    const m = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.exec(h);
    if (!m) return false;
    const o = req.headers.origin;
    if (o) { try { const u = new URL(o); if (!/^(localhost|127\.0\.0\.1|\[::1\])$/i.test(u.hostname) || u.host.toLowerCase() !== h.toLowerCase()) return false; } catch (e) { return false; } }
    return true;
  }

  function json(res, code, obj) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  }

  function readJson(req) {
    return new Promise((resolve, reject) => {
      let b = '';
      req.on('data', (c) => { b += c; if (b.length > 10000) { reject(httpErr(413, 'too large')); req.destroy(); } });
      req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(httpErr(400, 'bad json')); } });
    });
  }

  // returns true when the request was for /api/share/*
  function handleControl(req, res, p) {
    if (!p.startsWith('/api/share/')) return false;
    if (req.method === 'GET' && p === '/api/share/state') {
      const sfs = req.headers['sec-fetch-site'];
      const st = stateForHost();
      if (sfs && sfs !== 'same-origin' && sfs !== 'none') delete st.controlToken;
      json(res, 200, st);
      return true;
    }
    if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return true; }
    if (!req.headers['x-vt-control'] || !safeEq(req.headers['x-vt-control'], controlToken)) { json(res, 403, { error: 'control token required' }); return true; }
    readJson(req).then((body) => {
      switch (p) {
        case '/api/share/start': return start(body);
        case '/api/share/stop': endShare('ended'); return stateForHost();
        case '/api/share/regenerate': return regenerate();
        case '/api/share/kick': return kick(body.sid);
        case '/api/share/rebind': return rebind(body.address || (listInterfaces().find((c) => !share || c.name === share.iface) || {}).address);
        case '/api/share/_sim':
          if (!opts.shareTest) throw httpErr(404, 'not found');
          simAddress = body.address || null;
          if (body.failOpen != null) simFailOpen = Math.max(0, parseInt(body.failOpen, 10) || 0);
          return stateForHost();
        default: throw httpErr(404, 'not found');
      }
    }).then((st) => json(res, 200, st), (e) => json(res, e.status || 500, { error: e.message }));
    return true;
  }

  function stopAll() { if (share) endShare('ended'); }

  return { handleControl, loopbackHostOk, noteHostWs, stopAll, controlToken, CLOSE, state: stateForHost };
}

module.exports = { create, classify };
