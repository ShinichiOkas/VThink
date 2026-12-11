// "Is this pasted text an SVG file?" (web/js/icons.js VT.Icons.looksLikeSvgText)
//   (1) the same answer as the previous pattern on fixed samples and on many short random strings
//   (2) long texts of any shape are answered within 2 seconds
// Runs alone:  .tools/node/node.exe tests/unit/icons_svgtext.test.js   (exit code 0 = pass, 1 = fail)
'use strict';
var vm = require('vm');
var h = require('./harness.js');

var loaded = h.loadVT(['kinds.js', 'svgsanitize.js', 'arrowshapes.js', 'icons.js']);
var ctx = loaded.ctx, I = loaded.VT.Icons;

var failed = 0, passed = 0;
function ok(cond, name, detail) {
  if (cond) { passed++; return; }
  failed++;
  console.log('FAIL ' + name + (detail ? '\n     ' + detail : ''));
}
function show(s) { s = JSON.stringify(s) || String(s); return s.length > 160 ? s.slice(0, 160) + '…(' + s.length + ')' : s; }

// the form before the change (fast on short strings)
function previous(t) { return /^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(t || ''); }

// ---------- (1a) fixed samples ----------
var SAMPLES = [
  '<svg xmlns="http://www.w3.org/2000/svg"></svg>', '<svg>', '<SVG\n>', '  \n<svg viewBox="0 0 1 1">', '<svgx>', '<svg', 'svg',
  '<?xml version="1.0"?><svg>', '<?xml version="1.0" encoding="UTF-8"?>\n<!-- Generator -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x">\n<svg>',
  '<?XML?><svg>', '<?xml><svg>', '<?xml ?><svg>', '<?xml? ><svg>', '<?xml', '<!-- a --><svg>', '<!-- a -->\n<!-- b -->\n<svg>',
  '<!-- a --> x <!-- b --><svg>', '<!-- a --> x --><svg>', '<!--><svg>', '<!---><svg>', '<!----><svg>', '<!-- a ->',
  '<!DOCTYPE svg><svg>', '<!doctype svg>\n\n<svg\t>', '<!DOCTYPE svg', '<!DOCTYPE><svg>', '<!DOCTYPE svg><!-- c --><svg>',
  '<!-- c --><!DOCTYPE svg><svg>', '<html><svg>', '', null, undefined, 0, ' 　<svg>', '﻿<svg>', '<svg >',
  '<İsvg>', '<!-- -- --><svg>', '<!-- a -->--><svg>'
];
SAMPLES.forEach(function (s) {
  ok(I.looksLikeSvgText(s) === previous(s), 'sample ' + show(s), 'expected ' + previous(s));
});

// ---------- (1b) many short random strings ----------
var PIECES = ['<svg', '<SVG', '<svg>', '>', ' ', '\n', '<', '!', '-', '--', '-->', '<!--', '<!-', '<?xml', '?>', '?', '<!DOCTYPE', '<!doctype',
  'svg', 'x', ' ', '\t', '<?XmL', '<!DOCTYP'];
var seed = 777;
function rnd(n) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; }
var diffs = 0;
for (var i = 0; i < 50000; i++) {
  var k = 1 + rnd(10), s = '';
  for (var j = 0; j < k; j++) s += PIECES[rnd(PIECES.length)];
  if (I.looksLikeSvgText(s) !== previous(s)) { if (diffs < 5) ok(false, 'same as before ' + show(s), 'expected ' + previous(s)); diffs++; }
}
if (diffs) console.log('     (' + diffs + ' strings differ in all)'); else passed++;

// ---------- (2) long texts ----------
var LONG = [
  ['comments then text', '<!-- a -->\n'.repeat(5000) + 'x', false],
  ['comments then svg', '<!-- a -->\n'.repeat(5000) + '<svg>', true],
  ['comment ends then doctype without end', '<!--' + '--><!DOCTYPE '.repeat(20000), false],
  ['open xml declaration', '<?xml' + ' '.repeat(500000), false],
  ['white space', ' '.repeat(1000000), false],
  ['one open comment', '<!--' + 'x'.repeat(1000000), false]
];
LONG.forEach(function (c) {
  ctx.__in = c[1];
  var t0 = Date.now(), out, err = null;
  try { out = vm.runInContext('VT.Icons.looksLikeSvgText(__in)', ctx, { timeout: 2000 }); } catch (e) { err = e; }
  var ms = Date.now() - t0;
  ctx.__in = null;
  if (err) { ok(false, 'in time: ' + c[0], 'stopped after ' + ms + ' ms: ' + (err.code || err.message)); return; }
  ok(ms < 2000 && out === c[2], 'in time: ' + c[0] + ' (' + c[1].length + ' chars)', out + ' after ' + ms + ' ms');
  console.log('  ' + c[0] + ': ' + c[1].length + ' chars, ' + ms + ' ms');
});

console.log((failed ? 'FAILED' : 'ok') + ' icons_svgtext: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
