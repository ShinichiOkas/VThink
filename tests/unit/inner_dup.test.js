// The same range marker pair twice in one text (pasted inside the same box): the second pair is drawn as plain text,
// without its markers (web/js/inner.js split, review C-15). Runs alone: .tools\node\node.exe tests\unit\inner_dup.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadVT, plain } = require('./harness');

const { VT } = loadVT(['model.js', 'kinds.js', 'inner.js']);

test('a second pair with the same id: its markers are not drawn', () => {
  const r = plain(VT.Inner.split('{@k3x9a1}ここ{/@k3x9a1} と {@k3x9a1}ここ{/@k3x9a1}'));
  assert.strictEqual(r.text, 'ここ と ここ');
  assert.deepStrictEqual(r.marks, [{ id: 'k3x9a1', s: 0, e: 2 }], 'the first pair is the range');
});

test('one pair, two different pairs and a marker without a partner read as before', () => {
  assert.deepStrictEqual(plain(VT.Inner.split('今日は{@k3x9a1}ここ{/@k3x9a1}につなぐ')), { text: '今日はここにつなぐ', marks: [{ id: 'k3x9a1', s: 3, e: 5 }] });
  assert.deepStrictEqual(plain(VT.Inner.split('{@aaa}x{/@aaa}{@bbb}y{/@bbb}')).text, 'xy');
  assert.strictEqual(VT.Inner.split('{@aaa}x').text, '{@aaa}x', 'an opening marker alone stays literal');
  assert.strictEqual(VT.Inner.split('x{/@aaa}{@aaa}y').text, 'x{/@aaa}{@aaa}y', 'a closing marker before the opening one: both stay');
});

test('the same id nested in itself: every marker is taken out once', () => {
  const r = plain(VT.Inner.split('{@aaa}x{@aaa}y{/@aaa}z{/@aaa}'));
  assert.strictEqual(r.text, 'xyz');
  assert.strictEqual(r.marks.length, 1);
});
