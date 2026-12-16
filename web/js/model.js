// VThink model (stage 2): backed by a Y.Doc (CRDT) and kept in sync by the host server.
// Model.apply(op) is still the single mutation API. Every local op runs in one Yjs
// transaction with origin = VT.LOCAL (so Y.UndoManager tracks only our own edits).
// Readers (view, interaction) use `model.doc`, a plain JSON mirror of the Y.Doc that is
// rebuilt after every transaction, local or remote.
//
// Y.Doc shape (top-level maps):
//   nodes:    Y.Map<id, Y.Map{id, type (the KIND, kinds.js: 'text' base box | 'memo' | 'doc' | 'class' | 'image' | 'file' |
//                 'group' | 'table'; missing = 'text'), parentId:'root'|<group id>, contentId, x, y, w, h}>
//             (x,y = top-left, world units; children keep absolute coordinates. For a group,
//             x/y/w/h are only a fallback for an empty group: its outline is derived from
//             its children in rebuild(). A group's content is its title.)
//             Avatars (spec 3.3) = several nodes with the same contentId.
//   contents: Y.Map<id, Y.Map{id, text}>   (shared by avatar nodes in later stages)
//   edges:    Y.Map<id, Y.Map{id, from:{nodeId, anchor, t?}, to:{nodeId, anchor, t?}, label, dir}>
//             nodeId: what the end is attached to: a box / group / table, a part of a table (table.js), or ANOTHER LINE (its id in
//             `edges`; a box wins when both have the id): the end then sits on the middle of that line as drawn, or on the border
//             of its text's box when it has a text (VT.Geo.edgeBox). Never a loop (a line on itself, A on B on A): see loops().
//             anchor: 'auto' | 'n' | 'e' | 's' | 'w';  t (0..1, only with n/e/s/w; missing = the midpoint) = the position along that side
//             route:  'straight' (missing; today's line) | 'ortho' (horizontal / vertical segments only, route.js) | 'curve' (smooth Bezier, route.js);
//             waypoints: [{x, y}, ...] absolute world points a hand-bent ortho route / a curve goes through (missing = automatic route)
//             label:  text drawn at the line's midpoint ('' = none)
//             dir:    'forward' (arrowhead at the 'to' end; missing = forward) | 'none' | 'backward' | 'both'
//             fromHead / toHead: the shape at an end that `dir` gives one; missing = the filled arrowhead | 'open' | 'triangle' | 'diamond' |
//                     'diamondfill' | 'cross' | 'ball' | 'socket' (edgeheads.js; the UML relations are presets of style + dir + these)
//             style:  'solid' (missing) | 'dashed' | 'dotted';  width: 1|2 (missing)|4|6;  color: '#rrggbb' (missing = grey)
//             type:   the edge KIND (kinds.js VT.EdgeKinds); missing = the base 'line'. A missing style / width / dir / color
//                     is the kind's default (the base line: solid, 2, forward, grey).
// Styling (missing = the original look): a NODE has bg ('#rrggbb' | 'transparent'), bcolor, bstyle
//   ('solid'|'dashed'|'dotted'), bwidth (0|1|4|6; missing = 1.2) = its frame; a group's tint is `color`.
//   A CONTENT (shared by avatars) has font ('gothic'|'mincho'|'mono'|'hand'), fsize (12|18|24|32; 14 missing),
//   bold, italic, underline, strike (true), tcolor ('#rrggbb') = its text.
// Attributes are separate Y.Map keys, so concurrent edits of different attributes
// merge and the same attribute is last-writer-wins (spec 6).
var VT = window.VT || (window.VT = {});

VT.DEFAULT_TEXT = 'no name'; // what every new box / group starts with (and what an emptied one goes back to)

VT.LOCAL = { local: true }; // transaction origin of this client's own edits
// this client's own writes that are NOT a step of its Undo history: what an answer from the host fills in afterwards
// (a link card's page title / picture version, web/js/linknode.js). Seen as 'local' by listeners like VT.LOCAL.
VT.UNTRACKED = { local: true, untracked: true };

VT.newId = function (prefix) {
  var r = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  return (prefix || 'id') + '_' + r;
};

// The lines that hang on a set of boxes, directly or through other lines of the result. edges: {id: {from, to, ...}};
// has(end): is this end ({nodeId, ...}) on a box of the set? A line is in when each of its ends is on such a box or on a line
// that is in. Lines in a loop (A on B on A) hang on nothing: out. Returns the ids, a line always after the lines it hangs on.
VT.linesWithin = function (edges, has) {
  var own = Object.prototype.hasOwnProperty, wait = Object.create(null), users = Object.create(null), out = [];
  Object.keys(edges).forEach(function (id) {
    var e = edges[id], on = [], ok = !!e && [e.from, e.to].every(function (end) {
      if (!end || typeof end !== 'object' || typeof end.nodeId !== 'string') return false;
      if (has(end)) return true;
      if (!own.call(edges, end.nodeId)) return false;
      on.push(end.nodeId);
      return true;
    });
    if (!ok) return;
    if (!on.length) { out.push(id); return; }
    wait[id] = on.length;
    on.forEach(function (t) { (users[t] = users[t] || []).push(id); });
  });
  for (var i = 0; i < out.length; i++) (users[out[i]] || []).forEach(function (u) { if (--wait[u] === 0) out.push(u); });
  return out;
};

VT.emptyDoc = function () {
  return { version: 2, nodes: {}, contents: {}, edges: {}, groups: {}, parts: {} };
};

VT.Model = function (ydoc) {
  this.ydoc = ydoc || new Y.Doc();
  this.ynodes = this.ydoc.getMap('nodes');
  this.ycontents = this.ydoc.getMap('contents');
  this.yedges = this.ydoc.getMap('edges');
  this.listeners = [];
  this.doc = VT.emptyDoc();
  this.rebuild();
  var self = this;
  // fires once per transaction that touched the drawing (local, remote, undo)
  this.ydoc.on('afterTransaction', function (tr) {
    if (tr.changed.size === 0 && tr.changedParentTypes.size === 0) return;
    self.rebuild();
    self.emit({ type: tr.origin === VT.LOCAL || tr.origin === VT.UNTRACKED ? 'local' : 'remote', origin: tr.origin });
  });
};

VT.Model.prototype.rebuild = function () {
  this.doc = {
    version: 2,
    nodes: this.ynodes.toJSON(),
    contents: this.ycontents.toJSON(),
    edges: this.yedges.toJSON(),
    groups: {},
    parts: {}
  };
  // a node with no kind (data from before stage 6) is the base kind: the plain box (kinds.js)
  for (var nk in this.doc.nodes) if (!this.doc.nodes[nk].type) this.doc.nodes[nk].type = VT.Kinds.BASE;
  this.normalize();
  // tables (stage 5): w/h and the grid offsets come from the structure (rows/cols/widths/texts)
  // BEFORE the groups lay out, so a table is just a box of its size for auto-fit and layouts.
  if (VT.Table) VT.Table.deriveAll(this.doc.nodes, this.doc.contents);
  this.dropLooseEdges();
  // groups (stage 3): their outline is derived from their children (auto-fit), written into
  // the plain mirror so edges, locks and the editor read a group like any other node.
  // `excluded` = nodes this client is dragging right now (local UI state, see groups.js).
  // Stage 4: a group with a radial/tree/grid layout also derives its children's positions.
  if (VT.Groups) this.groupCache = VT.Groups.layout(this.doc.nodes, this.excluded || null, this.groupCache || {}, this.doc.edges);
  this.animate();
  // rows / columns / cells as derived nodes in absolute world coordinates (after layout + animation)
  if (VT.Table) this.doc.parts = VT.Table.parts(this.doc.nodes);
};

// What two people did at the same time (or one offline) can leave the document out of shape. The mirror is put
// right here, the same way on every client; the document itself is not rewritten (saving and copying read the
// document, not the mirror). Review L5 (C-14, C-9):
//   - a box whose text is gone (its original was removed while someone made an avatar of it) gets an empty text,
//     so it is drawn and can be typed into (setText / updateContent make the text in the document then)
//   - a table left with no row / no column (two people removed the last two at once) is drawn with one stand-in
//     row / column, the same id everywhere (VT.Table.FILL_ROW / FILL_COL); the first write into it makes it real
VT.Model.prototype.normalize = function () {
  var nodes = this.doc.nodes, contents = this.doc.contents;
  for (var id in nodes) {
    var n = nodes[id], cid = n.contentId;
    if (typeof cid === 'string' && cid && !contents[cid]) contents[cid] = Object.assign({ text: '' }, VT.Kinds.contentFieldsOf(n.type), { id: cid });
    if (n.type === 'table' && VT.Table) {
      if (!Array.isArray(n.rows) || !n.rows.length) n.rows = [VT.Table.FILL_ROW];
      if (!Array.isArray(n.cols) || !n.cols.length) n.cols = [VT.Table.FILL_COL];
    }
  }
};

// A line whose box (or table row / column / cell) is gone is left out of the mirror (it stays in the document):
// it is not drawn, selected or laid out. After the tables are derived (a part counts while its row / column exists).
// The same for a line on a line that is gone or left out, and for lines that ended up in a loop (two people attached two
// lines to each other at the same moment): every client leaves out the same ones.
VT.Model.prototype.dropLooseEdges = function () {
  var nodes = this.doc.nodes, edges = this.doc.edges, T = VT.Table, own = Object.prototype.hasOwnProperty;
  function ok(end) {
    var id = end && end.nodeId;
    if (typeof id !== 'string') return false;
    if (own.call(nodes, id)) return true;
    var p = T && T.parse(id), t = p && nodes[p.tableId], g = t && t.type === 'table' && t._g;
    if (!g) return false;
    if (p.kind === 'row') return own.call(g.ri, p.rowId);
    if (p.kind === 'col') return own.call(g.ci, p.colId);
    return own.call(g.ri, p.rowId) && own.call(g.ci, p.colId);
  }
  var live = Object.create(null);
  VT.linesWithin(edges, ok).forEach(function (id) { live[id] = true; });
  for (var eid in edges) if (!live[eid]) delete edges[eid];
};

// Smooth switch (stage 4): when a group's layout kind/params change (here or by someone
// else) the boxes slide from where they were drawn to the new place in ~200 ms. Purely local
// drawing: the mirror gets interpolated positions while `anim` runs; the document is untouched.
VT.Model.ANIM_MS = 200;
VT.Model.prototype.animate = function () {
  var nodes = this.doc.nodes, now = performance.now(), id, sig = {};
  for (id in nodes) if (nodes[id].type === 'group') sig[id] = JSON.stringify([nodes[id].layout || null, nodes[id].arr || null]); // arr: the arrangement of a derived group (groupkinds.js)
  var sigStr = JSON.stringify(Object.keys(sig).sort().map(function (k) { return [k, sig[k]]; }));
  var changed = this.layoutSig !== undefined && this.layoutSig !== sigStr;
  this.layoutSig = sigStr;
  if (changed && this.prevRects) this.anim = { t0: now, from: this.prevRects };
  if (this.anim) {
    var t = (now - this.anim.t0) / VT.Model.ANIM_MS;
    if (t >= 1) this.anim = null;
    else {
      var e = t * t * (3 - 2 * t), from = this.anim.from;
      for (id in nodes) {
        var f = from[id], n = nodes[id];
        if (!f) continue;
        n.x = f.x + (n.x - f.x) * e; n.y = f.y + (n.y - f.y) * e;
        n.w = f.w + (n.w - f.w) * e; n.h = f.h + (n.h - f.h) * e;
      }
      if (!this.animTimer) {
        var self = this;
        this.animTimer = requestAnimationFrame(function () {
          self.animTimer = 0;
          self.rebuild();
          self.emit({ type: 'anim' });
        });
      }
    }
  }
  var rects = {};
  for (id in nodes) rects[id] = { x: nodes[id].x, y: nodes[id].y, w: nodes[id].w, h: nodes[id].h };
  this.prevRects = rects;
};

// Re-derive the mirror without a document change (e.g. the local drag exclusion changed).
VT.Model.prototype.relayout = function () { this.rebuild(); };

VT.Model.prototype.onChange = function (fn) { this.listeners.push(fn); };

VT.Model.prototype.emit = function (op) {
  for (var i = 0; i < this.listeners.length; i++) this.listeners[i](op, this);
};

// A node, or (stage 5) a derived part of a table: row / column / cell (see table.js).
VT.Model.prototype.node = function (id) { return this.doc.nodes[id] || this.doc.parts[id]; };
VT.Model.prototype.edge = function (id) { return this.doc.edges[id]; };
// What a line end is attached to, as a rectangle {x, y, w, h}: a box / table part, or the spot on another line (VT.Geo.edgeBox:
// its text's box, or a point). undefined / null when there is none. node() itself never answers for a line.
VT.Model.prototype.endBox = function (id) {
  var n = this.node(id), own = n && this.doc.nodes[VT.Table ? VT.Table.baseId(id) : id];
  if (own && own.hidden) return this.node(own.hidden) || null; // folded away in a derived group (groupkinds.js): the line ends on the box it is folded into
  return n || (this.doc.edges[id] ? VT.Geo.edgeBox(this, id) : null);
};
VT.Model.prototype.textOf = function (nodeId) {
  var n = this.node(nodeId);
  if (!n || !n.contentId) return '';
  var c = this.doc.contents[n.contentId];
  return c ? c.text : '';
};

// patch a Y.Map: a null value removes the key (= back to the default look)
function setAttrs(ym, patch) {
  for (var k in patch) {
    if (patch[k] === null) { if (ym.has(k)) ym.delete(k); }
    else if (ym.get(k) !== patch[k]) ym.set(k, patch[k]);
  }
}

function toYMap(obj) {
  var m = new Y.Map();
  for (var k in obj) if (obj[k] !== undefined) m.set(k, obj[k]);
  return m;
}
VT.toYMap = toYMap;

// The only way to change the document.
// ops:
//   {type:'addNode', node, content?}       content omitted -> node.contentId must exist
//   {type:'updateNode', id, patch}         patch: any of x,y,w,h,parentId
//   {type:'setText', contentId, text}
//   {type:'removeNode', id}                also removes its edges and orphaned content
//                                         (and the lines on those lines)
//   {type:'addEdge', edge}                 its ends must exist (a box, a table part, another line)
//   {type:'updateEdge', id, patch}         patch: any of label, dir, from, to
//   {type:'reconnectEdge', id, end:'from'|'to', nodeId, anchor}   move one end onto another box / anchor / line (never a loop)
//   {type:'removeEdge', id}                also removes the lines on it
//   {type:'clear'}
//   {type:'updateContent', id, patch}      text styling of a content (null value = delete the key)
//   {type:'addContent', content}           (stage 3) a new content, e.g. when an avatar is unlinked
//   {type:'batch', ops:[...]}              (stage 3) several ops in one transaction = one undo step
VT.Model.prototype.apply = function (op, origin) { // origin: VT.LOCAL (default, an Undo step) or VT.UNTRACKED
  var self = this;
  this.ydoc.transact(function () {
    // table cell <-> node sync (cellsync.js): the mirrored side is written in the SAME transaction = the same Ctrl+Z step
    // a failure of the sync (a shape of the shared data it cannot read) is logged; the op itself still goes in
    var snap = null;
    try { snap = VT.CellSync && VT.CellSync.wants(op) ? VT.CellSync.snapshot(self) : null; } catch (e) { console.error('VThink: cell sync skipped:', e); }
    self.applyOne(op);
    if (snap) { try { VT.CellSync.reconcile(self, snap); } catch (e2) { console.error('VThink: cell sync skipped:', e2); } }
  }, origin === VT.UNTRACKED ? VT.UNTRACKED : VT.LOCAL);
};

VT.Model.prototype.applyOne = function (op) {
  var self = this, N = this.ynodes, C = this.ycontents, E = this.yedges;
  (function () {
    switch (op.type) {
      case 'batch':
        for (var bi = 0; bi < op.ops.length; bi++) self.applyOne(op.ops[bi]);
        break;
      case 'addContent':
        C.set(op.content.id, toYMap(Object.assign({ text: '' }, op.content))); // whole content (attachments too)
        break;
      case 'addNode': {
        // attachments add {kind, hash, name, mime, size, w, h} next to text (web/js/attachments.js);
        // a node kind adds its own content keys with defaults (kinds.js `contentFields`, e.g. a class: props, ops)
        var ntype = op.node.type || VT.Kinds.BASE;
        if (op.content) C.set(op.content.id, toYMap(Object.assign({ text: '' }, VT.Kinds.contentFieldsOf(ntype), op.content)));
        N.set(op.node.id, toYMap(Object.assign({ type: VT.Kinds.BASE, parentId: 'root' }, op.node)));
        break;
      }
      case 'updateNode': {
        var yn = N.get(op.id);
        if (!yn) return;
        setAttrs(yn, op.patch);
        break;
      }
      case 'updateContent': { // text styling lives with the content (shared by avatars); null deletes a key
        var yc2 = C.get(op.id) || self.remakeContent(op.id);
        if (!yc2) return;
        setAttrs(yc2, op.patch);
        break;
      }
      case 'setText': {
        var yc = C.get(op.contentId) || self.remakeContent(op.contentId);
        if (!yc || yc.get('text') === op.text) return;
        yc.set('text', op.text);
        break;
      }
      case 'removeNode': {
        if (!N.has(op.id)) return;
        var n = N.get(op.id).toJSON();
        N.delete(op.id);
        self.removeEdgesOn(function (nid) { return VT.Table.baseId(nid) === op.id; }); // lines on the node, or (a table) on any row / column / cell of it
        if (n && n.type === 'table') { // the cells' contents go with the table
          for (var ck in (n.cells || {})) C.delete(n.cells[ck]);
        }
        if (n) {
          var shared = false;
          N.forEach(function (o) { if (o.get('contentId') === n.contentId) shared = true; });
          if (!shared) C.delete(n.contentId);
        }
        break;
      }
      case 'addEdge':
        if (!self.hasTarget(op.edge.from.nodeId) || !self.hasTarget(op.edge.to.nodeId)) return;
        if (self.loops(op.edge.id, op.edge.from.nodeId) || self.loops(op.edge.id, op.edge.to.nodeId)) return;
        // a derived edge kind (type) supplies its own default direction, so `dir` is not stamped on it
        E.set(op.edge.id, toYMap(Object.assign(op.edge.type ? { label: '' } : { label: '', dir: 'forward' }, op.edge)));
        break;
      case 'updateEdge': {
        var ye = E.get(op.id);
        if (!ye) return;
        setAttrs(ye, op.patch);
        break;
      }
      case 'reconnectEdge': { // move one end of a line onto another box / anchor (one atomic change)
        var yr = E.get(op.id);
        if (!yr || (op.end !== 'from' && op.end !== 'to')) return;
        var other = yr.get(op.end === 'from' ? 'to' : 'from'), cur = yr.get(op.end), anc = op.anchor || 'auto';
        // t (0..1, optional): where along the side n/e/s/w the end sits (missing = the midpoint); only with a fixed side
        var tt = anc !== 'auto' && typeof op.t === 'number' && op.t >= 0 && op.t <= 1 ? op.t : null;
        // anchorId (S7 inner nodes, inner.js): the end sits on a RANGE of the node's text (the range's id); then no side / t of its own
        var aid = typeof op.anchorId === 'string' && /^[a-z0-9]{3,12}$/.test(op.anchorId) ? op.anchorId : null;
        if (aid) { anc = 'auto'; tt = null; }
        if (!op.nodeId || !self.hasTarget(op.nodeId) || self.loops(op.id, op.nodeId)) return;
        if (other && other.nodeId === op.nodeId) return; // no loop onto the other end's own box
        if (cur && cur.nodeId === op.nodeId && (cur.anchor || 'auto') === anc && (cur.t == null ? null : cur.t) === tt && (cur.anchorId || null) === aid) return; // nothing changes
        var nend = tt === null ? { nodeId: op.nodeId, anchor: anc } : { nodeId: op.nodeId, anchor: anc, t: tt };
        if (aid) nend.anchorId = aid;
        yr.set(op.end, nend);
        break;
      }
      case 'removeEdge':
        if (!E.has(op.id)) return;
        E.delete(op.id);
        if (!N.has(op.id)) self.removeEdgesOn(function (nid) { return nid === op.id; }); // the lines on it go with it
        break;
      case 'clear':
        N.forEach(function (_, k) { N.delete(k); });
        C.forEach(function (_, k) { C.delete(k); });
        E.forEach(function (_, k) { E.delete(k); });
        break;
      default:
        if (VT.Table && VT.Table.applyOp(self, op)) break; // stage 5: table structure ops
        throw new Error('unknown op: ' + op.type);
    }
  })();
};

// A box shows text `cid` but the text is gone (see normalize): make it again (empty, with the kind's own fields) so the
// write that follows has somewhere to go. Only for a text some box shows; returns the new Y.Map or null.
VT.Model.prototype.remakeContent = function (cid) {
  if (typeof cid !== 'string' || !cid) return null;
  var type = null;
  this.ynodes.forEach(function (yn) { if (type === null && yn.get('contentId') === cid) type = yn.get('type') || VT.Kinds.BASE; });
  if (type === null) return null;
  var yc = toYMap(Object.assign({ text: '' }, VT.Kinds.contentFieldsOf(type), { id: cid }));
  this.ycontents.set(cid, yc);
  return yc;
};

// A real node, or a part (row / column / cell) of a table that exists now.
VT.Model.prototype.hasNode = function (id) {
  return this.ynodes.has(id) || !!this.doc.parts[id];
};
// Something a line end can be attached to: a node, a table part, or a line.
VT.Model.prototype.hasTarget = function (id) { return this.hasNode(id) || this.yedges.has(id); };

// Would line `eid` with an end on `target` hang on itself (target is the line, or a line that hangs on it at any depth)?
// Reads the document, not the mirror: right inside a batch too.
VT.Model.prototype.loops = function (eid, target) {
  var self = this, seen = Object.create(null), todo = [target];
  while (todo.length) {
    var id = todo.pop();
    if (typeof id !== 'string' || seen[id] || this.hasNode(id)) continue;
    if (id === eid) return true;
    seen[id] = true;
    var ye = this.yedges.get(id);
    if (ye) ['from', 'to'].forEach(function (k) { var en = ye.get(k); if (en) todo.push(en.nodeId); });
  }
  return false;
};

// Remove every line with an end on something that passes test(id), the lines on those lines, and so on (inside a transaction).
VT.Model.prototype.removeEdgesOn = function (test) {
  var self = this, E = this.yedges, gone = Object.create(null), more = true;
  function hit(end) { return !!end && (test(end.nodeId) || (!!gone[end.nodeId] && !self.hasNode(end.nodeId))); }
  while (more) {
    more = false;
    E.forEach(function (ye, eid) {
      if (gone[eid] || !(hit(ye.get('from')) || hit(ye.get('to')))) return;
      gone[eid] = more = true;
    });
  }
  Object.keys(gone).forEach(function (eid) { E.delete(eid); });
};

VT.Model.prototype.toJSON = function () { return this.doc; };
