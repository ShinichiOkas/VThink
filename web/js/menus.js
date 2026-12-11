// Right-click menus of the drawing (UX round after stage 4). A right click WITHOUT movement
// (right-drag still pans) opens a menu for what is under the pointer; the menu component itself
// is web/js/contextmenu.js. Right-clicking an object that is not selected selects it first;
// right-clicking part of the current selection keeps the selection.
//
//   empty canvas : create a box here / paste / add files / select all / undo / redo / view
//   box          : edit / avatar / unlink / go to another avatar / group / draw a line / delete / open
//   several      : group / avatars / align / distribute / delete
//   group        : rename / layout / center / ungroup / color / draw a line / delete
//   line         : edit label / line style / width / arrowheads / delete (applies to all selected lines)
// Items that would change something somebody else holds are greyed with the reason as tooltip.
//
// Also here (the new, cheap commands the menus call): app.alignSelection, app.distributeSelection,
// app.selectAll, app.fitAll, app.zoomReset.
var VT = window.VT || (window.VT = {});

VT.installMenus = function (app) {
  var G = VT.Groups, menu = new VT.ContextMenu();
  menu.beforeAction = function () { app.history.mark(); }; // one menu command = one Ctrl+Z step
  function nodes() { return app.model.doc.nodes; }
  function short(id) {
    var t = VT.Inner.strip(app.model.textOf(id) || '').replace(/\s+/g, ' ').trim();
    return t.length > 14 ? t.slice(0, 13) + '…' : t;
  }
  function sel(ids) {
    app.sel.clear();
    ids.forEach(function (i) { if (nodes()[i]) app.sel.add('node', i); });
  }

  // ---------- locks (silent versions of what interaction does with a toast) ----------
  // Why `ids` (and what is inside them / what contains them) cannot be changed right now, or null.
  // includeInside: true (delete) = everything inside a group and the cells of a table count too; 'boxes' (align) = the
  // boxes inside a group count, the cells being typed in do not (presence.holderOf).
  function lockReason(ids, includeInside) {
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
  }
  function gate(reason, item) { // disable `item` when `reason`
    if (reason) { item.disabled = true; item.reason = reason; }
    return item;
  }

  // ---------- commands ----------
  app.selectAll = function () {
    app.editor.commit();
    app.sel.clear();
    Object.keys(nodes()).forEach(function (id) { app.sel.add('node', id); });
    Object.keys(app.model.doc.edges).forEach(function (id) { app.sel.add('edge', id); });
    app.requestRender();
  };

  app.zoomReset = function () {
    var c = app.camera, r = app.svg.getBoundingClientRect();
    var wx = (r.width / 2 - c.x) / c.k, wy = (r.height / 2 - c.y) / c.k;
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

  // The selected boxes/groups that move by themselves (not those that travel inside a selected group).
  function movers() {
    var N = nodes(), ids = app.selectedNodeIds();
    return ids.filter(function (id) { return !G.ancestors(N, id).some(function (a) { return ids.indexOf(a) >= 0; }); });
  }
  function moveReason(ids, min) {
    var N = nodes();
    if (ids.length < min) return min + ' 個以上を選んでください';
    if (ids.some(function (id) { return G.isLive(N[N[id].parent]); })) return 'レイアウトが自動のグループの中の箱は、自由配置に戻すまで並べ替えられません';
    return lockReason(ids, 'boxes');
  }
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
    var N = nodes(), ids = movers(), why = moveReason(ids, 2);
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
    var N = nodes(), ids = movers(), why = moveReason(ids, 3);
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

  app.setGroupColor = function (gid, color) {
    if (app.deniedByLock(gid)) return;
    app.model.apply({ type: 'updateNode', id: gid, patch: { color: color || '' } });
    app.requestRender();
  };

  // Change attributes (dir / style / width) of several lines in ONE undo step (one batch).
  // Refused (toast) when somebody else holds one of them.
  var EDGE_NOTE = {
    dir: { none: '矢印: なし', forward: '矢印: →', backward: '矢印: ←', both: '矢印: ↔' },
    style: { solid: '線種: 実線', dashed: '線種: 破線', dotted: '線種: 点線' },
    width: { 1: '太さ: 細', 2: '太さ: 標準', 4: '太さ: 太', 6: '太さ: 極太' },
    route: { straight: '線の形: 直線', ortho: '線の形: 直交（折れ線）', curve: '線の形: 曲線' }
  };
  app.setEdgeAttr = function (eids, patch) {
    eids = eids.filter(function (id) { return app.model.edge(id); });
    if (!eids.length) return;
    for (var i = 0; i < eids.length; i++) if (app.deniedByLock(eids[i])) return;
    app.model.apply({ type: 'batch', ops: eids.map(function (id) { return { type: 'updateEdge', id: id, patch: patch }; }) });
    var k = Object.keys(patch)[0], note = EDGE_NOTE[k] && EDGE_NOTE[k][patch[k]];
    if (note) app.toast(note + (eids.length > 1 ? '（' + eids.length + ' 本）' : ''));
  };
  app.setEdgeDir = function (eid, dir) { app.setEdgeAttr([eid], { dir: dir }); };

  // ---------- node styling: text styling -> the CONTENT (avatars look alike), frame / background -> the NODE ----------
  // One undo step per call (a batch). A null value removes the key = back to the original look.
  var TEXT_SIZE_KEYS = { fsize: 1, font: 1, bold: 1, italic: 1 }; // keys that change the box size
  app.setNodeAttr = function (ids, patch) {
    var N = nodes(), why = lockReason(ids.filter(function (i) { return N[i]; }), false);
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
    var why = lockReason(ids, false);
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

  // `<input type=color>` popup (色を指定…); the choice is one undo step of its own
  var colorInput = null;
  function pickColor(initial, cb) {
    if (colorInput && colorInput.parentNode) colorInput.parentNode.removeChild(colorInput);
    var i = colorInput = document.createElement('input');
    i.type = 'color';
    i.value = /^#[0-9a-f]{6}$/i.test(initial || '') ? initial : '#2b7de9';
    i.style.cssText = 'position:fixed;left:40%;top:40%;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.appendChild(i);
    i.addEventListener('change', function () { app.history.mark(); cb(i.value); if (i.parentNode) i.parentNode.removeChild(i); });
    i.click();
  }

  // delete with a confirmation by toast (and Ctrl+Z), never by a dialog
  app.deleteWithToast = function () {
    var parts = app.selectedParts(); // selected rows / columns / cells (tables): delete the row / column, clear the cell
    if (parts.length) {
      var did = app.deleteParts();
      if (!app.selectedNodeIds().length && !app.sel.edgeIds().length) {
        if (did) app.toast('行・列を消す／セルを空にしました（Ctrl+Z で戻せます）');
        app.requestRender();
        return;
      }
    }
    var N = nodes();
    var hasGroup = app.selectedNodeIds().some(function (id) { return N[id] && N[id].type === 'group' && !app.presence.holderOf(id, { inside: true }); });
    var r = app.deleteSelection(); // what someone else holds stays: say how many went and how many stayed (review A-7)
    var held = r.who ? r.who.name + ' さんが操作中' : '';
    if (!r.removed && r.kept) app.toast(held + 'のため消せませんでした');
    else if (r.kept) app.toast(r.removed + ' 個を消しました。' + r.kept + ' 個は' + held + 'のため残しました（Ctrl+Z で戻せます）');
    else if (r.removed) app.toast((hasGroup ? 'グループを中身ごと消しました' : r.removed + ' 個を消しました') + '（Ctrl+Z で戻せます）');
  };

  // ---------- item builders ----------
  function centerOfParent(id) { // item "親グループの中心にする" when the parent is a mind map / tree
    var N = nodes(), n = N[id], p = n && N[n.parent];
    if (!p || p.type !== 'group' || !G.isLive(p)) return null;
    var a = p.layout.active;
    if (a !== 'radial' && a !== 'tree') return null;
    var dir = (p.layout.tree && p.layout.tree.direction) || 'right';
    return gate(lockReason([p.id]), {
      key: 'center-parent', label: (a === 'radial' ? '中心' : '根') + 'にする（グループ「' + short(p.id) + '」の）',
      action: function () { app.setGroupLayout(p.id, a, dir, id); }
    });
  }

  function lineItem(id, clientPt) {
    return { key: 'link', label: '線を引く…', action: function () { app.interaction.startLinkFrom(id, clientPt.x, clientPt.y); } };
  }

  function deleteItem(ids) {
    return gate(lockReason(ids, true), { key: 'delete', label: '削除', shortcut: 'Delete', danger: true, action: function () { app.deleteWithToast(); } });
  }

  function alignItems() {
    var ids = movers(), why = moveReason(ids, 2), why3 = moveReason(ids, 3);
    var mk = function (key, label, kind) { return gate(why, { key: key, label: label, action: function () { app.alignSelection(kind); } }); };
    return {
      align: [mk('align-left', '左揃え', 'left'), mk('align-right', '右揃え', 'right'), mk('align-top', '上揃え', 'top'),
        mk('align-bottom', '下揃え', 'bottom'), mk('align-centerH', '中央揃え（横）', 'centerH'), mk('align-centerV', '中央揃え（縦）', 'centerV')],
      dist: [gate(why3, { key: 'dist-h', label: '横方向に等間隔', action: function () { app.distributeSelection('h'); } }),
        gate(why3, { key: 'dist-v', label: '縦方向に等間隔', action: function () { app.distributeSelection('v'); } })]
    };
  }

  function groupItem(ids) {
    return gate(lockReason(ids, false), { key: 'group', label: 'グループにする', shortcut: 'Ctrl+G', action: function () { app.groupSelection(); } });
  }

  function avatarItems(id) {
    var list = app.avatarsOf(id), out = [];
    out.push({ key: 'avatar', label: '化身を作る', shortcut: 'Ctrl+D', action: function () { app.avatarSelection(); } });
    out.push(gate(list.length < 2 ? '化身がありません' : lockReason([id]), { key: 'unlink', label: '化身を解く', shortcut: 'Ctrl+Shift+D', action: function () { app.unlinkSelection(); } }));
    if (list.length > 1) {
      var N = nodes();
      out.push({ key: 'goto', label: '他の化身へ移動', submenu: list.filter(function (x) { return x !== id; }).map(function (x, i) {
        var par = N[x].parent !== 'root' && N[N[x].parent] ? '「' + short(N[x].parent) + '」の中' : 'シート上';
        return { key: 'goto-' + i, label: par, action: function () { app.jumpToNode(x); } };
      }) });
    }
    return out;
  }

  // the shared palette: '' = 標準 (the original look); used by lines, boxes, text and group tints
  VT.PALETTE = [['', '標準'], ['#000000', '黒'], ['#6b7280', '灰'], ['#ffffff', '白'], ['#e5484d', '赤'], ['#f76b15', '橙'],
    ['#f5c518', '黄'], ['#30a46c', '緑'], ['#12a594', '青緑'], ['#2b7de9', '青'], ['#8e4ec6', '紫'], ['#e93d82', '桃']];

  // Shared value of f over xs: the value if all agree, undefined if they differ.
  function shared(xs, f) {
    var v, first = true;
    for (var i = 0; i < xs.length; i++) {
      var y = f(xs[i]);
      if (first) { v = y; first = false; } else if (v !== y) return undefined;
    }
    return v;
  }
  // colour submenu: current = shared value ('' = 標準, undefined = mixed); apply(valueOrNull)
  function colorItems(prefix, current, apply, why, extra) {
    if (app.styleops) return app.styleops.colorItems(prefix, current, apply, why, extra); // colour book: recent / sheet / standard cells (styleops.js)
    var out = [];
    VT.PALETTE.forEach(function (c, i) {
      out.push(gate(why, { key: prefix + '-' + i, label: c[1], swatch: c[0], checked: current === c[0], action: function () { apply(c[0] || null); } }));
    });
    (extra || []).forEach(function (x) {
      out.push(gate(why, { key: prefix + '-' + x[2], label: x[1], swatch: '', checked: current === x[0], action: function () { apply(x[0]); } }));
    });
    out.push({ separator: true });
    out.push(gate(why, { key: prefix + '-custom', label: '色を指定…', action: function () { pickColor(current, function (v) { apply(v); }); } }));
    return out;
  }
  function optItems(prefix, opts, current, apply, why) { // opts: [[value, label, keyPart]]; value null = the default
    return opts.map(function (o) {
      return gate(why, { key: prefix + '-' + o[2], label: o[1], checked: current === (o[0] === null ? '' : o[0]), action: function () { apply(o[0]); } });
    });
  }
  var WIDTH_OPTS = [[0, 'なし（0）', '0'], [1, '細（1）', '1'], [null, '標準', 'std'], [4, '太（4）', '4'], [6, '極太（6）', '6']];
  var STYLE_OPTS = [[null, '実線', 'solid'], ['dashed', '破線', 'dashed'], ['dotted', '点線', 'dotted']];
  var FONT_OPTS = [[null, '標準（システム UI）', 'ui'], ['gothic', 'ゴシック', 'gothic'], ['mincho', '明朝', 'mincho'], ['mono', '等幅', 'mono'], ['hand', '手書き風', 'hand']];
  var SIZE_OPTS = [[12, '小（12）', '12'], [null, '標準（14）', '14'], [18, '大（18）', '18'], [24, '特大（24）', '24'], [32, '超特大（32）', '32']];
  var DECO = [['bold', '太字'], ['italic', '斜体'], ['underline', '下線'], ['strike', '取り消し線']];

  // フォント / 文字色 (text boxes only) + 背景色 / 枠線 (every node) for these nodes
  function nodeStyleItems(ids, onlyFrame) {
    var N = nodes(), C = app.model.doc.contents, why = lockReason(ids, false);
    var texts = ids.filter(function (i) { return N[i] && VT.Kinds.can(N[i], 'textStyle'); });
    var cont = function (k, d) { return shared(texts, function (i) { var v = C[N[i].contentId][k]; return v == null ? d : v; }); };
    var whyT = why || (texts.length ? null : 'テキストの箱がありません');
    var out = [];
    if (texts.length && !onlyFrame) {
      var deco = DECO.map(function (d) {
        var on = cont(d[0], false);
        return gate(whyT, { key: 'deco-' + d[0], label: d[1], checked: on === true, action: function () { var p = {}; p[d[0]] = on === true ? null : true; app.setTextAttr(ids, p); } });
      });
      out.push(gate(whyT, { key: 'font', label: 'フォント', submenu: [
        gate(whyT, { key: 'font-family', label: '書体', submenu: optItems('font', FONT_OPTS, cont('font', ''), function (v) { app.setTextAttr(ids, { font: v }); }, whyT) }),
        gate(whyT, { key: 'font-size', label: 'サイズ', submenu: optItems('fsize', SIZE_OPTS, cont('fsize', ''), function (v) { app.setTextAttr(ids, { fsize: v }); }, whyT) }),
        { separator: true }].concat(deco) }));
      out.push(gate(whyT, { key: 'tcolor', label: '文字色', submenu: colorItems('tcolor', cont('tcolor', ''), function (v) { app.setTextAttr(ids, { tcolor: v }); }, whyT) }));
    }
    var bgv = shared(ids, function (i) { var n = N[i], v = n.type === 'group' ? n.color : n.bg; return v == null ? '' : v; });
    out.push(gate(why, { key: 'bg', label: '背景色', submenu: colorItems('bg', bgv, function (v) { app.setNodeAttr(ids, { bg: v }); }, why, [['transparent', '透明', 'transparent']]) }));
    out.push(borderItem(ids, why));
    return out;
  }
  function borderItem(ids, why) {
    var N = nodes(), nd = function (k) { return shared(ids, function (i) { var v = N[i][k]; return v == null ? '' : v; }); };
    return gate(why, { key: 'border', label: '枠線', submenu: [
      gate(why, { key: 'border-color', label: '色', submenu: colorItems('bcolor', nd('bcolor'), function (v) { app.setNodeAttr(ids, { bcolor: v }); }, why) }),
      gate(why, { key: 'border-style', label: '線種', submenu: optItems('bstyle', STYLE_OPTS, nd('bstyle'), function (v) { app.setNodeAttr(ids, { bstyle: v }); }, why) }),
      gate(why, { key: 'border-width', label: '太さ', submenu: optItems('bwidth', WIDTH_OPTS, nd('bwidth'), function (v) { app.setNodeAttr(ids, { bwidth: v }); }, why) })
    ] });
  }

  // ---------- the menus ----------
  function canvasMenu(wp, cp) {
    return [
      { key: 'create', label: 'ここにボックスを作る', action: function () { var id = app.createNodeAt(wp.x, wp.y); app.editor.begin(id, true); } }
    ].concat(VT.Kinds.createItems(app, wp), [ // メモを作る / 文章を作る / クラスを作る ... : one item per creatable kind of the registry
      { key: 'table', label: '表を作る', submenu: app.tableCreateItems(wp) },
      { key: 'frame', label: 'ここに枠を作る', action: function () { app.createFrame(wp.x, wp.y, VT.Frames.DEFAULT_W, VT.Frames.DEFAULT_H); } }, // manual-size group (frames.js)
      { key: 'frame-draw', label: '枠を描く…', action: function () { app.frames.arm(); } },
      { key: 'paste', label: '貼り付け', shortcut: 'Ctrl+V', action: function () { if (app.clipboard) app.clipboard.menuPaste(cp, function () { pasteHere(cp); }); else pasteHere(cp); } }, // VThink boxes (clipboard.js) first, else pictures / text
      { key: 'attach', label: '画像・ファイルを追加…', action: function () { VT.Attach.pick(cp); } },
      { separator: true },
      { key: 'selectall', label: 'すべて選択', shortcut: 'Ctrl+A', action: function () { app.selectAll(); } },
      { separator: true },
      { key: 'undo', label: '元に戻す', shortcut: 'Ctrl+Z', disabled: !app.history.canUndo(), reason: '戻せる操作がありません', action: function () { app.undo(); app.requestRender(); } },
      { key: 'redo', label: 'やり直す', shortcut: 'Ctrl+Y', disabled: !app.history.canRedo(), reason: 'やり直せる操作がありません', action: function () { app.redo(); app.requestRender(); } },
      { separator: true },
      { key: 'view', label: '表示', submenu: [
        { key: 'zoomreset', label: 'ズームをリセット', action: function () { app.zoomReset(); } },
        { key: 'fit', label: '全体を表示', action: function () { app.fitAll(); } },
        { separator: true },
        // the shape a NEW line starts with (sheet setting, shared): three choices; picking the one that is on goes back to straight
        { key: 'newstraight', label: '新しい線は最初から直線にする', checked: app.newEdgeRoute() === 'straight', action: function () { app.setNewEdgeRoute('straight'); } },
        { key: 'neworth', label: '新しい線は最初から直交にする', checked: app.newEdgeRoute() === 'ortho', action: function () { app.setNewEdgeRoute(app.newEdgeRoute() === 'ortho' ? 'straight' : 'ortho'); } },
        { key: 'newcurve', label: '新しい線は最初から曲線にする', checked: app.newEdgeRoute() === 'curve', action: function () { app.setNewEdgeRoute(app.newEdgeRoute() === 'curve' ? 'straight' : 'curve'); } }
      ].concat(VT.Thumbs ? VT.Thumbs.menuItems() : [], VT.LinkNode ? VT.LinkNode.menuItems() : []) } // ホストだけ: Office でのサムネイル作成の ON/OFF (Office があるときだけ出る)
    ]);
  }

  function pasteHere(cp) {
    var A = VT.Attach, cb = navigator.clipboard, hinted = false;
    function hint() { if (!hinted) { hinted = true; app.toast('ブラウザが許可していないため、Ctrl+V で貼り付けてください'); } }
    if (!cb || !cb.read) { hint(); return; }
    var timer = setTimeout(hint, 1500);
    cb.read().then(function (items) {
      clearTimeout(timer);
      var did = false;
      items.forEach(function (it) {
        var img = it.types.filter(function (t) { return /^image\//.test(t); })[0], hasText = it.types.indexOf('text/plain') >= 0;
        if (img && hasText) { // Excel puts a picture next to the text: tab-separated text wins (a table)
          did = true;
          it.getType('text/plain').then(function (b) { return b.text(); }).then(function (t) {
            if (VT.Table.parseTSV(t)) A.addText(t, cp);
            else it.getType(img).then(function (b) { A.addFiles([new File([b], 'clipboard.' + img.split('/')[1], { type: img })], cp); });
          });
        } else if (img) { did = true; it.getType(img).then(function (b) { A.addFiles([new File([b], 'clipboard.' + img.split('/')[1], { type: img })], cp); }); }
        else if (it.types.indexOf('text/plain') >= 0) { did = true; it.getType('text/plain').then(function (b) { return b.text(); }).then(function (t) { A.addText(t, cp); }); }
      });
      if (!did) app.toast('クリップボードに貼れるものがありません');
    }, function () { clearTimeout(timer); hint(); });
  }

  // The menu of a box of ANY kind: the base box's items, with the kind's hooks (kinds.js): editItems (what "編集"
  // does), extraItems (after "線を引く…"), frameOnly (style menu without text), and a free `menu(ctx, items, id)`
  // hook per kind of the chain (base -> derived). A new kind gets move / avatar / style / group / line / delete for free.
  function boxMenu(id, cp) {
    var n = nodes()[id], k = VT.Kinds.get(n), items = [];
    var ctx = { app: app, gate: gate, lockReason: lockReason, short: short, cp: cp, colorItems: colorItems };
    if (k.editItems) items = items.concat(k.editItems(ctx, id));
    else items.push(gate(lockReason([id]), { key: 'edit', label: '編集', shortcut: 'Enter / F2', action: function () { app.editor.begin(id, false); } }));
    if (k.avatar) items = items.concat(avatarItems(id));
    var cp0 = centerOfParent(id);
    if (cp0) items.push(cp0);
    items.push({ separator: true });
    items = items.concat(nodeStyleItems([id], !!k.frameOnly));
    items.push({ separator: true });
    items.push(groupItem([id]));
    items.push(lineItem(id, cp));
    if (k.extraItems) items = items.concat(k.extraItems(ctx, id));
    items.push({ separator: true });
    items.push(deleteItem([id]));
    VT.Kinds.chain(n.type).forEach(function (kk) { if (Object.prototype.hasOwnProperty.call(kk, 'menu') && kk.menu) kk.menu(ctx, items, id); });
    return items;
  }


  function groupMenu(gid, cp) {
    var N = nodes(), g = N[gid], act = g.layoutActive || 'free', dir = (g.layout && g.layout.tree && g.layout.tree.direction) || 'right';
    var why = lockReason([gid], false), items = [];
    items.push(gate(why, { key: 'rename', label: '名前を変更', shortcut: 'Enter / F2', action: function () { app.editor.begin(gid, false); } }));
    var L = function (key, label, kind, d) {
      var on = act === kind && (kind !== 'tree' || dir === (d || 'right'));
      return gate(why, { key: key, label: label, checked: on, action: function () { app.setGroupLayout(gid, kind, d); } });
    };
    items.push(gate(why, { key: 'layout', label: 'レイアウト', submenu: [
      L('layout-free', '自由', 'free'), L('layout-radial', 'マインドマップ', 'radial'),
      L('layout-tree-right', 'ツリー→', 'tree', 'right'), L('layout-tree-down', 'ツリー↓', 'tree', 'down'), L('layout-grid', 'グリッド', 'grid')
    ] }));
    // center / root: the selected box inside this group (else the most connected one)
    // (only when such a box is selected: right-clicking a box of the group offers 「中心にする」 itself, review A-10)
    var pick = app.selectedNodeIds().filter(function (k) { return N[k] && N[k].parent === gid; }).sort()[0];
    if (pick) items.push(gate(why, {
      key: 'center', label: '中心を「' + short(pick) + '」にする', action: function () { app.setGroupLayout(gid, act === 'tree' ? 'tree' : 'radial', dir, pick); }
    }));
    var cp0 = centerOfParent(gid);
    if (cp0) items.push(cp0);
    items.push({ separator: true });
    // frame (frames.js): manual size, title position, fill density, corner radius (colour / frame line: below)
    if (g.fixed) {
      var noKids = G.childrenOf(N, gid).length ? null : '中身が無い枠は、中身の大きさに合わせられません（自動サイズだと空のとき消えます）';
      items.push(gate(why || noKids, { key: 'frame-auto', label: '枠を自動サイズに戻す', action: function () { app.setFrameFixed(gid, false); } }));
      items.push(gate(why || noKids, { key: 'frame-fit', label: '内容に合わせる', action: function () { app.fitFrame(gid); } }));
    } else {
      items.push(gate(why || app.frameFixReason(gid), { key: 'frame-fix', label: '枠のサイズを固定', action: function () { app.setFrameFixed(gid, true); } }));
    }
    var F = VT.Frames, fa = function (k) { return g[k] == null ? '' : g[k]; };
    items.push(gate(why, { key: 'tpos', label: '題の位置', submenu: optItems('tpos', F.TPOS, fa('tpos'), function (v) { app.setFrameAttr([gid], { tpos: v }); }, why) }));
    items.push(gate(why, { key: 'fill', label: '塗りの濃さ', submenu: optItems('fillop', F.FILLS, fa('fillop'), function (v) { app.setFrameAttr([gid], { fillop: v }); }, why) }));
    items.push(gate(why, { key: 'radius', label: '角丸', submenu: optItems('rx', F.RADII, fa('rx'), function (v) { app.setFrameAttr([gid], { rx: v }); }, why) }));
    items.push({ separator: true });
    items.push(gate(why, { key: 'ungroup', label: 'グループを解く', shortcut: 'Ctrl+Shift+G', action: function () { app.ungroupSelection(); } }));
    items.push(gate(why, { key: 'color', label: '色', submenu: colorItems('color', g.color || '', function (v) { app.setGroupColor(gid, v || ''); }, why) }));
    items.push(borderItem([gid], why));
    items.push(lineItem(gid, cp));
    items.push({ separator: true });
    items.push(deleteItem([gid]));
    return items;
  }

  function multiMenu(ids) {
    var N = nodes(), a = alignItems(), items = [];
    items.push({ header: ids.length + ' 個を選択中' });
    items.push(groupItem(ids));
    var plain = ids.filter(function (id) { return VT.Kinds.can(N[id], 'avatar'); });
    items.push(gate(plain.length ? null : '化身にできる箱（グループ以外）がありません', { key: 'avatar', label: '化身を作る', shortcut: 'Ctrl+D', action: function () { app.avatarSelection(); } }));
    items.push({ separator: true });
    items = items.concat(nodeStyleItems(ids));
    var bm = VT.Badges && VT.Badges.multiItem({ app: app, gate: gate, lockReason: lockReason }, ids); // バッジを付ける for all selected boxes (badges.js)
    if (bm) items.push(bm);
    if (VT.Icons) items = items.concat(VT.Icons.flipItems({ gate: gate, lockReason: lockReason }, ids)); // 左右反転 / 上下反転 of the selected icons (icons.js)
    items.push({ separator: true });
    items.push({ key: 'align', label: '揃える', submenu: a.align });
    items.push({ key: 'distribute', label: '等間隔', submenu: a.dist });
    items.push({ separator: true });
    items.push(deleteItem(ids));
    return items;
  }

  // A right click on one of several selected lines changes all of them at once.
  function edgeMenu(eid) {
    var sel = app.sel.edgeIds(), targets = sel.indexOf(eid) >= 0 ? sel : [eid];
    var held = null;
    targets.forEach(function (t) { var l = app.presence.lockedByOther(t); if (l && !held) held = l.name + ' さんがラベルを編集中です'; });
    var cur = function (attr, dflt) { // the shared current value of the targets, or null when they differ
      var v = null, first = true;
      targets.forEach(function (t) {
        var e = app.model.edge(t), x = VT.EdgeKinds.attr(e, attr); if (x == null) x = dflt; // the edge's value, else its kind's default
        if (first) { v = x; first = false; } else if (v !== x) v = null;
      });
      return v;
    };
    var ecol = cur('color', ''), rt = cur('route', 'straight');
    var bent = targets.some(function (t) { return Array.isArray(app.model.edge(t).waypoints); }); // a hand-bent route among them
    var V = VT.View, dir = cur('dir', 'forward'), st = cur('style', 'solid'), wd = cur('width', 2);
    if (st !== null && V.EDGE_STYLES.indexOf(st) < 0) st = 'solid';
    if (wd !== null && V.EDGE_WIDTHS.indexOf(Number(wd)) < 0) wd = 2;
    var mk = function (key, label, attr, val, now) {
      return gate(held, { key: key, label: label, checked: now === val, action: function () { var p = {}; p[attr] = val; app.setEdgeAttr(targets, p); } });
    };
    var n = targets.length > 1 ? ' （' + targets.length + ' 本）' : '';
    var items = [
      gate(held, { key: 'label', label: 'ラベルを編集', shortcut: 'Enter / F2', action: function () { app.editor.beginEdge(eid); } }),
      gate(held, { key: 'style', label: '線種' + n, submenu: [mk('style-solid', '実線', 'style', 'solid', st), mk('style-dashed', '破線', 'style', 'dashed', st), mk('style-dotted', '点線', 'style', 'dotted', st)] }),
      gate(held, { key: 'width', label: '太さ' + n, submenu: [mk('width-1', '細（1）', 'width', 1, Number(wd)), mk('width-2', '標準（2）', 'width', 2, Number(wd)), mk('width-4', '太（4）', 'width', 4, Number(wd)), mk('width-6', '極太（6）', 'width', 6, Number(wd))] }),
      gate(held, { key: 'arrow', label: '矢印' + n, submenu: [mk('arrow-none', 'なし', 'dir', 'none', dir), mk('arrow-forward', '終点へ →', 'dir', 'forward', dir), mk('arrow-backward', '始点へ ←', 'dir', 'backward', dir), mk('arrow-both', '両方向 ↔', 'dir', 'both', dir)] }),
      gate(held, { key: 'ecolor', label: '色' + n, submenu: colorItems('ecolor', ecol === null ? undefined : ecol, function (v) { app.setEdgeAttr(targets, { color: v }); }, held) }),
      // the shape of the line (E1): a straight line, an orthogonal one (horizontal / vertical segments only, routed around the boxes;
      // select it and drag the square handles to bend it) or a curve (route.js: a smooth S / arc; select it and drag the round handle
      // in the middle to bend it). Changing the shape drops a hand-bent route.
      gate(held, { key: 'route', label: '線の形' + n, submenu: [
        gate(held, { key: 'route-straight', label: '直線', checked: rt === 'straight', action: function () { app.setEdgeAttr(targets, { route: 'straight', waypoints: null }); } }),
        gate(held, { key: 'route-ortho', label: '直交（折れ線）', checked: rt === 'ortho', action: function () { app.setEdgeAttr(targets, { route: 'ortho', waypoints: null }); } }),
        gate(held, { key: 'route-curve', label: '曲線', checked: rt === 'curve', action: function () { app.setEdgeAttr(targets, { route: 'curve', waypoints: null }); } }),
        { separator: true },
        gate(held, { key: 'route-auto', label: '経路を自動に戻す', disabled: !bent, reason: '手で曲げた経路がありません', action: function () { app.setEdgeAttr(targets, { waypoints: null }); app.toast('経路を自動に戻しました'); } })
      ] }),
      { separator: true },
      gate(held, { key: 'delete', label: '削除', shortcut: 'Delete', danger: true, action: function () { app.deleteWithToast(); } })
    ];
    // edge kinds (kinds.js VT.EdgeKinds): the kind's menu hook may add / change items (base -> derived)
    var ectx = { app: app, gate: gate, held: held };
    VT.EdgeKinds.chain(app.model.edge(eid)).forEach(function (kk) { if (Object.prototype.hasOwnProperty.call(kk, 'menu') && kk.menu) kk.menu(ectx, items, targets); });
    return items;
  }

  VT.Kinds.extend('group', { nodeMenu: groupMenu });
  VT.Kinds.extend('table', { nodeMenu: function (id, cp) { return app.tableMenu(id, cp); } });

  // ---------- entry point (called by interaction.js on a right click without movement) ----------
  function openFor(e, h) {
    app.editor.commit();
    var cp = { x: e.clientX, y: e.clientY }, wp = VT.Attach.clientToWorld(cp), items;
    var id = h && (h.nodeId || null);
    if (h && h.kind === 'tpart') { // a cell, row or column of a table (stage 5)
      if (!app.sel.has('node', h.nodeId)) app.sel.only('node', h.nodeId);
      items = app.tablePartMenu(h, cp);
    } else if (h && h.kind === 'edge') {
      if (!app.sel.has('edge', h.edgeId)) app.sel.only('edge', h.edgeId);
      items = edgeMenu(h.edgeId);
    } else if (id && nodes()[id]) {
      if (!app.sel.has('node', id)) app.sel.only('node', id); // standard: an unselected object is selected first
      var ids = app.selectedNodeIds();
      if (ids.length > 1) items = multiMenu(ids);
      else {
        var nk = VT.Kinds.get(nodes()[id]); items = nk.nodeMenu ? nk.nodeMenu(id, cp) : boxMenu(id, cp); // a kind may own its whole menu (group, table)
        if (h.innerId && VT.InnerUI) items = VT.InnerUI.menuItems(app, h, items); // right click on an inner node (a marked range of the text): 内部ノード化を解除
      }
    } else {
      app.sel.clear();
      items = canvasMenu(wp, cp);
    }
    app.requestRender();
    if (app.styleops && !(h && h.kind === 'tpart')) items = app.styleops.decorate(items); // 書式コピー / スタイル / 複製 (styleops.js)
    if (app.clipboard && !(h && h.kind === 'tpart')) items = app.clipboard.decorate(items, cp); // コピー / 切り取り / 貼り付け (clipboard.js)
    menu.show(cp.x, cp.y, items);
  }

  app.menus = { menu: menu, openFor: openFor };
};
