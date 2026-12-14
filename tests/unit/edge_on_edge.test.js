// A line end on another line (model.js, geometry.js edgeBox, saveload.js parse): where it sits, what goes with a removed line,
// no loops (also when two people make one together), Undo, and reading files.
// Runs alone:  .tools/node/node.exe tests/unit/edge_on_edge.test.js   (exit code 0 = pass, 1 = fail)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadVT, plain, client, link, syncNow, Y, PURE_FILES } = require('./harness.js');

const ySet = Y.Map.prototype.set; // objects made in the test's vm: copied into this realm (as in remap_refs.test.js)
Y.Map.prototype.set = function (k, v) {
  if (v && typeof v === 'object' && !(v instanceof Y.AbstractType) && !(v instanceof Uint8Array)) v = JSON.parse(JSON.stringify(v));
  return ySet.call(this, k, v);
};

function box(p, id, x, y) {
  p.model.apply({ type: 'addNode', node: { id, parentId: 'root', contentId: 'c_' + id, x, y, w: 100, h: 40 }, content: { id: 'c_' + id, text: id } });
}
function line(p, id, from, to, more) {
  p.history.mark();
  p.model.apply({ type: 'addEdge', edge: Object.assign({ id, from: { nodeId: from, anchor: 'auto' }, to: { nodeId: to, anchor: 'auto' }, label: '' }, more) });
}
function abc(p) { // a -> b, and c on the middle of it
  box(p, 'a', 0, 0); box(p, 'b', 400, 0); box(p, 'c', 200, 300);
  line(p, 'ab', 'a', 'b');
  line(p, 'cx', 'c', 'ab');
}
const ids = (p) => Object.keys(plain(p.model.doc.edges)).sort();
const path = (p, id) => p.VT.Geo.edgePoints(p.model, p.model.edge(id));

test('the end sits on the middle of the path, or on the border of the text box, and follows', () => {
  const p = client(1); abc(p);
  for (const route of ['straight', 'ortho', 'curve']) {
    for (const mine of ['straight', 'ortho', 'curve']) {
      p.model.apply({ type: 'updateEdge', id: 'ab', patch: { route, label: '' } });
      p.model.apply({ type: 'updateEdge', id: 'cx', patch: { route: mine } });
      p.model.apply({ type: 'updateNode', id: 'b', patch: { x: 400, y: 0 } });
      for (const y of [0, 130]) {
        p.model.apply({ type: 'updateNode', id: 'b', patch: { y } });
        const t = path(p, 'ab'), q = path(p, 'cx');
        assert.ok(Math.hypot(q.x2 - t.mx, q.y2 - t.my) < 1e-6, `${mine} on ${route}, b at ${y}`);
      }
      p.model.apply({ type: 'updateEdge', id: 'ab', patch: { label: 'some text' } });
      const t = path(p, 'ab'), q = path(p, 'cx'), b = p.VT.Geo.labelBox(t, 'some text');
      const dx = Math.min(Math.abs(q.x2 - b.x), Math.abs(q.x2 - b.x - b.w)), dy = Math.min(Math.abs(q.y2 - b.y), Math.abs(q.y2 - b.y - b.h));
      assert.ok(Math.min(dx, dy) < 1e-6 && q.x2 >= b.x - 1e-6 && q.x2 <= b.x + b.w + 1e-6 && q.y2 >= b.y - 1e-6 && q.y2 <= b.y + b.h + 1e-6, `${mine} on the text of ${route}`);
    }
  }
});

test('a line being bent: the lines on it follow the preview', () => {
  const p = client(1); abc(p);
  p.model.apply({ type: 'updateEdge', id: 'ab', patch: { route: 'curve' } });
  const y0 = path(p, 'cx').y2;
  let bend = null;
  p.model.bendNow = () => bend;
  bend = { edgeId: 'ab', waypoints: [{ x: 250, y: 120 }] };
  assert.ok(path(p, 'cx').y2 > y0 + 60);
  bend = null;
  assert.strictEqual(path(p, 'cx').y2, y0);
});

test('a line between a group and a line inside it ends on the near side of the outline', () => {
  const p = client(1);
  p.model.apply({ type: 'addNode', node: { id: 'g', type: 'group', fixed: true, parentId: 'root', contentId: 'cg', x: 0, y: 0, w: 600, h: 400 }, content: { id: 'cg', text: 'g' } });
  box(p, 'a', 50, 300); box(p, 'b', 350, 300);
  ['a', 'b'].forEach((id) => p.model.apply({ type: 'updateNode', id, patch: { parentId: 'g' } }));
  line(p, 'ab', 'a', 'b');
  line(p, 'gx', 'g', 'ab');
  const q = path(p, 'gx');
  assert.deepStrictEqual([q.x1, q.y1, q.x2, q.y2], [250, 400, 250, 320]);
});

test('no loops: on itself, on a line that hangs on it, at any depth', () => {
  const p = client(1); abc(p); box(p, 'd', 600, 300);
  line(p, 'dx', 'd', 'cx');
  const before = JSON.stringify(p.model.doc.edges);
  const move = (id, end, nodeId) => p.model.apply({ type: 'reconnectEdge', id, end, nodeId });
  move('ab', 'to', 'ab'); move('ab', 'to', 'cx'); move('ab', 'from', 'dx'); move('cx', 'from', 'dx'); move('cx', 'to', 'nothing');
  assert.strictEqual(JSON.stringify(p.model.doc.edges), before);
  line(p, 'self', 'a', 'self');
  assert.deepStrictEqual(ids(p), ['ab', 'cx', 'dx']);
  move('dx', 'to', 'ab'); // not a loop
  assert.strictEqual(p.model.edge('dx').to.nodeId, 'ab');
});

test('removing a line / a box takes the lines on it along; one Undo brings all back', () => {
  for (const op of [{ type: 'removeEdge', id: 'ab' }, { type: 'removeNode', id: 'b' }]) {
    const p = client(1); abc(p); box(p, 'd', 600, 300);
    line(p, 'dx', 'd', 'cx');
    const before = plain(p.model.ydoc.getMap('edges').toJSON());
    p.history.mark();
    p.model.apply(op);
    assert.deepStrictEqual(plain(p.model.yedges.toJSON()), {}, op.type);
    p.history.undo();
    assert.deepStrictEqual(plain(p.model.yedges.toJSON()), before, op.type);
    assert.deepStrictEqual(ids(p), ['ab', 'cx', 'dx']);
  }
});

test('a table row removed: its lines, and the lines on them', () => {
  const p = client(1); box(p, 'a', 0, 0); box(p, 'c', 0, 300);
  p.model.apply({ type: 'addTable', node: { id: 't', contentId: 'ct', x: 300, y: 0 }, content: { id: 'ct', text: 't' }, rows: ['r1', 'r2'], cols: ['k1'] });
  line(p, 'e1', 'a', 't#r:r1'); line(p, 'e2', 'a', 't#r:r2'); line(p, 'on1', 'c', 'e1'); line(p, 'on2', 'c', 'e2');
  p.model.apply({ type: 'removeRow', tableId: 't', rowId: 'r1' });
  assert.deepStrictEqual(Object.keys(p.model.yedges.toJSON()).sort(), ['e2', 'on2']);
});

test('two people attach two lines to each other at the same moment: both pages show the same and neither hangs', () => {
  const a = client(1), b = client(2);
  link(a, b);
  box(a, 'a', 0, 0); box(a, 'b', 400, 0); box(a, 'c', 200, 300);
  line(a, 'e1', 'a', 'b'); line(a, 'e2', 'c', 'b');
  a._online = false;
  a.history.mark(); a.model.apply({ type: 'reconnectEdge', id: 'e1', end: 'to', nodeId: 'e2' });
  b.history.mark(); b.model.apply({ type: 'reconnectEdge', id: 'e2', end: 'to', nodeId: 'e1' });
  a._online = true; syncNow(a, b);
  assert.deepStrictEqual(ids(a), ids(b));
  assert.deepStrictEqual(ids(a), []); // a loop is not drawn; nothing is lost in the document
  a.history.undo();
  assert.deepStrictEqual(ids(a), ['e1', 'e2']);
  assert.deepStrictEqual(ids(b), ['e1', 'e2']);
});

test('one removes a line while another attaches to it: the loose one is left out everywhere', () => {
  const a = client(1), b = client(2);
  link(a, b);
  box(a, 'a', 0, 0); box(a, 'b', 400, 0); box(a, 'c', 200, 300);
  line(a, 'ab', 'a', 'b');
  a._online = false;
  a.history.mark(); a.model.apply({ type: 'removeEdge', id: 'ab' });
  line(b, 'cx', 'c', 'ab');
  a._online = true; syncNow(a, b);
  assert.deepStrictEqual([ids(a), ids(b)], [[], []]);
  a.history.undo();
  assert.deepStrictEqual([ids(a), ids(b)], [['ab', 'cx'], ['ab', 'cx']]);
});

test("Undo does not take away a line someone else's line hangs on", () => {
  const a = client(1), b = client(2);
  link(a, b);
  box(a, 'a', 0, 0); box(a, 'b', 400, 0); box(a, 'c', 200, 300);
  line(a, 'ab', 'a', 'b');
  line(b, 'cx', 'c', 'ab');
  assert.strictEqual(a.history.undo(), false);
  assert.strictEqual(a.history.refused && a.history.refused.reason, 'others');
  assert.deepStrictEqual(ids(a), ['ab', 'cx']);
});

test('linesWithin: what hangs on a set of boxes, each line after the one it hangs on', () => {
  const { VT } = loadVT(PURE_FILES);
  const e = (f, t) => ({ from: { nodeId: f }, to: { nodeId: t } });
  const E = { z: e('a', 'y'), y: e('b', 'x'), x: e('a', 'b'), out: e('a', 'q'), onOut: e('a', 'out'), l1: e('a', 'l2'), l2: e('a', 'l1'), me: e('a', 'me'), bad: { from: null } };
  assert.deepStrictEqual(plain(VT.linesWithin(E, (end) => ['a', 'b'].includes(end.nodeId))), ['x', 'y', 'z']);
});

test('files: lines on lines are read (in any order); loose ones and loops are dropped; adding gives every reference its new id', () => {
  const { VT } = loadVT(PURE_FILES.concat(['saveload.js']));
  const end = (n) => ({ nodeId: n, anchor: 'auto' });
  const file = { format: VT.SaveLoad.FORMAT, version: 1,
    contents: [{ id: 'ca', text: 'A' }, { id: 'cb', text: 'B' }],
    nodes: [{ id: 'a', parentId: 'root', contentId: 'ca', x: 0, y: 0, w: 100, h: 40 }, { id: 'b', parentId: 'root', contentId: 'cb', x: 400, y: 0, w: 100, h: 40 }],
    edges: [{ id: 'on', from: end('a'), to: end('ab') }, { id: 'ab', from: end('a'), to: end('b') },
      { id: 'l1', from: end('a'), to: end('l2') }, { id: 'l2', from: end('a'), to: end('l1') }, { id: 'gone', from: end('a'), to: end('nowhere') }] };
  const r = VT.SaveLoad.parse(JSON.stringify(file));
  assert.deepStrictEqual(plain(r.file.edges.map((e) => e.id)), ['on', 'ab']);
  assert.strictEqual(r.dropped, 3);
  const ydoc = new Y.Doc(), app = { ydoc, model: new VT.Model(ydoc), editor: { commit() {} }, history: { mark() {} } };
  VT.SaveLoad.applyImport(app, r, { x: 0, y: 0 });
  const E = ydoc.getMap('edges').toJSON(), N = ydoc.getMap('nodes').toJSON();
  const on = Object.values(E).find((e) => !N[e.to.nodeId]);
  assert.ok(on && E[on.to.nodeId] && on.to.nodeId !== 'ab', 'the copy hangs on the copy');
  assert.strictEqual(Object.keys(app.model.doc.edges).length, 2);
});
