// The shapes at the two ends of a line, and the UML relations made of them (依頼 20261214-uml-edge-styles).
//
// Data (edge attributes, model.js):
//   dir                 which ends carry a shape at all: 'none' | 'forward' (the 'to' end) | 'backward' (the 'from' end) | 'both'
//   fromHead / toHead   WHICH shape that end carries; missing (every line from before) = 'arrow', the filled arrowhead
// So a line without fromHead / toHead is drawn exactly as before, and whoever reads only `dir` still sees the right ends.
//
// A UML relation is only a preset: line style + the two ends (+ a keyword such as «include» when the line has no text yet).
// Its name is not stored. Colour, width, route and an existing label are never touched.
// The line is drawn from the whole to the part / from the child to the parent: diamonds sit at the 'from' end, arrows and
// triangles at the 'to' end; 両端を入れ替える swaps the two ends' shapes (not the connection).
//
// Pure geometry + menu items; view.js calls layout() / draw() for every line, menus.js and styleops.js show umlItems() / endItems().
var VT = window.VT || (window.VT = {});

VT.EdgeHeads = (function () {
  // name -> label; 'none' and 'arrow' are expressed by `dir` alone
  var LABELS = { none: 'なし', arrow: '塗りの矢印', open: '開いた矢印', triangle: '白抜きの三角', diamond: '白抜きの菱形', diamondfill: '塗りの菱形',
    cross: '×（誘導不可）', ball: '丸（提供インターフェース）', socket: '受け口（要求インターフェース）' };
  var NAMES = Object.keys(LABELS);

  var UML = [
    { group: 'クラス図', items: [
      { id: 'assoc', name: '関連', style: 'solid', from: 'none', to: 'none' },
      { id: 'nav', name: '誘導可能な関連', style: 'solid', from: 'none', to: 'open' },
      { id: 'nonnav', name: '誘導不可の関連', style: 'solid', from: 'none', to: 'cross' },
      { id: 'aggr', name: '集約', style: 'solid', from: 'diamond', to: 'none' },
      { id: 'comp', name: 'コンポジション', style: 'solid', from: 'diamondfill', to: 'none' },
      { id: 'gen', name: '汎化（継承）', style: 'solid', from: 'none', to: 'triangle' },
      { id: 'real', name: '実現', style: 'dashed', from: 'none', to: 'triangle' },
      { id: 'dep', name: '依存', style: 'dashed', from: 'none', to: 'open' }
    ] },
    { group: 'コンポーネント図', items: [
      { id: 'provided', name: '提供インターフェース', style: 'solid', from: 'none', to: 'ball' },
      { id: 'required', name: '要求インターフェース', style: 'solid', from: 'none', to: 'socket' }
    ] },
    { group: 'ユースケース図', items: [
      { id: 'include', name: '包含 «include»', style: 'dashed', from: 'none', to: 'open', label: '«include»' },
      { id: 'extend', name: '拡張 «extend»', style: 'dashed', from: 'none', to: 'open', label: '«extend»' }
    ] },
    { group: 'シーケンス図', items: [
      { id: 'sync', name: '同期メッセージ', style: 'solid', from: 'none', to: 'arrow' },
      { id: 'async', name: '非同期メッセージ', style: 'solid', from: 'none', to: 'open' },
      { id: 'reply', name: '応答メッセージ', style: 'dashed', from: 'none', to: 'open' }
    ] }
  ];

  function known(h) { return typeof h === 'string' && h !== 'none' && NAMES.indexOf(h) >= 0; } // an unknown name (a newer version, a broken file) is drawn as the filled arrow

  // the shapes of a line's ends: {from, to}, each one of NAMES
  function of(e) {
    var dir = VT.EdgeKinds.attr(e, 'dir') || 'forward';
    function end(on, v) { return on ? (known(v) ? v : 'arrow') : 'none'; }
    return { from: end(dir === 'backward' || dir === 'both', VT.EdgeKinds.attr(e, 'fromHead')), to: end(dir === 'forward' || dir === 'both', VT.EdgeKinds.attr(e, 'toHead')) };
  }
  // does an end carry another shape than the filled arrowhead?
  function shaped(e) { var h = of(e); return [h.from, h.to].some(function (x) { return x !== 'none' && x !== 'arrow'; }); }
  // the edge attributes that say "these shapes at the ends" (null = the key is removed)
  function patchOf(from, to) {
    return { dir: from !== 'none' ? (to !== 'none' ? 'both' : 'backward') : (to !== 'none' ? 'forward' : 'none'),
      fromHead: from === 'none' || from === 'arrow' ? null : from, toHead: to === 'none' || to === 'arrow' ? null : to };
  }

  // ---------- geometry ----------
  // outline width of a shape: the line's own width, less on the thick lines so that a hollow shape stays hollow
  function outline(w) { return Math.min(w, 1 + w / 2); }
  // length of a shape along the line
  function lengthOf(name, w) {
    switch (name) {
      case 'open': return 9 + w * 1.5;
      case 'triangle': return 9 + w * 2.5;
      case 'diamond': case 'diamondfill': return 12 + w * 3;
      case 'cross': return 12 + w * 1.6;
      case 'ball': return 10 + w * 2;
      case 'socket': return 7 + w;
    }
    return VT.View.arrowSize(w);
  }
  // One shape with its outermost point at `tip`; u = the unit vector along which the line arrives there.
  // -> {d, fill: 'paper' | 'ink' | 'line', sw, trim}. A filled / hollow shape is opaque and lies ON the line, so the line only has
  // to stop somewhere under it (trim): the two always meet, whatever the line does behind the shape.
  function shape(name, tip, u, w, scale) {
    var L = lengthOf(name, w) * scale, sw = Math.max(1, outline(w) * scale), hw; // a shape made small for want of room gets a thinner outline too, or it would fill up
    function at(back, side) { return (tip.x - u.x * back - u.y * side) + ',' + (tip.y - u.y * back + u.x * side); }
    // how far a mitred corner of half angle atan(tan) sticks out beyond its point
    function miter(tan) { return sw / 2 * Math.sqrt(1 + 1 / (tan * tan)); }
    var i;
    if (name === 'open') {
      i = miter(0.5); hw = L * 0.5;
      return { d: 'M' + at(i + L, hw) + ' L' + at(i, 0) + ' L' + at(i + L, -hw), fill: 'line', sw: sw, trim: w + 1 }; // + 1: a selected line is drawn one wider
    }
    if (name === 'triangle') {
      i = miter(0.55); hw = L * 0.55;
      return { d: 'M' + at(i, 0) + ' L' + at(i + L, hw) + ' L' + at(i + L, -hw) + ' Z', fill: 'paper', sw: sw, trim: i + L * 0.6 };
    }
    if (name === 'diamond' || name === 'diamondfill') {
      i = miter(0.6); hw = L * 0.3;
      return { d: 'M' + at(i, 0) + ' L' + at(i + L / 2, hw) + ' L' + at(i + L, 0) + ' L' + at(i + L / 2, -hw) + ' Z', fill: name === 'diamond' ? 'paper' : 'ink', sw: sw, trim: i + L * 0.5 };
    }
    if (name === 'cross') {
      var a = (4 + w * 0.6) * scale, c = L - a;
      return { d: 'M' + at(c - a, a) + ' L' + at(c + a, -a) + ' M' + at(c - a, -a) + ' L' + at(c + a, a), fill: 'line', sw: sw, trim: 0 };
    }
    if (name === 'ball') {
      var r = L / 2;
      return { d: 'M' + at(sw / 2, 0) + ' A' + r + ',' + r + ' 0 1 1 ' + at(sw / 2 + 2 * r, 0) + ' A' + r + ',' + r + ' 0 1 1 ' + at(sw / 2, 0) + ' Z', fill: 'paper', sw: sw, trim: r };
    }
    if (name === 'socket') return { d: 'M' + at(0, -L) + ' A' + L + ',' + L + ' 0 0 0 ' + at(0, L), fill: 'line', sw: sw, trim: L };
    return null;
  }

  // the point `dist` along the points from their start
  function pointAt(pts, dist) {
    for (var i = 1; i < pts.length; i++) {
      var d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      if (d >= dist && d > 1e-9) return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * dist / d, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * dist / d };
      dist -= d;
    }
    return pts[pts.length - 1];
  }
  function lengthOfPath(pts) {
    for (var i = 1, t = 0; i < pts.length; i++) t += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    return t;
  }

  // Where everything at the ends of path p (VT.Geo.edgePoints) goes: {a, b: how much of the line is cut at its start / end,
  // plain: the `dir` of the filled arrowheads only (View.renderArrow draws them as always), shapes: {from, to} (shape() or null)}.
  function layout(p, ends, w) {
    var plainCut = VT.View.arrowSize(w) * 0.8, pl = { from: ends.from === 'arrow', to: ends.to === 'arrow' };
    var out = { a: pl.from ? plainCut : 0, b: pl.to ? plainCut : 0, plain: pl.from ? (pl.to ? 'both' : 'backward') : (pl.to ? 'forward' : 'none'), shapes: { from: null, to: null } };
    var two = ends.from !== 'none' && ends.to !== 'none', total = null;
    ['from', 'to'].forEach(function (side) {
      var name = ends[side];
      if (name === 'none' || name === 'arrow') return;
      var pts = side === 'from' ? p.pts : p.pts.slice().reverse(), tip = pts[0], i = 1; // seen from the shape's own end
      while (i < pts.length - 1 && Math.hypot(pts[i].x - tip.x, pts[i].y - tip.y) < 1e-6) i++;
      var L = lengthOf(name, w), q = pts[i], seg = Math.hypot(q.x - tip.x, q.y - tip.y);
      if (seg < 1e-6) return;
      if (total == null) total = lengthOfPath(p.pts);
      // boxes close together / a short last piece before a bend: a smaller shape rather than one that covers the whole line
      var room = total * (two ? 0.45 : 0.85);
      if (p.curve) { q = pointAt(pts, Math.min(L, room) * (name === 'diamond' || name === 'diamondfill' ? 1 : 0.6)); seg = Math.hypot(q.x - tip.x, q.y - tip.y); } // a curve: along its chord under the shape (a diamond's back corner must lie on the curve; a wide back may be a little off, the shape then stands straighter on the box)
      else if (i < pts.length - 1) room = Math.min(room, seg * 1.6);
      if (seg < 1e-6) return;
      var sh = shape(name, tip, { x: (tip.x - q.x) / seg, y: (tip.y - q.y) / seg }, w, Math.max(0.35, Math.min(1, room / L)));
      out.shapes[side] = sh;
      out[side === 'from' ? 'a' : 'b'] = sh.trim;
    });
    return out;
  }

  var CLS = { paper: 'head head-paper', ink: 'head head-ink', line: 'head' };
  // the <path>s of layout() inside a line's <g> (above the line, below its label). No <marker> / url(#...): the PNG copy clones the <g> alone.
  function draw(view, g, ends, lay) {
    ['from', 'to'].forEach(function (side) {
      var key = '_head_' + side, sh = lay.shapes[side];
      g.setAttribute('data-' + side + '-head', ends[side]);
      if (!sh) { if (g[key]) { g.removeChild(g[key]); g[key] = null; } return; }
      if (!g[key]) { g[key] = view.el('path', { 'data-end-head': side }); g.insertBefore(g[key], g._lg); }
      g[key].setAttribute('class', CLS[sh.fill]);
      g[key].setAttribute('d', sh.d);
      g[key].setAttribute('stroke-width', sh.sw);
    });
  }

  // ---------- menus ----------
  // a small picture of a line with these ends, drawn by the same code (contextmenu.js item.icon)
  function sample(style, from, to) {
    var el = VT.View.prototype.el, W = 54, H = 18, w = 1.4, p = { pts: [{ x: 2, y: H / 2 }, { x: W - 2, y: H / 2 }] };
    var svg = el('svg', { 'class': 'ctx-line edge', width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, 'data-style': style || 'solid' });
    var ends = { from: from, to: to }, lay = layout(p, ends, w);
    el('polyline', { 'class': 'stroke', points: VT.Geo.pointsAttr(VT.Geo.trimPath(p.pts, lay.a, lay.b)), 'stroke-width': w, 'stroke-dasharray': style === 'dashed' ? '5 3' : 'none' }, svg);
    VT.View.prototype.renderArrow(el('path', { 'class': 'arrow' }, svg), p, lay.plain, w);
    ['from', 'to'].forEach(function (s) { var sh = lay.shapes[s]; if (sh) el('path', { 'class': CLS[sh.fill], d: sh.d, 'stroke-width': sh.sw }, svg); });
    return svg;
  }

  function blank(s) { return !String(s == null ? '' : s).trim(); }
  function isPreset(e, u) {
    var h = of(e);
    return h.from === u.from && h.to === u.to && VT.View.edgeStyle(e) === u.style && (!u.label || e.label === u.label);
  }
  function applyPreset(app, eids, u) {
    var kept = 0, a = Object.assign({ style: u.style }, patchOf(u.from, u.to));
    var ok = app.setEdgeAttr(eids, function (e) {
      if (!u.label || e.label === u.label) return a;
      if (!blank(e.label)) { kept++; return a; } // the person's own text stays
      return Object.assign({ label: u.label }, a);
    });
    if (ok) app.toast('UML: ' + u.name + (eids.length > 1 ? '（' + eids.length + ' 本）' : '') + (kept ? '。文字のある線の文字はそのままです' : ''));
  }
  function swap(app, eids) {
    var same = eids.every(function (id) { var h = of(app.model.edge(id)); return h.from === h.to; });
    if (same) { app.toast('両端の形が同じなので、入れ替えても変わりません'); return; }
    if (app.setEdgeAttr(eids, function (e) { var h = of(e); return patchOf(h.to, h.from); })) app.toast('両端の形を入れ替えました');
  }
  function gate(held, it) { if (held) { it.disabled = true; it.reason = held; } return it; }

  // the UML relations, one row each; eids = the lines they change, held = why they cannot be changed now (or null)
  function umlItems(app, eids, held) {
    var out = [], es = eids.map(function (id) { return app.model.edge(id); });
    UML.forEach(function (grp) {
      out.push({ header: 'UML — ' + grp.group });
      grp.items.forEach(function (u) {
        out.push(gate(held, { key: 'uml-' + u.id, label: u.name, icon: sample(u.style, u.from, u.to), checked: es.length > 0 && es.every(function (e) { return isPreset(e, u); }),
          action: function () { applyPreset(app, eids, u); } }));
      });
    });
    return out;
  }
  // 始点の形 / 終点の形 (each end on its own) and 両端を入れ替える
  function endItems(app, eids, held) {
    var hs = eids.map(function (id) { return of(app.model.edge(id)); });
    function list(side) {
      return NAMES.map(function (name) {
        return gate(held, { key: 'head-' + side + '-' + name, label: LABELS[name], icon: side === 'from' ? sample('solid', name, 'none') : sample('solid', 'none', name),
          checked: hs.length > 0 && hs.every(function (h) { return h[side] === name; }),
          action: function () {
            if (app.setEdgeAttr(eids, function (e) { var h = of(e); h[side] = name; return patchOf(h.from, h.to); }))
              app.toast((side === 'from' ? '始点' : '終点') + 'の形: ' + LABELS[name]);
          } });
      });
    }
    return [
      gate(held, { key: 'head-from', label: '始点の形', submenu: list('from') }),
      gate(held, { key: 'head-to', label: '終点の形', submenu: list('to') }),
      gate(held, { key: 'head-swap', label: '両端の形を入れ替える', action: function () { swap(app, eids); } })
    ];
  }

  return { NAMES: NAMES, LABELS: LABELS, UML: UML, of: of, shaped: shaped, patchOf: patchOf, layout: layout, draw: draw, shape: shape, sample: sample, umlItems: umlItems, endItems: endItems };
})();
