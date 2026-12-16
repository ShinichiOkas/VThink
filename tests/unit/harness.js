// Helpers for the node-only unit tests in tests/unit/ (run them with `.tools/node/node.exe tests/unit/run.js`,
// or one file alone with `.tools/node/node.exe tests/unit/<name>.test.js`).
//
// loadVT(files) reads the real client files from web/js (read only) into a vm context, in the page's
// script order, with the repo's yjs as the global Y and a minimal fake window / document. It returns
// the VT namespace the files filled in.
//
// Parts that load and work here (no DOM needed when they are called) are listed in PURE_FILES:
//   model.js entity.js kinds.js inner.js markdown.js nodekinds.js history.js geometry.js route.js layout.js
//   groups.js table.js cellsync.js tree.js
// Pure data helpers inside them can be called directly (VT.Table.parseTSV, VT.Markdown..., VT.Model ops).
// Parts that draw or listen (view.js, editor.js, interaction.js, docview.js, tableview.js, menus.js, main.js, ...)
// touch a real DOM when used: do not load them here. To test a piece of them, first move that piece into a
// function that needs no DOM, then load the file and call it.
//
// client(clientID) makes one Y.Doc + VT.Model + VT.History; link(a, b) forwards updates between two clients
// (as the server would, with a non-local origin); syncNow(a, b) exchanges the whole state once.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = path.resolve(__dirname, '..', '..');
const WEB_JS = path.join(REPO, 'web', 'js');
const Y = require(path.join(REPO, 'node_modules', 'yjs'));

const PURE_FILES = ['model.js', 'entity.js', 'kinds.js', 'inner.js', 'markdown.js', 'nodekinds.js', 'history.js', 'geometry.js',
  'route.js', 'layout.js', 'groups.js', 'table.js', 'cellsync.js', 'tree.js'];

function fakeElement() {
  return {
    style: {}, children: [], setAttribute() {}, getAttribute() { return null; }, appendChild(c) { this.children.push(c); return c; },
    addEventListener() {}, removeEventListener() {},
    getContext: () => ({ font: '', measureText: (s) => ({ width: String(s).length * 8 }) }),
  };
}

function makeContext() {
  const win = { addEventListener() {}, removeEventListener() {} };
  let now = 0;
  const ctx = {
    window: win, Y, console, btoa, atob,
    performance: { now: () => (now += 1000) },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, setTimeout, clearTimeout, setInterval, clearInterval,
    document: {
      createElementNS: () => fakeElement(), createElement: () => fakeElement(), createTextNode: (t) => ({ textContent: t }),
      addEventListener() {}, removeEventListener() {}, getElementById: () => null, querySelector: () => null,
      querySelectorAll: () => [], body: fakeElement(), documentElement: fakeElement(),
    },
    navigator: { userAgent: 'node' }, location: { pathname: '/s/x', search: '', hash: '' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  return { ctx, win };
}

// Load the given web/js files (default PURE_FILES) into a fresh context. A file that fails to load throws.
function loadVT(files) {
  const { ctx, win } = makeContext();
  for (const f of files || PURE_FILES) {
    const src = fs.readFileSync(path.join(WEB_JS, f), 'utf8');
    try {
      vm.runInContext(src, ctx, { filename: 'web/js/' + f });
    } catch (e) {
      throw new Error('loading web/js/' + f + ' failed: ' + e.message);
    }
  }
  return { VT: win.VT, ctx, win };
}

// Values made inside the vm (arrays, objects) have the vm's prototypes, so assert.deepStrictEqual against
// plain test literals fails on the prototype alone. plain() copies them through JSON into this realm.
function plain(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

function client(clientID) {
  const { VT, ctx } = loadVT(PURE_FILES);
  const ydoc = new Y.Doc();
  if (clientID) ydoc.clientID = clientID;
  const model = new VT.Model(ydoc);
  const history = new VT.History(model);
  return { VT, ydoc, model, history, ctx };
}

function link(a, b) {
  const fwd = (from, to) => from.ydoc.on('update', (u, origin) => {
    if (origin !== 'net' && a._online !== false && b._online !== false) Y.applyUpdate(to.ydoc, u, 'net');
  });
  fwd(a, b);
  fwd(b, a);
}

function syncNow(a, b) {
  Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc), 'net');
  Y.applyUpdate(a.ydoc, Y.encodeStateAsUpdate(b.ydoc), 'net');
}

module.exports = { REPO, WEB_JS, Y, PURE_FILES, loadVT, plain, client, link, syncNow };
