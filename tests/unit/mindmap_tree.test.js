// Mind maps without a page: the tree on a derived group's members (tree.js), the list reader (also tree.js) and the guard of
// Ctrl+Z for a topic somebody else has put a child under (history.js).
// Runs alone:  .tools/node/node.exe tests/unit/mindmap_tree.test.js   (exit code 0 = pass, 1 = fail)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadVT, plain, client, link, syncNow } = require('./harness.js');

const shape = (t, id) => [id].concat(t.kids[id].map((k) => shape(t, k)));
const list = (VT, text) => plain(VT.Tree.parseList(text)).map(function f(n) { return [n.text].concat(n.kids.map(f)); });

test('a list: tabs, blanks, bullets, numbers, headings', () => {
  const { VT } = loadVT();
  const want = [['市場', ['国内', ['関東']], ['海外']], ['技術']];
  assert.deepStrictEqual(list(VT, '市場\n\t国内\n\t\t関東\n\t海外\n技術'), want, 'tabs');
  assert.deepStrictEqual(list(VT, '- 市場\r\n  - 国内\r\n    - 関東\r\n  - 海外\r\n- 技術\r\n'), want, 'Markdown bullets, CRLF');
  assert.deepStrictEqual(list(VT, '1. 市場\n   1. 国内\n      * 関東\n   2. 海外\n\n2. 技術'), want, 'numbers, an empty line');
  assert.deepStrictEqual(list(VT, '# 市場\n## 国内\n- 関東\n## 海外\n# 技術'), want, 'headings with lines under them');
  assert.deepStrictEqual(list(VT, '- [ ] 買う\n- 3.5 倍\n-5 度'), [['買う'], ['3.5 倍'], ['-5 度']], 'what only looks like a bullet stays');
});

test('the tree: strangers go to the centre, a loop is opened the same way for everyone', () => {
  const { VT } = loadVT();
  const n = (tparent, tord) => ({ parent: 'g', tparent, tord });
  const N = { g: { type: 'group', troot: 'r', parent: 'root' }, r: n(null, 0), b: n('r', 2), a: n('r', 1), c: n('a', 1), x: n('gone', 3), y: n('z', 1), z: n('y', 1), out: { parent: 'root' } };
  const t = VT.Tree.of(N, 'g');
  assert.deepStrictEqual(plain(shape(t, 'r')), ['r', ['a', ['c']], ['y', ['z']], ['b'], ['x']], 'y and z hung on each other: the smaller id goes up');
  assert.strictEqual(plain(t.ids).length, 7, 'nobody is lost');
  delete N.r;
  assert.strictEqual(VT.Tree.of(N, 'g').ids.length, 6, 'the centre is gone: another one takes its place');
  assert.strictEqual(VT.Tree.of(N, 'nothing'), null);
});

test('Ctrl+Z does not take away a topic with somebody else\'s child under it', () => {
  const a = client(1), b = client(2);
  link(a, b);
  const add = (p, id, extra) => { p.history.mark(); p.model.apply({ type: 'addNode', node: Object.assign({ id, type: 'topic', parentId: 'g', contentId: 'c' + id, x: 0, y: 0, w: 60, h: 30 }, extra), content: { id: 'c' + id, text: id } }); };
  a.model.apply({ type: 'addNode', node: { id: 'g', type: 'group', gkind: 'mindmap', troot: 'r', parentId: 'root', contentId: 'cg', x: 0, y: 0, w: 0, h: 0 }, content: { id: 'cg', text: '' } });
  add(a, 'r', { tord: 0 });
  add(a, 'm', { tparent: 'r', tord: 1 });
  syncNow(a, b);
  add(b, 'k', { tparent: 'm', tord: 1 });
  syncNow(a, b);
  a.history.undo();
  syncNow(a, b);
  for (const p of [a, b]) assert.deepStrictEqual(plain(shape(p.VT.Tree.of(p.model.doc.nodes, 'g'), 'r')), ['r', ['m', ['k']]]);
});
