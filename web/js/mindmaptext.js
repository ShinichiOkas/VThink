// マインドマップ: copying and pasting (a branch as an indented list and back; boxes into and out of maps), taking a map apart, its menus.
// What the user sees: docs/mindmap-scenario.md sections 7 and 9. The hooks are described in groupkinds.js.
(function () {
  var MM = VT.Mindmap, O = MM.ops, K = VT.Kinds, T = VT.Tree;

  // ---------- an indented list -> [{text, kids}] ----------
  // One line = one topic. How deep: the leading tabs / blanks; Markdown headings (#, ##) stand above the lines that follow. Bullets and numbers go.
  MM.parseList = function (text) {
    var top = { text: null, kids: [] }, stack = [{ node: top, head: 0, indent: -1 }];
    String(text).replace(/\r\n?/g, '\n').split('\n').forEach(function (line) {
      if (!line.trim()) return;
      var h = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line), node = { text: '', kids: [] }, at, i;
      if (h) {
        node.text = h[2].replace(/\s+#+\s*$/, '').trim();
        while (stack.length > 1 && !(stack[stack.length - 1].head && stack[stack.length - 1].head < h[1].length)) stack.pop();
        at = { node: node, head: h[1].length, indent: -1 };
      } else {
        for (i = 0, at = 0; i < line.length && /[\t \u3000]/.test(line.charAt(i)); i++) at += line.charAt(i) === '\t' ? 4 - at % 4 : line.charAt(i) === '\u3000' ? 2 : 1;
        node.text = line.slice(i).replace(/^([-*+•・◦▪]|\d{1,3}[.)．）])[ \t\u3000]+/, '').replace(/^\[[ xX]\]\s+/, '').trim();
        while (stack.length > 1 && !stack[stack.length - 1].head && stack[stack.length - 1].indent >= at) stack.pop();
        at = { node: node, head: 0, indent: at };
      }
      if (!node.text) return;
      stack[stack.length - 1].node.kids.push(node);
      stack.push(at);
    });
    return top.kids;
  };
  function count(list) { return list.reduce(function (s, n) { return s + 1 + count(n.kids); }, 0); }

  // Text pasted while topic c.id is selected: a branch under it. A table (tabs inside the lines) is not a list.
  function pasteText(c, text) {
    if (!c.id || /^[^\S\n]*\S[^\n]*\t/m.test(text)) return false;
    var list = MM.parseList(text), t = O.tree(c), N = c.N, od, cols, d = t.depth[c.id] + 1, ops, made = [];
    if (!list.length) return false;
    if (c.app.deniedByLock(c.id)) return true;
    od = O.order(N, t, c.id, null, list.length); cols = d === 1 ? O.colors(N, t, list.length) : [];
    ops = od.ops;
    (function add(nodes, pid, depth) {
      nodes.forEach(function (n, i) {
        var m = O.topic(c.gid, O.mid(N[c.id]), depth, n.text);
        m.node.tparent = pid; m.node.tord = depth === d ? od.ords[i] : i + 1;
        if (depth === 1) m.node.tcol = cols[i];
        ops.push({ type: 'addNode', content: m.content, node: m.node });
        if (depth === d) made.push(m.node.id);
        add(n.kids, m.node.id, depth + 1);
      });
    })(list, c.id, d);
    if (N[c.id].tfold) ops.push(O.node(c.id, { tfold: null }));
    c.app.history.mark();
    O.commit(c, ops, made);
    c.app.history.mark();
    c.app.toast('トピックを ' + count(list) + ' 個足しました（Ctrl+Z で取り消せます）');
    return true;
  }

  // ---------- copying ----------
  function heads(t, ids) { // in reading order, without those below another one
    return t.ids.filter(function (id) {
      if (ids.indexOf(id) < 0) return false;
      for (var p = t.parent[id]; p; p = t.parent[p]) if (ids.indexOf(p) >= 0) return false;
      return true;
    });
  }
  function branch(c, ids) { // a topic is copied with everything below it, parents first
    var t = O.tree(c), out = [];
    heads(t, ids).forEach(function (h) { out = out.concat(T.below(t, h)); });
    return out;
  }
  function copyText(c, ids) {
    var t = O.tree(c), lines = [];
    heads(t, ids).forEach(function (h) {
      T.below(t, h).forEach(function (k) {
        lines.push(new Array(t.depth[k] - t.depth[h] + 1).join('\t') + VT.Inner.strip(c.app.model.textOf(k) || '').replace(/\s+/g, ' ').trim());
      });
    });
    return lines.join('\n');
  }

  // Copies about to be put on the sheet (clipboard.js): `nodes` / `contents` / `edges` are changed in place. tops: the copies that stand
  // on their own (not inside a copied group). pid: the topic they go under (at place `at`), or null = ordinary boxes outside.
  function arrive(app, gid, pid, at, nodes, contents, edges, tops) {
    var N = app.model.doc.nodes, byId = {}, cById = {}, kids = {}, heads2, t, c, od, cols, d, extra = [];
    nodes.forEach(function (n) { byId[n.id] = n; kids[n.id] = []; });
    contents.forEach(function (x) { cById[x.id] = x; });
    function standing(n) { return tops.indexOf(n.id) >= 0; }
    var mine = nodes.filter(standing);
    mine.forEach(function (n) { if (n.tparent && byId[n.tparent] && standing(byId[n.tparent])) kids[n.tparent].push(n); });
    heads2 = mine.filter(function (n) { return !(n.tparent && byId[n.tparent] && standing(byId[n.tparent])); });
    function byOrder(a, b) { return (a.tord || 0) - (b.tord || 0) || a.y - b.y || a.x - b.x; }
    if (heads2.every(function (n) { return typeof n.tord === 'number'; })) heads2.sort(byOrder); else heads2.sort(function (a, b) { return a.y - b.y || a.x - b.x; });
    function resize(n, d2, topic) { // the text size that goes with the depth (null: an ordinary box), and the box for it
      var ct = cById[n.contentId], want = d2 == null ? { fsize: null, bold: null } : O.text(d2), auto;
      if (!ct || !K.can(n, 'textStyle')) return;
      auto = O.isAuto(ct);
      if (topic && (!n.type || n.type === 'text')) n.type = 'topic';
      if (d2 == null && n.type === 'topic') n.type = 'text';
      if (auto) ['fsize', 'bold'].forEach(function (k) { if (want[k]) ct[k] = want[k]; else delete ct[k]; });
      var sz = K.sizeFor(n, ct);
      if (sz) Object.assign(n, sz);
    }
    function strip(n) { ['tparent', 'tord', 'tfold', 'tcol'].forEach(function (k) { delete n[k]; }); }
    if (!pid) { // outside: parent and child joined by lines
      mine.forEach(function (n) {
        if (n.tparent && byId[n.tparent] && standing(byId[n.tparent])) edges.push({ id: VT.newId('e'), from: { nodeId: n.tparent, anchor: 'auto' }, to: { nodeId: n.id, anchor: 'auto' }, label: '', dir: 'none' });
      });
      mine.forEach(function (n) { if (n.type === 'topic' || n.tord != null) { strip(n); resize(n, null); } });
      return [];
    }
    c = app.groupKinds.ctx(gid, pid); t = O.tree(c); d = t.depth[pid] + 1;
    od = O.order(N, t, pid, at, heads2.length); cols = d === 1 ? O.colors(N, t, heads2.length) : [];
    heads2.forEach(function (n, i) { n.tparent = pid; n.tord = od.ords[i]; if (d === 1) n.tcol = cols[i]; else delete n.tcol; });
    (function walk(list, depth) {
      list.forEach(function (n) { n.parentId = gid; resize(n, depth, true); if (depth > 1) delete n.tcol; walk(kids[n.id].sort(byOrder), depth + 1); });
    })(heads2, d);
    extra = od.ops;
    if (N[pid].tfold) extra.push(O.node(pid, { tfold: null }));
    return extra;
  }

  // ---------- taking the map apart (Ctrl+Shift+G) ----------
  function ungroupOwn(app, g) {
    if (!app.movableByMe(g.id)) return true;
    var c = app.groupKinds.ctx(g.id), t = O.tree(c), ids = t ? t.ids : [], to = g.parent || 'root';
    var ops = t ? MM.leave(c, ids, to) : [];
    app.model.apply({ type: 'batch', ops: ops.concat([{ type: 'removeNode', id: g.id }]) });
    app.sel.clear();
    ids.forEach(function (id) { app.sel.add('node', id); });
    app.requestRender();
    return true;
  }

  // ---------- the menus ----------
  function not(label, key) { return { key: key, label: label + '（未実装）', disabled: true, reason: '未実装です' }; }
  function levels(c, why) {
    function to(n) { return function () { MM.foldBelow(c.app.groupKinds.ctx(c.gid, c.id), n); }; }
    return { key: 'mm-levels', label: '開く深さ', disabled: !!why, reason: why, submenu: [
      { key: 'mm-l1', label: '1 段だけ', action: to(1) }, { key: 'mm-l2', label: '2 段まで', action: to(2) }, { key: 'mm-l3', label: '3 段まで', action: to(3) }, { key: 'mm-lall', label: '全部', action: to(null) }
    ] };
  }
  function menu(c, lock) { // c.id: a topic, or null = the map itself
    var app = c.app, t = O.tree(c), id = c.id, g = c.g, at = function () { return app.groupKinds.ctx(c.gid, id); };
    function item(key, label, shortcut, why, fn) { return { key: key, label: label, shortcut: shortcut, disabled: !!(lock || why), reason: lock || why || undefined, action: fn }; }
    var out = [], root = id === t.root;
    if (!id) {
      out.push({ key: 'layout', label: '並べ方', disabled: !!lock, reason: lock || undefined, submenu: [
        { key: 'mm-radial', label: '放射状', checked: O.radial(g), action: function () { MM.setArrangement(at(), 'radial'); } },
        { key: 'mm-right', label: '右向きツリー', checked: !O.radial(g), action: function () { MM.setArrangement(at(), 'right'); } }] });
      out.push(item('mm-foldall', '全部たたむ／全部開く', 'Ctrl+Alt+/', null, function () { MM.foldAll(at()); }));
      c.id = t.root; out.push(levels(c, lock)); c.id = null;
      return out;
    }
    out.push(item('mm-child', '子のトピックを足す', 'Tab', null, function () { MM.addChild(at()); }));
    out.push(item('mm-next', '後ろに兄弟を足す', 'Enter', root && '中心には兄弟がありません', function () { MM.addSibling(at()); }));
    out.push(item('mm-prev', '前に兄弟を足す', 'Shift+Enter', root && '中心には兄弟がありません', function () { MM.addSibling(at(), true); }));
    out.push(item('mm-parent', '親を挟む', 'Ctrl+Enter', root && '中心より上には足せません', function () { MM.addParent(at()); }));
    out.push(item('mm-only', 'このトピックだけ消す（子は残す）', 'Ctrl+Delete', root && '中心のトピックは消せません', function () { MM.removeOnly(at()); }));
    out.push({ separator: true });
    var leaf = !t.kids[id].length && '下にトピックがありません';
    out.push(item('mm-fold', c.N[id].tfold ? '開く' : 'たたむ', 'Ctrl+/', root ? '中心はたためません' : leaf, function () { MM.fold(at(), [id]); }));
    out.push(levels(c, lock || leaf));
    out.push(not('画像を貼り込む', 'mm-image'), not('囲み', 'mm-boundary'), not('要約', 'mm-summary'));
    out.push({ separator: true });
    return out;
  }

  K.extend('mindmap', { pasteText: pasteText, branch: branch, copyText: copyText, arrive: arrive, ungroupOwn: ungroupOwn, menu: menu,
    noGroup: '囲み（未実装）: マインドマップの中のトピックは囲めません。枝を枠の外へ出すと囲めます' });
})();
