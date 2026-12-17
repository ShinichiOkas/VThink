// マインドマップ: the first derived group (groupkinds.js). What the user sees: docs/mindmap-scenario.md (from docs/mindmap-ux-reference.md);
// the tree itself (how it is stored, put right and arranged) is in tree.js.
//
// The members are the topics. A topic made here is a box of the kind 'topic' (a plain box with less padding); any other box put in
// a map becomes a topic too and keeps its own kind. Positions are always derived: the stored x / y of a topic means nothing while
// it is in the map, the stored x / y of the group is the middle of its root topic (so the root stays where it is while the map
// grows). Branches are drawn by the map, they are not lines (edges): a line drawn by hand is a relation and never moves a topic.
//   group: gkind 'mindmap', troot, arr 'radial' (default) | 'right'
//   topic: tparent, tord, tfold (tree.js), tcol (the colour number of a branch, on the children of the root)
// The text size of a topic follows its depth and is WRITTEN by whoever changes the depth (measuring on every client would
// place the same map differently with other fonts).
//
// The functions named *Ops read the mirror and return operations; the caller applies them as one batch (= one Ctrl+Z).
var VT = window.VT || (window.VT = {});

VT.Mindmap = (function () {
  var K = VT.Kinds, T = VT.Tree, MM = {};
  var ROOT_TEXT = '中心トピック', TEXT = 'トピック';

  // ---------- the look ----------
  MM.COLORS = ['#2b7de9', '#e5484d', '#2f9e5f', '#e8830c', '#8e4ec6', '#0f9488', '#d6336c', '#8d6e3f'];
  var TEXT_AT = [{ fsize: 22, bold: true }, { fsize: 16, bold: true }, { fsize: null, bold: null }]; // by depth; null = the standard (14)
  function textAt(d) { return TEXT_AT[Math.min(d, 2)]; }
  function tint(hex, k) { // the colour mixed with white (k = how much of the colour)
    return '#' + [1, 3, 5].map(function (i) { return ('0' + Math.round(255 - (255 - parseInt(hex.substr(i, 2), 16)) * k).toString(16)).slice(-2); }).join('');
  }
  function faceAt(d, color) {
    if (d === 0) return { bg: '#2f4468', bcolor: '#2f4468', bwidth: 1, rx: 16, tcolor: '#ffffff' };
    if (d === 1) return { bg: tint(color, 0.24), bcolor: color, bwidth: 1, rx: 11 };
    if (d === 2) return { bg: '#ffffff', bcolor: color, bwidth: 1, rx: 8 };
    return { bg: 'transparent', bwidth: 0, rx: 4, under: true }; // only a line under the text, where its branch ends (draw)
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
  // (a long text wraps like a box's: autoWrap = this padding, richtext.js)
  function topicPadX(st) { return st.size >= 16 ? 14 : 10; }
  function topicSize(text, st, content) {
    var m = K.measureText(K.get('topic'), text, st, content), px = topicPadX(st), py = st.size >= 20 ? 10 : st.size >= 16 ? 7 : 5;
    return { w: Math.max(40, Math.ceil(m.tw) + px * 2), h: Math.ceil(m.th) + py * 2 };
  }
  K.define('topic', {
    label: 'トピック', creatable: false, content: { text: TEXT },
    measure: function (text, st, n, content) { return topicSize(text, st, content); },
    autoWrap: topicPadX
  });

  // ---------- reading ----------
  function treeOf(c) { return T.of(c.N, c.gid); }
  function shownIn(N, t) { return function (k) { return !N[t.parent[k]].tfold; }; }
  function mid(n) { return { x: n.x + n.w / 2, y: n.y + n.h / 2 }; }
  function radial(g) { return g.arr !== 'right'; }
  // the direction "away from the root" at topic k, a unit vector (the root itself: to the right)
  function outward(c, t, k) {
    if (!radial(c.g) || k === t.root) return { x: 1, y: 0 };
    var a = mid(c.N[t.root]), b = mid(c.N[k]), d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
  }
  // the middle of the side of n that looks in direction v: {x, y, nx, ny (the side's normal)}; a topic without a frame: on its underline
  function port(n, v) {
    var c = mid(n);
    if (Math.abs(v.x) * n.h >= Math.abs(v.y) * n.w) return { x: v.x >= 0 ? n.x + n.w : n.x, y: n.face && n.face.under ? n.y + n.h : c.y, nx: v.x >= 0 ? 1 : -1, ny: 0 };
    return { x: c.x, y: v.y >= 0 ? n.y + n.h : n.y, nx: 0, ny: v.y >= 0 ? 1 : -1 };
  }
  function short(app, id) {
    var s = VT.Inner.strip(app.model.textOf(id) || '').replace(/\s+/g, ' ').trim();
    return s.length > 14 ? s.slice(0, 13) + '…' : s;
  }

  // ---------- changing the tree ----------
  function node(id, patch) { return { type: 'updateNode', id: id, patch: patch }; }
  // the numbers that put `count` topics at place `at` (0 = first) among the children of `pid`, leaving out the `moving` ones
  function orderOps(N, t, pid, at, count, moving) {
    var sib = (t.kids[pid] || []).filter(function (k) { return !moving || moving.indexOf(k) < 0; }), ops = [], ords = [], i;
    var o = sib.map(function (k) { return N[k].tord; });
    at = Math.max(0, Math.min(at == null ? sib.length : at, sib.length));
    var lo = at > 0 ? o[at - 1] : null, hi = at < sib.length ? o[at] : null, ok = o.every(function (v) { return typeof v === 'number' && isFinite(v); });
    if (ok && (lo === null || hi === null || hi - lo > 1e-6 * count)) {
      for (i = 0; i < count; i++) ords.push(lo === null && hi === null ? i + 1 : lo === null ? hi - count + i : hi === null ? lo + 1 + i : lo + (hi - lo) * (i + 1) / (count + 1));
    } else { // no room between them (or boxes that never had a number): number them all again
      sib.forEach(function (k, j) { ops.push(node(k, { tord: j < at ? j + 1 : j + 1 + count })); });
      for (i = 0; i < count; i++) ords.push(at + 1 + i);
    }
    return { ords: ords, ops: ops };
  }
  // `count` colours for new branches: the ones no branch has yet first
  function freeColors(N, t, count, moving) {
    var used = [], n = MM.COLORS.length, out = [], i;
    for (i = 0; i < n; i++) used.push(0);
    t.kids[t.root].forEach(function (k, j) { if (!moving || moving.indexOf(k) < 0) used[(typeof N[k].tcol === 'number' ? Math.abs(Math.floor(N[k].tcol)) : j) % n]++; });
    for (; out.length < count;) { i = used.indexOf(Math.min.apply(null, used)); used[i]++; out.push(i); }
    return out;
  }
  // the size that goes with a new depth. Only a size this rule gave is changed (the user's own stays), so `n` may become a 'topic' on the way
  function depthOps(app, n, d, asTopic) {
    var ct = app.model.doc.contents[n.contentId];
    if (!ct || !K.can(n, 'textStyle')) return [];
    var size = ct.fsize || null, bold = ct.bold || null, want = textAt(d), ops = [];
    var mine = TEXT_AT.some(function (a) { return a.fsize === size && a.bold === bold; }), change = mine && (size !== want.fsize || bold !== want.bold);
    if (!change && !asTopic) return [];
    var merged = Object.assign({}, ct, change ? want : {}), as = asTopic ? Object.assign({}, n, { type: 'topic' }) : n, sz = K.sizeFor(as, merged);
    if (change) ops.push({ type: 'updateContent', id: n.contentId, patch: { fsize: want.fsize, bold: want.bold } });
    if (sz || asTopic) ops.push(node(n.id, Object.assign(asTopic ? { type: 'topic' } : {}, sz)));
    return ops;
  }

  // Topics `heads` (each with everything below it, maybe of another map) become the children of `pid` from place `at` on.
  function moveOps(c, t, heads, pid, at) {
    var N = c.N, od = orderOps(N, t, pid, at, heads.length, heads), ops = od.ops, d0 = t.depth[pid] + 1;
    var up = heads.filter(function (h) { return d0 === 1 && !(N[h].parent === c.gid && t.parent[h] === t.root); }), cols = up.length ? freeColors(N, t, up.length, heads) : [];
    heads.forEach(function (h, i) {
      var from = N[h].parent === c.gid ? t : T.of(N, N[h].parent), patch = { tparent: pid, tord: od.ords[i] };
      if (up.indexOf(h) >= 0) patch.tcol = cols[up.indexOf(h)];
      ops.push(node(h, patch));
      T.below(from, h).forEach(function (k) {
        if (from !== t) ops.push(node(k, { parentId: c.gid }));
        ops.push.apply(ops, depthOps(c.app, N[k], d0 + from.depth[k] - from.depth[h]));
      });
    });
    if (N[pid].tfold) ops.push(node(pid, { tfold: null })); // what was put there has to be seen
    return ops;
  }

  // a new topic under `pid` at place `at`: {id, ops}
  function newTopic(c, t, pid, at, text) {
    var N = c.N, p = mid(N[pid]), d = t.depth[pid] + 1, od = orderOps(N, t, pid, at, 1);
    var made = topicNode(c.gid, p, d, text);
    Object.assign(made.node, { tparent: pid, tord: od.ords[0] });
    if (d === 1) made.node.tcol = freeColors(N, t, 1)[0];
    return { id: made.node.id, ops: od.ops.concat([{ type: 'addNode', content: made.content, node: made.node }], N[pid].tfold ? [node(pid, { tfold: null })] : []) };
  }
  function topicNode(gid, p, d, text) { // {content, node} of a topic at depth d, centred on p
    var made = K.newNode('topic', p.x, p.y, gid), st = textAt(d);
    if (text != null) made.content.text = text;
    if (st.fsize) made.content.fsize = st.fsize;
    if (st.bold) made.content.bold = true;
    var m = topicSize(made.content.text, VT.Text.styleOf(made.content), made.content);
    Object.assign(made.node, { w: m.w, h: m.h, x: p.x - m.w / 2, y: p.y - m.h / 2 });
    return made;
  }
  function commit(c, ops, select) {
    if (ops.length) c.app.model.apply({ type: 'batch', ops: ops });
    if (select) { c.app.sel.clear(); [].concat(select).forEach(function (id) { c.app.sel.add('node', id); }); }
    c.app.requestRender();
    return true;
  }
  // someone else is in one of these topics or below them: say who, do nothing
  function held(c, t, ids) {
    var all = {}, l;
    ids.forEach(function (id) { T.below(t, id).forEach(function (k) { all[k] = true; }); });
    l = c.app.presence.heldWhere(function (k) { var p = VT.Table.parse(k); return !!all[p ? p.tableId : k]; });
    if (l) c.app.toast(l.name + ' さんがこの枝の中を操作しています');
    return !!l;
  }

  function addAndType(c, made) {
    commit(c, made.ops, made.id);
    c.app.editor.begin(made.id, true, null, { now: true });
    return true;
  }
  MM.addChild = function (c) { return addAndType(c, newTopic(c, treeOf(c), c.id, null)); };
  MM.addSibling = function (c, before) {
    var t = treeOf(c), p = t.parent[c.id];
    return p ? addAndType(c, newTopic(c, t, p, t.kids[p].indexOf(c.id) + (before ? 0 : 1))) : MM.addChild(c);
  };
  // a new topic between c.id and its parent
  MM.addParent = function (c) {
    var t = treeOf(c), p = t.parent[c.id];
    if (!p) { c.app.toast('中心のトピックより上には足せません'); return true; }
    if (held(c, t, [c.id])) return true;
    var made = newTopic(c, t, p, t.kids[p].indexOf(c.id)), d = t.depth[p] + 1, N = c.N;
    if (d === 1) made.ops.push(node(made.id, { tcol: typeof N[c.id].tcol === 'number' ? N[c.id].tcol : freeColors(N, t, 1)[0] })); // the branch keeps its colour
    made.ops.push(node(c.id, { tparent: made.id, tord: 1 }));
    T.below(t, c.id).forEach(function (k) { made.ops.push.apply(made.ops, depthOps(c.app, N[k], t.depth[k] + 1)); });
    return addAndType(c, made);
  };
  // c.id goes, its children take its place
  MM.removeOnly = function (c) {
    var t = treeOf(c), p = t.parent[c.id], ks = t.kids[c.id], N = c.N;
    if (!p) { c.app.toast('中心のトピックは消せません'); return true; }
    if (held(c, t, [c.id])) return true;
    var next = ks[0] || removal(c, [c.id]).next;
    var ops = ks.length ? moveOps(c, t, ks, p, t.kids[p].indexOf(c.id) + 1) : [];
    if (N[c.id].tcol != null && p === t.root && ks.length) ops.push(node(ks[0], { tcol: N[c.id].tcol }));
    return commit(c, ops.concat([{ type: 'removeNode', id: c.id }]), next);
  };
  function moveTo(c, t, pid, at) {
    if (held(c, t, [c.id])) return true;
    return commit(c, moveOps(c, t, [c.id], pid, at));
  }

  MM.setArrangement = function (c, arr) {
    if ((radial(c.g) ? 'radial' : 'right') === arr || c.app.deniedByLock(c.gid)) return;
    commit(c, [node(c.gid, { arr: arr })]);
  };

  // ---------- folding ----------
  function foldable(t) { return t.ids.filter(function (k) { return k !== t.root && t.kids[k].length; }); }
  MM.fold = function (c, ids, on) { // on: true / false / undefined = the other way round (of the first one)
    var N = c.N, t = treeOf(c), can = foldable(t), ops;
    ids = ids.filter(function (k) { return can.indexOf(k) >= 0; });
    if (!ids.length) return;
    if (on === undefined) on = !N[ids[0]].tfold;
    ops = ids.filter(function (k) { return !!N[k].tfold !== on; }).map(function (k) { return node(k, { tfold: on || null }); });
    commit(c, ops);
  };
  MM.foldAll = function (c) { // everything is folded -> all open, else fold all
    var all = foldable(treeOf(c));
    MM.fold(c, all, all.some(function (k) { return !c.N[k].tfold; }));
  };
  MM.foldBelow = function (c, levels) { // below c.id, `levels` levels stay open (null = all)
    var t = treeOf(c), can = foldable(t), N = c.N, d0 = t.depth[c.id], ops = [];
    T.below(t, c.id).forEach(function (k) {
      var on = levels !== null && t.depth[k] - d0 >= levels;
      if (can.indexOf(k) >= 0 && !!N[k].tfold !== on) ops.push(node(k, { tfold: on || null }));
    });
    commit(c, ops);
  };

  // ---------- keys ----------
  var GO = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
  var VEC = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 } };
  // of `ids`, the nearest one seen from topic `from` in direction `way` (strict: not further aside than ahead)
  function towards(N, from, ids, way, strict) {
    var a = mid(N[from]), v = VEC[way], best = null, bd = Infinity;
    ids.forEach(function (k) {
      if (k === from) return;
      var b = mid(N[k]), dx = b.x - a.x, dy = b.y - a.y, ahead = dx * v.x + dy * v.y, aside = Math.abs(dx * v.y) + Math.abs(dy * v.x);
      if (ahead <= 1 || (strict && aside > ahead * 1.3)) return;
      var d = ahead + aside * 2;
      if (d < bd) { bd = d; best = k; }
    });
    return best;
  }
  var lastKid = {}; // topic -> the child that was selected last (→ goes back to it)
  function family(N, t, id) {
    var p = t.parent[id], sib = p ? t.kids[p] : [], at = sib.indexOf(id);
    return (p ? [p, sib[at - 1], sib[at + 1]] : []).concat(t.kids[id].filter(shownIn(N, t))).filter(Boolean);
  }
  // Where an arrow leads. 右向きツリー: → child, ← parent, ↑↓ siblings (at the end: the next branch at the same depth).
  // 放射状: the member of the family (parent, children, neighbours) seen in that direction, else the nearest topic there.
  MM.neighbour = function (c, t, way) {
    var N = c.N, id = c.id, p = t.parent[id], vis = t.ids.filter(function (k) { return !N[k].hidden; });
    if (radial(c.g)) {
      var fam = family(N, t, id);
      return towards(N, id, fam, way, true) || towards(N, id, vis, way, true) || towards(N, id, fam, way, false);
    }
    if (way === 'left') return p;
    var kids = t.kids[id].filter(shownIn(N, t));
    if (way === 'right') return kids.indexOf(lastKid[id]) >= 0 ? lastKid[id] : kids[0] || null;
    var row = vis.filter(function (k) { return t.depth[k] === t.depth[id]; }); // ids are in reading order: siblings first, then the next branch
    return row[row.indexOf(id) + (way === 'up' ? -1 : 1)] || null;
  };
  function opens(c, t, way) { // does the arrow point at the hidden children of a folded topic?
    var n = c.N[c.id], o, v = VEC[way];
    if (!n.tfold || !t.kids[c.id].length) return false;
    o = outward(c, t, c.id);
    return o.x * v.x + o.y * v.y > 0.7;
  }
  // Alt + arrow: change places with the sibling in that direction; towards the parent = one level up (after the parent),
  // away from it = one level down (into the sibling before)
  function rearrange(c, t, way) {
    var N = c.N, id = c.id, p = t.parent[id], v = VEC[way], o, dot, sib, at, to;
    if (!p) return;
    sib = t.kids[p]; at = sib.indexOf(id); o = outward(c, t, id); dot = o.x * v.x + o.y * v.y;
    if (Math.abs(dot) < 0.72) { // along the row of siblings
      if (radial(c.g)) to = towards(N, id, [sib[at - 1], sib[at + 1]].concat(sib.length > 2 && p === t.root ? [sib[at ? 0 : sib.length - 1]] : []).filter(Boolean), way, false);
      else to = sib[at + (way === 'up' ? -1 : 1)];
      if (to) moveTo(c, t, p, sib.indexOf(to));
    } else if (dot < 0) {
      if (p !== t.root) moveTo(c, t, t.parent[p], t.kids[t.parent[p]].indexOf(p) + 1);
    } else if (at > 0) moveTo(c, t, sib[at - 1], null);
  }

  function key(c, e) {
    var app = c.app, mod = e.ctrlKey || e.metaKey, way = GO[e.key], t;
    function did() { e.preventDefault(); return true; }
    if (mod && (e.code === 'Slash' || e.key === '/')) { if (e.altKey) MM.foldAll(c); else MM.fold(c, c.ids); return did(); }
    if (way && e.shiftKey && !mod && !e.altKey) { extend(c, way); return did(); }
    if (!c.id) return false;
    if (mod && e.key === 'Enter' && !e.shiftKey) { did(); return MM.addParent(c); }
    if (mod && e.key === 'Delete') { did(); return MM.removeOnly(c); }
    if (mod) return false;
    if (way) {
      t = treeOf(c);
      if (e.altKey) rearrange(c, t, way);
      else if (opens(c, t, way)) MM.fold(c, [c.id], false);
      else go(c, t, MM.neighbour(c, t, way));
      return did();
    }
    if (e.altKey) return false;
    if (e.key === 'Tab') { did(); return e.shiftKey ? MM.addSibling(c) : MM.addChild(c); }
    if (e.key === 'Insert') { did(); return MM.addChild(c); }
    if (e.key === 'Enter') { did(); return MM.addSibling(c, e.shiftKey); }
    return false;
  }
  function go(c, t, to) {
    if (!to) return;
    if (t.parent[c.id] === to) lastKid[to] = c.id;
    c.app.sel.only('node', to);
    c.app.requestRender();
  }
  // Shift + arrow: the next topic joins the selection
  var tip = null; // the topic the selection was grown to last
  function extend(c, way) {
    var t = treeOf(c), at = c.ids.indexOf(tip) >= 0 ? tip : c.ids[c.ids.length - 1], to = MM.neighbour(c.app.groupKinds.ctx(c.gid, at), t, way);
    if (!to) return;
    tip = to;
    c.app.sel.add('node', to);
    c.app.requestRender();
  }
  function editKey(c, e, ed) {
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return false;
    e.preventDefault();
    ed.commit();
    c.app.history.mark();
    c = c.app.groupKinds.ctx(c.gid, c.id);
    if (e.shiftKey) MM.addSibling(c); else MM.addChild(c);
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
    if (held(c, t, ids.filter(function (x) { return x !== t.root; }))) return { ids: [], keep: ids, why: null, next: ids[0] };
    return out;
  }

  // ---------- arranging ----------
  var MARKS = 26;
  var last = {}; // gid -> {sig, a}: the arrangement is worked out again only when the tree or a size changed
  function arrange(N, gid, items) {
    var t = T.of(N, gid), g = N[gid], sz = {}, pos = {}, shown = shownIn(N, t), color = colorsOf(N, t), id;
    items.forEach(function (it) { sz[it.id] = it; });
    function size(k) { return sz[k]; }
    var sig = JSON.stringify([radial(g), t.ids.map(function (k) { return [k, t.parent[k], sz[k].w, sz[k].h, !!N[k].tfold]; })]), a = last[gid] && last[gid].sig === sig ? last[gid].a : null;
    if (!a) { a = radial(g) ? T.radial(t, size, shown) : T.right(t, size, shown); last[gid] = { sig: sig, a: a }; }
    var x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (id in a) {
      x1 = Math.min(x1, a[id].x); y1 = Math.min(y1, a[id].y);
      x2 = Math.max(x2, a[id].x + sz[id].w); y2 = Math.max(y2, a[id].y + sz[id].h);
    }
    if (radial(g)) { x1 -= MARKS; y1 -= MARKS; x2 += MARKS; y2 += MARKS; } else { x2 += MARKS; y2 += MARKS / 2; } // room for the ＋ buttons inside the outline, off the title
    t.ids.forEach(function (k) {
      var by = a[k] ? null : T.foldedAbove(N, t, k), at = a[by || k];
      if (by) { at = { x: at.x + (sz[by].w - sz[k].w) / 2, y: at.y + (sz[by].h - sz[k].h) / 2 }; N[k].hidden = by; }
      pos[k] = { x: at.x - x1, y: at.y - y1 };
      if (!N[k].type || N[k].type === 'text' || N[k].type === 'topic') N[k].face = faceAt(t.depth[k], color[t.main[k]]); // a memo, a picture ... keeps its own look
      N[k].mm = { dx: at.x - a[t.root].x, dy: at.y - a[t.root].y, depth: t.depth[k], color: color[t.main[k]] || '#2f4468', below: t.kids[k].length ? T.below(t, k).length - 1 : 0, root: t.root, parent: t.parent[k] };
    });
    return { pos: pos, w: x2 - x1, h: y2 - y1, ax: -x1, ay: -y1 };
  }

  // ---------- drawing ----------
  var WIDTH = [0, 4, 2.5, 1.5];
  // from the parent's side that looks at the child (the root: the point of its edge) into the child's side that looks at the parent
  function branchPath(c, t, pid, kid) { // kid: a topic, or a place {x, y, w, h} (where a dragged one would land)
    var p = c.N[pid], pc = mid(p), kc = mid(kid), v = { x: kc.x - pc.x, y: kc.y - pc.y }, a, b, o, far, reach;
    if (pid === t.root && radial(c.g)) {
      a = VT.Geo.clipToBox(p, kc); far = Math.hypot(v.x, v.y) || 1;
      a.nx = v.x / far; a.ny = v.y / far;
    } else {
      a = port(p, outward(c, t, pid));
      far = (kc.x - a.x) * a.nx + (kc.y - a.y) * a.ny;
      if (far <= 0 || (radial(c.g) && Math.abs((kc.x - a.x) * a.ny + (kc.y - a.y) * a.nx) > far * 1.6)) a = port(p, v); // the child is not on that side, or far aside (a wide fan)
    }
    if (!radial(c.g)) b = port(kid, { x: -1, y: 0 });
    else { // straight into the side that faces the parent; when the child lies too far aside for that, into the side that is nearest
      o = pid === t.root ? v : { x: a.nx, y: a.ny };
      b = port(kid, { x: -o.x, y: -o.y });
      if ((b.x - a.x) * -b.nx + (b.y - a.y) * -b.ny < 12) b = port(kid, { x: a.x - kc.x, y: a.y - kc.y });
    }
    reach = Math.max(8, Math.min(60, Math.hypot(b.x - a.x, b.y - a.y) * 0.4));
    far = (b.x - a.x) * a.nx + (b.y - a.y) * a.ny;
    if (a.nx * b.nx + a.ny * b.ny < -0.99) reach = Math.max(4, Math.min(reach, far * 0.6)); // facing sides: never past the gap between them
    return 'M' + a.x + ',' + a.y + ' C' + (a.x + a.nx * reach) + ',' + (a.y + a.ny * reach) + ' ' + (b.x + b.nx * reach) + ',' + (b.y + b.ny * reach) + ' ' + b.x + ',' + b.y;
  }
  function draw(view, layer, c, ui) {
    var t = treeOf(c), N = c.N, sel = ui.selection.nodes, seen = {}, els = layer._mm || (layer._mm = {}), path = {}, k, x;
    function el(key, tag, cls, attrs) {
      var e = els[key] || (els[key] = view.el(tag, { 'class': cls }, layer));
      seen[key] = true;
      for (var a in attrs) if (e.getAttribute(a) !== String(attrs[a])) e.setAttribute(a, attrs[a]);
      return e;
    }
    if (!t) return;
    var hand = ui.gkDrag && ui.gkDrag.from === c.gid ? ui.gkDrag.ids : null; // dragged: the old branch is drawn pale to the old place (mindmapdrag.js)
    var picked = t.ids.filter(function (id) { return sel[id]; });
    picked.forEach(function (id) { for (x = id; x; x = t.parent[x]) path[x] = true; }); // the way to the root is drawn stronger
    t.ids.forEach(function (id) {
      var n = N[id], d = Math.min(t.depth[id], 3), p = t.parent[id];
      if (n.hidden) return;
      if (p && !(hand && hand.indexOf(id) >= 0 && hand.indexOf(p) < 0)) el('b' + id, 'path', 'mm-branch', { d: branchPath(c, t, p, n), stroke: n.mm.color, 'stroke-width': WIDTH[d] + (path[id] ? 2 : 0), 'data-topic': id, 'data-parent': p, 'data-members': p + ' ' + id, 'class': 'mm-branch' + (path[id] ? ' on' : '') });
      if (n.face && n.face.under) el('u' + id, 'path', 'mm-under', { 'data-members': id, d: 'M' + n.x + ',' + (n.y + n.h) + ' H' + (n.x + n.w), stroke: n.mm.color, 'stroke-width': WIDTH[3] + (path[id] ? 1 : 0) });
      if (p && sel[p]) el('k' + id, 'rect', 'mm-kid', { x: n.x - 3, y: n.y - 3, width: n.w + 6, height: n.h + 6, rx: 10, stroke: n.mm.color });
    });
    if (MM.drawDrag) MM.drawDrag(el, c, t, ui, branchPath); // mindmapdrag.js
    for (k in els) if (!seen[k]) { layer.removeChild(els[k]); delete els[k]; }
  }
  // the fold mark where the branches of a topic start, and the two ＋ buttons of the selected one: in the topic's own element
  K.addDecorator(function (view, g, n, model, ui, cam) {
    var on = n.mm && !n.hidden, box = g._mmBox, N = model.doc.nodes, c, t, o, p, parts = [];
    if (on) {
      c = { N: N, g: N[n.parent], gid: n.parent }; t = { root: n.mm.root };
      o = port({ x: 0, y: 0, w: n.w, h: n.h, face: n.face }, outward(c, t, n.id));
      if (n.mm.below && n.mm.depth) parts.push({ act: 'fold', cls: 'mm-fold' + (n.tfold ? ' folded' : ''), x: o.x + o.nx * 11, y: o.y + o.ny * 11, text: n.tfold ? String(n.mm.below) : '−',
        tip: n.tfold ? 'たたんである ' + n.mm.below + ' 個のトピックを開く（Ctrl+/）' : 'この下をたたむ（Ctrl+/）' });
      var one = ui.selection.nodes[n.id] && Object.keys(ui.selection.nodes).length === 1 && ui.editingId !== n.id && !(VT.app.interaction && VT.app.interaction.mode);
      if (one) {
        p = n.mm.below && n.mm.depth ? 30 : 18;
        parts.push({ act: 'child', cls: 'mm-add', x: o.x + o.nx * p, y: o.y + o.ny * p, text: '＋', tip: '子のトピックを足す（Tab）' });
        if (n.mm.depth) { // at the side of the branch, on the side its own line does not come from
          var up = mid(N[n.mm.parent]), me = mid(n), flat = o.nx !== 0, s = (flat ? up.y - me.y : up.x - me.x) > 1 ? -1 : 1;
          parts.push({ act: 'sibling', cls: 'mm-add', x: flat ? n.w / 2 : s > 0 ? n.w + 18 : -18, y: flat ? (s > 0 ? n.h + 18 : -18) : n.h / 2, text: '＋', tip: '兄弟のトピックを足す（Enter）' });
        }
      }
    }
    if (!parts.length) { if (box) { g.removeChild(box); g._mmBox = null; } return; }
    if (!box) box = g._mmBox = view.el('g', { 'class': 'mm-marks' }, g);
    if (g.lastChild !== box) g.appendChild(box);
    while (box.childNodes.length > parts.length) box.removeChild(box.lastChild);
    parts.forEach(function (q, i) {
      var b = box.childNodes[i];
      if (!b) {
        b = view.el('g', {}, box);
        view.el('rect', { height: 16, y: -8, rx: 8 }, b);
        view.el('text', { 'text-anchor': 'middle', y: 4 }, b);
        view.el('title', null, b);
      }
      var w = Math.max(16, q.text.length * 7 + 8);
      b.setAttribute('class', 'gk-act ' + q.cls);
      b.setAttribute('data-act', q.act); b.setAttribute('data-node-id', n.id);
      b.setAttribute('transform', 'translate(' + q.x + ',' + q.y + ')');
      b.style.setProperty('--c', n.mm.color);
      b.childNodes[0].setAttribute('width', w); b.childNodes[0].setAttribute('x', -w / 2);
      if (b.childNodes[1].textContent !== q.text) b.childNodes[1].textContent = q.text;
      if (b.childNodes[2].textContent !== q.tip) b.childNodes[2].textContent = q.tip;
    });
    void cam;
  });
  VT.injectCss('mindmap-css',
    '.mm-branch,.mm-under{fill:none;stroke-linecap:round;pointer-events:none}' +
    '.mm-kid{fill:none;stroke-width:3;stroke-opacity:.35;pointer-events:none}' +
    '.group[data-gkind=mindmap] .group-outline{stroke-opacity:.4}' +
    '.gk-act{cursor:pointer}.gk-act text{font-size:11px;font-weight:700;pointer-events:none;user-select:none}' +
    '.mm-fold rect{fill:#fff;stroke:var(--c);stroke-width:1.4}.mm-fold text{fill:var(--c)}' +
    '.mm-fold:not(.folded){opacity:0}.node:hover .mm-fold,.node.selected .mm-fold,.mm-fold:hover{opacity:1}' +
    '.mm-fold.folded rect{fill:var(--c)}.mm-fold.folded text{fill:#fff}' +
    '.mm-add rect{fill:#fff;stroke:#2b7de9;stroke-width:1.2;stroke-dasharray:3 2}.mm-add text{fill:#2b7de9}.mm-add:hover rect{fill:#dbe9fd}');

  // ---------- the kind ----------
  VT.GroupKinds.define('mindmap', {
    label: 'マインドマップ',
    tip: 'マインドマップを置く（押してから、中心を置きたい所をクリック。Tab で子、Enter で兄弟）',
    glyph: function (s, el) {
      [['#2b7de9', 'M14,10 C18,10 18,4 22,4'], ['#30a46c', 'M14,10 C18,10 18,16 22,16'], ['#e5484d', 'M14,10 C10,10 10,4 6,4'], ['#f08c00', 'M14,10 C10,10 10,16 6,16']]
        .forEach(function (b) { el('path', { d: b[1], fill: 'none', stroke: b[0], 'stroke-width': 1.6, 'stroke-linecap': 'round' }, s); });
      el('rect', { x: 9.5, y: 6.5, width: 9, height: 7, rx: 3, fill: '#2f4468' }, s);
    },
    // a map with its root topic, the root being typed into
    create: function (app, wp) {
      var gid = VT.newId('g'), cid = VT.newId('c'), made = topicNode(gid, wp, 0, ROOT_TEXT);
      made.node.tord = 1;
      app.model.apply({ type: 'batch', ops: [
        { type: 'addContent', content: { id: cid, text: 'マインドマップ' } },
        { type: 'addNode', node: { id: gid, type: 'group', gkind: 'mindmap', arr: 'radial', troot: made.node.id, parentId: app.groupAt(wp), contentId: cid, x: wp.x, y: wp.y, w: made.node.w, h: made.node.h } },
        { type: 'addNode', content: made.content, node: made.node }
      ] });
      app.sel.only('node', made.node.id);
      app.editor.begin(made.node.id, true, null, { now: true });
      return gid;
    },
    arrange: arrange,
    arrangeName: function (g) { return radial(g) ? '放射状' : '右向きツリー'; },
    draw: draw,
    key: key,
    editKey: editKey,
    typeToEdit: true,
    press: function (c, act) {
      if (act === 'fold') MM.fold(c, [c.id]);
      else if (act === 'child') MM.addChild(c);
      else if (act === 'sibling') MM.addSibling(c);
    },
    removal: removal,
    newLine: function () { return { style: 'dashed', width: 1 }; }, // a relation: thin, dashed, with an arrowhead, in no branch's colour
    bar: function (c) {
      function to(arr) { return function () { MM.setArrangement(c.app.groupKinds.ctx(c.gid), arr); }; }
      return [
        { key: 'mm-radial', label: '放射状', title: '主枝を中心のまわりに広げる', on: radial(c.g), act: to('radial') },
        { key: 'mm-right', label: '右向きツリー', title: '中心を左端に置き、子を全部右へ並べる', on: !radial(c.g), act: to('right') }
      ];
    }
  });

  MM.ops = { tree: treeOf, move: moveOps, depth: depthOps, text: textAt, isAuto: function (ct) { return TEXT_AT.some(function (a) { return a.fsize === (ct.fsize || null) && a.bold === (ct.bold || null); }); },
    topic: topicNode, order: orderOps, colors: freeColors, node: node, commit: commit, held: held, outward: outward, port: port, branch: branchPath, short: short, mid: mid, radial: radial };
  return MM;
})();
