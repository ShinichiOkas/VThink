// Shapes (S7 marks): a straight LINE and a POLYGON / POLYLINE as nodes, so that notes and marks can be drawn on a diagram
// (above all on a picture, see imagegroup.js) and lines (edges) can be attached to them.
//
//   line      kind 'line'     one segment: two end handles (drag = reshape), width / colour / dash / arrowheads.
//   polygon   kind 'polygon'  any number of vertices (closed = filled shape, node attr `open: true` = an open polyline):
//                             vertex handles, "+" handles on the sides (drag = a new vertex), fill / line / opacity.
//
// Data (node attributes next to the usual type / parentId / contentId / x / y / w / h):
//   pts   [[x, y], ...]   the vertices in the node's DESIGN space (origin = the node's x / y), plain numbers
//   pw ph the design size the pts were made for. A vertex is drawn at (x + px * w / pw, y + py * h / ph), so resizing the
//         node box (VT.Resize of a polygon, or the follow-on-resize of an image group) scales the shape by itself and
//         moving the node moves it; w / h are always >= 1 (a horizontal line has h = 1) because loading repairs w / h <= 0
//   Style (existing node attributes, missing = the kind's default): bcolor = the line colour, bwidth = the line width (default 3),
//         bstyle = solid / dashed / dotted, bg = the fill of a polygon ('transparent' = none), fillop = fill density,
//         opacity = of the whole shape, arrow = 'end' | 'start' | 'both' (line / open polyline).
//
// Lines (edges) attach to the OUTLINE: kind hook `edgeAnchor(n, towardPoint)` = the point of the outline nearest to the other
// end (VT.Geo.endPoint / refPoint read it); a mark has no n/e/s/w midpoint anchors (kind flag `noAnchors`).
// Drawing tools and the handle dragging are in shapetools.js; the selected shape's handles live in the overlay layer
// '#layer-shape-pts' (drawn by VT.Shapes.renderHandles, called by view.js).
var VT = window.VT || (window.VT = {});

VT.Shapes = (function () {
  var K = VT.Kinds, S = {};
  S.DEF_COLOR = '#e5484d';
  S.DEF_WIDTH = 3;
  S.DEF_FILLOP = 0.18;
  S.MIN_SEG = 4; // world units: two vertices closer than this are one

  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  // the vertices of a node in design space ([[x, y]]), numbers only
  S.design = function (n) {
    var a = n && n.pts, out = [];
    if (Array.isArray(a)) for (var i = 0; i < a.length; i++) { var p = a[i]; if (Array.isArray(p) && isNum(p[0]) && isNum(p[1])) out.push([p[0], p[1]]); }
    return out;
  };
  // the vertices in world coordinates (the node's drawn x / y / w / h). Damaged data (no pts) = a diagonal.
  S.world = function (n) {
    var d = S.design(n), pw = n.pw > 0 ? n.pw : (n.w > 0 ? n.w : 1), ph = n.ph > 0 ? n.ph : (n.h > 0 ? n.h : 1);
    if (d.length < 2) d = [[0, 0], [pw, ph]];
    var kx = n.w / pw, ky = n.h / ph;
    return d.map(function (p) { return { x: n.x + p[0] * kx, y: n.y + p[1] * ky }; });
  };
  S.isClosed = function (n) { return VT.Kinds.get(n).name === 'polygon' && !n.open; };

  // The node patch that stores world vertices wp = [{x, y}]: the box = their bounding box (>= 1 each way), pts relative to it.
  S.patchFor = function (wp) {
    var x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    wp.forEach(function (p) { x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y); });
    var w = Math.max(1, Math.round((x2 - x1) * 100) / 100), h = Math.max(1, Math.round((y2 - y1) * 100) / 100);
    x1 = Math.round(x1 * 100) / 100; y1 = Math.round(y1 * 100) / 100;
    return { x: x1, y: y1, w: w, h: h, pw: w, ph: h, pts: wp.map(function (p) { return [Math.round((p.x - x1) * 100) / 100, Math.round((p.y - y1) * 100) / 100]; }) };
  };

  // ---------- geometry ----------
  // nearest point of segment a-b to p: {x, y, d (distance), t (0..1 along)}
  S.nearestOnSeg = function (p, a, b) {
    var dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy, t = l2 < 1e-12 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
    t = Math.max(0, Math.min(1, t));
    var x = a.x + dx * t, y = a.y + dy * t;
    return { x: x, y: y, d: Math.hypot(p.x - x, p.y - y), t: t };
  };
  // nearest point of a polyline (closed: with the closing side) to p: {x, y, d, i (segment index)}
  S.nearestOnPath = function (pts, closed, p) {
    var best = null, n = pts.length, cnt = closed ? n : n - 1;
    for (var i = 0; i < cnt; i++) {
      var r = S.nearestOnSeg(p, pts[i], pts[(i + 1) % n]);
      if (!best || r.d < best.d) { best = r; best.i = i; }
    }
    return best || { x: pts[0].x, y: pts[0].y, d: Math.hypot(p.x - pts[0].x, p.y - pts[0].y), i: 0 };
  };
  // is p inside the closed polygon pts (even-odd)?
  S.inside = function (pts, p) {
    var c = false;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      if ((pts[i].y > p.y) !== (pts[j].y > p.y) && p.x < (pts[j].x - pts[i].x) * (p.y - pts[i].y) / (pts[j].y - pts[i].y) + pts[i].x) c = !c;
    }
    return c;
  };
  // a point well inside a polygon (middle of the widest horizontal chord through the middle row), else the vertex mean
  S.interiorPoint = function (pts) {
    var y1 = Infinity, y2 = -Infinity, i;
    pts.forEach(function (p) { y1 = Math.min(y1, p.y); y2 = Math.max(y2, p.y); });
    var best = null;
    [0.5, 0.4, 0.6, 0.3, 0.7].forEach(function (f) {
      if (best) return;
      var y = y1 + (y2 - y1) * f, xs = [];
      for (var a = 0, b = pts.length - 1; a < pts.length; b = a++) {
        if ((pts[a].y > y) !== (pts[b].y > y)) xs.push(pts[a].x + (y - pts[a].y) * (pts[b].x - pts[a].x) / (pts[b].y - pts[a].y));
      }
      xs.sort(function (p, q) { return p - q; });
      var w = -1;
      for (var k = 0; k + 1 < xs.length; k += 2) if (xs[k + 1] - xs[k] > w) { w = xs[k + 1] - xs[k]; best = { x: (xs[k] + xs[k + 1]) / 2, y: y }; }
    });
    if (best) return best;
    var sx = 0, sy = 0;
    for (i = 0; i < pts.length; i++) { sx += pts[i].x; sy += pts[i].y; }
    return { x: sx / pts.length, y: sy / pts.length };
  };
  // where the link handle of the shape sits (a line: the middle; a polygon: inside)
  S.linkPoint = function (n) {
    var w = S.world(n);
    return S.isClosed(n) ? S.interiorPoint(w) : VT.Geo.pathMidpoint(w);
  };

  // Kind hook read by VT.Geo.endPoint / refPoint: the end of a line attached to this shape sits on its outline, nearest to `toward`.
  function edgeAnchor(n, toward) {
    var r = S.nearestOnPath(S.world(n), S.isClosed(n), toward);
    return { x: r.x, y: r.y };
  }

  // ---------- style ----------
  S.style = function (n) {
    var look = VT.Kinds.lookOf(n);
    var w = n.bwidth != null && isFinite(Number(n.bwidth)) ? Number(n.bwidth) : S.DEF_WIDTH;
    var closed = S.isClosed(n);
    var bg = n.bg != null ? n.bg : (look.bg != null ? look.bg : S.DEF_COLOR);
    var fillop = closed && bg !== 'transparent' ? (n.fillop != null && isFinite(Number(n.fillop)) ? Math.max(0, Math.min(1, Number(n.fillop))) : S.DEF_FILLOP) : 0;
    var arrow = !closed && (n.arrow === 'end' || n.arrow === 'start' || n.arrow === 'both') ? n.arrow : '';
    return { color: n.bcolor || look.bcolor || S.DEF_COLOR, w: w, dash: n.bstyle === 'dashed' || n.bstyle === 'dotted' ? n.bstyle : 'solid',
      fill: bg === 'transparent' ? 'none' : (bg || S.DEF_COLOR), fillop: fillop, arrow: arrow, closed: closed };
  };

  // ---------- drawing ----------
  VT.injectCss('s7-shapes-css',
    // the box rect, the border band and the base label of a shape stay out of sight (the shape draws itself)
    '.node.k-line>.box,.node.k-line>.edge-band,.node.k-line>.label,.node.k-polygon>.box,.node.k-polygon>.edge-band,.node.k-polygon>.label{display:none}' +
    '.shape-vis{pointer-events:none;stroke-linejoin:round}' +
    '.shape-arrow{stroke:none;pointer-events:none}' +
    '.shape-sel{fill:none;stroke:#2b7de9;stroke-linejoin:round;stroke-linecap:round;opacity:0;pointer-events:none}' +
    '.node.selected .shape-sel{opacity:.38}' +
    '.node.drop-target .shape-sel{opacity:.7}' +
    '.shape-hit{fill:none;stroke:transparent;pointer-events:stroke;cursor:move;stroke-linejoin:round}' +
    '.shape-fillhit{fill:transparent;stroke:none;pointer-events:all;cursor:move}' +
    '.shape-band{fill:none;stroke:transparent;stroke-width:8;pointer-events:stroke;cursor:crosshair}' +
    '.node.locked .shape-hit,.node.locked .shape-fillhit,.node.locked .shape-band{cursor:not-allowed}' +
    '.shape-pt{fill:#fff;stroke:#2b7de9;stroke-width:1.6;cursor:move}' +
    '.shape-pt:hover{fill:#2b7de9}' +
    '.shape-mid{fill:#fff;stroke:#2b7de9;stroke-width:1.2;opacity:.7;cursor:copy}' +
    '.shape-mid:hover{opacity:1;fill:#2b7de9}');

  function d(pts, ox, oy, closed) {
    var s = '';
    for (var i = 0; i < pts.length; i++) s += (i ? 'L' : 'M') + (pts[i].x - ox) + ',' + (pts[i].y - oy) + ' ';
    return s + (closed ? 'Z' : '');
  }

  function render(view, g, n, model, ui, cam) {
    var pts = S.world(n), st = S.style(n), closed = st.closed;
    var key = [JSON.stringify(n.pts), n.x, n.y, n.w, n.h, n.pw, n.ph, st.color, st.w, st.dash, st.fill, st.fillop, st.arrow, closed ? 1 : 0].join('|');
    K.face(view, g, key, function (f) {
      f.setAttribute('class', 'kind-face shape-face');
      var sz = VT.View.arrowSize(st.w), body = pts;
      if (st.arrow) body = VT.Geo.trimPath(pts, st.arrow === 'start' || st.arrow === 'both' ? sz * 0.8 : 0, st.arrow === 'end' || st.arrow === 'both' ? sz * 0.8 : 0);
      var dd = d(pts, n.x, n.y, closed);
      view.el('path', { 'class': 'shape-sel', d: dd, 'stroke-width': Math.max(st.w, 1) + 7 }, f);
      var vis = view.el('path', { 'class': 'shape-vis', d: d(closed ? pts : body, n.x, n.y, closed), fill: closed ? st.fill : 'none', 'fill-opacity': st.fillop, stroke: st.w > 0 ? st.color : 'none', 'stroke-width': st.w }, f);
      if (st.dash !== 'solid') { vis.style.strokeDasharray = VT.View.dashFor(st.dash, st.w); vis.style.strokeLinecap = st.dash === 'dotted' ? 'round' : ''; }
      if (st.arrow) {
        var ad = '', n1 = pts.length;
        if (st.arrow === 'end' || st.arrow === 'both') ad += VT.Geo.arrowPath(pts[n1 - 2].x - n.x, pts[n1 - 2].y - n.y, pts[n1 - 1].x - n.x, pts[n1 - 1].y - n.y, sz);
        if (st.arrow === 'start' || st.arrow === 'both') ad += ' ' + VT.Geo.arrowPath(pts[1].x - n.x, pts[1].y - n.y, pts[0].x - n.x, pts[0].y - n.y, sz);
        view.el('path', { 'class': 'shape-arrow', d: ad, fill: st.color }, f);
      }
      if (closed && st.fillop > 0) view.el('path', { 'class': 'shape-fillhit', d: dd }, f); // a filled shape is hit anywhere inside
      view.el('path', { 'class': 'shape-hit', d: dd, 'stroke-width': Math.max(12, st.w + 8) }, f);
      if (closed) view.el('path', { 'class': 'edge-band shape-band', d: dd, 'data-node-id': n.id }, f); // dragging from the outline draws a line (like a box's border)
    });
    g.style.opacity = n.opacity != null && isFinite(Number(n.opacity)) ? Math.max(0.05, Math.min(1, Number(n.opacity))) : '';
    // the four midpoint handles of a box are not offered; ONE link handle (drag = draw a line from here, like a box's handle)
    // sits on the shape. It is its own circle ABOVE the face: the base handles (children 3..6, read by index in view.js) are
    // below the face, whose hit paths (stroke / filled inside / outline band) would take the press and move the shape instead.
    for (var i = 3; i < 7; i++) if (g.childNodes[i]) g.childNodes[i].style.display = 'none';
    var lh = g._lh;
    if (!lh) lh = g._lh = view.el('circle', { 'class': 'handle shape-link', 'data-node-id': n.id }, g); // no data-anchor: the line leaves from the outline
    if (lh.previousSibling !== g._face) g.insertBefore(lh, g._face.nextSibling); // the face is rebuilt (appended) when the shape changes
    var lp = S.linkPoint(n), r = 5 / cam.k;
    lh.setAttribute('cx', lp.x - n.x); lh.setAttribute('cy', lp.y - n.y); lh.setAttribute('r', r);
    lh.setAttribute('stroke-width', 1.5 / cam.k);
  }

  // ---------- menu items of a shape ----------
  function menuHook(ctx, items, id) {
    var app = ctx.app, g = ctx.gate, why = ctx.lockReason([id]), n = app.model.doc.nodes[id], k = VT.Kinds.get(n), polygon = k.name === 'polygon';
    var at = function (key) { for (var i = 0; i < items.length; i++) if (items[i].key === key) return i; return -1; };
    var set = function (patch) { return function () { app.setNodeAttr([id], patch); }; };
    var opts = function (prefix, list, cur, attr) {
      return list.map(function (o) { return g(why, { key: prefix + '-' + o[2], label: o[1], checked: (cur == null ? '' : cur) === (o[0] === null ? '' : o[0]), action: set((function () { var p = {}; p[attr] = o[0]; return p; })()) }); });
    };
    var add = [];
    if (!polygon || n.open) {
      add.push(g(why, { key: 'shape-arrow', label: '矢印', submenu: opts('arrow', [[null, 'なし', 'none'], ['end', '終点へ →', 'end'], ['start', '始点へ ←', 'start'], ['both', '両端 ↔', 'both']], n.arrow, 'arrow') }));
    }
    if (polygon) {
      add.push(g(why, { key: 'shape-fill', label: '塗りの濃さ', submenu: opts('fillop', VT.Frames.FILLS, n.fillop, 'fillop') }));
      add.push(g(why, { key: 'shape-opacity', label: '不透明度', submenu: opts('opacity', [[null, '100%（標準）', 'std'], [0.7, '70%', '70'], [0.4, '40%', '40']], n.opacity, 'opacity') }));
      add.push(g(why, { key: 'shape-open', label: n.open ? '閉じた多角形にする' : '開いた折れ線にする', action: set({ open: n.open ? null : true }) }));
      var cp = ctx.cp, vi = cp && app.shapes && app.shapes.vertexNear ? app.shapes.vertexNear(id, VT.Attach.clientToWorld(cp)) : -1;
      var min = n.open ? 2 : 3;
      if (vi >= 0) add.push(g(why || (S.design(n).length <= min ? 'これ以上減らせません（頂点が ' + min + ' 個）' : null), { key: 'shape-del-vertex', label: 'この頂点を削除', action: function () { app.shapes.deleteVertex(id, vi); } }));
    } else {
      var bg = at('bg'); if (bg >= 0) items.splice(bg, 1); // a line has no background
    }
    var bd = at('border');
    if (bd >= 0) { items[bd].label = polygon ? '輪郭の線' : '線の色・線種・太さ'; }
    items.splice(bd >= 0 ? bd + 1 : items.length, 0, g(null, { separator: true }));
    items.splice.apply(items, [bd >= 0 ? bd + 2 : items.length, 0].concat(add));
  }

  // the shape kinds: no text, no avatars, no midpoint anchors
  var common = {
    creatable: false, textStyle: false, avatar: false, ownLabel: true, badgeable: false, frameOnly: true,
    noAnchors: true, scalesWithParent: true, // marks scale with an image group when it is resized (imagegroup.js)
    content: { text: '' },
    edgeAnchor: edgeAnchor,
    measure: function (text, st, n) { return n ? { w: n.w, h: n.h } : { w: 120, h: 40 }; },
    activate: function () { /* nothing to type into */ },
    editItems: function () { return []; },
    render: render, menu: menuHook
  };
  K.define('line', Object.assign({}, common, {
    label: '直線', look: { bcolor: S.DEF_COLOR }, resizable: false,
    size: function () { return { w: 120, h: 1 }; },
    minSize: function () { return { w: 1, h: 1 }; }
  }));
  K.define('polygon', Object.assign({}, common, {
    label: '多角形', look: { bcolor: S.DEF_COLOR, bg: S.DEF_COLOR }, resizable: true,
    rzOutset: 12, // the corner (scale) handles stand off the box: a vertex on a corner would cover them (review A R5)
    size: function () { return { w: 120, h: 90 }; },
    minSize: function () { return { w: 4, h: 4 }; }
  }));

  // ---------- the handles of the selected shape (overlay layer above the nodes, like the end handles of a line) ----------
  S.renderHandles = function (view, model, ui, cam) {
    var L = view.layerShapePts;
    if (!L) {
      L = view.layerShapePts = document.createElementNS(VT.View.NS, 'g');
      L.setAttribute('id', 'layer-shape-pts');
      view.layerLocks.parentNode.insertBefore(L, view.layerLocks);
      view.shapePtEls = {};
    }
    var want = {}, ids = Object.keys(ui.selection.nodes), r = 5 / cam.k;
    var n = ids.length === 1 ? model.doc.nodes[ids[0]] : null;
    var lk = n && ui.locks && ui.locks[n.id];
    if (n && VT.Kinds.isKind(n, 'line') || n && VT.Kinds.isKind(n, 'polygon')) {
      if (!(lk && lk.clientID !== ui.me) && ui.editingId !== n.id) {
        var w = S.world(n), closed = S.isClosed(n), polygon = VT.Kinds.get(n).name === 'polygon';
        var put = function (key, cls, idx, x, y, rr) {
          want[key] = true;
          var c = view.shapePtEls[key];
          if (!c) { c = view.shapePtEls[key] = view.el('circle', { 'class': cls, 'data-node-id': n.id, 'data-idx': idx }, L); }
          c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', rr); c.setAttribute('data-idx', idx);
        };
        for (var i = 0; i < w.length; i++) put(n.id + '|p' + i, 'shape-pt', i, w[i].x, w[i].y, r);
        if (polygon) {
          var cnt = closed ? w.length : w.length - 1;
          for (var j = 0; j < cnt; j++) {
            var a = w[j], b = w[(j + 1) % w.length];
            if (Math.hypot(b.x - a.x, b.y - a.y) * cam.k < 26) continue; // too short to grab
            put(n.id + '|m' + j, 'shape-mid', j, (a.x + b.x) / 2, (a.y + b.y) / 2, r * 0.7);
          }
        }
      }
    }
    for (var k in view.shapePtEls) {
      if (!want[k]) { L.removeChild(view.shapePtEls[k]); delete view.shapePtEls[k]; }
    }
  };

  return S;
})();
