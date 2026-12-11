// The shared entity helpers (web/js/entity.js, VT.Entity) that saving / loading and copy / paste both use.
//   remapDeep: ids and table part ids are replaced, free text keys are not, the input is not changed
//   b64 / unb64: bytes go through base64 and back unchanged
// Runs alone:  .tools/node/node.exe tests/unit/entity.test.js   (exit code 0 = pass, 1 = fail)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadVT, plain } = require('./harness.js');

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
