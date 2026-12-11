// The PowerPoint-style block arrows of the 「矢印」 icon category, drawn from the box's width and height (not stretched pictures).
//
// The bundled SVGs (web/icons/svg/arrow_*.svg, written by tools/iconlib/arrows.py) are the 96 x 96 drawings, used for the palette's
// thumbnails. A placed arrow (an icon node whose content `icon` is 'arrow_<name>') is drawn by this module instead, for any w x h:
// like PowerPoint, making it long lengthens the shaft; the head keeps its length, which follows the SHORT side of the box, and its
// width across follows the box. At a square box the outline is exactly the bundled SVG's (s7_arrow_stretch.py compares them), so the
// geometry here and in arrows.py must change together.
//
// Units: the frame W x H with min(W, H) = 96 (one unit = min(w, h) / 96 px), so every length below is the 96-grid number of arrows.py.
//   parametric: right, left, up, down, left-right, up-down, striped-right, notched-right, pentagon (ホームベース), chevron (山形),
//               quad (四方向), u-turn, bent (屈折)
//   stretched:  circular (環状): its 96-grid ring is scaled to the box (an ellipse), the only one whose head follows the stretch
//
//   VT.ArrowShapes.has(iconId)        true for 'arrow_<name>' of a known arrow
//   VT.ArrowShapes.draw(iconId, w, h) -> {vb: [0, 0, W, H], d: 'M…Z…'} (one path, evenodd, M/L/Z only) or null
var VT = window.VT || (window.VT = {});

VT.ArrowShapes = (function () {
  function arc(cx, cy, r, a0, a1, n) {
    var out = [];
    for (var i = 0; i <= n; i++) {
      var a = (a0 + (a1 - a0) * i / n) * Math.PI / 180;
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return out;
  }

  // ---- arrows along one axis: (l, c) = (along, across); L = length of the frame along, C = across; k scales a 96-grid across value
  function right(L, C) {
    var k = C / 96, b = L - 40;
    return [[[6, 36 * k], [b, 36 * k], [b, 18 * k], [L - 6, 48 * k], [b, 78 * k], [b, 60 * k], [6, 60 * k]]];
  }
  function leftRight(L, C) {
    var k = C / 96, b = L - 32;
    return [[[6, 48 * k], [32, 18 * k], [32, 36 * k], [b, 36 * k], [b, 18 * k], [L - 6, 48 * k], [b, 78 * k], [b, 60 * k], [32, 60 * k], [32, 78 * k]]];
  }
  function notched(L, C) {
    var o = right(L, C)[0];
    o.push([16, 48 * C / 96]);
    return [o];
  }
  function chevron(L, C) {
    var k = C / 96, b = L - 34;
    return [[[8, 18 * k], [b, 18 * k], [L - 8, 48 * k], [b, 78 * k], [8, 78 * k], [34, 48 * k]]];
  }
  function pentagon(L, C) {
    var k = C / 96, b = L - 34;
    return [[[8, 18 * k], [b, 18 * k], [L - 8, 48 * k], [b, 78 * k], [8, 78 * k]]];
  }
  function striped(L, C) {
    var k = C / 96, b = L - 38;
    return [[[6, 36 * k], [10, 36 * k], [10, 60 * k], [6, 60 * k]], [[14, 36 * k], [22, 36 * k], [22, 60 * k], [14, 60 * k]],
      [[26, 36 * k], [b, 36 * k], [b, 18 * k], [L - 6, 48 * k], [b, 78 * k], [b, 60 * k], [26, 60 * k]]];
  }
  // an axial shape pointing right / left / up / down in a W x H frame (the same turns as arrows.py's flip_x / to_up / to_down)
  function axial(fn, dir) {
    return function (W, H) {
      var vert = dir === 'up' || dir === 'down', L = vert ? H : W, C = vert ? W : H;
      return fn(L, C).map(function (o) {
        return o.map(function (p) {
          var l = p[0], c = p[1];
          if (dir === 'left') return [W - l, c];
          if (dir === 'down') return [W - c, l];
          if (dir === 'up') return [c, H - l];
          return [l, c];
        });
      });
    };
  }

  // ---- arrows on both axes: the heads stay at the ends, the arms / legs lengthen
  function quad(W, H) {
    var cx = W / 2, cy = H / 2;
    return [[[cx, 6], [cx + 17, 26], [cx + 7, 26], [cx + 7, cy - 7], [W - 26, cy - 7], [W - 26, cy - 17], [W - 6, cy], [W - 26, cy + 17],
      [W - 26, cy + 7], [cx + 7, cy + 7], [cx + 7, H - 26], [cx + 17, H - 26], [cx, H - 6], [cx - 17, H - 26], [cx - 7, H - 26],
      [cx - 7, cy + 7], [26, cy + 7], [26, cy + 17], [6, cy], [26, cy - 17], [26, cy - 7], [cx - 7, cy - 7], [cx - 7, 26], [cx - 17, 26]]];
  }
  // up the left leg, over the top (two quarter turns with a straight top between them when wide), down the right leg into the head
  function uTurn(W, H) {
    var dx = W - 96, dy = H - 96, cy = 42, ro = 34, ri = 16, a = 44, b = 44 + dx;
    var o2 = arc(b, cy, ro, 270, 360, 12), i2 = arc(a, cy, ri, 270, 180, 6);
    if (!dx) { o2.shift(); i2.shift(); } // the quarters meet: one point at the top, as in arrows.py's half circle
    return [[[10, H - 6]].concat(arc(a, cy, ro, 180, 270, 12), o2,
      [[78 + dx, 58 + dy], [89 + dx, 58 + dy], [69 + dx, 88 + dy], [49 + dx, 58 + dy], [60 + dx, 58 + dy]],
      arc(b, cy, ri, 360, 270, 6), i2, [[28, H - 6]])];
  }
  // up the left leg, a rounded outer corner, then right into the head
  function bent(W, H) {
    var b = W - 34;
    return [[[10, H - 6]].concat(arc(30, 50, 20, 180, 270, 10), [[b, 30], [b, 12], [W - 6, 40], [b, 68], [b, 50], [30, 50], [30, H - 6]])];
  }
  // the ring of arrows.py on the 96 grid, scaled to the frame
  var CIRC = (function () {
    var cx = 48, cy = 49, ro = 37, ri = 21, a0 = 150, a1 = 405, mid = (ro + ri) / 2, hw = 17, hl = 22, end = a1 * Math.PI / 180;
    var bx = cx + mid * Math.cos(end), by = cy + mid * Math.sin(end), rx = Math.cos(end), ry = Math.sin(end), tx = -Math.sin(end), ty = Math.cos(end);
    var head = [[bx + rx * hw, by + ry * hw], [bx + tx * hl, by + ty * hl], [bx - rx * hw, by - ry * hw]];
    return arc(cx, cy, ro, a0, a1, 40).concat(head, arc(cx, cy, ri, a1, a0, 30));
  })();
  function circular(W, H) { return [CIRC.map(function (p) { return [p[0] * W / 96, p[1] * H / 96]; })]; }

  // the names come from the sheet (content.icon): the tables answer only for the names put into them (no inherited keys)
  function ownTable(o) { var t = Object.create(null); Object.keys(o).forEach(function (k) { t[k] = o[k]; }); return t; }
  var SHAPES = ownTable({
    'right': axial(right, 'right'), 'left': axial(right, 'left'), 'up': axial(right, 'up'), 'down': axial(right, 'down'),
    'left-right': axial(leftRight, 'right'), 'up-down': axial(leftRight, 'up'),
    'quad': quad, 'u-turn': uTurn, 'bent': bent, 'circular': circular,
    'striped-right': axial(striped, 'right'), 'notched-right': axial(notched, 'right'),
    'pentagon': axial(pentagon, 'right'), 'chevron': axial(chevron, 'right')
  });
  var STRETCHED = ownTable({ 'circular': true });

  function nameOf(id) { var m = /^arrow_([a-z-]+)$/.exec(id || ''); return m && SHAPES[m[1]] ? m[1] : null; }
  function f2(v) { return (Math.round(v * 100) / 100).toFixed(2); }

  return {
    names: Object.keys(SHAPES),
    stretched: function (id) { return !!STRETCHED[nameOf(id)]; },
    has: function (id) { return !!nameOf(id); },
    draw: function (id, w, h) {
      var name = nameOf(id);
      if (!name) return null;
      w = Math.max(1, +w || 1); h = Math.max(1, +h || 1);
      var u = Math.min(w, h) / 96, W = w / u, H = h / u;
      var d = SHAPES[name](W, H).map(function (o) {
        return 'M' + o.map(function (p) { return f2(p[0]) + ' ' + f2(p[1]); }).join(' L') + 'Z';
      }).join('');
      return { vb: [0, 0, W, H], d: d };
    }
  };
})();
