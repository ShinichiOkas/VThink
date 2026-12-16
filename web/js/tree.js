// Trees of boxes inside a group: for derived groups whose members are parent and child (groupkinds.js; the mind map,
// mindmap.js, is the first one). Pure functions over the plain mirror: no DOM, no writing.
//
// How a tree is stored: on the members themselves, never as lines (edges).
//   node.tparent   the id of the parent (missing / gone / in another group -> a child of the root)
//   node.tord      the place among the siblings: a number, smaller = earlier (ties: by id, missing ones last)
//   node.tside     'l' | 'r': the side of the root a child of the root stands on (radial only; missing = shared out)
//   node.tfold     true: what is below is hidden
//   group.troot    the id of the root (missing / gone -> the first member without a parent)
// Two people changing it at once can leave a loop or a parent that is gone: `of` puts that right the same way on every client.
var VT = window.VT || (window.VT = {});

VT.Entity.addRef('node', ['tparent']); // copies, imports and partial saves give them the new ids
VT.Entity.addRef('node', ['troot']);

VT.Tree = {
  // {root, ids: [parents first, siblings in order], kids: {id: [ids]}, parent: {id: id | null}, depth: {id: n}, main: {id: its ancestor below the root}}
  // nodes: the mirror (node.parent = the group it is in). null when the group has no members.
  of: function (nodes, gid) {
    var g = nodes[gid], ids = [], parent = {}, kids = {}, id, i;
    for (id in nodes) if (nodes[id].parent === gid) ids.push(id);
    if (!g || !ids.length) return null;
    ids.sort(function (a, b) { return VT.Tree.before(nodes, a, b); });
    function member(x) { return !!(x && nodes[x] && nodes[x].parent === gid); }
    var root = member(g.troot) ? g.troot : null;
    for (i = 0; i < ids.length && !root; i++) if (!member(nodes[ids[i]].tparent)) root = ids[i];
    if (!root) root = ids.slice().sort()[0];
    ids.forEach(function (x) { var p = nodes[x].tparent; parent[x] = x === root ? null : member(p) && p !== x ? p : root; kids[x] = []; });
    // a loop (two people moved two topics under each other): the one with the smallest id goes to the root
    var state = {};
    ids.slice().sort().forEach(function (x) {
      var path = [], cur = x;
      while (cur && !state[cur]) { state[cur] = 1; path.push(cur); cur = parent[cur]; }
      if (cur && state[cur] === 1) parent[path.slice(path.indexOf(cur)).sort()[0]] = root;
      path.forEach(function (y) { state[y] = 2; });
    });
    ids.forEach(function (x) { if (parent[x]) kids[parent[x]].push(x); }); // ids are in sibling order already
    var t = { root: root, ids: [], kids: kids, parent: parent, depth: {}, main: {} };
    (function walk(x, d, m) {
      t.ids.push(x); t.depth[x] = d; t.main[x] = m;
      kids[x].forEach(function (k) { walk(k, d + 1, m || k); });
    })(root, 0, null);
    return t;
  },

  before: function (nodes, a, b) {
    var x = nodes[a].tord, y = nodes[b].tord;
    x = typeof x === 'number' && isFinite(x) ? x : Infinity; y = typeof y === 'number' && isFinite(y) ? y : Infinity;
    return x === y ? (a < b ? -1 : a > b ? 1 : 0) : x - y;
  },

  // id and everything below it, parents first
  below: function (t, id) {
    var out = [];
    (function walk(x) { out.push(x); (t.kids[x] || []).forEach(walk); })(id);
    return out;
  },
  isBelow: function (t, id, top) { // is `id` the member `top` or under it?
    for (var x = id; x; x = t.parent[x]) if (x === top) return true;
    return false;
  },
  // the folded member that hides `id`, the outermost one (null: `id` is shown)
  foldedAbove: function (nodes, t, id) {
    var hit = null;
    for (var x = t.parent[id]; x; x = t.parent[x]) if (nodes[x].tfold) hit = x;
    return hit;
  },

  // The side of every child of the root: {id: 'l' | 'r'}. Those with no side of their own: the first half right, the rest left.
  sides: function (nodes, t) {
    var out = {}, free = [];
    t.kids[t.root].forEach(function (k) {
      var s = nodes[k].tside;
      if (s === 'l' || s === 'r') out[k] = s; else free.push(k);
    });
    free.forEach(function (k, i) { out[k] = i < Math.ceil(free.length / 2) ? 'r' : 'l'; });
    return out;
  },

  // ---------- arrangements: t + size(id) -> {pos: {id: {x, y}} (top left), side: {id: 'l' | 'r'}} around the root's centre (0, 0) ----------
  // shown(id): is this member placed? (not below a folded one). Subtrees never share a horizontal band on one side, so boxes never
  // overlap and the branches (each inside the band of its parent) never cross.
  GAP_LEAF: 10, GAP_SUB: 20, GAP_MAIN: 26, GAP_X: 44, GAP_X_ROOT: 60,

  // the vertical block of a subtree: {h, cy (the centre of its own box), kids: [{id, off, b}]}
  block: function (t, id, size, shown) {
    var self = this, s = size(id), ks = t.kids[id].filter(shown);
    if (!ks.length) return { h: s.h, cy: s.h / 2, kids: [] };
    var r = this.stack(ks.map(function (k) { return { id: k, b: self.block(t, k, size, shown) }; }), id === t.root ? this.GAP_MAIN : 0);
    var cy = (r.first + r.last) / 2, up = Math.max(0, s.h / 2 - cy);
    r.kids.forEach(function (k) { k.off += up; });
    cy += up;
    return { h: Math.max(r.h + up, cy + s.h / 2), cy: cy, kids: r.kids };
  },
  stack: function (list, gap) {
    var y = 0, self = this;
    list.forEach(function (k, i) {
      if (i) y += Math.max(gap, k.b.kids.length || list[i - 1].b.kids.length ? self.GAP_SUB : self.GAP_LEAF);
      k.off = y;
      y += k.b.h;
    });
    var a = list[0], z = list[list.length - 1];
    return { kids: list, h: y, first: a.off + a.b.cy, last: z.off + z.b.cy };
  },

  // the root at the left end, everything to its right; one column per depth
  right: function (t, size, shown) {
    var pos = {}, side = {}, col = [], x = [];
    (function widths(id) {
      var d = t.depth[id];
      col[d] = Math.max(col[d] || 0, size(id).w);
      t.kids[id].filter(shown).forEach(widths);
    })(t.root);
    x[0] = -size(t.root).w / 2;
    for (var d = 1; d < col.length; d++) x[d] = x[d - 1] + col[d - 1] + (d === 1 ? this.GAP_X_ROOT : this.GAP_X);
    var b = this.block(t, t.root, size, shown);
    (function put(id, bl, top) {
      pos[id] = { x: x[t.depth[id]], y: top + bl.cy - size(id).h / 2 };
      side[id] = 'r';
      bl.kids.forEach(function (k) { put(k.id, k.b, top + k.off); });
    })(t.root, b, -b.cy);
    return { pos: pos, side: side };
  },

  // the children of the root stand around it on an oval (`sides`: which ones left / right), what is below them goes outwards
  radial: function (t, size, shown, sides) {
    var self = this, rs = size(t.root), pos = {}, side = {};
    pos[t.root] = { x: -rs.w / 2, y: -rs.h / 2 };
    side[t.root] = 'r';
    ['r', 'l'].forEach(function (sd) {
      var list = t.kids[t.root].filter(function (k) { return shown(k) && sides[k] === sd; }).map(function (k) { return { id: k, b: self.block(t, k, size, shown) }; });
      if (!list.length) return;
      var st = self.stack(list, self.GAP_MAIN), n = list.length;
      var more = n > 1 ? Math.max(0, (70 + 62 * (n - 1) - (st.last - st.first)) / (n - 1)) : 0; // a few short ones still spread around the root
      list.forEach(function (k, i) { k.off += more * i; });
      var mid = (list[0].off + list[0].b.cy + list[n - 1].off + list[n - 1].b.cy) / 2, reach = 0;
      list.forEach(function (k) { k.top = k.off - mid; k.y = k.top + k.b.cy; reach = Math.max(reach, Math.abs(k.y)); });
      var rx = rs.w / 2 + 64 + Math.min(90, reach * 0.2);
      list.forEach(function (k) {
        var a = reach ? k.y / (reach * 1.15) : 0, end = k.top + k.b.h;
        k.x = Math.max(26, rx * Math.sqrt(1 - a * a));
        if (k.top < rs.h / 2 + 16 && end > -rs.h / 2 - 16) k.x = Math.max(k.x, rs.w / 2 + 50); // beside the root, not above / below it
      });
      // never further out than one nearer to the middle: the branches stay clear of each other
      var byReach = list.slice().sort(function (p, q) { return Math.abs(q.y) - Math.abs(p.y); });
      for (var i = 1; i < byReach.length; i++) byReach[i].x = Math.max(byReach[i].x, byReach[i - 1].x);
      list.forEach(function (k) {
        (function put(id, bl, top, inner) { // inner: the edge towards the root, measured outwards
          var s = size(id);
          pos[id] = { x: sd === 'r' ? inner : -inner - s.w, y: top + bl.cy - s.h / 2 };
          side[id] = sd;
          bl.kids.forEach(function (c) { put(c.id, c.b, top + c.off, inner + s.w + self.GAP_X); });
        })(k.id, k.b, k.top, k.x);
      });
    });
    return { pos: pos, side: side };
  }
};
