// Table commands and menus (stage 5). Everything a table needs on top of the generic node
// machinery: create (menu / pasted tab-separated text), insert / delete / resize rows and columns,
// cell colors, and the right-click menus of the table, a row, a column and a cell.
//
// Structure edits are ATOMIC instant transactions (Model.apply of one op): no lock is held while
// they happen, they merge with what others do at the same time (rows and columns are ids in
// ordered Y.Arrays), and one Ctrl+Z reverts one operation. Only editing a cell locks that cell.
var VT = window.VT || (window.VT = {});

VT.installTables = function (app) {
  var T = VT.Table;
  function nodes() { return app.model.doc.nodes; }
  function table(tid) { var n = nodes()[tid]; return n && n.type === 'table' ? n : null; }
  function gate(reason, item) { if (reason) { item.disabled = true; item.reason = reason; } return item; }

  // ---------- selection of parts ----------
  // Parts (row / column / cell) are selected like nodes: their ids live in ui.selection.nodes.
  app.selectedParts = function () {
    return app.sel.nodeIds().filter(function (id) { return T.isPart(id) && app.model.node(id); });
  };

  // ---------- create ----------
  // rows x cols empty cells with the table's top-left at world point wp; texts (optional) = array of rows of strings.
  app.createTable = function (nRows, nCols, wp, texts) {
    nRows = Math.max(1, Math.min(T.MAX_ROWS, nRows)); nCols = Math.max(1, Math.min(T.MAX_COLS, nCols));
    var tid = VT.newId('t'), cid = VT.newId('c'), rows = [], cols = [], cells = {}, i, j;
    for (j = 0; j < nRows; j++) rows.push(VT.newId('r'));
    for (i = 0; i < nCols; i++) cols.push(VT.newId('k'));
    if (texts) for (j = 0; j < nRows; j++) for (i = 0; i < nCols; i++) {
      var tx = texts[j] && texts[j][i];
      if (tx) cells[T.cellKey(rows[j], cols[i])] = tx;
    }
    var parent = app.groupAt ? app.groupAt(wp) : 'root';
    app.history.mark();
    app.model.apply({
      type: 'addTable',
      node: { id: tid, parentId: parent, contentId: cid, x: Math.round(wp.x), y: Math.round(wp.y) },
      content: { id: cid, text: '' }, rows: rows, cols: cols, cells: cells
    });
    app.sel.only('node', tid);
    app.requestRender();
    return tid;
  };

  // Pasted / dropped tab-separated text -> a table with those cells (Excel, spreadsheets). Returns the id or null.
  app.tableFromText = function (text, wp) {
    var rows = T.parseTSV(text);
    if (!rows) return null;
    var nc = 0;
    rows.forEach(function (r) { nc = Math.max(nc, r.length); });
    app.toast(rows.length + '行 × ' + nc + '列の表を作りました');
    return app.createTable(rows.length, nc, wp, rows);
  };

  // ---------- locks ----------
  // A lock held by someone else on something inside row/col `rid` of table `tid` (a cell being edited), or null.
  function heldInside(tid, axis, rid) {
    var locks = app.ui.locks || {};
    for (var k in locks) {
      var p = T.parse(k), l = locks[k];
      if (!p || p.tableId !== tid || l.clientID === app.ui.me) continue;
      if (p.kind === 'cell' ? (axis === 'row' ? p.rowId === rid : p.colId === rid) : (axis === 'row' ? p.kind === 'row' && p.rowId === rid : p.kind === 'col' && p.colId === rid)) return l;
    }
    return null;
  }
  // Someone else is editing a cell of this table (used before deleting the whole table).
  app.tableHeldBy = function (tid) {
    var locks = app.ui.locks || {};
    for (var k in locks) if (T.parse(k) && T.baseId(k) === tid && locks[k].clientID !== app.ui.me) return locks[k];
    return null;
  };

  // ---------- structure ----------
  // axis 'row'|'col', index = boundary number (0 = before the first, n = after the last)
  app.tableInsert = function (tid, axis, index) {
    var n = table(tid);
    if (!n) return null;
    if ((axis === 'row' ? n._g.rows.length >= T.MAX_ROWS : n._g.cols.length >= T.MAX_COLS)) { app.toast('これ以上は増やせません'); return null; }
    var id = VT.newId(axis === 'row' ? 'r' : 'k');
    var op = axis === 'row' ? { type: 'insertRow', tableId: tid, index: index, rowId: id } : { type: 'insertCol', tableId: tid, index: index, colId: id };
    app.model.apply(op);
    app.sel.only('node', axis === 'row' ? T.rowPid(tid, id) : T.colPid(tid, id));
    app.requestRender();
    return id;
  };

  app.tableRemove = function (tid, axis, rid) {
    var n = table(tid);
    if (!n) return false;
    if ((axis === 'row' ? n._g.rows : n._g.cols).length <= 1) { app.toast('最後の' + (axis === 'row' ? '行' : '列') + 'は消せません（表ごと消すときは表を削除）'); return false; }
    var held = heldInside(tid, axis, rid);
    if (held) { app.toast(held.name + ' さんが編集中のセルがあるため消せません'); return false; }
    app.model.apply(axis === 'row' ? { type: 'removeRow', tableId: tid, rowId: rid } : { type: 'removeCol', tableId: tid, colId: rid });
    app.sel.clear();
    app.requestRender();
    return true;
  };

  app.tableEqualize = function (tid, axis) {
    var n = table(tid);
    if (!n) return;
    var g = n._g, sizes = axis === 'row' ? g.rh : g.cw, ids = axis === 'row' ? g.rows : g.cols, best = 0;
    sizes.forEach(function (s) { best = Math.max(best, s); });
    app.model.apply({ type: 'batch', ops: ids.map(function (id) {
      return axis === 'row' ? { type: 'setRowH', tableId: tid, rowId: id, h: best } : { type: 'setColW', tableId: tid, colId: id, w: best };
    }) });
    app.toast((axis === 'row' ? '高さ' : '幅') + 'を ' + Math.round(best) + ' に揃えました');
    app.requestRender();
  };

  app.tableSetHeader = function (tid, on) {
    if (!table(tid) || app.deniedByLock(tid)) return;
    app.model.apply({ type: 'updateNode', id: tid, patch: { header: !!on } });
    app.requestRender();
  };

  function cellOf(pid) { var p = T.parse(pid); return p && p.kind === 'cell' ? p : null; }
  app.tableClearCell = function (pid) {
    var p = cellOf(pid);
    if (!p || app.deniedByLock(pid)) return;
    app.model.apply({ type: 'setCell', tableId: p.tableId, rowId: p.rowId, colId: p.colId, text: '' });
    app.requestRender();
  };
  app.tableSetColor = function (pid, color) {
    var p = cellOf(pid);
    if (!p || app.deniedByLock(pid)) return;
    app.model.apply({ type: 'setCellColor', tableId: p.tableId, rowId: p.rowId, colId: p.colId, color: color || '' });
    app.requestRender();
  };

  // Delete on selected rows / columns / cells: remove the row / column, clear the cell.
  app.deleteParts = function () {
    var parts = app.selectedParts(), did = 0;
    parts.forEach(function (pid) {
      var p = T.parse(pid);
      if (!app.model.node(pid)) return; // an earlier removal took it
      if (p.kind === 'row') { if (app.tableRemove(p.tableId, 'row', p.rowId)) did++; }
      else if (p.kind === 'col') { if (app.tableRemove(p.tableId, 'col', p.colId)) did++; }
      else { app.tableClearCell(pid); did++; }
    });
    parts.forEach(function (pid) { app.sel.remove('node', pid); });
    return did;
  };

  // ---------- menus ----------
  function lockWhy(pid) { var l = app.presence.lockedByOther(pid); return l ? l.name + ' さんが操作中です' : null; }
  function lineItem(id, cp) { return { key: 'link', label: '線を引く…', action: function () { app.interaction.startLinkFrom(id, cp.x, cp.y); } }; }

  app.tableCreateItems = function (wp) {
    var sizes = [[2, 2], [2, 3], [3, 3], [3, 4], [4, 4], [5, 5], [6, 4], [8, 3]];
    return sizes.map(function (s) {
      return { key: 'table-' + s[0] + 'x' + s[1], label: s[0] + '行 × ' + s[1] + '列', action: function () { app.createTable(s[0], s[1], wp); } };
    });
  };

  app.tableMenu = function (id, cp) {
    var n = table(id), why = lockWhy(id);
    return [
      gate(why, { key: 'rename', label: '名前を変更', shortcut: 'Enter / F2', action: function () { app.editor.begin(id, false); } }),
      gate(why, { key: 'header', label: '見出し行', checked: !!n.header, action: function () { app.tableSetHeader(id, !n.header); } }),
      { separator: true },
      { key: 'add-row', label: '行を追加', action: function () { app.tableInsert(id, 'row', n._g.rows.length); } },
      { key: 'add-col', label: '列を追加', action: function () { app.tableInsert(id, 'col', n._g.cols.length); } },
      { separator: true },
      { key: 'avatar', label: '化身を作る', disabled: true, reason: '表の化身は今はありません' },
      gate(why, { key: 'group', label: 'グループにする', shortcut: 'Ctrl+G', action: function () { app.groupSelection(); } }),
      lineItem(id, cp),
      { separator: true },
      gate(why || (app.tableHeldBy(id) ? app.tableHeldBy(id).name + ' さんが表のセルを編集中です' : null),
        { key: 'delete', label: '表を削除', shortcut: 'Delete', danger: true, action: function () { app.deleteWithToast(); } })
    ];
  };

  // h = a hit {kind:'tpart', part:'row'|'col'|'cell', nodeId: partId, tableId}
  app.tablePartMenu = function (h, cp) {
    var p = T.parse(h.nodeId), n = table(p.tableId), g = n._g, pid = h.nodeId;
    var items = [], why = lockWhy(pid);
    if (p.kind === 'row') {
      var ri = g.ri[p.rowId], held = heldInside(p.tableId, 'row', p.rowId);
      items.push({ key: 'ins-above', label: '上に挿入', action: function () { app.tableInsert(p.tableId, 'row', ri); } });
      items.push({ key: 'ins-below', label: '下に挿入', action: function () { app.tableInsert(p.tableId, 'row', ri + 1); } });
      items.push({ separator: true });
      items.push(gate(g.rows.length <= 1 ? '最後の行は消せません' : (held ? held.name + ' さんがセルを編集中です' : null),
        { key: 'delete', label: '行を削除', shortcut: 'Delete', danger: true, action: function () { app.tableRemove(p.tableId, 'row', p.rowId); } }));
      items.push({ key: 'equalize', label: '高さを揃える', action: function () { app.tableEqualize(p.tableId, 'row'); } });
      items.push({ separator: true });
      items.push(lineItem(pid, cp));
    } else if (p.kind === 'col') {
      var ci = g.ci[p.colId], heldC = heldInside(p.tableId, 'col', p.colId);
      items.push({ key: 'ins-left', label: '左に挿入', action: function () { app.tableInsert(p.tableId, 'col', ci); } });
      items.push({ key: 'ins-right', label: '右に挿入', action: function () { app.tableInsert(p.tableId, 'col', ci + 1); } });
      items.push({ separator: true });
      items.push(gate(g.cols.length <= 1 ? '最後の列は消せません' : (heldC ? heldC.name + ' さんがセルを編集中です' : null),
        { key: 'delete', label: '列を削除', shortcut: 'Delete', danger: true, action: function () { app.tableRemove(p.tableId, 'col', p.colId); } }));
      items.push({ key: 'equalize', label: '幅を揃える', action: function () { app.tableEqualize(p.tableId, 'col'); } });
      items.push({ separator: true });
      items.push(lineItem(pid, cp));
    } else {
      var cur = (app.model.node(pid) || {}).color || '';
      items.push(gate(why, { key: 'edit', label: '編集', shortcut: 'Enter / F2', action: function () { app.editor.begin(pid, false); } }));
      items.push(gate(why, { key: 'color', label: 'セルの色', submenu: T.COLORS.map(function (c, i) {
        return gate(why, { key: 'color-' + i, label: c[1], swatch: c[0], checked: cur === c[0], action: function () { app.tableSetColor(pid, c[0]); } });
      }) }));
      items.push(gate(why, { key: 'clear', label: '内容をクリア', shortcut: 'Delete', action: function () { app.tableClearCell(pid); } }));
      items.push({ separator: true });
      items.push(lineItem(pid, cp));
    }
    return items;
  };
};
