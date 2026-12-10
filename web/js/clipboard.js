// Copy / cut / paste of the selection (Ctrl+C / Ctrl+X / Ctrl+V and the right-click menus).
//
//   Ctrl+C   the selected boxes (a group / frame with everything inside, a table whole, attachments, boxes with inner nodes ...) and the
//            lines between them go to the SYSTEM clipboard: image/png = a 3x picture of them (clipimage.js; other apps paste a picture),
//            text/plain = their texts (a table: its TSV), text/html = the picture <img> (a table: the <table>) carrying VThink's own
//            payload in a data-vthink-clip attribute (base64 of a sheet file, docs/saveload-format.md, format "vthink-sheet", plus a
//            "clip" header, validated by VT.SaveLoad.parse like a file from outside). Old clipboards ("vthink-clip:" + JSON as text) still paste.
//   Ctrl+V   a paste event carrying the payload = VThink boxes: they are placed as INDEPENDENT copies (new ids everywhere:
//            boxes, contents, lines, inner-node ids) with the top-left of their bounding rectangle at the mouse pointer (the pointer
//            while it is over the sheet; else the centre of the view). Pasting the same thing again at the same spot shifts it by 16 px
//            each time. The pasted boxes are selected; ONE Ctrl+Z removes all of it. Anything else on the clipboard (Excel cells ->
//            a table, a picture -> an attachment, plain text -> a text box) is left to attachments.js as before.
//   Ctrl+X   copy + delete (one Ctrl+Z puts them back). Not while someone else holds one of the boxes (copy still works).
//   Typing in a text field / the box editor: the browser's own text copy / paste, untouched.
//   Fallback: the last copy is also kept in memory (this tab); a paste whose clipboard is empty / unreadable uses it.
//
// Pasting a box dropped on a group puts it in that group (the same rule as dragging, app.groupAt); inside a group with a live layout
// (mind map / tree / grid) it goes to the top level instead (the layout would draw it somewhere else).
// Attachments: bytes live in the sheet's blob store. Pasting into ANOTHER sheet (same host) fetches them from the source sheet and uploads
// them to this one; small ones are also embedded in the clipboard text, so another PC's host gets them too.
var VT = window.VT || (window.VT = {});

VT.Clipboard = (function () {
  var MARK = 'vthink-clip:';
  var SHIFT_PX = 16;             // a repeated paste at the same spot moves by this many screen px
  var EMBED_ONE = 4 * 1024 * 1024, EMBED_ALL = 12 * 1024 * 1024; // attachments embedded in the clipboard text
  var HASH_RE = /^[0-9a-f]{64}$/;
  var TEXT_KEYS = { text: 1, label: 1, name: 1, title: 1 };

  // ---------------------------------------------------------------- plain <-> Yjs entities (same shape as saveload.js)
  function entityOf(ym) {
    var o = {}, y = null;
    ym.forEach(function (v, k) {
      if (v instanceof Y.Array) { o[k] = v.toJSON(); (y = y || {})[k] = 'array'; }
      else if (v instanceof Y.Map) { o[k] = v.toJSON(); (y = y || {})[k] = 'map'; }
      else if (Y.Text && v instanceof Y.Text) { o[k] = v.toString(); (y = y || {})[k] = 'text'; }
      else if (v !== undefined) o[k] = v === null ? null : JSON.parse(JSON.stringify(v));
    });
    if (y) o.$y = y;
    return o;
  }
  function toYEntity(e) {
    var y = e.$y || {}, m = new Y.Map();
    Object.keys(e).forEach(function (k) {
      if (k === '$y' || e[k] === undefined) return;
      var v = e[k], t = y[k];
      if (t === 'array' && Array.isArray(v)) { var ya = new Y.Array(); ya.push(v); m.set(k, ya); }
      else if (t === 'map' && v && typeof v === 'object' && !Array.isArray(v)) { var ym = new Y.Map(); Object.keys(v).forEach(function (kk) { ym.set(kk, v[kk]); }); m.set(k, ym); }
      else if (t === 'text' && typeof v === 'string') { var yt = new Y.Text(); yt.insert(0, v); m.set(k, yt); }
      else m.set(k, v);
    });
    return m;
  }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
  function strHash(s) { var h = 5381, i; for (i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return s.length + ':' + h; }
  function b64(buf) {
    var bytes = new Uint8Array(buf), s = '', i, CH = 0x8000;
    for (i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  }
  function unb64(s) { var bin = atob(s), n = bin.length, a = new Uint8Array(n), i; for (i = 0; i < n; i++) a[i] = bin.charCodeAt(i); return a; }

  // ---------------------------------------------------------------- tables <-> Excel formats
  // A table goes out as text/plain = TSV (Excel's way: a cell with a tab / line break / " is wrapped in "..." with " doubled, rows end with CRLF)
  // and text/html = <table> (a line break inside a cell is <br style="mso-data-placement:same-cell">, which Excel / Word read as ONE cell).
  function tsvCell(s) { s = String(s); return /[\t\r\n"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function tsvOf(grid) { return grid.map(function (r) { return r.map(tsvCell).join('\t'); }).join('\r\n') + '\r\n'; }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function tableHtml(grid, colors, attr) {
    var h = '<table' + (attr ? ' ' + attr : '') + ' border="1" cellspacing="0" cellpadding="3" style="border-collapse:collapse">';
    grid.forEach(function (r, j) {
      h += '<tr>';
      r.forEach(function (s, i) {
        var col = colors && colors[j] && colors[j][i];
        h += '<td' + (col ? ' style="background:' + esc(col) + '"' : '') + '>' + esc(s).replace(/\r\n?|\n/g, '<br style="mso-data-placement:same-cell;">') + '</td>';
      });
      h += '</tr>';
    });
    return h + '</table>';
  }
  function norm(s) { return String(s).replace(/\s+/g, ' ').trim(); }
  // The text of one <td>: whitespace collapses like in a page, <br> and block boundaries are line breaks.
  function cellText(td) {
    var out = '';
    (function walk(n) {
      for (var c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) out += c.nodeValue.replace(/[ \r\n\u00a0]+/g, ' '); // a tab inside a cell stays (a cell may hold one)
        else if (c.nodeType === 1) {
          var tag = c.tagName.toLowerCase();
          if (tag === 'br') out += '\n';
          else if (tag === 'style' || tag === 'script') continue;
          else {
            var block = /^(p|div|li|tr|h[1-6])$/.test(tag);
            if (block && out && out.charAt(out.length - 1) !== '\n') out += '\n';
            walk(c);
            if (block && out && out.charAt(out.length - 1) !== '\n') out += '\n';
          }
        }
      }
    })(td);
    return out.replace(/ *\n */g, '\n').replace(/^[ \t\n]+|[ \t\n]+$/g, '');
  }
  // HTML clipboard text -> array of rows of strings of its FIRST table (merged cells fill the covered cells with empty ones), or null.
  // Only when the clipboard is "a table" (the table holds all the text) or the plain text is tab-separated too: a web page that merely
  // contains a table somewhere is still pasted as text.
  function parseHtmlTable(html, plain) {
    if (!html || !/<table[\s>]/i.test(html)) return null;
    var doc;
    try { doc = new DOMParser().parseFromString(html, 'text/html'); } catch (e) { return null; }
    var tbl = doc.querySelector('table');
    if (!tbl || !tbl.rows.length) return null;
    if (!(doc.body && norm(doc.body.textContent) === norm(tbl.textContent)) && !(plain && VT.Table.parseTSV(plain))) return null;
    var rows = [], busy = [], j, i, k;
    for (j = 0; j < tbl.rows.length; j++) {
      var row = rows[j] = rows[j] || [], cells = tbl.rows[j].cells, x = 0;
      busy[j] = busy[j] || {};
      for (i = 0; i < cells.length; i++) {
        while (busy[j][x]) { row[x] = ''; x++; }
        var td = cells[i], cs = Math.max(1, Math.min(60, td.colSpan || 1)), rs = Math.max(1, Math.min(200, td.rowSpan || 1));
        row[x] = cellText(td);
        for (k = 1; k < cs; k++) row[x + k] = '';
        for (k = 1; k < rs; k++) { (busy[j + k] = busy[j + k] || {}); for (var q = 0; q < cs; q++) busy[j + k][x + q] = true; }
        x += cs;
      }
      while (busy[j][x]) { row[x] = ''; x++; }
    }
    var nc = 0, lens = rows.map(function (r) { return r.length; });
    rows.forEach(function (r) { nc = Math.max(nc, r.length); });
    rows.forEach(function (r) { for (var c = 0; c < nc; c++) if (r[c] == null) r[c] = ''; });
    while (rows.length > 1 && rows[rows.length - 1].every(function (c) { return c === ''; })) rows.pop();
    if (!rows.length || !nc) return null;
    // the table rule (VT.Table.isGrid): 2+ columns and the same count on every row (merged cells count as the columns they cover).
    // Otherwise (Excel's single cell, a single column, a ragged table) rows.grid is false and the paste is TEXT (pasteText).
    rows.grid = nc >= 2 && lens.slice(0, rows.length).every(function (n) { return n === nc; });
    return rows;
  }
  // The text of a clipboard table that is not a table by the rule: the plain flavour, else the cells (tab / line separated)
  function rowsText(rows, plain) {
    if (plain && plain.trim()) return plain;
    return rows.map(function (r) { return r.join('\t'); }).join('\n');
  }
  function payloadAttr(html) { var m = /data-vthink-clip="([A-Za-z0-9+\/=]{16,})"/.exec(html || ''); return m ? m[1] : null; }

  function install(app) {
    var C = {};
    var G = VT.Groups, A = VT.Attach;
    var mem = null;            // {text, key}: the last copy of this tab
    var pointer = null;        // client position of the mouse while it is over the sheet, else null
    var last = null;           // the last paste: {key, x, y, n} (to shift a repeat at the same spot)
    var forced = false;        // a menu command runs execCommand('copy' | 'cut') through the same handlers
    var copySeq = 0;
    function nodes() { return app.model.doc.nodes; }

    app.svg.addEventListener('pointermove', function (e) { pointer = { x: e.clientX, y: e.clientY }; });
    app.svg.addEventListener('pointerleave', function () { pointer = null; });

    // ---------------------------------------------------------------- what is copied
    // The selected boxes (top-most ones + everything inside a group), as ids in order.
    function closure() {
      var N = nodes(), ids = app.selectedNodeIds();
      var roots = ids.filter(function (id) { return !G.ancestors(N, id).some(function (a) { return ids.indexOf(a) >= 0; }); });
      var inSet = {}, order = [];
      roots.forEach(function (r) {
        [r].concat(N[r].type === 'group' ? G.descendants(N, r) : []).forEach(function (x) { if (!inSet[x] && N[x]) { inSet[x] = true; order.push(x); } });
      });
      return { roots: roots, order: order, inSet: inSet };
    }

    function heldReason() { // why the selection cannot be cut right now (someone else holds a box of it), or null
      var cl = closure(), i, l;
      for (i = 0; i < cl.order.length; i++) {
        l = app.presence.lockedByOther(cl.order[i]);
        if (l) return l.name + ' さんが操作中です';
        if (nodes()[cl.order[i]].type === 'table' && app.tableHeldBy && app.tableHeldBy(cl.order[i])) return 'ほかの人が表を編集中です';
      }
      return null;
    }

    // -> {text, html, nodes, edges, blobs: {hash: {name, mime, size}}, payload} or null when nothing copyable is selected
    function build() {
      var N = nodes(), cl = closure();
      if (!cl.order.length) return null;
      var ydoc = app.ydoc, YN = ydoc.getMap('nodes'), YC = ydoc.getMap('contents'), YE = ydoc.getMap('edges');
      var nlist = [], clist = [], seenC = {}, blobs = {}, i;
      function addContent(cid) {
        if (!cid || seenC[cid]) return;
        var yc = YC.get(cid);
        if (!(yc instanceof Y.Map)) return;
        seenC[cid] = true;
        var e = entityOf(yc); if (e.id === undefined) e.id = cid;
        clist.push(e);
        if (typeof e.hash === 'string' && HASH_RE.test(e.hash)) blobs[e.hash] = { name: e.name || null, mime: e.mime || null, size: typeof e.size === 'number' ? e.size : null };
        var ih = VT.SaveLoad.iconHash(e.icon); // an imported SVG icon: "b:<hash>" in the content (icons.js)
        if (ih) blobs[ih] = blobs[ih] || { name: 'icon.svg', mime: 'image/svg+xml', size: null };
      }
      cl.order.forEach(function (id) {
        var yn = YN.get(id);
        if (!(yn instanceof Y.Map)) return;
        var e = entityOf(yn); if (e.id === undefined) e.id = id;
        nlist.push(e);
        addContent(e.contentId);
        if (e.cells && typeof e.cells === 'object') Object.keys(e.cells).forEach(function (k) { addContent(e.cells[k]); }); // a table's cells
        var nh = VT.SaveLoad.iconHash(e.icon); // old data: the icon on the node
        if (nh) blobs[nh] = blobs[nh] || { name: 'icon.svg', mime: 'image/svg+xml', size: null };
      });
      var elist = [];
      YE.forEach(function (ye, eid) {
        var raw = entityOf(ye);
        if (!raw.from || !raw.to) return;
        if (!cl.inSet[VT.Table.baseId(raw.from.nodeId)] || !cl.inSet[VT.Table.baseId(raw.to.nodeId)]) return;
        if (raw.id === undefined) raw.id = eid;
        elist.push(raw);
      });
      // where the picture is DRAWN (a mirror rect: a group's outline, a table's size; a box inside a live layout is drawn away from its stored x / y)
      var box = { x: Infinity, y: Infinity }, roots = {}, draw = {};
      cl.order.forEach(function (id) { draw[id] = { x: N[id].x, y: N[id].y }; });
      cl.roots.forEach(function (id) {
        var n = N[id];
        roots[id] = { x: n.x, y: n.y, w: n.w, h: n.h, type: n.type, fixed: !!n.fixed };
        if (n.x < box.x) box.x = n.x;
        if (n.y < box.y) box.y = n.y;
      });
      var file = {
        format: 'vthink-sheet', version: 1, generator: 'VThink clipboard',
        clip: { v: 1, id: VT.newId('k'), sheet: app.sheet, origin: location.origin, box: box, roots: roots, draw: draw },
        nodes: nlist, contents: clist, edges: elist
      };
      var summary = 'VThink の箱 ' + nlist.length + ' 個' + (elist.length ? '・線 ' + elist.length + ' 本' : '');
      var tid = null;
      cl.order.forEach(function (id) { if (!tid && N[id].type === 'table') tid = id; });
      // the readable text of the copy (what a text editor / chat gets): the boxes' texts, one per line, in order
      var labels = [];
      cl.order.forEach(function (id) {
        if (N[id].type === 'table') return;
        var s = String(VT.Inner.strip(app.model.textOf(id) || '')).trim();
        if (s) labels.push(s);
      });
      var b = { nodes: nlist.length, edges: elist.length, blobs: blobs, payload: file, summary: summary, tableId: tid, labels: labels.join('\n') };
      return withFormats(b);
    }

    // The cells of table `tid` (all of them, or the index range r0..r1 x c0..c1) as {grid, colors}
    function gridOfTable(tid, range) {
      var n = nodes()[tid], Cn = app.model.doc.contents, T = VT.Table;
      var rows = T.uniq(n.rows), cols = T.uniq(n.cols), cells = n.cells || {}, cc = n.cellColor || {};
      var r0 = range ? range.r0 : 0, r1 = range ? range.r1 : rows.length - 1, c0 = range ? range.c0 : 0, c1 = range ? range.c1 : cols.length - 1;
      var grid = [], colors = [], j, i;
      for (j = r0; j <= r1; j++) {
        var row = [], crow = [];
        for (i = c0; i <= c1; i++) {
          var key = rows[j] + '|' + cols[i], c = cells[key] && Cn[cells[key]];
          row.push(c && c.text ? VT.Inner.strip(c.text) : '');
          crow.push(cc[key] || '');
        }
        grid.push(row); colors.push(crow);
      }
      return { grid: grid, colors: colors };
    }

    // What goes on the clipboard. VThink's own payload always rides in a data-vthink-clip attribute (base64) of the HTML flavour, never in
    // the plain text (another app must not get the JSON):
    //   a selection with a table = the TABLE's TSV + <table data-vthink-clip> (Excel / Word / PowerPoint paste it as a table);
    //   any other selection       = text/plain: the boxes' texts; text/html: the picture <img data-vthink-clip src="data:image/png"> once
    //                               the PNG is ready (richHtml), and until then (or if the PNG fails) <span data-vthink-clip>texts</span>.
    // + image/png (the picture of the selection, clipimage.js) for both, written a moment later through the async clipboard API.
    function withFormats(b) {
      b.text = MARK + JSON.stringify(b.payload); // VThink's own copy of the payload (memory fallback / paste)
      b.b64 = b64(new TextEncoder().encode(JSON.stringify(b.payload)));
      if (b.tableId) {
        var g = gridOfTable(b.tableId);
        b.plain = tsvOf(g.grid);
        b.html = '<meta charset="utf-8">' + tableHtml(g.grid, g.colors, 'data-vthink-clip="' + b.b64 + '"');
      } else {
        b.plain = b.labels || b.summary;
        b.html = '<meta charset="utf-8"><span data-vthink-clip="' + b.b64 + '">' + esc(b.plain).replace(/\n/g, '<br>') + '</span>';
      }
      return b;
    }
    // The HTML flavour once the picture exists: an app that prefers HTML (Word, Outlook, Teams ...) gets the picture too
    function richHtml(b, r) {
      if (b.tableId) return b.html;
      return '<meta charset="utf-8"><img src="data:image/png;base64,' + r.b64 + '" width="' + Math.round(r.w) + '" height="' + Math.round(r.h) + '" alt="' + esc(b.labels || b.summary) + '" data-vthink-clip="' + b.b64 + '">';
    }

    // Selected cells / rows / columns of a table (no boxes selected): the rectangle around them, as TSV + <table> (no VThink payload)
    function buildCells() {
      var parts = app.selectedParts(), T = VT.Table;
      if (!parts.length) return null;
      var first = T.parse(parts[0]), tid = first.tableId, n = nodes()[tid];
      if (!n) return null;
      var rows = T.uniq(n.rows), cols = T.uniq(n.cols), r0 = Infinity, r1 = -1, c0 = Infinity, c1 = -1;
      parts.forEach(function (pid) {
        var p = T.parse(pid);
        if (p.tableId !== tid) return;
        var ri = p.rowId ? rows.indexOf(p.rowId) : -1, ci = p.colId ? cols.indexOf(p.colId) : -1;
        if (p.kind === 'row') { ci = -2; } else if (p.kind === 'col') { ri = -2; }
        var rr = ri === -2 ? [0, rows.length - 1] : [ri, ri], cr = ci === -2 ? [0, cols.length - 1] : [ci, ci];
        if (rr[0] < 0 || cr[0] < 0) return;
        r0 = Math.min(r0, rr[0]); r1 = Math.max(r1, rr[1]); c0 = Math.min(c0, cr[0]); c1 = Math.max(c1, cr[1]);
      });
      if (r1 < 0 || c1 < 0) return null;
      var g = gridOfTable(tid, { r0: r0, r1: r1, c0: c0, c1: c1 });
      var summary = '表のセル ' + g.grid.length + ' 行 × ' + g.grid[0].length + ' 列';
      return { cellsOnly: true, nodes: 0, edges: 0, blobs: {}, payload: null, summary: summary, plain: tsvOf(g.grid), html: '<meta charset="utf-8">' + tableHtml(g.grid, g.colors), text: null };
    }

    function buildAny() { return app.selectedNodeIds().length ? build() : buildCells(); }

    // ---------------------------------------------------------------- copy / cut events
    function skipTarget(e, forCopy) { // typing somewhere: the browser's own copy / paste
      if (forced) return false;
      if (app.editor.isEditing()) return true;
      var t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return true;
      if (forCopy) { // copy only: page text the person selected (e.g. the share URL) is what Ctrl+C means; a leftover text selection must not block a paste
        var s = window.getSelection && window.getSelection();
        if (s && !s.isCollapsed && String(s).length) return true;
      }
      return false;
    }

    function remember(b) {
      mem = b.text ? { text: b.text, plain: b.plain, table: !!b.tableId } : null;
      copySeq++;
      embedLater(b, copySeq);
    }

    // ---------------------------------------------------------------- the picture (PNG) of the copy (clipimage.js)
    function noop() {}
    // SYNCHRONOUS: take the picture's snapshot now (a cut deletes the boxes right after)
    function takePicture(b) {
      if (!VT.ClipImage || !b || b.cellsOnly || !b.payload) return null;
      var cl = closure(), es = {};
      b.payload.edges.forEach(function (e) { es[e.id] = true; });
      try { b.snap = VT.ClipImage.snapshot(app, cl.inSet, es); } catch (err) { b.snap = null; }
      return b.snap;
    }
    function pictureInfo(r, kind) { return { kind: kind, pw: r.pw, ph: r.ph, scale: r.scale, x: r.x, y: r.y, w: r.w, h: r.h }; }
    function canWriteItems() { var cb = navigator.clipboard; return !!(cb && cb.write && window.ClipboardItem); }
    // The full copy (PNG + HTML + text) through the async clipboard API. Called inside the copy event / menu click (the user's gesture);
    // the PNG is a Promise handed to ClipboardItem, so the gesture is kept while it is drawn. A newer copy cancels it (seq).
    // onFail(): the PNG could not be made / written (the plain copy stays).
    function writeRich(b, seq, onFail) {
      if (!b.snap || !canWriteItems()) return false;
      var png = VT.ClipImage.rasterize(b.snap).then(function (r) {
        if (seq !== copySeq) throw new Error('a newer copy');
        return VT.ClipImage.blobToBase64(r.blob).then(function (s) { r.b64 = s; return r; });
      });
      png.catch(noop);
      b.png = png;
      var p;
      try {
        p = navigator.clipboard.write([new ClipboardItem({
          'image/png': png.then(function (r) { return r.blob; }),
          'text/html': png.then(function (r) { return new Blob([richHtml(b, r)], { type: 'text/html' }); }),
          'text/plain': new Blob([b.plain], { type: 'text/plain' })
        })]);
      } catch (err) { p = Promise.reject(err); }
      b.wrote = p.then(function () {
        return png.then(function (r) { if (seq === copySeq) C.lastImage = pictureInfo(r, 'copy'); });
      }, function (err) {
        if (seq !== copySeq) return;
        C.lastImage = { kind: 'copy', error: String(err && err.message || err) };
        if (onFail) onFail(err);
      });
      inflight = b.wrote;
      return true;
    }
    // A newer copy while an older copy's picture write is still on its way: that write may land AFTER this copy's own data. When it
    // has landed, put this copy back (a copy with its own picture write is put back by that write, which is issued later).
    var inflight = null;
    function guardInflight(b, seq) {
      var w = inflight;
      if (!w) return;
      w.then(function () {
        if (inflight === w) inflight = null;
        if (seq === copySeq && !b.wrote && document.hasFocus()) writeSystem(b);
      });
    }

    // Put {plain, html} on the system clipboard through the async API (text + html together), else text only (a selection without a table).
    function writeSystem(b, onFail) {
      var cb = navigator.clipboard;
      try {
        if (cb && cb.write && window.ClipboardItem) {
          cb.write([new ClipboardItem({ 'text/plain': new Blob([b.plain], { type: 'text/plain' }), 'text/html': new Blob([b.html], { type: 'text/html' }) })]).catch(onFail || function () {});
          return;
        }
        if (cb && cb.writeText) { cb.writeText(b.plain).catch(onFail || function () {}); return; }
      } catch (err) { /* fall through */ }
      if (onFail) onFail();
    }

    // Small attachments also go INTO the clipboard text (a few moments after the copy), so a paste on another PC's host brings them.
    function embedLater(b, seq) {
      var hs = Object.keys(b.blobs || {});
      if (!hs.length || !b.payload) return;
      var total = 0, att = {}, p = Promise.resolve();
      hs.forEach(function (h) {
        var info = b.blobs[h], declared = typeof info.size === 'number' ? info.size : 0;
        if (declared > EMBED_ONE) return;
        p = p.then(function () {
          if (seq !== copySeq || total + declared > EMBED_ALL) return null;
          return fetch('/blob/' + h + '?sheet=' + encodeURIComponent(app.sheet)).then(function (r) { return r.ok ? r.arrayBuffer() : null; }).then(function (buf) {
            if (!buf || buf.byteLength > EMBED_ONE || total + buf.byteLength > EMBED_ALL) return;
            total += buf.byteLength;
            att[h] = { name: info.name, mime: info.mime, size: buf.byteLength, embedded: true, encoding: 'base64', data: b64(buf) };
          }, function () { /* leave it a reference */ });
        });
      });
      p.then(function () {
        if (seq !== copySeq || !Object.keys(att).length) return;
        var nb = withFormats({ nodes: b.nodes, edges: b.edges, blobs: b.blobs, summary: b.summary, tableId: b.tableId, labels: b.labels, payload: Object.assign({}, b.payload, { attachments: att }) });
        mem = { text: nb.text, plain: nb.plain, table: !!nb.tableId }; // the same clip id: still "the same copy" for the repeat shift
        // the picture is being written too: wait for it, then write everything once more (the PNG must not be lost)
        return Promise.resolve(b.wrote).then(function () {
          if (seq !== copySeq || !document.hasFocus()) return; // not allowed now: the reference-only clipboard stays
          if (!b.png || !canWriteItems()) { writeSystem(nb); return; }
          return b.png.then(function (r) {
            if (seq !== copySeq) return;
            return navigator.clipboard.write([new ClipboardItem({
              'image/png': r.blob,
              'text/html': new Blob([richHtml(nb, r)], { type: 'text/html' }),
              'text/plain': new Blob([nb.plain], { type: 'text/plain' })
            })]);
          }, function () { if (seq === copySeq) writeSystem(nb); });
        }).catch(noop);
      });
    }

    function onCopy(e, cut) {
      copySeq++; // ANY copy / cut (even a text field's) ends a pending "embed the attachments and rewrite the clipboard"
      if (skipTarget(e, true)) return;
      var b = buildAny();
      if (!b) {
        if (!forced && !app.sel.edgeIds().length) app.toast('コピーする箱を選んでください');
        else if (!forced) app.toast('線だけはコピーできません（両端の箱もいっしょに選んでください）');
        return;
      }
      if (cut && !b.cellsOnly) {
        var why = heldReason();
        if (why) { e.preventDefault(); app.toast(why + '。切り取りはできません（コピーはできます）'); return; }
      }
      if (!e.clipboardData) return;
      takePicture(b); // now: a cut deletes the boxes below
      e.clipboardData.setData('text/plain', b.plain);
      e.clipboardData.setData('text/html', b.html);
      e.preventDefault();
      remember(b);
      guardInflight(b, copySeq);
      writeRich(b, copySeq, function () { app.toast('画像（PNG）にできなかったため、ふつうのコピーだけにしました'); }); // + the PNG, a moment later
      C.lastCopy = { nodes: b.nodes, edges: b.edges };
      if (cut && b.cellsOnly) app.toast(b.summary + 'をコピーしました（セルは切り取らずに残します）');
      else if (cut) {
        app.history.mark();
        app.deleteSelection();
        app.toast(b.summary + 'を切り取りました（Ctrl+Z で戻せます）');
      } else app.toast(b.summary + 'をコピーしました');
    }
    window.addEventListener('copy', function (e) { onCopy(e, false); }, true);
    window.addEventListener('cut', function (e) { onCopy(e, true); }, true);

    // Menu commands: through the same handler (execCommand fires the copy / cut event), else straight to the clipboard API.
    function viaCommand(cmd) {
      var fired = false, probe = function () { fired = true; };
      window.addEventListener(cmd, probe, true);
      forced = true;
      var ok = false;
      try { ok = document.execCommand(cmd); } catch (err) { ok = false; }
      forced = false;
      window.removeEventListener(cmd, probe, true);
      return ok && fired;
    }
    C.copy = function () {
      app.editor.commit();
      if (viaCommand('copy')) return true;
      var b = buildAny();
      if (!b) { app.toast('コピーする箱を選んでください'); return false; }
      takePicture(b);
      remember(b);
      var denied = function () { app.toast('ブラウザが許可していないため、この画面の中だけにコピーしました'); };
      guardInflight(b, copySeq);
      if (!writeRich(b, copySeq, function () { writeSystem(b, denied); })) writeSystem(b, denied);
      app.toast(b.summary + 'をコピーしました');
      return true;
    };
    C.cut = function () {
      app.editor.commit();
      var why = heldReason();
      if (why) { app.toast(why + '。切り取りはできません（コピーはできます）'); return false; }
      if (viaCommand('cut')) return true;
      var b = buildAny();
      if (!b) { app.toast('切り取る箱を選んでください'); return false; }
      takePicture(b);
      remember(b);
      guardInflight(b, copySeq);
      if (!writeRich(b, copySeq, function () { writeSystem(b); })) writeSystem(b);
      if (b.cellsOnly) { app.toast(b.summary + 'をコピーしました（セルは切り取らずに残します）'); return true; }
      app.history.mark();
      app.deleteSelection();
      app.toast(b.summary + 'を切り取りました（Ctrl+Z で戻せます）');
      return true;
    };

    // ---------------------------------------------------------------- paste
    window.addEventListener('paste', function (e) {
      if (skipTarget(e, false)) return;
      var cd = e.clipboardData;
      if (!cd) return;
      var text = cd.getData('text/plain') || '';
      var files = (cd.files && cd.files.length) || 0, i;
      if (!files && cd.items) for (i = 0; i < cd.items.length; i++) if (cd.items[i].kind === 'file') files++;
      var html = cd.getData('text/html') || '', attr = null, rows = null;
      if (text.indexOf(MARK) === 0) {
        e.preventDefault(); e.stopImmediatePropagation();
        C.paste(text, pointer);
      } else if ((attr = payloadAttr(html))) { // a copy that holds a table: TSV / <table> for Excel, VThink's own payload in the table's data attribute
        var raw = null;
        try { raw = new TextDecoder().decode(unb64(attr)); } catch (err) { raw = null; }
        if (raw) { e.preventDefault(); e.stopImmediatePropagation(); C.paste(MARK + raw, pointer); }
      } else if ((rows = parseHtmlTable(html, text))) { // from Excel / a page: the HTML table keeps merged cells and line breaks inside cells
        e.preventDefault(); e.stopImmediatePropagation();
        if (rows.grid) C.pasteRows(rows, pointer);
        else A.addText(rowsText(rows, text), pointer); // one cell / one column / ragged: text (a URL -> a link node); Excel's picture of the cells is NOT pasted
      } else if (text && mem && mem.table && mem.plain === text) { // the browser dropped the HTML flavour: it is still our own table copy (its TSV; the picture may ride along as a file)
        e.preventDefault(); e.stopImmediatePropagation();
        C.paste(mem.text, pointer);
      } else if (!text && !files && mem) { // the clipboard gave us nothing: this tab's own last copy
        e.preventDefault(); e.stopImmediatePropagation();
        C.paste(mem.text, pointer);
      }
    }, true);

    // 'where': a client point {x, y} or null (= the centre of the view). Returns a Promise of the new root ids ([] if nothing was pasted).
    C.paste = function (text, where) {
      var meta, parsed;
      try {
        var raw = text.slice(MARK.length);
        meta = JSON.parse(raw).clip;
        parsed = VT.SaveLoad.parse(raw);
      } catch (err) {
        app.toast('貼り付けられません: ' + (err && err.userMessage ? err.userMessage : 'クリップボードの内容を読めませんでした'));
        return Promise.resolve([]);
      }
      var fin = function (v) { return typeof v === 'number' && isFinite(v); };
      var sane = meta && meta.box && fin(meta.box.x) && fin(meta.box.y) && meta.roots && typeof meta.roots === 'object' &&
        Object.keys(meta.roots).every(function (k) { var r = meta.roots[k]; return r && fin(r.x) && fin(r.y) && fin(r.w) && fin(r.h); }); // text from outside: no NaN into the shared document
      if (!sane || !parsed.file.nodes.length) { app.toast('貼り付けられるものがありません'); return Promise.resolve([]); }
      // the spot is fixed NOW (the pointer may move while attachments travel)
      var wp = A.clientToWorld(where), k = app.camera.k || 1, key = typeof meta.id === 'string' ? meta.id : strHash(text.length > 400 ? text.slice(0, 200) + text.slice(-200) : text); // one copy = one id (a repeat of it is shifted)
      var at = { x: wp.x, y: wp.y }, n = 0;
      var tol = 4 / k;
      if (last && last.key === key && Math.abs(last.x - wp.x) <= tol && Math.abs(last.y - wp.y) <= tol) {
        n = last.n + 1;
        at = { x: last.x + n * SHIFT_PX / k, y: last.y + n * SHIFT_PX / k };
        last = { key: key, x: last.x, y: last.y, n: n };
      } else last = { key: key, x: wp.x, y: wp.y, n: 0 };
      return transferBlobs(meta, parsed.file).then(function (res) {
        var ids = apply(parsed.file, meta, at);
        var bits = [];
        if (res.failed) bits.push('添付 ' + res.failed + ' 件はこのシートに送れませんでした');
        app.toast(parsed.file.nodes.length + ' 個' + (parsed.file.edges.length ? '・線 ' + parsed.file.edges.length + ' 本' : '') + 'を貼り付けました' + (bits.length ? '（' + bits.join('・') + '）' : '') + '（Ctrl+Z で取り消せます）');
        return ids;
      });
    };

    // A table made of rows of strings (from an HTML <table>), its top-left at the pointer. (A tab-separated text without HTML goes to attachments.js.)
    C.pasteRows = function (rows, where) {
      var wp = A.clientToWorld(where), nc = 0;
      rows.forEach(function (r) { nc = Math.max(nc, r.length); });
      app.editor.commit();
      var id = app.createTable(rows.length, nc, { x: wp.x, y: wp.y }, rows); // marks the undo step, selects the table
      app.toast(rows.length + '行 × ' + nc + '列の表を作りました');
      return id;
    };

    function blobHashes(f) {
      var h = {};
      var ih;
      f.contents.forEach(function (c) { if (typeof c.hash === 'string' && HASH_RE.test(c.hash)) h[c.hash] = 1; if ((ih = VT.SaveLoad.iconHash(c.icon))) h[ih] = 1; });
      f.nodes.forEach(function (nn) { if ((ih = VT.SaveLoad.iconHash(nn.icon))) h[ih] = 1; });
      return Object.keys(h);
    }

    // Another sheet / another host: the attachments' bytes go to THIS sheet's blob store first (content addressed: re-sending is harmless).
    function transferBlobs(meta, f) {
      var res = { failed: 0 };
      var hs = blobHashes(f);
      if (!hs.length || (meta.sheet === app.sheet && meta.origin === location.origin)) return Promise.resolve(res);
      var p = Promise.resolve();
      hs.forEach(function (h) {
        p = p.then(function () {
          var emb = f.attachments && f.attachments[h] && f.attachments[h].data, get;
          if (emb) { try { get = Promise.resolve(unb64(emb)); } catch (e1) { get = Promise.resolve(null); } }
          else if (meta.origin === location.origin && typeof meta.sheet === 'string') {
            get = fetch('/blob/' + h + '?sheet=' + encodeURIComponent(meta.sheet)).then(function (r) { return r.ok ? r.arrayBuffer() : null; }).then(function (b) { return b ? new Uint8Array(b) : null; }, function () { return null; });
          } else get = Promise.resolve(null);
          return get.then(function (bytes) {
            if (!bytes) { res.failed++; return null; }
            return fetch('/blob?sheet=' + encodeURIComponent(app.sheet), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes })
              .then(function (r) { return r.ok ? r.json() : null; })
              .then(function (j) { if (!j || j.hash !== h) res.failed++; }, function () { res.failed++; });
          });
        });
      });
      return p.then(function () { return res; });
    }

    // Replace every string that is an old node id (a part id "<table>#..." too) inside a plain value; free text keys are left alone.
    function remapDeep(v, map, key) {
      if (typeof v === 'string') {
        if (TEXT_KEYS[key]) return v;
        if (map[v] !== undefined) return map[v];
        var h = v.indexOf('#');
        if (h > 0 && map[v.slice(0, h)] !== undefined) return map[v.slice(0, h)] + v.slice(h);
        return v;
      }
      if (Array.isArray(v)) return v.map(function (x) { return remapDeep(x, map, key); });
      if (v && typeof v === 'object') { var o = {}; Object.keys(v).forEach(function (kk) { o[kk] = remapDeep(v[kk], map, kk); }); return o; }
      return v;
    }

    // A copy of content `c` with new inner-node ids ({@id}..{/@id}); marks[oldId] = newId is filled for the lines that end on those ranges.
    var MARK_RE = /\{(\/?)@([a-z0-9]{3,12})\}/g;
    function copyContent(c, marks) {
      var o = clone(c), all = '';
      Object.keys(o).forEach(function (k) { if (typeof o[k] === 'string') all += o[k]; });
      Object.keys(o).forEach(function (k) {
        if (k === 'id' || typeof o[k] !== 'string' || o[k].indexOf('{') < 0) return;
        o[k] = o[k].replace(MARK_RE, function (m, slash, id) {
          if (!marks[id]) { marks[id] = VT.Inner.newId(all); all += marks[id]; }
          return '{' + slash + '@' + marks[id] + '}';
        });
      });
      return o;
    }

    // Where a pasted top-level box goes: the group under its centre (the drag rule), else the top level.
    function parentFor(rect) {
      var N = nodes(), gid = app.groupAt({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }, null, rect);
      if (gid === 'root' || !N[gid]) return 'root';
      if (G.isLive(N[gid]) || G.ancestors(N, gid).some(function (a) { return G.isLive(N[a]); })) return 'root';
      if (app.presence.lockedByOther(gid)) return 'root';
      return gid;
    }

    // Write the copies. ONE Yjs transaction = ONE Ctrl+Z step. Returns the new top-level box ids.
    function apply(f, meta, at) {
      var ydoc = app.ydoc, YN = ydoc.getMap('nodes'), YC = ydoc.getMap('contents'), YE = ydoc.getMap('edges');
      var dx = Math.round(at.x - meta.box.x), dy = Math.round(at.y - meta.box.y);
      var map = {}, cById = {}, inSet = {}, nodeMarks = {}, newContents = [], newNodes = [], newEdges = [], newRoots = [];
      var nById = {};
      f.contents.forEach(function (c) { cById[c.id] = c; });
      f.nodes.forEach(function (nn) { nById[nn.id] = nn; });
      // is a live layout (mind map / tree / grid) of the copied set above this box? then its stored x / y are the layout's input and move with the group
      function liveAbove(nn) {
        for (var p = nById[nn.parentId], guard = 0; p && guard < 50; p = nById[p.parentId], guard++) {
          if (p.layout && p.layout.active && p.layout.active !== 'free') return true;
        }
        return false;
      }
      f.nodes.forEach(function (nn) { inSet[nn.id] = true; map[nn.id] = VT.newId(nn.type === 'group' ? 'g' : 'n'); });
      f.nodes.forEach(function (nn) {
        var o = remapDeep(nn, map, ''), marks = nodeMarks[nn.id] = {};
        o.id = map[nn.id];
        // each box gets its OWN content (a copy of an avatar is an independent box, not another view of the same text)
        var base = cById[nn.contentId] || { id: nn.contentId, text: '' };
        var nc = copyContent(base, marks); nc.id = VT.newId('c'); o.contentId = nc.id; newContents.push(nc);
        if (o.cells && typeof o.cells === 'object') {
          Object.keys(o.cells).forEach(function (ck) {
            var cc = cById[nn.cells[ck]];
            if (!cc) { delete o.cells[ck]; return; }
            var cn = copyContent(cc, {}); cn.id = VT.newId('c'); o.cells[ck] = cn.id; newContents.push(cn);
          });
        }
        var rootInfo = meta.roots[nn.id];
        if (rootInfo) { // a top-level box: placed from where it is DRAWN
          o.x = Math.round(rootInfo.x + dx); o.y = Math.round(rootInfo.y + dy);
          o.parentId = parentFor({ x: o.x, y: o.y, w: rootInfo.w, h: rootInfo.h, type: rootInfo.type, fixed: rootInfo.fixed });
          newRoots.push(o.id);
        } else {
          var dr = meta.draw && meta.draw[nn.id]; // else: a box inside a live layout OUTSIDE the copy is drawn away from its stored x / y -> use where it is drawn
          if (dr && typeof dr.x === 'number' && isFinite(dr.x) && typeof dr.y === 'number' && isFinite(dr.y) && !liveAbove(nn)) { o.x = Math.round(dr.x + dx); o.y = Math.round(dr.y + dy); }
          else { o.x = nn.x + dx; o.y = nn.y + dy; }
          o.parentId = inSet[nn.parentId] ? map[nn.parentId] : 'root';
        }
        newNodes.push(o);
      });
      f.edges.forEach(function (e) {
        var o = remapDeep(e, map, '');
        o.id = VT.newId('e');
        ['from', 'to'].forEach(function (side) {
          var end = e[side], base = end && VT.Table.baseId(end.nodeId), mk = nodeMarks[base];
          if (o[side] && end && end.anchorId) o[side].anchorId = (mk && mk[end.anchorId]) || null;
          if (o[side] && !o[side].anchorId) delete o[side].anchorId;
        });
        if (Array.isArray(o.waypoints)) o.waypoints = o.waypoints.map(function (p) { return p && typeof p.x === 'number' ? Object.assign({}, p, { x: p.x + dx, y: p.y + dy }) : p; });
        newEdges.push(o);
      });
      app.editor.commit();
      app.history.mark();
      ydoc.transact(function () {
        var snap = VT.CellSync && newEdges.length ? VT.CellSync.snapshot(app.model) : null;
        newContents.forEach(function (c) { YC.set(c.id, toYEntity(c)); });
        newNodes.forEach(function (nn) { YN.set(nn.id, toYEntity(nn)); });
        newEdges.forEach(function (e) { YE.set(e.id, toYEntity(e)); });
        if (snap) VT.CellSync.reconcile(app.model, snap); // a pasted line between a cell and a node syncs again (cellsync.js)
      }, VT.LOCAL);
      app.history.mark();
      app.sel.clear();
      newRoots.forEach(function (id) { app.sel.add('node', id); });
      app.requestRender();
      C.lastPaste = { roots: newRoots, nodes: newNodes.length, edges: newEdges.length, dx: dx, dy: dy };
      return newRoots;
    }

    // ---------------------------------------------------------------- the right-click menus
    // 貼り付け from a menu: the system clipboard cannot be read without the browser's permission, so ask for the text; VThink boxes
    // paste here (cp = the right-click position); anything else goes to the old path (`legacy`: pictures, tab-separated text, text).
    C.menuPaste = function (cp, legacy) {
      var cb = navigator.clipboard;
      function fromMemory(why) {
        if (mem) { app.toast(why); C.paste(mem.text, cp); return true; }
        return false;
      }
      if (!cb || !cb.readText) { if (!fromMemory('ブラウザが許可していないため、この画面でコピーしたものを貼り付けました')) legacy(); return; }
      cb.readText().then(function (t) {
        if (t && t.indexOf(MARK) === 0) C.paste(t, cp);
        else if (t && mem && mem.table && mem.plain === t) C.paste(mem.text, cp); // our own table copy (the TSV): paste the whole thing back
        else if (cb.read) { // the HTML flavour: VThink's payload in the <table>, or an Excel table
          // the HTML of the clipboard; a read that crosses a rewrite (the copy's PNG / embedded attachments land a moment later) is tried again
          var readHtml = function (tries) {
            return cb.read().then(function (items) {
              var html = '', jobs = items.map(function (it) { return it.types.indexOf('text/html') >= 0 ? it.getType('text/html').then(function (bl) { return bl.text(); }).then(function (h) { html += h; }) : null; });
              return Promise.all(jobs).then(function () { return html; });
            }).catch(function (err) {
              if (tries > 0 && err && err.name === 'InvalidStateError') return new Promise(function (res) { setTimeout(res, 250); }).then(function () { return readHtml(tries - 1); });
              throw err;
            });
          };
          readHtml(4).then(function (html) {
            return Promise.resolve().then(function () {
              var attr = payloadAttr(html), rows = null, raw = null;
              if (attr) { try { raw = new TextDecoder().decode(unb64(attr)); } catch (err) { raw = null; } }
              if (raw) C.paste(MARK + raw, cp);
              else if ((rows = parseHtmlTable(html, t))) { if (rows.grid) C.pasteRows(rows, cp); else A.addText(rowsText(rows, t), cp); }
              else legacy();
            });
          }, function () { legacy(); }).catch(function () { legacy(); });
        } else legacy(); // a picture / tab-separated text / plain text: the old path
      }, function () {
        if (!fromMemory('ブラウザが許可していないため、この画面でコピーしたものを貼り付けました')) legacy();
      });
    };

    // コピー / 切り取り / 貼り付け go in before 削除 (the item key 'delete') of every box / group / line menu
    C.decorate = function (items, cp) {
      var at = -1, i;
      for (i = 0; i < items.length; i++) if (items[i] && items[i].key === 'delete') at = i;
      if (at < 0) return items;
      var cl = closure(), why = cl.order.length ? null : '箱を選んでください（線だけはコピーできません）', held = why ? why : heldReason();
      var add = [
        { key: 'clip-copy', label: 'コピー', shortcut: 'Ctrl+C', disabled: !!why, reason: why, action: function () { C.copy(); } },
        { key: 'clip-image', label: '画像としてコピー（PNG）', disabled: !!why, reason: why, action: function () { C.copyImage(); } },
        { key: 'clip-cut', label: '切り取り', shortcut: 'Ctrl+X', disabled: !!held, reason: held, action: function () { C.cut(); } },
        { key: 'clip-paste', label: '貼り付け', shortcut: 'Ctrl+V', action: function () { C.menuPaste(cp, function () { app.toast('貼り付けるものがありません（箱をコピーするか、ブラウザの許可を確かめてください）'); }); } },
        { separator: true }
      ];
      items.splice.apply(items, [at, 0].concat(add));
      return items;
    };

    // 画像としてコピー（PNG）: ONLY the picture of the selection (image/png; every app pastes it as a picture, a table too).
    // Pasting it back into VThink gives a picture attachment, not the boxes.
    C.copyImage = function () {
      app.editor.commit();
      var b = closure().order.length ? build() : null;
      if (!b) { app.toast('画像にする箱を選んでください'); return false; }
      if (!canWriteItems()) { app.toast('このブラウザでは画像をコピーできません'); return false; }
      if (!takePicture(b)) { app.toast('画像にできるものがありません'); return false; }
      copySeq++; // ends a pending "embed the attachments and rewrite the clipboard" of an earlier copy
      var seq = copySeq, png = VT.ClipImage.rasterize(b.snap), p;
      png.catch(noop);
      try { p = navigator.clipboard.write([new ClipboardItem({ 'image/png': png.then(function (r) { return r.blob; }) })]); } catch (err) { p = Promise.reject(err); }
      app.toast('画像を作っています…');
      p.then(function () {
        return png.then(function (r) {
          if (seq === copySeq) C.lastImage = pictureInfo(r, 'image');
          app.toast('画像（PNG ' + r.pw + '×' + r.ph + ' px）をコピーしました。ほかのアプリに貼り付けられます');
        });
      }, function (err) {
        if (seq === copySeq) C.lastImage = { kind: 'image', error: String(err && err.message || err) };
        app.toast('画像（PNG）をコピーできませんでした');
      });
      return true;
    };

    C.MARK = MARK;
    C.build = build;
    C.pointer = function () { return pointer; };
    return C;
  }

  return { MARK: MARK, install: install };
})();

if (VT.app) VT.clipboard = VT.app.clipboard = VT.Clipboard.install(VT.app);
