// A table whose rows / cols / cells are not the Yjs types the app makes (a file or someone else's edit can put plain values there)
// must not stop the others' work: typing into boxes, drawing lines, editing the table itself.
// Two people (two Y.Docs linked like the server does); Bob writes the odd table, Alice works.
// Runs alone:  .tools/node/node.exe tests/unit/table_shape.test.js   (exit code 0 = pass, 1 = fail)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { client, link, Y } = require('./harness.js');

function box(p, text) {
  const made = p.VT.Kinds.newNode(p.VT.Kinds.BASE, 0, 0, 'root');
  p.model.apply({ type: 'addNode', node: Object.assign({}, made.node), content: Object.assign({}, made.content, { text }) });
  return made.node;
}
// a table node as a file / another person could write it: rows / cols (and cells) as plain values, not Y types
function oddTable(p, id, shape) {
  p.ydoc.transact(() => {
    const yc = new Y.Map(); yc.set('id', 'c_' + id); yc.set('text', '');
    p.ydoc.getMap('contents').set('c_' + id, yc);
    const cellC = new Y.Map(); cellC.set('id', 'c_cell'); cellC.set('text', 'in the cell');
    p.ydoc.getMap('contents').set('c_cell', cellC);
    const yn = new Y.Map();
    yn.set('id', id); yn.set('type', 'table'); yn.set('parentId', 'root'); yn.set('contentId', 'c_' + id); yn.set('x', 0); yn.set('y', 0);
    if (shape === 'plain') {
      yn.set('rows', ['r1', 'r2']); yn.set('cols', ['k1']); yn.set('cells', { 'r1|k1': 'c_cell' });
    } else {
      yn.set('rows', 'r1'); yn.set('cols', 7);
    }
    p.ydoc.getMap('nodes').set(id, yn);
  });
}
function lineTo(p, from, to) {
  const ye = new Y.Map();
  ye.set('id', 'e_' + from); ye.set('from', { nodeId: from }); ye.set('to', { nodeId: to });
  p.ydoc.getMap('edges').set('e_' + from, ye);
}

for (const shape of ['plain', 'not lists']) {
  test('an odd table (' + shape + ') with a line to a box: the others keep typing and drawing', () => {
    const alice = client(10), bob = client(20);
    link(alice, bob);
    const a1 = box(alice, 'one'), a2 = box(alice, 'two');
    oddTable(bob, 't1', shape);
    lineTo(bob, 't1#x:r1|k1', a1.id);
    // Alice types into a box that has nothing to do with the table
    alice.model.apply({ type: 'setText', contentId: a2.contentId, text: 'typed' });
    assert.strictEqual(bob.ydoc.getMap('contents').get(a2.contentId).get('text'), 'typed');
    // ... into the box on the line
    alice.model.apply({ type: 'setText', contentId: a1.contentId, text: 'linked box' });
    assert.strictEqual(bob.ydoc.getMap('contents').get(a1.contentId).get('text'), 'linked box');
    // ... draws a new line and moves its end
    alice.model.apply({ type: 'addEdge', edge: { id: 'e_new', from: { nodeId: a1.id }, to: { nodeId: a2.id } } });
    assert.ok(bob.ydoc.getMap('edges').get('e_new'));
    alice.model.apply({ type: 'updateEdge', id: 'e_new', patch: { to: { nodeId: 't1#x:r1|k1' } } }); // (reconnectEdge builds its end inside the vm: not a value Yjs takes here)
    alice.model.apply({ type: 'batch', ops: [{ type: 'setText', contentId: a2.contentId, text: 'batch' }] });
    assert.strictEqual(bob.ydoc.getMap('contents').get(a2.contentId).get('text'), 'batch');
  });
}

test('editing an odd table puts its rows / cols / cells into the Yjs types again, keeping what they held', () => {
  const alice = client(10), bob = client(20);
  link(alice, bob);
  oddTable(bob, 't2', 'plain');
  alice.model.apply({ type: 'insertRow', tableId: 't2', index: 2, rowId: 'r3' });
  alice.model.apply({ type: 'setCell', tableId: 't2', rowId: 'r3', colId: 'k1', text: 'new' });
  const yn = bob.ydoc.getMap('nodes').get('t2');
  assert.ok(yn.get('rows') instanceof Y.Array, 'rows is a Y.Array');
  assert.deepStrictEqual(yn.get('rows').toArray(), ['r1', 'r2', 'r3']);
  assert.ok(yn.get('cells') instanceof Y.Map, 'cells is a Y.Map');
  assert.strictEqual(yn.get('cells').get('r1|k1'), 'c_cell', 'the old cell is kept');
  const newCid = yn.get('cells').get('r3|k1');
  assert.strictEqual(bob.ydoc.getMap('contents').get(newCid).get('text'), 'new');
});

test('a normal table still syncs a cell and its box', () => {
  const alice = client(10), bob = client(20);
  link(alice, bob);
  const a1 = box(alice, 'no name');
  alice.model.apply({ type: 'addTable', node: { id: 't3', contentId: 'c_t3', x: 0, y: 0 }, content: { id: 'c_t3', text: '' },
    rows: ['r1'], cols: ['k1'], cells: { 'r1|k1': 'from cell' } });
  alice.model.apply({ type: 'addEdge', edge: { id: 'e_s', from: { nodeId: 't3#x:r1|k1' }, to: { nodeId: a1.id } } });
  assert.strictEqual(bob.ydoc.getMap('contents').get(a1.contentId).get('text'), 'from cell');
  alice.model.apply({ type: 'setText', contentId: a1.contentId, text: 'from box' });
  const cid = bob.ydoc.getMap('nodes').get('t3').get('cells').get('r1|k1');
  assert.strictEqual(bob.ydoc.getMap('contents').get(cid).get('text'), 'from box');
});
