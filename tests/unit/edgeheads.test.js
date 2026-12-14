// web/js/edgeheads.js: the shapes at a line's ends are read from `dir` + fromHead / toHead, and a line without the new
// attributes keeps the plain arrowheads. Names come from the sheet: only the known ones count.
// Runs alone:  .tools/node/node.exe tests/unit/edgeheads.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadVT, plain } = require('./harness.js');

const { VT } = loadVT(['model.js', 'kinds.js', 'geometry.js', 'view.js', 'edgeheads.js']);
const H = VT.EdgeHeads;
const of = (e) => plain(H.of(e));
const path = (...xy) => ({ pts: xy.map(([x, y]) => ({ x, y })) });

test('lines from before: dir alone means the filled arrowhead', () => {
  assert.deepStrictEqual(of({}), { from: 'none', to: 'arrow' });
  assert.deepStrictEqual(of({ dir: 'none' }), { from: 'none', to: 'none' });
  assert.deepStrictEqual(of({ dir: 'backward' }), { from: 'arrow', to: 'none' });
  assert.deepStrictEqual(of({ dir: 'both' }), { from: 'arrow', to: 'arrow' });
  const lay = H.layout(path([0, 0], [100, 0]), H.of({}), 2);
  assert.strictEqual(lay.plain, 'forward');
  assert.deepStrictEqual([lay.a, lay.b, lay.shapes.from, lay.shapes.to], [0, VT.View.arrowSize(2) * 0.8, null, null]);
});

test('patchOf and of are each other\'s inverse, for every pair of shapes', () => {
  for (const from of H.NAMES) for (const to of H.NAMES) assert.deepStrictEqual(of(H.patchOf(from, to)), { from, to });
});

test('a shape at an end that dir leaves empty is not drawn; an unknown name is the filled arrow', () => {
  assert.deepStrictEqual(of({ dir: 'forward', fromHead: 'diamond', toHead: 'triangle' }), { from: 'none', to: 'triangle' });
  for (const bad of [...Object.getOwnPropertyNames(Object.prototype), 'none', '', 7, {}, true]) assert.strictEqual(of({ dir: 'forward', toHead: bad }).to, 'arrow', String(bad));
});

test('every shape: finite on short, bent and zero-length lines, smaller when there is little room', () => {
  const lines = [path([0, 0], [200, 0]), path([0, 0], [12, 5]), path([0, 0], [0, 0]), path([0, 0], [20, 0], [20, 300]), path([0, 0], [100, 0], [100, 0]), Object.assign(path([0, 0], [10, 1], [30, 9], [90, 60]), { curve: true })];
  for (const name of H.NAMES) for (const w of [1, 2, 4, 6]) for (const p of lines) {
    const lay = H.layout(p, { from: name, to: name }, w);
    assert.ok(isFinite(lay.a) && isFinite(lay.b));
    for (const s of [lay.shapes.from, lay.shapes.to]) if (s) assert.ok(!/NaN|Infinity|undefined/.test(s.d), name + ' ' + s.d);
  }
  const trim = (len) => H.layout(path([0, 0], [len, 0]), { from: 'diamond', to: 'none' }, 6).a;
  assert.ok(trim(16) < trim(300));
});
