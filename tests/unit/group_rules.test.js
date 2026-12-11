// Group rules inside the group operations (web/js/groups.js, review L1: A-4, A-5, A-9).
//   - Ctrl+G that takes every box out of a group: the emptied group goes away in the same step.
//   - Ctrl+Shift+G on nested groups (outer and inner selected): the boxes go to the first group that stays.
//   - one Ctrl+Z brings the old nesting back.
//   - pressing a box of a grid / mind-map group does not make it jump before the pointer moves.
// Runs alone with node: .tools\node\node.exe tests\unit\group_rules.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { client } = require('./harness');

// A Model + History + VT.installGroups on a minimal app (selection, presence and toasts as plain objects).
function setup() {
  const c = client(10);
  const selected = {};
  const toasts = [];
  const app = {
    model: c.model,
    toasts,
    ui: {},
    sel: {
      clear() { for (const k in selected) delete selected[k]; },
      add(kind, id) { if (kind === 'node') selected[id] = true; },
      nodeIds() { return Object.keys(selected); },
      edgeIds() { return []; },
    },
    presence: { lockedByOther() { return null; } },
    deniedByLock() { return false; },
    tableHeldBy() { return null; },
    toast(t) { toasts.push(t); },
    requestRender() {},
  };
  c.VT.installGroups(app);
  c.app = app;
  c.select = (ids) => { app.sel.clear(); ids.forEach((i) => app.sel.add('node', i)); };
  c.box = (id, x, y, parentId) => {
    c.model.apply({ type: 'addNode', node: { id, type: 'text', parentId: parentId || 'root', contentId: 'c_' + id, x, y, w: 100, h: 40 },
      content: { id: 'c_' + id, text: id } });
  };
  c.group = (id, parentId, extra) => {
    c.model.apply({ type: 'addNode', node: Object.assign({ id, type: 'group', parentId: parentId || 'root', contentId: 'c_' + id, x: 0, y: 0, w: 10, h: 10 }, extra || {}),
      content: { id: 'c_' + id, text: id } });
  };
  c.parentOf = (id) => c.model.ynodes.get(id) && c.model.ynodes.get(id).get('parentId');
  c.has = (id) => c.model.ynodes.has(id);
  return c;
}

test('A-4: Ctrl+G that takes the only box out of a group removes the emptied group', () => {
  const c = setup();
  c.group('gA');
  c.box('x', 0, 0, 'gA');
  c.box('y', 400, 0);
  c.history.mark();
  c.select(['x', 'y']);
  const gid = c.app.groupSelection();
  assert.ok(gid, 'a new group is made');
  assert.strictEqual(c.parentOf('x'), gid);
  assert.strictEqual(c.parentOf('y'), gid);
  assert.strictEqual(c.has('gA'), false, 'the emptied group is gone');
  c.history.mark();
  assert.strictEqual(c.history.undo(), true);
  assert.strictEqual(c.has('gA'), true, 'Ctrl+Z brings the old group back');
  assert.strictEqual(c.parentOf('x'), 'gA', 'with the box inside');
  assert.strictEqual(c.has(gid), false, 'and the new group goes');
});

test('A-4: a group that keeps other boxes, and a manual-size frame, stay', () => {
  const c = setup();
  c.group('gA');
  c.box('x', 0, 0, 'gA');
  c.box('x2', 200, 0, 'gA');
  c.group('fr', 'root', { fixed: true, x: 1000, y: 0, w: 300, h: 300 });
  c.box('f1', 1010, 50, 'fr');
  c.box('y', 400, 0);
  c.select(['x', 'f1', 'y']);
  // x and f1 are in different groups: the common group is the sheet
  const gid = c.app.groupSelection();
  assert.ok(gid);
  assert.strictEqual(c.has('gA'), true, 'gA still has x2');
  assert.strictEqual(c.parentOf('x2'), 'gA');
  assert.strictEqual(c.has('fr'), true, 'an empty manual-size frame stays');
});

test('A-4: grouping inside a group keeps that group (it gets the new group)', () => {
  const c = setup();
  c.group('gA');
  c.box('x', 0, 0, 'gA');
  c.box('x2', 200, 0, 'gA');
  c.select(['x', 'x2']);
  const gid = c.app.groupSelection();
  assert.strictEqual(c.parentOf(gid), 'gA');
  assert.strictEqual(c.has('gA'), true);
});

test('A-5: ungrouping nested groups together puts the box in the first group that stays', () => {
  const c = setup();
  c.group('gP');
  c.group('g1', 'gP');
  c.group('g2', 'g1');
  c.box('cc', 0, 0, 'g2');
  c.box('o', 300, 0, 'g1');
  c.history.mark();
  for (const order of [['g1', 'g2'], ['g2', 'g1']]) {
    c.select(order);
    c.app.ungroupSelection();
    assert.strictEqual(c.has('g1'), false);
    assert.strictEqual(c.has('g2'), false);
    assert.strictEqual(c.parentOf('cc'), 'gP', 'the inner box goes to gP (' + order.join(',') + ')');
    assert.strictEqual(c.parentOf('o'), 'gP');
    assert.strictEqual(c.has('gP'), true);
    c.history.mark();
    assert.strictEqual(c.history.undo(), true);
    assert.strictEqual(c.parentOf('cc'), 'g2', 'Ctrl+Z puts the nesting back');
    assert.strictEqual(c.parentOf('g2'), 'g1');
    assert.strictEqual(c.parentOf('g1'), 'gP');
    assert.strictEqual(c.parentOf('o'), 'g1');
    c.history.mark();
  }
});

test('A-5: two levels without an outer group: the box goes to the sheet, no missing parent is left', () => {
  const c = setup();
  c.group('g1');
  c.group('g2', 'g1');
  c.box('cc', 0, 0, 'g2');
  c.select(['g1', 'g2']);
  c.app.ungroupSelection();
  assert.strictEqual(c.parentOf('cc'), 'root');
  for (const id of c.model.ynodes.keys()) {
    const p = c.parentOf(id);
    assert.ok(p === 'root' || c.has(p), id + ' points at a group that exists');
  }
});

test('A-5: ungrouping an empty frame that was the only thing in a group removes that group too', () => {
  const c = setup();
  c.group('gP');
  c.group('fr', 'gP', { fixed: true, x: 0, y: 0, w: 200, h: 200 });
  c.select(['fr']);
  c.app.ungroupSelection();
  assert.strictEqual(c.has('fr'), false);
  assert.strictEqual(c.has('gP'), false, 'no empty group is left');
});

test('A-9: pressing a box of a grid group does not move it until the drag starts', () => {
  const c = setup();
  c.group('gg', 'root', { x: 0, y: 0, layout: { active: 'grid', grid: { cols: 2 } } });
  c.box('k1', 900, 900, 'gg'); // stored free position far from where the grid draws it
  c.box('k2', 950, 950, 'gg');
  const drawn = { x: c.model.doc.nodes.k1.x, y: c.model.doc.nodes.k1.y };
  assert.notStrictEqual(drawn.x, 900, 'the grid draws it elsewhere than its stored position');
  const mv = c.app.beginMove(['k1']);
  assert.strictEqual(c.model.doc.nodes.k1.x, drawn.x, 'a press does not move the drawn box');
  assert.strictEqual(c.model.doc.nodes.k1.y, drawn.y);
  assert.deepStrictEqual({ x: mv.starts.k1.x, y: mv.starts.k1.y }, drawn, 'the drag starts from the drawn position');
  c.app.abortMove();
  assert.strictEqual(c.model.doc.nodes.k1.x, drawn.x);
  // the drag itself: the dragged box follows the pointer from where it was drawn
  const mv2 = c.app.beginMove(['k1']);
  c.app.dragStarted(mv2);
  c.app.moveBy(mv2, 10, 5);
  assert.strictEqual(c.model.doc.nodes.k1.x, drawn.x + 10);
  assert.strictEqual(c.model.doc.nodes.k1.y, drawn.y + 5);
  c.app.abortMove();
});
