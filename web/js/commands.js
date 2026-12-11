// The commands of the drawing (review plan K3): what a menu item, a key or a toolbar button does. They live here, not
// inside the code that builds the menus (menus.js), so every caller runs the same code. A command says why it refused
// with a toast and returns what it did (true / false, or a count).
//
// Also the small helpers the menu builders share: VT.gate(reason, item) greys an item with the reason as tooltip;
// app.lockReason(ids, includeInside) says why ids cannot be changed right now (a lock of someone else), or null.
var VT = window.VT || (window.VT = {});

VT.gate = function (reason, item) { // disable `item` when `reason`
  if (reason) { item.disabled = true; item.reason = reason; }
  return item;
};

VT.installCommands = function (app) {
  var G = VT.Groups;
  function nodes() { return app.model.doc.nodes; }

  // ---------- locks (silent versions of what interaction does with a toast) ----------
  // Why `ids` (and what is inside them / what contains them) cannot be changed right now, or null.
  // includeInside: true (delete) = everything inside a group and the cells of a table count too; 'boxes' (align) = the
  // boxes inside a group count, the cells being typed in do not (presence.holderOf).
  app.lockReason = function (ids, includeInside) {
    var N = nodes(), seen = {};
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var l = includeInside ? app.presence.holderOf(id, { inside: true, parts: includeInside !== 'boxes' }) : app.presence.lockedByOther(id);
      if (l) return l.name + ' さんが操作中です';
      var anc = G.ancestors(N, id);
      for (var k = 0; k < anc.length; k++) {
        var la = app.presence.lockedByOther(anc[k]);
        if (la && la.kind === 'move') return la.name + ' さんがグループを動かしています';
      }
      seen[id] = true;
    }
    return null;
  };

  // ---------- align / distribute ----------
  // The selected boxes/groups that move by themselves (not those that travel inside a selected group).
  app.movers = function () {
    var N = nodes(), ids = app.selectedNodeIds();
    return ids.filter(function (id) { return !G.ancestors(N, id).some(function (a) { return ids.indexOf(a) >= 0; }); });
  };
  // Why `ids` cannot be aligned / spread (fewer than `min`, inside an auto layout, held), or null.
  app.moveReason = function (ids, min) {
    var N = nodes();
    if (ids.length < min) return min + ' 個以上を選んでください';
    if (ids.some(function (id) { return G.isLive(N[N[id].parent]); })) return 'レイアウトが自動のグループの中の箱は、自由配置に戻すまで並べ替えられません';
    return app.lockReason(ids, 'boxes');
  };
  // deltas: [{id, dx, dy}] -> every box (a group: with everything inside it) moves by its own delta
  function moveByDeltas(deltas) {
    var N = nodes(), ops = [];
    deltas.forEach(function (d) {
      if (!d.dx && !d.dy) return;
      var all = [d.id].concat(N[d.id].type === 'group' ? G.descendants(N, d.id) : []);
      all.forEach(function (m) { ops.push({ type: 'updateNode', id: m, patch: { x: N[m].sx + d.dx, y: N[m].sy + d.dy } }); });
    });
    if (ops.length) app.model.apply({ type: 'batch', ops: ops });
    app.requestRender();
  }

  // kind: 'left' | 'right' | 'top' | 'bottom' | 'centerH' (same horizontal center) | 'centerV' (same vertical center)
  app.alignSelection = function (kind) {
    var N = nodes(), ids = app.movers(), why = app.moveReason(ids, 2);
    if (why) { app.toast(why); return false; }
    var x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    ids.forEach(function (id) { var n = N[id]; x1 = Math.min(x1, n.x); y1 = Math.min(y1, n.y); x2 = Math.max(x2, n.x + n.w); y2 = Math.max(y2, n.y + n.h); });
    var deltas = ids.map(function (id) {
      var n = N[id], dx = 0, dy = 0;
      if (kind === 'left') dx = x1 - n.x;
      else if (kind === 'right') dx = x2 - n.w - n.x;
      else if (kind === 'top') dy = y1 - n.y;
      else if (kind === 'bottom') dy = y2 - n.h - n.y;
      else if (kind === 'centerH') dx = (x1 + x2) / 2 - (n.x + n.w / 2);
      else if (kind === 'centerV') dy = (y1 + y2) / 2 - (n.y + n.h / 2);
      return { id: id, dx: dx, dy: dy };
    });
    moveByDeltas(deltas);
    return true;
  };

  // axis: 'h' (equal gaps left to right) | 'v' (top to bottom); the outermost two stay, the others spread between
  app.distributeSelection = function (axis) {
    var N = nodes(), ids = app.movers(), why = app.moveReason(ids, 3);
    if (why) { app.toast(why); return false; }
    var h = axis === 'h', pos = h ? 'x' : 'y', size = h ? 'w' : 'h';
    var order = ids.slice().sort(function (a, b) { return N[a][pos] - N[b][pos] || (a < b ? -1 : 1); });
    var lo = N[order[0]][pos], hi = -Infinity, sum = 0;
    order.forEach(function (id) { hi = Math.max(hi, N[id][pos] + N[id][size]); sum += N[id][size]; });
    var gap = (hi - lo - sum) / (order.length - 1), cur = lo, deltas = [];
    order.forEach(function (id) {
      var d = { id: id, dx: 0, dy: 0 };
      d[h ? 'dx' : 'dy'] = cur - N[id][pos];
      deltas.push(d);
      cur += N[id][size] + gap;
    });
    moveByDeltas(deltas);
    return true;
  };
};
