// Undo / Redo must not remove or change what someone else wrote, nor what someone else holds (lock).
// Runs alone with node: loads the real web/js files into a vm, two Y.Docs linked like two people.
//   .tools\node\node.exe tests\unit\undo_guard.test.js     (exit code 0 = all pass, 1 = a failure)
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
var ROOT = path.resolve(__dirname, '..', '..');
var Y = require(path.join(ROOT, 'node_modules', 'yjs'));

var FILES = ['model.js', 'kinds.js', 'inner.js', 'markdown.js', 'nodekinds.js', 'history.js', 'geometry.js', 'route.js', 'layout.js', 'groups.js', 'table.js', 'cellsync.js'];

function loadVT() {
  var win = { addEventListener: function () {} };
  var t = 0;
  var ctx = {
    window: win, Y: Y, console: console, performance: { now: function () { return (t += 1000); } },
    requestAnimationFrame: function () { return 0; }, setTimeout: setTimeout, clearTimeout: clearTimeout,
    document: {
      createElementNS: function () { return { setAttribute: function () {}, appendChild: function () {}, style: {} }; },
      createElement: function () { return { style: {}, setAttribute: function () {}, appendChild: function () {}, getContext: function () { return { font: '', measureText: function (s) { return { width: String(s).length * 8 }; } }; } }; },
      addEventListener: function () {}, getElementById: function () { return null; }, body: { appendChild: function () {} }
    },
    navigator: { userAgent: 'node' }, location: { pathname: '/s/x' }, localStorage: { getItem: function () { return null; }, setItem: function () {} }
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  FILES.forEach(function (f) { vm.runInContext(fs.readFileSync(path.join(ROOT, 'web', 'js', f), 'utf8'), ctx, { filename: f }); });
  return win.VT;
}

// one person: own VT, own Y.Doc, own Undo history; `locks` = what the others hold (as app.ui.locks would say)
function person(clientID, name) {
  var VT = loadVT(), ydoc = new Y.Doc();
  ydoc.clientID = clientID;
  var model = new VT.Model(ydoc), history = new VT.History(model);
  var p = { VT: VT, ydoc: ydoc, model: model, history: history, name: name, locks: {} };
  history.heldBy = function (test) { // the same shape main.js gives it: the first lock of someone else that passes test(id)
    for (var k in p.locks) if (p.locks[k].clientID !== clientID && test(k)) return p.locks[k];
    return null;
  };
  return p;
}
function pair() {
  var a = person(10, 'Alice'), b = person(20, 'Bob');
  a.ydoc.on('update', function (u, origin) { if (origin !== 'net') Y.applyUpdate(b.ydoc, u, 'net'); });
  b.ydoc.on('update', function (u, origin) { if (origin !== 'net') Y.applyUpdate(a.ydoc, u, 'net'); });
  return [a, b];
}
function box(p, x) {
  var made = p.VT.Kinds.newNode(p.VT.Kinds.BASE, x || 0, 0, 'root');
  p.history.mark();
  p.model.apply({ type: 'addNode', node: made.node, content: made.content });
  return made.node;
}
function type(p, contentId, text) { p.model.apply({ type: 'setText', contentId: contentId, text: text }); }
function lockOf(holder, kind) { return { clientID: holder.ydoc.clientID, name: holder.name, color: '#000', kind: kind || 'edit' }; }

var failed = 0, passed = 0;
function check(ok, what) {
  if (ok) { passed++; console.log('  ok   ' + what); } else { failed++; console.log('  FAIL ' + what); }
}
function scene(title, fn) {
  console.log(title);
  try { fn(); } catch (e) { failed++; console.log('  FAIL threw: ' + (e && e.stack || e)); }
}

scene('1. Alice makes a box, Bob writes in it, Alice undoes back to the creation: the box and Bob\'s text stay', function () {
  var ab = pair(), A = ab[0], B = ab[1];
  var W = box(A, 300); type(A, W.contentId, 'earlier');           // an older step of Alice's
  var X = box(A, 0); type(A, X.contentId, 'idea A');               // create + type = one step
  B.history.mark(); type(B, X.contentId, 'idea A\nBob paragraph 1\nBob paragraph 2');
  A.history.mark();
  var r = A.history.undo();
  check(r === false, 'Alice\'s Ctrl+Z does not run (returns false)');
  check(!!B.model.doc.nodes[X.id], 'the box is still there for Bob');
  check(!!A.model.doc.nodes[X.id], 'the box is still there for Alice');
  check(B.model.textOf(X.id) === 'idea A\nBob paragraph 1\nBob paragraph 2', 'Bob\'s text is kept');
  check(!!(A.history.refused && A.history.refused.reason), 'Alice is told why (history.refused is set)');
  A.history.mark();
  var r2 = A.history.undo();                                         // the refused step is gone: the next Ctrl+Z goes to the step before
  check(r2 === true && !A.model.doc.nodes[W.id], 'the next Ctrl+Z undoes the step before (box W)');
  check(!!A.model.doc.nodes[X.id] && A.model.textOf(X.id).indexOf('Bob paragraph 2') >= 0, 'box X and Bob\'s text still stay');
});

scene('1b. Bob adds a box into Alice\'s group, Bob links a line to Alice\'s box: Alice\'s undo of those creations is refused', function () {
  var ab = pair(), A = ab[0], B = ab[1];
  A.history.mark();
  A.model.apply({ type: 'addNode', node: { id: 'G', type: 'group', parentId: 'root', contentId: 'cG', x: 0, y: 0, w: 200, h: 200 }, content: { id: 'cG', text: 'grp' } });
  var made = B.VT.Kinds.newNode(B.VT.Kinds.BASE, 50, 50, 'G');
  B.history.mark(); B.model.apply({ type: 'addNode', node: made.node, content: made.content });
  A.history.mark();
  check(A.history.undo() === false, 'undo of the group creation is refused');
  check(!!B.model.doc.nodes.G, 'the group stays');

  var cd = pair(), C = cd[0], D = cd[1];
  var X = box(C, 0), Z = box(D, 400);
  D.history.mark(); D.model.apply({ type: 'addEdge', edge: { id: 'e1', from: { nodeId: Z.id, anchor: 'auto' }, to: { nodeId: X.id, anchor: 'auto' }, label: '' } });
  C.history.mark();
  check(C.history.undo() === false, 'undo of the box that has another person\'s line on it is refused');
  check(!!D.model.doc.nodes[X.id] && !!D.model.doc.edges.e1, 'the box and the line stay');
});

scene('1d. An empty step on top (a box made and dropped in one step) does not let the creation slip through', function () {
  var ab = pair(), A = ab[0], B = ab[1];
  var X = box(A, 0); type(A, X.contentId, 'idea A');
  B.history.mark(); type(B, X.contentId, 'idea A + Bob');
  var E = box(A, 500); A.model.apply({ type: 'removeNode', id: E.id }); // same step: made and removed again
  A.history.mark();
  check(A.history.undo() === false, 'Ctrl+Z does not run');
  check(!!B.model.doc.nodes[X.id] && B.model.textOf(X.id) === 'idea A + Bob', 'the box and Bob\'s text stay');
});

scene('1e. The box came back by Ctrl+Z (a new copy), then Bob wrote: undoing the creation is refused', function () {
  var ab = pair(), A = ab[0], B = ab[1];
  var X = box(A, 0); type(A, X.contentId, 'idea A');
  A.history.mark(); A.model.apply({ type: 'removeNode', id: X.id });
  A.history.mark(); check(A.history.undo() === true && !!B.model.doc.nodes[X.id], 'the delete is undone');
  B.history.mark(); type(B, X.contentId, 'idea A + Bob');
  A.history.mark();
  check(A.history.undo() === false, 'the next Ctrl+Z (the creation) does not run');
  check(!!B.model.doc.nodes[X.id] && B.model.textOf(X.id) === 'idea A + Bob', 'the box and Bob\'s text stay');
});

scene('1f. Bob wrote, Alice wrote over it and undid that (Bob\'s text is back): undoing the creation is refused', function () {
  var ab = pair(), A = ab[0], B = ab[1];
  var X = box(A, 0); type(A, X.contentId, 'idea A');
  B.history.mark(); type(B, X.contentId, 'Bob text');
  A.history.mark(); type(A, X.contentId, 'Alice over it');
  A.history.mark(); check(A.history.undo() === true && B.model.textOf(X.id) === 'Bob text', 'Alice\'s overwrite is undone');
  A.history.mark();
  check(A.history.undo() === false, 'the creation is not undone');
  check(!!B.model.doc.nodes[X.id] && B.model.textOf(X.id) === 'Bob text', 'the box and Bob\'s text stay');
});

scene('1g. Bob made an avatar of Alice\'s box: undoing the creation is refused', function () {
  var ab = pair(), A = ab[0], B = ab[1];
  var X = box(A, 0); type(A, X.contentId, 'idea A');
  B.history.mark(); B.model.apply({ type: 'addNode', node: { id: 'X2', type: 'text', parentId: 'root', contentId: X.contentId, x: 0, y: 200, w: 80, h: 36 } });
  A.history.mark();
  check(A.history.undo() === false, 'Ctrl+Z does not run');
  check(!!B.model.doc.nodes[X.id] && !!B.model.doc.contents[X.contentId], 'the box and its text stay (the avatar keeps its text)');
});

scene('1h. After a refused (dropped) step, the steps before it do not leave its things behind', function () {
  var ab = pair(), A = ab[0], B = ab[1];
  var X = box(A, 0);                                                 // step 1: X
  var made = A.VT.Kinds.newNode(A.VT.Kinds.BASE, 300, 0, 'root');    // step 2: W and a line X -> W
  A.history.mark();
  A.model.apply({ type: 'addNode', node: made.node, content: made.content });
  A.model.apply({ type: 'addEdge', edge: { id: 'eXW', from: { nodeId: X.id, anchor: 'auto' }, to: { nodeId: made.node.id, anchor: 'auto' }, label: '' } });
  B.history.mark(); type(B, made.content.id, 'Bob in W');
  A.history.mark(); check(A.history.undo() === false, 'undo of W + line is refused (Bob wrote in W)');
  A.history.mark(); check(A.history.undo() === false, 'undo of X is refused too: the line on it stays');
  check(!!B.model.doc.nodes[X.id] && !!B.model.doc.edges.eXW, 'X and the line stay');

  var cd = pair(), C = cd[0], D = cd[1];
  C.history.mark();                                                  // step 1: group G
  C.model.apply({ type: 'addNode', node: { id: 'G', type: 'group', parentId: 'root', contentId: 'cG', x: 0, y: 0, w: 200, h: 200 }, content: { id: 'cG', text: 'grp' } });
  var W2 = C.VT.Kinds.newNode(C.VT.Kinds.BASE, 50, 50, 'G');         // step 2: W2 inside G
  C.history.mark(); C.model.apply({ type: 'addNode', node: W2.node, content: W2.content });
  D.history.mark(); type(D, W2.content.id, 'Bob in W2');
  C.history.mark(); check(C.history.undo() === false, 'undo of W2 is refused');
  C.history.mark(); check(C.history.undo() === false, 'undo of the group is refused too: W2 is still in it');
  check(!!D.model.doc.nodes.G && D.model.doc.nodes[W2.node.id].parentId === 'G', 'the group and W2 stay');
});

scene('1c. Alice deletes her box, undoes the delete, Bob writes in it, Alice redoes: the redo is refused', function () {
  var ab = pair(), A = ab[0], B = ab[1];
  var X = box(A, 0); type(A, X.contentId, 'mine');
  A.history.mark(); A.model.apply({ type: 'removeNode', id: X.id });
  A.history.mark(); check(A.history.undo() === true && !!B.model.doc.nodes[X.id], 'the delete is undone');
  B.history.mark(); type(B, X.contentId, 'mine + Bob');
  A.history.mark();
  check(A.history.redo() === false, 'Alice\'s Ctrl+Y does not run');
  check(!!B.model.doc.nodes[X.id] && B.model.textOf(X.id) === 'mine + Bob', 'the box and Bob\'s text stay');
});

scene('2. Bob is editing (holds the lock): Alice\'s undo does not remove or change the box', function () {
  var ab = pair(), A = ab[0], B = ab[1];
  var X = box(A, 0); type(A, X.contentId, 'idea A');
  A.locks[X.id] = lockOf(B, 'edit');                               // Bob opened the box, typed nothing yet
  A.history.mark();
  check(A.history.undo() === false, 'Alice\'s Ctrl+Z does not run');
  check(!!B.model.doc.nodes[X.id] && B.model.textOf(X.id) === 'idea A', 'the box stays');
  check(!!(A.history.refused && A.history.refused.who && A.history.refused.who.name === 'Bob'), 'Alice is told who holds it');
  delete A.locks[X.id];                                              // Bob let go without typing
  A.history.mark();
  check(A.history.undo() === true && !B.model.doc.nodes[X.id], 'a step refused for a lock is kept: once Bob lets go, Ctrl+Z removes the box');

  var cd = pair(), C = cd[0], D = cd[1];
  var Y2 = box(C, 0);
  C.history.mark(); C.model.apply({ type: 'updateNode', id: Y2.id, patch: { x: 120, y: 40 } }); // Alice moves her box
  C.locks[Y2.id] = lockOf(D, 'move');                                // Bob is dragging it now
  C.history.mark();
  check(C.history.undo() === false, 'undo of a move of a box Bob is dragging does not run');
  check(D.model.doc.nodes[Y2.id].x === 120, 'the box is not moved back');
});

scene('2b. Tables: Alice adds a row, Bob edits a cell in that row: Alice\'s undo does not remove the row', function () {
  var ab = pair(), A = ab[0], B = ab[1];
  A.history.mark();
  A.model.apply({ type: 'addTable', node: { id: 'T', contentId: 'cT', x: 0, y: 0 }, content: { id: 'cT', text: '' }, rows: ['r1'], cols: ['k1', 'k2'] });
  A.history.mark(); A.model.apply({ type: 'insertRow', tableId: 'T', index: 1, rowId: 'r2' });
  A.locks['T#x:r2|k1'] = lockOf(B, 'edit');                          // Bob opened a cell of the new row
  A.history.mark();
  check(A.history.undo() === false, 'undo of the row insert does not run while Bob edits a cell of it');
  check(JSON.stringify(B.model.doc.nodes.T.rows) === '["r1","r2"]', 'the row stays');

  var cd = pair(), C = cd[0], D = cd[1];
  C.history.mark();
  C.model.apply({ type: 'addTable', node: { id: 'T', contentId: 'cT', x: 0, y: 0 }, content: { id: 'cT', text: '' }, rows: ['r1'], cols: ['k1'] });
  C.history.mark(); C.model.apply({ type: 'insertRow', tableId: 'T', index: 1, rowId: 'r2' });
  D.history.mark(); D.model.apply({ type: 'setCell', tableId: 'T', rowId: 'r2', colId: 'k1', text: 'Bob cell' });
  C.history.mark();
  check(C.history.undo() === false, 'undo of the row insert does not run when Bob wrote in a cell of it');
  check(JSON.stringify(D.model.doc.nodes.T.rows) === '["r1","r2"]' && D.model.textOf('T#x:r2|k1') === 'Bob cell', 'the row and Bob\'s cell stay');

  C.history.mark(); C.model.apply({ type: 'insertCol', tableId: 'T', index: 1, colId: 'k2' });
  D.history.mark(); D.model.apply({ type: 'setCell', tableId: 'T', rowId: 'r1', colId: 'k2', text: 'Bob col cell' });
  C.history.mark();
  check(C.history.undo() === false && JSON.stringify(D.model.doc.nodes.T.cols) === '["k1","k2"]', 'the same for a column');
});

scene('3. Nobody else touched it: undo and redo work as before', function () {
  var ab = pair(), A = ab[0], B = ab[1];
  var X = box(A, 0); type(A, X.contentId, 'idea A');
  var Z = box(B, 400); type(B, Z.contentId, 'Bob own');             // Bob works on his own box
  A.locks[Z.id] = lockOf(B, 'edit');                                 // and holds it: not Alice's business
  A.history.mark();
  check(A.history.undo() === true, 'Alice\'s Ctrl+Z runs');
  check(!B.model.doc.nodes[X.id] && !B.model.doc.contents[X.contentId], 'her box is gone for Bob');
  check(!!B.model.doc.nodes[Z.id] && B.model.textOf(Z.id) === 'Bob own', 'Bob\'s box stays');
  check(!A.history.refused, 'nothing refused');
  A.history.mark();
  check(A.history.redo() === true && B.model.textOf(X.id) === 'idea A', 'Ctrl+Y brings it back');

  var gh = pair(), G1 = gh[0], H1 = gh[1];                           // Alice groups two of Bob's boxes, then undoes it
  var b1 = box(H1, 0), b2 = box(H1, 200);
  G1.history.mark();
  G1.model.apply({ type: 'batch', ops: [
    { type: 'addNode', node: { id: 'G', type: 'group', parentId: 'root', contentId: 'cG', x: 0, y: 0, w: 10, h: 10 }, content: { id: 'cG', text: 'grp' } },
    { type: 'updateNode', id: b1.id, patch: { parentId: 'G' } }, { type: 'updateNode', id: b2.id, patch: { parentId: 'G' } }] });
  G1.history.mark();
  check(G1.history.undo() === true && !H1.model.doc.nodes.G && H1.model.doc.nodes[b1.id].parentId === 'root', 'undoing a grouping of Bob\'s boxes runs: the group goes, the boxes go back to root');
  var av = H1.model.doc.nodes[b1.id];                                 // Alice makes an avatar of Bob's box, then undoes it
  G1.history.mark(); G1.model.apply({ type: 'addNode', node: { id: 'AV', type: 'text', parentId: 'root', contentId: av.contentId, x: 0, y: 300, w: 80, h: 36 } });
  G1.history.mark();
  check(G1.history.undo() === true && !H1.model.doc.nodes.AV && !!H1.model.doc.contents[av.contentId], 'undoing an avatar of Bob\'s box runs; his text stays');

  G1.history.mark();                                                  // a box gets a new text of its own in one step (as 'to icon' / unlink do), then undo
  G1.model.apply({ type: 'batch', ops: [{ type: 'addContent', content: { id: 'cNew', text: 'own text' } }, { type: 'updateNode', id: b1.id, patch: { contentId: 'cNew' } }] });
  G1.history.mark();
  check(G1.history.undo() === true && H1.model.doc.nodes[b1.id].contentId === av.contentId && !H1.model.doc.contents.cNew, 'undoing a box\'s switch to a new text runs');

  var cd = pair(), C = cd[0];
  C.history.mark();
  C.model.apply({ type: 'addTable', node: { id: 'T', contentId: 'cT', x: 0, y: 0 }, content: { id: 'cT', text: '' }, rows: ['r1'], cols: ['k1'] });
  C.history.mark(); C.model.apply({ type: 'insertRow', tableId: 'T', index: 1, rowId: 'r2' });
  C.history.mark();
  check(C.history.undo() === true && JSON.stringify(cd[1].model.doc.nodes.T.rows) === '["r1"]', 'a row nobody touched is removed by Ctrl+Z');
  C.history.mark();
  check(C.history.undo() === true && !cd[1].model.doc.nodes.T, 'and the table too');
  check(C.history.undo() === false && !C.history.refused, 'an empty history just does nothing');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
