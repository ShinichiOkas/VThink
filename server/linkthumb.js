// Link nodes: the page title and a picture ("thumbnail") of the page behind a pasted URL, made on the host PC.
//
//   POST /api/link {url, sheet, refresh?}  header X-VThink: 1        the ONLY thing that starts work (a GET can be fired by any web page)
//        200 {state:'ok', hash, title, thumb:bool, v}   known (cached in <data-dir>/thumbs/link-<sha256(url)>.png / .json)
//        202 {state:'pending'}                          queued / being made: ask again in a moment
//        200 {state:'none', why}                        no picture / title will come (off, private address, no browser, failed ...)
//   GET  /linkthumb/<sha256>.png?sheet=<name>[&v=..]    the cached picture only (never starts work)
//   GET  /api/linkthumbs                                 {enabled, private, detected, browser, profileDirs}        (host page only)
//   POST /api/linkthumbs {enabled?, private?}            host settings, header X-VThink: 1 required                (host page only)
//
// How: the host's own Microsoft Edge (or Chrome) is started headless with a throw-away profile and takes ONE screenshot of the page
// (--screenshot, 1280x800 at scale 0.5 = a 640x400 PNG; nothing but that PNG ever leaves the browser, the page is never shown to anyone as HTML).
// The page title (og:title / <title>) comes from a small fetch of ours (first 512 KB, 10 s, 5 redirects).
// This opens the page for real: the site sees a visit from the host PC in its access log.
//
// Safety (the URL may have been pasted by a guest of an invitation, and this PC is inside someone's network):
//   - only http / https; no credentials in the URL; the host can switch it all off (default ON): then NO request is made at all;
//   - SSRF: the host name is resolved by us and EVERY address must be public. Loopback, link-local (169.254.x.x incl. cloud metadata, fe80::),
//     private (10/8 172.16/12 192.168/16), CGNAT (100.64/10), unique-local (fc00::/7), 0.0.0.0, multicast / reserved are refused. The title fetch
//     connects to the address we checked (no second DNS lookup: no rebinding), and re-checks every redirect.
//     The browser does not resolve or connect by itself either: it is started with --proxy-server pointing at a tiny filtering proxy of ours
//     (listening on 127.0.0.1, one per job) that applies the same check to every request of the page (redirects, iframes, images, scripts)
//     and connects to the checked address. If the page tried anything the policy refuses, the picture is thrown away.
//   - private addresses (an intranet wiki ...) only when the host switched "社内アドレスも" on, and only for URLs the HOST's own page asked for;
//     a guest of an invitation never gets a private address fetched, and a picture made of a private page is shown to the host page only.
//   - one job at a time, a time limit, the browser WE started is killed (by its pid, then by our own profile folder name; never by image name).
// Limit: when this PC can only reach the Internet through a company proxy (a PAC file), our direct connections fail: the card stays domain-only.
'use strict';

const fs = require('fs');
const os = require('os');
const net = require('net');
const dns = require('dns');
const http = require('http');
const https = require('https');
const path = require('path');
const crypto = require('crypto');
const { execFile, execFileSync, spawn } = require('child_process');

const HASH_RE = /^[0-9a-f]{64}$/;
const MAX_URL = 2000;
const FETCH_MS = parseInt(process.env.VTHINK_LINK_FETCH_MS || '', 10) || 10000;
const SHOT_MS = parseInt(process.env.VTHINK_LINK_TIMEOUT_MS || '', 10) || 40000;
const FAIL_RETRY_MS = 10 * 60 * 1000;   // a failed page is tried again after this
const MAX_QUEUE = 20;

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

// ---------------------------------------------------------------- addresses
function parseV6(ip) { // -> 8 x 16 bit, or null
  ip = String(ip).split('%')[0].toLowerCase();
  let tail = null;
  const m4 = /(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (m4) {
    const q = m4[2].split('.').map(Number);
    if (q.length !== 4 || q.some((x) => !(x >= 0 && x <= 255))) return null;
    tail = [(q[0] << 8) | q[1], (q[2] << 8) | q[3]];
    ip = m4[1] + '0:0';
  }
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const parse = (s) => (s === '' ? [] : s.split(':').map((h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN)));
  const a = parse(halves[0]), b = halves.length === 2 ? parse(halves[1]) : [];
  let out;
  if (halves.length === 2) { const fill = 8 - a.length - b.length; if (fill < 0) return null; out = a.concat(new Array(fill).fill(0), b); } else out = a;
  if (out.length !== 8 || out.some((x) => Number.isNaN(x))) return null;
  if (tail) { out[6] = tail[0]; out[7] = tail[1]; }
  return out;
}
function publicV4(q) { // q = [a,b,c,d]
  const [a, b, c] = q;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;       // CGNAT
  if (a === 169 && b === 254) return false;                  // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;    // benchmarking
  if (a === 198 && b === 51 && c === 100) return false;     // documentation
  if (a === 203 && b === 0 && c === 113) return false;
  if (a >= 224) return false;                                // multicast, reserved, broadcast
  return true;
}
// true when `ip` is an ordinary public Internet address
function isPublicIp(ip) {
  if (net.isIPv4(ip)) return publicV4(ip.split('.').map(Number));
  if (!net.isIPv6(ip)) return false;
  const w = parseV6(ip);
  if (!w) return false;
  const v4of = (hi, lo) => [hi >> 8, hi & 255, lo >> 8, lo & 255];
  if (w.every((x) => x === 0) || (w.slice(0, 7).every((x) => x === 0) && w[7] === 1)) return false;      // :: and ::1
  if (w.slice(0, 5).every((x) => x === 0) && w[5] === 0xffff) return publicV4(v4of(w[6], w[7]));         // ::ffff:a.b.c.d
  if (w.slice(0, 6).every((x) => x === 0)) return false;                                                 // ::a.b.c.d (deprecated)
  if (w[0] === 0x64 && w[1] === 0xff9b && w.slice(2, 6).every((x) => x === 0)) return publicV4(v4of(w[6], w[7])); // NAT64
  if (w[0] === 0x2002) return publicV4(v4of(w[1], w[2]));                                                // 6to4
  if ((w[0] & 0xffc0) === 0xfe80 || (w[0] & 0xffc0) === 0xfec0) return false;                            // link-local, site-local
  if ((w[0] & 0xfe00) === 0xfc00) return false;                                                          // unique local
  if ((w[0] & 0xff00) === 0xff00) return false;                                                          // multicast
  if (w[0] === 0x2001 && w[1] === 0x0db8) return false;                                                  // documentation
  return true;
}

// Resolve `host` and decide. -> {ok:true, address, family} | {ok:false, why:'dns'|'private'}
function resolveChecked(host, allowPrivate) {
  host = String(host || '').replace(/^\[|\]$/g, '');
  return new Promise((done) => {
    const finish = (addrs) => {
      if (!addrs || !addrs.length) return done({ ok: false, why: 'dns' });
      if (!allowPrivate && addrs.some((a) => !isPublicIp(a.address))) return done({ ok: false, why: 'private' });
      done({ ok: true, address: addrs[0].address, family: addrs[0].family, priv: addrs.some((a) => !isPublicIp(a.address)) });
    };
    if (net.isIP(host)) { finish([{ address: host, family: net.isIPv6(host) ? 6 : 4 }]); return; }
    dns.lookup(host, { all: true, verbatim: true }, (err, addrs) => finish(err ? null : addrs));
  });
}
// a `lookup` for http(s).request / net.connect that always answers with the address we already checked
function pinned(address, family) {
  return (h, o, cb) => { if (typeof o === 'function') cb = o; if (o && o.all) cb(null, [{ address, family }]); else cb(null, address, family); };
}

// ---------------------------------------------------------------- URL
function cleanUrl(s) { // -> URL or null (http / https, a host, no credentials)
  if (typeof s !== 'string' || !s || s.length > MAX_URL) return null;
  let u;
  try { u = new URL(s.trim()); } catch (e) { return null; }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname || u.username || u.password) return null;
  return u;
}
const hashOf = (href) => crypto.createHash('sha256').update(href).digest('hex');

// ---------------------------------------------------------------- the title: a small, safe fetch
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function unEntity(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' '; } catch (x) { return ' '; } }
    return ENT[e.toLowerCase()] != null ? ENT[e.toLowerCase()] : m;
  });
}
function tidy(s) { return unEntity(String(s || '')).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200); }
function decodeBody(buf, contentType) {
  let cs = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType || '');
  if (!cs) cs = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(buf.toString('latin1', 0, Math.min(buf.length, 4096)));
  try { return new TextDecoder(cs ? cs[1] : 'utf-8').decode(buf); } catch (e) { return buf.toString('utf8'); }
}
// Same result as html.match(/<meta\b[^>]*>/gi) and /<title[^>]*>([\s\S]*?)<\/title>/i, but every character is looked at a bounded number of
// times: the page is up to 512 KB of someone else's text and this runs on the server's only thread (time proportional to the length).
function titleOf(html) {
  const attr = (tag, name) => { const m = new RegExp(name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')', 'i').exec(tag); return m ? (m[2] != null ? m[2] : m[3]) : null; };
  let og = null;
  const metaRe = /<meta\b/gi;
  for (let s; (s = metaRe.exec(html));) {
    const gt = html.indexOf('>', metaRe.lastIndex);
    if (gt < 0) break; // no '>' after this start, so none after any later start either
    const t = html.slice(s.index, gt + 1);
    metaRe.lastIndex = gt + 1;
    const p = attr(t, 'property') || attr(t, 'name');
    if (p && p.toLowerCase() === 'og:title') { og = attr(t, 'content'); break; }
  }
  let title = '';
  const open = /<title/i.exec(html); // the first start decides: if it has no '>' or no close after it, no later start has one
  if (open) {
    const gt = html.indexOf('>', open.index + open[0].length);
    if (gt >= 0) {
      const closeRe = /<\/title>/gi;
      closeRe.lastIndex = gt + 1;
      const close = closeRe.exec(html);
      if (close) title = html.slice(gt + 1, close.index);
    }
  }
  return tidy(og || title);
}

// -> {ok, why?, title?, finalUrl?, status?}. `why` 'private' / 'dns' / 'bad url' = the policy said no (nothing else is tried).
async function fetchHead(url, allowPrivate) {
  let u = url;
  const t0 = Date.now();
  for (let hop = 0; hop <= 5; hop++) {
    if (Date.now() - t0 > FETCH_MS) return { ok: false, why: 'timeout' };
    const r = await resolveChecked(u.hostname, allowPrivate);
    if (!r.ok) return { ok: false, why: r.why };
    const res = await new Promise((done) => {
      const mod = u.protocol === 'https:' ? https : http;
      let finished = false;
      const end = (v) => { if (!finished) { finished = true; clearTimeout(timer); try { req.destroy(); } catch (e) { /* ignore */ } done(v); } };
      const timer = setTimeout(() => end({ err: 'timeout' }), Math.max(1000, FETCH_MS - (Date.now() - t0)));
      const req = mod.request({
        host: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || undefined, path: u.pathname + u.search, method: 'GET', lookup: pinned(r.address, r.family),
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; VThink link preview)', 'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'Accept-Language': 'ja,en;q=0.8', 'Accept-Encoding': 'identity' }
      }, (rs) => {
        if (rs.statusCode >= 300 && rs.statusCode < 400 && rs.headers.location) { rs.resume(); end({ redirect: rs.headers.location }); return; }
        const ct = String(rs.headers['content-type'] || '');
        if (!/html|xml|^$/i.test(ct)) { rs.resume(); end({ status: rs.statusCode, html: '' }); return; }
        const parts = [];
        let n = 0;
        rs.on('data', (c) => { parts.push(c); n += c.length; if (n >= 512 * 1024) end({ status: rs.statusCode, html: decodeBody(Buffer.concat(parts).subarray(0, 512 * 1024), ct) }); });
        rs.on('end', () => end({ status: rs.statusCode, html: decodeBody(Buffer.concat(parts), ct) }));
        rs.on('error', () => end({ err: 'read' }));
      });
      req.on('error', () => end({ err: 'connect' }));
      req.end();
    });
    if (res.redirect) {
      let nu;
      try { nu = new URL(res.redirect, u); } catch (e) { return { ok: false, why: 'bad url' }; }
      if ((nu.protocol !== 'http:' && nu.protocol !== 'https:') || nu.username || nu.password) return { ok: false, why: 'bad url' };
      u = nu;
      continue;
    }
    if (res.err) return { ok: false, why: res.err };
    return { ok: true, status: res.status, title: res.html ? titleOf(res.html) : '', finalUrl: u.href };
  }
  return { ok: false, why: 'redirects' };
}

// ---------------------------------------------------------------- the filtering proxy the browser is forced through (one per job)
function startProxy(allowPrivate) {
  const stats = { ok: 0, blocked: 0, failed: 0, blockedHosts: [], okHosts: new Set() };
  const socks = new Set();
  const srv = http.createServer(async (req, res) => { // plain http through the proxy: absolute-form request line
    let u;
    try { u = new URL(req.url); } catch (e) { res.writeHead(400); res.end(); return; }
    if (u.protocol !== 'http:') { res.writeHead(400); res.end(); return; }
    const r = await resolveChecked(u.hostname, allowPrivate);
    if (!r.ok) { if (r.why === 'private') { stats.blocked++; stats.blockedHosts.push(u.hostname); } else stats.failed++; res.writeHead(403); res.end('blocked'); return; }
    const headers = Object.assign({}, req.headers);
    delete headers['proxy-connection']; delete headers['proxy-authorization'];
    const up = http.request({ host: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || 80, path: u.pathname + u.search, method: req.method, headers, lookup: pinned(r.address, r.family) }, (rs) => {
      stats.ok++; stats.okHosts.add(u.hostname.toLowerCase());
      res.writeHead(rs.statusCode, rs.headers);
      rs.pipe(res);
    });
    up.on('error', () => { stats.failed++; if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  srv.on('connection', (s) => { socks.add(s); s.on('close', () => socks.delete(s)); });
  srv.on('connect', async (req, client, head) => { // https: CONNECT host:port
    const m = /^\[(.+)\]:(\d+)$/.exec(req.url) || /^(.+):(\d+)$/.exec(req.url);
    if (!m) { client.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return; }
    const r = await resolveChecked(m[1], allowPrivate);
    if (!r.ok) { if (r.why === 'private') { stats.blocked++; stats.blockedHosts.push(m[1]); } else stats.failed++; client.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    const up = net.connect({ host: r.address, port: parseInt(m[2], 10), family: r.family }, () => {
      stats.ok++; stats.okHosts.add(m[1].toLowerCase());
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) up.write(head);
      up.pipe(client); client.pipe(up);
    });
    socks.add(up);
    up.on('close', () => socks.delete(up));
    up.on('error', () => { stats.failed++; try { client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); } catch (e) { /* ignore */ } });
    client.on('error', () => up.destroy());
  });
  return new Promise((ok, ng) => {
    srv.on('error', ng);
    srv.listen(0, '127.0.0.1', () => ok({ port: srv.address().port, stats, close: () => { srv.close(); for (const s of socks) { try { s.destroy(); } catch (e) { /* ignore */ } } } }));
  });
}

// ---------------------------------------------------------------- finding the browser
function regDefault(key) {
  return new Promise((ok) => execFile('reg', ['query', key, '/ve'], { windowsHide: true, timeout: 8000 }, (err, out) => {
    const m = !err && /REG_SZ\s+(.+?)\s*$/m.exec(String(out || ''));
    ok(m ? m[1].replace(/^"|"$/g, '') : null);
  }));
}
async function findBrowser() {
  if (Object.prototype.hasOwnProperty.call(process.env, 'VTHINK_LINK_BROWSER')) { const p = process.env.VTHINK_LINK_BROWSER; return p && fs.existsSync(p) ? p : null; }
  if (process.platform !== 'win32') return null;
  const pf = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  for (const [exe, rel] of [['msedge.exe', 'Microsoft\\Edge\\Application\\msedge.exe'], ['chrome.exe', 'Google\\Chrome\\Application\\chrome.exe']]) { // Edge first (every Windows has it)
    for (const root of ['HKLM', 'HKCU']) {
      const p = await regDefault(root + '\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\' + exe);
      if (p && fs.existsSync(p)) return p;
    }
    for (const b of pf) { const p = path.join(b, rel); if (fs.existsSync(p)) return p; }
  }
  return null;
}

// Stopping the browser, and why its profile folder can stay locked after it was killed:
// a killed process keeps its open files (the profile folder) until Windows has torn it down, and that teardown runs on the process's own
// threads at the process's priority. On a busy PC (all cores taken by normal-priority work) Edge's killed processes (some of them at
// low priority 4) lingered for minutes ("exited", 1 thread left, folder still locked: EPERM; seen > 4 min). Raising such a process to HIGH
// let it finish within a second.
// Only processes of OUR browser are touched: the child we spawned (by its pid while Node still holds its handle, so the pid cannot be reused)
// and processes whose command line contains our own throw-away profile folder name. Never by image name: the user's own Edge is never touched.
function hurry(pid) { try { os.setPriority(pid, os.constants.priority.PRIORITY_HIGH); } catch (e) { /* gone already / not allowed */ } }
function killTree(pid) { return new Promise((ok) => execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 30000 }, () => ok())); }
// everything still running - or still being torn down - that was started with OUR profile folder (helper processes outlive a killed parent):
// raised to HIGH priority (see above) and stopped. Resolves to how many such processes were found (-1: the query did not finish).
// The folder name goes in through an environment variable, so this PowerShell's own command line never contains it.
function sweep(marker) {
  if (!/^vthink-link-\w{6,}$/.test(String(marker))) return Promise.resolve(0); // never an empty / foreign pattern: that would match every process
  return new Promise((ok) => {
    const q = "$m = $env:VTHINK_LINK_MARKER; $n = 0; if (-not ($m -match '^vthink-link-\\w{6,}$')) { 'found=0'; exit }; Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains($m) } | " +
      "ForEach-Object { $n++; try { Invoke-CimMethod -InputObject $_ -MethodName SetPriority -Arguments @{ Priority = [uint32]128 } | Out-Null } catch { }; Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; 'found=' + $n";
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', q], { windowsHide: true, timeout: 60000, env: Object.assign({}, process.env, { VTHINK_LINK_MARKER: marker }) },
      (err, out) => { const m = /found=(\d+)/.exec(String(out || '')); ok(m ? +m[1] : -1); });
  });
}
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms).unref());
const CLEAN_GIVE_UP_MS = 30 * 60 * 1000;  // a profile folder that still cannot be removed after this is left to the janitor (every 10 min, and at start-up)
const STALE_MS = 10 * 60 * 1000;          // the janitor removes vthink-link-* folders older than this (no job runs that long: SHOT_MS)

// ---------------------------------------------------------------- the module
function create(opts) {
  const dataDir = opts.dataDir, sheetRe = opts.sheetRe;
  const thumbDir = path.join(dataDir, 'thumbs');
  const settingsFile = path.join(dataDir, 'settings.json');
  const files = (hash) => ({ png: path.join(thumbDir, 'link-' + hash + '.png'), meta: path.join(thumbDir, 'link-' + hash + '.json') });

  // ---- host settings (read-merge-write: thumbs.js keeps its own keys in the same file) ----
  const readSettings = () => { try { return JSON.parse(fs.readFileSync(settingsFile, 'utf8')) || {}; } catch (e) { return {}; } };
  function settings() { const s = readSettings(); return { enabled: s.linkThumbs !== false, private: s.linkPrivate === true }; }
  function saveSettings(patch) {
    const s = readSettings();
    if (typeof patch.enabled === 'boolean') s.linkThumbs = patch.enabled;
    if (typeof patch.private === 'boolean') s.linkPrivate = patch.private;
    try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(settingsFile, JSON.stringify(s)); } catch (e) { console.error('linkthumb settings: ' + e.message); }
  }

  let browser = null, detected = false;
  findBrowser().then((p) => { browser = p; detected = true; console.log('linkthumb: browser ' + (p || '(none: link cards without pictures)')); }, () => { detected = true; });
  const caps = () => Object.assign(settings(), { detected, browser: !!browser });

  // ---- results ----
  const metas = new Map();           // hash -> {url, title, thumb, at, private, why?}   (memory copy of link-<hash>.json)
  const state = new Map();           // hash -> 'queued' | 'running'
  const queue = [];
  let busy = false, activePid = 0;
  const profileDirs = new Set();     // our throw-away browser profile folders that still exist (a job's, or one still being removed)

  function loadMeta(hash) {
    if (metas.has(hash)) return metas.get(hash);
    let m = null;
    try { m = JSON.parse(fs.readFileSync(files(hash).meta, 'utf8')); } catch (e) { /* none */ }
    if (m) metas.set(hash, m);
    return m;
  }
  function saveMeta(hash, m) {
    metas.set(hash, m);
    try { fs.mkdirSync(thumbDir, { recursive: true }); fs.writeFileSync(files(hash).meta, JSON.stringify(m)); } catch (e) { console.error('linkthumb: ' + e.message); }
  }

  // ---- one job ----
  let T0 = Date.now(); const dbg = (m) => { if (process.env.VTHINK_LINK_DEBUG) console.log("linkthumb[" + ((Date.now() - T0) / 1000).toFixed(1) + "s] " + m); };
  async function shoot(url, allowPrivate) {
    dbg("shoot start");
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vthink-link-'));
    const marker = path.basename(tmp);
    const out = path.join(tmp, 'shot.png');
    let proxy = null, ok = false, blocked = 0, ch = null, exited = false;
    profileDirs.add(tmp);
    // kill the browser we started (and its children: /T) while it still runs; after its own exit its pid is not ours any more (the sweep then finds what is left)
    const stopBrowser = async () => {
      if (!ch || exited) return;
      hurry(ch.pid);
      await killTree(ch.pid);
      if (!exited) { try { ch.kill('SIGKILL'); } catch (e) { /* gone */ } }
    };
    try {
      proxy = await startProxy(allowPrivate);
      const args = [
        '--headless=new', '--user-data-dir=' + path.join(tmp, 'profile'), '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
        '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--disable-domain-reliability', '--no-pings', '--mute-audio',
        '--hide-scrollbars', '--deny-permission-prompts', '--disable-notifications', '--password-store=basic', '--use-mock-keychain',
        '--proxy-server=http://127.0.0.1:' + proxy.port, '--proxy-bypass-list=<-loopback>',
        '--force-device-scale-factor=0.5', '--window-size=1280,800', '--virtual-time-budget=8000', '--screenshot=' + out, url.href
      ];
      await new Promise((done) => {
        ch = spawn(browser, args, { windowsHide: true, stdio: 'ignore' });
        activePid = ch.pid;
        let finished = false, stopping = false;
        const end = () => { if (!finished) { finished = true; clearTimeout(timer); clearInterval(poll); done(); } };
        const stopThenEnd = async () => { if (stopping) return; stopping = true; clearInterval(poll); await stopBrowser(); end(); }; // once (a loaded PC takes seconds per taskkill)
        const timer = setTimeout(() => { console.error('linkthumb: time limit for ' + hashOf(url.href).slice(0, 8) + ': stopping the browser'); stopThenEnd(); }, SHOT_MS);
        // the browser writes the PNG and then lingers (open connections, background work): once the file is there and stopped growing, we are done with it
        let lastSize = -1;
        const poll = setInterval(() => {
          let sz = -1;
          try { sz = fs.statSync(out).size; } catch (e) { /* not yet */ }
          if (sz > 0 && sz === lastSize) stopThenEnd(); else lastSize = sz;
        }, 400);
        ch.on('exit', () => { exited = true; activePid = 0; end(); });
        ch.on('error', () => { exited = true; activePid = 0; end(); });
      });
      dbg("browser done"); blocked = proxy.stats.blocked;
      if (blocked) console.error('linkthumb: the page asked for a refused address (' + proxy.stats.blockedHosts.slice(0, 3).join(', ') + '): no picture');
      ok = !blocked && proxy.stats.okHosts.has(url.hostname.toLowerCase()) && fs.existsSync(out) && fs.statSync(out).size > 500;
      return ok ? fs.readFileSync(out) : null;
    } finally {
      dbg("cleanup start"); if (proxy) proxy.close();
      await stopBrowser();
      activePid = 0;
      // the profile folder goes; when a process of the browser still holds it, look for such processes by OUR folder name (never by image name),
      // hurry and stop them, and try again until it is gone
      // (in the background: a loaded PC takes a while to let go of the folder; the picture is not held back for it)
      removeFolder(tmp, marker);
    }
  }
  async function removeFolder(dir, marker) {
    const t0 = Date.now();
    let sweeps = 0, lastErr = null;
    for (;;) {
      try { fs.rmSync(dir, { recursive: true, force: true }); profileDirs.delete(dir); dbg('cleaned ' + marker + ' (' + sweeps + ' sweeps, ' + (Date.now() - t0) + ' ms)'); return; } catch (e) { lastErr = e; }
      if (Date.now() - t0 > CLEAN_GIVE_UP_MS) break;
      const found = await sweep(marker);
      sweeps++;
      dbg('folder ' + marker + ' still in use (' + lastErr.code + ' ' + lastErr.path + '); sweep found ' + found);
      await sleep(Math.min(500 * 2 ** Math.min(sweeps, 7), 60000));
    }
    profileDirs.delete(dir);
    console.error('linkthumb: could not remove ' + dir + ' (' + lastErr.code + ' ' + lastErr.path + '); the janitor tries again later');
  }
  // folders that could not be removed (the server was stopped in between, or a process held them too long): at start-up and every 10 minutes
  function janitor() {
    fs.readdir(os.tmpdir(), (err, names) => {
      (names || []).filter((n) => /^vthink-link-/.test(n)).forEach((n) => {
        const d = path.join(os.tmpdir(), n);
        if (profileDirs.has(d)) return;
        try { if (Date.now() - fs.statSync(d).mtimeMs > STALE_MS) fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* still in use: next round */ }
      });
    });
  }
  janitor();
  setInterval(janitor, STALE_MS).unref();

  async function runJob(job) {
    T0 = Date.now(); dbg("job start");
    const hash = job.hash, url = job.url, allowPrivate = job.allowPrivate;
    const m = { url: url.href, title: '', thumb: false, at: Date.now(), private: false };
    try {
      const pre = await resolveChecked(url.hostname, allowPrivate);
      if (!pre.ok) { m.why = pre.why; saveMeta(hash, m); return; } // (a refusal is remembered for a while only: the host may switch private addresses on)
      m.private = !!pre.priv;
      dbg("resolved"); const head = await fetchHead(url, allowPrivate); dbg("fetched");
      if (head.ok) m.title = head.title || '';
      else if (head.why === 'private' || head.why === 'dns' || head.why === 'bad url') { m.why = head.why; saveMeta(hash, m); return; }
      if (browser) {
        const png = await shoot(url, allowPrivate);
        if (png) {
          fs.mkdirSync(thumbDir, { recursive: true });
          const tmpPng = files(hash).png + '.tmp' + process.pid;
          fs.writeFileSync(tmpPng, png);
          fs.renameSync(tmpPng, files(hash).png);
          m.thumb = true;
        } else m.why = 'no picture';
      } else m.why = 'no browser';
      if (!m.thumb) { try { fs.rmSync(files(hash).png, { force: true }); } catch (e) { /* ignore */ } }
      m.at = Date.now();
      saveMeta(hash, m);
    } catch (e) {
      console.error('linkthumb: ' + e.message);
      m.why = 'error'; m.at = Date.now();
      saveMeta(hash, m);
    }
  }
  async function pump() {
    if (busy) return;
    busy = true;
    while (queue.length) {
      const job = queue.shift();
      state.set(job.hash, 'running');
      await runJob(job);
      state.delete(job.hash);
    }
    busy = false;
  }

  function answerFor(hash, m, hostPage) {
    if (m.private && !(hostPage && settings().private)) return { state: 'none', why: 'private' }; // a picture of a private page: the host page only, and only while the host keeps the switch on
    if (!m.thumb && !m.title) return { state: 'none', why: m.why || 'none' };
    // hostOnly: this answer is for the host's page only (a private page): the page shows it but never writes it into the drawing
    return Object.assign({ state: 'ok', hash, title: m.title || '', thumb: !!m.thumb, v: m.at }, m.private ? { hostOnly: true } : null);
  }

  function apiLink(req, res, hostPage, body) {
    let j;
    try { j = JSON.parse(body); } catch (e) { json(res, 400, { error: 'bad json' }); return; }
    if (!j || !sheetRe.test(String(j.sheet || ''))) { json(res, 400, { error: 'bad sheet' }); return; }
    const u = cleanUrl(j.url);
    if (!u) { json(res, 200, { state: 'none', why: 'bad url' }); return; }
    const set = settings();
    if (!set.enabled) { json(res, 200, { state: 'none', why: 'off' }); return; }  // switched off: nothing is requested, nothing is resolved
    // private addresses: only when the host switched them on AND the host's own page made / asked for this link just now (`own`).
    // A host page that merely DISPLAYS a node (maybe pasted by a guest, who chose the URL) never fetches a private address.
    const allowPrivate = !!(hostPage && set.private && j.own === true);
    const hash = hashOf(u.href);
    const st = state.get(hash);
    if (st) { json(res, 202, { state: 'pending' }); return; }
    const m = loadMeta(hash);
    const fresh = m && (m.thumb || m.title || (Date.now() - m.at < FAIL_RETRY_MS && !(m.why === 'private' && allowPrivate)));
    if (m && fresh && !(j.refresh === true && Date.now() - m.at > 5000)) { json(res, 200, answerFor(hash, m, hostPage)); return; }
    if (queue.length >= MAX_QUEUE) { json(res, 200, { state: 'none', why: 'busy' }); return; }
    // a policy refusal answers at once (it costs one DNS lookup, no browser)
    resolveChecked(u.hostname, allowPrivate).then((pre) => {
      if (!pre.ok) { json(res, 200, { state: 'none', why: pre.why }); return; }
      if (state.get(hash)) { json(res, 202, { state: 'pending' }); return; }
      state.set(hash, 'queued');
      queue.push({ hash, url: u, allowPrivate });
      pump();
      json(res, 202, { state: 'pending' });
    });
  }

  function serveThumb(req, res, hash, sheet, hostPage) {
    if (req.method !== 'GET') { json(res, 405, { error: 'GET only' }); return; }
    if (!sheetRe.test(sheet)) { json(res, 400, { error: 'bad sheet' }); return; }
    const m = loadMeta(hash);
    if (!m || !m.thumb || (m.private && !(hostPage && settings().private))) { json(res, 404, { state: 'none' }); return; } // no sidecar = not known to be public: not served
    fs.readFile(files(hash).png, (err, buf) => {
      if (err) { json(res, 404, { state: 'none' }); return; }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': buf.length, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=300' });
      res.end(buf);
    });
  }

  function readBody(req, cb) {
    let body = '';
    req.on('data', (c) => { if (body.length < 8192) body += c; });
    req.on('end', () => cb(body));
  }

  // returns true when the request was one of ours
  function handle(req, res, p, url, hostPage) {
    if (p === '/api/link') {
      if (req.method !== 'POST') { json(res, 405, { error: 'POST only' }); return true; }
      if (req.headers['x-vthink'] !== '1') { json(res, 403, { error: 'missing header' }); return true; }
      readBody(req, (body) => apiLink(req, res, hostPage, body));
      return true;
    }
    if (p.startsWith('/linkthumb/')) {
      const mm = /^\/linkthumb\/([0-9a-f]{64})\.png$/.exec(p);
      if (!mm) { json(res, 400, { error: 'bad hash' }); return true; }
      serveThumb(req, res, mm[1], url.searchParams.get('sheet') || '', hostPage);
      return true;
    }
    if (hostPage && p === '/api/linkthumbs') {
      if (req.method === 'GET') { json(res, 200, Object.assign(caps(), { profileDirs: profileDirs.size })); return true; } // (profileDirs: tests wait for the background clean-up)
      if (req.method === 'POST') {
        if (req.headers['x-vthink'] !== '1') { json(res, 403, { error: 'missing header' }); return true; }
        readBody(req, (body) => {
          let j = null;
          try { j = JSON.parse(body); } catch (e) { /* bad */ }
          if (!j || (typeof j.enabled !== 'boolean' && typeof j.private !== 'boolean')) { json(res, 400, { error: 'enabled / private: true|false' }); return; }
          saveSettings(j);
          json(res, 200, caps());
        });
        return true;
      }
      json(res, 405, { error: 'GET or POST' });
      return true;
    }
    return false;
  }

  // the browser we started must not outlive the server
  process.on('exit', () => { if (activePid) { try { execFileSync('taskkill', ['/PID', String(activePid), '/T', '/F'], { windowsHide: true, timeout: 8000, stdio: 'ignore' }); } catch (e) { /* ignore */ } } });

  return { handle, caps };
}

module.exports = { create, isPublicIp, cleanUrl, _startProxy: startProxy, _fetchHead: fetchHead, _titleOf: titleOf, _decodeBody: decodeBody }; // (_startProxy, _fetchHead: tests/e2e/s7_linknode.py; _titleOf, _decodeBody: tests/unit/linkthumb_title.test.js)
