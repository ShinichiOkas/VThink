// The plain mirror (model.doc) is normalized when it is rebuilt, the same way on every client, whatever two people
// did at the same time (web/js/model.js rebuild, web/js/groups.js parents; review L5: C-14, C-8, C-9).
// The document itself is not rewritten. Runs alone: .tools\node\node.exe tests\unit\model_normalize.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { client, syncNow, Y, plain } = require('./harness');

// two people, each change made apart (as at the same instant / offline) and then exchanged
function pair() {
  const a = client(10), b = client(20);
  return [a, b];
}
// a third person who opens the sheet afterwards (a fresh Y.Doc from the whole state)
function opener(from) {
  const c = client(30);
  Y.applyUpdate(c.ydoc, Y.encodeStateAsUpdate(from.ydoc), 'net');
  return c;
}
const box = (p, id, cid, x) => p.model.apply({ type: 'addNode', node: { id, type: 'text', parentId: 'root', contentId: cid, x: x || 0, y: 0, w: 100, h: 40 },
  content: cid ? { id: cid, text: id } : undefined });

test('C-14: an avatar made while its original is removed can be typed into; the line to the removed box is left out', () => {
  const [A, B] = pair();
  box(A, 'x', 'cx');
  syncNow(A, B);
  // Alice removes x (its text goes with it); at the same time Bob makes an avatar of x and a line from it to x
  A.model.apply({ type: 'removeNode', id: 'x' });
  B.model.apply({ type: 'addNode', node: { id: 'y', type: 'text', parentId: 'root', contentId: 'cx', x: 300, y: 0, w: 100, h: 40 } });
  B.model.apply({ type: 'addEdge', edge: { id: 'e1', from: { nodeId: 'y', anchor: 'auto' }, to: { nodeId: 'x', anchor: 'auto' } } });
  syncNow(A, B);
  for (const p of [A, B, opener(A)]) {
    assert.ok(p.model.doc.nodes.y, 'the avatar is there');
    assert.ok(!p.model.ycontents.has('cx'), 'its text is gone from the document');
    assert.deepStrictEqual(plain(p.model.doc.contents.cx), { id: 'cx', text: '' }, 'the mirror gives it an empty text');
    assert.strictEqual(p.model.doc.edges.e1, undefined, 'the line to the removed box is not in the mirror');
    assert.ok(p.model.yedges.has('e1'), 'but the document still has it (not rewritten)');
  }
  // Bob types into the avatar: the text is made and written
  B.model.apply({ type: 'setText', contentId: 'cx', text: 'typed by Bob' });
  syncNow(A, B);
  assert.strictEqual(B.model.textOf('y'), 'typed by Bob');
  assert.strictEqual(A.model.textOf('y'), 'typed by Bob', 'Alice sees it');
});

test('C-14: styling a text that is missing makes it too', () => {
  const [A, B] = pair();
  box(A, 'x', 'cx');
  syncNow(A, B);
  A.model.apply({ type: 'removeNode', id: 'x' });
  B.model.apply({ type: 'addNode', node: { id: 'y', type: 'text', parentId: 'root', contentId: 'cx', x: 300, y: 0, w: 100, h: 40 } });
  syncNow(A, B);
  B.model.apply({ type: 'updateContent', id: 'cx', patch: { bold: true } });
  syncNow(A, B);
  assert.ok(A.model.ycontents.has('cx'));
  assert.strictEqual(A.model.doc.contents.cx.bold, true);
});

test('setText on a text no box shows does not make one', () => {
  const [A] = pair();
  A.model.apply({ type: 'setText', contentId: 'nobody', text: 'x' });
  assert.ok(!A.model.ycontents.has('nobody'));
});

test('C-8: two frames put inside each other at once: everyone sees the same parent, also who opens later', () => {
  const [A, B] = pair();
  A.model.apply({ type: 'addNode', node: { id: 'f2', type: 'group', fixed: true, parentId: 'root', contentId: 'c2', x: 0, y: 0, w: 300, h: 300 }, content: { id: 'c2', text: 'f2' } });
  A.model.apply({ type: 'addNode', node: { id: 'f1', type: 'group', fixed: true, parentId: 'root', contentId: 'c1', x: 500, y: 0, w: 300, h: 300 }, content: { id: 'c1', text: 'f1' } });
  syncNow(A, B);
  A.model.apply({ type: 'updateNode', id: 'f1', patch: { parentId: 'f2' } });
  B.model.apply({ type: 'updateNode', id: 'f2', patch: { parentId: 'f1' } });
  syncNow(A, B);
  const C = opener(B);
  const seen = [A, B, C].map((p) => [p.model.doc.nodes.f1.parent, p.model.doc.nodes.f2.parent].join(','));
  assert.strictEqual(new Set(seen).size, 1, 'same parents everywhere: ' + seen.join(' / '));
  assert.ok(seen[0] === 'root,f1' || seen[0] === 'f2,root', 'one of the two is cut to the sheet: ' + seen[0]);
});

test('C-8: Groups.parents cuts a cycle the same way whatever order the nodes come in', () => {
  const { VT } = client(1);
  const mk = (order) => {
    const all = { g1: { type: 'group', parentId: 'g3' }, g2: { type: 'group', parentId: 'g1' }, g3: { type: 'group', parentId: 'g2' }, b: { type: 'text', parentId: 'g2' } };
    const o = {};
    order.forEach((k) => { o[k] = all[k]; });
    return plain(VT.Groups.parents(o));
  };
  const r1 = mk(['g1', 'g2', 'g3', 'b']), r2 = mk(['g3', 'b', 'g2', 'g1']), r3 = mk(['b', 'g2', 'g1', 'g3']);
  assert.deepStrictEqual(r2, r1);
  assert.deepStrictEqual(r3, r1);
  assert.strictEqual(['g1', 'g2', 'g3'].filter((k) => r1[k] === 'root').length, 1, 'exactly one group of the cycle goes to the sheet');
  assert.strictEqual(r1.b, 'g2');
});

test('C-9: two people remove the two rows of a table at once: the mirror keeps one row, the same everywhere, and it can be typed in', () => {
  const [A, B] = pair();
  A.model.apply({ type: 'addTable', node: { id: 'T', parentId: 'root', contentId: 'cT', x: 0, y: 0 }, content: { id: 'cT', text: '' },
    rows: ['r1', 'r2'], cols: ['k1', 'k2'], cells: {} });
  syncNow(A, B);
  A.model.apply({ type: 'removeRow', tableId: 'T', rowId: 'r1' });
  B.model.apply({ type: 'removeRow', tableId: 'T', rowId: 'r2' });
  syncNow(A, B);
  const C = opener(A);
  const rowsOf = (p) => plain(p.model.doc.nodes.T._g.rows);
  assert.strictEqual(A.model.ynodes.get('T').get('rows').length, 0, 'the document has no row');
  assert.strictEqual(rowsOf(A).length, 1, 'the mirror has one');
  assert.deepStrictEqual(rowsOf(B), rowsOf(A));
  assert.deepStrictEqual(rowsOf(C), rowsOf(A));
  const pid = A.VT.Table.cellPid('T', rowsOf(A)[0], 'k1');
  assert.ok(A.model.doc.parts[pid], 'its cell is a part that can be edited');
  A.model.apply({ type: 'setCell', tableId: 'T', rowId: rowsOf(A)[0], colId: 'k1', text: 'still here' });
  syncNow(A, B);
  assert.strictEqual(B.model.textOf(pid), 'still here');
  assert.ok(A.model.doc.nodes.T.h > 0 && A.model.doc.nodes.T.w > 0);
  // a row added after that: the row typed in stays, with its text
  B.model.apply({ type: 'insertRow', tableId: 'T', index: 1, rowId: 'r3' });
  syncNow(A, B);
  assert.deepStrictEqual(rowsOf(A), [rowsOf(C)[0], 'r3']);
  assert.strictEqual(A.model.textOf(pid), 'still here', 'the text typed in the stand-in row is still shown');
});

test('C-9: a table left with no column keeps one in the mirror too', () => {
  const [A, B] = pair();
  A.model.apply({ type: 'addTable', node: { id: 'T', parentId: 'root', contentId: 'cT', x: 0, y: 0 }, content: { id: 'cT', text: '' },
    rows: ['r1'], cols: ['k1', 'k2'], cells: {} });
  syncNow(A, B);
  A.model.apply({ type: 'removeCol', tableId: 'T', colId: 'k1' });
  B.model.apply({ type: 'removeCol', tableId: 'T', colId: 'k2' });
  syncNow(A, B);
  assert.strictEqual(plain(A.model.doc.nodes.T._g.cols).length, 1);
  assert.deepStrictEqual(plain(B.model.doc.nodes.T._g.cols), plain(A.model.doc.nodes.T._g.cols));
});

// a table both people emptied (the same as above), ready for the next steps
function emptied() {
  const [A, B] = pair();
  A.model.apply({ type: 'addTable', node: { id: 'T', parentId: 'root', contentId: 'cT', x: 0, y: 0 }, content: { id: 'cT', text: '' },
    rows: ['r1', 'r2'], cols: ['k1', 'k2'], cells: {} });
  syncNow(A, B);
  A.model.apply({ type: 'removeRow', tableId: 'T', rowId: 'r1' });
  B.model.apply({ type: 'removeRow', tableId: 'T', rowId: 'r2' });
  syncNow(A, B);
  return [A, B];
}

test('C-9: both write into the stand-in row at once: one row everywhere, and a removed row does not come back', () => {
  const [A, B] = emptied();
  const fill = A.VT.Table.FILL_ROW;
  A.model.apply({ type: 'setCell', tableId: 'T', rowId: fill, colId: 'k1', text: 'from A' });
  B.model.apply({ type: 'setCell', tableId: 'T', rowId: fill, colId: 'k2', text: 'from B' });
  syncNow(A, B);
  const rowsOf = (p) => plain(p.model.doc.nodes.T._g.rows);
  assert.deepStrictEqual(rowsOf(A), [fill]);
  assert.deepStrictEqual(rowsOf(B), [fill]);
  assert.strictEqual(A.model.textOf(A.VT.Table.cellPid('T', fill, 'k1')), 'from A');
  assert.strictEqual(A.model.textOf(A.VT.Table.cellPid('T', fill, 'k2')), 'from B');
  // a second row, then the stand-in row is removed: it is gone everywhere (no copy of it is left over)
  A.model.apply({ type: 'insertRow', tableId: 'T', index: 1, rowId: 'r3' });
  A.model.apply({ type: 'removeRow', tableId: 'T', rowId: fill });
  syncNow(A, B);
  assert.deepStrictEqual(rowsOf(A), ['r3']);
  assert.deepStrictEqual(rowsOf(B), ['r3']);
});

test('C-9: removing the stand-in row of a table with no row changes nothing', () => {
  const [A] = emptied();
  A.model.apply({ type: 'removeRow', tableId: 'T', rowId: A.VT.Table.FILL_ROW });
  assert.strictEqual(A.model.ynodes.get('T').get('rows').length, 0);
  assert.deepStrictEqual(plain(A.model.doc.nodes.T._g.rows), [A.VT.Table.FILL_ROW]);
  assert.deepStrictEqual(plain(A.model.doc.nodes.T._g.cols), ['k1', 'k2']);
});

test('a box of a kind this version does not know, whose text is gone, is still read', () => {
  const [A] = pair();
  A.model.ynodes.set('z', A.VT.toYMap({ id: 'z', type: 'from-a-newer-version', parentId: 'root', contentId: 'cz', x: 0, y: 0, w: 80, h: 40 }));
  A.model.ynodes.set('g', A.VT.toYMap({ id: 'g', type: 'group', parentId: 'root', contentId: 'cg', x: 0, y: 0, w: 80, h: 40 }));
  assert.ok(A.model.doc.nodes.z && A.model.doc.contents.cz, 'the box and an empty text are in the mirror');
  assert.ok(A.model.doc.nodes.g && A.model.doc.contents.cg);
  A.model.apply({ type: 'setText', contentId: 'cz', text: 'hi' });
  assert.strictEqual(A.model.textOf('z'), 'hi');
});
