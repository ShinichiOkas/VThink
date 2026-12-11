// Cell <-> node sync (依頼 2026-12-10「表のセルにノードが接続されたら、セルの値とノードの値は Sync する。両方に値がある場合は
// ノード側を採用。ただし "no name" は値無しとして扱う」). docs/stage5-notes.md「セルとノードの同期」.
//
// A LINK is a line whose one end is a table CELL (part id <tableId>#x:<rowId>|<colId>, table.js) and whose other end is an ordinary
// node with a text (not a group / table / row / column / cell, not a picture / file / shape that has no text to type: kinds with
// `composite` or `activate`). While the line exists, the cell's text and the node's text are kept equal.
//   - The node's "value" = its main text (`text` of its content: a box's label, a memo, a class's name ...), as plain text:
//     the rich-text markup and the inner-node markers are stripped (VT.RichText.strip). Its kind's default ("no name") or an
//     empty text = NO value. A cell's value = its text ('' = none).
//   - Connecting (a new line, an end moved onto a cell, a paste with both ends): the node's value wins when it has one; when
//     the node has no value (empty / "no name"), the cell's value goes to the node; both empty = nothing.
//   - After that: plain mirroring. Editing either side writes the other side (every node on the cell, every cell on the node:
//     the whole connected group). A node emptied / set back to "no name" empties the cell (the literal "no name" is never
//     written into a cell); an emptied cell puts the node back to its default ("no name").
//   - A node is written only when its plain value really differs, so connecting to an already equal cell keeps the node's
//     markup. A value written INTO a node is plain text.
//   - Removing the line / moving its end off the cell stops it; the values stay as they are.
//
// It runs INSIDE the local transaction of Model.apply (and the paste transaction of clipboard.js), right after the op: the mirrored
// change is part of the same Ctrl+Z step and reaches the others in the same update. Undo / redo and remote changes are not
// mirrored again (they already contain both sides). Mid-transaction the plain mirror (model.doc) is stale, so this reads Y directly.
var VT = window.VT || (window.VT = {});

VT.CellSync = (function () {
  // ops that can change a linked value or a link (everything else, e.g. the updateNode stream of a drag, skips the scan)
  function wants(op) {
    if (!op) return false;
    switch (op.type) {
      case 'batch': return (op.ops || []).some(wants);
      case 'setText': case 'setCell': case 'addEdge': case 'reconnectEdge': return true;
      case 'updateContent': return !!op.patch && 'text' in op.patch;
      case 'updateEdge': return !!op.patch && ('from' in op.patch || 'to' in op.patch);
    }
    return false;
  }

  function strip(text) {
    text = String(text == null ? '' : text);
    return VT.RichText ? VT.RichText.strip(text) : (VT.Inner ? VT.Inner.strip(text) : text);
  }

  // is this node text "no value"? (empty, "no name" in any case, or the kind's own default such as a page's "# no name")
  function isNone(text, type) {
    var raw = String(text == null ? '' : text).trim().toLowerCase(), p = strip(text).trim().toLowerCase();
    if (p === '' || p === VT.DEFAULT_TEXT) return true;
    var d = String(VT.Kinds.defaultText({ type: type }) || '').trim().toLowerCase();
    return !!d && (raw === d || p === strip(d).trim().toLowerCase());
  }

  // a text-bearing ordinary node: {id, cid, type} or null
  function nodeInfo(m, id) {
    var yn = m.ynodes.get(id);
    if (!yn || typeof yn.get !== 'function') return null;
    var type = yn.get('type') || VT.Kinds.BASE, k = VT.Kinds.get({ type: type });
    if (!k || k.composite || k.activate) return null;
    var cid = yn.get('contentId');
    if (!cid || !m.ycontents.get(cid)) return null;
    return { id: id, cid: cid, type: type };
  }

  // a cell part that exists now: the parsed id, or null. A table whose rows / cols are not Y arrays (a file or someone else's
  // edit can put plain values there) has no cells to link: its lines are skipped, the op itself goes on.
  function cellInfo(m, id) {
    var p = VT.Table.parse(id);
    if (!p || p.kind !== 'cell') return null;
    var yt = m.ynodes.get(p.tableId);
    if (!(yt instanceof Y.Map) || yt.get('type') !== 'table') return null;
    var rows = yt.get('rows'), cols = yt.get('cols');
    if (!(rows instanceof Y.Array) || !(cols instanceof Y.Array)) return null;
    if (rows.toArray().indexOf(p.rowId) < 0 || cols.toArray().indexOf(p.colId) < 0) return null;
    p.pid = id;
    return p;
  }

  function cellVal(m, p) {
    var yt = m.ynodes.get(p.tableId), cells = yt && yt.get('cells');
    var cid = cells instanceof Y.Map ? cells.get(VT.Table.cellKey(p.rowId, p.colId)) : null;
    var yc = cid && m.ycontents.get(cid);
    return yc ? String(yc.get('text') || '') : '';
  }

  function nodeVal(m, n) {
    var yc = m.ycontents.get(n.cid), t = yc ? yc.get('text') : '';
    return isNone(t, n.type) ? '' : strip(t);
  }

  // every live link: [{key, cell, node}]
  function links(m) {
    var out = [];
    m.yedges.forEach(function (ye, eid) {
      var f = ye.get('from'), t = ye.get('to');
      if (!f || !t) return;
      var c = cellInfo(m, f.nodeId), other = t.nodeId;
      if (!c) { c = cellInfo(m, t.nodeId); other = f.nodeId; }
      if (!c || VT.Table.isPart(other)) return;
      var n = nodeInfo(m, other);
      if (!n) return;
      out.push({ key: eid + '|' + c.pid + '|' + n.id, cell: c, node: n });
    });
    return out;
  }

  function vKeyCell(c) { return 'x:' + c.pid; }
  function vKeyNode(n) { return 'n:' + n.cid; }

  // what the links and their values are BEFORE the op
  function snapshot(m) {
    var s = { links: {}, vals: {} };
    links(m).forEach(function (l) {
      s.links[l.key] = true;
      s.vals[vKeyCell(l.cell)] = cellVal(m, l.cell);
      s.vals[vKeyNode(l.node)] = nodeVal(m, l.node);
    });
    return s;
  }

  function writeCell(m, c, v) {
    if (cellVal(m, c) === v) return;
    m.applyOne({ type: 'setCell', tableId: c.tableId, rowId: c.rowId, colId: c.colId, text: v });
  }

  // write the value into a content (every avatar shows it) and refit those boxes like the editor does (Editor.applyText)
  function writeNode(m, n, v) {
    if (nodeVal(m, n) === v) return; // equal plain values: keep the node's own markup / inner markers
    var text = v === '' ? VT.Kinds.defaultText({ type: n.type }) : v;
    m.applyOne({ type: 'setText', contentId: n.cid, text: text });
    var yc = m.ycontents.get(n.cid), merged = Object.assign(yc ? yc.toJSON() : {}, { text: text });
    m.ynodes.forEach(function (yn, id) {
      if (yn.get('contentId') !== n.cid) return;
      var o = (m.doc && m.doc.nodes[id]) || yn.toJSON();
      if (!o.type) o = Object.assign({}, o, { type: VT.Kinds.BASE });
      if (VT.Kinds.get(o).composite || typeof o.w !== 'number') return;
      var patch = VT.Kinds.sizeFor(o, merged);
      if (patch) m.applyOne({ type: 'updateNode', id: id, patch: patch });
    });
  }

  // bring every connected group of linked cells / nodes to one value (see the head comment for the rules)
  function reconcile(m, snap) {
    var ls = links(m);
    if (!ls.length) return;
    var parent = {}, verts = {};
    function find(k) { while (parent[k] !== k) { parent[k] = parent[parent[k]]; k = parent[k]; } return k; }
    function add(k, v) { if (!(k in parent)) { parent[k] = k; verts[k] = v; } }
    ls.forEach(function (l) {
      var a = vKeyCell(l.cell), b = vKeyNode(l.node);
      add(a, { cell: l.cell }); add(b, { node: l.node });
      parent[find(a)] = find(b);
    });
    var groups = {};
    Object.keys(verts).forEach(function (k) { var r = find(k); (groups[r] || (groups[r] = { keys: [], fresh: [] })).keys.push(k); });
    ls.forEach(function (l) { if (!snap.links[l.key]) groups[find(vKeyCell(l.cell))].fresh.push(l); });
    Object.keys(groups).forEach(function (r) {
      var g = groups[r], cur = {}, value = null;
      g.keys.forEach(function (k) { var v = verts[k]; cur[k] = v.cell ? cellVal(m, v.cell) : nodeVal(m, v.node); });
      // 1. a side that was edited by this op (a node before a cell: "the node wins")
      var changed = g.keys.filter(function (k) { return k in snap.vals && snap.vals[k] !== cur[k]; });
      changed.sort(function (a, b) { return (a.charAt(0) === 'n' ? 0 : 1) - (b.charAt(0) === 'n' ? 0 : 1); });
      if (changed.length) value = cur[changed[0]];
      else if (g.fresh.length) { // 2. just connected: the node's value, else the cell's value, else nothing
        g.fresh.some(function (l) { var v = cur[vKeyNode(l.node)]; if (v !== '') { value = v; return true; } return false; });
        if (value === null) g.fresh.some(function (l) { var v = cur[vKeyCell(l.cell)]; if (v !== '') { value = v; return true; } return false; });
      }
      if (value === null) return;
      g.keys.forEach(function (k) {
        if (cur[k] === value) return;
        var v = verts[k];
        if (v.cell) writeCell(m, v.cell, value); else writeNode(m, v.node, value);
      });
    });
  }

  return { wants: wants, snapshot: snapshot, reconcile: reconcile, links: links, isNone: isNone };
})();
