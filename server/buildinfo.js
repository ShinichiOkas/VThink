// Build info for the version badge / stale detection.
//   version   : package.json "version"
//   commit    : git short hash ('unknown' if git is unavailable), dirty: working tree has changes
//   branch    : git branch name
//   codeTime  : newest mtime among server/*.js and web/** (= the build time), fresh on every call
//   startedAt : when this server process started
// bootCodeTime is codeTime at server start: if codeTime is newer later, the process runs old code.
// VTHINK_CODE_ROOT (tests only) makes codeTime read server/ and web/ under another folder (a copy), so a test can move
// the build time without touching the real files. version / commit / branch still come from root.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function git(root, args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  } catch (e) { return null; }
}

function newestMtime(dir, filter) {
  let best = 0;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return 0; }
  for (const ent of entries) {
    const p = path.join(dir, ent.name);
    try {
      if (ent.isDirectory()) best = Math.max(best, newestMtime(p, filter));
      else if (!filter || filter(ent.name)) best = Math.max(best, fs.statSync(p).mtimeMs);
    } catch (e) { /* file vanished while scanning */ }
  }
  return best;
}

function create(root) {
  let version = 'unknown';
  try { version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version || 'unknown'; } catch (e) { /* ignore */ }
  const commit = git(root, ['rev-parse', '--short', 'HEAD']) || 'unknown';
  const status = git(root, ['status', '--porcelain']);
  const dirty = status === null ? null : status.length > 0;
  const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown';
  const startedAt = new Date().toISOString();
  const codeRoot = process.env.VTHINK_CODE_ROOT || root;

  function codeTimeMs() {
    return Math.max(
      newestMtime(path.join(codeRoot, 'server'), (n) => n.endsWith('.js')),
      newestMtime(path.join(codeRoot, 'web'), null)
    );
  }
  const iso = (ms) => (ms ? new Date(ms).toISOString() : 'unknown');
  const bootCodeTime = iso(codeTimeMs());

  return {
    bootCodeTime,
    get() {
      return { version, commit, dirty, branch, codeTime: iso(codeTimeMs()), startedAt };
    },
    line() {
      const b = this.get();
      return 'VThink v' + b.version + ' | ' + b.commit + (b.dirty ? '+dirty' : '') + ' (' + b.branch + ') | code ' + b.codeTime + ' | started ' + b.startedAt;
    }
  };
}

module.exports = { create };
