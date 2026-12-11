// Tables looked up with names that come from outside (a file, a paste, another person's edit) answer only for the names
// put into them: any other name is "not there", and nothing throws. The names tried are the ones every plain object
// already answers to (Object.prototype's own names).
//   block arrow shapes (arrowshapes.js), the SVG allow-lists (svgsanitize.js), the kind registries (kinds.js),
//   the id remap (entity.js), the file reader's id tables and adding a file (saveload.js), the icon cache (icons.js)
// Runs alone:  .tools/node/node.exe tests/unit/own_keys.test.js   (exit code 0 = pass, 1 = fail)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadVT, plain, Y } = require('./harness.js');

const NAMES = Object.getOwnPropertyNames(Object.prototype);
const { VT } = loadVT(['model.js', 'entity.js', 'kinds.js', 'nodekinds.js', 'svgsanitize.js', 'arrowshapes.js', 'icons.js', 'saveload.js']);

test('block arrows: only the shapes it has', () => {
  for (const name of NAMES) {
    const id = 'arrow_' + name;
    assert.strictEqual(VT.ArrowShapes.has(id), false, id);
    assert.strictEqual(VT.ArrowShapes.stretched(id), false, id);
    assert.strictEqual(VT.ArrowShapes.draw(id, 100, 50), null, id);
  }
  assert.strictEqual(VT.ArrowShapes.has('arrow_right'), true);
  assert.ok(VT.ArrowShapes.draw('arrow_right', 100, 50).d.length > 10);
});

test('SVG allow-lists: style sheet properties and values outside the lists are dropped', () => {
  for (const name of NAMES) {
    const rules = plain(VT.SvgSanitize._readCss(['path{' + name + ':1;fill:#f00}', 'g{display:' + name + '}']));
    assert.deepStrictEqual(rules, [{ tag: 'path', cls: '', id: '', decls: { fill: '#f00' } }, { tag: 'g', cls: '', id: '', decls: {} }], name);
    assert.strictEqual(VT.SvgSanitize._valueOk('display', name), false, name);
  }
});

test('node kinds and edge kinds: an unknown type is the base kind', () => {
  for (const name of NAMES) {
    assert.strictEqual(VT.Kinds.get({ type: name }).name, VT.Kinds.BASE, 'node ' + name);
    assert.strictEqual(VT.Kinds.isKind({ type: name }, 'group'), false, 'node ' + name);
    assert.strictEqual(VT.EdgeKinds.get({ type: name }).name, VT.EdgeKinds.BASE, 'edge ' + name);
  }
  assert.strictEqual(VT.Kinds.get({ type: 'box' }).name, 'text');
  assert.strictEqual(VT.Kinds.get({ type: 'group' }).name, 'group');
});

test('id remap: a string that is no id stays as it is in a reference place', () => {
  const map = { n_a: 'n_b' };
  for (const name of NAMES) {
    const e = JSON.parse(JSON.stringify(VT.Entity.remap({ from: { nodeId: name }, to: { nodeId: name + '#r1|k1' } }, map, 'edge')));
    assert.strictEqual(e.from.nodeId, name, name);
    assert.strictEqual(e.to.nodeId, name + '#r1|k1', name);
    const n = JSON.parse(JSON.stringify(VT.Entity.remap({ parentId: 'n_a', cells: { k: name } }, map, 'node')));
    assert.strictEqual(n.parentId, 'n_b', name);
    assert.strictEqual(n.cells.k, name, name);
  }
});

test('icon cache: a name it was never given is not an entry', () => {
  for (const name of NAMES) {
    const e = VT.Icons.get(name);
    assert.ok(e === null || (e && typeof e === 'object' && typeof e.state === 'string'), name);
  }
});

// (values are strings only: arrays made inside the test's vm are not ones Yjs takes)
function fileWith(names) {
  const nodes = [], contents = [], edges = [];
  contents.push({ id: 'c_1', text: 'a' });
  nodes.push({ id: 'n_1', parentId: 'root', x: 0, y: 0, w: 100, h: 40, contentId: 'c_1' });
  names.forEach((name, i) => {
    contents.push({ id: name, text: 'v' + i, note: name });
    nodes.push({ id: 'n_v' + i, parentId: name, x: 0, y: 60, w: 100, h: 40, contentId: name, route: name });
    edges.push({ id: 'e_' + i, from: { nodeId: 'n_1' }, to: { nodeId: name } });
  });
  return { format: VT.SaveLoad.FORMAT, version: 1, nodes, contents, edges };
}

test('reading a file: ids are told apart only by what the file has', () => {
  const f = VT.SaveLoad.parse(JSON.stringify(fileWith(NAMES))).file;
  for (const name of NAMES) assert.ok(f.contents.some((c) => c.id === name), 'a content with such an id is kept: ' + name);
  assert.strictEqual(f.nodes.length, NAMES.length + 1);
  assert.strictEqual(f.edges.length, 0, 'a line to a box that is not in the file is dropped');
  for (const n of f.nodes) assert.strictEqual(n.parentId, 'root', 'a parent that is not in the file is the sheet');
});

test('adding a file whose ids and values are such names', () => {
  const ydoc = new Y.Doc();
  const app = { ydoc, model: new VT.Model(ydoc), editor: { commit() {} }, history: { mark() {} } };
  const ids = VT.SaveLoad.applyImport(app, VT.SaveLoad.parse(JSON.stringify(fileWith(NAMES))), { x: 0, y: 0 });
  assert.strictEqual(ids.length, NAMES.length + 1);
  const nodes = ydoc.getMap('nodes').toJSON(), contents = ydoc.getMap('contents').toJSON();
  assert.strictEqual(Object.keys(nodes).length, NAMES.length + 1);
  assert.strictEqual(Object.keys(contents).length, NAMES.length + 1);
  const routes = [];
  for (const n of Object.values(nodes)) {
    const c = contents[n.contentId];
    assert.ok(c, 'every box has its (new) content');
    if (n.route !== undefined) { assert.strictEqual(n.route, c.note, 'a value is not taken for an id'); routes.push(n.route); }
  }
  assert.strictEqual(routes.length, NAMES.length);
});

test('adding a file whose values (not ids) are such names: the values stay as they are', () => {
  const ydoc = new Y.Doc();
  const app = { ydoc, model: new VT.Model(ydoc), editor: { commit() {} }, history: { mark() {} } };
  const nodes = [], contents = [];
  NAMES.forEach((name, i) => {
    contents.push({ id: 'c_' + i, text: 'v' + i, note: name });
    nodes.push({ id: 'n_' + i, parentId: 'root', x: 0, y: 60 * i, w: 100, h: 40, contentId: 'c_' + i, route: name });
  });
  const file = { format: VT.SaveLoad.FORMAT, version: 1, nodes, contents, edges: [] };
  const ids = VT.SaveLoad.applyImport(app, VT.SaveLoad.parse(JSON.stringify(file)), { x: 0, y: 0 });
  assert.strictEqual(ids.length, NAMES.length);
  const yn = ydoc.getMap('nodes').toJSON(), yc = ydoc.getMap('contents').toJSON();
  assert.deepStrictEqual(Object.values(yn).map((n) => n.route).sort(), NAMES.slice().sort());
  assert.deepStrictEqual(Object.values(yc).map((c) => c.note).sort(), NAMES.slice().sort());
});
