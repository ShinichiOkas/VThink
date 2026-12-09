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
    var t = (app.model.textOf(id) || '').replace(/\s+/g, ' ').trim();
    return t.length > 14 ? t.slice(0, 13) + '…' : t;
  }
  function sel(ids) {
    app.sel.clear();
    ids.forEach(function (i) { if (nodes()[i]) app.sel.add('node', i); });
  }

  // ---------- locks (silent versions of what interaction does with a toast) ----------
  // Why `ids` (and what is inside them / what contains them) cannot be changed right now, or null.
  function lockReason(ids, includeInside) {
    var N = nodes(), seen = {};
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i], all = [id];
      if (includeInside && N[id] && N[id].type === 'group') all = all.concat(G.descendants(N, id));
      for (var j = 0; j < all.length; j++) {
        var l = app.presence.lockedByOther(all[j]);
        if (l) return l.name + ' さんが操作中です';
      }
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
    return lockReason(ids, true);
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
    width: { 1: '太さ: 細', 2: '太さ: 標準', 4: '太さ: 太', 6: '太さ: 極太' }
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

  // delete with a confirmation by toast (and Ctrl+Z), never by a dialog
  app.deleteWithToast = function () {
    var N = nodes(), n = app.selectedNodeIds().length + app.sel.edgeIds().length;
    var hasGroup = app.selectedNodeIds().some(function (id) { return N[id] && N[id].type === 'group'; });
    app.deleteSelection();
    app.toast((hasGroup ? 'グループを中身ごと消しました' : n + ' 個を消しました') + '（Ctrl+Z で戻せます）');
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

  // ---------- the menus ----------
  function canvasMenu(wp, cp) {
    return [
      { key: 'create', label: 'ここにボックスを作る', action: function () { var id = app.createNodeAt(wp.x, wp.y); app.editor.begin(id, true); } },
      { key: 'paste', label: '貼り付け', shortcut: 'Ctrl+V', action: function () { pasteHere(cp); } },
      { key: 'attach', label: '画像・ファイルを追加…', action: function () { VT.Attach.pick(cp); } },
      { separator: true },
      { key: 'selectall', label: 'すべて選択', shortcut: 'Ctrl+A', action: function () { app.selectAll(); } },
      { separator: true },
      { key: 'undo', label: '元に戻す', shortcut: 'Ctrl+Z', disabled: !app.history.canUndo(), reason: '戻せる操作がありません', action: function () { app.undo(); app.requestRender(); } },
      { key: 'redo', label: 'やり直す', shortcut: 'Ctrl+Y', disabled: !app.history.canRedo(), reason: 'やり直せる操作がありません', action: function () { app.redo(); app.requestRender(); } },
      { separator: true },
      { key: 'view', label: '表示', submenu: [
        { key: 'zoomreset', label: 'ズームをリセット', action: function () { app.zoomReset(); } },
        { key: 'fit', label: '全体を表示', action: function () { app.fitAll(); } }
      ] }
    ];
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
        var img = it.types.filter(function (t) { return /^image\//.test(t); })[0];
        if (img) { did = true; it.getType(img).then(function (b) { A.addFiles([new File([b], 'clipboard.' + img.split('/')[1], { type: img })], cp); }); }
        else if (it.types.indexOf('text/plain') >= 0) { did = true; it.getType('text/plain').then(function (b) { return b.text(); }).then(function (t) { A.addText(t, cp); }); }
      });
      if (!did) app.toast('クリップボードに貼れるものがありません');
    }, function () { clearTimeout(timer); hint(); });
  }

  function boxMenu(id, cp) {
    var n = nodes()[id], isAtt = n.type === 'image' || n.type === 'file', items = [];
    if (isAtt) items.push({ key: 'edit', label: n.type === 'image' ? '開く（新しいタブ）' : '取り出す（ダウンロード）', action: function () { VT.Attach.open(id); } });
    else items.push(gate(lockReason([id]), { key: 'edit', label: '編集', shortcut: 'Enter / F2', action: function () { app.editor.begin(id, false); } }));
    items = items.concat(avatarItems(id));
    var cp0 = centerOfParent(id);
    if (cp0) items.push(cp0);
    items.push({ separator: true });
    items.push(groupItem([id]));
    items.push(lineItem(id, cp));
    if (isAtt) {
      items.push({ separator: true });
      if (n.type === 'image') items.push({ key: 'download', label: 'ダウンロード', action: function () { VT.Attach.download(id); } });
      else items.push({ key: 'download', label: '開く／ダウンロード', action: function () { VT.Attach.download(id); } });
    }
    items.push({ separator: true });
    items.push(deleteItem([id]));
    return items;
  }

  var COLORS = [['', 'なし'], ['#2b7de9', '青'], ['#30a46c', '緑'], ['#ca8a04', '黄'], ['#e5484d', '赤'], ['#8e4ec6', '紫']];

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
    var pick = app.selectedNodeIds().filter(function (k) { return N[k] && N[k].parent === gid; }).sort()[0];
    var centerLabel = pick ? '中心を「' + short(pick) + '」にする' : '中心を選択ノードにする';
    items.push(gate(why || (pick ? null : 'このグループの中の箱を選んでから右クリックしてください'), {
      key: 'center', label: centerLabel, action: function () { app.setGroupLayout(gid, act === 'tree' ? 'tree' : 'radial', dir, pick); }
    }));
    var cp0 = centerOfParent(gid);
    if (cp0) items.push(cp0);
    items.push({ separator: true });
    items.push(gate(why, { key: 'ungroup', label: 'グループを解く', shortcut: 'Ctrl+Shift+G', action: function () { app.ungroupSelection(); } }));
    items.push(gate(why, { key: 'color', label: '色', submenu: COLORS.map(function (c, i) {
      return gate(why, { key: 'color-' + i, label: c[1], swatch: c[0], checked: (g.color || '') === c[0], action: function () { app.setGroupColor(gid, c[0]); } });
    }) }));
    items.push(lineItem(gid, cp));
    items.push({ separator: true });
    items.push(deleteItem([gid]));
    return items;
  }

  function multiMenu(ids) {
    var N = nodes(), a = alignItems(), items = [];
    items.push({ header: ids.length + ' 個を選択中' });
    items.push(groupItem(ids));
    var plain = ids.filter(function (id) { return N[id].type !== 'group'; });
    items.push(gate(plain.length ? null : '化身にできる箱（グループ以外）がありません', { key: 'avatar', label: '化身を作る', shortcut: 'Ctrl+D', action: function () { app.avatarSelection(); } }));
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
        var e = app.model.edge(t), x = e && e[attr] != null ? e[attr] : dflt;
        if (first) { v = x; first = false; } else if (v !== x) v = null;
      });
      return v;
    };
    var V = VT.View, dir = cur('dir', 'forward'), st = cur('style', 'solid'), wd = cur('width', 2);
    if (st !== null && V.EDGE_STYLES.indexOf(st) < 0) st = 'solid';
    if (wd !== null && V.EDGE_WIDTHS.indexOf(Number(wd)) < 0) wd = 2;
    var mk = function (key, label, attr, val, now) {
      return gate(held, { key: key, label: label, checked: now === val, action: function () { var p = {}; p[attr] = val; app.setEdgeAttr(targets, p); } });
    };
    var n = targets.length > 1 ? ' （' + targets.length + ' 本）' : '';
    return [
      gate(held, { key: 'label', label: 'ラベルを編集', shortcut: 'Enter / F2', action: function () { app.editor.beginEdge(eid); } }),
      gate(held, { key: 'style', label: '線種' + n, submenu: [mk('style-solid', '実線', 'style', 'solid', st), mk('style-dashed', '破線', 'style', 'dashed', st), mk('style-dotted', '点線', 'style', 'dotted', st)] }),
      gate(held, { key: 'width', label: '太さ' + n, submenu: [mk('width-1', '細（1）', 'width', 1, Number(wd)), mk('width-2', '標準（2）', 'width', 2, Number(wd)), mk('width-4', '太（4）', 'width', 4, Number(wd)), mk('width-6', '極太（6）', 'width', 6, Number(wd))] }),
      gate(held, { key: 'arrow', label: '矢印' + n, submenu: [mk('arrow-none', 'なし', 'dir', 'none', dir), mk('arrow-forward', '終点へ →', 'dir', 'forward', dir), mk('arrow-backward', '始点へ ←', 'dir', 'backward', dir), mk('arrow-both', '両方向 ↔', 'dir', 'both', dir)] }),
      { separator: true },
      gate(held, { key: 'delete', label: '削除', shortcut: 'Delete', danger: true, action: function () { app.deleteWithToast(); } })
    ];
  }

  // ---------- entry point (called by interaction.js on a right click without movement) ----------
  function openFor(e, h) {
    app.editor.commit();
    var cp = { x: e.clientX, y: e.clientY }, wp = VT.Attach.clientToWorld(cp), items;
    var id = h && (h.nodeId || null);
    if (h && h.kind === 'edge') {
      if (!app.sel.has('edge', h.edgeId)) app.sel.only('edge', h.edgeId);
      items = edgeMenu(h.edgeId);
    } else if (id && nodes()[id]) {
      if (!app.sel.has('node', id)) app.sel.only('node', id); // standard: an unselected object is selected first
      var ids = app.selectedNodeIds();
      if (ids.length > 1) items = multiMenu(ids);
      else items = nodes()[id].type === 'group' ? groupMenu(id, cp) : boxMenu(id, cp);
    } else {
      app.sel.clear();
      items = canvasMenu(wp, cp);
    }
    app.requestRender();
    menu.show(cp.x, cp.y, items);
  }

  app.menus = { menu: menu, openFor: openFor };
};
