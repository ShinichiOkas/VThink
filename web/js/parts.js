// Diagram parts (milestone K1): small node kinds for the shapes of a polished diagram. Each one is a kind of the registry
// (kinds.js) that INHERITS the box: move, select, lock, undo, sync, avatars (not the dot), lines, groups, layouts, the
// style menu (background / frame / text), resize, and the attached badge all work the same.
//
//   pill      タグ / ピル: a capsule (corner radius = half the height), text auto-sized, small font. Presets: 状態の色.
//   chevron   シェブロン帯: a "step" band (a notched arrow) in 3 colour levels, 4 directions (node attr `chev`: right|left|down|up).
//   junction  分岐点: a small dot to join / split lines (no text; resizable).
//
// They are offered in the canvas right-click menu next to メモ / 文章 / クラス (every `creatable` kind is).
var VT = window.VT || (window.VT = {});

(function () {
  var K = VT.Kinds, XNS = 'http://www.w3.org/2000/svg';

  VT.injectCss('k1-parts-css',
    // the chevron's own polygon replaces the rectangle (the rect stays as the invisible hit area)
    '.node.k-chevron .box{fill:transparent !important;stroke:none !important}' +
    '.chev-shape{fill:var(--bg,#2b7de9);stroke:var(--bc,#1f4f99);stroke-width:var(--bw,1px);stroke-linejoin:round;stroke-dasharray:var(--bd,none);stroke-linecap:var(--bcap,butt)}' +
    '.node.k-chevron.selected .chev-shape{stroke:#2b7de9;stroke-width:2.2px}' +
    '.node.k-chevron.drop-target .chev-shape{stroke:#2b7de9;stroke-width:2.5px;stroke-dasharray:4 3}' +
    '.node.k-pill .box{filter:none}');

  // ---------- size helpers: the node needs its text + padding ----------
  function rawText(kind, text, st, content) { // {tw, th}: the text block without padding (rich renderer)
    var m = K.measureText(kind, text, st, content);
    return { tw: m.tw != null ? m.tw : m.w - VT.Text.PAD_X * 2, th: m.th != null ? m.th : m.h - VT.Text.PAD_Y * 2 };
  }

  // ---------- pill ----------
  var PILL_PRESETS = [
    ['作成済み', '#dcfce7', '#30a46c', '#166534'],
    ['作成中', '#dbeafe', '#2b7de9', '#1e40af'],
    ['計画中', '#f1f2f4', '#8b93a1', '#4b5563'],
    ['別管理', '#f1e6fb', '#8e4ec6', '#5b2a86'],
    ['要確認', '#ffedd5', '#f76b15', '#9a3412']
  ];
  function pillFit(kind, text, st, content) {
    var r = rawText(kind, text, st, content);
    return { w: Math.max(36, Math.ceil(r.tw) + 24), h: Math.max(20, Math.ceil(r.th) + 6) };
  }
  K.define('pill', {
    label: 'ピル', createLabel: 'ピル（タグ）を作る', creatable: true,
    look: { bg: '#dbeafe', bcolor: '#2b7de9', bwidth: 1, rx: 10 },
    content: { text: 'タグ', fsize: 12, tcolor: '#1e40af' },
    rx: function (n) { return Math.min(n.w, n.h) / 2; }, // a capsule: radius = half the short side
    resizable: true,
    measure: function (text, st, n, content) { return pillFit(this, text, st, content); },
    size: function (content) { return pillFit(this, content.text, VT.Text.styleOf(content), content); },
    fit: function (n, content, st) { return pillFit(this, content.text, st, content); },
    minSize: function () { return { w: 24, h: 14 }; },
    menu: function (ctx, items, id) {
      var app = ctx.app, why = ctx.lockReason([id]), g = ctx.gate;
      var sub = PILL_PRESETS.map(function (p, i) {
        return g(why, { key: 'pill-preset-' + i, label: p[0], swatch: p[2], action: function () {
          app.setNodeAttr([id], { bg: p[1], bcolor: p[2] });
          app.setTextAttr([id], { tcolor: p[3] });
        } });
      });
      var at = -1;
      items.forEach(function (it, i) { if (it.key === 'border') at = i; });
      items.splice(at >= 0 ? at + 1 : items.length, 0, g(why, { key: 'pill-presets', label: '状態の色（ピル）', submenu: sub }));
    }
  });

  // ---------- chevron ----------
  var CHEV_LEVELS = [['濃い', '#1e3a8a', '#1e3a8a', '#ffffff'], ['中', '#3b82f6', '#2563eb', '#ffffff'], ['薄い', '#bfdbfe', '#93c5fd', '#1e3a8a']];
  var CHEV_DIRS = [['right', '右向き →'], ['left', '左向き ←'], ['down', '下向き ↓'], ['up', '上向き ↑']];
  function chevPoints(w, h, dir) { // the polygon of a notched arrow band
    var d, p;
    if (dir === 'down' || dir === 'up') {
      d = Math.min(w * 0.35, h / 3);
      p = dir === 'down' ? [[0, 0], [w / 2, d], [w, 0], [w, h - d], [w / 2, h], [0, h - d]]
        : [[w / 2, 0], [w, d], [w, h], [w / 2, h - d], [0, h], [0, d]];
    } else {
      d = Math.min(h * 0.35, w / 3);
      p = dir === 'left' ? [[d, 0], [w, 0], [w - d, h / 2], [w, h], [d, h], [0, h / 2]]
        : [[0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h], [d, h / 2]];
    }
    return p.map(function (q) { return q[0] + ',' + q[1]; }).join(' ');
  }
  function chevFit(kind, text, st, content) {
    var r = rawText(kind, text, st, content);
    return { w: Math.max(120, Math.ceil(r.tw) + 70), h: Math.max(44, Math.ceil(r.th) + 18) };
  }
  K.define('chevron', {
    label: 'シェブロン帯', createLabel: 'シェブロン帯を作る', creatable: true,
    look: { bg: '#3b82f6', bcolor: '#2563eb', bwidth: 1, rx: 0 },
    content: { text: 'ステップ', tcolor: '#ffffff', bold: true },
    resizable: true,
    measure: function (text, st, n, content) { return chevFit(this, text, st, content); },
    size: function (content) { return chevFit(this, content.text, VT.Text.styleOf(content), content); },
    fit: function (n, content, st) { return chevFit(this, content.text, st, content); },
    minSize: function () { return { w: 60, h: 30 }; },
    // the polygon AND the text are one face (the box rect stays as the hit area); ownLabel: the base label is not used
    ownLabel: true,
    render: function (view, g, n, model) {
      var c = model.doc.contents[n.contentId] || {}, st = VT.Text.styleOf(c), dir = n.chev || 'right';
      var key = [c.text, n.w, n.h, dir, VT.Text.styleSig(st), VT.Badges ? VT.Badges.sig(c) : ''].join('');
      K.face(view, g, key, function (f) {
        f.setAttribute('class', 'kind-face chev-face');
        view.el('polygon', { 'class': 'chev-shape', points: chevPoints(n.w, n.h, dir) }, f);
        var t = view.el('text', { 'class': 'label', 'text-anchor': 'middle' }, f);
        VT.Text.applyTo(t, st);
        t.style.fill = st.color;
        VT.TextRenderers.specs.rich.layout(view, t, c.text || '', n, st, c);
      });
    },
    menu: function (ctx, items, id) {
      var app = ctx.app, why = ctx.lockReason([id]), g = ctx.gate, n = app.model.doc.nodes[id];
      var dirs = CHEV_DIRS.map(function (d) {
        return g(why, { key: 'chev-dir-' + d[0], label: d[1], checked: (n.chev || 'right') === d[0], action: function () { app.setNodeAttr([id], { chev: d[0] === 'right' ? null : d[0] }); } });
      });
      var levels = CHEV_LEVELS.map(function (l, i) {
        return g(why, { key: 'chev-level-' + i, label: l[0], swatch: l[1], action: function () {
          app.setNodeAttr([id], { bg: l[1], bcolor: l[2] });
          app.setTextAttr([id], { tcolor: l[3] });
        } });
      });
      var at = -1;
      items.forEach(function (it, i) { if (it.key === 'border') at = i; });
      var add = [g(why, { key: 'chev-dir', label: '向き', submenu: dirs }), g(why, { key: 'chev-level', label: '色（3 段階）', submenu: levels })];
      items.splice.apply(items, [at >= 0 ? at + 1 : items.length, 0].concat(add));
    }
  });

  // ---------- junction (a dot that joins / splits lines) ----------
  K.define('junction', {
    label: '分岐点', createLabel: '分岐点を作る', creatable: true,
    look: { bg: '#4b5563', bcolor: '#4b5563', bwidth: 0, rx: 7 },
    content: { text: '' },
    avatar: false, textStyle: false, ownLabel: true, badgeable: false, frameOnly: true,
    resizable: true, keepAspect: true,
    rx: function (n) { return Math.min(n.w, n.h) / 2; },
    size: function () { return { w: 14, h: 14 }; },
    measure: function (text, st, n) { return n ? { w: n.w, h: n.h } : { w: 14, h: 14 }; },
    minSize: function () { return { w: 8, h: 8 }; },
    maxSize: function () { return { w: 60, h: 60 }; },
    activate: function () { /* nothing to type into */ },
    editItems: function () { return []; }
  });

  VT.Parts = { PILL_PRESETS: PILL_PRESETS, CHEV_LEVELS: CHEV_LEVELS, chevPoints: chevPoints };
})();
