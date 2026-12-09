// SVG rendering. Keyed reconcile of nodes and edges; per-client UI state
// (camera, selection, editing, guides) is passed in and never stored in the model.
var VT = window.VT || (window.VT = {});

VT.View = function (svg) {
  this.svg = svg;
  this.viewport = svg.querySelector('#viewport');
  this.layerNodes = svg.querySelector('#layer-nodes');
  this.layerEdges = svg.querySelector('#layer-edges');
  this.layerGuides = svg.querySelector('#layer-guides');
  this.layerLocks = svg.querySelector('#layer-locks');
  this.layerCursors = svg.querySelector('#layer-cursors');
  this.tempLine = svg.querySelector('#temp-line');
  this.marquee = svg.querySelector('#marquee');
  this.nodeEls = {};
  this.edgeEls = {};
};

VT.View.NS = 'http://www.w3.org/2000/svg';

VT.View.prototype.el = function (tag, attrs, parent) {
  var e = document.createElementNS(VT.View.NS, tag);
  if (attrs) for (var k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
};

VT.View.prototype.render = function (app) {
  var model = app.model, ui = app.ui, cam = app.camera;
  this.viewport.setAttribute('transform', 'translate(' + cam.x + ',' + cam.y + ') scale(' + cam.k + ')');
  // dot grid follows the camera so panning/zooming is visible on an empty sheet
  var gs = 24 * cam.k;
  this.svg.style.backgroundSize = gs + 'px ' + gs + 'px';
  this.svg.style.backgroundPosition = cam.x + 'px ' + cam.y + 'px';
  this.renderEdges(model, ui);
  this.renderNodes(model, ui, cam);
  this.renderGuides(ui, cam);
  this.renderTemp(ui, cam);
  this.renderMarquee(ui);
  this.renderLocks(model, ui, cam, ui.me);
  this.renderCursors(ui, cam);
};

// Boxes someone else is dragging/editing: outline in the holder's color + name tag.
VT.View.prototype.renderLocks = function (model, ui, cam, me) {
  var L = this.layerLocks;
  while (L.firstChild) L.removeChild(L.firstChild);
  var locks = ui.locks || {};
  for (var id in locks) {
    var l = locks[id], n = model.node(id);
    if (l.clientID === me) continue;
    if (!n) { this.renderEdgeLock(model, id, l, cam); continue; }
    var pad = 3 / cam.k;
    this.el('rect', {
      'class': 'lock-outline', 'data-node-id': id, x: n.x - pad, y: n.y - pad, width: n.w + pad * 2, height: n.h + pad * 2,
      rx: 8, ry: 8, stroke: l.color, 'stroke-width': 2.5 / cam.k
    }, L);
    // name tag above the box's top-left corner, constant screen size
    var g = this.el('g', { 'class': 'lock-tag', 'data-node-id': id, transform: 'translate(' + (n.x - pad) + ',' + (n.y - pad) + ') scale(' + (1 / cam.k) + ')' }, L);
    var label = (l.name || '?') + (l.kind === 'edit' ? ' 編集中' : ' 移動中');
    var w = VT.Text.measureSmall(label) + 12;
    this.el('rect', { x: 0, y: -20, width: w, height: 18, rx: 4, ry: 4, fill: l.color }, g);
    var t = this.el('text', { 'class': 'lock-label', x: 6, y: -7 }, g);
    t.textContent = label;
  }
};

// Someone else is editing an edge's label: outline the label (even while still empty)
// in the holder's color and put the name tag above it.
VT.View.prototype.renderEdgeLock = function (model, id, l, cam) {
  var e = model.edge(id), p = e && VT.Geo.edgePoints(model, e);
  if (!p) return;
  var L = this.layerLocks, b = VT.Geo.labelBox(p, e.label || ''), pad = 3 / cam.k;
  this.el('rect', {
    'class': 'lock-outline', 'data-edge-id': id, x: b.x - pad, y: b.y - pad, width: b.w + pad * 2, height: b.h + pad * 2,
    rx: 4, ry: 4, stroke: l.color, 'stroke-width': 2.5 / cam.k
  }, L);
  var g = this.el('g', { 'class': 'lock-tag', 'data-edge-id': id, transform: 'translate(' + (b.x - pad) + ',' + (b.y - pad) + ') scale(' + (1 / cam.k) + ')' }, L);
  var label = (l.name || '?') + ' 編集中';
  var w = VT.Text.measureSmall(label) + 12;
  this.el('rect', { x: 0, y: -20, width: w, height: 18, rx: 4, ry: 4, fill: l.color }, g);
  var t = this.el('text', { 'class': 'lock-label', x: 6, y: -7 }, g);
  t.textContent = label;
};

// Other people's cursors with their names (world coords -> each viewer's own camera).
VT.View.prototype.renderCursors = function (ui, cam) {
  var L = this.layerCursors;
  while (L.firstChild) L.removeChild(L.firstChild);
  var peers = ui.peers || [];
  for (var i = 0; i < peers.length; i++) {
    var p = peers[i];
    if (!p.cursor) continue;
    var g = this.el('g', { 'class': 'cursor', 'data-client-id': p.clientID, transform: 'translate(' + p.cursor.x + ',' + p.cursor.y + ') scale(' + (1 / cam.k) + ')' }, L);
    this.el('path', { d: 'M0,0 L0,16 L4.5,12 L7.5,19 L10,18 L7,11 L12.5,11 Z', fill: p.color, stroke: '#fff', 'stroke-width': 1 }, g);
    var w = VT.Text.measureSmall(p.name) + 12;
    this.el('rect', { x: 12, y: 16, width: w, height: 18, rx: 4, ry: 4, fill: p.color }, g);
    var t = this.el('text', { 'class': 'cursor-label', x: 18, y: 29 }, g);
    t.textContent = p.name;
  }
};

VT.View.prototype.renderNodes = function (model, ui, cam) {
  var nodes = model.doc.nodes, seen = {};
  for (var id in nodes) {
    var n = nodes[id];
    seen[id] = true;
    var g = this.nodeEls[id];
    if (!g) {
      g = this.el('g', { 'class': 'node', 'data-node-id': id }, this.layerNodes);
      this.el('rect', { 'class': 'box', rx: 6, ry: 6 }, g);
      this.el('text', { 'class': 'label', 'text-anchor': 'middle' }, g);
      this.el('rect', { 'class': 'edge-band', rx: 6, ry: 6, 'data-node-id': id }, g);
      var anchors = ['n', 'e', 's', 'w'];
      for (var i = 0; i < 4; i++) this.el('circle', { 'class': 'handle', r: 5, 'data-anchor': anchors[i], 'data-node-id': id }, g);
      this.el('title', null, g); // tooltip while someone else holds the box
      g._text = null;
      this.nodeEls[id] = g;
    }
    var cls = 'node';
    var lk = ui.locks && ui.locks[id];
    if (lk && lk.clientID === ui.me) lk = null;
    if (lk) cls += ' locked';
    var tip = lk ? lk.name + ' さんが' + (lk.kind === 'edit' ? '編集中' : '移動中') + '（操作できません）' : '';
    var title = g.childNodes[7];
    if (title.textContent !== tip) title.textContent = tip;
    if (ui.selection.nodes[id]) cls += ' selected';
    if (ui.editingId === id) cls += ' editing';
    if (ui.dropTargetId === id) cls += ' drop-target';
    g.setAttribute('class', cls);
    g.setAttribute('transform', 'translate(' + n.x + ',' + n.y + ')');
    var box = g.childNodes[0], label = g.childNodes[1], band = g.childNodes[2];
    box.setAttribute('width', n.w); box.setAttribute('height', n.h);
    band.setAttribute('width', n.w); band.setAttribute('height', n.h);
    var text = model.textOf(id);
    if (g._text !== text || g._w !== n.w || g._h !== n.h) {
      this.layoutLabel(label, text, n);
      g._text = text; g._w = n.w; g._h = n.h;
    }
    var hp = [[n.w / 2, 0], [n.w, n.h / 2], [n.w / 2, n.h], [0, n.h / 2]];
    // keep handles a constant screen size
    var r = 5 / cam.k;
    for (var j = 0; j < 4; j++) {
      var h = g.childNodes[3 + j];
      h.setAttribute('cx', hp[j][0]); h.setAttribute('cy', hp[j][1]); h.setAttribute('r', r);
      h.setAttribute('stroke-width', 1.5 / cam.k);
      var onAnchor = ui.dropTargetId === id && ui.dropAnchor === h.getAttribute('data-anchor');
      h.setAttribute('class', onAnchor ? 'handle drop-anchor' : 'handle');
      if (onAnchor) h.setAttribute('r', r * 1.6);
    }
    if (n.type === 'image' || n.type === 'file') VT.Attach.renderFace(this, g, n, model); // web/js/attachments.js
  }
  for (var oid in this.nodeEls) {
    if (!seen[oid]) { this.layerNodes.removeChild(this.nodeEls[oid]); delete this.nodeEls[oid]; }
  }
};

VT.View.prototype.layoutLabel = function (label, text, n) {
  while (label.firstChild) label.removeChild(label.firstChild);
  var lines = (text || '').split('\n');
  var T = VT.Text;
  var total = lines.length * T.LINE_H;
  var top = (n.h - total) / 2;
  for (var i = 0; i < lines.length; i++) {
    var ts = this.el('tspan', { x: n.w / 2, y: top + T.LINE_H * i + T.LINE_H * 0.75 }, label);
    ts.textContent = lines[i] || '​';
  }
};

VT.View.prototype.renderEdges = function (model, ui) {
  var edges = model.doc.edges, seen = {};
  for (var id in edges) {
    var e = edges[id];
    var p = VT.Geo.edgePoints(model, e);
    if (!p) continue;
    seen[id] = true;
    var g = this.edgeEls[id];
    if (!g) {
      g = this.el('g', { 'class': 'edge', 'data-edge-id': id }, this.layerEdges);
      this.el('polyline', { 'class': 'line' }, g);                     // [0] p1 [stubs] p2
      this.el('polyline', { 'class': 'hit', 'data-edge-id': id }, g);  // [1]
      this.el('path', { 'class': 'arrow' }, g);                       // [2] arrowheads
      var lg = this.el('g', { 'class': 'edge-label', 'data-edge-id': id }, g); // [3] label
      this.el('rect', { 'class': 'label-bg', rx: 3, ry: 3 }, lg);
      this.el('text', { 'class': 'label-text', 'text-anchor': 'middle' }, lg);
      this.el('title', null, g);                                       // [4] tooltip while locked
      g._label = null;
      this.edgeEls[id] = g;
    }
    var cls = 'edge';
    if (ui.selection.edges[id]) cls += ' selected';
    var lk = ui.locks && ui.locks[id];
    if (lk && lk.clientID === ui.me) lk = null;
    if (lk) cls += ' locked';
    if (ui.editingEdgeId === id) cls += ' editing';
    g.setAttribute('class', cls);
    var tip = lk ? lk.name + ' さんがラベルを編集中（操作できません）' : '';
    if (g.childNodes[4].textContent !== tip) g.childNodes[4].textContent = tip;
    var pa = VT.Geo.pointsAttr(p.pts);
    g.childNodes[0].setAttribute('points', pa);
    g.childNodes[1].setAttribute('points', pa);
    this.renderArrow(g.childNodes[2], p, e.dir || 'forward');
    this.renderEdgeLabel(g, p, e.label || '');
  }
  for (var oid in this.edgeEls) {
    if (!seen[oid]) { this.layerEdges.removeChild(this.edgeEls[oid]); delete this.edgeEls[oid]; }
  }
};

VT.View.ARROW_SIZE = 11; // world units

// dir: 'forward' = tip at the 'to' end, 'both' = both ends, 'none' = no arrowhead.
// Each head follows the path's end segment, so on a fixed anchor it lies on the
// outward stub (outside the box), pointing into the anchor.
VT.View.prototype.renderArrow = function (path, p, dir) {
  var s = VT.View.ARROW_SIZE, d = '', q = p.pts, n = q.length;
  if (dir === 'forward' || dir === 'both') d += VT.Geo.arrowPath(q[n - 2].x, q[n - 2].y, q[n - 1].x, q[n - 1].y, s);
  if (dir === 'both') d += ' ' + VT.Geo.arrowPath(q[1].x, q[1].y, q[0].x, q[0].y, s);
  path.setAttribute('d', d);
  path.setAttribute('data-dir', dir);
  path.style.display = d ? '' : 'none';
};

// Label at the path's midpoint, on a background so the line does not cross the text.
VT.View.prototype.renderEdgeLabel = function (g, p, text) {
  var lg = g.childNodes[3];
  if (!text) { lg.style.display = 'none'; return; }
  lg.style.display = '';
  var b = VT.Geo.labelBox(p, text), T = VT.Text;
  lg.setAttribute('transform', 'translate(' + b.x + ',' + b.y + ')');
  var bg = lg.childNodes[0], t = lg.childNodes[1];
  bg.setAttribute('width', b.w); bg.setAttribute('height', b.h);
  if (g._label !== text) {
    while (t.firstChild) t.removeChild(t.firstChild);
    for (var i = 0; i < b.lines.length; i++) {
      var ts = this.el('tspan', { x: b.w / 2, y: T.LABEL_PAD_Y + T.LINE_H * i + T.LINE_H * 0.75 }, t);
      ts.textContent = b.lines[i] || '​';
    }
    g._label = text;
  }
  for (var j = 0; j < t.childNodes.length; j++) t.childNodes[j].setAttribute('x', b.w / 2);
};

VT.View.prototype.renderGuides = function (ui, cam) {
  while (this.layerGuides.firstChild) this.layerGuides.removeChild(this.layerGuides.firstChild);
  var gs = ui.guides || [];
  for (var i = 0; i < gs.length; i++) {
    var l = this.el('line', { 'class': 'guide', x1: gs[i].x1, y1: gs[i].y1, x2: gs[i].x2, y2: gs[i].y2 }, this.layerGuides);
    l.setAttribute('stroke-width', 1 / cam.k);
  }
};

VT.View.prototype.renderTemp = function (ui, cam) {
  var t = ui.tempLine;
  if (!t) { this.tempLine.style.display = 'none'; return; }
  this.tempLine.style.display = '';
  this.tempLine.setAttribute('x1', t.x1); this.tempLine.setAttribute('y1', t.y1);
  this.tempLine.setAttribute('x2', t.x2); this.tempLine.setAttribute('y2', t.y2);
  this.tempLine.setAttribute('stroke-width', 1.5 / cam.k);
};

// Selection rectangle while left-dragging on empty space (screen coords, outside the viewport).
VT.View.prototype.renderMarquee = function (ui) {
  var m = ui.marquee, r = this.marquee;
  if (!m) { r.style.display = 'none'; return; }
  r.style.display = '';
  r.setAttribute('x', m.x); r.setAttribute('y', m.y);
  r.setAttribute('width', m.w); r.setAttribute('height', m.h);
};
