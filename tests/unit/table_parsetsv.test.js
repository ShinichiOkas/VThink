// VT.Table.parseTSV (web/js/table.js): fixes today's output for the pasted-text shapes the app sees
// (Excel / sheets clipboard, plain text, tab-indented code). Runs alone: `.tools/node/node.exe tests/unit/table_parsetsv.test.js`
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadVT, plain } = require('./harness');

const { VT } = loadVT(['model.js', 'table.js']);
const parse = (s) => plain(VT.Table.parseTSV(s));

test('a grid of 2 columns or more is a table', () => {
  assert.deepEqual(parse('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parse('a\tb\tc'), [['a', 'b', 'c']]);
  assert.deepEqual(parse('名前\t値\n東京\t1\n大阪\t2'), [['名前', '値'], ['東京', '1'], ['大阪', '2']]);
});

test('CRLF and CR line ends read like LF; trailing empty rows are dropped', () => {
  assert.deepEqual(parse('a\tb\r\n1\t2\r\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parse('a\tb\r1\t2\r'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parse('a\tb\n\t\n\t\n'), [['a', 'b']]);
});

test('empty cells are kept', () => {
  assert.deepEqual(parse('a\t\n\tb'), [['a', ''], ['', 'b']]);
  assert.deepEqual(parse('\t\nx\ty'), [['', ''], ['x', 'y']]);
  assert.deepEqual(parse('a\t\n'), [['a', '']]);
});

test('quoted fields may hold tabs, line breaks and doubled quotes', () => {
  assert.deepEqual(parse('"q\tx"\ty\nz\tw'), [['q\tx', 'y'], ['z', 'w']]);
  assert.deepEqual(parse('"line1\nline2"\tb\nc\td'), [['line1\nline2', 'b'], ['c', 'd']]);
  assert.deepEqual(parse('"say ""hi"""\tb'), [['say "hi"', 'b']]);
  // a quote that does not open the cell is an ordinary character
  assert.deepEqual(parse('a"b\tc'), [['a"b', 'c']]);
});

test('text without a tab, a single column, or ragged rows is not a table', () => {
  assert.equal(VT.Table.parseTSV(''), null);
  assert.equal(VT.Table.parseTSV('just text'), null);
  assert.equal(VT.Table.parseTSV('one\ntwo\nthree'), null);
  assert.equal(VT.Table.parseTSV('\tindented\nnot'), null);
  assert.equal(VT.Table.parseTSV('a\tb\nc'), null);
  assert.equal(VT.Table.parseTSV('a\tb\nc\td\te'), null);
});
