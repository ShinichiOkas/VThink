// Attachments shown as a document (web/js/docview.js) and file thumbnails (web/js/thumbs.js): reading them again.
//   (1) a .md without a charset mark that is not UTF-8 is read as Shift_JIS (B-12); UTF-8 (with or without a BOM) reads as before
//   (2) a document whose fetch failed is asked for again after a while (B-13); a file that is not a document (NUL bytes) is not
//   (3) a thumbnail whose fetch failed is asked for again; so is an Office thumbnail the host said "none" to (its settings may change, F-11)
// The real web/js files run in a vm (tests/unit/harness.js) with a fake fetch and a clock the test moves.
// Runs alone: .tools/node/node.exe tests/unit/attach_reask.test.js   (exit 0 = pass, 1 = fail)
'use strict';
const H = require('./harness');

let failed = 0;
function check(ok, what) { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failed++; }
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let i = 0; i < 30; i++) await tick(); }

function page(files) {
  const { VT, ctx } = H.loadVT(H.PURE_FILES.concat(files));
  let now = 1e12;
  const RealDate = Date;
  function FakeDate(...a) { return a.length ? new RealDate(...a) : new RealDate(now); }
  FakeDate.now = () => now;
  ctx.Date = FakeDate;
  ctx.TextDecoder = TextDecoder;
  ctx.URL = URL;
  const p = { VT, ctx, asked: [], answer: null, later: (ms) => { now += ms; } };
  ctx.fetch = function (url) {
    p.asked.push(String(url));
    const a = p.answer(url);
    if (a instanceof Error) return Promise.reject(a);
    return Promise.resolve({
      ok: a.status === 200, status: a.status, body: null,
      arrayBuffer: () => Promise.resolve(Uint8Array.from(a.bytes || []).buffer),
      blob: () => Promise.resolve(a.bytes || []),
      json: () => Promise.resolve(a.json || {}),
    });
  };
  VT.Attach = { blobUrl: (c) => '/blob/' + c.hash, okHash: () => true };
  VT.app = { sheet: 's', requestRender() {}, toast() {} };
  return p;
}
const HASH = (n) => String(n).repeat(64).slice(0, 64);

async function main() {
  // (1) charsets
  {
    const p = page(['docview.js']);
    const D = p.VT.DocView;
    const cases = {
      sjis: Buffer.from([0x23, 0x20, 0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0x0a, 0x96, 0x7b, 0x95, 0xb6, 0x0a]), // "# 日本語\n本文\n" in Shift_JIS
      utf8: Buffer.from('# 日本語\n本文\n', 'utf8'),
      bom: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('# 日本語\n本文\n', 'utf8')]),
    };
    const got = {};
    for (const k of Object.keys(cases)) {
      p.answer = () => ({ status: 200, bytes: cases[k] });
      const e = D.get({ hash: HASH(k.length) + k, name: k + '.md', mime: '' });
      await settle();
      got[k] = e;
    }
    check(got.sjis.state === 'ok' && got.sjis.text === '# 日本語\n本文\n', '(1) a Shift_JIS .md is read as Shift_JIS (' + JSON.stringify(got.sjis.text) + ')');
    check(got.utf8.state === 'ok' && got.utf8.text === '# 日本語\n本文\n', '(1) a UTF-8 .md reads as before');
    check(got.bom.state === 'ok' && got.bom.text === '# 日本語\n本文\n', '(1) a UTF-8 .md with a BOM reads as before');
  }
  // (2) documents: a failed fetch is asked again, a non-document is not
  {
    const p = page(['docview.js']);
    const D = p.VT.DocView;
    const c = { hash: HASH(1), name: 'a.md', mime: '' };
    p.answer = () => new Error('network');
    let e = D.get(c);
    await settle();
    check(e.state === 'none', '(2) the fetch failed: no document for now');
    p.answer = () => ({ status: 200, bytes: Buffer.from('# ok\n') });
    D.get(c); await settle();
    check(p.asked.length === 1, '(2) not asked again at once (asked ' + p.asked.length + ')');
    p.later(5 * 60 * 1000);
    e = D.get(c); await settle(); e = D.get(c);
    check(p.asked.length === 2 && e.state === 'ok' && e.text === '# ok\n', '(2) after a while it is asked again and shown (' + e.state + ', asked ' + p.asked.length + ')');
    const c2 = { hash: HASH(2), name: 'b.md', mime: '' };
    p.answer = () => ({ status: 200, bytes: Buffer.from([0x61, 0x00, 0x62]) });
    D.get(c2); await settle();
    p.later(60 * 60 * 1000);
    const e2 = D.get(c2); await settle();
    check(e2.state === 'none' && p.asked.length === 3, '(2) a file that is not a document is not asked again (asked ' + p.asked.length + ')');
    const c3 = { hash: HASH(6), name: 'c.md', mime: '' };
    p.answer = () => ({ status: 403 });
    D.get(c3); await settle();
    p.later(60 * 60 * 1000);
    const e3 = D.get(c3); await settle();
    check(e3.state === 'none' && p.asked.length === 4, '(2) a refused fetch (403) is not asked again (asked ' + p.asked.length + ')');
  }
  // (3) thumbnails
  {
    const p = page(['thumbs.js']);
    const T = p.VT.Thumbs;
    T.caps = { office: { word: true }, enabled: true, detected: true };
    const c = { hash: HASH(3), name: 'a.txt', mime: 'text/plain' };
    p.answer = () => new Error('network');
    T.get(c); await settle();
    check(T.get(c).state === 'none', '(3) the text thumbnail fetch failed: none for now');
    p.answer = () => ({ status: 200, bytes: Buffer.from('line one\nline two\n') });
    p.later(5 * 60 * 1000);
    T.get(c); await settle();
    const t = T.get(c);
    check(t.state === 'ok' && t.lines && t.lines[0] === 'line one', '(3) after a while the text thumbnail is asked again and shown (' + t.state + ')');
    const o = { hash: HASH(4), name: 'b.docx', mime: '' };
    p.answer = () => ({ status: 404 });
    T.get(o); await settle();
    check(T.get(o).state === 'none', '(3) the host says no Office thumbnail: none for now');
    p.answer = () => ({ status: 200 });
    p.later(5 * 60 * 1000);
    T.get(o); await settle();
    check(T.get(o).state === 'ok', '(3) after a while the Office thumbnail is asked again (the host allowed it meanwhile)');
    const n = { hash: HASH(5), name: 'c.bin', mime: '' };
    T.get(n);
    const before = p.asked.length;
    p.later(60 * 60 * 1000);
    T.get(n); await settle();
    check(T.get(n).state === 'none' && p.asked.length === before, '(3) a file with no thumbnail kind is never asked');
  }
}

main().then(() => { console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); },
  (e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
