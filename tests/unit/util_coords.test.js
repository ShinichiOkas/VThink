// VT.toWorld / VT.toScreen (web/js/util.js): the screen <-> world formula every part uses (review plan K2c).
// Runs alone: `.tools/node/node.exe tests/unit/util_coords.test.js`
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadVT, plain } = require('./harness');

const { VT } = loadVT(['util.js']);

test('the same numbers as the formula written out', () => {
  const cam = { x: 37.5, y: -12.25, k: 1.3 };
  const p = { x: 101.7, y: 58.3 };
  assert.deepEqual(plain(VT.toWorld(cam, p)), { x: (p.x - cam.x) / cam.k, y: (p.y - cam.y) / cam.k });
  assert.deepEqual(plain(VT.toScreen(cam, p)), { x: p.x * cam.k + cam.x, y: p.y * cam.k + cam.y });
});

test('zoom 1 and no pan: the same point', () => {
  const cam = { x: 0, y: 0, k: 1 };
  assert.deepEqual(plain(VT.toWorld(cam, { x: 5, y: 7 })), { x: 5, y: 7 });
  assert.deepEqual(plain(VT.toScreen(cam, { x: 5, y: 7 })), { x: 5, y: 7 });
});

test('there and back again', () => {
  const cam = { x: 200, y: 80, k: 0.5 };
  const w = VT.toWorld(cam, VT.toScreen(cam, { x: 40, y: -60 }));
  assert.ok(Math.abs(w.x - 40) < 1e-9 && Math.abs(w.y + 60) < 1e-9, JSON.stringify(w));
});
