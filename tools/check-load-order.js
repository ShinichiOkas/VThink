// Checks the order of the client scripts in web/index.html against what each file of web/js uses.
//
//   .tools/node/node.exe tools/check-load-order.js          prints the problems; exit code 1 when there are any
//   .tools/node/node.exe tools/check-load-order.js --map    also prints, per file, what it defines and uses at load
//
// Every web/js file is a plain <script> that adds to the global VT. Rules checked:
//   1. a file does not use, while it loads (outside any function), a VT name that only a later file defines
//   2. one VT.X is defined (VT.X = ...) in one file only
//   3. one VT.X.y / VT.X.prototype.y is assigned in one file only (a second file would replace it silently)
//   4. one app.x (the app object of main.js) is set to a function in one file only (no wrap-and-replace)
//   5. index.html loads every web/js file, and only files that exist
// Uses inside functions run after every file has loaded, so they may name a later file (that is not checked).
// Reads files only. The tests run it too (tests/unit/load_order.test.js).
'use strict';
const fs = require('fs');
const path = require('path');

// Blank out comments, and (when blankStrings) the inside of string literals, keeping length and newlines.
function strip(src, blankStrings) {
  let out = '', i = 0, last = '';
  const n = src.length;
  const reOk = () => /[(,=:\[!&|?{};+\-*%<>~^]$/.test(last) ||
    /(?:^|[^\w$.])(return|typeof|case|in|of|void|delete|throw)$/.test(out.slice(-12).replace(/\s+$/, '')) || last === '';
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') { out += ' '; i++; } continue; }
    if (c === '/' && d === '*') {
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++; }
      out += '  '; i += 2; continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const q = c; let j = i + 1;
      while (j < n && src[j] !== q) { if (src[j] === '\\') j++; j++; }
      const s = src.slice(i, j + 1);
      out += blankStrings ? q + s.slice(1, -1).replace(/[^\n]/g, ' ') + q : s;
      i = j + 1; last = q; continue;
    }
    if (c === '/' && reOk()) { // a regex literal
      let j = i + 1, cls = false;
      while (j < n && (cls || src[j] !== '/') && src[j] !== '\n') {
        if (src[j] === '\\') j++; else if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false;
        j++;
      }
      if (src[j] === '/') {
        out += '/' + ' '.repeat(j - i - 1) + '/'; i = j + 1;
        while (i < n && /[a-z]/.test(src[i])) { out += src[i]; i++; }
        last = 'x'; continue;
      }
    }
    out += c; if (!/\s/.test(c)) last = c; i++;
  }
  return out;
}

// Function bodies: [{start, bodyStart, end, iife}]. An IIFE body runs at load time.
function functions(code) {
  const fns = [];
  const re = /\bfunction\b\s*([A-Za-z_$][\w$]*)?\s*\(/g;
  let m;
  while ((m = re.exec(code))) {
    let i = re.lastIndex, depth = 1;
    while (i < code.length && depth) { if (code[i] === '(') depth++; else if (code[i] === ')') depth--; i++; }
    while (i < code.length && code[i] !== '{') i++;
    const bodyStart = i; depth = 0;
    for (; i < code.length; i++) { if (code[i] === '{') depth++; else if (code[i] === '}') { depth--; if (!depth) break; } }
    const end = i;
    const before = code.slice(Math.max(0, m.index - 90), m.index);
    const after = code.slice(end + 1, end + 8);
    const iife = (/\(\s*$/.test(before) && /^\s*\)?\s*\(/.test(after)) || /^\s*\)\s*\(/.test(after) || /=\s*\(\s*$/.test(before);
    fns.push({ start: m.index, bodyStart, end, iife: !!iife });
  }
  return fns;
}

// Problems that were there when this check was added, each with the plan step that removes it.
// Remove the line when the step is done; a new problem is never added here.
const KNOWN = [
  'VT.Editor.prototype.begin is assigned in 2 files', // K1: imagegroup.js wraps it
  'app.requestRender is set to a function in 3 files', // K1: styleops.js and imagegroup.js wrap it
  'app.ungroupSelection is set to a function in 2 files', // K1: imagegroup.js wraps it
];

function lineOf(code, off) { let l = 1; for (let i = 0; i < off; i++) if (code.charCodeAt(i) === 10) l++; return l; }

function check(root) {
  const web = path.join(root, 'web');
  const html = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
  const order = [];
  html.replace(/<script src="\/js\/([^"]+)"/g, (m, f) => { order.push(f); return m; });
  const problems = [];
  const onDisk = fs.readdirSync(path.join(web, 'js')).filter((f) => /\.js$/.test(f));
  onDisk.forEach((f) => { if (order.indexOf(f) < 0) problems.push(`web/js/${f} is not loaded by web/index.html`); });
  const files = {};
  order.forEach((f) => {
    const p = path.join(web, 'js', f);
    if (!fs.existsSync(p)) { problems.push(`web/index.html loads /js/${f}, which does not exist`); return; }
    const code = strip(fs.readFileSync(p, 'utf8'), true);
    files[f] = { code, fns: functions(code), defs: {}, subs: {}, load: {} };
  });
  const loaded = order.filter((f) => files[f]);
  const idx = {}; loaded.forEach((f, i) => { idx[f] = i; });

  const defs = {}, subs = {};
  loaded.forEach((f) => {
    const F = files[f]; let m;
    const re = /\bVT\.([A-Za-z_$][\w$]*)\s*=(?![=>])/g;
    while ((m = re.exec(F.code))) {
      if (!F.defs[m[1]]) F.defs[m[1]] = lineOf(F.code, m.index);
      (defs[m[1]] = defs[m[1]] || []).indexOf(f) < 0 && defs[m[1]].push(f);
    }
    const re2 = /\bVT\.([A-Za-z_$][\w$]*)\.(?:prototype\.)?([A-Za-z_$][\w$]*)\s*=(?![=>])/g;
    while ((m = re2.exec(F.code))) {
      const k = m[0].replace(/\s*=$/, '');
      if (!F.subs[k]) F.subs[k] = lineOf(F.code, m.index);
      (subs[k] = subs[k] || []).indexOf(f) < 0 && subs[k].push(f);
    }
  });
  const appFns = {};
  loaded.forEach((f) => {
    const F = files[f]; let m;
    const re = /\bapp\.([A-Za-z_$][\w$]*)\s*=\s*function\b/g;
    while ((m = re.exec(F.code))) (appFns[m[1]] = appFns[m[1]] || []).indexOf(f) < 0 && appFns[m[1]].push(f);
  });
  const depthAt = (fns, off) => fns.reduce((d, fn) => d + (off > fn.bodyStart && off < fn.end && !fn.iife ? 1 : 0), 0);
  loaded.forEach((f) => {
    const F = files[f]; let m;
    const re = /\bVT\.([A-Za-z_$][\w$]*)/g;
    while ((m = re.exec(F.code))) {
      if (/^\s*=(?![=>])/.test(F.code.slice(re.lastIndex, re.lastIndex + 4))) continue; // a definition
      if (depthAt(F.fns, m.index) === 0 && !F.load[m[1]]) F.load[m[1]] = lineOf(F.code, m.index);
    }
  });

  loaded.forEach((f) => {
    const F = files[f];
    Object.keys(F.load).forEach((name) => {
      if (F.defs[name] && F.defs[name] <= F.load[name]) return;
      const owners = (defs[name] || []).filter((o) => o !== f);
      if (!owners.length) {
        if (!F.defs[name]) problems.push(`web/js/${f}:${F.load[name]} uses VT.${name} while loading; no file defines it`);
        return;
      }
      if (owners.every((o) => idx[o] > idx[f])) {
        problems.push(`web/js/${f}:${F.load[name]} uses VT.${name} while loading; it is defined later, in ${owners.join(', ')}`);
      }
    });
  });
  Object.keys(defs).forEach((name) => {
    if (defs[name].length > 1) problems.push(`VT.${name} is defined in ${defs[name].length} files: ${defs[name].join(', ')}`);
  });
  Object.keys(subs).forEach((k) => {
    if (subs[k].length > 1) problems.push(`${k} is assigned in ${subs[k].length} files: ${subs[k].join(', ')}`);
  });
  Object.keys(appFns).forEach((name) => {
    if (appFns[name].length > 1) problems.push(`app.${name} is set to a function in ${appFns[name].length} files: ${appFns[name].join(', ')}`);
  });
  const known = problems.filter((p) => KNOWN.some((k) => p.indexOf(k) === 0));
  return { order: loaded, files, problems: problems.filter((p) => known.indexOf(p) < 0), known };
}

if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  const r = check(root);
  if (process.argv.indexOf('--map') >= 0) {
    r.order.forEach((f, i) => {
      const F = r.files[f];
      const own = Object.keys(F.defs);
      const uses = Object.keys(F.load).filter((n) => own.indexOf(n) < 0);
      console.log(`${String(i + 1).padStart(2)} ${f.padEnd(16)} defines ${own.join(', ') || '-'}; uses at load ${uses.join(', ') || '-'}`);
    });
  }
  r.known.forEach((p) => console.log('known   ' + p));
  if (r.problems.length) {
    r.problems.forEach((p) => console.log('PROBLEM ' + p));
    console.log(`${r.problems.length} problem(s) in the script order (web/index.html)`);
    process.exit(1);
  }
  console.log(`script order ok: ${r.order.length} files in web/index.html`);
}

module.exports = { check };
