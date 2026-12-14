// Inner nodes, the screen side (S7; the data / geometry side is inner.js).
//
//   make    While a box / memo / document / class is being edited, select some of its text: a small button 「内部ノードにする」 appears
//           under the editor. It wraps the selection in an invisible marker pair (the text and its layout do not change).
//   see     A marked range is drawn as a soft blue highlight with an underline OVER the unchanged text. A selected node shows a round
//           handle at both ends of each range; dragging from one pulls a line that starts on that range.
//   connect Drop a line (a new one, or an end handle of an existing one) onto a range: the end attaches to that text position. The line
//           meets the node border at the text row; inside the node a short dashed leader runs on to the text (the line itself is drawn
//           under the boxes). It follows moves, resizes and text edits (the ranges are measured again from the text).
//   undo    Right click on a range -> 内部ノード化を解除 (the text stays, lines on it go back to the node body).
var VT = window.VT || (window.VT = {});

VT.InnerUI = (function () {
  var I = VT.Inner;
  VT.injectCss('s7-inner-css',
    '.inner-layer .inner-hl{fill:rgba(43,125,233,.14);stroke:none;cursor:inherit}' +
    '.inner-layer .inner-hl.drop{fill:rgba(229,72,77,.28)}' +
    '.inner-layer .inner-ul{stroke:#2b7de9;stroke-width:1.6;fill:none;pointer-events:none}' +
    '.inner-layer .inner-hl.drop+.inner-ul{stroke:#e5484d}' +
    '.inner-layer .inner-leader{stroke:#555;stroke-width:1.4;stroke-dasharray:3 2;fill:none;pointer-events:none}' +
    '.inner-layer .inner-dot{fill:#2b7de9;stroke:#fff;stroke-width:1;pointer-events:none}' +
    '.inner-handle{fill:#fff;stroke:#2b7de9;stroke-width:1.6;cursor:crosshair}' +
    '.inner-handle:hover{fill:#2b7de9}' +
    '.node.editing .inner-layer{display:none}' +
    '.inner-pop{position:fixed;z-index:61;padding:3px;background:#fff;border:1px solid #c9d0da;border-radius:6px;box-shadow:0 2px 8px rgba(0,0,0,.18);font:13px "Segoe UI","Yu Gothic UI",sans-serif;user-select:none}' +
    '.inner-pop button{height:26px;border:1px solid #2b7de9;background:#eaf2fe;color:#174ea6;border-radius:4px;cursor:pointer;padding:0 10px;font:inherit}' +
    '.inner-pop button:hover{background:#d7e7fd}');

  // kinds that draw their own text face (icon label, chevron band) or have none (junction): no inner nodes there
  ['icon', 'chevron', 'junction'].forEach(function (k) { if (VT.Kinds.specs[k]) VT.Kinds.extend(k, { innerRects: null }); });

  // ---------- drawing: a node decorator (kinds.js H0) ----------
  function ownedByOther(ui, id) { var lk = ui.locks && ui.locks[id]; return !!(lk && lk.clientID !== ui.me); }

  function decorate(view, g, n, model, ui, cam) {
    var r = I.rects(model, n), layer = g._inner, ids = r ? Object.keys(r) : [];
    if (!ids.length) {
      if (layer && layer.style.display !== 'none') { while (layer.firstChild) layer.removeChild(layer.firstChild); g._innerKey = ''; layer.style.display = 'none'; }
      return;
    }
    if (!layer) {
      layer = g._inner = view.el('g', { 'class': 'inner-layer' }, g);
      g._innerKey = '';
    }
    layer.style.display = '';
    var sel = !!ui.selection.nodes[n.id] && ui.editingId !== n.id && !ownedByOther(ui, n.id), drop = ui.dropTargetId === n.id ? ui.dropInnerId : null;
    var leaders = [], seen = {};
    I.endsOf(model, n.id).forEach(function (en) {
      var other = model.endBox(en.edge[en.end === 'from' ? 'to' : 'from'].nodeId), at = I.attach(model, n, en.id, other);
      if (!at) return;
      var k = en.id + at.anchor;
      if (seen[k]) return;
      seen[k] = true;
      leaders.push({ id: en.id, side: at.anchor, t: at.t, color: VT.EdgeKinds.attr(en.edge, 'color') || '' });
    });
    var key = [JSON.stringify(r), JSON.stringify(leaders), sel, drop, Math.round(cam.k * 1000), n.w, n.h].join('|');
    if (g._innerKey !== key) {
      g._innerKey = key;
      while (layer.firstChild) layer.removeChild(layer.firstChild);
      ids.forEach(function (id) {
        var list = r[id];
        list.forEach(function (q) {
          var hl = view.el('rect', { 'class': 'inner-hl' + (drop === id ? ' drop' : ''), 'data-node-id': n.id, 'data-inner-id': id, x: q.x - 1, y: q.y + 1, width: q.w + 2, height: Math.max(1, q.h - 2), rx: 2, ry: 2 }, layer);
          view.el('title', null, hl).textContent = '内部ノード（ここへ線をつなげる／右クリックで解除）';
          view.el('line', { 'class': 'inner-ul', x1: q.x, y1: q.y + q.h - 1.5, x2: q.x + q.w, y2: q.y + q.h - 1.5 }, layer);
        });
        if (sel) {
          var a = list[0], z = list[list.length - 1], hr = 4 / cam.k; // on the ends of the underline, so the letters stay readable
          [[a.x, a.y + a.h - 1.5], [z.x + z.w, z.y + z.h - 1.5]].forEach(function (pt, i) {
            var c = view.el('circle', { 'class': 'inner-handle', 'data-node-id': n.id, 'data-inner-id': id, 'data-end': i ? 'r' : 'l', cx: pt[0], cy: pt[1], r: hr }, layer);
            c.setAttribute('stroke-width', 1.6 / cam.k);
            view.el('title', null, c).textContent = 'ここからドラッグして線を引く';
          });
        }
      });
      leaders.forEach(function (ld) {
        var q = r[ld.id][0], x0 = ld.side === 'w' ? 0 : n.w, x1 = ld.side === 'w' ? q.x : q.x + q.w, y = Math.max(0, Math.min(n.h, ld.t * n.h)), yt = q.y + q.h / 2;
        var l = view.el('polyline', { 'class': 'inner-leader', points: x0 + ',' + y + ' ' + x1 + ',' + yt }, layer);
        if (ld.color) l.style.stroke = ld.color;
        view.el('circle', { 'class': 'inner-dot', cx: x1, cy: yt, r: 2.6 }, layer);
      });
    }
    // above the face, below the badge / corner handles / avatar mark
    var ref = g._badge && g._badge.parentNode === g ? g._badge : (g._rz && g._rz.parentNode === g ? g._rz : g._mark);
    if (layer.nextSibling !== ref) g.insertBefore(layer, ref);
  }
  VT.Kinds.addDecorator(function (view, g, n, model, ui, cam) {
    if (VT.Kinds.get(n).innerRects) decorate(view, g, n, model, ui, cam);
    else if (g._inner && g._inner.style.display !== 'none') { while (g._inner.firstChild) g._inner.removeChild(g._inner.firstChild); g._innerKey = ''; g._inner.style.display = 'none'; }
  });

  // ---------- making: the button under the editor ----------
  var pop = null, boundTa = null;
  // which button to offer: 'sel' (some text is selected), 'line' (a class list, caret on a non-empty line), or null
  function popFor(editor) {
    var ta = editor.ta;
    if (editor.nodeId && !editor.edgeId && ta.style.display !== 'none') {
      var n = editor.app.model.node(editor.nodeId);
      if (!n || !I.can(n)) return null;
      if (ta.selectionStart !== ta.selectionEnd) return ta.value.slice(ta.selectionStart, ta.selectionEnd).trim() ? 'sel' : null;
      if (VT.Kinds.get(n).name === 'class' && editor.field !== 'text') {
        var v = ta.value, p = ta.selectionStart, ls = v.lastIndexOf('\n', p - 1) + 1, le = v.indexOf('\n', ls);
        if (v.slice(ls, le < 0 ? v.length : le).trim()) return 'line';
      }
    }
    return null;
  }
  function build() {
    pop = document.createElement('div');
    pop.className = 'inner-pop'; pop.id = 'inner-pop'; pop.style.display = 'none';
    var b = document.createElement('button');
    b.type = 'button'; b.id = 'inner-make'; b.textContent = '内部ノードにする';
    b.title = '選んだ文字を内部ノードにする（文字の並びはそのまま。そこへ線をつなげる）';
    pop.appendChild(b);
    var bl = document.createElement('button'); // a class's list: one line = one item = the natural unit
    bl.type = 'button'; bl.id = 'inner-make-line'; bl.textContent = 'この行を内部ノードにする';
    bl.title = '今の行（プロパティ／操作の 1 項目）全体を内部ノードにする';
    pop.appendChild(bl);
    pop.addEventListener('mousedown', function (e) { e.preventDefault(); e.stopPropagation(); }); // keep the editor's focus and selection
    pop.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    b.addEventListener('click', function (e) { e.preventDefault(); make(VT.app.editor); });
    bl.addEventListener('click', function (e) { e.preventDefault(); make(VT.app.editor, true); });
    document.body.appendChild(pop);
  }
  function sync(editor) {
    if (!pop) build();
    if (boundTa !== editor.ta) {
      boundTa = editor.ta;
      ['select', 'keyup', 'mouseup', 'focus'].forEach(function (ev) { boundTa.addEventListener(ev, function () { sync(VT.app.editor); }); });
      document.addEventListener('selectionchange', function () { if (VT.app && VT.app.editor.nodeId) sync(VT.app.editor); });
    }
    var mode = popFor(editor);
    if (!mode) { pop.style.display = 'none'; return; }
    pop.firstChild.style.display = mode === 'sel' ? '' : 'none';
    pop.lastChild.style.display = mode === 'line' ? '' : 'none';
    var r = editor.ta.getBoundingClientRect();
    pop.style.display = 'block';
    pop.style.left = Math.max(4, r.left) + 'px';
    pop.style.top = (r.bottom + 6) + 'px';
  }

  // wrap the editor's selection in a marker pair (one input event = the normal typing path: synced, one undo step)
  function make(editor, whole) {
    var ta = editor.ta, v = ta.value, s = ta.selectionStart, e = ta.selectionEnd, n = editor.app.model.node(editor.nodeId);
    if (!n || !I.can(n)) return;
    if (whole && s === e) { s = v.lastIndexOf('\n', s - 1) + 1; e = v.indexOf('\n', s); if (e < 0) e = v.length; } // the caret's line
    while (s < e && /\s/.test(v.charAt(s))) s++;
    while (e > s && /\s/.test(v.charAt(e - 1))) e--;
    if (VT.Kinds.get(n).name === 'doc') { // a Markdown block prefix (# - 1. >) stays outside the range
      var ls = v.lastIndexOf('\n', s - 1) + 1, m = /^[ \t]*(?:(?:#{1,6}|[-*+]|\d+[.)]|>)[ \t]+)+/.exec(v.slice(ls));
      if (m && ls + m[0].length > s) s = ls + m[0].length;
    }
    if (s >= e) { editor.app.toast('文字を選んでください'); return; }
    var c = editor.app.model.doc.contents[n.contentId] || {}, all = '';
    I.fieldsOf(n).forEach(function (f) { all += '\n' + (f === editor.field ? v : (c[f] || '')); });
    var id = I.newId(all), open = '{@' + id + '}', close = '{/@' + id + '}';
    if (editor.app.history) editor.app.history.mark();
    ta.focus();
    ta.setRangeText(close, e, e, 'end');
    ta.setRangeText(open, s, s, 'end');
    ta.setSelectionRange(s + open.length, e + open.length);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    editor.app.toast('内部ノードにしました（確定すると、ハイライトへ線をつなげます）');
    sync(editor);
  }

  // ---------- undoing: the right-click menu of a range ----------
  // the text without the markers of range `id`, lines on it back on the node body, all in one undo step
  function unlink(app, nid, id) {
    var n = app.model.node(nid);
    if (!n || app.deniedByLock(nid)) return;
    var c = app.model.doc.contents[n.contentId] || {}, ops = [];
    I.fieldsOf(n).forEach(function (f) {
      var v = c[f];
      if (v == null || String(v).indexOf('{@' + id + '}') < 0) return;
      var nv = I.unwrap(v, id);
      ops.push(f === 'text' ? { type: 'setText', contentId: n.contentId, text: nv } : { type: 'updateContent', id: n.contentId, patch: (function () { var p = {}; p[f] = nv; return p; })() });
    });
    var E = app.model.doc.edges;
    for (var eid in E) {
      ['from', 'to'].forEach(function (end) {
        var en = E[eid][end];
        if (en && en.nodeId === nid && en.anchorId === id) { var p = {}; p[end] = { nodeId: nid, anchor: 'auto' }; ops.push({ type: 'updateEdge', id: eid, patch: p }); }
      });
    }
    if (!ops.length) return;
    app.history.mark();
    app.model.apply({ type: 'batch', ops: ops });
    app.toast('内部ノード化を解除しました（文字はそのまま・線は箱につなぎ直しました）');
  }
  function menuItems(app, h, items) {
    return [{ key: 'inner-unlink', label: '内部ノード化を解除', action: function () { unlink(app, h.nodeId, h.innerId); } }, { separator: true }].concat(items);
  }

  return { sync: sync, make: make, unlink: unlink, menuItems: menuItems, decorate: decorate };
})();
