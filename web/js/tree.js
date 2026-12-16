// Trees of boxes inside a group: for derived groups whose members are parent and child (groupkinds.js; the mind map,
// mindmap.js, is the first one). Pure functions over the plain mirror: no DOM, no writing.
//
// How a tree is stored: on the members themselves, never as lines (edges).
//   node.tparent   the id of the parent (missing / gone / in another group -> a child of the root)
//   node.tord      the place among the siblings: a number, smaller = earlier (ties: by id, missing ones last)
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

  // ---------- an indented list -> [{text, kids}] ----------
  // One line = one topic. How deep: the leading tabs / blanks; Markdown headings (#, ##) stand above the lines that follow. Bullets and numbers go.
  parseList: function (text) {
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

  // ---------- arrangements: t + size(id) -> {id: {x, y}} (top left), the root's centre at (0, 0) ----------
  // shown(id): is this member placed? (not below a folded one). Both keep a subtree together and apart from the next one:
  // between siblings GAP, between the children of different parents twice, between the children of the root four times that.
  GAP: 8, GAP_X: 46, GAP_X_ROOT: 60,

  // the vertical block of a subtree: {h, cy (the centre of its own box), kids: [{id, off, b}]}
  block: function (t, id, size, shown) {
    var self = this, s = size(id), ks = t.kids[id].filter(shown);
    if (!ks.length) return { h: s.h, cy: s.h / 2, kids: [] };
    var r = this.stack(ks.map(function (k) { return { id: k, b: self.block(t, k, size, shown) }; }), id === t.root ? this.GAP * 4 : 0);
    var cy = (r.first + r.last) / 2, up = Math.max(0, s.h / 2 - cy);
    r.kids.forEach(function (k) { k.off += up; });
    cy += up;
    return { h: Math.max(r.h + up, cy + s.h / 2), cy: cy, kids: r.kids };
  },
  stack: function (list, gap) {
    var y = 0, self = this;
    list.forEach(function (k, i) {
      if (i) y += Math.max(gap, k.b.kids.length || list[i - 1].b.kids.length ? self.GAP * 2 : self.GAP);
      k.off = y;
      y += k.b.h;
    });
    var a = list[0], z = list[list.length - 1];
    return { kids: list, h: y, first: a.off + a.b.cy, last: z.off + z.b.cy };
  },

  // the root at the left end, everything to its right; one column per depth
  right: function (t, size, shown) {
    var pos = {}, col = [], x = [];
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
      bl.kids.forEach(function (k) { put(k.id, k.b, top + k.off); });
    })(t.root, b, -b.cy);
    return pos;
  },

  // the children of the root stand around it, clockwise from the top; every subtree goes on outwards inside its own sector
  // (VT.Layout.rings: one ring per depth, the sector of a branch is as wide as what is in it needs)
  radial: function (t, size, shown) {
    var G = this.GAP, byId = {}, kids = {}, order = [t.root], i;
    for (i = 0; i < order.length; i++) {
      byId[order[i]] = size(order[i]);
      kids[order[i]] = t.kids[order[i]].filter(shown);
      order.push.apply(order, kids[order[i]]);
    }
    return VT.Layout.rings({ order: order, kids: kids, depth: t.depth }, byId, t.root, { sep: G + 2, outward: true, pad: function (id) { return t.depth[id] === 1 ? G * 3 : kids[id].length ? G : 0; } });
  }
};
