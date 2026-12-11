// The SVG sanitizer's text reading (web/js/svgsanitize.js, the parts that need no DOM):
//   _readCss(texts)    the rules of <style> sheets
//   _valueOk(name, v)  the allow-list check of one attribute value
//   _drawnCount(kids)  how many elements a sanitized tree draws once references are followed
//   (1) ordinary input gives exactly what the previous pattern-based form gave (fixed samples + many short random strings)
//   (2) input as large as the limits allow is read within 2 seconds, whatever its shape
//   (3) a tree whose references multiply what is drawn is counted past the limit; ordinary trees are counted as they are
// Runs alone:  .tools/node/node.exe tests/unit/svgsanitize.test.js   (exit code 0 = pass, 1 = fail)
'use strict';
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var SRC = path.join(__dirname, '..', '..', 'web', 'js', 'svgsanitize.js');
var ctx = { console: console };
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(SRC, 'utf8'), ctx, { filename: SRC });
var S = ctx.VT.SvgSanitize;

var failed = 0, passed = 0;
function ok(cond, name, detail) {
  if (cond) { passed++; return; }
  failed++;
  console.log('FAIL ' + name + (detail ? '\n     ' + detail : ''));
}
function show(s) { s = JSON.stringify(s); return s.length > 200 ? s.slice(0, 200) + '…(' + s.length + ')' : s; }
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function plain(v) { return JSON.parse(JSON.stringify(v)); }
// run src inside the file's context with a time limit; returns {ms, out} or {ms, err}
function timed(src, input) {
  ctx.__in = input;
  var t0 = Date.now(), r = {};
  try { r.out = vm.runInContext(src, ctx, { timeout: 2000 }); } catch (e) { r.err = e; }
  r.ms = Date.now() - t0;
  ctx.__in = null;
  return r;
}

// ---------- the previous form (before the change), kept here to compare with ----------
var CAMEL = {};
['id', 'd', 'points', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'width', 'height', 'dx', 'dy', 'offset',
  'transform', 'fill', 'fill-opacity', 'fill-rule', 'clip-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
  'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity', 'opacity', 'stop-color', 'stop-opacity',
  'display', 'clip-path', 'mask', 'gradientUnits', 'gradientTransform', 'spreadMethod', 'clipPathUnits', 'maskUnits',
  'maskContentUnits', 'font-size', 'font-weight', 'text-anchor'].forEach(function (n) { CAMEL[n.toLowerCase()] = n; });
function prevValueOk(name, v) {
  if (v.length > (name === 'd' || name === 'points' ? 200000 : 400)) return false;
  if (!/^[-\w\s.,#%()+]*$/.test(v)) return false;
  var m, URL_ANY = /url\s*\(([^)]*)\)/gi;
  while ((m = URL_ANY.exec(v))) if (!/^#[A-Za-z_][\w.-]{0,63}$/.test(m[1].trim())) return false;
  if (/url/i.test(v) && !/url\s*\(/i.test(v)) return false;
  if (name === 'id' && !/^[A-Za-z_][\w.-]{0,63}$/.test(v)) return false;
  if (name === 'display' && !{ none: 1, inline: 1, block: 1 }[v]) return false;
  return true;
}
function prevReadCss(texts) {
  var rules = [];
  for (var i = 0; i < texts.length && i < 4; i++) {
    var css = (texts[i] || '').slice(0, 60000).replace(/\/\*[\s\S]*?\*\//g, '').replace(/@[^{;]*;/g, '').replace(/@[^{]*\{[^{}]*\}/g, '');
    var re = /([^{}]+)\{([^{}]*)\}/g, m;
    while ((m = re.exec(css)) && rules.length < 400) {
      var decls = {};
      m[2].split(';').forEach(function (d) {
        var k = d.indexOf(':');
        if (k < 0) return;
        var pn = CAMEL[d.slice(0, k).trim().toLowerCase()], pv = d.slice(k + 1).replace(/!important/i, '').trim();
        if (pn && pn !== 'id' && pn !== 'd' && prevValueOk(pn, pv)) decls[pn] = pv;
      });
      m[1].split(',').forEach(function (sel) {
        var s = /^\s*([A-Za-z][\w-]*)?(?:\.([\w-]+))?(?:#([\w-]+))?\s*$/.exec(sel);
        if (s && (s[1] || s[2] || s[3])) rules.push({ tag: s[1] ? s[1].toLowerCase() : '', cls: s[2] || '', id: s[3] || '', decls: decls });
      });
    }
  }
  return rules;
}

// ---------- (1a) fixed samples ----------
var CSS_SAMPLES = [
  '.a{fill:#f00}',
  'path.b , #c { stroke : #00f ; stroke-width:2 } g{opacity:.5 !important}',
  '/* c */ .a{fill:red} /* d */',
  '/* open .a{fill:red}',
  '@import url(x.css); .a{fill:#123}',
  '@media screen { .a{fill:#fff} } .b{fill:#000}',
  '@font-face{font-family:x} .c{stroke:#111}',
  '@charset "x"; @namespace svg url(http://www.w3.org/2000/svg); rect{fill:#222}',
  '.a{fill:url(#g)} .b{fill:url(http://e.example/x)} .c{fill:url( #h )}',
  '.a:hover{fill:#f00} .b > .c{fill:#0f0} .d{fill:#00f}',
  'a{} {fill:red} }}{{ .x{fill:#abc',
  '.a{fill:#f00}\n.b{d:M0 0}\n.c{id:x}\n.d{onclick:alert(1)}',
  '@x{ .a{fill:red} } .b{fill:blue}',
  '@x .a{fill:red}'
];
CSS_SAMPLES.forEach(function (c) {
  var want = prevReadCss([c]), got = plain(S._readCss([c]));
  ok(same(want, got), 'css sample ' + show(c), 'expected ' + show(want) + '\n     got      ' + show(got));
});
var many = ['.a{fill:#100}', '.b{fill:#200}', '.c{fill:#300}', '.d{fill:#400}', '.e{fill:#500}'];
ok(same(prevReadCss(many), plain(S._readCss(many))), 'only the first 4 sheets are read');
var lots = '';
for (var r = 0; r < 500; r++) lots += '.r' + r + ', .s' + r + '{fill:#' + (100 + r) + '}';
ok(same(prevReadCss([lots, '.z{fill:#fff}']), plain(S._readCss([lots, '.z{fill:#fff}']))), 'the rule limit is the same');

var VALUE_SAMPLES = [
  ['fill', '#f00'], ['fill', 'url(#g)'], ['fill', 'url( #g )'], ['fill', 'URL(#g)'], ['fill', 'url (#g)'], ['fill', 'url(#g) none'],
  ['fill', 'url(http)'], ['fill', 'url(#g'], ['fill', 'url(#g) url(x)'], ['fill', 'url(x'], ['fill', 'url'], ['fill', 'urlx'],
  ['fill', 'url(#1a)'], ['clip-path', 'url(#c)'], ['d', 'M0 0L10 10z'], ['id', 'a-1'], ['id', '1a'], ['display', 'none'],
  ['display', 'flex'], ['fill', 'red;'], ['fill', 'a'.repeat(401)], ['d', 'M'.repeat(200001)], ['fill', 'url(#a)url(#b)'],
  ['fill', 'uRl(\n#a\n)'], ['fill', 'url(()']
];
VALUE_SAMPLES.forEach(function (c) {
  ok(S._valueOk(c[0], c[1]) === prevValueOk(c[0], c[1]), 'value sample ' + c[0] + '=' + show(c[1]), 'expected ' + prevValueOk(c[0], c[1]));
});

// ---------- (1b) the same as the previous form on many short random strings ----------
var seed = 4242;
function rnd(n) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; }
function randomOf(pieces, maxK) { var k = 1 + rnd(maxK), s = ''; for (var j = 0; j < k; j++) s += pieces[rnd(pieces.length)]; return s; }
var CSS_PIECES = ['{', '}', ';', ':', '@', '/*', '*/', '/', '*', ' ', '\n', ',', '.a', '#b', 'g', 'path', 'fill', 'stroke', '#f00', 'red',
  'url(#g)', 'url(', ')', '!important', '@media', '@import', 'x', '>', ':hover', '　', 'id', 'd'];
var diffs = 0;
for (var i = 0; i < 30000; i++) {
  var s = randomOf(CSS_PIECES, 16), want = prevReadCss([s]), got = plain(S._readCss([s]));
  if (!same(want, got)) { if (diffs < 5) ok(false, 'css same as before ' + show(s), 'expected ' + show(want) + '\n     got      ' + show(got)); diffs++; }
}
if (diffs) console.log('     (' + diffs + ' sheets differ in all)'); else passed++;
var VAL_PIECES = ['url', 'URL', 'uRl', '(', ')', ' ', '\n', '#', 'a', 'g1', '#g', '1', '.', '-', ',', '%', '+', 'x', 'u', 'rl', 'ur', ' ', ';'];
var NAMES = ['fill', 'id', 'display', 'd', 'clip-path'];
diffs = 0;
for (i = 0; i < 30000; i++) {
  var v = randomOf(VAL_PIECES, 12), n = NAMES[rnd(NAMES.length)];
  if (S._valueOk(n, v) !== prevValueOk(n, v)) { if (diffs < 5) ok(false, 'value same as before ' + n + '=' + show(v), 'expected ' + prevValueOk(n, v)); diffs++; }
}
if (diffs) console.log('     (' + diffs + ' values differ in all)'); else passed++;

// ---------- (2) as large as the limits allow: read in time ----------
function fill(unit, len) { return unit.repeat(Math.floor(len / unit.length)); }
var SHEET = 60000;
var LONG_CSS = [
  ['@ repeated', fill('@', SHEET)],
  ['@ and { repeated', fill('@{', SHEET)],
  ['no braces', fill('a', SHEET)],
  ['selectors without a body', fill('a{', SHEET)],
  ['open comments', fill('/*', SHEET)],
  ['white space and one stray mark', fill(' ', SHEET - 3) + '!{}'],
  ['url( in a value', '.a{fill:' + fill('url(', SHEET - 20) + '}'],
  ['ordinary rules', fill('.a, path.b{fill:#f00;stroke:url(#g)} ', SHEET)]
];
LONG_CSS.forEach(function (c) {
  var four = [c[1], c[1], c[1], c[1]];
  var r = timed('JSON.stringify(VT.SvgSanitize._readCss(__in))', four);
  if (r.err) { ok(false, 'in time: css ' + c[0], 'stopped after ' + r.ms + ' ms: ' + (r.err.code || r.err.message)); return; }
  ok(r.ms < 2000, 'in time: css ' + c[0] + ' (4 x ' + c[1].length + ' chars)', r.ms + ' ms');
  console.log('  css ' + c[0] + ': 4 x ' + c[1].length + ' chars, ' + r.ms + ' ms');
});
var LONG_VAL = [
  ['d', 'url( repeated', fill('url(', 200000)],
  ['d', 'url and spaces repeated', fill('url    ', 200000)],
  ['points', 'numbers', fill('1,2 ', 200000)],
  ['fill', 'url( repeated (short)', fill('url(', 400)]
];
LONG_VAL.forEach(function (c) {
  var r = timed('VT.SvgSanitize._valueOk(' + JSON.stringify(c[0]) + ', __in)', c[2]);
  if (r.err) { ok(false, 'in time: value ' + c[1], 'stopped after ' + r.ms + ' ms: ' + (r.err.code || r.err.message)); return; }
  ok(r.ms < 2000, 'in time: value ' + c[1] + ' (' + c[2].length + ' chars)', r.ms + ' ms');
  console.log('  value ' + c[1] + ': ' + c[2].length + ' chars, ' + r.ms + ' ms');
});

// ---------- (3) drawn count ----------
function el(t, a, k) { return { t: t, a: a || {}, k: k || [] }; }
// a ladder: level 0 is one shape, each next level uses the previous level `width` times
function ladder(levels, width) {
  var kids = [el('g', { id: 'a0' }, [el('path', { d: 'M0 0h1v1z' })])];
  for (var l = 1; l <= levels; l++) {
    var uses = [];
    for (var w = 0; w < width; w++) uses.push(el('use', { href: '#a' + (l - 1) }));
    kids.push(el('g', { id: 'a' + l }, uses));
  }
  return kids;
}
var MAX = S.MAX_DRAWN;
ok(S._drawnCount([el('path'), el('g', {}, [el('circle'), { text: 'x' }])]) === 3, 'a tree without references counts its elements');
ok(S._drawnCount(ladder(2, 3)) === 2 + (1 + 3 * (1 + 2)) + (1 + 3 * (1 + 10)), 'a small ladder is counted exactly', String(S._drawnCount(ladder(2, 3))));
ok(S._drawnCount(ladder(3, 10)) <= MAX, 'a few uses of uses stay under the limit');
var deep = timed('VT.SvgSanitize._drawnCount(__in)', ladder(20, 10));
ok(!deep.err && deep.out > MAX && deep.ms < 2000, 'uses that multiply are counted past the limit, in time', deep.err ? String(deep.err) : deep.out + ' in ' + deep.ms + ' ms');
var masks = [el('mask', { id: 'm0' }, [el('rect')])];
for (var l = 1; l <= 20; l++) {
  var rects = [];
  for (var w = 0; w < 10; w++) rects.push(el('rect', { mask: 'url(#m' + (l - 1) + ')' }));
  masks.push(el('mask', { id: 'm' + l }, rects));
}
ok(S._drawnCount(masks) > MAX, 'masks that multiply are counted past the limit');
ok(S._drawnCount([el('g', { id: 'c' }, [el('use', { href: '#c' })])]) === 2, 'a use of its own ancestor adds nothing');
ok(S._drawnCount([el('use', { href: '#nowhere' }), el('rect', { 'clip-path': 'url(#none)' })]) === 2, 'a reference to nothing adds nothing');
var grad = [el('linearGradient', { id: 'g' }, [el('stop'), el('stop')])];
for (var p = 0; p < 300; p++) grad.push(el('path', { fill: 'url(#g)' }));
ok(S._drawnCount(grad) === 303, 'fill / stroke paint references are not copies');
var chain = [el('rect', { id: 'u0' })];
for (var c = 1; c < 4000; c++) chain.push(el('use', { id: 'u' + c, href: '#u' + (c - 1) }));
var ch = timed('VT.SvgSanitize._drawnCount(__in)', chain);
ok(!ch.err && ch.ms < 2000, 'a long chain of uses ends without an error', ch.err ? String(ch.err) : ch.out + ' in ' + ch.ms + ' ms');

console.log((failed ? 'FAILED' : 'ok') + ' svgsanitize: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
