// Drawing of tables (stage 5). One <g class="tb"> per table in #layer-tables (below the lines, so a
// line to an inner cell is not hidden). Two sub-groups: `tb-body` (structure, texts, colors: rebuilt
// only when those change) and `tb-over` (selection, hover handles, drop target: cheap, rebuilt on
// every selection / hover / zoom change). Everything is in the table's local coordinates
// (origin = its top-left); the <g> carries the translate, so moving a table redraws nothing.
//
// Hit targets carry data-tb="grip|cell|row|col|cins|rins|cres|rres" and data-pid="<part id>":
//   grip  the title bar, the corner and the outline: the table itself (drag = move the table)
//   cell / row / col   a cell, a row header band, a column header band (click selects it)
//   cins / rins        the "+" shown on hover at a column / row boundary (click inserts)
//   cres / rres        the boundary strip in a header band (drag resizes)
var VT = window.VT || (window.VT = {});

VT.View.prototype.renderTables = function (model, ui, cam) {
  var T = VT.Table, nodes = model.doc.nodes, seen = {};
  if (!this.layerTables) { this.layerTables = this.svg.querySelector('#layer-tables'); this.layerTableOver = this.svg.querySelector('#layer-table-over'); this.tableEls = {}; }
  for (var id in nodes) {
    var n = nodes[id];
    if (n.type !== 'table' || !n._g || n.hidden) continue;
    seen[id] = true;
    var rec = this.tableEls[id];
    if (!rec) {
      var g = this.el('g', { 'class': 'tb', 'data-table-id': id }, this.layerTables);
      // selection / handles live ABOVE the lines (#layer-table-over), the cells below them
      rec = this.tableEls[id] = { g: g, body: this.el('g', { 'class': 'tb-body' }, g), over: this.el('g', { 'class': 'tb-over' }, this.layerTableOver), bs: null, os: null };
    }
    var lk = ui.locks && ui.locks[id];
    if (lk && lk.clientID === ui.me) lk = null;
    rec.g.setAttribute('class', 'tb' + (lk ? ' locked' : ''));
    rec.g.setAttribute('transform', 'translate(' + n.x + ',' + n.y + ')');
    rec.over.setAttribute('transform', 'translate(' + n.x + ',' + n.y + ')');
    var bs = this.tableBodySig(model, n, ui);
    if (rec.bs !== bs) {
      while (rec.body.firstChild) rec.body.removeChild(rec.body.firstChild);
      this.drawTableBody(rec.body, model, n, ui);
      rec.bs = bs;
    }
    var os = this.tableOverSig(model, n, ui, cam);
    if (rec.os !== os) {
      while (rec.over.firstChild) rec.over.removeChild(rec.over.firstChild);
      this.drawTableOver(rec.over, model, n, ui, cam);
      rec.os = os;
    }
  }
  for (var oid in this.tableEls) {
    if (!seen[oid]) { this.layerTables.removeChild(this.tableEls[oid].g); this.layerTableOver.removeChild(this.tableEls[oid].over); delete this.tableEls[oid]; }
  }
};

VT.View.prototype.tableBodySig = function (model, n, ui) {
  var g = n._g, cells = n.cells || {}, cc = n.cellColor || {}, parts = [n.id, n.header ? 1 : 0, model.textOf(n.id), g.cw.join(','), g.rh.join(',')];
  var ed = VT.Table.parse(ui.editingId);
  if (ui.editingId === n.id || (ed && ed.tableId === n.id)) parts.push('ed:' + ui.editingId);
  for (var j = 0; j < g.rows.length; j++) for (var i = 0; i < g.cols.length; i++) {
    var k = g.rows[j] + '|' + g.cols[i], cid = cells[k];
    parts.push(g.rows[j] + '/' + g.cols[i] + ':' + (cid ? (model.doc.contents[cid] || {}).text : '') + ':' + (cc[k] || ''));
  }
  return parts.join('\u0001');
};

VT.View.prototype.tableOverSig = function (model, n, ui, cam) {
  var sel = ui.selection.nodes, mine = [], k;
  for (k in sel) if (VT.Table.ownsId(n.id, k)) mine.push(k);
  var hv = VT.Table.ownsId(n.id, ui.hoverPart) ? ui.hoverPart : '', dp = VT.Table.ownsId(n.id, ui.dropTargetId) ? ui.dropTargetId : '';
  return [mine.sort().join(','), Object.keys(sel).length, hv, dp, dp ? ui.dropAnchor : '', Math.round(cam.k * 1000), n.w, n.h, n._g.cw.join(','), n._g.rh.join(','), this.tableResizable(n, ui) ? 1 : 0].join('|');
};

// Does the table show its size handles (whole-table resize, tableresize.js)? Only the table itself selected, nobody else holding it.
VT.View.prototype.tableResizable = function (n, ui) {
  var lk = ui.locks && ui.locks[n.id];
  return !!ui.selection.nodes[n.id] && Object.keys(ui.selection.nodes).length === 1 && !(lk && lk.clientID !== ui.me) && !VT.Table.ownsId(n.id, ui.editingId);
};

VT.View.prototype.drawTableBody = function (body, model, n, ui) {
  var T = VT.Table, g = n._g, id = n.id, E = this.el.bind(this), i, j, tx;
  var w = n.w, h = n.h, nc = g.cols.length, nr = g.rows.length;
  var editing = ui.editingId;
  E('rect', { 'class': 'tb-bg', x: 0, y: 0, width: w, height: h, rx: 4, ry: 4 }, body);

  // grip / title bar: the table's own handle (drag = move, click = select, double-click = name)
  var name = model.textOf(id);
  E('rect', { 'class': 'tb-grip', 'data-tb': 'grip', 'data-pid': id, x: 0, y: 0, width: w, height: T.GRIP_H, rx: 4, ry: 4 }, body);
  tx = E('text', { 'class': 'tb-grip-icon', x: 9, y: T.GRIP_H - 7 }, body);
  tx.textContent = '⋮⋮';
  if (editing !== id) {
    tx = E('text', { 'class': 'tb-name' + (name ? '' : ' placeholder'), x: 28, y: T.GRIP_H - 7 }, body);
    tx.textContent = T.fitLine(name || '表', Math.max(20, w - 40));
  }
  E('rect', { 'class': 'tb-corner', 'data-tb': 'grip', 'data-pid': id, x: 0, y: T.GRIP_H, width: T.ROWHDR_W, height: T.HDR_H }, body);

  // column headers (A, B, C...)
  for (i = 0; i < nc; i++) {
    var cpid = T.colPid(id, g.cols[i]);
    E('rect', { 'class': 'tb-colhdr', 'data-tb': 'col', 'data-pid': cpid, x: g.cx[i], y: T.GRIP_H, width: g.cw[i], height: T.HDR_H }, body);
    tx = E('text', { 'class': 'tb-hdr-text', x: g.cx[i] + g.cw[i] / 2, y: T.GRIP_H + T.HDR_H - 6, 'text-anchor': 'middle' }, body);
    tx.textContent = T.colName(i);
  }
  // row headers (1, 2, 3...)
  for (j = 0; j < nr; j++) {
    var rpid = T.rowPid(id, g.rows[j]);
    E('rect', { 'class': 'tb-rowhdr', 'data-tb': 'row', 'data-pid': rpid, x: 0, y: g.ry[j], width: T.ROWHDR_W, height: g.rh[j] }, body);
    tx = E('text', { 'class': 'tb-hdr-text', x: T.ROWHDR_W / 2, y: g.ry[j] + 6 + T.LINE_H * 0.75, 'text-anchor': 'middle' }, body);
    tx.textContent = String(j + 1);
  }
  // cells
  var cells = n.cells || {}, cc = n.cellColor || {};
  for (j = 0; j < nr; j++) for (i = 0; i < nc; i++) {
    var key = g.rows[j] + '|' + g.cols[i], pid = T.cellPid(id, g.rows[j], g.cols[i]), head = n.header && j === 0;
    var rc = E('rect', { 'class': 'tb-cell' + (head ? ' tb-head' : ''), 'data-tb': 'cell', 'data-pid': pid, x: g.cx[i], y: g.ry[j], width: g.cw[i], height: g.rh[j] }, body);
    if (cc[key]) rc.style.fill = cc[key];
    var cid = cells[key], text = cid && model.doc.contents[cid] ? model.doc.contents[cid].text : '';
    if (editing === pid) continue; // the editor overlay shows the text
    if (text) {
      var lines = text.split('\n');
      var t = E('text', { 'class': 'tb-text' + (head ? ' head' : ''), 'text-anchor': 'start' }, body);
      for (var li = 0; li < lines.length; li++) {
        var ts = E('tspan', { x: g.cx[i] + T.PAD_X, y: g.ry[j] + T.PAD_Y + T.LINE_H * li + T.LINE_H * 0.75 }, t);
        ts.textContent = T.fitLine(lines[li], g.cw[i] - T.PAD_X * 2) || '​';
      }
    } else {
      E('rect', { 'class': 'tb-ph', x: g.cx[i] + 5, y: g.ry[j] + 5, width: Math.max(4, g.cw[i] - 10), height: Math.max(4, g.rh[j] - 10), rx: 3, ry: 3 }, body);
    }
  }
  // frame (the outline is also a move handle, like a box)
  E('rect', { 'class': 'tb-frame', x: 0, y: 0, width: w, height: h, rx: 4, ry: 4 }, body);
  E('rect', { 'class': 'tb-frame-hit', 'data-tb': 'grip', 'data-pid': id, x: 0, y: 0, width: w, height: h, rx: 4, ry: 4 }, body);

  // column boundaries: a strip in the header band (drag = resize the column on its left) and a "+"
  // above it on the title bar (click = insert a column here); both show on hover
  for (i = 0; i <= nc; i++) {
    var bx = i < nc ? g.cx[i] : g.cx[nc - 1] + g.cw[nc - 1];
    var bg = E('g', { 'class': 'tb-bound' }, body);
    E('rect', { 'class': 'tb-strip col', 'data-tb': 'cres', 'data-tid': id, 'data-idx': i, 'data-rid': i > 0 ? g.cols[i - 1] : '', x: bx - 4, y: T.GRIP_H / 2, width: 8, height: T.GRIP_H / 2 + T.HDR_H }, bg);
    var pg = E('g', { 'class': 'tb-plus', 'data-tb': 'cins', 'data-tid': id, 'data-idx': i }, bg);
    E('circle', { cx: bx, cy: T.GRIP_H / 2, r: 7 }, pg);
    tx = E('text', { x: bx, y: T.GRIP_H / 2 + 4.5, 'text-anchor': 'middle' }, pg);
    tx.textContent = '+';
    var ti = E('title', null, pg);
    ti.textContent = '列を挿入';
  }
  // row boundaries: strip in the row header band, "+" just left of the table
  for (j = 0; j <= nr; j++) {
    var by = j < nr ? g.ry[j] : g.ry[nr - 1] + g.rh[nr - 1];
    var rg = E('g', { 'class': 'tb-bound' }, body);
    E('rect', { 'class': 'tb-strip row', 'data-tb': 'rres', 'data-tid': id, 'data-idx': j, 'data-rid': j > 0 ? g.rows[j - 1] : '', x: -14, y: by - 4, width: T.ROWHDR_W + 14, height: 8 }, rg);
    var qg = E('g', { 'class': 'tb-plus', 'data-tb': 'rins', 'data-tid': id, 'data-idx': j }, rg);
    E('circle', { cx: -10, cy: by, r: 7 }, qg);
    tx = E('text', { x: -10, y: by + 4.5, 'text-anchor': 'middle' }, qg);
    tx.textContent = '+';
    var tj = E('title', null, qg);
    tj.textContent = '行を挿入';
  }
};

// Selection / hover / drop-target decoration and the midpoint handles of ONE part per state.
VT.View.prototype.drawTableOver = function (over, model, n, ui, cam) {
  var T = VT.Table, E = this.el.bind(this), sel = ui.selection.nodes, id = n.id, k, a, i;
  function local(r) { return { x: r.x - n.x, y: r.y - n.y, w: r.w, h: r.h }; }
  function mark(pid, cls) {
    var r = pid === id ? { x: 0, y: 0, w: n.w, h: n.h } : (model.doc.parts[pid] ? local(model.doc.parts[pid]) : null);
    if (!r) return;
    E('rect', { 'class': cls, x: r.x, y: r.y, width: r.w, height: r.h }, over);
  }
  var hv = T.ownsId(id, ui.hoverPart) ? ui.hoverPart : null;
  if (hv && hv !== id && !sel[hv]) mark(hv, 'tb-hover');
  var selected = [];
  for (k in sel) if (T.ownsId(id, k)) { mark(k, 'tb-sel'); selected.push(k); }
  // handles: the hovered part, a line's drop target, or the only selected thing
  var want = [];
  if (hv) want.push(hv);
  if (T.ownsId(id, ui.dropTargetId) && want.indexOf(ui.dropTargetId) < 0) want.push(ui.dropTargetId);
  if (Object.keys(sel).length === 1 && selected.length === 1 && want.indexOf(selected[0]) < 0) want.push(selected[0]);
  var r1 = 5 / cam.k;
  for (var wi = 0; wi < want.length; wi++) {
    var pid = want[wi], part = pid === id ? n : model.doc.parts[pid];
    if (!part) continue;
    var rr = pid === id ? { x: 0, y: 0, w: n.w, h: n.h } : local(part), as = T.anchorsOf(part);
    var pts = { n: [rr.x + rr.w / 2, rr.y], e: [rr.x + rr.w, rr.y + rr.h / 2], s: [rr.x + rr.w / 2, rr.y + rr.h], w: [rr.x, rr.y + rr.h / 2] };
    for (i = 0; i < as.length; i++) {
      a = as[i];
      var onA = ui.dropTargetId === pid && ui.dropAnchor === a;
      E('circle', { 'class': onA ? 'handle drop-anchor' : 'handle', 'data-node-id': pid, 'data-anchor': a, cx: pts[a][0], cy: pts[a][1], r: onA ? r1 * 1.6 : r1, 'stroke-width': 1.5 / cam.k }, over);
    }
  }
  // size handles of the whole table: 4 corners + the right and bottom edges (a bar at 30 %, clear of the line-end circle in the middle)
  if (this.tableResizable(n, ui)) {
    var s = 9 / cam.k, hs = [['nw', 0, 0], ['ne', n.w, 0], ['se', n.w, n.h], ['sw', 0, n.h], ['e', n.w, n.h * 0.3], ['s', n.w * 0.3, n.h]];
    for (var hi = 0; hi < hs.length; hi++) {
      var hd = hs[hi], bw = hd[0] === 'e' ? s * 0.7 : hd[0] === 's' ? s * 2 : s, bh = hd[0] === 'e' ? s * 2 : hd[0] === 's' ? s * 0.7 : s;
      var rz = E('rect', { 'class': 'tb-rzh tb-rz-' + hd[0], 'data-tb': 'trz', 'data-pid': id, 'data-handle': hd[0], x: hd[1] - bw / 2, y: hd[2] - bh / 2, width: bw, height: bh, 'stroke-width': 1.5 / cam.k }, over);
      E('title', null, rz).textContent = 'ドラッグで表全体のサイズ変更（Shift で縦横比を保つ。列幅・行高は比例して変わります）';
    }
  }
};
