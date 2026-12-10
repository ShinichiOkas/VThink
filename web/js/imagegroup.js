// Image groups (S7): a picture that is also a GROUP, so marks and notes (lines, polygons, boxes, memos, icons ...) can be
// drawn on it and lines (edges) attached to them. Purpose: annotate a figure / screenshot.
//
// A picture node (type 'image', from a file or a paste) is turned into an image group by changing its `type` to 'group' and
// adding  fixed: true  (a manual-size frame, groups.js / frames.js: stays when empty, children keep absolute coordinates, move
// with it) and  imgg: true  (this module's marker). Its content (hash / name / mime ...) is the same one, so the picture is
// drawn from it: a stretched <image> (preserveAspectRatio none: the box IS the picture, so a mark sits on the same spot of the
// picture whatever the box size) in its own layer '#layer-imggroups' BELOW the group layer, grabbed like any group (class
// group-grab). Title strip and layout tag are hidden (CSS). Everything else is the existing group: nesting, membership by
// drawing / dropping inside it, delete with the insides, undo, sync, locks, lines attached to the group or to any mark.
//
//   Turning it on   the small 「注釈を書き込む」 button over a selected picture, the right-click item of a picture, or simply
//                   drawing a line / polygon / polyline over a picture (shapetools.js: same undo step as the mark).
//   Turning it off  right-click 注釈の書き込みをやめる（画像に戻す）, or Ctrl+Shift+G: back to an `image` node; the marks
//                   are released onto the sheet (they stay where they are). One undo step.
//   Resizing        4 corner handles (the frame's, ratio kept unless Shift). Marks FOLLOW (default; right-click 注釈をリサイズに
//                   追従させる, attr nofollow): lines / polygons / frames scale with the picture, boxes / memos / icons keep their
//                   size and their CENTRE keeps its relative place. The children are written in the same batch as the group's
//                   size, from the snapshot taken at the start of the drag (interaction.js mode 'resize').
//   igo: true       set once a picture has been an image group: its picture stays BELOW the other nodes even after turning the
//                   group off, so the marks released onto the sheet are not covered by the picture's new <g>.
// Installed after main.js (needs VT.app and the menus).
var VT = window.VT || (window.VT = {});

VT.ImageGroup = (function () {
  var IG = {}, K = VT.Kinds, G = VT.Groups;

  VT.injectCss('s7-imggroup-css',
    '.group.imggroup .group-title-bg,.group.imggroup .group-title,.group.imggroup .group-layout-tag{display:none}' +
    '.group.imggroup .group-outline{fill:none;stroke:transparent}' +
    '.group.imggroup.selected .group-outline{stroke:#2b7de9}' +
    '.group.imggroup.drop-target .group-outline{fill:none;stroke:#2b7de9;stroke-dasharray:6 4}' +
    '.imgg-img{cursor:move}' +
    '.imgg-btn{position:absolute;z-index:14;display:none;font:inherit;font-size:12px;padding:3px 10px;cursor:pointer;border:1px solid #2b7de9;background:#fff;color:#1f4f99;border-radius:12px;box-shadow:0 1px 5px rgba(0,0,0,.18)}' +
    '.imgg-btn:hover{background:#2b7de9;color:#fff}');

  function nodes() { return VT.app.model.doc.nodes; }

  // ---------- on / off ----------
  // ops that make picture node `id` an image group (used on its own and inside the batch of a mark drawn on a picture)
  IG.wrapOps = function (app, id) {
    return [{ type: 'updateNode', id: id, patch: { type: 'group', fixed: true, imgg: true, igo: true } }];
  };
  // ops that turn image group `gid` back into a picture; its children go to the group's parent in the same batch
  IG.unwrapOps = function (app, gid) {
    var N = nodes(), g = N[gid], ops = [];
    G.childrenOf(N, gid).forEach(function (c) { ops.push({ type: 'updateNode', id: c, patch: { parentId: g.parent || 'root' } }); });
    ops.push({ type: 'updateNode', id: gid, patch: { type: 'image', fixed: null, imgg: null } });
    return ops;
  };
  IG.isImageGroup = function (n) { return !!(n && n.type === 'group' && n.imgg); };

  // ---------- drawing the picture of every image group ----------
  IG.render = function (view, model, ui, cam) {
    var L = view.layerImgGroups;
    if (!L) {
      L = view.layerImgGroups = document.createElementNS(VT.View.NS, 'g');
      L.setAttribute('id', 'layer-imggroups');
      view.layerGroups.parentNode.insertBefore(L, view.layerGroups);
      view.imggEls = {};
    }
    var N = model.doc.nodes, list = [], seen = {}, id;
    for (id in N) if (IG.isImageGroup(N[id])) list.push(N[id]);
    list.sort(function (a, b) { return a.depth - b.depth || (a.id < b.id ? -1 : 1); }); // the same order as the groups themselves
    var prev = null;
    list.forEach(function (n) {
      var c = model.doc.contents[n.contentId], el = view.imggEls[n.id];
      seen[n.id] = true;
      if (!el) {
        el = view.imggEls[n.id] = view.el('image', { 'class': 'imgg-img group-grab', 'data-node-id': n.id, preserveAspectRatio: 'none' });
        el.addEventListener('load', function () { el.setAttribute('data-loaded', '1'); });
        el.addEventListener('error', function () { el.setAttribute('data-error', '1'); });
      }
      var want = prev ? prev.nextSibling : L.firstChild;
      if (want !== el) L.insertBefore(el, want); // keep the order, never re-insert an element that is already in place
      prev = el;
      el.setAttribute('x', n.x); el.setAttribute('y', n.y); el.setAttribute('width', Math.max(1, n.w)); el.setAttribute('height', Math.max(1, n.h));
      var href = c && VT.Attach.okHash(c.hash) ? VT.Attach.blobUrl(c, false) : '';
      if (el.getAttribute('href') !== href) { el.removeAttribute('data-loaded'); el.setAttribute('href', href); }
    });
    for (id in view.imggEls) if (!seen[id]) { L.removeChild(view.imggEls[id]); delete view.imggEls[id]; }
    // a picture that has been an image group stays at the back of the nodes (see igo above)
    for (id in view.nodeEls) {
      var nn = N[id], g = view.nodeEls[id];
      if (nn && nn.igo && nn.type === 'image' && !g._igo) { g._igo = true; view.layerNodes.insertBefore(g, view.layerNodes.firstChild); }
    }
  };

  // ---------- following the resize of the picture (interaction.js mode 'resize') ----------
  // The descendants as they are stored when the drag starts: {id, x, y, w, h, mode}; mode 'scale' (marks, frames: the whole
  // rectangle scales) | 'center' (boxes, memos ...: the centre keeps its relative place, the size stays).
  IG.snapshot = function (app, n) {
    var N = nodes(), out = [];
    G.descendants(N, n.id).forEach(function (id) {
      var d = N[id], p = N[d.parent], k = K.get(d);
      if (!d || (p && p.id !== n.id && G.isLive(p))) return; // laid out by a mind map / tree / grid: not ours to move
      if (d.type === 'group') {
        if (!d.fixed) return; // an automatic group follows its children
        out.push({ id: id, x: d.sx, y: d.sy, w: d.sw || d.w, h: d.sh || d.h, mode: 'scale' });
      } else if (k.scalesWithParent) out.push({ id: id, x: d.sx, y: d.sy, w: d.w, h: d.h, mode: 'scale' });
      else out.push({ id: id, x: d.sx, y: d.sy, w: d.w, h: d.h, mode: 'center' });
    });
    return out;
  };
  function r2(v) { return Math.round(v * 100) / 100; }
  // updateNode ops that put the snapshot's nodes at their places for the picture rectangle r (the drawn {x, y, w, h})
  IG.followOps = function (app, d, r) {
    if (!d.kids || !d.kids.length) return [];
    var S0 = { x: d.start.x - d.sdelta.x, y: d.start.y - d.sdelta.y, w: d.start.w, h: d.start.h }, R = { x: r.x - d.sdelta.x, y: r.y - d.sdelta.y, w: r.w, h: r.h };
    var kx = S0.w > 0 ? R.w / S0.w : 1, ky = S0.h > 0 ? R.h / S0.h : 1;
    return d.kids.map(function (k) {
      var patch;
      if (k.mode === 'scale') patch = { x: r2(R.x + (k.x - S0.x) * kx), y: r2(R.y + (k.y - S0.y) * ky), w: Math.max(1, r2(k.w * kx)), h: Math.max(1, r2(k.h * ky)) };
      else patch = { x: r2(R.x + (k.x + k.w / 2 - S0.x) * kx - k.w / 2), y: r2(R.y + (k.y + k.h / 2 - S0.y) * ky - k.h / 2) };
      return { type: 'updateNode', id: k.id, patch: patch };
    });
  };
  // the ops that put every snapshot node back (a resize that lost its lock)
  IG.restoreOps = function (app, d) {
    return (d.kids || []).filter(function (k) { return app.model.node(k.id); }).map(function (k) {
      return { type: 'updateNode', id: k.id, patch: k.mode === 'scale' ? { x: k.x, y: k.y, w: k.w, h: k.h } : { x: k.x, y: k.y } };
    });
  };

  // ---------- installation (needs the app) ----------
  var app = VT.app;
  if (!app) return IG;

  IG.open = function (id) {
    var n = app.model.node(id), c = n && app.model.doc.contents[n.contentId];
    if (c && VT.Attach.okHash(c.hash)) window.open(VT.Attach.blobUrl(c, false), '_blank');
  };

  IG.convert = function (id) {
    var n = app.model.node(id);
    if (!n || n.type !== 'image') return false;
    if (app.deniedByLock(id)) return false;
    app.editor.commit();
    app.history.mark();
    app.model.apply({ type: 'batch', ops: IG.wrapOps(app, id) });
    app.sel.only('node', id);
    app.requestRender();
    app.toast('画像に注釈を書き込めます。左の 直線・多角形・ボックスなどを画像の上に置くと、画像の子になります');
    return true;
  };

  IG.unwrap = function (id) {
    var n = nodes()[id];
    if (!IG.isImageGroup(n)) return false;
    if (app.deniedByLock(id)) return false;
    var kids = G.childrenOf(nodes(), id).length;
    app.editor.commit();
    app.history.mark();
    app.model.apply({ type: 'batch', ops: IG.unwrapOps(app, id) });
    app.sel.only('node', id);
    app.requestRender();
    app.toast(kids ? '画像に戻しました（注釈 ' + kids + ' 個は、シートの上にそのまま残ります）' : '画像に戻しました');
    return true;
  };

  IG.setFollow = function (id, on) {
    app.setNodeAttr([id], { nofollow: on ? null : true });
    app.toast(on ? '注釈は、画像のリサイズに追従します' : '注釈は、画像のリサイズに追従しません（その場に残ります）');
  };

  // a double-click / Enter / F2 on an image group opens the picture (like a picture node), it does not edit a title
  var begin = VT.Editor.prototype.begin;
  VT.Editor.prototype.begin = function (nodeId) {
    var n = this.app.model.node(nodeId);
    if (IG.isImageGroup(n)) { IG.open(nodeId); return; }
    return begin.apply(this, arguments);
  };

  // Ctrl+Shift+G on an image group turns it back into a picture (it must not delete the picture)
  var ungroup = app.ungroupSelection;
  app.ungroupSelection = function () {
    var N = nodes(), ids = app.selectedNodeIds(), mine = ids.filter(function (id) { return IG.isImageGroup(N[id]); });
    if (!mine.length) return ungroup.apply(this, arguments);
    var others = ids.filter(function (id) { return mine.indexOf(id) < 0 && N[id].type === 'group'; });
    mine.forEach(function (id) { IG.unwrap(id); });
    if (others.length) { app.sel.clear(); others.forEach(function (id) { app.sel.add('node', id); }); ungroup.apply(this, arguments); }
  };

  // ---------- menus ----------
  function lockWhy(id) { var l = app.presence.lockedByOther(id); return l ? l.name + ' さんが操作中です' : null; }
  function gate(why, item) { if (why) { item.disabled = true; item.reason = why; } return item; }
  function toolItems(why) {
    return [['draw-line', '直線を描く'], ['draw-polygon', '多角形を描く'], ['draw-polyline', '折れ線を描く']].map(function (t) {
      return gate(why, { key: 'imgg-' + t[0], label: t[1], action: function () {
        var it = VT.ToolPalette.custom.filter(function (c) { return c.key === t[0]; })[0];
        if (it) VT.ToolPalette.choose(it, false);
      } });
    });
  }
  function groupMenu(id, cp) {
    var n = nodes()[id], why = lockWhy(id), c = app.model.doc.contents[n.contentId];
    var items = [
      gate(why, { key: 'imgg-off', label: '注釈の書き込みをやめる（画像に戻す）', shortcut: 'Ctrl+Shift+G', action: function () { IG.unwrap(id); } }),
      gate(why, { key: 'imgg-follow', label: '注釈をリサイズに追従させる', checked: !n.nofollow, action: function () { IG.setFollow(id, !!n.nofollow); } }),
      { separator: true }
    ].concat(toolItems(why), [
      { separator: true },
      { key: 'imgg-open', label: '開く（新しいタブ）', action: function () { IG.open(id); } },
      { key: 'download', label: 'ダウンロード', disabled: !(c && c.hash), action: function () { VT.Attach.download(id); } },
      { key: 'link', label: '線を引く…', action: function () { app.interaction.startLinkFrom(id, cp.x, cp.y); } },
      { separator: true },
      gate(why, { key: 'delete', label: '削除（注釈ごと）', shortcut: 'Delete', danger: true, action: function () { app.deleteWithToast(); } })
    ]);
    return items;
  }
  var prevGroupMenu = K.specs.group.nodeMenu;
  K.extend('group', { nodeMenu: function (id, cp) { var n = nodes()[id]; return IG.isImageGroup(n) ? groupMenu(id, cp) : prevGroupMenu.call(this, id, cp); } });
  // a picture node: 注釈を書き込む
  K.extend('image', { menu: function (ctx, items, id) {
    var why = ctx.lockReason([id]), at = -1;
    items.forEach(function (it, i) { if (it.key === 'link') at = i; });
    var add = [ctx.gate(why, { key: 'imgg-on', label: '注釈を書き込む（画像をグループにする）', action: function () { IG.convert(id); } })];
    items.splice(at >= 0 ? at + 1 : items.length, 0, add[0]);
  } });

  // ---------- the 「注釈を書き込む」 button over a selected picture ----------
  var btn = document.createElement('button');
  btn.type = 'button'; btn.id = 'imgg-btn'; btn.className = 'imgg-btn';
  btn.textContent = '✎ 注釈を書き込む';
  btn.title = 'この画像の上に直線・多角形・ボックスなどを書き込めるようにする（画像がグループになります）';
  btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
  btn.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  btn.addEventListener('click', function () { var id = btn.getAttribute('data-node-id'); if (id) IG.convert(id); });
  document.body.appendChild(btn);
  IG.updateButton = function () {
    var ids = app.sel.nodeIds(), n = ids.length === 1 ? nodes()[ids[0]] : null;
    if (!n || n.type !== 'image' || app.editor.isEditing() || app.presence.lockedByOther(n.id) || (app.interaction && app.interaction.mode === 'resize')) { btn.style.display = 'none'; return; }
    var cam = app.camera, y = cam.y + n.y * cam.k - 30;
    btn.setAttribute('data-node-id', n.id);
    btn.style.display = 'block';
    btn.style.left = Math.max(4, cam.x + n.x * cam.k) + 'px';
    btn.style.top = (y < 50 ? cam.y + n.y * cam.k + 6 : y) + 'px';
  };
  var rr = app.requestRender;
  app.requestRender = function () { rr(); IG.updateButton(); };

  app.imageGroup = IG;
  app.requestRender();
  return IG;
})();
