// マインドマップ: dragging topics about, out of a map and into one (the hooks grab / over / drop / enter / leave / add of
// groupkinds.js). What the user sees: docs/mindmap-scenario.md sections 5 and 6; the tree and its operations: mindmap.js.
//
// While topics are dragged the map stays as it was (their places are kept free); the place under the pointer is a plan
//   {pid, at (place among the children of pid without the dragged ones), ghost {x, y, w, h}, color, label, same}
// worked out again on every move of the pointer, drawn by drawDrag, carried out by drop.
(function () {
  var MM = VT.Mindmap, O = MM.ops, K = VT.Kinds, T = VT.Tree;

  function heads(c, t, ids) { // the dragged topics that are not below another dragged one, in reading order
    var on = {};
    ids.forEach(function (id) { on[id] = true; });
    return t.ids.filter(function (id) {
      if (!on[id]) return false;
      for (var p = t.parent[id]; p; p = t.parent[p]) if (on[p]) return false;
      return true;
    });
  }
  // a dragged topic takes its branch along; the centre takes the whole map
  function grab(c, ids) {
    var t = O.tree(c), all = {}, who;
    if (ids.indexOf(t.root) >= 0) return { ids: [c.gid] };
    ids.forEach(function (id) { T.below(t, id).forEach(function (k) { all[k] = true; }); });
    who = c.app.presence.heldWhere(function (k) { var p = VT.Table.parse(k); return !!all[p ? p.tableId : k]; });
    return who ? { ids: [], why: who.name + ' さんがこの枝の中を操作しています' } : { ids: Object.keys(all) };
  }

  function gapTo(n, p) { return Math.hypot(Math.max(n.x - p.x, 0, p.x - n.x - n.w), Math.max(n.y - p.y, 0, p.y - n.y - n.h)); }
  function turn(a) { a = a % (2 * Math.PI); return a < 0 ? a + 2 * Math.PI : a; }
  // where a point stands in the order of the children of pid: y in a tree; the angle, clockwise, around the centre
  function place(c, t, pid) {
    if (!O.radial(c.g)) return function (p) { return p.y; };
    var o = O.mid(c.N[t.root]), angle = function (p) { return turn(Math.atan2(p.x - o.x, o.y - p.y)); };
    if (pid === t.root) return angle;
    var a0 = angle(O.mid(c.N[pid]));
    return function (p) { return turn(angle(p) - a0 + Math.PI); };
  }

  // c: the map under the pointer; ids: what is dragged (topics of it, or boxes from elsewhere); wp: the pointer
  function over(c, ids, wp) {
    var N = c.N, t = O.tree(c), moving = {}, best = null, bd = Infinity, pid, at;
    if (!t) return null;
    ids.forEach(function (id) { moving[id] = true; });
    // over the place it came from, or that of something below it: nothing would change
    var r = N[t.root], own = heads(c, t, ids);
    if (own.length && t.ids.some(function (k) { var m = N[k].mm; return moving[k] && !N[k].hidden && gapTo({ x: r.x + m.dx, y: r.y + m.dy, w: N[k].w, h: N[k].h }, wp) === 0; })) return { pid: t.parent[own[0]], at: t.kids[t.parent[own[0]]].indexOf(own[0]), same: true };
    t.ids.forEach(function (k) {
      if (moving[k] || N[k].hidden) return;
      var d = gapTo(N[k], wp);
      if (d < bd) { bd = d; best = k; }
    });
    if (!best) return null;
    if (bd === 0) pid = best;
    else if (best === t.root) { pid = best; at = -1; }
    else {
      var n = N[best], m = O.mid(n), o = O.outward(c, t, best);
      var along = (wp.x - m.x) * o.x + (wp.y - m.y) * o.y, edge = Math.abs(o.x) * n.w / 2 + Math.abs(o.y) * n.h / 2;
      pid = along > edge ? best : t.parent[best];
      at = -1;
    }
    var sib = t.kids[pid].filter(function (k) { return !moving[k]; });
    if (at === -1 && !N[pid].tfold) {
      var f = place(c, t, pid), v = f(wp);
      at = sib.filter(function (k) { return f(O.mid(N[k])) < v; }).length;
    } else at = sib.length;
    var first = own[0];
    var plan = { pid: pid, at: at, label: '〈' + O.short(c.app, pid) + '〉の ' + (at + 1) + ' 番目' };
    // dropped where it already is: nothing changes
    plan.same = own.length === 1 && t.parent[first] === pid && t.kids[pid].indexOf(first) === at;
    plan.color = pid !== t.root ? N[pid].mm.color : first && t.parent[first] === t.root ? N[first].mm.color : MM.COLORS[O.colors(N, t, 1, ids)[0]];
    if (ids.length) plan.ghost = ghost(c, t, pid, at, sib, N[first || ids[0]]); // (nothing is dragged: a new box, see add)
    return plan;
  }
  // the empty box shown where it would go
  function ghost(c, t, pid, at, sib, like) {
    var N = c.N, p = N[pid], w = Math.min(160, like.w), h = Math.min(40, like.h), a = N[sib[at - 1]], b = N[sib[at]], x, y;
    if (N[pid].tfold) a = b = null;
    if (!O.radial(c.g)) {
      x = a || b ? (a || b).x : p.x + p.w + (pid === t.root ? T.GAP_X_ROOT : T.GAP_X);
      if (a && b) { h = 10; y = (a.y + a.h + b.y - h) / 2; } else y = a ? a.y + a.h + T.GAP : b ? b.y - T.GAP - h : p.y + (p.h - h) / 2;
      return { x: x, y: y, w: w, h: h };
    }
    var o = O.mid(N[t.root]), polar = function (n) { var m = O.mid(n), dx = m.x - o.x, dy = m.y - o.y; return { r: Math.hypot(dx, dy), a: Math.atan2(dx, -dy), n: n }; };
    var qa = a && polar(a), qb = b && polar(b), r, ang;
    function step(q) { var s = Math.abs(Math.sin(q.a)), k = Math.abs(Math.cos(q.a)); return ((q.n.w + w) / 2 * k + (q.n.h + h) / 2 * s + T.GAP) / Math.max(40, q.r); }
    if (qa && qb) { h = 14; w = Math.min(w, 60); r = (qa.r + qb.r) / 2; ang = qa.a + turn(qb.a - qa.a) / 2; }
    else if (qa) { r = qa.r; ang = qa.a + step(qa); }
    else if (qb) { r = qb.r; ang = qb.a - step(qb); }
    else if (pid === t.root) { r = p.w / 2 + T.GAP_X_ROOT + w / 2; ang = Math.PI / 2; }
    else { var q = polar(p), s = Math.abs(Math.sin(q.a)), k = Math.abs(Math.cos(q.a)); ang = q.a; r = q.r + (p.w + w) / 2 * s + (p.h + h) / 2 * k + T.GAP_X * 0.8; }
    return { x: o.x + Math.sin(ang) * r - w / 2, y: o.y - Math.cos(ang) * r - h / 2, w: w, h: h };
  }

  // the operations of a drop: topics of any map move with their branches, other boxes become topics (enter)
  function drop(c, ids, plan) {
    var N = c.N, t = O.tree(c), topics = [], others = [], seen = {};
    if (plan.same) return [];
    ids.forEach(function (id) {
      var p = N[id] && N[id].parent, a = p && VT.GroupKinds.of(N[p]);
      if (!a || a.name !== 'mindmap') { others.push(id); return; }
      if (!seen[p]) { seen[p] = true; topics = topics.concat(heads(c, T.of(N, p), ids.filter(function (i) { return N[i].parent === p; }))); }
    });
    var ops = topics.length ? O.move(c, t, topics, plan.pid, plan.at) : [];
    return others.length ? ops.concat(enter(c, t, others, plan.pid, plan.at)) : ops;
  }

  // Boxes from elsewhere become topics. Plain lines among them (no kind, no label) say who is whose child; they go, the branch is there instead.
  function enter(c, t, ids, pid, at) {
    var N = c.N, E = c.app.model.doc.edges, on = {}, parent = {}, kids = {}, ops = [], base = t.depth[pid] + 1;
    ids.forEach(function (id) { on[id] = true; kids[id] = []; });
    function under(x, top) { for (; x; x = parent[x]) if (x === top) return true; return false; }
    Object.keys(E).sort().forEach(function (eid) {
      var e = E[eid], a = e.from.nodeId, b = e.to.nodeId;
      if (!on[a] || !on[b] || a === b || (e.type && e.type !== VT.EdgeKinds.BASE) || e.label || e.style || e.dir === 'both') return;
      if (e.dir === 'backward') { var x = a; a = b; b = x; }
      if (parent[b] || under(a, b)) return;
      parent[b] = a; kids[a].push(b);
      ops.push({ type: 'removeEdge', id: eid });
    });
    function byPlace(a, b) { return N[a].y - N[b].y || N[a].x - N[b].x; }
    var tops = ids.filter(function (id) { return !parent[id]; }).sort(byPlace);
    var od = O.order(N, t, pid, at, tops.length), cols = base === 1 ? O.colors(N, t, tops.length) : [];
    ops = ops.concat(od.ops);
    (function walk(list, p, d) {
      list.forEach(function (id, i) {
        var patch = { parentId: c.gid, tparent: p, tord: d === base ? od.ords[i] : i + 1 };
        if (d === 1) patch.tcol = cols[i];
        ops.push(O.node(id, patch));
        ops.push.apply(ops, O.depth(c.app, N[id], d, N[id].type === 'text' || !N[id].type));
        walk(kids[id].sort(byPlace), id, d + 1);
      });
    })(tops, pid, base);
    if (N[pid].tfold) ops.push(O.node(pid, { tfold: null }));
    return ops;
  }

  // Topics leave for the group `target` (or the sheet): ordinary boxes again, parent and child joined by ordinary lines.
  function leave(c, ids, target) {
    var N = c.N, t = O.tree(c), ops = [], on = {};
    ids.forEach(function (id) { on[id] = true; });
    ids.forEach(function (id) {
      var n = N[id], patch = { x: n.x, y: n.y, parentId: target, tparent: null, tord: null, tfold: null, tcol: null }, ct = c.app.model.doc.contents[n.contentId], as, sz, text = null;
      if (ct && K.can(n, 'textStyle') && O.isAuto(ct) && (ct.fsize || ct.bold)) text = { fsize: null, bold: null };
      if (n.type === 'topic') patch.type = 'text';
      as = Object.assign({}, n, patch.type ? { type: 'text' } : {});
      sz = text || patch.type ? K.sizeFor(as, Object.assign({}, ct, text || {})) : null;
      ops.push(O.node(id, Object.assign(patch, sz)));
      if (text) ops.push({ type: 'updateContent', id: n.contentId, patch: text });
      if (t.parent[id] && on[t.parent[id]]) ops.push({ type: 'addEdge', edge: { id: VT.newId('e'), from: { nodeId: t.parent[id], anchor: 'auto' }, to: { nodeId: id, anchor: 'auto' }, label: '', dir: 'none' } });
    });
    // what was folded away has no places of its own: such a branch is spread out to the right of its head
    heads(c, t, ids).forEach(function (h) {
      if (!T.below(t, h).some(function (k) { return N[k].tfold; })) return;
      var sub = { root: h, kids: t.kids, depth: {} }, at, o = { x: N[h].sx, y: N[h].sy };
      T.below(t, h).forEach(function (k) { sub.depth[k] = t.depth[k] - t.depth[h]; });
      at = T.right(sub, function (k) { return { w: N[k].w + 12, h: N[k].h + 12 }; }, function () { return true; });
      T.below(t, h).forEach(function (k) { if (k !== h) ops.push(O.node(k, { x: o.x + at[k].x - at[h].x, y: o.y + at[k].y - at[h].y })); });
    });
    return ops;
  }

  // A box about to be made at wp inside the map (`made` {content, node}): it becomes a topic there. from: the topic it was pulled out of.
  function add(c, made, wp, from) {
    var t = O.tree(c), N = c.N, plan = from ? { pid: from, at: t.kids[from].length } : over(c, [], wp), d, od, topic;
    if (!plan) return [];
    d = t.depth[plan.pid] + 1; od = O.order(N, t, plan.pid, plan.at, 1);
    if (!made.node.type || made.node.type === 'text') {
      topic = O.topic(c.gid, wp, d);
      topic.content.id = made.content.id; topic.node.id = made.node.id; topic.node.contentId = made.content.id;
      made.content = topic.content; made.node = topic.node;
    }
    Object.assign(made.node, { tparent: plan.pid, tord: od.ords[0] });
    if (d === 1) made.node.tcol = O.colors(N, t, 1)[0];
    return od.ops.concat(N[plan.pid].tfold ? [O.node(plan.pid, { tfold: null })] : []);
  }

  // what is drawn while something is dragged over the map; el(key, tag, class, attrs): see draw in mindmap.js
  MM.drawDrag = function (el, c, t, ui, branch) {
    var d = ui.gkDrag, N = c.N, r = N[t.root];
    if (!d) return;
    if (d.from === c.gid) heads(c, t, d.ids).forEach(function (h) { // where it came from
      var m = N[h].mm, was = { x: r.x + m.dx, y: r.y + m.dy, w: N[h].w, h: N[h].h, face: N[h].face };
      el('was' + h, 'path', 'mm-was', { d: branch(c, t, t.parent[h], was), stroke: m.color });
      el('wasbox' + h, 'rect', 'mm-was', { x: was.x, y: was.y, width: was.w, height: was.h, rx: 8, stroke: m.color });
    });
    var p = d.gid === c.gid && d.plan, n = p && N[p.pid], g = p && p.ghost, tx;
    if (!p || p.same || !n || !n.mm) return;
    el('into', 'rect', 'mm-into', { x: n.x - 4, y: n.y - 4, width: n.w + 8, height: n.h + 8, rx: 12, stroke: p.color });
    el('toline', 'path', 'mm-to', { d: branch(c, t, p.pid, g), stroke: p.color });
    el('tobox', 'rect', 'mm-to', { x: g.x, y: g.y, width: g.w, height: g.h, rx: 6, stroke: p.color });
    tx = el('toname', 'text', 'mm-toname', { x: n.x + n.w / 2, y: n.y - 10, 'text-anchor': 'middle' });
    if (tx.textContent !== p.label) tx.textContent = p.label;
  };
  VT.injectCss('mindmapdrag-css',
    '.mm-was{fill:none;stroke-width:1.5;stroke-opacity:.3;stroke-dasharray:2 4;pointer-events:none}' +
    '.mm-into{fill:none;stroke-width:3.5;pointer-events:none}.mm-to{fill:none;stroke-width:2.2;stroke-dasharray:5 4;pointer-events:none}rect.mm-to{fill:#fff;fill-opacity:.7}' +
    '.mm-toname{font:700 12px system-ui,sans-serif;fill:#1f2d3d;stroke:#fff;stroke-width:4px;paint-order:stroke;pointer-events:none}' +
    '.node.gk-dragged{opacity:.65}');

  MM.leave = leave;
  K.extend('mindmap', { grab: grab, over: over, drop: drop, leave: leave, add: add });
})();
