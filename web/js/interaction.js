// Pointer / keyboard / wheel handling. Modes: 'pan' | 'move' | 'link' | 'marquee' | null.
// Right-drag (or middle-drag, Space+left-drag) pans; left-drag on empty space selects.
var VT = window.VT || (window.VT = {});

VT.Interaction = function (app) {
  this.app = app;
  this.svg = app.svg;
  this.mode = null;
  this.spaceDown = false;
  this.drag = null;
  this.SNAP_PX = 6;
  this.LINK_MIN_PX = 12;
  this.MOVE_MIN_PX = 3;
  var self = this, svg = this.svg;
  svg.addEventListener('pointerdown', function (e) { self.onDown(e); });
  svg.addEventListener('pointermove', function (e) { self.onMove(e); });
  svg.addEventListener('pointerup', function (e) { self.onUp(e); });
  svg.addEventListener('pointercancel', function (e) { self.onPointerCancel(e); });
  svg.addEventListener('pointerleave', function () {
    app.presence.setCursor(null);
    if (app.ui.hoverPart) { app.ui.hoverPart = null; app.requestRender(); }
  });
  svg.addEventListener('dblclick', function (e) { self.onDblClick(e); });
  svg.addEventListener('wheel', function (e) { self.onWheel(e); }, { passive: false });
  // right button = pan the view; never open the browser's context menu on the canvas
  // (also when a right-drag that started on the canvas is released over the toolbar/help)
  this.rightFromCanvas = false;
  // A right click WITHOUT movement opens VThink's own menu (app.menus, web/js/menus.js); a right
  // drag pans. The browser's menu never shows (except in text fields, where copy/paste is useful).
  svg.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  window.addEventListener('contextmenu', function (e) {
    var t = e.target;
    if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT')) return;
    e.preventDefault();
    self.rightFromCanvas = false;
  }, true);
  window.addEventListener('keydown', function (e) { self.onKeyDown(e); });
  window.addEventListener('keyup', function (e) { self.onKeyUp(e); });
};

function shiftOf(e) { return !!e.shiftKey; }

// Drag modes (review plan K4): one entry per mode in VT.Interaction.modes, all called with `this` = the Interaction.
//   hit                 the kind of hit (this.hit) whose left press starts it
//   start(e, h, wp)     sets this.mode / this.drag (or refuses and releases the pointer)
//   move(e, sp, wp, d)  the pointer moved during the drag
//   end(e, d)           released (pointerup); this.mode / this.drag are already cleared
//   cancel(d)           stopped without finishing (Esc, pointercancel, a lock lost): put back what the drag changed
//   holds(d, id)        whether this drag works on `id` (a lock lost on `id` stops it)
//   lose(d, id)         instead of holds: let go of `id` only and go on; returns whether `id` was part of the drag (move)
// The modes are at the end of this file (tresize: tableresize.js). Those without a single hit kind are started by onDown
// itself (pan, marquee, link, move) or by startLinkFrom (the sticky link of 「線を引く…」).
VT.Interaction.modes = {};
VT.Interaction.defineMode = function (name, spec) { VT.Interaction.modes[name] = spec; return spec; };
VT.Interaction.modeForHit = function (kind) {
  var M = VT.Interaction.modes;
  for (var k in M) if (M[k].hit === kind) return M[k];
  return null;
};

VT.Interaction.prototype.screenPt = function (e) {
  var r = this.svg.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};

VT.Interaction.prototype.toWorld = function (p) { return VT.toWorld(this.app.camera, p); };

VT.Interaction.prototype.hit = function (target) {
  var t = target && target.closest ? target : null;
  if (!t) return { kind: 'empty' };
  var ee = t.closest('.edge-end'); // an end handle of a selected line (view.js renderEdgeEnds)
  if (ee) return { kind: 'edge-end', edgeId: ee.getAttribute('data-edge-id'), end: ee.getAttribute('data-end') };
  var es = t.closest('.edge-seg'); // a segment handle of a selected orthogonal line (view.js renderEdgeSegs)
  if (es) return { kind: 'edge-seg', edgeId: es.getAttribute('data-edge-id'), seg: +es.getAttribute('data-seg') };
  var ga = t.closest('.gk-act'); // a mark of a derived group's own on a member (a fold mark ..., groupkinds.js)
  if (ga) return { kind: 'gk', nodeId: ga.getAttribute('data-node-id'), act: ga.getAttribute('data-act') };
  var am = t.closest('.avatar-mark');
  if (am) return { kind: 'avatar-mark', nodeId: am.getAttribute('data-node-id') };
  var sph = t.closest('.shape-pt, .shape-mid'); // a vertex / side handle of a selected line or polygon (shapes.js): a right click is on that shape (its menu offers 頂点を削除)
  if (sph) return { kind: 'node', nodeId: sph.getAttribute('data-node-id') };
  var rzh = t.closest('.rz-handle'); // corner handle of a selected resizable node (kinds.js VT.Resize)
  if (rzh) return { kind: 'resize', nodeId: rzh.getAttribute('data-node-id'), corner: rzh.getAttribute('data-corner') };
  var roh = t.closest('.rot-handle'); // the rotation handle of a selected icon (kinds.js VT.Rotate)
  if (roh) return { kind: 'rotate', nodeId: roh.getAttribute('data-node-id') };
  var gg = t.closest('.group-grab'); // a group's outline or title strip
  if (gg) return { kind: 'group', nodeId: gg.getAttribute('data-node-id') };
  var ih = t.closest('.inner-handle'); // an end handle of an inner node (a marked range of a node's text, innerui.js): a line starts here
  if (ih) return { kind: 'inner-handle', nodeId: ih.getAttribute('data-node-id'), innerId: ih.getAttribute('data-inner-id') };
  var h = t.closest('.handle');
  if (h) return { kind: 'handle', nodeId: h.getAttribute('data-node-id'), anchor: h.getAttribute('data-anchor') };
  var tb = t.closest('[data-tb]'); // tables (stage 5, tableview.js)
  if (tb) {
    var tk = tb.getAttribute('data-tb'), pid = tb.getAttribute('data-pid'), tid = tb.getAttribute('data-tid');
    if (tk === 'grip') return { kind: 'node', nodeId: pid, viaTable: true }; // the table itself: grip, corner, outline
    if (tk === 'cell' || tk === 'row' || tk === 'col') return { kind: 'tpart', part: tk, nodeId: pid, tableId: VT.Table.baseId(pid) };
    if (tk === 'cins' || tk === 'rins') return { kind: 'tins', axis: tk === 'cins' ? 'col' : 'row', idx: +tb.getAttribute('data-idx'), tableId: tid };
    if (tk === 'trz') return { kind: 'trz', tableId: pid, handle: tb.getAttribute('data-handle') }; // size handle of a selected table (tableresize.js)
    if (tk === 'cres' || tk === 'rres') return { kind: 'tres', axis: tk === 'cres' ? 'col' : 'row', idx: +tb.getAttribute('data-idx'), rid: tb.getAttribute('data-rid'), tableId: tid };
  }
  var band = t.closest('.edge-band');
  if (band) return { kind: 'band', nodeId: band.getAttribute('data-node-id') };
  var g = t.closest('.node');
  if (g) {
    var hl = t.closest('.inner-hl'); // the highlight of an inner node: still the node (move / edit), plus which range was hit
    return hl ? { kind: 'node', nodeId: g.getAttribute('data-node-id'), innerId: hl.getAttribute('data-inner-id') } : { kind: 'node', nodeId: g.getAttribute('data-node-id') };
  }
  var eh = t.closest('.edge');
  if (eh) return { kind: 'edge', edgeId: eh.getAttribute('data-edge-id') };
  return { kind: 'empty' };
};

// What a line end can be dropped on at this place: {id, edge: false} a node, else {id, edge: true} a line that passes edgeOk(id),
// else null. A node wins wherever the two overlap, except the picture of an image group: a line drawn on it is in front of it.
VT.Interaction.prototype.dropAtClient = function (clientX, clientY, excludeId, edgeOk) {
  var els = document.elementsFromPoint(clientX, clientY), line = null, N = this.app.model.doc.nodes;
  for (var i = 0; i < els.length; i++) {
    var eg = !line && els[i].closest && els[i].closest('.edge');
    if (eg && edgeOk(eg.getAttribute('data-edge-id'))) line = { id: eg.getAttribute('data-edge-id'), edge: true };
    var g = els[i].closest && els[i].closest('.node, .group, [data-pid]'); // groups are nodes: lines can end on their outline; so are a table and its cells / rows / columns
    if (g) {
      var id = g.getAttribute('data-node-id') || g.getAttribute('data-pid');
      if (id !== excludeId) return line && N[id] && N[id].imgg ? line : { id: id, edge: false };
    }
  }
  return line;
};

VT.Interaction.prototype.onDown = function (e) {
  var app = this.app;
  if (app.editor.isEditing()) app.editor.commit();
  if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
  if (this.mode === 'link' && this.drag && this.drag.sticky) { // "線を引く…" from the menu: this click is the drop
    e.preventDefault();
    this.finishLink(e, this.drag, true);
    return;
  }
  if (this.mode) return; // a second button during a gesture does not start another
  if (e.button === 0 && !this.spaceDown && !e.shiftKey && !e.ctrlKey && !e.altKey && VT.DocView && VT.DocView.ownsPointer(e.target)) {
    // the page of a Markdown / HTML attachment (docview.js): it owns the gesture (select text, drag its scrollbar, scroll); the node is only selected.
    // It is moved by its edge / caption strip.
    var dvg = e.target.closest('.node');
    if (dvg) { app.sel.only('node', dvg.getAttribute('data-node-id')); app.requestRender(); }
    return;
  }
  e.preventDefault();
  app.history.mark(); // one pointer gesture = one undo step
  this.undoBase = app.history.depth(); // a drag stopped without finishing takes its step off again (cancel)
  var sp = this.screenPt(e), wp = this.toWorld(sp);
  this.svg.setPointerCapture(e.pointerId);

  // right / middle button, or Space + left: pan anywhere (also over boxes, even locked ones)
  this.rightFromCanvas = e.button === 2;
  if (this.spaceDown || e.button === 1 || e.button === 2) {
    this.startPan(sp);
    if (e.button === 2) { // remember what was under the pointer: a click without movement opens the menu there
      this.drag.right = true;
      this.drag.hit = this.hit(e.target);
      if (this.drag.hit.kind === 'gk') this.drag.hit = { kind: 'node', nodeId: this.drag.hit.nodeId };
      if (this.drag.hit.kind === 'edge-end' || this.drag.hit.kind === 'edge-seg') this.drag.hit = { kind: 'edge', edgeId: this.drag.hit.edgeId }; // the line's own menu
    }
    return;
  }
  var h = this.hit(e.target);
  if (h.kind === 'gk') {
    try { this.svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    app.groupKinds.press(h.nodeId, h.act, e);
    return;
  }
  if (h.kind === 'tins') { // "+" on a boundary: insert a row / column there (one atomic operation)
    try { this.svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    app.tableInsert(h.tableId, h.axis, h.idx);
    return;
  }
  var hm = VT.Interaction.modeForHit(h.kind); // a mode of the table (e.g. 'trz': a size handle of a selected table, tableresize.js)
  if (hm) { hm.start.call(this, e, h, wp); return; }
  if (h.kind === 'tpart') { // a cell, row header or column header: a click selects it (Shift: add / remove)
    if (shiftOf(e)) app.sel.toggle('node', h.nodeId); else app.sel.only('node', h.nodeId);
    app.requestRender();
    return;
  }
  if (h.kind === 'avatar-mark') { // jump to the next avatar of this box
    try { this.svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    app.jumpToNextAvatar(h.nodeId);
    return;
  }
  // someone else is dragging/editing this box (or moving a group it is in): it is visible
  // but cannot be grabbed (spec 6)
  var grab = h.kind === 'node' || h.kind === 'group';
  if (grab ? !app.movableByMe(h.nodeId) : ((h.kind === 'handle' || h.kind === 'band' || h.kind === 'inner-handle') && app.deniedByLock(h.nodeId))) {
    try { this.svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    return;
  }
  var sel = app.sel, shift = e.shiftKey || ((e.ctrlKey || e.metaKey) && h.kind === 'node' && app.groupKinds.ctrlPick(h.nodeId)), altAvatar = false;
  if (h.kind === 'node' && e.altKey && !shift) { // Alt+drag: drag out a new avatar, the original stays
    var av = app.makeAvatar(h.nodeId, 0, 0);
    if (av) { h = { kind: 'node', nodeId: av }; altAvatar = true; sel.clear(); }
  }
  if (h.kind === 'handle' || h.kind === 'band' || h.kind === 'inner-handle') {
    this.mode = 'link';
    this.drag = { sourceId: h.nodeId, sourceInner: h.kind === 'inner-handle' ? h.innerId : null, startScreen: sp, moved: false };
    sel.only('node', h.nodeId);
  } else if (grab) {
    this.startMove(h.nodeId, sp, wp, shift);
    this.drag.altAvatar = altAvatar;
  } else if (h.kind === 'edge') {
    this.mode = null;
    if (shift) sel.toggle('edge', h.edgeId);
    else sel.only('edge', h.edgeId);
  } else {
    // left-drag on empty space: selection rectangle (a plain click clears the selection)
    var base = shift ? sel.copy() : { nodes: {}, edges: {} };
    if (!shift) sel.clear();
    this.mode = 'marquee';
    this.drag = { startScreen: sp, startWorld: wp, base: base, moved: false };
  }
  app.requestRender();
};

// Grab box `id`: it joins/keeps the selection and every selected box moves with it.
// A plain press on an already selected box keeps the selection (so a group can be dragged);
// whether it collapses to that box or (Shift) drops it is decided on release if nothing moved.
VT.Interaction.prototype.startMove = function (id, sp, wp, shift) {
  var app = this.app, sel = app.sel, model = app.model;
  var wasSelected = sel.has('node', id);
  if (shift) { if (!wasSelected) sel.add('node', id); }
  else if (!wasSelected) sel.only('node', id);
  // boxes someone else holds stay where they are (spec 6); the grabbed one was checked by the caller
  var ids = [], skipped = null;
  sel.nodeIds().forEach(function (x) {
    if (!model.node(x)) return;
    if (x !== id && app.presence.lockedByOther(x)) { skipped = skipped || app.presence.lockedByOther(x); return; }
    ids.push(x);
  });
  if (skipped) app.toast(skipped.name + ' さんが操作中の箱は動かしません');
  var gk = app.groupKinds.grab(ids); // members of a derived group: it says what moves along (groupkinds.js)
  ids = gk.ids;
  var got = app.presence.acquire(ids, 'move');
  // a selected group moves with everything inside it (groups.js); start positions are the
  // stored ones (a group's outline itself is derived)
  var mv = app.beginMove(got);
  mv.from = gk.from; mv.why = gk.why; mv.grabbed = id;
  var group = mv.moving.map(function (x) { return { id: x, ox: mv.starts[x].x, oy: mv.starts[x].y }; });
  var n = model.node(id);
  this.mode = 'move';
  this.drag = {
    nodeId: id, group: group, mv: mv, startWorld: wp, startScreen: sp, ox: n.x, oy: n.y,
    moved: false, shift: shift, wasSelected: wasSelected
  };
};

// Grab a corner handle of a resizable node (kind.resizable: picture, doc, class): resize about the opposite
// corner. Refused (toast) while someone else holds the node; otherwise it is soft-locked ('resize') until released.
VT.Interaction.prototype.startResize = function (e, h, wp) {
  var app = this.app, n = app.model.node(h.nodeId);
  var drop = function (self) { try { self.svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ } };
  // resizable kinds (picture, doc, class) and frames: a manual-size group (`fixed`) or an auto-size group, which turns manual
  // (fixed, at the drawn rectangle) with the first move of the drag (frames.js VT.Frames.resizable)
  var isFrame = !!n && n.type === 'group' && VT.Frames.resizable(app.model.doc.nodes, n);
  if (!n || !(VT.Kinds.resizableOf(n, app.model.doc.contents[n.contentId]) || isFrame) || app.deniedByLock(h.nodeId)) { drop(this); return; }
  if (!app.presence.acquire([h.nodeId], 'resize').length) { drop(this); return; }
  var cx = h.corner.charAt(1) === 'e' ? n.x + n.w : n.x, cy = h.corner.charAt(0) === 's' ? n.y + n.h : n.y;
  this.mode = 'resize';
  // sdelta: how far layouts above this node draw it from its stored x/y (0 unless it sits in a mind map / tree / grid group);
  // x/y are written back in STORED terms so a resize does not slide the node against its children.
  // An auto-size frame has no stored rectangle yet (its drawn one comes from its children): the drawn one becomes the stored one.
  var autoFix = isFrame && !n.fixed;
  var sdelta = autoFix ? { x: 0, y: 0 } : { x: n.sx == null ? 0 : n.x - n.sx, y: n.sy == null ? 0 : n.y - n.sy };
  var fo = VT.Kinds.get(n).fixedOnResize; // memo, box: a drag makes it a manual-size node (fixed); true or fn(n)
  var fixFlag = !isFrame && !!(typeof fo === 'function' ? fo(n) : fo) && !n.fixed;
  this.drag = { nodeId: h.nodeId, corner: h.corner, start: { x: n.x, y: n.y, w: n.w, h: n.h }, sdelta: sdelta, autoFix: autoFix, fixFlag: fixFlag, off: { x: cx - wp.x, y: cy - wp.y }, startScreen: this.screenPt(e), moved: false };
  if (n.imgg && !n.nofollow && VT.ImageGroup) this.drag.kids = VT.ImageGroup.snapshot(app, n); // an image group: the marks on it follow the resize (imagegroup.js)
  app.sel.only('node', h.nodeId);
  app.requestRender();
};

// Grab the rotation handle of a selected icon: the picture turns about the box centre by the angle the pointer travels round it
// (Shift = 15° steps). Soft-locked ('rotate') while dragging; every move is one updateNode of `rot`, the whole drag one undo step.
VT.Interaction.prototype.startRotate = function (e, h, wp) {
  var app = this.app, n = app.model.node(h.nodeId);
  var drop = function (self) { try { self.svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ } };
  if (!n || !VT.Kinds.get(n).rotatable || app.deniedByLock(h.nodeId)) { drop(this); return; }
  if (!app.presence.acquire([h.nodeId], 'rotate').length) { drop(this); return; }
  var cx = n.x + n.w / 2, cy = n.y + n.h / 2;
  this.mode = 'rotate';
  // rect: the box at the start in STORED terms (sdelta as in startResize): a stretched block arrow's box swaps w / h as it turns (VT.Rotate.patch)
  var sd = { x: n.sx == null ? 0 : n.x - n.sx, y: n.sy == null ? 0 : n.y - n.sy };
  this.drag = { nodeId: h.nodeId, cx: cx, cy: cy, start: VT.Rotate.of(n), rect: { x: n.x - sd.x, y: n.y - sd.y, w: n.w, h: n.h }, a0: Math.atan2(wp.y - cy, wp.x - cx), startScreen: this.screenPt(e), moved: false };
  app.sel.only('node', h.nodeId);
  app.requestRender();
};

VT.Interaction.prototype.startPan = function (sp) {
  var c = this.app.camera;
  this.mode = 'pan';
  this.drag = { startScreen: sp, cx: c.x, cy: c.y, moved: false };
  this.svg.classList.add('panning');
};

VT.Interaction.prototype.onMove = function (e) {
  var app = this.app, sp = this.screenPt(e), wp = this.toWorld(sp), d = this.drag;
  app.presence.setCursor(wp); // others see my cursor (world coords, so their own pan/zoom applies)
  if (!this.mode) { this.updateHover(e); return; }
  var M = VT.Interaction.modes[this.mode];
  if (M) M.move.call(this, e, sp, wp, d);
};

VT.Interaction.prototype.onUp = function (e) {
  if (!this.mode) return;
  var app = this.app, d = this.drag, mode = this.mode;
  this.mode = null;
  this.drag = null;
  this.svg.classList.remove('panning');
  try { this.svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }

  var M = VT.Interaction.modes[mode];
  if (M) M.end.call(this, e, d);
  app.requestRender();
};

// The browser took the pointer away (pointercancel): nothing is finished, the drag is put back like Esc.
VT.Interaction.prototype.onPointerCancel = function (e) {
  if (this.mode && !(this.drag && this.drag.sticky)) this.cancel(); // the sticky line of 「線を引く…」 waits for a click, not for this pointer
  try { this.svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
};

// End of a segment drag: the new corners become the line's waypoints (one Model.apply = one undo step); never really
// dragged (a click on the handle) = nothing changes.
VT.Interaction.prototype.finishBend = function (d) {
  var app = this.app, b = app.ui.bend;
  app.ui.bend = null;
  app.presence.release(d.edgeId);
  if (!d.moved || !d.dist || !b || b.edgeId !== d.edgeId || !app.model.edge(d.edgeId)) return;
  app.model.apply({ type: 'updateEdge', id: d.edgeId, patch: { waypoints: b.waypoints } });
};

// End of an end-handle drag: dropped on a box / group / table part (or one of its midpoint handles) or on another line = that end moves
// there (one Model.apply = one undo step); dropped on empty space, or never really dragged = nothing changes.
VT.Interaction.prototype.finishReconnect = function (e, d) {
  var app = this.app;
  app.ui.tempLine = null;
  app.ui.dropTargetId = null;
  app.ui.dropAnchor = null;
  app.ui.dropInnerId = null;
  app.ui.reconnect = null;
  app.presence.release(d.edgeId);
  var re = app.model.edge(d.edgeId);
  if (!d.moved || !re) return;
  var fixedEnd = d.end === 'from' ? re.to : re.from;
  var lt = this.reconnectTarget(e, this.toWorld(this.screenPt(e)), fixedEnd.nodeId, re);
  if (!lt.id) return; // empty space: back where it was
  var ops = [{ type: 'reconnectEdge', id: d.edgeId, end: d.end, nodeId: lt.id, anchor: lt.anchor || 'auto', t: lt.t, anchorId: lt.innerId || undefined }];
  // a hand-bent route belongs to the two boxes it was drawn between: onto another box it starts again automatically
  if (Array.isArray(re.waypoints) && re[d.end].nodeId !== lt.id) ops.push({ type: 'updateEdge', id: d.edgeId, patch: { waypoints: null } });
  app.model.apply(ops.length > 1 ? { type: 'batch', ops: ops } : ops[0]);
};

// Where a dragged line end would land: linkTarget (a box, or one of its 4 midpoint handles) and, for an orthogonal line, a
// drop right on a box's edge (within a few pixels of the border) fixes the end there: { anchor: side, t: 0..1 along
// that side }. A straight line keeps today's behaviour (the body = 'auto', the handles = the midpoints).
VT.Interaction.prototype.reconnectTarget = function (e, wp, fixedId, edge) {
  var lt = this.linkTarget(e, wp, fixedId, edge && edge.id);
  if (!lt.id || lt.edge || lt.anchor || lt.innerId || !edge || VT.EdgeKinds.attr(edge, 'route') !== 'ortho') return lt;
  var n = this.app.model.doc.nodes[lt.id]; // a table's row / column / cell keeps its own two-ended anchors
  if (!n || VT.Kinds.get(n).noAnchors) return lt;
  var band = Math.min(9 / this.app.camera.k, Math.min(n.w, n.h) * 0.22);
  var dl = wp.x - n.x, dr = n.x + n.w - wp.x, dt = wp.y - n.y, db = n.y + n.h - wp.y, m = Math.min(dl, dr, dt, db);
  if (m > band) return lt;
  var side = m === dl ? 'w' : m === dr ? 'e' : m === dt ? 'n' : 's';
  var t = side === 'n' || side === 's' ? (wp.x - n.x) / n.w : (wp.y - n.y) / n.h;
  return { id: lt.id, anchor: side, t: Math.round(Math.max(0.05, Math.min(0.95, t)) * 1000) / 1000 };
};

// End of a line drag (mouse released, or the click that drops a menu-started line).
VT.Interaction.prototype.finishLink = function (e, d, sticky) {
  var app = this.app;
  if (sticky) { this.mode = null; this.drag = null; app.history.mark(); }
  var wp = this.toWorld(this.screenPt(e));
  var lt = this.linkTarget(e, wp, d.sourceId), target = lt.id;
  app.ui.tempLine = null;
  app.ui.dropTargetId = null;
  app.ui.dropAnchor = null;
  app.ui.dropInnerId = null;
  if (target && (sticky || d.moved)) { // a plain click on a handle (no movement) draws nothing (review A-3)
    app.connect(d.sourceId, target, lt.anchor, undefined, d.sourceInner, lt.innerId); // dropped on a handle -> fixed anchor, else 'auto'; on a range of its text -> that range
  } else if (d.moved) {
    // a box pulled out of a box of a radial/tree/grid group joins that group (the layout places it)
    var sn = app.model.node(d.sourceId), sp0 = sn && app.model.node(sn.parent);
    var nid = app.groupKinds.pulled(d.sourceId, wp); // a member of a derived group: the group knows how the two belong together
    if (!nid) {
      nid = app.createNodeAt(wp.x, wp.y, VT.Groups.isLive(sp0) && !VT.GroupKinds.of(sp0) ? sn.parent : undefined);
      app.connect(d.sourceId, nid, undefined, undefined, d.sourceInner);
    }
    app.editor.begin(nid, true);
  }
  app.requestRender();
};

// "線を引く…" (menu): a line follows the pointer from box/group/line `id`; the next click drops it
// (on a box, a group outline or another line = connect, on empty space = a new box). Esc cancels.
VT.Interaction.prototype.startLinkFrom = function (id, clientX, clientY) {
  var app = this.app;
  if (this.mode) return;
  if (app.deniedByLock(id)) return;
  this.mode = 'link';
  this.drag = { sourceId: id, startScreen: this.screenPt({ clientX: clientX, clientY: clientY }), moved: true, sticky: true };
  app.sel.only(app.model.node(id) ? 'node' : 'edge', id);
  app.toast('つなぐ先をクリックしてください（空白なら新しい箱。Esc でやめる）');
  this.onMove({ clientX: clientX, clientY: clientY });
};

// Stop the current gesture without finishing it (Esc, pointercancel, lost a lock race): the mode's cancel puts back what
// the drag changed, and the undo step of the drag (its writes and their putting back) is taken off the undo stack, so the
// next Ctrl+Z goes to the step before the drag. Not when the drag left something changed (d.leftBehind: a box of a move
// lost to someone else stays where it was): that step stays. Only a held drag (onDown) drops: keys other than Esc do
// nothing meanwhile (onKeyDown), so the steps since its start are its own. The pointer stays captured until it is released; onUp then
// sees no mode and does nothing.
VT.Interaction.prototype.cancel = function () {
  var d = this.drag, mode = this.mode;
  this.mode = null;
  this.drag = null;
  this.svg.classList.remove('panning');
  this.app.ui.guides = [];
  this.app.ui.tempLine = null;
  this.app.ui.dropTargetId = null;
  this.app.ui.marquee = null;
  this.app.ui.dropAnchor = null;
  this.app.ui.dropInnerId = null;
  var M = VT.Interaction.modes[mode];
  if (M && M.cancel && d) M.cancel.call(this, d);
  // the sticky line of 「線を引く…」 writes nothing itself, and the mouse is free meanwhile (a button may write): keep the steps
  if (!(d && (d.leftBehind || d.sticky))) this.app.history.drop(this.undoBase);
  else this.app.history.mark();
  this.undoBase = null;
  this.app.requestRender();
};

// Lost the lock on nodeId to someone else (main.js onLockLost): the drag lets go of it (move: of that box only) or stops.
VT.Interaction.prototype.dropFromGroup = function (nodeId) {
  var d = this.drag, M = VT.Interaction.modes[this.mode];
  if (!M || !d) return false;
  if (M.lose) return M.lose.call(this, d, nodeId); // the mode lets go of that one and goes on (move)
  if (M.holds && M.holds.call(this, d, nodeId)) { this.cancel(); return true; } // e.g. a table being resized was grabbed by someone else first
  return false;
};

// Marquee: select every box fully inside the world rectangle a-b (plus `base`, the
// selection kept with Shift), and every line whose both ends are selected boxes or lines selected this way.
VT.Interaction.prototype.selectInRect = function (base, a, b) {
  var app = this.app, doc = app.model.doc;
  var x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x), y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
  var s = { nodes: Object.assign({}, base.nodes), edges: Object.assign({}, base.edges) };
  for (var id in doc.nodes) {
    var n = doc.nodes[id];
    if (!n.hidden && n.x >= x1 && n.y >= y1 && n.x + n.w <= x2 && n.y + n.h <= y2) s.nodes[id] = true;
  }
  VT.linesWithin(doc.edges, function (end) { return !!s.nodes[end.nodeId]; }).forEach(function (eid) { s.edges[eid] = true; });
  app.ui.selection = s;
};

// Snap the moving box's left/center/right and top/middle/bottom to other boxes
// (skipping the box itself and anything in `exclude`, e.g. the rest of a moving group).
VT.Interaction.prototype.snap = function (n, x, y, exclude) {
  var app = this.app, th = this.SNAP_PX / app.camera.k;
  var bestX = null, bestY = null;
  var nodes = app.model.doc.nodes;
  var mx = [0, n.w / 2, n.w], my = [0, n.h / 2, n.h];
  for (var id in nodes) {
    if (id === n.id || (exclude && exclude[id]) || nodes[id].type === 'group' || nodes[id].hidden) continue; // not group outlines
    var o = nodes[id];
    var ox = [o.x, o.x + o.w / 2, o.x + o.w], oy = [o.y, o.y + o.h / 2, o.y + o.h];
    for (var i = 0; i < 3; i++) for (var j = 0; j < 3; j++) {
      var dx = ox[j] - (x + mx[i]);
      if (Math.abs(dx) <= th && (!bestX || Math.abs(dx) < Math.abs(bestX.d))) bestX = { d: dx, at: ox[j], other: o };
      var dy = oy[j] - (y + my[i]);
      if (Math.abs(dy) <= th && (!bestY || Math.abs(dy) < Math.abs(bestY.d))) bestY = { d: dy, at: oy[j], other: o };
    }
  }
  if (bestX) x += bestX.d;
  if (bestY) y += bestY.d;
  var guides = [], pad = 12 / app.camera.k;
  if (bestX) {
    var o1 = bestX.other;
    guides.push({ x1: bestX.at, x2: bestX.at, y1: Math.min(y, o1.y) - pad, y2: Math.max(y + n.h, o1.y + o1.h) + pad });
  }
  if (bestY) {
    var o2 = bestY.other;
    guides.push({ y1: bestY.at, y2: bestY.at, x1: Math.min(x, o2.x) - pad, x2: Math.max(x + n.w, o2.x + o2.w) + pad });
  }
  return { x: x, y: y, guides: guides };
};

VT.Interaction.prototype.onDblClick = function (e) {
  var app = this.app;
  if (VT.DocView && VT.DocView.ownsPointer(e.target)) return; // inside a Markdown / HTML page a double click selects a word (docview.js)
  // pointer capture retargets click/dblclick to the svg, so hit-test by position
  var h =this.hit(document.elementFromPoint(e.clientX, e.clientY));
  if (h.kind === 'edge-end' || h.kind === 'edge-seg') h = { kind: 'edge', edgeId: h.edgeId };
  if (h.kind === 'node' || h.kind === 'band' || h.kind === 'handle' || h.kind === 'group') {
    // refuses (with a toast) if someone else holds the box; a group: its title; a class node: the compartment under the pointer
    var dn = app.model.node(h.nodeId), dwp = this.toWorld(this.screenPt(e));
    app.editor.begin(h.nodeId, false, dn && !VT.Kinds.get(dn).composite ? VT.Kinds.get(dn).fieldAt(dn, app.model.doc.contents[dn.contentId] || {}, { x: dwp.x - dn.x, y: dwp.y - dn.y }) : undefined);
  } else if (h.kind === 'tpart') {
    if (h.part === 'cell') app.editor.begin(h.nodeId, false); // a cell's text; refuses if someone else is editing it
  } else if (h.kind === 'edge') {
    app.editor.beginEdge(h.edgeId); // edge label; refuses if someone else is editing it
  } else if (h.kind === 'empty') {
    var wp = this.toWorld(this.screenPt(e));
    var id = app.createNodeAt(wp.x, wp.y);
    app.editor.begin(id, true);
  }
};

VT.Interaction.prototype.onWheel = function (e) {
  if (VT.DocView && VT.DocView.wheelScrolls(e)) return; // over a Markdown page that overflows: the page scrolls (never zooms, also at its ends); Ctrl+wheel always zooms
  e.preventDefault();
  var app = this.app, c = app.camera;
  var sp = this.screenPt(e);
  var wp = this.toWorld(sp);
  var k = c.k * Math.exp(-e.deltaY * 0.0015);
  k = Math.max(0.1, Math.min(5, k));
  c.k = k;
  c.x = sp.x - wp.x * k;
  c.y = sp.y - wp.y * k;
  app.requestRender();
  app.saveCamera();
};

VT.Interaction.prototype.onKeyDown = function (e) {
  var app = this.app;
  if (app.editor.isEditing()) return;
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  // during a gesture (dragging, resizing, drawing a line ...) only Esc counts: Enter / F2 would open an editor whose lock
  // the release then drops, Delete would remove what is being dragged, an undo would run under it (review A-11)
  if (this.mode && e.key !== 'Escape') { if (e.code === 'Space') e.preventDefault(); return; }
  var mod = e.ctrlKey || e.metaKey;
  var z = e.code === 'KeyZ' || e.key === 'z' || e.key === 'Z';
  var y = e.code === 'KeyY' || e.key === 'y' || e.key === 'Y';
  if (mod && z && !e.shiftKey) { e.preventDefault(); app.undo(); return; }
  if (mod && ((z && e.shiftKey) || y)) { e.preventDefault(); app.redo(); return; }
  if (e.key === 'Escape' && this.mode) { e.preventDefault(); this.cancel(); return; } // every drag: put back what it changed
  app.history.mark(); // one key press = one undo step
  if (app.groupKinds.key(e)) return; // inside a derived group (a mind map: Tab, Enter, arrows ...)
  if (mod && e.code === 'KeyA') { e.preventDefault(); app.selectAll(); return; }
  // groups and avatars (stage 3); e.code so Shift does not change the key
  if (mod && e.code === 'KeyG') { e.preventDefault(); if (e.shiftKey) app.ungroupSelection(); else app.groupSelection(); return; }
  if (mod && e.code === 'KeyD') { e.preventDefault(); if (e.shiftKey) app.unlinkSelection(); else app.avatarSelection(); return; }
  if (e.code === 'Space') {
    e.preventDefault();
    this.holdSpace();
  } else if (e.key === 'Delete') {
    // Backspace is deliberately ignored: after Enter commits text the box stays
    // selected, and a reflex Backspace must not wipe the whole box.
    if (!app.sel.nodeIds().length && !app.sel.edgeIds().length) return;
    e.preventDefault();
    app.deleteWithToast(); // groups go with their insides; boxes someone holds stay (groups.js); Ctrl+Z brings them back
  } else if ((e.key === 'Enter' || e.key === 'F2') && app.sel.nodeIds().length === 1) {
    e.preventDefault();
    app.editor.begin(app.sel.nodeIds()[0], false);
  } else if (this.onEdgeKey(e)) {
    e.preventDefault();
  }
};

// Keys when exactly one line (and no box) is selected: A = cycle arrowheads,
// Enter/F2 = edit its label. Returns true if handled.
VT.Interaction.prototype.onEdgeKey = function (e) {
  var app = this.app, eids = app.sel.edgeIds();
  if (eids.length !== 1 || app.sel.nodeIds().length || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (e.code === 'KeyA') { app.cycleEdgeDir(eids[0]); return true; }
  if (e.key === 'Enter' || e.key === 'F2') { app.editor.beginEdge(eids[0]); return true; }
  return false;
};

// While drawing a line: the box under the pointer and, if the pointer is on one of its
// midpoint handles, that anchor. A handle sticks out of its box, so a pointer just
// outside the border but on a handle still counts.
// With no box there, a line under the pointer is the target ({id, edge: true}: the end goes to its middle / its text's box,
// wherever it is dropped). edgeId: the line whose end is dragged (reconnect): never itself nor a line hanging on it (a loop).
VT.Interaction.prototype.linkTarget = function (e, wp, sourceId, edgeId) {
  var model = this.app.model;
  var at = this.dropAtClient(e.clientX, e.clientY, sourceId, function (eid) { return eid !== sourceId && !(edgeId && model.loops(edgeId, eid)); });
  if (at && !at.edge) {
    var id = at.id;
    var anc = this.dropAnchor(id, wp);
    // dropped on a marked range of the node's text (inner node): the line attaches to that range (a midpoint handle wins)
    return { id: id, anchor: anc, innerId: anc ? null : VT.Inner.hit(this.app.model, id, wp) };
  }
  var nodes = this.app.model.doc.nodes;
  for (var nid in nodes) {
    if (nid === sourceId || nodes[nid].hidden) continue;
    var a = this.dropAnchor(nid, wp);
    if (a) return { id: nid, anchor: a };
  }
  var parts = this.app.model.doc.parts; // a row / column handle sticks out of its table
  for (var pid in parts) {
    if (pid === sourceId || parts[pid].type === 'cell') continue;
    var pa = this.dropAnchor(pid, wp);
    if (pa) return { id: pid, anchor: pa };
  }
  if (at) return { id: at.id, anchor: null, edge: true };
  return { id: null, anchor: null };
};

// While drawing a line: the target box's midpoint handle (n/e/s/w) under the pointer,
// within a few screen pixels, or null (= drop on the body -> 'auto').
VT.Interaction.prototype.dropAnchor = function (targetId, wp) {
  var app = this.app, n = targetId && app.model.node(targetId);
  if (!n || VT.Kinds.get(n).noAnchors) return null; // a shape (line, polygon) has no midpoint handles to drop on
  // ~10 screen px, but never so wide (zoomed out) that a drop on the body counts as a handle
  var tol = Math.min(10 / app.camera.k, Math.min(n.w, n.h) * 0.3), best = null, bestD = Infinity, as = VT.Table.anchorsOf(n); // a row / column offers only its two ends
  for (var i = 0; i < 4; i++) {
    var p = VT.Geo.anchorPoint(n, as[i]), d = Math.hypot(p.x - wp.x, p.y - wp.y);
    if (d <= tol && d < bestD) { best = as[i]; bestD = d; }
  }
  return best;
};

// Space held down: a left drag pans (until the key is let go).
VT.Interaction.prototype.holdSpace = function () {
  this.spaceDown = true;
  this.svg.classList.add('space');
};

VT.Interaction.prototype.onKeyUp = function (e) {
  if (e.code === 'Space') {
    this.spaceDown = false;
    this.svg.classList.remove('space');
  }
};

// Which part of a table (cell, row / column header, or the table itself) the pointer is on:
// that part shows its 4 midpoint handles (tableview.js draws them from ui.hoverPart).
VT.Interaction.prototype.updateHover = function (e) {
  var app = this.app, h = this.hit(e.target), id = null, N = app.model.doc.nodes;
  if (h.kind === 'tpart') id = h.nodeId;
  else if ((h.kind === 'node' || h.kind === 'handle') && N[h.nodeId] && N[h.nodeId].type === 'table') id = h.nodeId;
  else if (h.kind === 'handle' && VT.Table.isPart(h.nodeId)) id = h.nodeId;
  if (id !== (app.ui.hoverPart || null)) { app.ui.hoverPart = id; app.requestRender(); }
};

// ---------- drag modes (VT.Interaction.modes: the rules are at the top of this file) ----------

// pan: right / middle button, or Space + left (onDown starts it with startPan). A right click without movement opens the menu.
VT.Interaction.defineMode('pan', {
  move: function (e, sp, wp, d) {
    if (!d.moved && Math.hypot(sp.x - d.startScreen.x, sp.y - d.startScreen.y) >= this.MOVE_MIN_PX) d.moved = true;
    this.app.camera.x = d.cx + (sp.x - d.startScreen.x);
    this.app.camera.y = d.cy + (sp.y - d.startScreen.y);
    this.app.requestRender();
  },
  end: function (e, d) {
    var app = this.app;
    app.saveCamera();
    if (d.right && !d.moved && app.menus) app.menus.openFor(e, d.hit); // right click without movement
  },
  cancel: function (d) { this.app.camera.x = d.cx; this.app.camera.y = d.cy; } // the view goes back; no menu
});

// tres: a boundary strip of a table: drag to resize the column on its left / the row above
VT.Interaction.defineMode('tres', {
  hit: 'tres',
  start: function (e, h, wp) {
    if (!h.rid) { try { this.svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ } return; }
    var tn = this.app.model.node(h.tableId), gg2 = tn && tn._g, ix = gg2 && (h.axis === 'col' ? gg2.ci[h.rid] : gg2.ri[h.rid]);
    if (ix === undefined) return;
    this.mode = 'tres';
    this.drag = { axis: h.axis, tableId: h.tableId, rid: h.rid, startWorld: wp, start: h.axis === 'col' ? gg2.cw[ix] : gg2.rh[ix], moved: false };
  },
  move: function (e, sp, wp, d) {
    var T = VT.Table, v = d.axis === 'col' ? wp.x - d.startWorld.x : wp.y - d.startWorld.y;
    if (!d.moved && Math.abs(v) < 1) return;
    d.moved = true;
    if (d.axis === 'col') this.app.model.apply({ type: 'setColW', tableId: d.tableId, colId: d.rid, w: Math.max(T.MIN_W, d.start + v) });
    else this.app.model.apply({ type: 'setRowH', tableId: d.tableId, rowId: d.rid, h: Math.max(T.MIN_H, d.start + v) });
  },
  end: function () {},
  cancel: function (d) { // the old width / height comes back
    if (!d.moved || !this.app.model.node(d.tableId)) return;
    if (d.axis === 'col') this.app.model.apply({ type: 'setColW', tableId: d.tableId, colId: d.rid, w: d.start });
    else this.app.model.apply({ type: 'setRowH', tableId: d.tableId, rowId: d.rid, h: d.start });
  }
});

// marquee: a left drag on empty space selects what is inside the rectangle (onDown starts it; Shift keeps the selection)
VT.Interaction.defineMode('marquee', {
  move: function (e, sp, wp, d) {
    if (!d.moved && Math.hypot(sp.x - d.startScreen.x, sp.y - d.startScreen.y) < this.MOVE_MIN_PX) return;
    d.moved = true;
    this.app.ui.marquee = {
      x: Math.min(sp.x, d.startScreen.x), y: Math.min(sp.y, d.startScreen.y),
      w: Math.abs(sp.x - d.startScreen.x), h: Math.abs(sp.y - d.startScreen.y)
    };
    this.selectInRect(d.base, d.startWorld, wp);
    this.app.requestRender();
  },
  end: function () { this.app.ui.marquee = null; }
});

// rotate: the rotation handle of a selected icon (startRotate)
VT.Interaction.defineMode('rotate', {
  hit: 'rotate',
  start: function (e, h, wp) { this.startRotate(e, h, wp); },
  move: function (e, sp, wp, d) {
    var app = this.app, on = app.model.node(d.nodeId);
    if (!on) { this.cancel(); return; }
    if (!d.moved && Math.hypot(sp.x - d.startScreen.x, sp.y - d.startScreen.y) < this.MOVE_MIN_PX) return;
    d.moved = true;
    var turn = (Math.atan2(wp.y - d.cy, wp.x - d.cx) - d.a0) * 180 / Math.PI;
    var ang = VT.Rotate.angle(d.start, turn, shiftOf(e));
    if (VT.Rotate.of(on) !== ang) app.model.apply({ type: 'updateNode', id: d.nodeId, patch: VT.Rotate.patch(on, d.rect, d.start, ang) });
    app.ui.resizeTip = { x: wp.x, y: wp.y, text: ang + '°' + (shiftOf(e) ? '' : '  （Shift で 15° 刻み）') };
    app.requestRender();
  },
  end: function () {
    this.app.presence.release(null, 'rotate');
    this.app.ui.resizeTip = null;
  },
  cancel: function (d) { // lost the lock to someone else: put the angle back
    this.app.presence.release(null, 'rotate');
    this.app.ui.resizeTip = null;
    var rn0 = this.app.model.node(d.nodeId);
    if (d.moved && rn0) this.app.model.apply({ type: 'updateNode', id: d.nodeId, patch: VT.Rotate.patch(rn0, d.rect, d.start, d.start) });
  },
  holds: function (d, id) { return d.nodeId === id; } // an icon being turned was grabbed by someone else first
});

// resize: a corner handle of a selected resizable node (startResize: picture, doc, class, memo, frame)
VT.Interaction.defineMode('resize', {
  hit: 'resize',
  start: function (e, h, wp) { this.startResize(e, h, wp); },
  move: function (e, sp, wp, d) {
    var app = this.app, rn = app.model.node(d.nodeId);
    if (!rn) { this.cancel(); return; }
    if (!d.moved && Math.hypot(sp.x - d.startScreen.x, sp.y - d.startScreen.y) < this.MOVE_MIN_PX) return;
    d.moved = true;
    var rk = VT.Kinds.get(rn), aspect = VT.Resize.aspectOf(rn, rk), keeps = aspect === true, keep = VT.Resize.keepsNow(rn, rk, shiftOf(e));
    var r = VT.Resize.rect(d.start, d.corner, { x: wp.x + d.off.x, y: wp.y + d.off.y }, VT.Resize.limits(rn, app.model.doc.contents[rn.contentId]), keep);
    var rpatch = { x: r.x - d.sdelta.x, y: r.y - d.sdelta.y, w: r.w, h: r.h };
    if (d.autoFix) rpatch.fixed = true; // an auto-size frame becomes a manual-size one at the first move
    if (d.fixFlag) rpatch.fixed = true; // so does an auto-size memo
    var rop = { type: 'updateNode', id: d.nodeId, patch: rpatch }, fops = d.kids ? VT.ImageGroup.followOps(app, d, r) : null; // the marks of an image group, in the same transaction
    app.model.apply(fops && fops.length ? { type: 'batch', ops: [rop].concat(fops) } : rop);
    var tx = d.corner.charAt(1) === 'e' ? r.x + r.w : r.x, ty = d.corner.charAt(0) === 's' ? r.y + r.h : r.y;
    app.ui.resizeTip = { x: tx, y: ty, text: r.w + ' × ' + r.h + (keeps ? (shiftOf(e) ? '  縦横比: 自由' : '  縦横比を保つ（Shift で自由）') :
      aspect === 'shift' ? (shiftOf(e) ? '  縦横比を保つ' : '  （Shift で縦横比を保つ）') : '') };
    app.requestRender();
  },
  end: function (e, d) {
    var app = this.app;
    app.presence.release(null, 'resize');
    app.ui.resizeTip = null;
    if (d && d.autoFix && d.moved) app.toast('枠を手動サイズにしました（「枠を自動サイズに戻す」で戻せます）');
    if (d && d.fixFlag && d.moved) {
      var fk = app.model.node(d.nodeId) && VT.Kinds.get(app.model.node(d.nodeId));
      app.toast(fk && fk.name === 'memo' ? 'メモを手動サイズにしました（右クリック「自動サイズに戻す」で戻せます）' : '箱の幅を手動にしました。文字はこの幅で折り返します（右クリック「自動サイズに戻す」で戻せます）');
    }
  },
  cancel: function (d) { // lost the lock to someone else (or the picture is gone): put the size back
    this.app.presence.release(null, 'resize');
    this.app.ui.resizeTip = null;
    if (d.moved && this.app.model.node(d.nodeId)) {
      var back = { x: d.start.x - d.sdelta.x, y: d.start.y - d.sdelta.y, w: d.start.w, h: d.start.h };
      if (d.autoFix) back.fixed = null; // an auto-size frame goes back to auto-size
      if (d.fixFlag) back.fixed = null;
      var backOps = [{ type: 'updateNode', id: d.nodeId, patch: back }].concat(d.kids ? VT.ImageGroup.restoreOps(this.app, d) : []); // the marks of an image group too
      this.app.model.apply(backOps.length > 1 ? { type: 'batch', ops: backOps } : backOps[0]);
    }
  },
  holds: function (d, id) { return d.nodeId === id; } // a picture being resized was grabbed by someone else first
});

// bend: a segment handle of a selected orthogonal line (or the round handle of a curved one): the route is drawn as it is
// dragged (app.ui.bend) and stored as waypoints on release (finishBend). Esc puts it back.
VT.Interaction.defineMode('bend', {
  hit: 'edge-seg',
  start: function (e, h, wp) {
    var app = this.app, sp = this.screenPt(e);
    var bd = app.model.edge(h.edgeId), bp = bd && VT.Geo.edgePoints(app.model, bd), bch = bp && bp.ortho && bp.chain;
    var curved = !!(bp && bp.curve); // a curved line: its round handle (seg = the waypoint's index, -1 = the middle: a first waypoint)
    if ((!curved && (!bch || !bch[h.seg + 1])) || app.deniedByLock(h.edgeId) || !app.presence.acquire([h.edgeId], 'bend').length) {
      try { this.svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      return;
    }
    app.sel.only('edge', h.edgeId);
    this.mode = 'bend';
    if (curved) {
      this.drag = { edgeId: h.edgeId, seg: h.seg, curve: true, wps: Array.isArray(bd.waypoints) ? bd.waypoints.map(function (q) { return { x: q.x, y: q.y }; }) : [], startWorld: wp, startScreen: sp, dist: 0, moved: false };
      app.requestRender();
      return;
    }
    this.drag = { edgeId: h.edgeId, seg: h.seg, chain: bch, horiz: Math.abs(bch[h.seg].y - bch[h.seg + 1].y) < 1e-6, startWorld: wp, startScreen: sp, dist: 0, moved: false };
    app.requestRender();
  },
  move: function (e, sp, wp, d) {
    var app = this.app, be = app.model.edge(d.edgeId);
    if (!be) { this.cancel(); return; } // the line was deleted by someone else meanwhile
    if (!d.moved && Math.hypot(sp.x - d.startScreen.x, sp.y - d.startScreen.y) < this.MOVE_MIN_PX) return;
    d.moved = true;
    if (d.curve) { // a curved line: the curve is pulled through the pointer (the round handle = one waypoint)
      var cw = d.wps.slice(), cp = { x: Math.round(wp.x), y: Math.round(wp.y) };
      if (d.seg < 0) cw = [cp]; else cw[d.seg] = cp;
      d.dist = 1;
      app.ui.bend = { edgeId: d.edgeId, waypoints: cw };
      app.requestRender();
      return;
    }
    d.dist = Math.round(d.horiz ? wp.y - d.startWorld.y : wp.x - d.startWorld.x); // the segment only moves sideways
    app.ui.bend = { edgeId: d.edgeId, waypoints: VT.Route.dragSegment(d.chain, d.seg, d.dist) };
    app.requestRender();
  },
  end: function (e, d) { this.finishBend(d); },
  cancel: function (d) { this.app.ui.bend = null; this.app.presence.release(d.edgeId); }, // nothing was written yet
  holds: function (d, id) { return d.edgeId === id; } // lost the line to someone else
});

// reconnect: an end handle of a selected line dragged onto another box (finishReconnect on release). Esc puts it back.
VT.Interaction.defineMode('reconnect', {
  hit: 'edge-end',
  start: function (e, h) {
    var app = this.app, ed = app.model.edge(h.edgeId);
    if (!ed || app.deniedByLock(h.edgeId)) { try { this.svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ } return; }
    app.sel.only('edge', h.edgeId);
    app.presence.acquire([h.edgeId], 'reconnect'); // others see the line as held (soft lock) until I let go
    this.mode = 'reconnect';
    this.drag = { edgeId: h.edgeId, end: h.end, startScreen: this.screenPt(e), moved: false };
    app.ui.reconnect = { edgeId: h.edgeId, end: h.end };
    app.requestRender();
  },
  move: function (e, sp, wp, d) {
    var app = this.app, re = app.model.edge(d.edgeId);
    if (!re) { this.cancel(); return; } // the line was deleted by someone else meanwhile
    if (Math.hypot(sp.x - d.startScreen.x, sp.y - d.startScreen.y) >= this.LINK_MIN_PX) d.moved = true;
    if (!d.moved) return;
    var fixedEnd = d.end === 'from' ? re.to : re.from; // the end that stays
    var fnode = app.model.endBox(fixedEnd.nodeId);
    if (!fnode) return;
    var rt = this.reconnectTarget(e, wp, fixedEnd.nodeId, re), rtarget = rt.id; // never the fixed end's own box (no loops)
    app.ui.dropTargetId = rtarget;
    app.ui.dropInnerId = rt.innerId || null; // the range of that node's text under the pointer (inner nodes)
    app.ui.dropAnchor = rt.t != null ? null : rt.anchor; // a position along an edge (t) is not one of the 4 midpoint handles
    var rtn = rtarget && app.model.endBox(rtarget);
    var fixedPt = VT.Geo.endPoint(fnode, fixedEnd.anchor, rtn ? VT.Geo.refPoint(rtn, rt.anchor, rt.t) : wp, fixedEnd.t);
    var freePt = rtn ? VT.Geo.endPoint(rtn, rt.anchor, VT.Geo.refPoint(fnode, fixedEnd.anchor, fixedEnd.t), rt.t) : wp;
    if (rtn && rt.innerId) freePt = VT.Inner.borderPoint(app.model, rtn, rt.innerId, fnode) || freePt;
    if (fixedEnd.anchorId) fixedPt = VT.Inner.borderPoint(app.model, fnode, fixedEnd.anchorId, rtn || wp) || fixedPt;
    app.ui.tempLine = { x1: fixedPt.x, y1: fixedPt.y, x2: freePt.x, y2: freePt.y };
    app.requestRender();
  },
  end: function (e, d) { this.finishReconnect(e, d); },
  cancel: function (d) { this.app.ui.reconnect = null; this.app.presence.release(d.edgeId); },
  holds: function (d, id) { return d.edgeId === id; } // lost the line to someone else
});

// link: drawing a new line from a box's handle / band / the handle of a range (onDown starts it; startLinkFrom starts the
// sticky one of 「線を引く…」, which ends with the next click, onDown). finishLink adds the line on release.
VT.Interaction.defineMode('link', {
  move: function (e, sp, wp, d) {
    var app = this.app, src = app.model.endBox(d.sourceId);
    if (!src) return;
    if (Math.hypot(sp.x - d.startScreen.x, sp.y - d.startScreen.y) >= this.LINK_MIN_PX) d.moved = true;
    var lt = this.linkTarget(e, wp, d.sourceId), target = lt.id;
    app.ui.dropTargetId = target;
    app.ui.dropAnchor = lt.anchor;
    app.ui.dropInnerId = lt.innerId || null; // the range of the target's text under the pointer (inner nodes)
    var tn = target && app.model.endBox(target);
    var ref = tn ? VT.Geo.refPoint(tn, lt.anchor) : wp;
    var p1 = VT.Geo.endPoint(src, 'auto', ref);
    var p2 = tn ? VT.Geo.endPoint(tn, lt.anchor, VT.Geo.center(src)) : wp;
    if (d.sourceInner) p1 = VT.Inner.borderPoint(app.model, src, d.sourceInner, tn || wp) || p1; // a line that starts on a range
    if (tn && lt.innerId) p2 = VT.Inner.borderPoint(app.model, tn, lt.innerId, src) || p2;
    app.ui.tempLine = { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
    app.requestRender();
  },
  end: function (e, d) { this.finishLink(e, d, false); }
});

// move: boxes / groups dragged (onDown starts it with startMove; Alt drags out a new avatar). A press without movement is
// a click: it selects. The drop puts the boxes into the group under them, or out of their group (groups.js endMove).
VT.Interaction.defineMode('move', {
  move: function (e, sp, wp, d) {
    var app = this.app, n = app.model.node(d.nodeId);
    if (!n) return;
    var gk = d.mv.from, first = !d.moved;
    // ignore click wobble so a plain click never nudges/snaps the box
    if (!d.moved && Math.hypot(sp.x - d.startScreen.x, sp.y - d.startScreen.y) < this.MOVE_MIN_PX) return;
    var x = d.ox + (wp.x - d.startWorld.x), y = d.oy + (wp.y - d.startWorld.y);
    var exclude = {};
    for (var gi = 0; gi < d.group.length; gi++) exclude[d.group[gi].id] = true;
    // snap the grabbed box (never to boxes travelling with it); the rest of the group keeps its offsets
    var snapped = gk ? { x: x, y: y, guides: [] } : this.snap(n, x, y, exclude); // a member of a derived group is placed by that group
    var dx = snapped.x - d.ox, dy = snapped.y - d.oy;
    if (!d.moved) app.dragStarted(d.mv); // the auto-fit / layouts leave the moving boxes out from here on (groups.js)
    if (first && d.mv.why) app.toast(d.mv.why);
    if (!d.moved && d.mv.restore && !gk) { // first movement: a box of a non-free group can only leave it
      for (var rk in d.mv.restore) {
        var rp = app.model.node(rk) && app.model.node(app.model.node(rk).parent);
        if (rp) { app.toast('このグループは ' + rp.layoutName + ' レイアウトです。自由配置に戻すと動かせます'); break; }
      }
    }
    d.moved = true;
    app.ui.guides = snapped.guides;
    var ops = d.group.map(function (g) { return { type: 'updateNode', id: g.id, patch: { x: g.ox + dx, y: g.oy + dy } }; });
    app.model.apply({ type: 'batch', ops: ops }); // one transaction: others see the group move as one
    var tg = app.groupKinds.dragOver(d.mv, wp) || app.dropTarget(d.mv, d.nodeId); // the group a drop here puts it in: highlighted
    app.ui.dropGroupId = tg !== 'root' ? tg : null;
  },
  end: function (e, d) {
    var app = this.app;
    app.ui.guides = [];
    app.presence.release(null, 'move');
    if (!d.moved) {
      app.abortMove();
      if (d.altAvatar) { // Alt+click without a drag: no avatar after all
        app.model.apply({ type: 'removeNode', id: d.nodeId });
        app.sel.clear();
      }
      // a click (no drag): Shift+click on a selected box drops it; a plain click selects only it
      else if (d.shift && d.wasSelected) app.sel.remove('node', d.nodeId);
      else if (!d.shift) app.sel.only('node', d.nodeId);
    } else {
      // dropped outside its group = leaves it; onto another group = joins it
      app.endMove(d.mv);
    }
  },
  // Esc / pointercancel / every box lost: the boxes still in the drag go back where they were (a box lost to someone else
  // was already let go by `lose` and stays with the winner); an avatar being dragged out with Alt is removed again.
  cancel: function (d) {
    var app = this.app, mv = d.mv, avatar = d.altAvatar && d.group.some(function (g) { return g.id === d.nodeId; });
    if (avatar) {
      app.model.apply({ type: 'removeNode', id: d.nodeId });
      app.sel.clear();
    } else if (d.moved) {
      var back = d.group.filter(function (g) { return app.model.node(g.id); }).map(function (g) {
        var to = mv && mv.restore && mv.restore[g.id] ? mv.restore[g.id] : { x: g.ox, y: g.oy }; // a box of a laid-out group: its stored position
        return { type: 'updateNode', id: g.id, patch: { x: to.x, y: to.y } };
      });
      if (back.length) app.model.apply({ type: 'batch', ops: back });
    }
    app.presence.release(null, 'move');
    app.abortMove();
  },
  // Lost the lock on one box of the group being dragged: leave that box to the winner, keep moving the rest.
  // Nothing left -> stop the drag.
  lose: function (d, id) {
    if (!d.group) return false;
    var before = d.group.length;
    d.group = d.group.filter(function (g) { return g.id !== id; });
    if (d.mv) d.mv.top = d.mv.top.filter(function (x) { return x !== id; });
    if (d.group.length === before) return false;
    if (d.moved) d.leftBehind = true; // that box stays where the drag had put it: the drag's undo step stays (cancel)
    if (!d.group.length) this.cancel();
    return true;
  }
});
