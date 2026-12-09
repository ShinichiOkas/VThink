// Geometry helpers: box centers, anchors, ray clipping, text measuring.
var VT = window.VT || (window.VT = {});

VT.Geo = {
  center: function (n) { return { x: n.x + n.w / 2, y: n.y + n.h / 2 }; },

  anchorPoint: function (n, anchor) {
    switch (anchor) {
      case 'n': return { x: n.x + n.w / 2, y: n.y };
      case 's': return { x: n.x + n.w / 2, y: n.y + n.h };
      case 'e': return { x: n.x + n.w, y: n.y + n.h / 2 };
      case 'w': return { x: n.x, y: n.y + n.h / 2 };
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
  endPoint: function (n, anchor, otherRef) {
    if (anchor && anchor !== 'auto') return VT.Geo.anchorPoint(n, anchor);
    return VT.Geo.clipToBox(n, otherRef);
  },

  // Outward unit normal of a fixed anchor.
  NORMALS: { n: { x: 0, y: -1 }, s: { x: 0, y: 1 }, e: { x: 1, y: 0 }, w: { x: -1, y: 0 } },
  STUB: 20, // world units a fixed-anchor end leaves its box along the normal

  // Outer end of a fixed anchor's stub (null for 'auto').
  stubPoint: function (n, anchor) {
    var nv = VT.Geo.NORMALS[anchor];
    if (!nv) return null;
    var a = VT.Geo.anchorPoint(n, anchor), s = VT.Geo.STUB;
    return { x: a.x + nv.x * s, y: a.y + nv.y * s };
  },

  // Reference point of an edge end (used by the opposite end for 'auto').
  // A fixed end is seen from its stub's outer end, so the auto end faces the stub.
  refPoint: function (n, anchor) {
    return VT.Geo.stubPoint(n, anchor) || VT.Geo.center(n);
  },

  // Edge path: p1 [stub of from] [stub of to] p2. A fixed anchor first leaves its box
  // outward along the anchor's normal, so the line and its arrowhead are not hidden
  // under the box when the other end lies on the far side.
  // x1..y2 are the two ends; mx,my the point halfway along the path (label position).
  edgePoints: function (model, e) {
    var a = model.node(e.from.nodeId), b = model.node(e.to.nodeId);
    if (!a || !b) return null;
    var p1 = VT.Geo.endPoint(a, e.from.anchor, VT.Geo.refPoint(b, e.to.anchor));
    var p2 = VT.Geo.endPoint(b, e.to.anchor, VT.Geo.refPoint(a, e.from.anchor));
    var s1 = VT.Geo.stubPoint(a, e.from.anchor), s2 = VT.Geo.stubPoint(b, e.to.anchor);
    var pts = [p1];
    if (s1) pts.push(s1);
    if (s2) pts.push(s2);
    pts.push(p2);
    var m = VT.Geo.pathMidpoint(pts);
    return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, pts: pts, mx: m.x, my: m.y };
  },

  // Point halfway along a polyline's length.
  pathMidpoint: function (pts) {
    var total = 0, i, d;
    for (i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    var half = total / 2;
    for (i = 1; i < pts.length; i++) {
      d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      if (d >= half && d > 1e-9) {
        var t = half / d;
        return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t };
      }
      half -= d;
    }
    return { x: (pts[0].x + pts[pts.length - 1].x) / 2, y: (pts[0].y + pts[pts.length - 1].y) / 2 };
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
    if (!this._ctx) this.measure('');
    var lines = (text || '').split('\n');
    var maxW = 0;
    for (var i = 0; i < lines.length; i++) maxW = Math.max(maxW, this._ctx.measureText(lines[i]).width);
    return {
      lines: lines,
      w: Math.max(24, Math.ceil(maxW) + this.LABEL_PAD_X * 2),
      h: lines.length * this.LINE_H + this.LABEL_PAD_Y * 2
    };
  },

  measure: function (text) {
    if (!this._ctx) {
      this._ctx = document.createElement('canvas').getContext('2d');
      this._ctx.font = this.FONT_SIZE + 'px ' + this.FONT_FAMILY;
    }
    var lines = (text || '').split('\n');
    var maxW = 0;
    for (var i = 0; i < lines.length; i++) maxW = Math.max(maxW, this._ctx.measureText(lines[i]).width);
    return {
      lines: lines,
      w: Math.max(this.MIN_W, Math.ceil(maxW) + this.PAD_X * 2),
      h: Math.max(this.MIN_H, lines.length * this.LINE_H + this.PAD_Y * 2)
    };
  }
};
