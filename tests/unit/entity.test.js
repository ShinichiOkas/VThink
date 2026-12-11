// The shared entity helpers (web/js/entity.js, VT.Entity) that saving / loading and copy / paste both use.
//   remapDeep: ids and table part ids are replaced, free text keys are not, the input is not changed
//   b64 / unb64: bytes go through base64 and back unchanged
//   entityOf / toYEntity: Y.Map <-> plain object with "$y"; a table always gets Yjs arrays / maps for its parts
// Runs alone:  .tools/node/node.exe tests/unit/entity.test.js   (exit code 0 = pass, 1 = fail)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadVT, plain, Y } = require('./harness.js');

const { VT } = loadVT(['model.js', 'entity.js']);
const E = VT.Entity;

test('remapDeep replaces ids and part ids, leaves free text', () => {
  const map = { n_a: 'n_A', n_t: 'n_T', c_1: 'c_9' };
  const node = {
    id: 'n_a', parentId: 'n_t', contentId: 'c_1', type: 'table',
    text: 'n_a', label: 'n_t', name: 'c_1', title: 'n_a',
    cells: { 'n_t#r1|k1': 'x' }, list: ['n_a', 'n_t#x:r1|k1', 'other', 3, null, true],
    deep: { a: { b: ['c_1'] }, text: ['n_a'] }, from: { nodeId: 'n_t#r2|k3', side: 'right' },
    odd: '#n_a', tail: 'n_a#',
  };
  const before = JSON.stringify(node);
  const out = plain(E.remapDeep(node, map, ''));
  assert.strictEqual(JSON.stringify(node), before, 'the input is not changed');
  assert.deepStrictEqual(out, {
    id: 'n_A', parentId: 'n_T', contentId: 'c_9', type: 'table',
    text: 'n_a', label: 'n_t', name: 'c_1', title: 'n_a',
    cells: { 'n_t#r1|k1': 'x' }, list: ['n_A', 'n_T#x:r1|k1', 'other', 3, null, true],
    deep: { a: { b: ['c_9'] }, text: ['n_a'] }, from: { nodeId: 'n_T#r2|k3', side: 'right' },
    odd: '#n_a', tail: 'n_A#',
  });
});

test('remapDeep keeps values that are not strings, arrays or objects', () => {
  assert.strictEqual(E.remapDeep(5, { 5: 'x' }, ''), 5);
  assert.strictEqual(E.remapDeep(null, {}, ''), null);
  assert.strictEqual(E.remapDeep(undefined, {}, ''), undefined);
  assert.strictEqual(E.remapDeep('n_a', { n_a: 'n_b' }, 'text'), 'n_a');
  assert.strictEqual(E.remapDeep('n_a', { n_a: 'n_b' }, 'route'), 'n_b');
});

test('TEXT_KEYS are the free text keys', () => {
  assert.deepStrictEqual(Object.keys(E.TEXT_KEYS).sort(), ['label', 'name', 'text', 'title']);
});

test('b64 / unb64 round trip', () => {
  const bytes = new Uint8Array(70000);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 255;
  const s = E.b64(bytes.buffer);
  assert.strictEqual(s, Buffer.from(bytes).toString('base64'));
  const back = E.unb64(s);
  assert.strictEqual(back.length, bytes.length);
  assert.ok(Buffer.from(back).equals(Buffer.from(bytes)));
  assert.strictEqual(E.b64(new Uint8Array(0)), '');
  assert.throws(() => E.unb64('not base64!'));
});

test('entityOf: plain object with sorted keys and $y for the nested Yjs types', () => {
  const doc = new Y.Doc(), ym = new Y.Map();
  doc.getMap('t').set('x', ym);
  ym.set('z', 1); ym.set('id', 'n_1');
  const ya = new Y.Array(); ya.push(['r1', 'r2']); ym.set('rows', ya);
  const ymm = new Y.Map(); ymm.set('k', 'v'); ym.set('cells', ymm);
  const yt = new Y.Text(); yt.insert(0, 'hello'); ym.set('note', yt);
  ym.set('obj', { a: [1, 2] });
  const e = plain(E.entityOf(ym));
  assert.deepStrictEqual(Object.keys(e), ['cells', 'id', 'note', 'obj', 'rows', 'z', '$y']);
  assert.deepStrictEqual(e, { cells: { k: 'v' }, id: 'n_1', note: 'hello', obj: { a: [1, 2] }, rows: ['r1', 'r2'], z: 1,
    $y: { cells: 'map', note: 'text', rows: 'array' } });
});

test('toYEntity: nested types from $y; a table always gets Yjs arrays / maps for its parts', () => {
  const doc = new Y.Doc(), N = doc.getMap('nodes');
  const t1 = E.toYEntity({ id: 't1', type: 'table', rows: ['r1'], cols: ['k1'], cells: { 'r1|k1': 'c_1' }, colW: { k1: 80 }, $y: {} });
  N.set('t1', t1);
  assert.ok(t1.get('rows') instanceof Y.Array && t1.get('cols') instanceof Y.Array, 'rows / cols are Yjs arrays without $y');
  assert.ok(t1.get('cells') instanceof Y.Map && t1.get('colW') instanceof Y.Map, 'cells / colW are Yjs maps without $y');
  assert.deepStrictEqual(t1.get('rows').toArray(), ['r1']);
  assert.strictEqual(t1.get('cells').get('r1|k1'), 'c_1');
  const t2 = E.toYEntity({ id: 't2', type: 'table', rows: 'x', $y: { rows: 'map' } });
  N.set('t2', t2);
  assert.ok(t2.get('rows') instanceof Y.Array && t2.get('rows').length === 0, 'rows that are no list -> an empty Yjs array');

  const n = E.toYEntity({ id: 'n', type: 'text', rows: ['a'], m: { a: 1 }, t: 'x', $y: { m: 'map', t: 'text' } });
  N.set('n', n);
  assert.ok(Array.isArray(n.get('rows')), 'a box keeps a plain list');
  assert.ok(n.get('m') instanceof Y.Map && n.get('t') instanceof Y.Text);
  const odd = {};
  Object.defineProperty(odd, '__proto__', { value: 1, enumerable: true });
  odd.ok = 2;
  const b = E.toYEntity({ id: 'b', m: odd, $y: { m: 'map' } });
  N.set('b', b);
  assert.deepStrictEqual(Object.keys(b.get('m').toJSON()), ['ok'], 'unsafe keys of a map are dropped');
});

test('toYEntity(entityOf(x)) gives the same entity back', () => {
  const doc = new Y.Doc(), N = doc.getMap('nodes');
  const src = { id: 't', type: 'table', x: 1, rows: ['r1', 'r2'], cols: ['k1'], cells: { 'r1|k1': 'c' }, $y: { cells: 'map', cols: 'array', rows: 'array' } };
  N.set('t', E.toYEntity(src));
  const back = plain(E.entityOf(N.get('t')));
  assert.deepStrictEqual(back, { cells: { 'r1|k1': 'c' }, cols: ['k1'], id: 't', rows: ['r1', 'r2'], type: 'table', x: 1,
    $y: { cells: 'map', cols: 'array', rows: 'array' } });
});
