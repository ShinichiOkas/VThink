// tools/check-load-order.js: the script order of web/index.html matches what each web/js file uses while it loads.
// Runs alone: `.tools/node/node.exe tests/unit/load_order.test.js`
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { check } = require('../../tools/check-load-order.js');

const REPO = path.resolve(__dirname, '..', '..');

// A throwaway web/ with the given files, loaded in the given order.
function fakeRoot(order, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-order-'));
  fs.mkdirSync(path.join(root, 'web', 'js'), { recursive: true });
  fs.writeFileSync(path.join(root, 'web', 'index.html'), order.map((f) => `<script src="/js/${f}"></script>`).join('\n'));
  Object.keys(files).forEach((f) => fs.writeFileSync(path.join(root, 'web', 'js', f), files[f]));
  return root;
}
function problemsOf(order, files) {
  const root = fakeRoot(order, files);
  try { return check(root).problems; } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test('the real web/index.html has no problems', () => {
  assert.deepEqual(check(REPO).problems, []);
});

test('using a later file while loading is a problem; using it inside a function is not', () => {
  const later = problemsOf(['b.js', 'a.js'], { 'a.js': 'VT.A = {};', 'b.js': 'VT.B = { x: VT.A };' });
  assert.equal(later.length, 1);
  assert.match(later[0], /b\.js:1 uses VT\.A while loading; it is defined later, in a\.js/);
  assert.deepEqual(problemsOf(['b.js', 'a.js'], { 'a.js': 'VT.A = {};', 'b.js': 'VT.B = function () { return VT.A; };' }), []);
  assert.deepEqual(problemsOf(['a.js', 'b.js'], { 'a.js': 'VT.A = {};', 'b.js': 'VT.B = { x: VT.A };' }), []);
  // an IIFE runs while loading
  assert.equal(problemsOf(['b.js', 'a.js'], { 'a.js': 'VT.A = {};', 'b.js': '(function () { VT.A.y = 1; })();' }).length, 1);
});

test('the same name defined, extended or wrapped in two files is a problem', () => {
  assert.match(problemsOf(['a.js', 'b.js'], { 'a.js': 'VT.A = {};', 'b.js': 'VT.A = {};' })[0], /VT\.A is defined in 2 files/);
  assert.match(problemsOf(['a.js', 'b.js'], { 'a.js': 'VT.A = function () {}; VT.A.prototype.go = function () {};',
    'b.js': 'VT.A.prototype.go = function () {};' })[0], /VT\.A\.prototype\.go is assigned in 2 files/);
  assert.match(problemsOf(['a.js', 'b.js'], { 'a.js': 'app.draw = function () {};',
    'b.js': 'var old = app.draw; app.draw = function () { old(); };' })[0], /app\.draw is set to a function in 2 files/);
});

test('a file on disk that index.html does not load, or a missing one, is a problem', () => {
  const p = problemsOf(['a.js', 'gone.js'], { 'a.js': 'VT.A = {};', 'extra.js': 'VT.E = {};' });
  assert.ok(p.some((x) => /extra\.js is not loaded/.test(x)), p.join('\n'));
  assert.ok(p.some((x) => /gone\.js, which does not exist/.test(x)), p.join('\n'));
});

test('comments and strings do not count', () => {
  assert.deepEqual(problemsOf(['b.js', 'a.js'], { 'a.js': 'VT.A = {};', 'b.js': '// VT.A\nvar s = "VT.A"; /* VT.A = 1 */' }), []);
});
