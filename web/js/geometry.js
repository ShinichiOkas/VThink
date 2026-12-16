// Geometry helpers: box centers, anchors, ray clipping, text measuring.
var VT = window.VT || (window.VT = {});

VT.Geo = {
  center: function (n) { return { x: n.x + n.w / 2, y: n.y + n.h / 2 }; },

  // The point of side `anchor` (n/e/s/w) of n. t (0..1, optional; missing = the midpoint) is the position along that
  // side: left -> right on n / s, top -> bottom on e / w (an end attached anywhere on an edge, E1).
  anchorPoint: function (n, anchor, t) {
    var f = (typeof t === 'number' && t >= 0 && t <= 1) ? t : 0.5;
    switch (anchor) {
      case 'n': return { x: n.x + n.w * f, y: n.y };
      case 's': return { x: n.x + n.w * f, y: n.y + n.h };
      case 'e': return { x: n.x + n.w, y: n.y + n.h * f };
      case 'w': return { x: n.x, y: n.y + n.h * f };
    }
    return VT.Geo.center(n);
  },

  // Point where the ray from the center of n toward `toward` leaves n's rectangle.
  clipToBox: function (n, toward) {
    var c = VT.Geo.center(n);
    var dx = toward.x - c.x, dy = toward.y - c.y;
    if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return c;
    var hw = n.w / 2, hh = n.h / 2;
    var tx = Math.abs(dx) > 1e-9 ? hw / Math.abs(dx) : Infinity;
    var ty = Math.abs(dy) > 1e-9 ? hh / Math.abs(dy) : Infinity;
    var t = Math.min(tx, ty);
    return { x: c.x + dx * t, y: c.y + dy * t };
  },

  // Endpoint of an edge end attached to node n, with the other end's reference point.
  endPoint: function (n, anchor, otherRef, t) {
    var ek = VT.Kinds.get(n).edgeAnchor; // a shape kind (line, polygon: shapes.js): the end sits on its outline, nearest to the other end (it has no n/e/s/w anchors)
    if (ek) return ek.call(VT.Kinds.get(n), n, otherRef);
    if (anchor && anchor !== 'auto') return VT.Geo.anchorPoint(n, anchor, t);
    // a table's row / column attaches at the middle of its outer end that faces the other end
    // (a row's left / right edge, a column's top / bottom edge), not on a boundary inside the table
    if (n.type === 'row') return VT.Geo.anchorPoint(n, otherRef.x >= n.x + n.w / 2 ? 'e' : 'w');
    if (n.type === 'col') return VT.Geo.anchorPoint(n, otherRef.y >= n.y + n.h / 2 ? 's' : 'n');
    return VT.Geo.clipToBox(n, otherRef);
  },

  // Outward unit normal of a fixed anchor.
  NORMALS: { n: { x: 0, y: -1 }, s: { x: 0, y: 1 }, e: { x: 1, y: 0 }, w: { x: -1, y: 0 } },
  STUB: 20, // world units a fixed-anchor end leaves its box along the normal

  // Outer end of a fixed anchor's stub (null for 'auto').
  stubPoint: function (n, anchor, t) {
    var nv = VT.Geo.NORMALS[anchor];
    if (!nv) return null;
    var a = VT.Geo.anchorPoint(n, anchor, t), s = VT.Geo.STUB;
    return { x: a.x + nv.x * s, y: a.y + nv.y * s };
  },

  // Reference point of an edge end (used by the opposite end for 'auto').
  // A fixed end is seen from its stub's outer end, so the auto end faces the stub.
  // `toward` (optional): where the other end is; a shape kind is then seen from its outline point nearest to it, not from the box centre.
  refPoint: function (n, anchor, t, toward) {
    var ek = toward && VT.Kinds.get(n).edgeAnchor;
    if (ek) return ek.call(VT.Kinds.get(n), n, toward);
    return VT.Geo.stubPoint(n, anchor, t) || VT.Geo.center(n);
  },

  // Edge path: p1 [stub of from] [stub of to] p2. A fixed anchor first leaves its box
  // outward along the anchor's normal, so the line and its arrowhead are not hidden
  // under the box when the other end lies on the far side.
  // x1..y2 are the two ends; mx,my the point halfway along the path (label position).
  edgePoints: function (model, e) {
    var a = model.endBox(e.from.nodeId), b = model.endBox(e.to.nodeId);
    if (!a || !b || (a === b && e.from.nodeId !== e.to.nodeId)) return null; // both folded into the same box: nothing to draw
    var Geo = VT.Geo;
    // an orthogonal line (route: 'ortho', E1) is laid out by route.js through the edge-kind route hook (see VT.EdgeKinds.routed below)
    // a line between a group and a box inside it (groups are nodes too): the group's end sits on
    // the outline side nearest to the box, so the line goes straight out and is not drawn through the box
    var outerIsA = Geo.isInside(model, e.to.nodeId, e.from.nodeId), outerIsB = Geo.isInside(model, e.from.nodeId, e.to.nodeId);
    if (outerIsA || outerIsB) {
      var outer = outerIsA ? a : b, inner = outerIsA ? b : a;
      var oa = outerIsA ? e.from.anchor : e.to.anchor, ia = outerIsA ? e.to.anchor : e.from.anchor;
      var ot = outerIsA ? e.from.t : e.to.t, it = outerIsA ? e.to.t : e.from.t;
      var so = Geo.stubPoint(outer, oa, ot), si = Geo.stubPoint(inner, ia, it);
      var po = (oa && oa !== 'auto') ? Geo.anchorPoint(outer, oa, ot) : Geo.nearestSidePoint(outer, Geo.center(inner));
      var pi = Geo.endPoint(inner, ia, so || po, it);
      var seq = [po]; if (so) seq.push(so); if (si) seq.push(si); seq.push(pi);
      var cpts = outerIsA ? seq : seq.reverse();
      var cm = Geo.pathMidpoint(cpts);
      return { x1: cpts[0].x, y1: cpts[0].y, x2: cpts[cpts.length - 1].x, y2: cpts[cpts.length - 1].y, pts: cpts, mx: cm.x, my: cm.y };
    }
    var p1 = Geo.endPoint(a, e.from.anchor, Geo.refPoint(b, e.to.anchor, e.to.t, Geo.center(a)), e.from.t);
    var p2 = Geo.endPoint(b, e.to.anchor, Geo.refPoint(a, e.from.anchor, e.from.t, Geo.center(b)), e.to.t);
    var s1 = Geo.stubPoint(a, e.from.anchor, e.from.t), s2 = Geo.stubPoint(b, e.to.anchor, e.to.t);
    var pts = [p1];
    if (s1) pts.push(s1);
    if (s2) pts.push(s2);
    pts.push(p2);
    var m = Geo.pathMidpoint(pts);
    return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, pts: pts, mx: m.x, my: m.y };
  },

  // Where a line attached to line `id` ends, as a rectangle like a box's: the box of its text, or (no text) the point in the
  // middle of the path as drawn (w = h = 0; a ray is clipped to the point itself). `sides`: the two sides across the line there:
  // an orthogonal / curved line comes in from those, not along the line. null when the line cannot be drawn.
  // Kept per mirror (a new one after every change), and per step of a route being bent (model.bendNow, main.js).
  edgeBox: function (model, id) {
    var bend = model.bendNow ? model.bendNow() : null, c = model._edgeBoxes;
    if (!c || c.doc !== model.doc || c.bend !== bend) c = model._edgeBoxes = { doc: model.doc, bend: bend, map: Object.create(null) };
    if (id in c.map) return c.map[id];
    c.map[id] = null; // while it is worked out: a loop (the mirror has none) ends here
    var e = model.edge(id), p = e && VT.Geo.edgePoints(model, bend && bend.edgeId === id ? Object.assign({}, e, { waypoints: bend.waypoints }) : e);
    if (!p) return null;
    var lb = e.label ? VT.Geo.labelBox(p, e.label) : { x: p.mx, y: p.my, w: 0, h: 0 }, m = VT.Geo.pathMidpoint(p.pts);
    return (c.map[id] = { id: id, type: 'edge-spot', x: lb.x, y: lb.y, w: lb.w, h: lb.h, sides: Math.abs(m.dx) >= Math.abs(m.dy) ? ['n', 's'] : ['w', 'e'] });
  },

  // Is node `id` inside group `groupId` (at any depth)? Uses the derived `parent` of the mirror.
  isInside: function (model, id, groupId) {
    var N = model.doc.nodes, n = model.node(id), guard = 0; // a table's row / column / cell: its parent is the table
    if (!n && model.edge(id)) { // a line: inside when both its ends are (or are the group itself)
      var e = model.edge(id), on = function (end) { return end.nodeId === groupId || VT.Geo.isInside(model, end.nodeId, groupId); };
      return on(e.from) && on(e.to);
    }
    while (n && n.parent && n.parent !== 'root' && guard++ < 64) {
      if (n.parent === groupId) return true;
      n = N[n.parent];
    }
    return false;
  },

  // Point on the rectangle's nearest side, straight out from point p inside it.
  nearestSidePoint: function (r, p) {
    var dl = p.x - r.x, dr = r.x + r.w - p.x, dt = p.y - r.y, db = r.y + r.h - p.y, m = Math.min(dl, dr, dt, db);
    var cx = Math.max(r.x, Math.min(r.x + r.w, p.x)), cy = Math.max(r.y, Math.min(r.y + r.h, p.y));
    if (m === dl) return { x: r.x, y: cy };
    if (m === dr) return { x: r.x + r.w, y: cy };
    if (m === dt) return { x: cx, y: r.y };
    return { x: cx, y: r.y + r.h };
  },

  // Point halfway along a polyline's length; dx, dy = the direction of the path there (not a unit vector).
  pathMidpoint: function (pts) {
    var total = 0, i, d;
    for (i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    var half = total / 2;
    for (i = 1; i < pts.length; i++) {
      d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      if (d >= half && d > 1e-9) {
        var t = half / d;
        return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t, dx: pts[i].x - pts[i - 1].x, dy: pts[i].y - pts[i - 1].y };
      }
      half -= d;
    }
    return { x: (pts[0].x + pts[pts.length - 1].x) / 2, y: (pts[0].y + pts[pts.length - 1].y) / 2, dx: 0, dy: 0 };
  },

  // The path with `a` cut off its start and `b` off its end (arrowheads sit there; a thick line
  // must not poke out beyond a head's slanted tip). Too short to trim -> unchanged.
  trimPath: function (pts, a, b) {
    var total = 0, i;
    for (i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (total <= a + b + 2) return pts;
    var cut = function (list, d) { // drop d from the start of list
      list = list.slice();
      while (list.length > 1) {
        var seg = Math.hypot(list[1].x - list[0].x, list[1].y - list[0].y);
        if (seg > d + 1e-9) {
          var t = d / seg;
          list[0] = { x: list[0].x + (list[1].x - list[0].x) * t, y: list[0].y + (list[1].y - list[0].y) * t };
          return list;
        }
        d -= seg; list.shift();
      }
      return list;
    };
    var out = a > 0 ? cut(pts, a) : pts;
    if (b > 0) out = cut(out.slice().reverse(), b).reverse();
    return out;
  },

  // SVG polyline `points` attribute.
  pointsAttr: function (pts) {
    var out = [];
    for (var i = 0; i < pts.length; i++) out.push(pts[i].x + ',' + pts[i].y);
    return out.join(' ');
  },

  // Box (world units) of an edge label centered on the path's midpoint.
  // Empty text still gets a small box (used by the editor and the lock tag).
  labelBox: function (p, text) {
    var T = VT.Text, m = T.measureLabel(text);
    var cx = p.mx, cy = p.my;
    return { cx: cx, cy: cy, x: cx - m.w / 2, y: cy - m.h / 2, w: m.w, h: m.h, lines: m.lines };
  },

  // Filled triangle path with its tip at (x2,y2), pointing from (x1,y1).
  arrowPath: function (x1, y1, x2, y2, size) {
    var dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
    if (len < 1e-6) return '';
    var ux = dx / len, uy = dy / len, s = size, hw = size * 0.45;
    var bx = x2 - ux * s, by = y2 - uy * s;
    return 'M' + x2 + ',' + y2 + ' L' + (bx - uy * hw) + ',' + (by + ux * hw) + ' L' + (bx + uy * hw) + ',' + (by - ux * hw) + ' Z';
  }
};

// Text layout shared by the view (SVG) and the editor overlay.
VT.Text = {
  FONT_SIZE: 14,
  LINE_H: 18,
  PAD_X: 12,
  PAD_Y: 9,
  MIN_W: 80,
  MIN_H: 36,
  FONT_FAMILY: '"Segoe UI", "Yu Gothic UI", "Meiryo", "Hiragino Sans", sans-serif',
  _ctx: null,

  // width of a 12px label (cursor names, lock tags)
  measureSmall: function (text) {
    if (!this._ctxSmall) {
      this._ctxSmall = document.createElement('canvas').getContext('2d');
      this._ctxSmall.font = '12px ' + this.FONT_FAMILY;
    }
    return Math.ceil(this._ctxSmall.measureText(text || '').width);
  },

  // Size of an edge label (same font as boxes, tighter padding, no minimum box).
  LABEL_PAD_X: 5,
  LABEL_PAD_Y: 2,
  measureLabel: function (text) {
    this.measure(''); // resets the canvas font to the standard one
    var lines = (text || '').split('\n');
    var maxW = 0;
    for (var i = 0; i < lines.length; i++) maxW = Math.max(maxW, this._ctx.measureText(lines[i]).width);
    return {
      lines: lines,
      w: Math.max(24, Math.ceil(maxW) + this.LABEL_PAD_X * 2),
      h: lines.length * this.LINE_H + this.LABEL_PAD_Y * 2
    };
  },

  // Text styling of a content (see model.js): font family stacks, sizes, line height.
  FONTS: {
    gothic: '"Yu Gothic UI", "Meiryo", "Hiragino Kaku Gothic ProN", sans-serif',
    mincho: '"Yu Mincho", "MS PMincho", "Hiragino Mincho ProN", serif',
    mono: '"Cascadia Mono", "Consolas", "MS Gothic", monospace',
    hand: '"Segoe Script", "Comic Sans MS", "Yu Gothic UI", cursive'
  },
  lineHeight: function (size) { return Math.round(size * 18 / 14); }, // 14 -> 18 (the original)
  styleOf: function (c) {
    var size = (c && c.fsize) || this.FONT_SIZE;
    return {
      family: (c && this.FONTS[c.font]) || this.FONT_FAMILY, fontKey: (c && this.FONTS[c.font]) ? c.font : '',
      size: size, lineH: this.lineHeight(size), bold: !!(c && c.bold), italic: !!(c && c.italic),
      underline: !!(c && c.underline), strike: !!(c && c.strike), color: (c && c.tcolor) || ''
    };
  },
  // Put a text style on a DOM element (an SVG <text> or the editor's textarea); `k` scales the size.
  applyTo: function (el, st, k) {
    var s = el.style, dec = (st.underline ? 'underline ' : '') + (st.strike ? 'line-through' : '');
    s.fontFamily = st.fontKey ? st.family : '';
    s.fontSize = (st.size === this.FONT_SIZE && !k) ? '' : (st.size * (k || 1)) + 'px';
    s.fontWeight = st.bold ? '700' : '';
    s.fontStyle = st.italic ? 'italic' : '';
    s.textDecoration = dec.trim();
  },
  styleSig: function (st) { return [st.fontKey, st.size, st.bold, st.italic, st.underline, st.strike, st.color].join('|'); },

  measure: function (text, st) {
    if (!this._ctx) {
      this._ctx = document.createElement('canvas').getContext('2d');
    }
    st = st || this.styleOf(null);
    this._ctx.font = (st.italic ? 'italic ' : '') + (st.bold ? '700 ' : '') + st.size + 'px ' + st.family;
    var lines = (text || '').split('\n');
    var maxW = 0;
    for (var i = 0; i < lines.length; i++) maxW = Math.max(maxW, this._ctx.measureText(lines[i]).width);
    return {
      lines: lines,
      w: Math.max(this.MIN_W, Math.ceil(maxW) + this.PAD_X * 2),
      h: Math.max(this.MIN_H, lines.length * st.lineH + this.PAD_Y * 2)
    };
  }
};

// H0: edge kinds may re-route a line (kinds.js VT.EdgeKinds.route). Every reader of VT.Geo.edgePoints (view, editor,
// locks, hit tests) goes through this, so a rerouted path is the path everywhere. The base line has no route: unchanged.
(function () {
  var base = VT.Geo.edgePoints;
  // An end attached to a range of a node's text (inner.js, edge end `anchorId`) is first turned into an ordinary fixed side + position
  // along it (the border of the node at the text row), so the straight, orthogonal and curved routes all work unchanged.
  VT.Geo.edgePoints = function (model, e) {
    if (VT.Inner) e = VT.Inner.resolveEdge(model, e);
    return VT.EdgeKinds.routed(model, e, base.call(VT.Geo, model, e));
  };
})();
