// web/js/markdown.js on its own (node only, no browser): node tests/unit/markdown.test.js  -> exit code 0 (all pass) / 1
//
//  1. sample Markdown (headings, links, tables, quotes, lists, code, ...) renders exactly as fixed below
//  2. inputs as large as the limits of markdown.js finish within 2 seconds (each in its own process; the best of up to 3 runs; cut after 20 s)
//  3. quotes nested deeper than the limit render (no exception), and stop nesting at the limit; the line, total and inner-node limits
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
// the limits written in markdown.js (kept in step by hand)
const TOTAL = 2 * 1024 * 1024, LINE = 10000, QUOTES = 20, MARKED = 1024 * 1024;
const SECONDS = 2, CUT = 20; // the child process (3 runs at most) is cut after CUT seconds

function load() {
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['web/js/inner.js', 'web/js/markdown.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  return ctx.VT.Markdown;
}

// ---------- 2. large inputs (run in a child process: node markdown.test.js --time <name>) ----------
const sp = n => ' '.repeat(Math.max(0, n));
const fill = (unit, size = TOTAL) => unit.repeat(Math.max(1, Math.floor(size / unit.length)));
const BIG = [
  ['heading 1', () => '# ' + sp(TOTAL / 2 - 4) + 'x' + sp(TOTAL / 2 - 4) + 'y'],
  ['heading 2', () => '# x' + sp(TOTAL - 4) + 'y'],
  ['heading 3', () => fill('# ' + sp(LINE / 2) + 'x' + sp(LINE / 2 - 5) + 'y\n')],
  ['heading 4', () => '# a\u2028b', '<p># a\u2028b</p>'],
  ['heading 5', () => 'text\n## a\u2029b\nmore', '<p>text<br>## a\u2029b<br>more</p>'],
  ['link 1', () => fill('['.repeat(LINE) + '\n')],
  ['link 2', () => fill('['.repeat(LINE / 2) + 'a](' + 'x'.repeat(LINE / 2 - 5) + '\n')],
  ['link 3', () => fill('[a](x'.repeat(LINE / 5) + '\n')],
  ['table 1', () => 'a|b\n-' + sp(TOTAL - 10) + '|x'],
  ['table 2', () => fill('a|b\n-' + sp(LINE - 10) + '|x\n\n')],
  ['table 3', () => '|'.repeat(100001) + '\n|' + '-|'.repeat(100000) + '\n' + '|\n'.repeat((TOTAL - 300002) / 2)],
  ['auto-link', () => fill('http://a' + '.'.repeat(LINE - 10) + 'x\n')],
  ['list 1', () => '- ' + sp(TOTAL - 5) + 'a\u2028'],
  ['list 2', () => fill('- ' + sp(LINE - 5) + 'a\u2028\n')],
  ['list 3', () => { let s = '', k = 0; while (s.length < TOTAL - k - 8) s += sp(k++) + '- a\n'; return s; }],
  ['rule 1', () => '-' + ' -'.repeat(TOTAL / 2 - 2) + 'x'],
  ['rule 2', () => '- ' + sp(TOTAL - 4) + 'x'],
  ['quote 1', () => '>'.repeat(TOTAL)],
  ['quote 2', () => '> '.repeat(TOTAL / 2)],
  ['quote 3', () => fill('>'.repeat(30) + ' a\n')],
  ['emphasis 1', () => fill('**' + 'a'.repeat(LINE - 3) + '\n')],
  ['emphasis 2', () => fill('_a'.repeat(LINE / 2) + '\n')],
  ['emphasis 3', () => fill('*a'.repeat(LINE / 2) + '\n')],
  ['emphasis 4', () => fill('~~a'.repeat(LINE / 3) + '\n')],
  ['code span', () => fill('`a'.repeat(LINE / 2) + '\n')],
  ['ordinary document', () => fill('# Title\n\nIntro with [link](http://l) and **bold**, see http://x.y/z.\n\n| k | v |\n|---|---|\n| a | 1 |\n\n> quote\n\n- item `code`\n  - inner\n\n```\ncode\n```\n')],
  ['ordinary document with an inner node', () => '{@abc1}start{/@abc1}\n' + fill('para **b** [l](http://l)\n- x\n> q\n\n', MARKED - 30), null, 'marked'],
  ['longer than the limit', () => 'a'.repeat(TOTAL + 1000)],
  ['inner nodes 1', () => marks('text {@', '}range{/@', '} more\n'), null],
  ['inner nodes 1, marked', () => marks('text {@', '}range{/@', '} more\n', MARKED), null, 'marked'],
  ['inner nodes 2', () => marks('{@', '}x{/@', '}'), null],
  ['inner nodes 2, marked', () => marks('{@', '}x{/@', '}', MARKED), null, 'marked'],
  ['inner nodes 3', () => marks('{@', '}x', ''), null],
  ['inner nodes 4', () => marks('{/@', '}x', ''), null],
];
function marks(a, b, c, size = TOTAL) { // many ranges with different ids, up to the given size
  const out = [];
  let len = 0;
  for (let k = 0; len < size - 40; k++) {
    const id = 'i' + k.toString(36).padStart(5, '0'), part = a + id + b + (c ? id + c : '');
    out.push(part);
    len += part.length;
  }
  return out.join('');
}

if (process.argv[2] === '--time') {
  const c = BIG.find(b => b[0] === process.argv[3]);
  const M = load(), src = c[1]();
  // the best of up to 3 runs (stop at the first one within the time): other work on the machine slows a single run down, a rule that
  // takes time growing faster than the length is slow in every run
  let ms = Infinity, html;
  for (let run = 0; run < 3 && ms >= SECONDS * 1000; run++) {
    const t0 = process.hrtime.bigint();
    html = c[3] === 'marked' ? M.renderMarked(src) : M.render(src);
    ms = Math.min(ms, Number(process.hrtime.bigint() - t0) / 1e6);
  }
  process.stdout.write(JSON.stringify({ ms, len: src.length, out: html == null ? -1 : html.length, html: html && html.length < 200 ? html : null }));
  process.exit(0);
}

// ---------- 1. sample Markdown ----------
const SAMPLES = [
  ['headings', '# 見出し 1\n## Two ##\n### three ###   \n#### four #\n##### five\n###### six\n####### seven is text\n#no space\n#\ttab\n#\u3000全角の空白\n# trailing #hash#\n# a # b ##\n#   \n# **bold** and `code` #'],
  ['heading-only-hashes', '# ####\n## # #\n###'],
  ['links', '[a](http://example.com) [b](https://x.y/z?q=1&r=2) [m](mailto:a@b.c) [j](javascript:alert(1)) [k](ftp://x)\n[a[b](http://x) [](http://x) [x]( http://y) [x](http://y z) [x](http://y\n[*em*](http://e) [`c`](http://c) [u_v](http://w_x)'],
  ['autolinks', 'see http://a.com, (https://b.org/x_y). 「http://c.jp/」 end http://d.io/a?b=1&c=2!\nhttp://\nhttp://x"y" http://z\'w\' http://q<r> ftp://no'],
  ['table', '| a | b | c |\n|:--|:-:|--:|\n| 1 | **2** | [3](http://t) |\n| x \\| y | | z |\n| short |\n| 1 | 2 | 3 | 4 |\n\nafter'],
  ['table-variants', 'a|b\n-|-\n1|2\n\n|a|\n|-|\n|x|\n\nh | i\n--- | ---\n\na | b\n- | - | -\n\n| a | b |\n||-|\n\n| a |\n|-||'],
  ['quotes', '> one\n> two\n>\n> > nested\n> > > deeper\n>> tight\n  > indented\n> # h in quote\n> - list in quote'],
  ['lists', '- a\n- b\n  - b1\n    - b2\n  - b3\n- c\n\n1. one\n2. two\n   1) inner\n3. three\n* star\n+ plus\n- bullet\n1. then numbered\n\t- tab indented\n-not a list'],
  ['code', '```js\nvar x = "<b>";\n# not a heading\n```\ninline `a < b` and ``\n```\nunclosed fence\n> x'],
  ['emphasis', '**bold** __bold__ *it* _it_ ~~del~~ snake_case_word 2*3*4 **un*closed _x_y_ ***both*** a__b__c'],
  ['hr-and-paragraphs', 'para line 1\npara line 2\n---\n***\n_ _ _\n- - -\n--\ntext <script>alert(1)</script> & "q" \'s\''],
  ['mixed', '# Title\n\nIntro with [link](http://l) and **bold**.\n\n| k | v |\n|---|---|\n| a | 1 |\n\n> quote\n\n- item `code`\n\n```\ncode\n```\n'],
  ['line-breaks', 'a\r\nb\rc\n\n\n\nd   \n  e'],
  ['separators-unicode', '# a \u2028\n- x\u2028y\n- \u2028x\n\u00a0# not heading\n|a|b|\n|\u00a0-\u00a0|-|'],
  ['inner-marked', '# 見出し{@abc1}ここ{/@abc1}\n\n- {@q2w3}item{/@q2w3}\n> {@zz99}quote{/@zz99}\nplain {@m1m1}range{/@m1m1} end', 'marked'],
  ['inner-render', 'text {@abc1}range{/@abc1} more\n# {@k9k9}h{/@k9k9}'],
  ['inner-marked-table', '| a | b |\n|---|---|\n| {@t1t1}x{/@t1t1} | y |', 'marked'],
  ['empty', ''],
];
const A = ' target="_blank" rel="noopener noreferrer"';
const EXPECTED = {
  'headings': '<h1>見出し 1</h1><h2>Two</h2><h3>three</h3><h4>four</h4><h5>five</h5><h6>six</h6><p>####### seven is text<br>#no space</p><h1>tab</h1><h1>全角の空白</h1><h1>trailing #hash</h1><h1>a # b</h1><h1></h1><h1><strong>bold</strong> and <code>code</code></h1>',
  'heading-only-hashes': '<h1></h1><h2>#</h2><p>###</p>',
  'links': `<p><a href="http://example.com"${A}>a</a> <a href="https://x.y/z?q=1&amp;r=2"${A}>b</a> <a href="mailto:a@b.c"${A}>m</a> [j](javascript:alert(1)) [k](ftp://x)<br><a href="http://x"${A}>a[b</a> [](<a href="http://x"${A}>http://x</a>) [x]( <a href="http://y"${A}>http://y</a>) [x](<a href="http://y"${A}>http://y</a> z) [x](<a href="http://y"${A}>http://y</a><br><a href="http://e"${A}><em>em</em></a> <a href="http://c"${A}><code>c</code></a> <a href="http://w_x"${A}>u_v</a></p>`,
  'autolinks': `<p>see <a href="http://a.com"${A}>http://a.com</a>, (<a href="https://b.org/x_y"${A}>https://b.org/x_y</a>). 「<a href="http://c.jp/"${A}>http://c.jp/</a>」 end <a href="http://d.io/a?b=1&amp;c=2"${A}>http://d.io/a?b=1&amp;c=2</a>!<br>http://<br><a href="http://x"${A}>http://x</a>&quot;y&quot; <a href="http://z"${A}>http://z</a>&#39;w&#39; <a href="http://q"${A}>http://q</a>&lt;r&gt; ftp://no</p>`,
  'table': `<table><thead><tr><th style="text-align:left">a</th><th style="text-align:center">b</th><th style="text-align:right">c</th></tr></thead><tbody><tr><td style="text-align:left">1</td><td style="text-align:center"><strong>2</strong></td><td style="text-align:right"><a href="http://t"${A}>3</a></td></tr><tr><td style="text-align:left">x | y</td><td style="text-align:center"></td><td style="text-align:right">z</td></tr><tr><td style="text-align:left">short</td><td style="text-align:center"></td><td style="text-align:right"></td></tr><tr><td style="text-align:left">1</td><td style="text-align:center">2</td><td style="text-align:right">3</td></tr></tbody></table><p>after</p>`,
  'table-variants': '<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table><table><thead><tr><th>a</th></tr></thead><tbody><tr><td>x</td></tr></tbody></table><table><thead><tr><th>h</th><th>i</th></tr></thead><tbody></tbody></table><p>a | b</p><ul><li>| - | -</li></ul><p>| a | b |<br>||-|</p><p>| a |<br>|-||</p>',
  'quotes': '<blockquote><p>one<br>two</p><blockquote><p>nested</p><blockquote><p>deeper</p></blockquote><p>tight</p></blockquote><p>indented</p><h1>h in quote</h1><ul><li>list in quote</li></ul></blockquote>',
  'lists': '<ul><li>a</li><li>b<ul><li>b1<ul><li>b2</li></ul></li><li>b3</li></ul></li><li>c</li></ul><ol><li>one</li><li>two<ol><li>inner</li></ol></li><li>three</li></ol><ul><li>star</li><li>plus</li><li>bullet</li></ul><ol><li>then numbered<ul><li>tab indented</li></ul></li></ol><p>-not a list</p>',
  'code': '<pre><code>var x = &quot;&lt;b&gt;&quot;;\n# not a heading</code></pre><p>inline <code>a &lt; b</code> and ``</p><pre><code>unclosed fence\n&gt; x</code></pre>',
  'emphasis': '<p><strong>bold</strong> <strong>bold</strong> <em>it</em> <em>it</em> <del>del</del> snake_case_word 2*3*4 **un*closed _x_y_ <em><strong>both</strong></em> a__b__c</p>',
  'hr-and-paragraphs': '<p>para line 1<br>para line 2</p><hr><hr><hr><hr><p>--<br>text &lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;q&quot; &#39;s&#39;</p>',
  'mixed': `<h1>Title</h1><p>Intro with <a href="http://l"${A}>link</a> and <strong>bold</strong>.</p><table><thead><tr><th>k</th><th>v</th></tr></thead><tbody><tr><td>a</td><td>1</td></tr></tbody></table><blockquote><p>quote</p></blockquote><ul><li>item <code>code</code></li></ul><pre><code>code</code></pre>`,
  'line-breaks': '<p>a<br>b<br>c</p><p>d   <br>  e</p>',
  'separators-unicode': '<h1>a</h1><p>- x\u2028y</p><ul><li>x</li></ul><p>\u00a0# not heading<br>|a|b|<br>|\u00a0-\u00a0|-|</p>',
  'inner-marked': '<h1>見出し\ue000abc1\ue001ここ\ue002abc1\ue001</h1><ul><li>\ue000q2w3\ue001item\ue002q2w3\ue001</li></ul><blockquote><p>\ue000zz99\ue001quote\ue002zz99\ue001</p></blockquote><p>plain \ue000m1m1\ue001range\ue002m1m1\ue001 end</p>',
  'inner-render': '<p>text range more</p><h1>h</h1>',
  'inner-marked-table': '<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>\ue000t1t1\ue001x\ue002t1t1\ue001</td><td>y</td></tr></tbody></table>',
  'empty': '',
};

let fails = 0;
function check(name, ok, detail) {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || !detail ? '' : '\n     ' + detail));
  if (!ok) fails++;
}

const M = load();
for (const [name, src, mode] of SAMPLES) {
  const got = mode === 'marked' ? M.renderMarked(src) : M.render(src);
  check('sample: ' + name, got === EXPECTED[name], 'got      ' + JSON.stringify(got) + '\n     expected ' + JSON.stringify(EXPECTED[name]));
}

// ---------- 3. quotes nested deeper than the limit ----------
for (const [name, src] of [['1', '>'.repeat(12000) + ' end'], ['2', '> '.repeat(12000) + 'end'], ['3', '>'.repeat(25) + ' a\n' + '>'.repeat(25) + ' b']]) {
  let html, err = null;
  try { html = M.render(src); } catch (e) { err = e; }
  const depth = html ? (html.match(/<blockquote>/g) || []).length : -1;
  check('quotes deeper than the limit ' + name + ': renders', !err, String(err));
  check('quotes deeper than the limit ' + name + ': ' + QUOTES + ' levels, the rest as text', depth === QUOTES && /end|a<br>/.test(html || '') && (html || '').indexOf('&gt;') >= 0,
    'levels ' + depth + ', ' + JSON.stringify((html || '').slice(-120)));
}
{
  const html = M.render('>'.repeat(QUOTES) + ' a');
  check('quote of exactly ' + QUOTES + ' levels is still all quotes', (html.match(/<blockquote>/g) || []).length === QUOTES && html.indexOf('&gt;') < 0, html);
}

// ---------- the line and total limits ----------
{
  const html = M.render('a'.repeat(TOTAL + 1000));
  check('text longer than the limit: the rest is left out and marked', html === '<p>' + 'a'.repeat(TOTAL) + '</p><p>…</p>', 'length ' + html.length + ' ends ' + JSON.stringify(html.slice(-20)));
  const long = '**b** [l](http://l) ' + 'x'.repeat(LINE);
  check('a line longer than the line limit is shown as plain text', M.render(long) === '<p>' + long + '</p>', JSON.stringify(M.render(long).slice(0, 80)));
  const atLimit = '**b** ' + 'x'.repeat(LINE - 6);
  check('a line at the line limit is still read', M.render(atLimit) === '<p><strong>b</strong> ' + 'x'.repeat(LINE - 6) + '</p>', JSON.stringify(M.render(atLimit).slice(0, 80)));
  const ranged = '{@abc1}a{/@abc1} ';
  check('inner-node ranges are measured up to the limit', M.renderMarked(ranged + 'x'.repeat(MARKED - ranged.length)) !== null);
  check('inner-node ranges are not measured above the limit', M.renderMarked(ranged + 'x'.repeat(MARKED - ranged.length + 1)) === null);
}

// ---------- 2. large inputs ----------
for (const [name, , expect, mode] of BIG) {
  const r = cp.spawnSync(process.execPath, [__filename, '--time', name], { timeout: CUT * 1000, encoding: 'utf8', maxBuffer: 1 << 20 });
  let res = null;
  try { res = JSON.parse(r.stdout); } catch (e) { /* cut or crashed */ }
  if (!res) { check('large: ' + name + ' finishes', false, r.error && r.error.code === 'ETIMEDOUT' ? 'not finished after ' + CUT + ' s' : 'exit ' + r.status + ' ' + String(r.stderr).slice(0, 300)); continue; }
  check('large: ' + name + ' finishes within ' + SECONDS + ' s (' + res.ms.toFixed(0) + ' ms)', res.ms < SECONDS * 1000, res.len + ' chars');
  if (expect !== undefined && expect !== null) check('large: ' + name + ' output', res.html === expect, JSON.stringify(res.html));
  if (mode === 'marked') check('large: ' + name + ': the ranges are measured', res.out > 0, 'renderMarked gave null');
}

console.log(fails ? fails + ' failed' : 'all passed');
process.exit(fails ? 1 : 0);
