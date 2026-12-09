"""Helpers for the mind map (radial layout) e2e: build a typical map, group it, press マインドマップ, measure.

The map is made through the model (a real user draws the same boxes and lines by hand: stage4_layouts.py does it
with the mouse; a 20 / 60 / 150 box map would take thousands of gestures). The layout itself is then switched on
with the real toolbar button, the way a user does.
"""

BUILD_JS = """
(spec) => {
  const app = VT.app, K = VT.Kinds, words = ['要因', '原因分析', '顧客満足度の向上', 'コスト', '品質', '納期遅延のリスク', '新規事業', '運用', 'API', '設計レビュー',
    '教育', '市場調査と競合の動向', '課題', '施策', 'KPI', '予算', '人員計画'];
  let seq = 0, ntext = 0;
  const made = {}, ops = [], edges = [];
  function mk(text) {
    const m = K.newNode(K.BASE, 0, 0, 'root');
    m.content.text = text;
    const sz = K.measureText(K.get(K.BASE), text, VT.Text.styleOf(m.content), m.content);
    m.node.w = sz.w; m.node.h = sz.h;
    return m;
  }
  function addNode(text, depth, parentId) {
    const m = mk(text);
    // a messy free arrangement (what the boxes' own positions are before the layout is switched on)
    m.node.x = 80 + (seq % 25) * 150 + (seq * 37) % 90; m.node.y = 80 + Math.floor(seq / 25) * 110 + (seq * 53) % 60;
    seq++;
    ops.push({ type: 'addNode', content: m.content, node: m.node });
    made[m.node.id] = depth;
    if (parentId) edges.push({ id: VT.newId('e'), from: { nodeId: parentId, anchor: 'auto' }, to: { nodeId: m.node.id, anchor: 'auto' }, label: '', dir: 'forward' });
    return m.node.id;
  }
  const root = addNode('テーマ', 0, null);
  // breadth first: the root gets spec.first children, deeper nodes 2..4 (cycling), until spec.total boxes exist
  let level = [root], depth = 0, count = 1;
  while (count < spec.total && level.length) {
    const next = [];
    for (let i = 0; i < level.length && count < spec.total; i++) {
      const nk = depth === 0 ? spec.first : 2 + ((i + depth) % 3);
      for (let j = 0; j < nk && count < spec.total; j++) {
        ntext++;
        const t = words[ntext % words.length] + (ntext % 4 === 0 ? ' ' + words[(ntext * 3) % words.length] : '');
        next.push(addNode(t, depth + 1, level[i])); count++;
      }
    }
    level = next; depth++;
  }
  app.model.apply({ type: 'batch', ops: ops });
  edges.forEach(e => app.model.apply({ type: 'addEdge', edge: e }));
  app.requestRender();
  app.sel.clear();
  Object.keys(made).forEach(i => app.sel.add('node', i));
  const gid = app.groupSelection();
  return { gid: gid, root: root, depthOf: made };
}
"""


def build_map(page, total, first):
    r = page.evaluate(BUILD_JS, {"total": total, "first": first})
    page.wait_for_function("() => !VT.app.model.anim")
    return r


def press_radial(page, root):
    """Select the root box (it becomes the center) and press マインドマップ on the real toolbar."""
    page.evaluate("id => { VT.app.sel.only('node', id); VT.app.requestRender(); }", root)
    page.wait_for_selector("#layout-bar", state="visible")
    page.click('#layout-bar button[data-layout="radial"]')
    page.wait_for_function("() => !VT.app.model.anim", timeout=8000)
    page.wait_for_timeout(80)


def snapshot(page, gid):
    """World rects of the group's boxes and the line pairs."""
    return page.evaluate(
        """g => { const N = VT.app.model.doc.nodes, E = VT.app.model.doc.edges, r = {};
                  Object.keys(N).forEach(i => { if (N[i].type !== 'group' && N[i].parent === g) r[i] = {x: N[i].x, y: N[i].y, w: N[i].w, h: N[i].h}; });
                  const e = Object.keys(E).map(k => [E[k].from.nodeId, E[k].to.nodeId]);
                  return {rects: r, edges: e}; }""", gid)


def fit(page):
    page.evaluate("VT.app.fitAll()")
    page.wait_for_timeout(200)
