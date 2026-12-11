// Copying boxes puts small attachments into the clipboard text too (clipboard.js embedBlobs; at most EMBED_ONE each, EMBED_ALL in all),
// so a paste on another PC's host brings them. Whether one goes in is decided by the size the host actually reads (the answer's
// Content-Length, else the bytes read), not by the size written in the content - the same rule as saving (save_embed.test.js).
// Runs alone:  .tools/node/node.exe tests/unit/clip_embed.test.js   (exit code 0 = pass, 1 = fail)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadVT } = require('./harness.js');

const { VT, ctx } = loadVT(['model.js', 'entity.js', 'clipboard.js']);

const H1 = 'a'.repeat(64), H2 = 'b'.repeat(64), H3 = 'c'.repeat(64);

function answer(bytes, length) {
  let read = 0;
  return {
    ok: true,
    headers: { get: (k) => (String(k).toLowerCase() === 'content-length' && length !== undefined ? String(length) : null) },
    arrayBuffer: () => { read++; return Promise.resolve(new Uint8Array(bytes).buffer); },
    reads: () => read,
  };
}
function serve(answers) { ctx.fetch = (url) => Promise.resolve(answers[url.slice(6, 70)] || { ok: false, status: 404 }); }

test('the size written in a content does not decide; the bytes read do', async () => {
  serve({ [H1]: answer([1, 2, 3]), [H2]: answer([4, 5]) });
  const att = await VT.Clipboard.embedBlobs('main', { [H1]: { name: 'a.png', mime: 'image/png', size: 1e12 }, [H2]: { name: 'b.png', mime: 'image/png', size: 2 } });
  assert.strictEqual(att[H1] && att[H1].embedded, true, 'embedded although its written size is huge');
  assert.strictEqual(att[H1].size, 3, 'the size is the one read');
  assert.strictEqual(att[H1].data, 'AQID');
  assert.strictEqual(att[H2].size, 2);
});

test('an answer bigger than one attachment may be is left a reference, without reading it', async () => {
  const big = answer([1], 5 * 1024 * 1024), small = answer([7, 8]);
  serve({ [H1]: big, [H3]: small });
  const att = await VT.Clipboard.embedBlobs('main', { [H1]: { name: 'a.bin', mime: null, size: 1 }, [H3]: { name: 'c.bin', mime: null, size: 2 } });
  assert.strictEqual(att[H1], undefined, 'not embedded');
  assert.strictEqual(big.reads(), 0, 'not read');
  assert.strictEqual(att[H3] && att[H3].embedded, true);
});

test('bytes read over the limit are not embedded either (no Content-Length)', async () => {
  serve({ [H1]: answer(new Array(4 * 1024 * 1024 + 1).fill(0)), [H2]: answer([9]) });
  const att = await VT.Clipboard.embedBlobs('main', { [H1]: { name: 'a.bin', mime: null, size: 1 }, [H2]: { name: 'b.bin', mime: null, size: 1 } });
  assert.strictEqual(att[H1], undefined);
  assert.strictEqual(att[H2] && att[H2].size, 1);
});

test('a copy that is no longer the latest stops asking', async () => {
  const a = answer([1]), b = answer([2]);
  serve({ [H1]: a, [H2]: b });
  let live = true;
  const p = VT.Clipboard.embedBlobs('main', { [H1]: { name: 'a', mime: null, size: 1 }, [H2]: { name: 'b', mime: null, size: 1 } }, () => { const l = live; live = false; return l; });
  await p;
  assert.strictEqual(a.reads() + b.reads(), 1, 'only the first was asked for');
});
