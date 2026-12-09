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

  // Reference point of an edge end (used by the opposite end for 'auto').
  refPoint: function (n, anchor) {
    if (anchor && anchor !== 'auto') return VT.Geo.anchorPoint(n, anchor);
    return VT.Geo.center(n);
  },

  edgePoints: function (model, e) {
    var a = model.node(e.from.nodeId), b = model.node(e.to.nodeId);
    if (!a || !b) return null;
    var p1 = VT.Geo.endPoint(a, e.from.anchor, VT.Geo.refPoint(b, e.to.anchor));
    var p2 = VT.Geo.endPoint(b, e.to.anchor, VT.Geo.refPoint(a, e.from.anchor));
    return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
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
