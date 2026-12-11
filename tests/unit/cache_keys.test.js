// The pages' caches are looked up with names that come from the sheet (a file's hash, a link's URL, a line's id): they answer only
// for the names put into them. A name every plain object already answers to (Object.prototype's own names) is "not cached yet":
// the page asks the host for it like for any other name.
//   file thumbnails (thumbs.js), md / html documents (docview.js), guest files on the host's page (guestfiles.js),
//   link cards (linknode.js), routed lines (route.js)
// Runs alone:  .tools/node/node.exe tests/unit/cache_keys.test.js   (exit code 0 = pass, 1 = fail)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadVT } = require('./harness.js');

const NAMES = Object.getOwnPropertyNames(Object.prototype);

function pageWith(file) {
  const { VT, ctx } = loadVT(['model.js', 'entity.js', 'kinds.js', 'geometry.js', 'table.js', file]);
  const asked = [];
  ctx.fetch = (url) => { asked.push(String(url)); return new Promise(() => {}); }; // the host's answer never comes here
  VT.Attach = { blobUrl: (c) => '/blob/' + c.hash };
  return { VT, asked };
}

test('file thumbnails: an entry only for a hash that was asked for', () => {
  const { VT, asked } = pageWith('thumbs.js');
  for (const name of NAMES) {
    const e = VT.Thumbs.get({ hash: name, name: 'notes.txt' });
    assert.ok(e && e.state === 'pending' && e.kind === 'text', name);
  }
  assert.strictEqual(asked.length, NAMES.length, 'the host is asked once for each');
  assert.strictEqual(Object.keys(VT.Thumbs.cache).length, NAMES.length);
});

test('md / html documents: an entry only for a hash that was asked for', () => {
  const { VT, asked } = pageWith('docview.js');
  for (const name of NAMES) {
    const e = VT.DocView.get({ hash: name, name: 'notes.md' });
    assert.ok(e && e.state === 'pending' && e.kind === 'md', name);
  }
  assert.strictEqual(asked.length, NAMES.length, 'the host is asked once for each');
});

test('guest files: the host is asked about every hash it was not asked about yet', () => {
  const { VT, asked } = pageWith('guestfiles.js');
  VT.Thumbs = { hostPage: true };
  for (const name of NAMES) assert.strictEqual(VT.GuestFiles.info(name), null, name);
  assert.strictEqual(asked.length, NAMES.length, 'the host is asked once for each');
});

test('link cards and routed lines: their tables have only the names put into them', () => {
  const { VT } = loadVT(['model.js', 'entity.js', 'kinds.js', 'nodekinds.js', 'geometry.js', 'table.js', 'route.js']);
  assert.strictEqual(Object.getPrototypeOf(VT.Route.cache), null, 'route cache');
  const ln = loadVT(['model.js', 'entity.js', 'kinds.js', 'nodekinds.js', 'geometry.js', 'linknode.js']).VT.LinkNode;
  assert.strictEqual(Object.getPrototypeOf(ln.cache), null, 'link cache');
  assert.strictEqual(Object.getPrototypeOf(ln.ownUrls), null, 'own links');
});
