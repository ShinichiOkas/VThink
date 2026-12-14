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

  // ---------- select all / view ----------
  app.selectAll = function () {
    app.editor.commit();
    app.sel.clear();
    Object.keys(nodes()).forEach(function (id) { app.sel.add('node', id); });
    Object.keys(app.model.doc.edges).forEach(function (id) { app.sel.add('edge', id); });
    app.requestRender();
  };

  app.zoomReset = function () {
    var c = app.camera, r = app.svg.getBoundingClientRect();
    var mid = VT.toWorld(c, { x: r.width / 2, y: r.height / 2 }), wx = mid.x, wy = mid.y;
    c.k = 1; c.x = r.width / 2 - wx; c.y = r.height / 2 - wy;
    app.saveCamera(); app.requestRender();
  };

  app.fitAll = function () {
    var N = nodes(), ids = Object.keys(N), r = app.svg.getBoundingClientRect(), c = app.camera;
    if (!ids.length) { c.k = 1; c.x = 0; c.y = 0; app.saveCamera(); app.requestRender(); return; }
    var x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    ids.forEach(function (id) { var n = N[id]; x1 = Math.min(x1, n.x); y1 = Math.min(y1, n.y); x2 = Math.max(x2, n.x + n.w); y2 = Math.max(y2, n.y + n.h); });
    var top = 56, m = 40, w = Math.max(1, x2 - x1), h = Math.max(1, y2 - y1);
    var k = Math.max(0.1, Math.min(2, (r.width - m * 2) / w, (r.height - top - m) / h));
    c.k = k;
    c.x = r.width / 2 - (x1 + w / 2) * k;
    c.y = top + (r.height - top - m) / 2 - (y1 + h / 2) * k;
    app.saveCamera(); app.requestRender();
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

  // ---------- attributes of groups, lines, boxes and text ----------
  app.setGroupColor = function (gid, color) {
    if (app.deniedByLock(gid)) return;
    app.model.apply({ type: 'updateNode', id: gid, patch: { color: color || '' } });
    app.requestRender();
  };

  // Change attributes (dir / style / width) of several lines in ONE undo step (one batch).
  // Refused (toast) when somebody else holds one of them. patch: an object, or a function (edge) -> the patch of that line.
  // A patch with `dir` and no word about the ends' shapes means the plain arrowheads (the A key, menu 矢印, a style saved
  // before the shapes existed): the shapes (fromHead / toHead, edgeheads.js) are taken off. Returns true when applied.
  var EDGE_NOTE = {
    dir: { none: '矢印: なし', forward: '矢印: →', backward: '矢印: ←', both: '矢印: ↔' },
    style: { solid: '線種: 実線', dashed: '線種: 破線', dotted: '線種: 点線' },
    width: { 1: '太さ: 細', 2: '太さ: 標準', 4: '太さ: 太', 6: '太さ: 極太' },
    route: { straight: '線の形: 直線', ortho: '線の形: 直交（折れ線）', curve: '線の形: 曲線' }
  };
  app.setEdgeAttr = function (eids, patch) {
    eids = eids.filter(function (id) { return app.model.edge(id); });
    if (!eids.length) return false;
    for (var i = 0; i < eids.length; i++) if (app.deniedByLock(eids[i])) return false;
    var each = typeof patch === 'function' ? patch : null;
    if (!each && 'dir' in patch && !('fromHead' in patch) && !('toHead' in patch)) patch = Object.assign({}, patch, { fromHead: null, toHead: null });
    app.model.apply({ type: 'batch', ops: eids.map(function (id) { return { type: 'updateEdge', id: id, patch: each ? each(app.model.edge(id)) : patch }; }) });
    if (each) return true;
    var k = Object.keys(patch)[0], note = EDGE_NOTE[k] && EDGE_NOTE[k][patch[k]];
    if (note) app.toast(note + (eids.length > 1 ? '（' + eids.length + ' 本）' : ''));
    return true;
  };
  app.setEdgeDir = function (eid, dir) { app.setEdgeAttr([eid], { dir: dir }); };

  // ---------- node styling: text styling -> the CONTENT (avatars look alike), frame / background -> the NODE ----------
  // One undo step per call (a batch). A null value removes the key = back to the original look.
  var TEXT_SIZE_KEYS = { fsize: 1, font: 1, bold: 1, italic: 1 }; // keys that change the box size
  app.setNodeAttr = function (ids, patch) {
    var N = nodes(), why = app.lockReason(ids.filter(function (i) { return N[i]; }), false);
    if (why) { app.toast(why); return false; }
    var ops = [];
    ids.forEach(function (id) {
      var n = N[id]; if (!n) return;
      var pt = patch;
      if (n.type === 'group' && 'bg' in patch) { // a group's background is its tint
        pt = Object.assign({}, patch); pt.color = patch.bg === 'transparent' ? null : patch.bg; delete pt.bg;
      }
      ops.push({ type: 'updateNode', id: id, patch: pt });
    });
    if (ops.length) app.model.apply({ type: 'batch', ops: ops });
    app.requestRender();
    return true;
  };
  app.setTextAttr = function (ids, patch) {
    var N = nodes(), C = app.model.doc.contents, cids = {};
    ids = ids.filter(function (i) { return N[i] && VT.Kinds.can(N[i], 'textStyle'); }); // every kind that inherits the text styling (box, memo, doc, class)
    if (!ids.length) return false;
    var why = app.lockReason(ids, false);
    if (why) { app.toast(why); return false; }
    ids.forEach(function (i) { cids[N[i].contentId] = 1; });
    var ops = [], resize = Object.keys(patch).some(function (k) { return TEXT_SIZE_KEYS[k]; });
    Object.keys(cids).forEach(function (cid) {
      ops.push({ type: 'updateContent', id: cid, patch: patch });
      if (!resize) return;
      var merged = Object.assign({}, C[cid]);
      for (var k in patch) { if (patch[k] === null) delete merged[k]; else merged[k] = patch[k]; }
      for (var nid in N) { // every avatar of the content follows its size (kind.sizeFor: a box re-measures, doc / class grow to fit)
        var o = N[nid];
        if (o.contentId !== cid || !VT.Kinds.can(o, 'textStyle')) continue;
        var sp = VT.Kinds.sizeFor(o, merged);
        if (sp) ops.push({ type: 'updateNode', id: nid, patch: sp });
      }
    });
    app.model.apply({ type: 'batch', ops: ops });
    app.requestRender();
    return true;
  };

  // `<input type=color>` popup (色を指定… / その他の色…, menus.js and styleops.js); the choice is one undo step of its own
  var colorInput = null;
  app.pickColor = function (initial, cb) {
    if (colorInput && colorInput.parentNode) colorInput.parentNode.removeChild(colorInput);
    var i = colorInput = document.createElement('input');
    i.type = 'color';
    i.value = /^#[0-9a-f]{6}$/i.test(initial || '') ? initial : '#2b7de9';
    i.style.cssText = 'position:fixed;left:40%;top:40%;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.appendChild(i);
    i.addEventListener('change', function () { app.history.mark(); cb(i.value); if (i.parentNode) i.parentNode.removeChild(i); });
    i.click();
  };

  // ---------- delete ----------
  // delete with a confirmation by toast (and Ctrl+Z), never by a dialog. Returns whether anything was removed / cleared.
  app.deleteWithToast = function () {
    var did = false, parts = app.selectedParts(); // selected rows / columns / cells (tables): delete the row / column, clear the cell
    if (parts.length) {
      did = app.deleteParts();
      if (!app.selectedNodeIds().length && !app.sel.edgeIds().length) {
        if (did) app.toast('行・列を消す／セルを空にしました（Ctrl+Z で戻せます）');
        app.requestRender();
        return !!did;
      }
    }
    var N = nodes();
    var hasGroup = app.selectedNodeIds().some(function (id) { return N[id] && N[id].type === 'group' && !app.presence.holderOf(id, { inside: true }); });
    var r = app.deleteSelection(); // what someone else holds stays: say how many went and how many stayed (review A-7)
    var held = r.who ? r.who.name + ' さんが操作中' : '';
    if (!r.removed && r.kept) app.toast(held + 'のため消せませんでした');
    else if (r.kept) app.toast(r.removed + ' 個を消しました。' + r.kept + ' 個は' + held + 'のため残しました（Ctrl+Z で戻せます）');
    else if (r.removed) app.toast((hasGroup ? 'グループを中身ごと消しました' : r.removed + ' 個を消しました') + '（Ctrl+Z で戻せます）');
    return !!(did || r.removed);
  };
};
