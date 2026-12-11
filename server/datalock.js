// One server per data folder (review S-11): <data-dir>/vthink.lock holds {pid, port, boot} of the server using it.
//
//   const l = datalock.acquire(dataDir, { port, boot })      // { ok: true, update(fields), release() } or { ok: false, held }
//   datalock.acquire(dataDir, info, { force: true })          // take it over (the holder is gone or does not answer)
//
// A lock whose process is gone (a server stopped hard, a crash) is taken over by itself. When the process is alive, the caller
// decides (server/main.js asks that port's /api/ping for the same boot token: Windows reuses process ids). release() removes the
// file only while it still names this server. If the file cannot be made at all (a read-only folder), the server still starts.
'use strict';

const fs = require('fs');
const path = require('path');

const FILE = 'vthink.lock';

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } // EPERM: it exists, it is just not ours
}

function read(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8')); } catch (e) { return null; }
}

function acquire(dir, info, opts) {
  const file = path.join(dir, FILE);
  const me = { pid: process.pid, port: (info && info.port) || 0, boot: (info && info.boot) || '', at: Date.now() };
  const force = !!(opts && opts.force);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(me), { flag: 'wx' });
      return handle(file, me);
    } catch (e) {
      if (e.code !== 'EEXIST') {
        console.error('data folder lock: could not write ' + file + ': ' + e.message + ' (starting without it)');
        return { ok: true, update() {}, release() {} };
      }
    }
    const held = read(dir);
    if (held && held.pid !== process.pid && alive(held.pid) && !force) return { ok: false, held };
    try { fs.unlinkSync(file); } catch (e) { /* someone else removed it */ } // gone, unreadable, ours from before, or taken over
  }
  return { ok: false, held: read(dir) || {} };
}

function handle(file, me) {
  const ours = () => { try { const l = JSON.parse(fs.readFileSync(file, 'utf8')); return l.pid === me.pid && l.boot === me.boot; } catch (e) { return false; } };
  return {
    ok: true,
    update(fields) { // e.g. the port actually listened on
      if (!ours()) return;
      Object.assign(me, fields);
      try { fs.writeFileSync(file, JSON.stringify(me)); } catch (e) { /* ignore */ }
    },
    release() { if (ours()) { try { fs.unlinkSync(file); } catch (e) { /* ignore */ } } }
  };
}

module.exports = { acquire, read, alive, FILE };
