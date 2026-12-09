// Pointer / keyboard / wheel handling. Modes: 'pan' | 'move' | 'link' | null.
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
  svg.addEventListener('pointercancel', function (e) { self.onUp(e); });
  svg.addEventListener('pointerleave', function () { app.presence.setCursor(null); });
  svg.addEventListener('dblclick', function (e) { self.onDblClick(e); });
  svg.addEventListener('wheel', function (e) { self.onWheel(e); }, { passive: false });
  window.addEventListener('keydown', function (e) { self.onKeyDown(e); });
  window.addEventListener('keyup', function (e) { self.onKeyUp(e); });
};

VT.Interaction.prototype.screenPt = function (e) {
  var r = this.svg.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};

VT.Interaction.prototype.toWorld = function (p) {
  var c = this.app.camera;
  return { x: (p.x - c.x) / c.k, y: (p.y - c.y) / c.k };
};

VT.Interaction.prototype.hit = function (target) {
  var t = target && target.closest ? target : null;
  if (!t) return { kind: 'empty' };
  var h = t.closest('.handle');
  if (h) return { kind: 'handle', nodeId: h.getAttribute('data-node-id'), anchor: h.getAttribute('data-anchor') };
  var band = t.closest('.edge-band');
  if (band) return { kind: 'band', nodeId: band.getAttribute('data-node-id') };
  var g = t.closest('.node');
  if (g) return { kind: 'node', nodeId: g.getAttribute('data-node-id') };
  var eh = t.closest('.edge');
  if (eh) return { kind: 'edge', edgeId: eh.getAttribute('data-edge-id') };
  return { kind: 'empty' };
};

VT.Interaction.prototype.nodeAtClient = function (clientX, clientY, excludeId) {
  var els = document.elementsFromPoint(clientX, clientY);
  for (var i = 0; i < els.length; i++) {
    var g = els[i].closest && els[i].closest('.node');
    if (g) {
      var id = g.getAttribute('data-node-id');
      if (id !== excludeId) return id;
    }
  }
  return null;
};

VT.Interaction.prototype.onDown = function (e) {
  var app = this.app;
  if (app.editor.isEditing()) app.editor.commit();
  if (e.button !== 0 && e.button !== 1) return;
  e.preventDefault();
  app.history.mark(); // one pointer gesture = one undo step
  var sp = this.screenPt(e), wp = this.toWorld(sp);
  var h = this.hit(e.target);
  this.svg.setPointerCapture(e.pointerId);

  if (this.spaceDown || e.button === 1) {
    this.startPan(sp);
    return;
  }
  // someone else is dragging/editing this box: it is visible but cannot be grabbed (spec 6)
  if ((h.kind === 'handle' || h.kind === 'band' || h.kind === 'node') && app.deniedByLock(h.nodeId)) {
    try { this.svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    return;
  }
  if (h.kind === 'handle' || h.kind === 'band') {
    this.mode = 'link';
    this.drag = { sourceId: h.nodeId, startScreen: sp, moved: false };
    app.ui.selection = { kind: 'node', id: h.nodeId };
  } else if (h.kind === 'node') {
    var n = app.model.node(h.nodeId);
    app.presence.acquire(h.nodeId, 'move');
    this.mode = 'move';
    this.drag = { nodeId: h.nodeId, startWorld: wp, startScreen: sp, ox: n.x, oy: n.y, moved: false };
    app.ui.selection = { kind: 'node', id: h.nodeId };
  } else if (h.kind === 'edge') {
    this.mode = null;
    app.ui.selection = { kind: 'edge', id: h.edgeId };
  } else {
    app.ui.selection = null;
    this.startPan(sp);
  }
  app.requestRender();
};

VT.Interaction.prototype.startPan = function (sp) {
  var c = this.app.camera;
  this.mode = 'pan';
  this.drag = { startScreen: sp, cx: c.x, cy: c.y };
  this.svg.classList.add('panning');
};

VT.Interaction.prototype.onMove = function (e) {
  var app = this.app, sp = this.screenPt(e), wp = this.toWorld(sp), d = this.drag;
  app.presence.setCursor(wp); // others see my cursor (world coords, so their own pan/zoom applies)
  if (!this.mode) return;
  if (this.mode === 'pan') {
    app.camera.x = d.cx + (sp.x - d.startScreen.x);
    app.camera.y = d.cy + (sp.y - d.startScreen.y);
    app.requestRender();
  } else if (this.mode === 'move') {
    var n = app.model.node(d.nodeId);
    if (!n) return;
    // ignore click wobble so a plain click never nudges/snaps the box
    if (!d.moved && Math.hypot(sp.x - d.startScreen.x, sp.y - d.startScreen.y) < this.MOVE_MIN_PX) return;
    var x = d.ox + (wp.x - d.startWorld.x), y = d.oy + (wp.y - d.startWorld.y);
    var snapped = this.snap(n, x, y);
    d.moved = true;
    app.ui.guides = snapped.guides;
    app.model.apply({ type: 'updateNode', id: n.id, patch: { x: snapped.x, y: snapped.y } });
  } else if (this.mode === 'link') {
    var src = app.model.node(d.sourceId);
    if (!src) return;
    if (Math.hypot(sp.x - d.startScreen.x, sp.y - d.startScreen.y) >= this.LINK_MIN_PX) d.moved = true;
    var target = this.nodeAtClient(e.clientX, e.clientY, d.sourceId);
    app.ui.dropTargetId = target;
    var p1 = VT.Geo.clipToBox(src, target ? VT.Geo.center(app.model.node(target)) : wp);
    var p2 = target ? VT.Geo.clipToBox(app.model.node(target), VT.Geo.center(src)) : wp;
    app.ui.tempLine = { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
    app.requestRender();
  }
};

VT.Interaction.prototype.onUp = function (e) {
  if (!this.mode) return;
  var app = this.app, d = this.drag, mode = this.mode;
  this.mode = null;
  this.drag = null;
  this.svg.classList.remove('panning');
  try { this.svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }

  if (mode === 'pan') {
    app.saveCamera();
  } else if (mode === 'move') {
    app.ui.guides = [];
    app.presence.release(d.nodeId);
  } else if (mode === 'link') {
    var target = this.nodeAtClient(e.clientX, e.clientY, d.sourceId);
    app.ui.tempLine = null;
    app.ui.dropTargetId = null;
    if (target) {
      app.connect(d.sourceId, target);
    } else if (d.moved) {
      var wp = this.toWorld(this.screenPt(e));
      var nid = app.createNodeAt(wp.x, wp.y);
      app.connect(d.sourceId, nid);
      app.editor.begin(nid, true);
    }
  }
  app.requestRender();
};

// Stop the current gesture without finishing it (lost a lock race). The pointer stays
// captured until it is released; onUp then sees no mode and does nothing.
VT.Interaction.prototype.cancel = function () {
  var d = this.drag, mode = this.mode;
  this.mode = null;
  this.drag = null;
  this.svg.classList.remove('panning');
  this.app.ui.guides = [];
  this.app.ui.tempLine = null;
  this.app.ui.dropTargetId = null;
  if (mode === 'move' && d) this.app.presence.release(d.nodeId);
  this.app.requestRender();
};

// Snap the moving box's left/center/right and top/middle/bottom to other boxes.
VT.Interaction.prototype.snap = function (n, x, y) {
  var app = this.app, th = this.SNAP_PX / app.camera.k;
  var bestX = null, bestY = null;
  var nodes = app.model.doc.nodes;
  var mx = [0, n.w / 2, n.w], my = [0, n.h / 2, n.h];
  for (var id in nodes) {
    if (id === n.id) continue;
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
  // pointer capture retargets click/dblclick to the svg, so hit-test by position
  var h = this.hit(document.elementFromPoint(e.clientX, e.clientY));
  if (h.kind === 'node' || h.kind === 'band' || h.kind === 'handle') {
    app.editor.begin(h.nodeId, false); // refuses (with a toast) if someone else holds the box
  } else if (h.kind === 'empty') {
    var wp = this.toWorld(this.screenPt(e));
    var id = app.createNodeAt(wp.x, wp.y);
    app.editor.begin(id, true);
  }
};

VT.Interaction.prototype.onWheel = function (e) {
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
  var mod = e.ctrlKey || e.metaKey;
  var z = e.code === 'KeyZ' || e.key === 'z' || e.key === 'Z';
  var y = e.code === 'KeyY' || e.key === 'y' || e.key === 'Y';
  if (mod && z && !e.shiftKey) { e.preventDefault(); app.undo(); return; }
  if (mod && ((z && e.shiftKey) || y)) { e.preventDefault(); app.redo(); return; }
  app.history.mark(); // one key press = one undo step
  if (e.code === 'Space') {
    e.preventDefault();
    this.spaceDown = true;
    this.svg.classList.add('space');
  } else if (e.key === 'Delete') {
    // Backspace is deliberately ignored: after Enter commits text the box stays
    // selected, and a reflex Backspace must not wipe the whole box.
    var s = app.ui.selection;
    if (!s) return;
    e.preventDefault();
    if (s.kind === 'node' && app.deniedByLock(s.id)) return;
    if (s.kind === 'node') app.model.apply({ type: 'removeNode', id: s.id });
    else if (s.kind === 'edge') app.model.apply({ type: 'removeEdge', id: s.id });
    app.ui.selection = null;
    app.requestRender();
  } else if ((e.key === 'Enter' || e.key === 'F2') && app.ui.selection && app.ui.selection.kind === 'node') {
    e.preventDefault();
    app.editor.begin(app.ui.selection.id, false);
  }
};

VT.Interaction.prototype.onKeyUp = function (e) {
  if (e.code === 'Space') {
    this.spaceDown = false;
    this.svg.classList.remove('space');
  }
};
