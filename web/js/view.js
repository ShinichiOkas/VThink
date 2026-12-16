// SVG rendering. Keyed reconcile of nodes and edges; per-client UI state
// (camera, selection, editing, guides) is passed in and never stored in the model.
var VT = window.VT || (window.VT = {});

VT.View = function (svg) {
  this.svg = svg;
  this.viewport = svg.querySelector('#viewport');
  this.layerNodes = svg.querySelector('#layer-nodes');
  this.layerEdges = svg.querySelector('#layer-edges');
  this.layerGroups = svg.querySelector('#layer-groups');
  this.groupEls = {};
  this.layerGuides = svg.querySelector('#layer-guides');
  this.layerLocks = svg.querySelector('#layer-locks');
  // end handles of selected lines (drag one onto another box = reconnect); above the boxes, below the lock tags
  this.layerEdgeEnds = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  this.layerEdgeEnds.setAttribute('id', 'layer-edge-ends');
  this.layerLocks.parentNode.insertBefore(this.layerEdgeEnds, this.layerLocks);
  this.edgeEndEls = {};
  this.edgeSegEls = {}; // segment handles of selected orthogonal lines (drag = bend the route, interaction.js mode 'bend')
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
  this.renderGroups(model, ui, cam);
  this.renderTables(model, ui, cam); // stage 5: tableview.js
  this.renderEdges(model, ui, cam);
  this.renderNodes(model, ui, cam);
  if (VT.ImageGroup) VT.ImageGroup.render(this, model, ui, cam); // the pictures of image groups (below the groups); after the nodes: it also keeps their pictures at the back
  this.renderEdgeEnds(model, ui, cam);
  this.renderEdgeSegs(model, ui, cam);
  if (VT.Shapes) VT.Shapes.renderHandles(this, model, ui, cam); // vertex handles of a selected line / polygon (shapes.js)
  this.renderGuides(ui, cam);
  VT.Resize.renderTip(this, ui, cam);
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
    var label = (l.name || '?') + ' ' + VT.lockWord(l.kind);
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
  var label = (l.name || '?') + (l.kind === 'reconnect' ? ' 付け替え中' : l.kind === 'bend' ? ' 経路を調整中' : ' 編集中');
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
  // avatars: how many nodes share each content (spec 3.3)
  var share = {};
  var Kd = VT.Kinds;
  for (var sid in nodes) if (Kd.can(nodes[sid], 'avatar')) share[nodes[sid].contentId] = (share[nodes[sid].contentId] || 0) + 1;
  for (var id in nodes) {
    var n = nodes[id], kind = Kd.get(n);
    if (kind.composite || n.hidden) continue; // group / table: drawn by renderGroups / renderTables
    seen[id] = true;
    // one box that fails to draw (a kind's face, a value from the sheet it cannot handle) is drawn as a "cannot draw" box and
    // logged once; the other boxes are still drawn
    try {
      this.renderNode(model, ui, cam, id, n, kind, share);
      this.renderFailed(id, null);
    } catch (e) {
      this.renderFailed(id, e, n);
    }
  }
  for (var oid in this.nodeEls) {
    if (!seen[oid]) { this.layerNodes.removeChild(this.nodeEls[oid]); delete this.nodeEls[oid]; }
  }
};

// one ordinary box (renderNodes)
VT.View.prototype.renderNode = function (model, ui, cam, id, n, kind, share) {
  var Kd = VT.Kinds;
  var g = this.nodeEls[id];
  if (!g) {
    g = this.el('g', { 'class': 'node', 'data-node-id': id }, this.layerNodes);
    this.el('rect', { 'class': 'box', rx: 6, ry: 6 }, g);
    this.el('text', { 'class': 'label', 'text-anchor': 'middle' }, g);
    this.el('rect', { 'class': 'edge-band', rx: 6, ry: 6, 'data-node-id': id }, g);
    var anchors = ['n', 'e', 's', 'w'];
    for (var i = 0; i < 4; i++) this.el('circle', { 'class': 'handle', r: 5, 'data-anchor': anchors[i], 'data-node-id': id }, g);
    this.el('title', null, g); // tooltip while someone else holds the box
    var mk = this.el('g', { 'class': 'avatar-mark', 'data-node-id': id }, g);
    g._mark = mk; // kept by reference: attachments append their picture after the fixed children
    this.el('circle', { r: 9 }, mk);
    this.el('text', { 'text-anchor': 'middle', y: 4 }, mk);
    this.el('title', null, mk);
    g._text = null;
    this.nodeEls[id] = g;
  }
  var cls = 'node k-' + kind.name; // the kind's name is a CSS class (shadow, fonts ...) and data-kind (tests)
  g.setAttribute('data-kind', kind.name);
  var lk = ui.locks && ui.locks[id];
  if (lk && lk.clientID === ui.me) lk = null;
  if (lk) cls += ' locked';
  var tip = lk ? lk.name + ' さんが' + VT.lockWord(lk.kind) + '（操作できません）' : '';
  var title = g.childNodes[7];
  if (title.textContent !== tip) title.textContent = tip;
  if (ui.selection.nodes[id]) cls += ' selected';
  if (ui.editingId === id) cls += ' editing';
  if (ui.dropTargetId === id) cls += ' drop-target';
  if (ui.gkDrag && ui.gkDrag.from && ui.gkDrag.ids.indexOf(id) >= 0) cls += ' gk-dragged'; // on its way to another place of a derived group
  if (n.layoutRole) cls += ' layout-center'; // the center / root of a mind map / tree
  g.setAttribute('class', cls);
  g.setAttribute('transform', 'translate(' + n.x + ',' + n.y + ')');
  var box = g.childNodes[0], label = g.childNodes[1], band = g.childNodes[2];
  box.setAttribute('width', n.w); box.setAttribute('height', n.h);
  band.setAttribute('width', n.w); band.setAttribute('height', n.h);
  var look = Kd.lookOf(n); // the node's own style attributes over its kind's defaults
  var rxv = kind.rx ? kind.rx(n, look) : look.rx; // a kind may compute its corner radius (pill: half the height)
  box.setAttribute('rx', rxv); box.setAttribute('ry', rxv);
  band.setAttribute('rx', rxv); band.setAttribute('ry', rxv);
  label.style.display = kind.ownLabel ? 'none' : ''; // doc / class draw their own text (kind.render)
  var cont = model.doc.contents[n.contentId];
  var text = model.textOf(id), st = VT.Text.styleOf(cont), face = n.face && n.face.tcolor, sig = VT.Text.styleSig(st) + (face || '') + (VT.Badges ? VT.Badges.sig(cont) : '');
  if (!kind.ownLabel && (g._text !== text || g._w !== n.w || g._h !== n.h || g._sig !== sig)) {
    VT.Text.applyTo(label, st);
    label.style.fill = st.color || face || ''; // face: the text colour a derived group gives its members (groupkinds.js)
    this.layoutLabel(label, text, n, st, cont);
    g._text = text; g._w = n.w; g._h = n.h; g._sig = sig;
  }
  VT.View.applyBoxStyle(g, look);
  var cnt = share[n.contentId] || 1, mark = g._mark;
  if (cnt > 1) {
    cls += ' avatar';
    mark.style.display = '';
    mark.setAttribute('transform', 'translate(' + n.w + ',0) scale(' + (1 / cam.k) + ')');
    if (mark.childNodes[1].textContent !== String(cnt)) mark.childNodes[1].textContent = String(cnt);
    mark.childNodes[2].textContent = '化身 ' + cnt + ' 個（クリックで次の化身へ）';
  } else {
    mark.style.display = 'none';
  }
  g.setAttribute('class', cls);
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
  if (kind.render) kind.render(this, g, n, model, ui, cam); // the kind's face: picture, folded corner, Markdown, class compartments
  if (g.lastChild !== mark) g.appendChild(mark); // the avatar mark stays on top of the picture
  if (VT.Kinds.resizableOf(n, model.doc.contents[n.contentId])) VT.Resize.render(this, g, n, ui, cam); // corner handles of a selected resizable node (kinds.js); just below the mark
  if (kind.rotatable) VT.Rotate.render(this, g, n, ui, cam); // the round rotation handle of a selected icon (kinds.js)
  VT.Kinds.decorate(this, g, n, model, ui, cam); // extra drawings of any node: the attached badge (kinds.js H0, badges.js)
};

// A box whose drawing threw: mark it (a dashed outline and 「描けません」) and log the error once per box and message;
// e === null: the box was drawn, take the mark away.
VT.View.prototype.renderFailed = function (id, e, n) {
  var g = this.nodeEls[id], seen = this._renderErrs || (this._renderErrs = Object.create(null));
  if (!e) {
    if (g && g._failMark) { if (g._failMark.parentNode === g) g.removeChild(g._failMark); g._failMark = null; }
    delete seen[id];
    return;
  }
  var msg = String(e && e.message || e);
  if (seen[id] !== msg) { seen[id] = msg; console.error('VThink: the box ' + id + ' could not be drawn:', e); }
  if (!g) return;
  g.setAttribute('class', (g.getAttribute('class') || 'node').replace(/\s*render-failed/g, '') + ' render-failed');
  if (!g._failMark || g._failMark.parentNode !== g) {
    var mk = g._failMark = this.el('g', { 'class': 'render-failed-mark' }, g);
    this.el('rect', { x: 0, y: 0, width: 120, height: 40, fill: 'none', stroke: '#c0392b', 'stroke-width': 2, 'stroke-dasharray': '6 4' }, mk);
    var t = this.el('text', { x: 0, y: 56, fill: '#c0392b', 'font-size': 12 }, mk); // under the box (its own label may still be inside)
    t.textContent = '描けません';
  }
  var r = g._failMark.firstChild, ok = n && isFinite(n.w) && isFinite(n.h) && n.w > 0 && n.h > 0;
  r.setAttribute('width', ok ? n.w : 120); r.setAttribute('height', ok ? n.h : 40); r.nextSibling.setAttribute('y', (ok ? n.h : 40) + 16);
  if (g.lastChild !== g._failMark) g.appendChild(g._failMark);
};

// Groups (stage 3): an outline with a title strip, auto-fitted to the children (geometry
// comes from the model mirror). Outer groups first so inner ones are drawn on top.
// Only the outline stroke and the title strip take the pointer: blank space inside a
// group still pans / double-clicks like the sheet.
VT.View.prototype.renderGroups = function (model, ui, cam) {
  var nodes = model.doc.nodes, seen = {}, list = [];
  for (var id in nodes) if (nodes[id].type === 'group' && !nodes[id].hidden) list.push(nodes[id]); // hidden: folded away in a derived group (groupkinds.js)
  list.sort(function (a, b) { return a.depth - b.depth || (a.id < b.id ? -1 : 1); });
  var TH = VT.Groups.TITLE_H, prev = null;
  for (var i = 0; i < list.length; i++) {
    var n = list[i], gid = n.id;
    seen[gid] = true;
    var g = this.groupEls[gid];
    if (!g) {
      g = this.el('g', { 'class': 'group', 'data-node-id': gid }, this.layerGroups);
      this.el('rect', { 'class': 'group-outline', rx: 10, ry: 10 }, g);              // 0
      this.el('rect', { 'class': 'group-title-bg group-grab', 'data-node-id': gid }, g); // 1
      this.el('text', { 'class': 'group-title' }, g);                                // 2
      this.el('rect', { 'class': 'group-hit group-grab', rx: 10, ry: 10, 'data-node-id': gid }, g); // 3
      this.el('title', null, g);                                                     // 4
      this.el('text', { 'class': 'group-layout-tag' }, g);                           // 5 active layout name
      var ga = ['n', 'e', 's', 'w'];                                                 // 6..9 connection handles (groups are nodes: lines attach to them)
      for (var gi = 0; gi < 4; gi++) this.el('circle', { 'class': 'handle', r: 5, 'data-anchor': ga[gi], 'data-node-id': gid }, g);
      g._mark = null;
      g._rzwrap = this.el('g', { 'class': 'rz-wrap' }, g);                           // 10 corner handles of a manual-size frame (VT.Resize, kinds.js)
      g._rzwrap._mark = null;
      g._deco = this.el('g', { 'class': 'group-deco' }, g);                          // 11 what a derived group draws under its members (groupkinds.js)
      this.groupEls[gid] = g;
    }
    // keep depth order, but never re-insert an element that is already in place (that would
    // break click/dblclick on it)
    var want = prev ? prev.nextSibling : this.layerGroups.firstChild;
    if (want !== g) this.layerGroups.insertBefore(g, want);
    prev = g;
    var cls = 'group';
    var lk = ui.locks && ui.locks[gid];
    if (lk && lk.clientID === ui.me) lk = null;
    if (lk) cls += ' locked';
    if (ui.selection.nodes[gid]) cls += ' selected';
    if (ui.editingId === gid) cls += ' editing';
    if (ui.dropGroupId === gid) cls += ' drop-target';
    if (ui.dropTargetId === gid) cls += ' link-target';
    if (n.layoutRole) cls += ' layout-center'; // a line is being dropped on this group
    var dk = VT.GroupKinds.of(n);
    if (dk) g.setAttribute('data-gkind', dk.name); else g.removeAttribute('data-gkind');
    if (n.imgg) cls += ' imggroup'; // a picture that is also a group (imagegroup.js): no title strip, the picture is its face
    g.setAttribute('class', cls);
    var tip = lk ? lk.name + ' さんが' + (lk.kind === 'edit' ? '編集中' : '移動中') + '（操作できません）' : '';
    if (g.childNodes[4].textContent !== tip) g.childNodes[4].textContent = tip;
    var o = g.childNodes[0], tb = g.childNodes[1], tt = g.childNodes[2], hit = g.childNodes[3];
    o.setAttribute('x', n.x); o.setAttribute('y', n.y); o.setAttribute('width', n.w); o.setAttribute('height', n.h);
    o.setAttribute('stroke-width', (ui.selection.nodes[gid] ? 2.2 : 1.4) / Math.max(cam.k, 0.5));
    hit.setAttribute('x', n.x); hit.setAttribute('y', n.y); hit.setAttribute('width', n.w); hit.setAttribute('height', n.h);
    hit.setAttribute('stroke-width', 10 / cam.k);
    // corner radius (frames: rx) and optional tint (menu: 色) with its own opacity (fillop: 0 = no fill ... 1 = opaque)
    var grx = n.rx != null && isFinite(Number(n.rx)) ? Number(n.rx) : 10;
    o.setAttribute('rx', grx); o.setAttribute('ry', grx); hit.setAttribute('rx', grx); hit.setAttribute('ry', grx);
    var hasOp = n.fillop != null && isFinite(Number(n.fillop));
    if (n.color || hasOp) {
      var fop = hasOp ? Math.max(0, Math.min(1, Number(n.fillop))) : 0.12;
      o.style.fill = n.color || '#2b7de9';
      o.style.fillOpacity = ui.dropGroupId === gid ? Math.max(fop, 0.2) : fop;
      o.style.stroke = n.color || '';
    } else { o.style.fill = ''; o.style.fillOpacity = ''; o.style.stroke = ''; }
    VT.View.applyGroupFrame(o, n, ui.selection.nodes[gid] ? 1 : 0, cam);
    var rzw = g._rzwrap; // a manual-size frame: corner handles like a picture (kinds.js VT.Resize)
    rzw.setAttribute('transform', 'translate(' + n.x + ',' + n.y + ')');
    if (VT.Frames.resizable(nodes, n)) VT.Resize.render(this, rzw, n, ui, cam); else if (rzw._rz) rzw._rz.style.display = 'none'; // auto-size too: a corner drag makes it manual
    g.setAttribute('data-fixed', n.fixed ? '1' : '0');
    var gp = [[n.x + n.w / 2, n.y], [n.x + n.w, n.y + n.h / 2], [n.x + n.w / 2, n.y + n.h], [n.x, n.y + n.h / 2]];
    for (var hj = 0; hj < 4; hj++) {
      var gh = g.childNodes[6 + hj], onA = ui.dropTargetId === gid && ui.dropAnchor === gh.getAttribute('data-anchor');
      gh.setAttribute('cx', gp[hj][0]); gh.setAttribute('cy', gp[hj][1]);
      gh.setAttribute('r', (onA ? 8 : 5) / cam.k); gh.setAttribute('stroke-width', 1.5 / cam.k);
      gh.setAttribute('class', onA ? 'handle drop-anchor' : 'handle');
    }
    var title = model.textOf(gid) || '';
    if (tt.textContent !== title) tt.textContent = title;
    var tag = g.childNodes[5], tagText = '〔' + (n.layoutName || '自由') + '〕';
    if (tag.textContent !== tagText) tag.textContent = tagText;
    g.setAttribute('data-layout', n.layoutActive || 'free');
    var tw0 = Math.max(60, VT.Text.measureSmall(title) * 13 / 12 + 20), tagW = VT.Text.measureSmall(tagText) * 11 / 12 + 8;
    var tw = Math.min(n.w, tw0 + tagW);
    var bx = n.tpos === 'center' ? n.x + Math.max(0, n.w - tw) / 2 : n.x; // title strip: top left (default) or top middle
    g.setAttribute('data-tpos', n.tpos === 'center' ? 'center' : 'left');
    tb.setAttribute('x', bx); tb.setAttribute('y', n.y); tb.setAttribute('width', tw); tb.setAttribute('height', TH);
    tt.setAttribute('x', bx + 10); tt.setAttribute('y', n.y + TH - 7);
    tag.setAttribute('x', bx + tw0 - 6); tag.setAttribute('y', n.y + TH - 7);
    if (dk && dk.draw) dk.draw(this, g._deco, { app: VT.app, gid: gid, g: n, N: nodes, id: null, ids: [] }, ui, cam);
    else while (g._deco.firstChild) g._deco.removeChild(g._deco.firstChild);
  }
  for (var oid in this.groupEls) {
    if (!seen[oid]) { this.layerGroups.removeChild(this.groupEls[oid]); delete this.groupEls[oid]; }
  }
};

// The body text of a node is laid out by its kind's text renderer (kinds.js VT.TextRenderers: plain / rich ...).
VT.View.prototype.layoutLabel = function (label, text, n, st, content) {
  VT.TextRenderers.of(VT.Kinds.get(n)).layout(this, label, text, n, st, content);
};

VT.View.prototype.renderEdges = function (model, ui, cam) {
  var edges = model.doc.edges, seen = {};
  for (var id in edges) {
    var e = VT.View.edgeFor(ui, edges[id]);
    var p = VT.Geo.edgePoints(model, e);
    if (!p) continue;
    seen[id] = true;
    var g = this.edgeEls[id];
    if (!g) {
      g = this.el('g', { 'class': 'edge', 'data-edge-id': id }, this.layerEdges);
      g._stroke = this.el('polyline', { 'class': 'stroke' }, g);                // what you see (trimmed at arrowheads)
      g._line = this.el('polyline', { 'class': 'line' }, g);                    // p1 [stubs] p2: the geometry (not drawn)
      g._hit = this.el('polyline', { 'class': 'hit', 'data-edge-id': id }, g);  // wide invisible click area
      g._arrow = this.el('path', { 'class': 'arrow' }, g);                      // arrowheads
      var lg = this.el('g', { 'class': 'edge-label', 'data-edge-id': id }, g);  // label
      g._lg = lg;
      this.el('rect', { 'class': 'label-bg', rx: 3, ry: 3 }, lg);
      this.el('text', { 'class': 'label-text', 'text-anchor': 'middle' }, lg);
      g._title = this.el('title', null, g);                                     // tooltip while locked
      g._label = null;
      this.edgeEls[id] = g;
    }
    var cls = 'edge';
    if (ui.selection.edges[id]) cls += ' selected';
    var lk = ui.locks && ui.locks[id];
    if (lk && lk.clientID === ui.me) lk = null;
    if (lk) cls += ' locked';
    if (ui.editingEdgeId === id) cls += ' editing';
    if (ui.reconnect && ui.reconnect.edgeId === id) cls += ' reconnecting'; // its end is being dragged elsewhere
    if (ui.dropTargetId === id && !model.node(id)) cls += ' drop-target'; // a line end is being dropped on this line
    g.setAttribute('class', cls);
    var tip = lk ? lk.name + (lk.kind === 'reconnect' ? ' さんが付け替え中（操作できません）' : lk.kind === 'bend' ? ' さんが経路を調整中（操作できません）' : ' さんがラベルを編集中（操作できません）') : '';
    if (g._title.textContent !== tip) g._title.textContent = tip;
    var pa = VT.Geo.pointsAttr(p.pts);
    g._line.setAttribute('points', pa);
    // an end on another line leaves the middle of that line clickable (its text is written with a double click there)
    var onF = !model.node(e.from.nodeId), onT = !model.node(e.to.nodeId);
    g._hit.setAttribute('points', onF || onT ? VT.Geo.pointsAttr(VT.Geo.trimPath(p.pts, onF ? 10 : 0, onT ? 10 : 0)) : pa);
    var w = VT.View.edgeWidth(e), ends = VT.EdgeHeads.of(e), lay = VT.EdgeHeads.layout(p, ends, w); // the shapes at the two ends (edgeheads.js)
    g._stroke.setAttribute('points', VT.Geo.pointsAttr(VT.Geo.trimPath(p.pts, lay.a, lay.b)));
    this.renderEdgeStyle(g, e, w, !!ui.selection.edges[id]);
    this.renderArrow(g._arrow, p, lay.plain, w); // the filled arrowheads
    VT.EdgeHeads.draw(this, g, ends, lay);       // every other shape
    this.renderEdgeLabel(g, p, e.label || '');
    this.renderEdgeSpot(g, p, cls.indexOf(' drop-target') > 0 && !e.label, cam.k);
    var ek = VT.EdgeKinds.get(e);
    g.setAttribute('data-kind', ek.name);
    if (ek.render) ek.render(this, g, e, p, model); // an edge kind's own extra drawing (none for the base line)
  }
  for (var oid in this.edgeEls) {
    if (!seen[oid]) { this.layerEdges.removeChild(this.edgeEls[oid]); delete this.edgeEls[oid]; }
  }
};

// Two end handles (data-end = 'from' | 'to') on every selected line, at the ends of its path. Dragging one
// onto another box / midpoint handle reconnects that end (interaction.js, mode 'reconnect'). Constant
// screen size; not offered while someone else holds the line, nor on the line being reconnected.
VT.View.prototype.renderEdgeEnds = function (model, ui, cam) {
  var want = {}, L = this.layerEdgeEnds, r = 6 / cam.k;
  for (var id in ui.selection.edges) {
    var e = model.edge(id), p = e && VT.Geo.edgePoints(model, VT.View.edgeFor(ui, e));
    var lk = ui.locks && ui.locks[id];
    if (!p || (lk && lk.clientID !== ui.me)) continue;
    if (ui.reconnect && ui.reconnect.edgeId === id) continue;
    var ends = [['from', p.x1, p.y1], ['to', p.x2, p.y2]];
    for (var i = 0; i < 2; i++) {
      var key = id + '|' + ends[i][0];
      want[key] = true;
      var c = this.edgeEndEls[key];
      if (!c) {
        c = this.el('circle', { 'class': 'edge-end', 'data-edge-id': id, 'data-end': ends[i][0] }, L);
        this.edgeEndEls[key] = c;
      }
      c.setAttribute('cx', ends[i][1]); c.setAttribute('cy', ends[i][2]);
      c.setAttribute('r', r); c.setAttribute('stroke-width', 2 / cam.k);
    }
  }
  for (var k in this.edgeEndEls) {
    if (!want[k]) { L.removeChild(this.edgeEndEls[k]); delete this.edgeEndEls[k]; }
  }
};

// A square handle at the middle of every draggable segment of a selected orthogonal line. Dragging it moves the segment
// sideways (interaction.js mode 'bend'; the hand-bent route is stored as edge.waypoints). Constant screen size; not offered
// while someone else holds the line, nor while its end is being dragged.
VT.View.prototype.renderEdgeSegs = function (model, ui, cam) {
  var want = {}, L = this.layerEdgeEnds, sz = 9 / cam.k;
  for (var id in ui.selection.edges) {
    var e = model.edge(id), p = e && VT.Geo.edgePoints(model, VT.View.edgeFor(ui, e));
    var lk = ui.locks && ui.locks[id];
    if (!p || !(p.ortho || p.curve) || (lk && lk.clientID !== ui.me)) continue;
    if (ui.reconnect && ui.reconnect.edgeId === id) continue;
    if (p.curve) { // a curved line: one round handle on each waypoint, or (no waypoints yet) in the middle; dragging pulls the curve through the pointer
      var ee = VT.View.edgeFor(ui, e), cw = Array.isArray(ee.waypoints) ? ee.waypoints : [], cs = [];
      cw.forEach(function (q, qi) { if (q && isFinite(q.x) && isFinite(q.y)) cs.push({ i: qi, x: +q.x, y: +q.y }); });
      if (!cw.length) cs.push({ i: -1, x: p.mx, y: p.my });
      for (var ci = 0; ci < cs.length; ci++) {
        var ckey = id + '|c' + cs[ci].i;
        want[ckey] = true;
        var cr = this.edgeSegEls[ckey];
        if (!cr) {
          cr = this.el('rect', { 'class': 'edge-seg', 'data-edge-id': id, 'data-seg': cs[ci].i, 'data-axis': 'c' }, L);
          this.edgeSegEls[ckey] = cr;
        }
        cr.setAttribute('x', cs[ci].x - sz / 2); cr.setAttribute('y', cs[ci].y - sz / 2);
        cr.setAttribute('width', sz); cr.setAttribute('height', sz); cr.setAttribute('rx', sz / 2); cr.setAttribute('ry', sz / 2);
        cr.setAttribute('stroke-width', 1.5 / cam.k);
      }
      continue;
    }
    var segs = VT.Route.segments(p.chain);
    for (var i = 0; i < segs.length; i++) {
      var sg = segs[i];
      if (sg.len * cam.k < 24) continue; // too short to grab: skip (its neighbours stay reachable)
      var key = id + '|' + sg.i;
      want[key] = true;
      var r = this.edgeSegEls[key];
      if (!r) {
        r = this.el('rect', { 'class': 'edge-seg', 'data-edge-id': id, 'data-seg': sg.i }, L);
        this.edgeSegEls[key] = r;
      }
      r.setAttribute('data-axis', sg.horiz ? 'h' : 'v');
      r.setAttribute('x', sg.mx - sz / 2); r.setAttribute('y', sg.my - sz / 2);
      r.setAttribute('width', sz); r.setAttribute('height', sz); r.setAttribute('stroke-width', 1.5 / cam.k);
    }
  }
  for (var k in this.edgeSegEls) {
    if (!want[k]) { L.removeChild(this.edgeSegEls[k]); delete this.edgeSegEls[k]; }
  }
};

// The edge as drawn right now: while this client bends a route (ui.bend) the waypoints being dragged replace the stored
// ones; nothing is written to the document until the mouse is released (one undo step).
VT.View.edgeFor = function (ui, e) {
  var b = ui.bend;
  return b && b.edgeId === e.id ? Object.assign({}, e, { waypoints: b.waypoints }) : e;
};

VT.View.EDGE_WIDTHS = [1, 2, 4, 6];
VT.View.EDGE_STYLES = ['solid', 'dashed', 'dotted'];
// (the edge's own attribute, else its kind's default: VT.EdgeKinds, kinds.js)
VT.View.edgeWidth = function (e) { var w = Number(VT.EdgeKinds.attr(e, 'width')); return VT.View.EDGE_WIDTHS.indexOf(w) >= 0 ? w : 2; };
VT.View.edgeStyle = function (e) { var s = VT.EdgeKinds.attr(e, 'style'); return VT.View.EDGE_STYLES.indexOf(s) >= 0 ? s : 'solid'; };
// arrowhead length (world units): 11 at the standard width 2, grows with the line
VT.View.arrowSize = function (w) { return 8 + w * 1.5; };

// stroke-width / dash pattern of the visible stroke; the wide invisible hit stroke stays easy to hit.
VT.View.prototype.renderEdgeStyle = function (g, e, w, selected) {
  var st = VT.View.edgeStyle(e), sw = selected ? w + 1 : w, da = VT.View.dashFor(st, w);
  g._stroke.setAttribute('stroke-width', sw);
  g._stroke.style.strokeDasharray = da;
  g._stroke.style.strokeLinecap = st === 'dotted' ? 'round' : 'butt';
  g._hit.style.strokeWidth = Math.max(10, w + 8);
  g.setAttribute('data-style', st);
  g.setAttribute('data-width', w);
  var ecol = VT.EdgeKinds.attr(e, 'color');
  if (ecol) g.style.setProperty('--ec', ecol); else g.style.removeProperty('--ec');
};

// dash pattern of a line style at width w (edges and box frames)
VT.View.dashFor = function (st, w) {
  if (st === 'dashed') return Math.max(6, w * 4) + ' ' + Math.max(4, w * 2.5);
  if (st === 'dotted') return '0.01 ' + Math.max(3.5, w * 2.2);
  return '';
};
VT.View.BORDER_WIDTHS = [0, 1, 4, 6]; // missing = the original 1.2

// Frame / background of a box or an image/file node (attributes bg, bcolor, bstyle, bwidth; all
// missing = the original look). Set as CSS variables so the selection / avatar / drop-target
// rules in app.css still win where they must.
VT.View.applyBoxStyle = function (g, n) {
  var P = function (k, v) { if (v) g.style.setProperty(k, v); else g.style.removeProperty(k); };
  var hasW = n.bwidth != null && VT.View.BORDER_WIDTHS.indexOf(Number(n.bwidth)) >= 0, bw = hasW ? Number(n.bwidth) : 1.2;
  var st = VT.View.EDGE_STYLES.indexOf(n.bstyle) >= 0 ? n.bstyle : 'solid';
  P('--bg', n.bg);
  P('--bc', n.bcolor);
  P('--bw', hasW ? bw + 'px' : '');
  P('--bd', st === 'solid' ? '' : VT.View.dashFor(st, bw));
  P('--bcap', st === 'dotted' ? 'round' : '');
};

// A group's frame: colour / style / width (the tint `color` stays as before).
VT.View.applyGroupFrame = function (o, n, selected, cam) {
  var st = VT.View.EDGE_STYLES.indexOf(n.bstyle) >= 0 ? n.bstyle : 'solid';
  if (n.bcolor) o.style.stroke = n.bcolor;
  if (n.bwidth != null && !selected) o.setAttribute('stroke-width', Number(n.bwidth) / Math.max(cam.k, 0.5));
  o.style.strokeDasharray = st === 'solid' ? '' : VT.View.dashFor(st, n.bwidth != null ? Number(n.bwidth) || 1 : 1.4);
  o.style.strokeLinecap = st === 'dotted' ? 'round' : '';
};

// dir: 'forward' = tip at the 'to' end, 'backward' = tip at the 'from' end, 'both' = both ends,
// 'none' = no arrowhead. Each head follows the path's end segment, so on a fixed anchor it lies on
// the outward stub (outside the box), pointing into the anchor.
VT.View.prototype.renderArrow = function (path, p, dir, w) {
  var s = VT.View.arrowSize(w || 2), d = '', q = p.pts, n = q.length;
  if (dir === 'forward' || dir === 'both') d += VT.Geo.arrowPath(q[n - 2].x, q[n - 2].y, q[n - 1].x, q[n - 1].y, s);
  if (dir === 'backward' || dir === 'both') d += (d ? ' ' : '') + VT.Geo.arrowPath(q[1].x, q[1].y, q[0].x, q[0].y, s);
  path.setAttribute('d', d);
  path.setAttribute('data-dir', dir);
  path.style.display = d ? '' : 'none';
};

// Label at the path's midpoint, on a background so the line does not cross the text.
VT.View.prototype.renderEdgeLabel = function (g, p, text) {
  var lg = g._lg;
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

// While a line end is dropped on this line: the dot in its middle, where the end will sit (a line with a text has its text's box marked).
VT.View.prototype.renderEdgeSpot = function (g, p, on, k) {
  if (!on) { if (g._spot) { g.removeChild(g._spot); g._spot = null; } return; }
  if (!g._spot) g._spot = this.el('circle', { 'class': 'edge-spot' }, g);
  g._spot.setAttribute('cx', p.mx); g._spot.setAttribute('cy', p.my);
  g._spot.setAttribute('r', 8 / k); g._spot.setAttribute('stroke-width', 1.5 / k);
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
