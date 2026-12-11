// Tables (stage 5, spec 3.2): a structured composite node. The whole table is ONE node
// (type 'table') and its rows, columns and cells are nodes inside it (selectable, lockable,
// line-attachable). Pure data helpers + the model ops live here; drawing is tableview.js,
// the commands/menus are tableui.js.
//
// Y.Doc shape (inside the table's node Y.Map in `nodes`, so undo scope, sync and saving need
// nothing new):
//   rows:      Y.Array<rowId>        order of the rows (stable ids, never positional indices)
//   cols:      Y.Array<colId>        order of the columns
//   colW:      Y.Map<colId, width>   (missing = default width)
//   rowH:      Y.Map<rowId, height>  (missing = default height; a row grows by itself to fit its text)
//   cells:     Y.Map<'rowId|colId', contentId>   the cell's content (text now; any content later).
//                                      Created lazily on the first text. A cell without an entry is empty.
//   cellColor: Y.Map<'rowId|colId', color>
//   header:    bool                  first row styled as a heading row
//   contentId: the table's name (a content, like a group's title)
// Because rows/columns are ids in ordered Y.Arrays and cells are keyed by (rowId, colId),
// two people inserting / deleting rows and columns at the same time merge cleanly. Cells whose
// row or column is gone are simply ignored (their entries stay, which keeps undo trivial).
//
// Parts are DERIVED nodes (never in doc.nodes): the mirror's `doc.parts[partId]` holds
// {id, type:'row'|'col'|'cell', tableId, rowId, colId, contentId, parent: tableId, x, y, w, h}
// in absolute world coordinates. Model.node(id) falls back to it, so lines, locks and the editor
// treat a part like a box. Part ids:  <tableId>#r:<rowId>   <tableId>#c:<colId>   <tableId>#x:<rowId>|<colId>
var VT = window.VT || (window.VT = {});

VT.Table = {
  GRIP_H: 24,      // the grip / title bar on top
  HDR_H: 20,       // the column header band (A, B, C...)
  ROWHDR_W: 32,    // the row header band (1, 2, 3...)
  DEF_W: 110, DEF_H: 34, MIN_W: 44, MIN_H: 26,
  LINE_H: 18, PAD_Y: 8, PAD_X: 8,
  MAX_ROWS: 200, MAX_COLS: 60,
  COLORS: [['', 'なし'], ['#fff3b0', '黄'], ['#c9f0d8', '緑'], ['#cfe3ff', '青'], ['#ffd3d3', '赤'], ['#e6d5f7', '紫'], ['#e4e4e0', '灰']],

  // the stand-in row / column a table with none is drawn with (model.js normalize; the same on every client)
  FILL_ROW: 'r_fill', FILL_COL: 'k_fill',

  cellKey: function (rowId, colId) { return rowId + '|' + colId; },
  rowPid: function (tid, rowId) { return tid + '#r:' + rowId; },
  colPid: function (tid, colId) { return tid + '#c:' + colId; },
  cellPid: function (tid, rowId, colId) { return tid + '#x:' + rowId + '|' + colId; },

  // {tableId, kind:'row'|'col'|'cell', rowId, colId} or null for a plain node id
  parse: function (id) {
    if (typeof id !== 'string') return null;
    var i = id.indexOf('#');
    if (i < 0) return null;
    var tid = id.slice(0, i), k = id.charAt(i + 1), rest = id.slice(i + 3);
    if (id.charAt(i + 2) !== ':') return null;
    if (k === 'r') return { tableId: tid, kind: 'row', rowId: rest, colId: null };
    if (k === 'c') return { tableId: tid, kind: 'col', rowId: null, colId: rest };
    if (k === 'x') { var j = rest.indexOf('|'); if (j < 0) return null; return { tableId: tid, kind: 'cell', rowId: rest.slice(0, j), colId: rest.slice(j + 1) }; }
    return null;
  },
  isPart: function (id) { return !!VT.Table.parse(id); },
  baseId: function (id) { var p = VT.Table.parse(id); return p ? p.tableId : id; },

  // which of the 4 midpoint handles a part offers (a row / column is long: only its two ends)
  anchorsOf: function (n) {
    if (n && n.type === 'row') return ['w', 'e'];
    if (n && n.type === 'col') return ['n', 's'];
    return ['n', 'e', 's', 'w'];
  },

  colName: function (i) { // A..Z, AA, AB...
    var s = '';
    i++;
    while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
    return s;
  },

  uniq: function (arr) {
    var seen = {}, out = [];
    for (var i = 0; i < (arr || []).length; i++) if (!seen[arr[i]]) { seen[arr[i]] = true; out.push(arr[i]); }
    return out;
  },

  // Width of a text line at the box font.
  textW: function (s) {
    var T = VT.Text;
    if (!T._ctx) T.measure('');
    return T._ctx.measureText(s).width;
  },
  fitLine: function (s, px) {
    var W = VT.Table.textW;
    if (W(s) <= px) return s;
    var lo = 0, hi = s.length;
    while (lo < hi) { var mid = Math.ceil((lo + hi) / 2); if (W(s.slice(0, mid) + '…') <= px) lo = mid; else hi = mid - 1; }
    return s.slice(0, lo) + '…';
  },

  // Fill the derived geometry of one table node in the plain mirror: w, h and `_g`
  // (offsets relative to the table's top-left). `contents` = doc.contents (row heights grow with the text).
  derive: function (n, contents) {
    var T = VT.Table, rows = T.uniq(n.rows), cols = T.uniq(n.cols), cells = n.cells || {}, colW = n.colW || {}, rowH = n.rowH || {};
    var cx = [], cw = [], ry = [], rh = [], ci = {}, ri = {}, x = T.ROWHDR_W, y = T.GRIP_H + T.HDR_H, i, j;
    for (i = 0; i < cols.length; i++) {
      ci[cols[i]] = i; cx[i] = x;
      cw[i] = Math.max(T.MIN_W, +colW[cols[i]] || T.DEF_W);
      x += cw[i];
    }
    for (j = 0; j < rows.length; j++) {
      ri[rows[j]] = j; ry[j] = y;
      var lines = 1;
      for (i = 0; i < cols.length; i++) {
        var cid = cells[rows[j] + '|' + cols[i]], c = cid && contents[cid];
        if (c && c.text) lines = Math.max(lines, c.text.split('\n').length);
      }
      rh[j] = Math.max(T.MIN_H, +rowH[rows[j]] || T.DEF_H, lines * T.LINE_H + T.PAD_Y * 2);
      y += rh[j];
    }
    n.w = x; n.h = y;
    n._g = { rows: rows, cols: cols, cx: cx, cw: cw, ry: ry, rh: rh, ci: ci, ri: ri };
  },

  // ---------- whole-table resize (stage 7): planning (pure; the drag is tableresize.js) ----------
  // Dragging a corner (nw|ne|se|sw) or an edge handle (e|s) of the table gives a new outer size; every column
  // width and every row height is multiplied by the SAME factor of that axis (the grip / header bands keep their
  // size). No column goes below its minimum (MIN_W, or the width its longest text line needs when it fits now) and
  // no row below its minimum (MIN_H, or the height its lines need); the factor is clamped so the proportions hold.
  // start = {x,y,w,h, cw:[drawn widths], rh:[drawn heights], colMin:[], rowMin:[]}; p = world point of the handle.
  // keep (Shift) keeps the outer aspect ratio (corners only). Returns {x,y,w,h,cw,rh} (cw/rh are rounded).
  resizeLimits: function (n, contents) {
    var T = VT.Table, g = n._g, cells = n.cells || {}, colMin = [], rowMin = [], i, j;
    for (i = 0; i < g.cols.length; i++) colMin[i] = T.MIN_W;
    for (j = 0; j < g.rows.length; j++) {
      var lines = 1;
      for (i = 0; i < g.cols.length; i++) {
        var cid = cells[g.rows[j] + '|' + g.cols[i]], c = cid && contents[cid];
        if (!c || !c.text) continue;
        var ls = c.text.split('\n'), mw = 0;
        lines = Math.max(lines, ls.length);
        for (var k = 0; k < ls.length; k++) mw = Math.max(mw, T.textW(ls[k]));
        var fit = Math.ceil(mw + T.PAD_X * 2);
        if (g.cw[i] >= fit) colMin[i] = Math.max(colMin[i], fit); // a column squeezed below its text already may shrink to MIN_W
      }
      rowMin[j] = Math.max(T.MIN_H, lines * T.LINE_H + T.PAD_Y * 2);
    }
    return { colMin: colMin, rowMin: rowMin };
  },

  resizePlan: function (start, handle, p, keep, maxSide) {
    var sum = function (a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s; };
    var sumC = sum(start.cw), sumR = sum(start.rh), fixedW = start.w - sumC, fixedH = start.h - sumR;
    var gx = handle.indexOf('e') >= 0 || handle.indexOf('w') >= 0, gy = handle.indexOf('s') >= 0 || handle.indexOf('n') >= 0;
    var west = handle.indexOf('w') >= 0, north = handle.indexOf('n') >= 0;
    var rng = function (min, cur, sm, fixed) { // factor range of one axis
      var lo = 0;
      for (var i = 0; i < cur.length; i++) lo = Math.max(lo, min[i] / cur[i]);
      return { lo: lo, hi: Math.max(lo, (maxSide - fixed) / sm) };
    };
    var rx = rng(start.colMin, start.cw, sumC, fixedW), ry = rng(start.rowMin, start.rh, sumR, fixedH);
    var nw = start.w, nh = start.h;
    if (gx) nw = west ? start.x + start.w - p.x : p.x - start.x;
    if (gy) nh = north ? start.y + start.h - p.y : p.y - start.y;
    var fx = gx ? (nw - fixedW) / sumC : 1, fy = gy ? (nh - fixedH) / sumR : 1;
    if (keep && gx && gy) {
      var k = Math.max(nw / start.w, nh / start.h);
      var kmin = Math.max((fixedW + rx.lo * sumC) / start.w, (fixedH + ry.lo * sumR) / start.h);
      var kmax = Math.min((fixedW + rx.hi * sumC) / start.w, (fixedH + ry.hi * sumR) / start.h);
      k = Math.min(Math.max(kmax, kmin), Math.max(kmin, k));
      fx = (start.w * k - fixedW) / sumC; fy = (start.h * k - fixedH) / sumR;
    }
    if (gx) fx = Math.min(rx.hi, Math.max(rx.lo, fx));
    if (gy) fy = Math.min(ry.hi, Math.max(ry.lo, fy));
    var cw = start.cw.map(function (v, i) { return gx ? Math.max(start.colMin[i], Math.round(v * fx)) : v; });
    var rh = start.rh.map(function (v, j) { return gy ? Math.max(start.rowMin[j], Math.round(v * fy)) : v; });
    var w = fixedW + sum(cw), h = fixedH + sum(rh);
    return { x: west ? start.x + start.w - w : start.x, y: north ? start.y + start.h - h : start.y, w: w, h: h, cw: cw, rh: rh };
  },

  deriveAll: function (nodes, contents) {
    for (var id in nodes) if (nodes[id].type === 'table') VT.Table.derive(nodes[id], contents);
  },

  // Absolute world rect of every part of every table (after layout and animation).
  parts: function (nodes) {
    var T = VT.Table, out = {};
    for (var tid in nodes) {
      var n = nodes[tid];
      if (n.type !== 'table' || !n._g) continue;
      var g = n._g, i, j;
      for (j = 0; j < g.rows.length; j++) {
        var rid = g.rows[j];
        out[T.rowPid(tid, rid)] = { id: T.rowPid(tid, rid), type: 'row', tableId: tid, rowId: rid, colId: null, parent: tid, x: n.x, y: n.y + g.ry[j], w: n.w, h: g.rh[j] };
      }
      for (i = 0; i < g.cols.length; i++) {
        var cid = g.cols[i];
        out[T.colPid(tid, cid)] = { id: T.colPid(tid, cid), type: 'col', tableId: tid, rowId: null, colId: cid, parent: tid, x: n.x + g.cx[i], y: n.y + T.GRIP_H, w: g.cw[i], h: n.h - T.GRIP_H };
      }
      for (j = 0; j < g.rows.length; j++) for (i = 0; i < g.cols.length; i++) {
        var pid = T.cellPid(tid, g.rows[j], g.cols[i]);
        out[pid] = { id: pid, type: 'cell', tableId: tid, rowId: g.rows[j], colId: g.cols[i], parent: tid,
          contentId: (n.cells || {})[T.cellKey(g.rows[j], g.cols[i])], color: (n.cellColor || {})[T.cellKey(g.rows[j], g.cols[i])],
          x: n.x + g.cx[i], y: n.y + g.ry[j], w: g.cw[i], h: g.rh[j] };
      }
    }
    return out;
  },

  // The rule for "pasted text is a table" (agreed 2026-12-10, docs/clipboard.md): at least 2 columns and every row has the same
  // number of columns. A single cell (1 x 1, also Excel's one-cell HTML table) and a single column are text; tab-indented code
  // (rows of different lengths) is text.
  isGrid: function (rows) {
    if (!rows || !rows.length) return false;
    var nc = rows[0].length;
    return nc >= 2 && rows.every(function (r) { return r.length === nc; });
  },

  // Tab-separated text (Excel / sheets clipboard) -> array of rows of strings; null when it is not a table (isGrid).
  // Handles "quoted" fields (a quoted field may hold tabs and line breaks, "" = a quote).
  parseTSV: function (text) {
    text = String(text).replace(/\r\n?/g, '\n');
    if (text.indexOf('\t') < 0) return null;
    var rows = [], row = [], cur = '', i = 0, q = false, started = false;
    for (; i < text.length; i++) {
      var ch = text.charAt(i);
      if (q) {
        if (ch === '"') { if (text.charAt(i + 1) === '"') { cur += '"'; i++; } else q = false; }
        else cur += ch;
      } else if (ch === '"' && cur === '' && !started) { q = true; started = true; }
      else if (ch === '\t') { row.push(cur); cur = ''; started = false; }
      else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; started = false; }
      else { cur += ch; started = true; }
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    while (rows.length && rows[rows.length - 1].every(function (c) { return c === ''; })) rows.pop();
    if (!VT.Table.isGrid(rows)) return null;
    return rows;
  },

  // ---------- model ops (called from Model.applyOne's default case) ----------
  // {type:'addTable', node:{id,parentId,contentId,x,y,...}, content:{id,text}, rows:[ids], cols:[ids], cells?:{'rowId|colId': text}}
  // {type:'insertRow'|'insertCol', tableId, index, rowId|colId, size?}
  // {type:'removeRow'|'removeCol', tableId, rowId|colId}   also removes the lines on that row/column and on its cells
  // {type:'setColW'|'setRowH', tableId, colId|rowId, w|h}
  // {type:'setCell', tableId, rowId, colId, text}           creates the cell's content on its first text
  // {type:'setCellColor', tableId, rowId, colId, color}
  applyOp: function (m, op) {
    var T = VT.Table, N = m.ynodes, C = m.ycontents, E = m.yedges, yn;
    function table() { return N.get(op.tableId); }
    // the table's Y array / map `name`. Missing -> a new one. Not the Yjs type (a file or someone else's edit put a plain value
    // there) -> the Yjs type again, holding what the plain list / object held (anything else is dropped).
    function sub(name, kind) {
      var y = yn.get(name), arr = kind === 'array';
      if (arr ? y instanceof Y.Array : y instanceof Y.Map) return y;
      var fresh = arr ? new Y.Array() : new Y.Map();
      if (arr && Array.isArray(y)) fresh.push(y.filter(function (v) { return typeof v === 'string'; }));
      else if (!arr && y && typeof y === 'object' && !Array.isArray(y)) {
        Object.keys(y).forEach(function (k) { var v = y[k]; if (v === null || typeof v !== 'object') fresh.set(k, v); });
      }
      yn.set(name, fresh);
      return fresh;
    }
    function indexOf(yarr, id) { return yarr.toArray().indexOf(id); }
    // a table with no row / column is drawn with a stand-in (model.js normalize): the first write into the table makes it a
    // real row / column first, so what is written lands where it is drawn (two doing it at once: the same id, uniq drops one)
    function fillIn() {
      var rows = sub('rows', 'array'), cols = sub('cols', 'array');
      if (rows.length === 0) rows.push([T.FILL_ROW]);
      if (cols.length === 0) cols.push([T.FILL_COL]);
    }
    function dropEdges(test) {
      E.forEach(function (ye, eid) {
        var f = ye.get('from'), t = ye.get('to');
        if ((f && test(f.nodeId)) || (t && test(t.nodeId))) E.delete(eid);
      });
    }
    switch (op.type) {
      case 'addTable': {
        C.set(op.content.id, VT.toYMap(Object.assign({ text: '' }, op.content)));
        yn = VT.toYMap(Object.assign({ type: 'table', parentId: 'root', header: false }, op.node));
        N.set(op.node.id, yn);
        sub('rows', 'array').push(op.rows);
        sub('cols', 'array').push(op.cols);
        sub('colW'); sub('rowH'); sub('cellColor');
        var yc = sub('cells');
        for (var key in (op.cells || {})) {
          var txt = op.cells[key];
          if (!txt) continue;
          var cid = VT.newId('c');
          C.set(cid, VT.toYMap({ id: cid, text: txt }));
          yc.set(key, cid);
        }
        return true;
      }
      case 'insertRow': case 'insertCol': {
        yn = table();
        if (!yn) return true;
        fillIn();
        var isRow = op.type === 'insertRow', arr = sub(isRow ? 'rows' : 'cols', 'array'), id = isRow ? op.rowId : op.colId;
        if (indexOf(arr, id) >= 0) return true;
        arr.insert(Math.max(0, Math.min(op.index, arr.length)), [id]);
        if (op.size) sub(isRow ? 'rowH' : 'colW').set(id, op.size);
        return true;
      }
      case 'removeRow': case 'removeCol': {
        yn = table();
        if (!yn) return true;
        var isR = op.type === 'removeRow', arr2 = sub(isR ? 'rows' : 'cols', 'array'), id2 = isR ? op.rowId : op.colId;
        // every copy of the id goes (two people made the same stand-in row real at once: see fillIn), never the last row / column
        var all = arr2.toArray(), left = all.filter(function (x) { return x !== id2; });
        if (left.length === all.length || !T.uniq(left).length) return true;
        for (var at = all.length - 1; at >= 0; at--) if (all[at] === id2) arr2.delete(at, 1);
        dropEdges(function (nid) {
          var p = T.parse(nid);
          return !!p && p.tableId === op.tableId && (isR ? p.rowId === id2 : p.colId === id2);
        });
        return true;
      }
      case 'setColW': case 'setRowH': {
        yn = table();
        if (!yn) return true;
        fillIn();
        var isH = op.type === 'setRowH', ym = sub(isH ? 'rowH' : 'colW'), rid = isH ? op.rowId : op.colId, val = Math.round(isH ? op.h : op.w);
        if (ym.get(rid) !== val) ym.set(rid, val);
        return true;
      }
      case 'setCell': {
        yn = table();
        if (!yn) return true;
        fillIn();
        var cells = sub('cells'), k = T.cellKey(op.rowId, op.colId), have = cells.get(k), yc2 = have && C.get(have);
        if (yc2) { if (yc2.get('text') !== op.text) yc2.set('text', op.text); }
        else if (op.text !== '') {
          var nc = VT.newId('c');
          C.set(nc, VT.toYMap({ id: nc, text: op.text }));
          cells.set(k, nc);
        }
        return true;
      }
      case 'setCellColor': {
        yn = table();
        if (!yn) return true;
        fillIn();
        var cc = sub('cellColor'), k2 = T.cellKey(op.rowId, op.colId);
        if (op.color) { if (cc.get(k2) !== op.color) cc.set(k2, op.color); } else if (cc.has(k2)) cc.delete(k2);
        return true;
      }
    }
    return false;
  },

  // A table's ids that belong to it in edges / locks: every id whose base is `tid`.
  ownsId: function (tid, id) { return id === tid || (typeof id === 'string' && id.indexOf(tid + '#') === 0); }
};
