// Saving a sheet as JSON puts the attachments into the file (saveload.js embed). Whether one goes in is decided by the size the
// host actually reads (the answer's Content-Length, else the bytes read), not by the size written in the content.
// Runs alone:  .tools/node/node.exe tests/unit/save_embed.test.js   (exit code 0 = pass, 1 = fail)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadVT } = require('./harness.js');

const { VT, ctx } = loadVT(['model.js', 'entity.js', 'kinds.js', 'inner.js', 'markdown.js', 'nodekinds.js', 'geometry.js', 'route.js',
  'layout.js', 'groups.js', 'table.js', 'cellsync.js', 'saveload.js']);

const H1 = 'a'.repeat(64), H2 = 'b'.repeat(64), H3 = 'c'.repeat(64);
const app = { sheet: 'main' };

function answer(bytes, length) {
  let read = 0;
  return {
    ok: true,
    headers: { get: (k) => (String(k).toLowerCase() === 'content-length' && length !== undefined ? String(length) : null) },
    arrayBuffer: () => { read++; return Promise.resolve(new Uint8Array(bytes).buffer); },
    reads: () => read,
  };
}

test('the size written in a content does not decide; the bytes read do', async () => {
  const answers = { [H1]: answer([1, 2, 3]), [H2]: answer([4, 5]) };
  ctx.fetch = (url) => Promise.resolve(answers[url.slice(6, 70)]);
  const file = { _hashes: { [H1]: { name: 'a.png', mime: 'image/png', size: 1e12 }, [H2]: { name: 'b.png', mime: 'image/png', size: 2 } } };
  const out = await VT.SaveLoad.embed(app, file);
  assert.strictEqual(out._stats.embedded, 2);
  assert.strictEqual(out._stats.tooBig, 0);
  assert.strictEqual(out.attachments[H1].embedded, true);
  assert.strictEqual(out.attachments[H1].size, 3, 'the size is the one read');
  assert.strictEqual(out.attachments[H2].size, 2);
});

test('an answer bigger than the whole limit is a reference only, without reading it', async () => {
  const big = answer([1], 1e12), small = answer([7, 8]);
  const answers = { [H1]: big, [H3]: small };
  ctx.fetch = (url) => Promise.resolve(answers[url.slice(6, 70)]);
  const file = { _hashes: { [H1]: { name: 'a.bin', mime: 'application/octet-stream', size: 1 }, [H3]: { name: 'c.bin', mime: 'application/octet-stream', size: 2 } } };
  const out = await VT.SaveLoad.embed(app, file);
  assert.strictEqual(out._stats.tooBig, 1);
  assert.strictEqual(out._stats.embedded, 1);
  assert.strictEqual(out.attachments[H1].embedded, false);
  assert.strictEqual(big.reads(), 0, 'not read');
  assert.strictEqual(out.attachments[H3].embedded, true);
});
