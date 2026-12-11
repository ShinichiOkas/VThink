// "May I change it?" in one place: presence.holderOf / heldWhere and the edit lock over synced cells
// (web/js/presence.js, review L2: C-6, C-7, A-7). Runs alone: .tools\node\node.exe tests\unit\lock_owner.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { loadVT, PURE_FILES, Y } = require('./harness');

// One person (Alice, clientID 10) with the real Presence on a fake awareness; others' locks are set with hold().
function setup() {
  const { VT } = loadVT(PURE_FILES.concat(['presence.js']));
  const ydoc = new Y.Doc();
  ydoc.clientID = 10;
  const model = new VT.Model(ydoc);
  const history = new VT.History(model);
  const states = new Map();
  const aw = {
    clientID: 10, on() {}, getStates: () => states,
    setLocalStateField(k, v) { const s = states.get(10) || {}; s[k] = v; states.set(10, s); },
  };
  const selected = {}, toasts = [];
  const app = {
    model, history, toasts, ui: { locks: {} },
    sel: {
      clear() { for (const k in selected) delete selected[k]; },
      add(kind, id) { if (kind === 'node') selected[id] = true; },
      nodeIds() { return Object.keys(selected); }, edgeIds() { return []; },
    },
    deniedByLock() { return false; }, toast(t) { toasts.push(t); }, requestRender() {},
  };
  app.presence = new VT.Presence(app, aw);
  model.onChange(() => app.presence.recompute());
  VT.installGroups(app);
  const c = { VT, model, app, states };
  c.hold = (ids, kind) => { states.set(20, { user: { name: 'Bob', color: '#000' }, lock: { nodeIds: ids, kind: kind || 'edit' } }); app.presence.refresh(); };
  c.letGo = () => { states.delete(20); app.presence.refresh(); };
  c.select = (ids) => { app.sel.clear(); ids.forEach((i) => app.sel.add('node', i)); };
  c.box = (id, x, parentId, text) => model.apply({ type: 'addNode', node: { id, type: 'text', parentId: parentId || 'root', contentId: 'c_' + id, x, y: 0, w: 100, h: 40 },
    content: { id: 'c_' + id, text: text || id } });
  c.group = (id) => model.apply({ type: 'addNode', node: { id, type: 'group', parentId: 'root', contentId: 'c_' + id, x: 0, y: 0, w: 10, h: 10 }, content: { id: 'c_' + id, text: id } });
  c.table = (id, parentId) => model.apply({ type: 'addTable', node: { id, parentId: parentId || 'root', contentId: 'c_' + id, x: 0, y: 200 },
    content: { id: 'c_' + id, text: '' }, rows: ['r1', 'r2'], cols: ['k1', 'k2'], cells: {} });
  c.cell = (tid, r, k) => VT.Table.cellPid(tid, r, k);
  return c;
}

test('C-6: a group with a table inside is held while someone types in one of its cells', () => {
  const c = setup();
  c.group('g');
  c.table('T', 'g');
  c.box('b', 400, 'g');
  c.hold([c.cell('T', 'r1', 'k1')]);
  const p = c.app.presence;
  assert.strictEqual(p.holderOf('g'), null, 'the group itself is not held');
  assert.strictEqual(p.holderOf('g', { inside: true }).name, 'Bob', 'but something inside it is');
  assert.strictEqual(p.holderOf('T').name, 'Bob', 'a table is held while one of its cells is');
  assert.strictEqual(p.holderOf('g', { inside: true, parts: false }), null, 'without the parts (moving): not held');
  assert.strictEqual(p.holderOf('b'), null);
});

test('C-6 / A-7: deleting the group keeps it and says how many went and how many stayed', () => {
  const c = setup();
  c.group('g');
  c.table('T', 'g');
  c.box('b', 400, 'g');
  c.box('free', 900);
  c.hold([c.cell('T', 'r1', 'k1')]);
  c.select(['g', 'free']);
  const r = c.app.deleteSelection();
  assert.ok(c.model.doc.nodes.T, 'the table is still there');
  assert.ok(c.model.doc.nodes.g, 'the group is still there');
  assert.ok(!c.model.doc.nodes.free, 'the free box went');
  assert.strictEqual(r.removed, 1);
  assert.strictEqual(r.kept, 1);
  assert.strictEqual(r.who.name, 'Bob');
  c.letGo();
  c.select(['g']);
  const r2 = c.app.deleteSelection();
  assert.ok(!c.model.doc.nodes.T && !c.model.doc.nodes.g, 'once Bob lets go, the group goes with the table');
  assert.strictEqual(r2.removed, 1);
  assert.strictEqual(r2.kept, 0);
});

test('C-7: editing a box synced with a cell holds the cell (and the box\'s avatars), and the other way round', () => {
  const c = setup();
  c.table('T');
  c.box('n', 600, 'root', 'value');
  c.model.apply({ type: 'addNode', node: { id: 'n2', type: 'text', parentId: 'root', contentId: 'c_n', x: 900, y: 0, w: 100, h: 40 } }); // avatar of n
  c.box('other', 1200);
  const pid = c.cell('T', 'r1', 'k1');
  c.model.apply({ type: 'addEdge', edge: { id: 'e1', from: { nodeId: 'n', anchor: 'auto' }, to: { nodeId: pid, anchor: 'auto' } } });
  const p = c.app.presence;
  c.hold(['n']);
  assert.strictEqual(p.lockedByOther(pid) && p.lockedByOther(pid).name, 'Bob', 'the synced cell is held');
  assert.strictEqual(p.lockedByOther('n2') && p.lockedByOther('n2').name, 'Bob', 'the avatar is held');
  assert.strictEqual(p.lockedByOther(c.cell('T', 'r1', 'k2')), null, 'another cell is not');
  assert.strictEqual(p.lockedByOther('other'), null);
  c.hold([pid]);
  assert.strictEqual(p.lockedByOther('n') && p.lockedByOther('n').name, 'Bob', 'editing the cell holds the box');
  assert.strictEqual(p.lockedByOther('n2') && p.lockedByOther('n2').name, 'Bob', 'and its avatar');
  c.hold([pid], 'move');
  assert.strictEqual(p.lockedByOther('n'), null, 'a lock that is not an edit stays on its own id');
  c.model.apply({ type: 'removeEdge', id: 'e1' });
  c.hold([pid]);
  assert.strictEqual(p.lockedByOther('n'), null, 'no line, no sync: the box is free');
});

test('heldWhere: the first lock of someone else passing the test (what Undo\'s guard asks)', () => {
  const c = setup();
  c.box('a', 0);
  c.hold(['a'], 'move');
  const p = c.app.presence;
  assert.strictEqual(p.heldWhere((k) => k === 'a').name, 'Bob');
  assert.strictEqual(p.heldWhere((k) => k === 'zz'), null);
  c.app.presence.acquire(['zz'], 'move'); // my own lock never counts
  assert.strictEqual(p.heldWhere((k) => k === 'zz'), null);
});
