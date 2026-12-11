// Link cards: what the host's answer writes into the drawing after a URL was pasted (web/js/linknode.js).
//   (1) the page title / picture version written when the answer comes is not an Undo step: one Ctrl+Z removes the pasted card
//   (2) the title of an answer marked host-only (a page on a private address) is shown on this page but never written into the drawing
//   (3) a newer picture made by someone else is asked for once per version, every time a newer version appears
// The real web/js files run in a vm (tests/unit/harness.js); the host is a fake fetch that answers at once.
// Runs alone: .tools/node/node.exe tests/unit/linknode_afterword.test.js   (exit 0 = pass, 1 = fail)
'use strict';
const H = require('./harness');

let failed = 0;
function check(ok, what) { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failed++; }
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let i = 0; i < 20; i++) await tick(); }

function page(answer) {
  const { VT, ctx } = H.loadVT(H.PURE_FILES.concat(['linknode.js']));
  const ydoc = new H.Y.Doc();
  const model = new VT.Model(ydoc), history = new VT.History(model);
  const p = { VT, model, history, asked: 0, answer };
  ctx.URL = URL; // (the vm context of harness.js has no URL)
  ctx.fetch = function () {
    p.asked++;
    const a = typeof p.answer === 'function' ? p.answer(p.asked) : p.answer;
    return Promise.resolve({ status: 200, json: () => Promise.resolve(a) });
  };
  VT.app = { model, history, sheet: 'x', sel: { only() {} }, requestRender() {}, toast() {} };
  return p;
}
function linkNodes(model) { return Object.keys(model.doc.nodes).filter((id) => model.doc.nodes[id].type === 'link'); }
const URL1 = 'https://example.test/page';

async function main() {
  // (1)
  {
    const p = page({ state: 'ok', title: 'The Page', hash: '', thumb: false, v: 111 });
    const id = p.VT.LinkNode.add(URL1, { x: 0, y: 0 });
    p.history.mark(); // the person goes on (a click elsewhere) before the host answers
    await settle();
    const c = p.model.doc.contents[p.model.doc.nodes[id].contentId];
    check(c && c.text === 'The Page' && String(c.tv) === '111', '(1) the title and the picture version are written into the card (' + (c && c.text) + ', ' + (c && c.tv) + ')');
    p.history.mark();
    p.history.undo();
    check(linkNodes(p.model).length === 0, '(1) one Ctrl+Z removes the pasted card (cards left: ' + linkNodes(p.model).length + ')');
    p.history.redo();
    check(linkNodes(p.model).length === 1, '(1) Ctrl+Y brings the card back');
  }
  {
    const p = page({ state: 'ok', title: 'The Page', hash: '', thumb: false, v: 111 });
    const id = p.VT.LinkNode.add(URL1, { x: 0, y: 0 });
    await settle();
    p.history.mark();
    p.answer = { state: 'ok', title: 'The Page', hash: '', thumb: false, v: 112 };
    p.VT.LinkNode.refresh(id); // 「サムネイルを更新」
    await settle();
    const c = p.model.doc.contents[p.model.doc.nodes[id].contentId];
    check(c && String(c.tv) === '112', '(1) a new picture writes its version into the card (' + (c && c.tv) + ')');
    p.history.mark();
    p.history.undo();
    check(linkNodes(p.model).length === 0, '(1) the new version is not an Undo step either: one Ctrl+Z removes the card (cards left: ' + linkNodes(p.model).length + ')');
  }
  // (2)
  {
    const p = page({ state: 'ok', title: 'Inside Page', hash: '', thumb: false, v: 222, hostOnly: true });
    const id = p.VT.LinkNode.add(URL1, { x: 0, y: 0 });
    await settle();
    const c = p.model.doc.contents[p.model.doc.nodes[id].contentId];
    check(c && c.text === '', '(2) the title of a host-only answer is not written into the drawing (text "' + (c && c.text) + '")');
    check(c && String(c.tv) === '222', '(2) ... its picture version is (tv "' + (c && c.tv) + '")');
    const e = p.VT.LinkNode.cache[URL1];
    check(e && e.title === 'Inside Page', '(2) ... but this page has the title to show');
  }
  // (3)
  {
    const p = page((n) => ({ state: 'ok', title: 'T', hash: '', thumb: false, v: n }));
    const L = p.VT.LinkNode;
    let info = L.info(URL1, false);
    await settle();
    check(p.asked === 1 && info.state === 'ok' && info.v === 1, '(3) first answer: version 1');
    info = L.follow(URL1, '2', L.cache[URL1]);
    await settle();
    check(p.asked === 2 && L.cache[URL1].v === 2, '(3) the card says version 2: asked again, got 2 (asked ' + p.asked + ')');
    L.follow(URL1, '2', L.cache[URL1]); L.follow(URL1, '2', L.cache[URL1]);
    await settle();
    check(p.asked === 2, '(3) the same version is not asked again (asked ' + p.asked + ')');
    L.follow(URL1, '3', L.cache[URL1]);
    await settle();
    check(p.asked === 3 && L.cache[URL1].v === 3, '(3) a later version 3 is asked for too (asked ' + p.asked + ')');
    p.answer = () => ({ state: 'ok', title: 'T', hash: '', thumb: false, v: 3 }); // the host still has 3 while the card says 4
    L.follow(URL1, '4', L.cache[URL1]);
    await settle();
    L.follow(URL1, '4', L.cache[URL1]);
    await settle();
    check(p.asked === 4, '(3) an answer older than the card is not asked for again and again (asked ' + p.asked + ')');
  }
}

main().then(() => { console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0); },
  (e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
