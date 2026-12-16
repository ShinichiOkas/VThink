// Layout rules (stage 4, spec 2.2): pure functions, no DOM, no randomness.
//
// Positions in a non-free layout are DERIVED: only the layout kind + params are stored in
// the sheet (a group's `layout` attribute), every client runs this same function over the
// same data and gets the same boxes. All ordering is by id (or by the nodes' own free x/y,
// which are synced too), never by object key order.
//
//   VT.Layout.compute(spec, items, edges) -> { pos: {id: {x, y}}, w, h, role: {id: 'center'|'root'} }
//     spec   {kind:'radial', centerNodeId} | {kind:'tree', rootNodeId, direction:'right'|'down'}
//            | {kind:'grid', cols}
//     items  [{id, w, h, x, y}]   the group's direct children (x,y = their own free position)
//     edges  [[idA, idB], ...]    lines between two direct children (anything else is ignored)
//   pos is relative to the top-left of the result's bounding box (0,0), integers.
var VT = window.VT || (window.VT = {});

VT.Layout = {
  KINDS: ['free', 'radial', 'tree', 'grid'],
  NAMES: { free: '自由', radial: 'マインドマップ', tree: 'ツリー', grid: 'グリッド' },
  RING_GAP: 44,   // free space between two rings (radial)
  SEP_GAP: 18,    // free space between neighbours on a ring
  FAN_MAX: Math.PI * 5 / 6, // widest fan one branch of the mind map may take (150 deg)
  DEPTH_GAP: 56,  // between tree levels
  BREADTH_GAP: 18,// between tree siblings
  GRID_GX: 24,
  GRID_GY: 20,
  LEFTOVER_GAP: 48,

  // Display name of a group's active layout ("ツリー→", "ツリー↓", ...).
  nameOf: function (layout) {
    var L = VT.Layout, a = (layout && layout.active) || 'free';
    if (a === 'tree') return L.NAMES.tree + ((layout.tree && layout.tree.direction === 'down') ? '↓' : '→');
    return L.NAMES[a] || L.NAMES.free;
  },

  // Number of lines at each item (lines between two direct children only).
  degrees: function (items, edges) {
    var ids = {}, deg = {}, i;
    for (i = 0; i < items.length; i++) { ids[items[i].id] = true; deg[items[i].id] = 0; }
    for (i = 0; i < edges.length; i++) {
      var a = edges[i][0], b = edges[i][1];
      if (a === b || !ids[a] || !ids[b]) continue;
      deg[a]++; deg[b]++;
    }
    return deg;
  },

  // The item with the most lines (ties: smallest id). null for no items.
  mostConnected: function (items, edges) {
    var deg = VT.Layout.degrees(items, edges), best = null;
    var ids = items.map(function (it) { return it.id; }).sort();
    for (var i = 0; i < ids.length; i++) if (best === null || deg[ids[i]] > deg[best]) best = ids[i];
    return best;
  },

  // First of the candidate ids that is one of the items, else the most connected item.
  pickRoot: function (cands, items, edges) {
    var has = {};
    items.forEach(function (it) { has[it.id] = true; });
    for (var i = 0; i < cands.length; i++) if (cands[i] && has[cands[i]]) return cands[i];
    return VT.Layout.mostConnected(items, edges);
  },

  compute: function (spec, items, edges) {
    var L = VT.Layout;
    items = items.slice().sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    var res;
    if (!items.length) return { pos: {}, w: 0, h: 0, role: {} };
    if (spec.kind === 'radial') res = L.radial(spec, items, edges);
    else if (spec.kind === 'tree') res = L.tree(spec, items, edges);
    else res = L.grid(spec, items);
    return res;
  },

  // ---------- shared helpers ----------
  adjacency: function (items, edges) {
    var adj = {}, ids = {}, i;
    for (i = 0; i < items.length; i++) { adj[items[i].id] = {}; ids[items[i].id] = true; }
    for (i = 0; i < edges.length; i++) {
      var a = edges[i][0], b = edges[i][1];
      if (a === b || !ids[a] || !ids[b]) continue;
      adj[a][b] = true; adj[b][a] = true;
    }
    var out = {};
    for (var id in adj) out[id] = Object.keys(adj[id]).sort();
    return out;
  },

  // Breadth-first spanning tree from root (neighbours in id order).
  bfs: function (root, adj) {
    var parent = {}, depth = {}, kids = {}, order = [root], seen = {};
    seen[root] = true; depth[root] = 0; kids[root] = [];
    for (var qi = 0; qi < order.length; qi++) {
      var cur = order[qi], nb = adj[cur] || [];
      for (var i = 0; i < nb.length; i++) {
        if (seen[nb[i]]) continue;
        seen[nb[i]] = true; parent[nb[i]] = cur; depth[nb[i]] = depth[cur] + 1; kids[nb[i]] = [];
        kids[cur].push(nb[i]);
        order.push(nb[i]);
      }
    }
    return { parent: parent, depth: depth, kids: kids, order: order, seen: seen };
  },

  // Normalise boxes (top-left coordinates, may be negative) so the bounding box starts at 0,0;
  // then add the not-reached boxes in an outer row below. Positions become integers.
  finish: function (boxes, byId, leftover, extraRole) {
    var L = VT.Layout, id, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (id in boxes) {
      minX = Math.min(minX, boxes[id].x); minY = Math.min(minY, boxes[id].y);
      maxX = Math.max(maxX, boxes[id].x + byId[id].w); maxY = Math.max(maxY, boxes[id].y + byId[id].h);
    }
    var pos = {}, w = 0, h = 0;
    if (minX === Infinity) { minX = 0; minY = 0; maxX = 0; maxY = 0; }
    for (id in boxes) pos[id] = { x: Math.round(boxes[id].x - minX), y: Math.round(boxes[id].y - minY) };
    w = Math.ceil(maxX - minX); h = Math.ceil(maxY - minY);
    if (leftover.length) {
      // an outer row (wrapping) below everything
      var rowW = Math.max(w, 560), x = 0, y = (h ? h + L.LEFTOVER_GAP : 0), rowH = 0;
      for (var i = 0; i < leftover.length; i++) {
        var it = byId[leftover[i]];
        if (x > 0 && x + it.w > rowW) { x = 0; y += rowH + L.GRID_GY; rowH = 0; }
        pos[it.id] = { x: Math.round(x), y: Math.round(y) };
        x += it.w + L.GRID_GX; rowH = Math.max(rowH, it.h);
        w = Math.max(w, Math.ceil(pos[it.id].x + it.w)); h = Math.max(h, Math.ceil(pos[it.id].y + it.h));
      }
    }
    return { pos: pos, w: w, h: h, role: extraRole || {} };
  },

  byId: function (items) {
    var m = {};
    items.forEach(function (it) { m[it.id] = it; });
    return m;
  },

  cx: function (it) { return it.x + it.w / 2; },
  cy: function (it) { return it.y + it.h / 2; },

  // ---------- radial (mind map) ----------
  radial: function (spec, items, edges) {
    var L = VT.Layout, byId = L.byId(items), adj = L.adjacency(items, edges);
    var root = L.pickRoot([spec.centerNodeId], items, edges);
    var t = L.bfs(root, adj), TWO_PI = Math.PI * 2;
    // siblings in the order of their own free position around the parent: clockwise from the top for the
    // children of the centre; for the others clockwise from the direction pointing away from the centre (so the
    // order of a finished mind map is its own order again: applying the layout twice changes nothing)
    function dirOf(c, p) { return Math.atan2(L.cx(byId[c]) - L.cx(byId[p]), -(L.cy(byId[c]) - L.cy(byId[p]))); }
    function key(c, p) {
      var a = dirOf(c, p), gp = t.parent[p];
      if (gp !== undefined) { a -= dirOf(p, gp); a = (a + Math.PI) % TWO_PI; if (a < 0) a += TWO_PI; return Math.round(a * 1e6); }
      if (a < 0) a += TWO_PI;
      return Math.round(a * 1e6);
    }
    var id;
    for (id in t.kids) {
      (function (p) {
        t.kids[p].sort(function (a, b) { var d = key(a, p) - key(b, p); return d || (a < b ? -1 : a > b ? 1 : 0); });
      })(id);
    }
    var leftover = items.filter(function (it) { return !t.seen[it.id]; }).map(function (it) { return it.id; });
    var role = {}; role[root] = 'center';
    return L.finish(L.rings(t, byId, root), byId, leftover, role);
  },

  // The radial picture of a tree whose siblings are already in order: {id: {x, y}} (top left) around the root's centre (0, 0).
  // t = {order: [ids, parents first], kids: {id: [ids]}, depth: {id: n}}; byId: {id: {w, h}}.
  // opts (tree.js): sep = free space between neighbours on a ring; pad(id) = more free space around the subtree of id.
  rings: function (t, byId, root, opts) {
    var L = VT.Layout, TWO_PI = Math.PI * 2, SEP = opts && opts.sep != null ? opts.sep : L.SEP_GAP, pad = opts && opts.pad, out = opts && opts.outward;
    var maxDepth = 0;
    t.order.forEach(function (n2) { maxDepth = Math.max(maxDepth, t.depth[n2]); });
    var rings = [], radius = [0], d;
    for (d = 0; d <= maxDepth; d++) rings.push([]);
    t.order.forEach(function (n2) { rings[t.depth[n2]].push(n2); });
    // Ring radii come first, because how much angle a box needs depends on the ring it sits on (the same arc is a
    // smaller angle on a bigger ring). The rings start with spacings from the box sizes and are scaled up together
    // until all the boxes fit into the 360 degrees; the further the rings, the fewer degrees a box needs.
    var base = [0];
    for (d = 1; d <= maxDepth; d++) {
      var hp = 0, hc = 0;
      rings[d - 1].forEach(function (n2) { hp = Math.max(hp, d === 1 ? Math.max(byId[n2].w, byId[n2].h) / 2 : (byId[n2].w + byId[n2].h) / 4); });
      rings[d].forEach(function (n2) { hc = Math.max(hc, (byId[n2].w + byId[n2].h) / 4); });
      base[d] = base[d - 1] + hp + hc + L.RING_GAP;
    }
    // the arc a box needs on its ring: its extent along the ring's tangent at angle a (a = null: an average over directions)
    function arc(n2, a) {
      var it = byId[n2];
      return (a === null ? (it.w + it.h) / 2 : it.w * Math.abs(Math.cos(a)) + it.h * Math.abs(Math.sin(a))) + SEP;
    }
    // angle each subtree needs at ring scale sc: its own box, or all its children together
    function needs(sc, ang0) {
      var th = {};
      for (var oi = t.order.length - 1; oi >= 0; oi--) {
        var n = t.order[oi], ks = t.kids[n], s = 0;
        for (var k = 0; k < ks.length; k++) s += th[ks[k]];
        th[n] = n === root ? s : Math.max(s, arc(n, ang0 ? ang0[n] : null) / (sc * base[t.depth[n]])) + (pad ? pad(n) / (sc * base[t.depth[n]]) : 0);
      }
      return th;
    }
    // angle (clockwise from the top) of every node = middle of its sector. A branch never gets a fan wider than
    // FAN_MAX (a lone child, or two, would otherwise wrap round the centre); the rest is spread as equal gaps.
    // The rings are scaled up (together) just until every box fits into its sector; the angles found at one
    // round tell how wide the boxes really are along the ring (a wide box needs more room at the top than at
    // the side), so a few rounds settle both.
    // opts.outward: the children of a box stand close together on its far side, never above or beside it: the ring of the children
    // goes out until the way from the box to its outermost child turns at most OUT_TURN from the way that leads to the box
    var OUT_TURN = 0.8;
    function goOut(sc, th) {
      for (var di = 1; di < maxDepth; di++) {
        var r1 = sc * base[di], r2 = sc * base[di + 1], far = r2;
        rings[di].forEach(function (n2) {
          var ks = t.kids[n2], w = 0, a;
          if (ks.length < 2) return;
          ks.forEach(function (k) { w += th[k] * r2; });
          w = (w - Math.min(th[ks[0]], th[ks[ks.length - 1]]) * r2) / 2 * 1.15; // half the arc between the middles of the first and the last one
          for (a = w / far; a > 1.4 || far * (Math.cos(a) - Math.sin(a) / Math.tan(OUT_TURN)) < r1; a = w / far) far += 6;
        });
        for (var dj = di + 1; dj <= maxDepth && far > r2; dj++) base[dj] += (far - r2) / sc;
      }
    }
    // with opts.outward a ring is where the inner edges of its boxes lie (so a wide box does not stick out towards its parent):
    function reach(n2, a) { var it = byId[n2]; return !out || n2 === root ? 0 : a === null ? (it.w + it.h) / 4 : (it.w * Math.abs(Math.sin(a)) + it.h * Math.abs(Math.cos(a))) / 2; }
    function innerBase(ang0) {
      base[1] = L.RING_GAP + Math.max(byId[root].w, byId[root].h) / 2;
      for (var di = 2; di <= maxDepth; di++) base[di] = base[di - 1] + L.RING_GAP + Math.max.apply(null, rings[di - 1].map(function (n2) { return 2 * reach(n2, ang0 ? ang0[n2] : null); }));
    }
    var ang = null, scale = 1;
    for (var round = 0; round < 5; round++) {
      if (out && maxDepth) innerBase(ang);
      var thetas = needs(1, ang);
      scale = 1;
      if (thetas[root] > TWO_PI) {
        var lo = 1, hi = 2;
        while (needs(hi, ang)[root] > TWO_PI && hi < 1e4) { lo = hi; hi *= 2; }
        for (var bi = 0; bi < 40; bi++) {
          var mid = (lo + hi) / 2;
          if (needs(mid, ang)[root] > TWO_PI) lo = mid; else hi = mid;
        }
        scale = hi; thetas = needs(hi, ang);
      }
      if (out) { goOut(scale, thetas); thetas = needs(scale, ang); }
      var sector = {};
      ang = {};
      sector[root] = [0, TWO_PI]; ang[root] = 0;
      for (var qi = 0; qi < t.order.length; qi++) {
        var cur = t.order[qi], sc = sector[cur], span = sc[1] - sc[0], kids = t.kids[cur], nk = kids.length;
        if (!nk) continue;
        var tot = 0, parts = [], used = 0, j;
        for (j = 0; j < nk; j++) tot += thetas[kids[j]];
        for (j = 0; j < nk; j++) { parts[j] = Math.min(span * thetas[kids[j]] / tot, out && cur !== root ? thetas[kids[j]] * 1.15 : L.FAN_MAX); used += parts[j]; }
        var free = Math.max(0, span - used), gap = out && cur !== root ? 0 : free / nk;
        var pos0 = sc[0] + (gap ? gap : free) / 2;
        if (cur === root && nk <= 2 && free > 1e-9) pos0 = Math.PI / 2 - parts[0] / 2; // one or two children: the first one to the right
        for (j = 0; j < nk; j++) {
          sector[kids[j]] = [pos0, pos0 + parts[j]];
          ang[kids[j]] = pos0 + parts[j] / 2;
          pos0 += parts[j] + gap;
        }
      }
    }
    // Every depth is one circle around the centre (so "deeper = further out" holds). A ring is pushed out until
    // neighbours on it do not touch; afterwards any two boxes that still overlap (a deep box next to a shallow
    // one) push the outer of the two rings (and all beyond) out, until nothing overlaps.
    function rectAt(n2, R) {
      var it = byId[n2], a = ang[n2];
      R += reach(n2, a);
      return { x: R * Math.sin(a) - it.w / 2, y: -R * Math.cos(a) - it.h / 2, w: it.w, h: it.h };
    }
    function hit(p, q, m) { return p.x < q.x + q.w + m && q.x < p.x + p.w + m && p.y < q.y + q.h + m && q.y < p.y + p.h + m; }
    for (d = 1; d <= maxDepth; d++) {
      var r = Math.max(scale * base[d], radius[d - 1] + L.RING_GAP);
      var ord = rings[d].slice().sort(function (a, b) { return (ang[a] % TWO_PI) - (ang[b] % TWO_PI) || (a < b ? -1 : 1); });
      if (ord.length > 1) {
        for (var ai = 0; ai < ord.length; ai++) {
          var nb = ord[(ai + 1) % ord.length];
          if (nb === ord[ai] || (ord.length === 2 && ai === 1)) continue;
          for (var guard = 0; guard < 20000 && hit(rectAt(ord[ai], r), rectAt(nb, r), SEP); guard++) r += 3;
        }
      }
      radius[d] = r;
    }
    var allIds = t.order.slice();
    for (var pass = 0; pass < 4000; pass++) {
      var worst = Infinity, recs = {};
      allIds.forEach(function (n2) { recs[n2] = rectAt(n2, radius[t.depth[n2]]); });
      for (var pi = 0; pi < allIds.length; pi++) {
        for (var pj = pi + 1; pj < allIds.length; pj++) {
          if (hit(recs[allIds[pi]], recs[allIds[pj]], SEP / 2)) {
            worst = Math.min(worst, Math.max(t.depth[allIds[pi]], t.depth[allIds[pj]]));
          }
        }
      }
      if (worst === Infinity) break;
      for (d = Math.max(1, worst); d <= maxDepth; d++) radius[d] += 6;
    }
    var boxes = {};
    t.order.forEach(function (n2) {
      var b = rectAt(n2, radius[t.depth[n2]]);
      boxes[n2] = { x: b.x, y: b.y };
    });
    return boxes;
  },

  // ---------- tidy tree ----------
  tree: function (spec, items, edges) {
    var L = VT.Layout, byId = L.byId(items), adj = L.adjacency(items, edges);
    var right = spec.direction !== 'down';
    var root = L.pickRoot([spec.rootNodeId], items, edges);
    var t = L.bfs(root, adj);
    // depth axis: right = x, down = y. size along (D) and across (B) the levels
    function D(id) { return right ? byId[id].w : byId[id].h; }
    function B(id) { return right ? byId[id].h : byId[id].w; }
    function across(id) { return right ? L.cy(byId[id]) : L.cx(byId[id]); }
    var id;
    for (id in t.kids) {
      t.kids[id].sort(function (a, b) { var d = Math.round((across(a) - across(b)) * 1000); return d || (a < b ? -1 : a > b ? 1 : 0); });
    }
    var ext = {};
    for (var oi = t.order.length - 1; oi >= 0; oi--) {
      var n = t.order[oi], ks = t.kids[n], s = 0;
      for (var k = 0; k < ks.length; k++) s += ext[ks[k]] + (k ? L.BREADTH_GAP : 0);
      ext[n] = Math.max(B(n), s);
    }
    var maxDepth = 0, levelSize = [];
    t.order.forEach(function (n2) { maxDepth = Math.max(maxDepth, t.depth[n2]); });
    for (var d = 0; d <= maxDepth; d++) levelSize.push(0);
    t.order.forEach(function (n2) { levelSize[t.depth[n2]] = Math.max(levelSize[t.depth[n2]], D(n2)); });
    var levelOff = [0];
    for (d = 1; d <= maxDepth; d++) levelOff[d] = levelOff[d - 1] + levelSize[d - 1] + L.DEPTH_GAP;
    var boxes = {};
    function place(n2, start) {
      var ks2 = t.kids[n2], total = 0, k2;
      for (k2 = 0; k2 < ks2.length; k2++) total += ext[ks2[k2]] + (k2 ? L.BREADTH_GAP : 0);
      var centerB = start + ext[n2] / 2;
      var along = levelOff[t.depth[n2]] + (levelSize[t.depth[n2]] - D(n2)) / 2;
      var across0 = centerB - B(n2) / 2;
      boxes[n2] = right ? { x: along, y: across0 } : { x: across0, y: along };
      var cs = start + (ext[n2] - total) / 2;
      for (k2 = 0; k2 < ks2.length; k2++) { place(ks2[k2], cs); cs += ext[ks2[k2]] + L.BREADTH_GAP; }
    }
    place(root, 0);
    var leftover = items.filter(function (it) { return !t.seen[it.id]; }).map(function (it) { return it.id; });
    var role = {}; role[root] = 'root';
    return L.finish(boxes, byId, leftover, role);
  },

  // ---------- grid ----------
  grid: function (spec, items) {
    var L = VT.Layout, n = items.length;
    var cols = Math.floor(Number(spec.cols)) || Math.ceil(Math.sqrt(n));
    cols = Math.max(1, Math.min(cols, n));
    var rowH = 0;
    items.forEach(function (it) { rowH = Math.max(rowH, it.h); });
    // reading order of their own free positions: row by row, left to right
    var order = items.slice().sort(function (a, b) {
      var ra = Math.round(a.y / (rowH + L.GRID_GY)), rb = Math.round(b.y / (rowH + L.GRID_GY));
      return (ra - rb) || (Math.round(a.x) - Math.round(b.x)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
    var colW = [], rowHs = [], i;
    for (i = 0; i < order.length; i++) {
      var c = i % cols, r = Math.floor(i / cols);
      colW[c] = Math.max(colW[c] || 0, order[i].w);
      rowHs[r] = Math.max(rowHs[r] || 0, order[i].h);
    }
    var colX = [0], rowY = [0];
    for (i = 1; i < colW.length; i++) colX[i] = colX[i - 1] + colW[i - 1] + L.GRID_GX;
    for (i = 1; i < rowHs.length; i++) rowY[i] = rowY[i - 1] + rowHs[i - 1] + L.GRID_GY;
    var boxes = {}, byId = L.byId(items);
    for (i = 0; i < order.length; i++) {
      var cc = i % cols, rr = Math.floor(i / cols);
      boxes[order[i].id] = { x: colX[cc] + (colW[cc] - order[i].w) / 2, y: rowY[rr] + (rowHs[rr] - order[i].h) / 2 };
    }
    return L.finish(boxes, byId, [], {});
  }
};
