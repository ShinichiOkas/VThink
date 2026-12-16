// マインドマップ: the first derived group (groupkinds.js). docs/mindmap-scenario.md is what the user sees; the tree itself (how it is
// stored, put right and arranged) is in tree.js.
//
// The members are the topics. A topic made here is a box of the kind 'topic' (a plain box with less padding); any other box put in
// a map becomes a topic too and keeps its own kind. Positions are always derived: the stored x / y of a topic means nothing while
// it is in the map, the stored x / y of the group is the middle of its root topic (so the root stays where it is while the map
// grows). Branches are drawn by the map, they are not lines (edges): lines can still be drawn between any boxes.
//   group: gkind 'mindmap', troot, arr 'radial' (default) | 'right'
//   topic: tparent, tord, tside, tfold (tree.js), tcol (the colour number of a branch, on the children of the root)
// The text size of a topic follows its depth and is WRITTEN by whoever changes the depth (measuring on every client would
// place the same map differently with other fonts).
var VT = window.VT || (window.VT = {});

VT.Mindmap = (function () {
  var K = VT.Kinds, T = VT.Tree, MM = {};
  var ROOT_TEXT = '中心トピック', TEXT = 'トピック';

  // ---------- the look ----------
  MM.COLORS = ['#2b7de9', '#e5484d', '#30a46c', '#f08c00', '#8e4ec6', '#12a594', '#e93d82', '#8d6e3f'];
  var TEXT_AT = [{ fsize: 22, bold: true }, { fsize: 16, bold: true }, { fsize: null, bold: null }, { fsize: 12, bold: null }]; // by depth; null = the standard (14)
  function textAt(d) { return TEXT_AT[Math.min(d, 3)]; }
  function tint(hex, k) { // the colour mixed with white (k = how much of the colour)
    return '#' + [1, 3, 5].map(function (i) { return ('0' + Math.round(255 - (255 - parseInt(hex.substr(i, 2), 16)) * k).toString(16)).slice(-2); }).join('');
  }
  function faceAt(d, color) {
    if (d === 0) return { bg: '#eef2f8', bcolor: '#41557a', bwidth: 3, rx: 16 };
    if (d === 1) return { bg: tint(color, 0.16), bcolor: color, bwidth: 2, rx: 11 };
    if (d === 2) return { bg: '#ffffff', bcolor: color, bwidth: 1.5, rx: 8 };
    return { bg: '#ffffff', bcolor: tint(color, 0.55), bwidth: 1, rx: 6 };
  }
  // the colour of the branch of every child of the root: its own frame colour, else its number, else its place
  function colorsOf(N, t) {
    var out = {};
    t.kids[t.root].forEach(function (k, i) {
      var own = N[k].bcolor;
      out[k] = /^#[0-9a-f]{6}$/i.test(own || '') ? own : MM.COLORS[(typeof N[k].tcol === 'number' ? Math.abs(Math.floor(N[k].tcol)) : i) % MM.COLORS.length];
    });
    return out;
  }

  // a topic: the plain box with padding that follows the text size
  K.define('topic', {
    label: 'トピック', creatable: false, content: { text: TEXT },
    measure: function (text, st, n, content) {
      var m = K.measureText(this, text, st, content), px = st.size >= 16 ? 14 : 10, py = st.size >= 20 ? 10 : st.size >= 16 ? 7 : 5;
      return { w: Math.max(40, Math.ceil(m.tw) + px * 2), h: Math.ceil(m.th) + py * 2 };
    }
  });

  // ---------- reading ----------
  function treeOf(c) { return T.of(c.N, c.gid); }
  function shownIn(N, t) { return function (k) { return !N[t.parent[k]].tfold; }; }

  // ---------- changing the tree: every function returns ops, the caller applies them as one batch ----------
  // where topics go: the numbers that put `count` of them at place `at` (0 = first) among the children of `pid`, leaving out `moving` ids
  function placeOps(N, t, pid, at, count, moving) {
    var sib = (t.kids[pid] || []).filter(function (k) { return !moving || moving.indexOf(k) < 0; }), ops = [], ords = [], i;
    var o = sib.map(function (k) { return N[k].tord; });
    at = Math.max(0, Math.min(at == null ? sib.length : at, sib.length));
    var lo = at > 0 ? o[at - 1] : null, hi = at < sib.length ? o[at] : null, ok = o.every(function (v) { return typeof v === 'number' && isFinite(v); });
    if (ok && (lo === null || hi === null || hi - lo > 1e-6 * count)) {
      for (i = 0; i < count; i++) ords.push(lo === null && hi === null ? i + 1 : lo === null ? hi - count + i : hi === null ? lo + 1 + i : lo + (hi - lo) * (i + 1) / (count + 1));
    } else { // no room between them (or boxes that never had a number): number them all again
      sib.forEach(function (k, j) { ops.push({ type: 'updateNode', id: k, patch: { tord: j < at ? j + 1 : j + 1 + count } }); });
      for (i = 0; i < count; i++) ords.push(at + 1 + i);
    }
    return { ords: ords, ops: ops };
  }
  function freeColor(N, t) { // the first colour no branch has yet
    var used = {}, i;
    t.kids[t.root].forEach(function (k, j) { used[(typeof N[k].tcol === 'number' ? N[k].tcol : j) % MM.COLORS.length] = true; });
    for (i = 0; i < MM.COLORS.length; i++) if (!used[i]) return i;
    return t.kids[t.root].length % MM.COLORS.length;
  }

  // a new topic under `pid` at place `at`: {id, ops}
  function newTopic(c, t, pid, at, text) {
    var N = c.N, p = N[pid], d = t.depth[pid] + 1, st = textAt(d);
    var made = K.newNode('topic', p.x + p.w / 2, p.y + p.h / 2, c.gid), pl = placeOps(N, t, pid, at, 1);
    if (text != null) made.content.text = text;
    if (st.fsize) made.content.fsize = st.fsize;
    if (st.bold) made.content.bold = true;
    var m = K.get('topic').measure(made.content.text, VT.Text.styleOf(made.content), made.node, made.content);
    Object.assign(made.node, { w: m.w, h: m.h, tparent: pid, tord: pl.ords[0] });
    if (d === 1) made.node.tcol = freeColor(N, t);
    var ops = pl.ops.concat([{ type: 'addNode', content: made.content, node: made.node }]);
    if (p.tfold) ops.push({ type: 'updateNode', id: pid, patch: { tfold: null } }); // the new one has to be seen
    return { id: made.node.id, ops: ops };
  }
  function addAndType(c, pid, at) {
    var app = c.app, made = newTopic(c, treeOf(c), pid, at);
    app.model.apply({ type: 'batch', ops: made.ops });
    app.sel.only('node', made.id);
    app.editor.begin(made.id, true, null, { now: true });
    return true;
  }
  MM.addChild = function (c) { return addAndType(c, c.id, null); };
  MM.addSibling = function (c, before) {
    var t = treeOf(c), p = t.parent[c.id];
    if (!p) return MM.addChild(c);
    return addAndType(c, p, t.kids[p].indexOf(c.id) + (before ? 0 : 1));
  };

  MM.setArrangement = function (c, arr) {
    if ((c.g.arr === 'right' ? 'right' : 'radial') === arr || c.app.deniedByLock(c.gid)) return;
    c.app.model.apply({ type: 'updateNode', id: c.gid, patch: { arr: arr } });
    c.app.requestRender();
  };

  // ---------- keys ----------
  var GO = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
  // the topic the arrow leads to: by what is drawn, so the arrows always follow the screen
  MM.neighbour = function (c, t, way) {
    var N = c.N, mid = function (k) { return { x: N[k].x + N[k].w / 2, y: N[k].y + N[k].h / 2 }; }, at = mid(c.id);
    var kids = t.kids[c.id].filter(shownIn(N, t)), p = t.parent[c.id];
    function nearest(ids) {
      return ids.slice().sort(function (a, b) { return Math.abs(mid(a).y - at.y) - Math.abs(mid(b).y - at.y); })[0] || null;
    }
    if (way === 'left' || way === 'right') {
      var s = way === 'left' ? -1 : 1;
      if (p && (N[c.id].mm.side === 'l' ? 1 : -1) === s) return p;
      return nearest(kids.filter(function (k) { return (N[k].mm.side === 'l' ? -1 : 1) === s; }));
    }
    if (!p) return null;
    var dir = way === 'up' ? -1 : 1;
    // the next one up / down on the same side of the root: a sibling, else the next branch at the same depth
    function ahead(ids) {
      return nearest(ids.filter(function (k) { return k !== c.id && N[k].mm.side === N[c.id].mm.side && (mid(k).y - at.y) * dir > 0; }));
    }
    return ahead(t.kids[p]) || ahead(t.ids.filter(function (k) { return t.depth[k] === t.depth[c.id] && !T.foldedAbove(N, t, k); }));
  };
  function moveAmong(c, t, dir) { // Alt + up / down
    var p = t.parent[c.id], app = c.app;
    if (!p) return;
    var next = MM.neighbour(c, t, dir < 0 ? 'up' : 'down');
    if (t.kids[p].indexOf(next) < 0 || app.deniedByLock(c.id)) return;
    var rest = t.kids[p].filter(function (k) { return k !== c.id; }), pl = placeOps(c.N, t, p, rest.indexOf(next) + (dir < 0 ? 0 : 1), 1, [c.id]);
    app.model.apply({ type: 'batch', ops: pl.ops.concat([{ type: 'updateNode', id: c.id, patch: { tord: pl.ords[0] } }]) });
    app.requestRender();
  }

  function key(c, e) {
    var app = c.app;
    function did() { e.preventDefault(); return true; }
    if (!c.id || e.ctrlKey || e.metaKey) return false;
    var t = treeOf(c), way = GO[e.key];
    if (way && e.altKey) { if (way === 'up' || way === 'down') moveAmong(c, t, way === 'up' ? -1 : 1); return did(); }
    if (e.altKey) return false;
    if (way) {
      var to = MM.neighbour(c, t, way);
      if (to) { app.sel.only('node', to); app.requestRender(); }
      return did();
    }
    if ((e.key === 'Tab' && !e.shiftKey) || e.key === 'Insert') { did(); return MM.addChild(c); }
    if (e.key === 'Enter') { did(); return MM.addSibling(c, e.shiftKey); }
    return false;
  }
  function editKey(c, e, ed) {
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return false;
    e.preventDefault();
    ed.commit();
    if (!e.shiftKey) { c.app.history.mark(); MM.addChild(c.app.groupKinds.ctx(c.gid, c.id)); }
    return true;
  }

  // ---------- deleting: a topic goes with everything below it; the root stays ----------
  function removal(c, ids) {
    var t = treeOf(c), out = { ids: [], keep: [], why: null, next: null }, gone = {};
    ids.forEach(function (id) {
      if (id === t.root) { out.keep.push(id); out.why = '中心のトピックは消せません（マインドマップごと消すには、枠を選んで Delete）'; return; }
      T.below(t, id).forEach(function (x) { if (!gone[x]) { gone[x] = true; out.ids.push(x); } });
    });
    if (!out.ids.length) { out.next = t.root; return out; }
    var first = ids.filter(function (x) { return x !== t.root; })[0], p = t.parent[first], i;
    while (gone[p]) { first = p; p = t.parent[p]; }
    var sib = t.kids[p], at = sib.indexOf(first);
    for (i = at + 1; i < sib.length && !out.next; i++) if (!gone[sib[i]]) out.next = sib[i];
    for (i = at - 1; i >= 0 && !out.next; i--) if (!gone[sib[i]]) out.next = sib[i];
    out.next = out.next || p;
    return out;
  }

  // ---------- arranging and drawing ----------
  function arrange(N, gid, items) {
    var t = T.of(N, gid), g = N[gid], sz = {}, pos = {}, shown = shownIn(N, t), color = colorsOf(N, t), id;
    items.forEach(function (it) { sz[it.id] = it; });
    function size(k) { return sz[k]; }
    var a = g.arr === 'right' ? T.right(t, size, shown) : T.radial(t, size, shown, T.sides(N, t));
    var x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (id in a.pos) {
      x1 = Math.min(x1, a.pos[id].x); y1 = Math.min(y1, a.pos[id].y);
      x2 = Math.max(x2, a.pos[id].x + sz[id].w); y2 = Math.max(y2, a.pos[id].y + sz[id].h);
    }
    t.ids.forEach(function (k) {
      var at = a.pos[k] || { x: 0, y: 0 };
      pos[k] = { x: at.x - x1, y: at.y - y1 };
      N[k].face = faceAt(t.depth[k], color[t.main[k]]);
      N[k].mm = { depth: t.depth[k], side: a.side[k] || 'r', color: color[t.main[k]] };
    });
    return { pos: pos, w: x2 - x1, h: y2 - y1, ax: -x1, ay: -y1 };
  }

  var WIDTH = [0, 4.5, 2.8, 1.8];
  function branchPath(N, t, k) { // from the parent to the child, always: the child's end is the middle of its inner edge
    var p = N[t.parent[k]], n = N[k], left = n.mm.side === 'l', y2 = n.y + n.h / 2, x2 = left ? n.x + n.w : n.x;
    if (t.parent[k] === t.root && N[n.parent].arr !== 'right') { // around the root: a bow out of its middle
      var cx = p.x + p.w / 2, cy = p.y + p.h / 2;
      return 'M' + cx + ',' + cy + ' Q' + (cx + (x2 - cx) * 0.3) + ',' + y2 + ' ' + x2 + ',' + y2;
    }
    var x1 = left ? p.x : p.x + p.w, y1 = p.y + p.h / 2, mx = (x1 + x2) / 2;
    return 'M' + x1 + ',' + y1 + ' C' + mx + ',' + y1 + ' ' + mx + ',' + y2 + ' ' + x2 + ',' + y2;
  }
  function draw(view, layer, c, ui) {
    var t = treeOf(c), N = c.N, sel = ui.selection.nodes, seen = {}, els = layer._mm || (layer._mm = {}), k;
    if (t) t.ids.forEach(function (id) {
      if (!t.parent[id] || T.foldedAbove(N, t, id)) return;
      var el = els[id] || (els[id] = view.el('path', { 'class': 'mm-branch', 'data-topic': id }, layer)), near = sel[id] || sel[t.parent[id]];
      seen[id] = true;
      el.setAttribute('d', branchPath(N, t, id));
      el.setAttribute('stroke', N[id].mm.color);
      el.setAttribute('stroke-width', WIDTH[Math.min(t.depth[id], 3)] + (near ? 1.5 : 0));
      el.setAttribute('class', 'mm-branch' + (near ? ' near' : ''));
    });
    for (k in els) if (!seen[k]) { layer.removeChild(els[k]); delete els[k]; }
  }
  VT.injectCss('mindmap-css',
    '.mm-branch{fill:none;stroke-linecap:round;pointer-events:none}' +
    '.group[data-gkind=mindmap] .group-outline{stroke-opacity:.45}');

  // ---------- the kind ----------
  VT.GroupKinds.define('mindmap', {
    label: 'マインドマップ',
    tip: 'マインドマップを置く（押してから、中心を置きたい所をクリック。Tab で子、Enter で兄弟）',
    glyph: function (s, el) {
      [['#2b7de9', 'M14,10 C18,10 18,4 22,4'], ['#30a46c', 'M14,10 C18,10 18,16 22,16'], ['#e5484d', 'M14,10 C10,10 10,4 6,4'], ['#f08c00', 'M14,10 C10,10 10,16 6,16']]
        .forEach(function (b) { el('path', { d: b[1], fill: 'none', stroke: b[0], 'stroke-width': 1.6, 'stroke-linecap': 'round' }, s); });
      el('rect', { x: 9.5, y: 6.5, width: 9, height: 7, rx: 3, fill: '#eef2f8', stroke: '#41557a', 'stroke-width': 1.4 }, s);
    },
    // a map with its root topic, the root being typed into
    create: function (app, wp) {
      var gid = VT.newId('g'), cid = VT.newId('c'), st = textAt(0), made = K.newNode('topic', wp.x, wp.y, gid);
      Object.assign(made.content, { text: ROOT_TEXT, fsize: st.fsize, bold: true });
      var m = K.get('topic').measure(ROOT_TEXT, VT.Text.styleOf(made.content), made.node, made.content);
      Object.assign(made.node, { w: m.w, h: m.h, x: wp.x - m.w / 2, y: wp.y - m.h / 2, tord: 1 });
      app.model.apply({ type: 'batch', ops: [
        { type: 'addContent', content: { id: cid, text: 'マインドマップ' } },
        { type: 'addNode', node: { id: gid, type: 'group', gkind: 'mindmap', arr: 'radial', troot: made.node.id, parentId: app.groupAt(wp), contentId: cid, x: wp.x, y: wp.y, w: m.w, h: m.h } },
        { type: 'addNode', content: made.content, node: made.node }
      ] });
      app.editor.begin(made.node.id, true, null, { now: true });
      return gid;
    },
    arrange: arrange,
    arrangeName: function (g) { return g.arr === 'right' ? '右向きツリー' : '放射状'; },
    draw: draw,
    key: key,
    editKey: editKey,
    typeToEdit: true,
    removal: removal,
    bar: function (c) {
      var right = c.g.arr === 'right';
      function go(arr) { return function () { MM.setArrangement(c.app.groupKinds.ctx(c.gid), arr); }; }
      return [
        { key: 'mm-radial', label: '放射状', title: '主枝を中心のまわりに広げる', on: !right, act: go('radial') },
        { key: 'mm-right', label: '右向きツリー', title: '中心を左端に置き、子を全部右へ並べる', on: right, act: go('right') }
      ];
    }
  });
  return MM;
})();
