// The CSS cleaner of HTML attachments (web/js/docview.js cleanCss, exposed as VT.DocView._cleanCss).
//   (1) ordinary CSS comes out exactly as before (fixed samples + a comparison with the previous regex form on many short strings)
//   (2) CSS as long as the shown part of an attachment (D.MAX_BYTES) is cleaned within 2 seconds, whatever its shape
// Runs alone:  .tools/node/node.exe tests/unit/docview_css.test.js   (exit code 0 = pass, 1 = fail)
'use strict';
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var SRC = path.join(__dirname, '..', '..', 'web', 'js', 'docview.js');
var ctx = { document: { addEventListener: function () {} }, console: console };
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(SRC, 'utf8'), ctx, { filename: SRC });
var D = ctx.VT.DocView;

var failed = 0, passed = 0;
function ok(cond, name, detail) {
  if (cond) { passed++; return; }
  failed++;
  console.log('FAIL ' + name + (detail ? '\n     ' + detail : ''));
}
function show(s) { s = JSON.stringify(s); return s.length > 160 ? s.slice(0, 160) + '…(' + s.length + ')' : s; }

// ---------- (1a) fixed samples: the output of the version before the change ----------
var SAMPLES = [
  ['body{color:red}', 'body{color:red}'],
  ['body{background:url(http://e.example/x.png)}', 'body{background:url()}'],
  ['a{background:url("https://e.example/a b.png") no-repeat}', 'a{background:url() no-repeat}'],
  ["a{background:url('//e.example/x.png')}", 'a{background:url()}'],
  ['a{background:url( http://e.example/x.png )}', 'a{background:url()}'],
  ['a{background:URL(http://e.example/x.png)}', 'a{background:url()}'],
  ['a{background:url(data:image/png;base64,AAAA)}', 'a{background:url(data:image/png;base64,AAAA)}'],
  ['a{background:url(DATA:IMAGE/png;base64,AAAA)}', 'a{background:url(DATA:IMAGE/png;base64,AAAA)}'],
  ["a{background:url('data:image/png;base64,AAAA')}", 'a{background:url()}'],
  ['a{background:url( data:image/png;base64,AAAA)}', 'a{background:url()}'],
  ['a{background:url(data:text/css,x)}', 'a{background:url()}'],
  ['a{b:url(data:image/url(http://e.example/x))}', 'a{b:url(data:image/url())}'],
  ['@import url(http://e.example/a.css); body{color:red}', ' body{color:red}'],
  ['@IMPORT "x.css";p{}', 'p{}'],
  ['@import url(http://e.example/a.css)', ''],
  ['/* url(http://e.example/c) */ p{color:blue}', '/* url() */ p{color:blue}'],
  ['p{width:calc((1px + 2px) * 3)}', 'p{width:calc((1px + 2px) * 3)}'],
  ['p{b:url(a(b)c)}', 'p{b:url()c)}'],
  ['p{b:url("a)b")}', 'p{b:url()b")}'],
  ['p{b:url(a) url(b) url(c}', 'p{b:url() url() url(c}'],
  ['p{b:url(}', 'p{b:url(}'],
  ['p{b:url()}', 'p{b:url()}'],
  ['p{b:url(\n"x"\n)}', 'p{b:url()}'],
  ['p{width:expression(alert(1))}', 'p{width:x(alert(1))}'],
  ['p{behavior : url(x.htc)}', 'p{x( url()}'],
  ['p{-moz-binding:url(x.xml#b)}', 'p{x(url()}'],
  ['p{w:EXPRESSION  (1)}', 'p{w:x(1)}'],
  ['font-family:"İ";background:url(x)', 'font-family:"İ";background:url()'],
  ['', '']
];
SAMPLES.forEach(function (c) {
  var got = D._cleanCss(c[0]);
  ok(got === c[1], 'sample ' + show(c[0]), 'expected ' + show(c[1]) + '\n     got      ' + show(got));
});
ok(D._cleanCss(null) === 'null' && D._cleanCss(undefined) === 'undefined', 'non-string input is stringified');

// ---------- (1b) the same output as the previous regex form, on many short strings ----------
function previous(s) {
  return String(s).replace(/@import[^;]*;?/gi, '').replace(/url\(\s*(['"]?)(?!data:image\/)[^)]*\1\s*\)/gi, 'url()')
    .replace(/expression\s*\(|behavior\s*:|-moz-binding\s*:/gi, 'x(');
}
var PIECES = ['url(', 'URL(', 'uRl(', ')', '(', "'", '"', ' ', '\n', '\t', ' ', 'data:image/', 'DATA:IMAGE/', 'data:', 'image/',
  '@import', ';', 'expression', 'behavior', ':', '-moz-binding', 'İ', 'x', 'u', 'rl(', 'url', 'http://e/'];
var seed = 12345;
function rnd(n) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; }
var diffs = 0;
for (var i = 0; i < 30000; i++) {
  var k = 1 + rnd(12), s = '';
  for (var j = 0; j < k; j++) s += PIECES[rnd(PIECES.length)];
  var want = previous(s), got = D._cleanCss(s);
  if (want !== got) { if (diffs < 5) ok(false, 'same as before ' + show(s), 'expected ' + show(want) + '\n     got      ' + show(got)); diffs++; }
}
if (diffs) console.log('     (' + diffs + ' strings differ in all)'); else passed++;

// ---------- (2) as long as the shown part of an attachment: finishes in time ----------
var MAX = D.MAX_BYTES;
function fill(unit, tail) { tail = tail || ''; var n = Math.floor((MAX - tail.length) / unit.length); return unit.repeat(n) + tail; }
var normal = fill('a{background:url(data:image/png;base64,AAAA);color:red}\nb{background:url(http://e.example/y.png)}\n');
var LONG = [
  // name, input, expected output (null = compare with the previous form, which is quick on it)
  ['open url( repeated', fill('url('), 'same'],
  ['open url(" repeated', fill('url("'), 'same'],
  ["open url(' repeated", fill("url('"), 'same'],
  ['open url( with a space repeated', fill('url( '), 'same'],
  ['data url( repeated, one ) at the end', fill('url(data:image/', ')'), 'same'],
  ['closed url() repeated', fill('url(x)'), null],
  ['@import repeated', fill('@import'), null],
  ['expression with spaces repeated', fill('expression      '), null],
  ['ordinary CSS', normal, null]
];
LONG.forEach(function (c) {
  ctx.__in = c[1];
  var t0 = Date.now(), out, err = null;
  try { out = vm.runInContext('VT.DocView._cleanCss(__in)', ctx, { timeout: 2000 }); } catch (e) { err = e; }
  var ms = Date.now() - t0;
  ctx.__in = null;
  if (err) { ok(false, 'in time: ' + c[0] + ' (' + c[1].length + ' chars)', 'stopped after ' + ms + ' ms: ' + (err.code || err.message)); return; }
  ok(ms < 2000, 'in time: ' + c[0] + ' (' + c[1].length + ' chars)', ms + ' ms');
  var want = c[2] === 'same' ? c[1] : previous(c[1]);
  ok(out === want, 'output: ' + c[0], 'expected ' + show(want) + '\n     got      ' + show(out));
  console.log('  ' + c[0] + ': ' + c[1].length + ' chars, ' + ms + ' ms');
});

// longer than the shown part of a file (cannot come from load(), which reads at most MAX bytes): nothing of it is kept
ok(D._cleanCss('a'.repeat(MAX + 1)) === '', 'longer than the shown part -> empty');
ok(D._cleanCss('a'.repeat(MAX)) === 'a'.repeat(MAX), 'exactly the shown part -> cleaned as usual');

console.log((failed ? 'FAILED' : 'ok') + ' docview_css: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
