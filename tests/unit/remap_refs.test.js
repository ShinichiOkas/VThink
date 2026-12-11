// Adding a file to a sheet (saveload.js applyImport) gives every box / content / line a new id. Every REFERENCE must follow
// (the box's parent and content, a table's cells, a layout's centre / root, a line's ends on a box / a table part), and a value
// that only happens to be spelled like an id must stay as it is (a table's type, a line's shape, a badge, a label).
// One file with one of each kind of reference; the ids are chosen to be spelled like such values.
// Runs alone:  .tools/node/node.exe tests/unit/remap_refs.test.js   (exit code 0 = pass, 1 = fail)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadVT, Y } = require('./harness.js');

// Objects made inside the test's vm are not ones Yjs takes (it checks the realm's Object / Array): copy plain values into
// this realm on the way in. Only for this test process.
const ySet = Y.Map.prototype.set;
Y.Map.prototype.set = function (k, v) {
  if (v && typeof v === 'object' && !(v instanceof Y.AbstractType) && !(v instanceof Uint8Array)) v = JSON.parse(JSON.stringify(v));
  return ySet.call(this, k, v);
};

const { VT } = loadVT(['model.js', 'entity.js', 'kinds.js', 'inner.js', 'markdown.js', 'nodekinds.js', 'geometry.js', 'route.js',
  'layout.js', 'groups.js', 'table.js', 'cellsync.js', 'saveload.js']);

function file() {
  const contents = [
    { id: 'curve', text: 'map centre' },              // content ids spelled like values
    { id: 'c_leaf', text: 'leaf', badge: 'DB' },
    { id: 'DB', text: 'db box', note: 'table' },
    { id: 'c_tbl', text: '' },
    { id: 'c_cell', text: 'cell text' },
    { id: 'c_tree', text: 'tree root' },
  ];
  const nodes = [
    { id: 'g1', type: 'group', parentId: 'root', contentId: 'c_tbl', x: 0, y: 0, layout: { active: 'radial', radial: { centerNodeId: 'table' } } },
    { id: 'table', parentId: 'g1', contentId: 'curve', x: 10, y: 10, w: 100, h: 40 },                 // a box whose id is a type name
    { id: 'n_leaf', parentId: 'g1', contentId: 'c_leaf', x: 200, y: 10, w: 100, h: 40, route: 'curve' },
    { id: 'n_db', parentId: 'root', contentId: 'DB', x: 400, y: 10, w: 100, h: 40, label: 'table' },
    { id: 'n_avatar', parentId: 'root', contentId: 'DB', x: 400, y: 100, w: 100, h: 40 },              // shares a content
    { id: 't1', type: 'table', parentId: 'root', contentId: 'c_tbl', x: 0, y: 300, rows: ['r1'], cols: ['k1'],
      cells: { 'r1|k1': 'c_cell' }, $y: { rows: 'array', cols: 'array', cells: 'map' } },
    { id: 'g2', type: 'group', parentId: 'root', contentId: 'c_tbl', x: 600, y: 0, layout: { active: 'tree', tree: { rootNodeId: 'n_tree', direction: 'down' } } },
    { id: 'n_tree', parentId: 'g2', contentId: 'c_tree', x: 610, y: 10, w: 100, h: 40 },
  ];
  const edges = [
    { id: 'e1', from: { nodeId: 'table' }, to: { nodeId: 'n_leaf' }, route: 'curve', label: 'DB' },
    { id: 'e2', from: { nodeId: 't1#x:r1|k1' }, to: { nodeId: 'n_db', anchor: 'n' } },
    { id: 'e3', from: { nodeId: 't1#r:r1' }, to: { nodeId: 'n_tree' }, type: 'table' },
  ];
  return { format: VT.SaveLoad.FORMAT, version: 1, nodes, contents, edges };
}

function addTo() {
  const ydoc = new Y.Doc();
  const app = { ydoc, model: new VT.Model(ydoc), editor: { commit() {} }, history: { mark() {} } };
  const parsed = VT.SaveLoad.parse(JSON.stringify(file()));
  VT.SaveLoad.applyImport(app, parsed, { x: 0, y: 0 });
  const N = ydoc.getMap('nodes').toJSON(), C = ydoc.getMap('contents').toJSON(), E = ydoc.getMap('edges').toJSON();
  const byText = (t) => Object.keys(N).find((id) => C[N[id].contentId] && C[N[id].contentId].text === t);
  return { N, C, E, byText };
}

test('every reference follows the new ids', () => {
  const { N, C, E, byText } = addTo();
  assert.strictEqual(Object.keys(N).length, 8);
  for (const id of Object.keys(N)) {
    const n = N[id];
    assert.ok(C[n.contentId], 'content of ' + id);
    assert.ok(n.parentId === 'root' || N[n.parentId], 'parent of ' + id);
  }
  const centre = byText('map centre'), leaf = byText('leaf'), db = Object.keys(N).filter((id) => N[id].contentId === N[byText('db box')].contentId);
  assert.strictEqual(db.length, 2, 'the two boxes still share one content');
  const g1 = Object.keys(N).find((id) => N[id].layout && N[id].layout.active === 'radial');
  assert.strictEqual(N[g1].layout.radial.centerNodeId, centre, 'the mind map centre');
  assert.strictEqual(N[centre].parentId, g1);
  const g2 = Object.keys(N).find((id) => N[id].layout && N[id].layout.active === 'tree');
  assert.strictEqual(N[g2].layout.tree.rootNodeId, byText('tree root'), 'the tree root');
  const t = Object.keys(N).find((id) => N[id].type === 'table');
  const cid = N[t].cells['r1|k1'];
  assert.ok(cid !== 'c_cell' && C[cid], 'the cell content (its text may follow the box its line goes to: cellsync.js)');
  const ends = Object.values(E).map((e) => [e.from.nodeId, e.to.nodeId]);
  assert.ok(ends.some((p) => p[0] === centre && p[1] === leaf), 'box to box');
  assert.ok(ends.some((p) => p[0] === t + '#x:r1|k1' && db.includes(p[1])), 'cell to box');
  assert.ok(ends.some((p) => p[0] === t + '#r:r1' && p[1] === byText('tree root')), 'row to box');
});

test('values spelled like an id stay as they are', () => {
  const { N, C, E, byText } = addTo();
  const t = Object.keys(N).find((id) => N[id].rows);
  assert.ok(t && N[t].type === 'table', 'a table stays a table');
  assert.strictEqual(N[byText('leaf')].route, 'curve', 'a box attribute');
  assert.strictEqual(C[N[byText('leaf')].contentId].badge, 'DB', 'a content attribute');
  assert.strictEqual(C[N[byText('db box')].contentId].note, 'table');
  const e1 = Object.values(E).find((e) => e.label !== undefined);
  assert.strictEqual(e1.route, 'curve', 'a line shape');
  assert.strictEqual(e1.label, 'DB', 'a line label');
  assert.ok(Object.values(E).some((e) => e.type === 'table'), 'a line attribute');
  const db = Object.keys(N).find((id) => N[id].label !== undefined);
  assert.strictEqual(N[db].label, 'table', 'a free text key');
});

test('the reference places can be named by a kind', () => {
  assert.strictEqual(typeof VT.Entity.addRef, 'function');
  VT.Entity.addRef('node', ['s8test', 'target']);
  const out = VT.Entity.remap({ id: 'a', s8test: { target: 'b', other: 'b' } }, { a: 'A', b: 'B' }, 'node');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(out)), { id: 'a', s8test: { target: 'B', other: 'b' } });
});
