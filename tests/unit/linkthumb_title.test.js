// Unit: the page title of a link card (server/linkthumb.js titleOf / decodeBody).
//   (1) ordinary pages: the title is exactly what it has always been (og:title / <title>, case, attribute order, entities, empty)
//   (2) any page up to the read limit (512 KB) is handled in time proportional to its length: each shape below finishes within 2 s
// Runs alone: .tools/node/node.exe tests/unit/linkthumb_title.test.js   (exit 0 = pass, 1 = fail)
// Each size case runs in a child process with a hard 20 s cut, so a regression fails instead of hanging the run.
'use strict';

const path = require('path');
const { spawnSync } = require('child_process');

const LT = require(path.join(__dirname, '..', '..', 'server', 'linkthumb.js'));
const LIMIT = 512 * 1024; // what fetchHead reads at most
const BUDGET_MS = 2000;

// ---------------------------------------------------------------- (2) the shapes, built at the read limit
function fill(unit, head, tail) {
  head = head || ''; tail = tail || '';
  const n = Math.max(0, Math.floor((LIMIT - head.length - tail.length) / unit.length));
  return head + unit.repeat(n) + tail;
}
const BIG = {
  'meta open': () => fill('<meta '),
  'meta open upper': () => fill('<META '),
  'meta open newline': () => fill('<meta\n'),
  'title open': () => fill('<title '),
  'title tag': () => fill('<title>'),
  'title tag then text': () => fill('<title>a'),
  'title close only': () => fill('</title>'),
  'many small metas': () => fill('<meta name="x" content="y">'),
  'many og metas, last one': () => fill('<meta name="x" content="y">', '', '<meta property="og:title" content="End">'),
  'one meta, many attributes': () => fill(' property="x"', '<meta', '>'),
  'one meta, open quote': () => fill(' property="', '<meta', '>'),
  'one meta, mixed quotes': () => fill(" property='", '<meta property="', '>'),
  'one meta, spaces': () => fill('property    ', '<meta ', '>'),
  'long title text': () => fill('word ', '<title>', '</title>'),
  'long title entities': () => fill('&amp;&#x41;&#66;&lt;', '<title>', '</title>'),
  'long title ampersands': () => fill('&', '<title>', '</title>'),
  'long title letters after &': () => fill('&abcdefgh', '<title>', '</title>'),
  'title open then meta open': () => fill('<title <meta '),
  'charset meta open (decode)': () => fill('<meta '),
  'charset meta charset (decode)': () => fill('<meta charset  '),
};
const DECODE = new Set(['charset meta open (decode)', 'charset meta charset (decode)']);

if (process.argv[2] === '--case') { // child: run one case, print the time
  const name = process.argv[3];
  const s = BIG[name]();
  let best = Infinity;
  for (let i = 0; i < 3 && best > BUDGET_MS; i++) { // best of up to 3: a busy PC must not fail a linear case (a slow step still hits the 20 s cut)
    const t0 = Date.now();
    if (DECODE.has(name)) LT._decodeBody(Buffer.from(s, 'latin1'), 'text/html');
    else LT._titleOf(s);
    best = Math.min(best, Date.now() - t0);
  }
  process.stdout.write(String(best));
  process.exit(0);
}

// ---------------------------------------------------------------- (1) ordinary pages: [name, html, the title as it has always been]
const SAME = [
  ['plain title', '<html><head><title>Hello World</title></head><body></body></html>', 'Hello World'],
  ['og:title wins over <title>', '<html><head><title>Plain</title><meta property="og:title" content="Open Graph"></head></html>', 'Open Graph'],
  ['og:title by name=', '<meta name="og:title" content="By Name"><title>T</title>', 'By Name'],
  ['single quotes, entity', "<meta property='og:title' content='Single &amp; quoted'>", 'Single & quoted'],
  ['content before property', '<meta content="Content First" property="og:title">', 'Content First'],
  ['upper case meta', '<META PROPERTY="OG:TITLE" CONTENT="Upper"><TITLE>x</TITLE>', 'Upper'],
  ['spaces around =', '<meta property = "og:title"  content =  "Spaced">', 'Spaced'],
  ['empty og:title falls back', '<meta property="og:title" content=""><title>Fallback</title>', 'Fallback'],
  ['og:title without content falls back', '<meta property="og:title"><title>NoContent</title>', 'NoContent'],
  ['first og:title only', '<meta property="og:title" content="First"><meta property="og:title" content="Second">', 'First'],
  ['other metas skipped', '<meta charset="utf-8"><meta name="description" content="d"><meta property="og:site_name" content="Site"><title>T2</title>', 'T2'],
  ['title with attributes', '<title lang="ja" data-x="1">属性つき</title>', '属性つき'],
  ['upper case title', '<HTML><HEAD><TITLE>UPPER</TITLE></HEAD>', 'UPPER'],
  ['mixed case close', '<Title>Mixed</TITLE>', 'Mixed'],
  ['multi-line title', '<title>\n  Line one\n\tLine two  \n</title>', 'Line one Line two'],
  ['entities', '<title>A &amp; B &lt;c&gt; &quot;d&quot; &#39;e&#39; &#x41;&#66; &nbsp;f &unknown; &#0;</title>', 'A & B <c> "d" \'e\' AB f &unknown;'],
  ['control characters', '<title>a\u0001b\u007fc</title>', 'a b c'],
  ['two titles: the first', '<title>One</title><title>Two</title>', 'One'],
  ['svg title later', '<title>Page</title><svg><title>Icon</title></svg>', 'Page'],
  ['<titlex> counts as a title start', '<titlex>Odd</titlex></title>', 'Odd</titlex>'],
  ['empty title', '<title></title>', ''],
  ['no title', '<html><body>nothing</body></html>', ''],
  ['empty page', '', ''],
  ['unclosed title', '<title>never closed', ''],
  ['title without >', '<title', ''],
  ['meta without >', '<meta property="og:title" content="X"', ''],
  ['meta runs into the title tag', '<meta property="og:title" content="M" <title>T</title>', 'M'],
  ['<metadata> is not a meta', '<metadata property="og:title" content="no"><title>Yes</title>', 'Yes'],
  ['> inside an attribute ends the tag', '<meta content="a>b" property="og:title"><title>T</title>', 'T'],
  ['long title cut at 200', '<title>' + 'x'.repeat(300) + '</title>', 'x'.repeat(200)],
  ['japanese', '<meta property="og:title" content="日本語のタイトル　全角"><title>別</title>', '日本語のタイトル 全角'], // a full-width space is white space: one space
  ['title inside a comment still counts', '<!-- <title>C</title> --><title>Real</title>', 'C'],
  ['a meta that swallows the title start, later og:title', '<meta <title x>A</title><meta property="og:title" content="B">', 'B'],
  ['title open without > then a real one', '<title <title>Z</title>', 'Z'],
  ['dotless/ special letters stay', '<title>İstanbul ǅ ß</title>', 'İstanbul ǅ ß'],
  ['a meta without > runs into the next meta', '<meta name="a" <meta property="og:title" content="Q">', 'Q'],
  ['a later meta after an unclosed one is not read', '<meta property="og:title" content="P"><meta name="x" <title>T</title', 'P'],
  ['<meta-x> counts as a meta', '<meta-x property="og:title" content="D"><title>T</title>', 'D'],
  ['<meta_x> is not a meta', '<meta_x property="og:title" content="D"><title>T</title>', 'T'],
  ['a letter that grows when lower-cased, before the tags', 'İİİ<meta property="og:title" content="İ og"><title>t</title>', 'İ og'],
  ['a letter that grows when lower-cased, before the title', 'İİİ<TİTLE>no</TİTLE><title>İ yes</title>', 'İ yes'],
  ['a close before the title', '</title><title>A</title>', 'A'],
  ['og:title in a meta whose > never comes', '<title>T</title><meta property="og:title" content="Late"', 'T'],
];

const DECODE_SAME = [
  ['charset from header', Buffer.from('<title>x</title>'), 'text/html; charset=utf-8', '<title>x</title>'],
  ['charset from meta (Shift_JIS)', Buffer.concat([Buffer.from('<meta charset="Shift_JIS"><title>'), Buffer.from([0x93, 0xfa, 0x96, 0x7b]), Buffer.from('</title>')]), 'text/html', '<meta charset="Shift_JIS"><title>日本</title>'],
  ['http-equiv meta', Buffer.concat([Buffer.from('<meta http-equiv="Content-Type" content="text/html; charset=shift_jis"><title>'), Buffer.from([0x93, 0xfa]), Buffer.from('</title>')]), '', '<meta http-equiv="Content-Type" content="text/html; charset=shift_jis"><title>日</title>'],
  ['no charset: utf-8', Buffer.from('<title>日本</title>'), 'text/html', '<title>日本</title>'],
];

let fails = 0;
const ok = (cond, msg) => { if (cond) console.log('  ok   ' + msg); else { fails++; console.log('  FAIL ' + msg); } };

console.log('(1) ordinary pages: the same title as before');
for (const [name, html, want] of SAME) {
  let got;
  try { got = LT._titleOf(html); } catch (e) { got = 'THREW ' + e.message; }
  ok(got === want, name + (got === want ? '' : '  got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want)));
}
for (const [name, buf, ct, want] of DECODE_SAME) {
  let got;
  try { got = LT._decodeBody(buf, ct); } catch (e) { got = 'THREW ' + e.message; }
  ok(got === want, 'decode: ' + name + (got === want ? '' : '  got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want)));
}

console.log('(2) pages up to ' + (LIMIT / 1024) + ' KB finish within ' + BUDGET_MS + ' ms');
for (const name of Object.keys(BIG)) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [__filename, '--case', name], { encoding: 'utf8', timeout: 20000, windowsHide: true });
  const wall = Date.now() - t0;
  if (r.error || r.status !== 0) { ok(false, name + '  did not finish (' + wall + ' ms wall, ' + (r.error ? r.error.code : 'exit ' + r.status) + ')'); continue; }
  const ms = parseInt(r.stdout, 10);
  ok(ms <= BUDGET_MS, name + '  ' + ms + ' ms');
}

console.log(fails ? fails + ' failed' : 'all passed');
process.exit(fails ? 1 : 0);
