// Whole-table resize (stage 7): drag a corner / the right or bottom edge handle of a selected table (tableview.js
// draws them, data-tb="trz") and the table grows or shrinks as a whole - every column width and every row height
// is multiplied by the same factor (planning: VT.Table.resizePlan in table.js). The table is soft-locked
// ('resize') while dragging, the writes of one drag are one Model.apply batch per move, and one undo step per
// drag (interaction.js marks the gesture). Shift keeps the outer aspect ratio (corners). The size never goes below
// what the cells' text needs. Dragging a single column / row boundary (mode 'tres') works as before.
var VT = window.VT || (window.VT = {});

VT.Interaction.prototype.startTableResize = function (e, h, wp) {
  var app = this.app, n = app.model.node(h.tableId), self = this;
  var drop = function () { try { self.svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ } };
  if (!n || n.type !== 'table' || !n._g || app.deniedByLock(h.tableId)) { drop(); return; }
  if (!app.presence.acquire([h.tableId], 'resize').length) { drop(); return; }
  var g = n._g, lim = VT.Table.resizeLimits(n, app.model.doc.contents);
  var hx = h.handle.indexOf('e') >= 0 ? n.x + n.w : h.handle.indexOf('w') >= 0 ? n.x : null;
  var hy = h.handle.indexOf('s') >= 0 ? n.y + n.h : h.handle.indexOf('n') >= 0 ? n.y : null;
  // sdelta: how far a layout above draws the table from its stored x/y (0 unless it sits in a mind map / tree / grid group)
  var sdelta = { x: n.sx == null ? 0 : n.x - n.sx, y: n.sy == null ? 0 : n.y - n.sy };
  this.mode = 'tresize';
  this.drag = {
    tableId: h.tableId, handle: h.handle, sdelta: sdelta, rows: g.rows.slice(), cols: g.cols.slice(), cur: null,
    start: { x: n.x, y: n.y, w: n.w, h: n.h, cw: g.cw.slice(), rh: g.rh.slice(), colMin: lim.colMin, rowMin: lim.rowMin },
    off: { x: hx == null ? 0 : hx - wp.x, y: hy == null ? 0 : hy - wp.y }, startScreen: this.screenPt(e), moved: false
  };
  app.sel.only('node', h.tableId);
  app.requestRender();
};

// Write one plan (rectangle + every column width / row height) as one batch; only what differs from `cur` goes out.
VT.Interaction.prototype.writeTablePlan = function (d, r) {
  var ops = [], cur = d.cur || d.start, patch = {}, i, j;
  if (r.x !== cur.x) patch.x = r.x - d.sdelta.x;
  if (r.y !== cur.y) patch.y = r.y - d.sdelta.y;
  if (Object.keys(patch).length) ops.push({ type: 'updateNode', id: d.tableId, patch: patch });
  for (i = 0; i < d.cols.length; i++) if (r.cw[i] !== cur.cw[i]) ops.push({ type: 'setColW', tableId: d.tableId, colId: d.cols[i], w: r.cw[i] });
  for (j = 0; j < d.rows.length; j++) if (r.rh[j] !== cur.rh[j]) ops.push({ type: 'setRowH', tableId: d.tableId, rowId: d.rows[j], h: r.rh[j] });
  if (ops.length) this.app.model.apply({ type: 'batch', ops: ops });
  d.cur = r;
};

VT.Interaction.prototype.moveTableResize = function (e, sp, wp) {
  var app = this.app, d = this.drag, n = app.model.node(d.tableId);
  if (!n) { this.cancel(); return; }
  if (!d.moved && Math.hypot(sp.x - d.startScreen.x, sp.y - d.startScreen.y) < this.MOVE_MIN_PX) return;
  d.moved = true;
  var r = VT.Table.resizePlan(d.start, d.handle, { x: wp.x + d.off.x, y: wp.y + d.off.y }, !!e.shiftKey, VT.Resize.MAX_SIDE);
  this.writeTablePlan(d, r);
  var tx = d.handle.indexOf('w') >= 0 ? r.x : r.x + r.w, ty = d.handle.indexOf('n') >= 0 ? r.y : r.y + r.h;
  if (d.handle === 'e') ty = r.y + r.h * 0.3;
  if (d.handle === 's') tx = r.x + r.w * 0.3;
  app.ui.resizeTip = { x: tx, y: ty, text: r.w + ' × ' + r.h + (d.handle.length === 2 ? (e.shiftKey ? '  縦横比を保つ' : '  （Shift で縦横比を保つ）') : '') };
  app.requestRender();
};

VT.Interaction.prototype.endTableResize = function () {
  this.app.presence.release();
  this.app.ui.resizeTip = null;
};

// Cancelled (lost the lock to someone else / the table vanished): put the old size and position back.
VT.Interaction.prototype.cancelTableResize = function (d) {
  this.endTableResize();
  if (d.moved && d.cur && this.app.model.node(d.tableId)) this.writeTablePlan(d, d.start);
};

// the drag mode (interaction.js VT.Interaction.modes): a press on a size handle ('trz') of a selected table
VT.Interaction.defineMode('tresize', {
  hit: 'trz',
  start: function (e, h, wp) { this.startTableResize(e, h, wp); },
  move: function (e, sp, wp) { this.moveTableResize(e, sp, wp); },
  end: function () { this.endTableResize(); },
  cancel: function (d) { this.cancelTableResize(d); },
  holds: function (d, id) { return d.tableId === id; }
});
