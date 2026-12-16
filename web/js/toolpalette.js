// Tool palette (left side, vertical): the main "create" operations as buttons.
//
//   Press a button -> click the sheet to place (a box of that kind / a table), drag a rectangle (枠), or click the
//   source box and then the target (線). Shift+click on a kind's button keeps the tool (place several in a row).
//   Esc (or the 選択 button) goes back to the plain select tool. The right-click menu stays as it was.
//
// The kind buttons are built FROM THE KIND REGISTRY (VT.Kinds, kinds.js): every `creatable` kind gets one, so a new
// kind added with VT.Kinds.define({... creatable: true}) shows up here with no change in this file (call
// VT.ToolPalette.refresh() when a kind is defined after this script ran). A kind may carry `paletteGlyph`
// ('dot' | 'capsule' | 'chevron' | 'class' | 'doc' | 'memo' | 'box') to choose its picture; otherwise the picture
// is a rounded rectangle in the kind's default look.
//
// How it takes the click: a capture-phase pointerdown/pointerup on the sheet svg while a tool is active (the same way
// frames.js takes the drag of "枠を描く…"), so the sheet's own handlers never see that click. The action runs on the
// release, so a box placed by it is not disturbed by the rest of the same click.
var VT = window.VT || (window.VT = {});

VT.ToolPalette = (function () {
  var NS = 'http://www.w3.org/2000/svg';
  var P = { tool: null, sticky: false, root: null, buttons: {}, custom: [] };
  var pending = null; // what the pointerdown of the current click decided: {tool, kind, id}

  var GLYPHS = { junction: 'dot', pill: 'capsule', chevron: 'chevron', 'class': 'class', doc: 'doc', memo: 'memo' };

  // ---------- the pictures ----------
  function svgEl(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function glyph(kindName) {
    var k = VT.Kinds.get(kindName), look = VT.Kinds.merged(kindName, 'look');
    var bg = look.bg || '#ffffff', bc = look.bcolor || '#5b6677';
    var shape = k.paletteGlyph || GLYPHS[kindName] || 'box';
    var s = svgEl('svg', { viewBox: '0 0 28 20', 'class': 'tp-glyph', width: 28, height: 20 });
    var common = { fill: bg, stroke: bc, 'stroke-width': 1.3 };
    function attrs(o) { return Object.assign({}, common, o); }
    if (shape === 'dot') svgEl('circle', attrs({ cx: 14, cy: 10, r: 4.5, fill: look.bg || '#4b5563' }), s);
    else if (shape === 'capsule') svgEl('rect', attrs({ x: 3, y: 5, width: 22, height: 10, rx: 5 }), s);
    else if (shape === 'chevron') svgEl('polygon', attrs({ points: '2,3 21,3 26,10 21,17 2,17 7,10' }), s);
    else if (shape === 'class') {
      svgEl('rect', attrs({ x: 3, y: 2, width: 22, height: 16 }), s);
      svgEl('line', { x1: 3, y1: 7, x2: 25, y2: 7, stroke: bc, 'stroke-width': 1 }, s);
      svgEl('line', { x1: 3, y1: 12, x2: 25, y2: 12, stroke: bc, 'stroke-width': 1 }, s);
    } else if (shape === 'doc') {
      svgEl('rect', attrs({ x: 4, y: 2, width: 20, height: 16, rx: 2 }), s);
      [6, 9.5, 13].forEach(function (y) { svgEl('line', { x1: 7, y1: y, x2: 21, y2: y, stroke: bc, 'stroke-width': 1 }, s); });
    } else if (shape === 'memo') {
      svgEl('path', attrs({ d: 'M3,3 H25 V13 L19,18 H3 Z', rx: 1 }), s);
      svgEl('path', { d: 'M19,18 V13 H25', fill: 'none', stroke: bc, 'stroke-width': 1 }, s);
    } else svgEl('rect', attrs({ x: 3, y: 3, width: 22, height: 14, rx: Math.min(6, look.rx != null ? look.rx : 3) }), s);
    return s;
  }
  var EXTRA_GLYPHS = {
    select: function (s) { svgEl('path', { d: 'M8,3 L8,16 L11.5,12.8 L14,18 L16,17 L13.6,12 L18.5,11.6 Z', fill: '#2d3748', stroke: '#fff', 'stroke-width': 0.8, 'stroke-linejoin': 'round' }, s); },
    table: function (s) {
      svgEl('rect', { x: 3, y: 2, width: 22, height: 16, fill: '#fff', stroke: '#5b6677', 'stroke-width': 1.3 }, s);
      [[3, 7.3, 25, 7.3], [3, 12.6, 25, 12.6], [10.3, 2, 10.3, 18], [17.6, 2, 17.6, 18]].forEach(function (l) { svgEl('line', { x1: l[0], y1: l[1], x2: l[2], y2: l[3], stroke: '#5b6677', 'stroke-width': 1 }, s); });
    },
    frame: function (s) { svgEl('rect', { x: 3, y: 2.5, width: 22, height: 15, rx: 3, fill: 'rgba(43,125,233,0.08)', stroke: '#2b7de9', 'stroke-width': 1.3, 'stroke-dasharray': '3 2' }, s); },
    link: function (s) {
      svgEl('line', { x1: 6, y1: 15, x2: 21, y2: 5, stroke: '#5b6677', 'stroke-width': 1.6 }, s);
      svgEl('polygon', { points: '22.5,4 17.5,4.6 20.6,8.8', fill: '#5b6677' }, s);
      svgEl('circle', { cx: 5.5, cy: 15.5, r: 2.3, fill: '#fff', stroke: '#5b6677', 'stroke-width': 1.2 }, s);
    },
    icons: function (s) {
      svgEl('circle', { cx: 14, cy: 8, r: 4.5, fill: '#ffd166', stroke: '#b7791f', 'stroke-width': 1.2 }, s);
      svgEl('path', { d: 'M9,15.5 Q14,12 19,15.5', fill: 'none', stroke: '#b7791f', 'stroke-width': 1.4, 'stroke-linecap': 'round' }, s);
    }
  };
  function extraGlyph(key) {
    var s = svgEl('svg', { viewBox: '0 0 28 20', 'class': 'tp-glyph', width: 28, height: 20 });
    EXTRA_GLYPHS[key](s);
    return s;
  }

  // Drawing tools of other modules (shapetools.js: 直線 / 多角形 / 折れ線): P.addTool({key, label, tip, glyph(), arm(app, sticky), disarm(app)}).
  // A custom tool takes the presses of the sheet itself (capture listeners of its own, like frames.js); this file only lights its
  // button, shows the placing cursor and calls disarm() when the tool is left (another tool, Esc, 選択).
  P.addTool = function (it) { P.custom = P.custom.filter(function (c) { return c.key !== it.key; }).concat([it]); P.refresh(); };
  function customOf(key) { for (var i = 0; i < P.custom.length; i++) if (P.custom[i].key === key) return P.custom[i]; return null; }

  // ---------- the items ----------
  // {key, label, tip, glyph(), kind}: the select tool, the registry's creatable kinds, then the fixed operations
  function items() {
    var out = [{ key: 'select', label: '選択', tip: '選択（ふつうの操作）に戻す（Esc）', glyph: function () { return extraGlyph('select'); } }];
    VT.Kinds.names().forEach(function (name) {
      var k = VT.Kinds.get(name);
      if (!k.creatable) return;
      out.push({ key: 'kind-' + name, kind: name, label: k.label,
        tip: k.label + 'を置く（押してから、置きたい所をクリック。Shift+クリックで続けて置く）',
        glyph: function () { return glyph(name); } });
    });
    out.push({ key: 'table', label: '表', tip: '表（3行×3列）を置く（押してから、置きたい所をクリック。Shift+クリックで続けて置く）', glyph: function () { return extraGlyph('table'); } });
    out.push({ key: 'frame', label: '枠', tip: '枠を描く（押してから、空白をドラッグ。クリックだけなら標準の大きさ）', glyph: function () { return extraGlyph('frame'); } });
    VT.GroupKinds.names().forEach(function (name) { // derived groups (groupkinds.js): a mind map ...
      var k = VT.Kinds.get(name);
      if (k.create) out.push({ key: 'kind-' + name, kind: name, label: k.label, tip: k.tip || k.label + 'を置く（押してから、置きたい所をクリック）', glyph: function () {
        var s = svgEl('svg', { viewBox: '0 0 28 20', 'class': 'tp-glyph', width: 28, height: 20 });
        if (k.glyph) k.glyph(s, svgEl);
        return s;
      } });
    });
    P.custom.forEach(function (c) { out.push(c); });
    out.push({ key: 'link', label: '線', tip: '線を引く（押してから、元の箱か線をクリック→つなぐ先の箱か線をクリック。空白なら新しい箱）', glyph: function () { return extraGlyph('link'); } });
    out.push({ key: 'icons', label: 'アイコン', tip: 'アイコンのパレットを開く／閉じる（クリックで置く・ドラッグで好きな位置へ）', glyph: function () { return extraGlyph('icons'); } });
    return out;
  }

  P.build = function () {
    var root = P.root;
    if (!root) {
      root = P.root = document.createElement('div');
      root.id = 'tool-palette';
      root.className = 'tool-palette';
      root.setAttribute('role', 'toolbar');
      root.setAttribute('aria-label', 'ツールパレット');
      document.body.appendChild(root);
    }
    while (root.firstChild) root.removeChild(root.firstChild);
    P.buttons = {};
    items().forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'tp-btn';
      b.tabIndex = -1; // keys (Space / Enter) stay with the sheet
      b.setAttribute('data-tool', it.key);
      b.title = it.tip;
      b.appendChild(it.glyph());
      var t = document.createElement('span');
      t.className = 'tp-label';
      t.textContent = it.label;
      b.appendChild(t);
      b.addEventListener('mousedown', function (e) { e.preventDefault(); }); // do not take the focus from the sheet / editor
      b.addEventListener('click', function (e) { P.choose(it, e.shiftKey); });
      root.appendChild(b);
      P.buttons[it.key] = b;
    });
    P.sync();
  };
  P.refresh = function () { if (VT.app) P.build(); };

  // ---------- state ----------
  function app() { return VT.app; }
  P.sync = function () {
    var a = app(), armedFrame = !!(a && a.frames && a.frames.isArmed());
    if (P.tool === 'frame' && !armedFrame) P.tool = null; // the frame was drawn (or Esc) in frames.js
    var active = P.tool || (armedFrame ? 'frame' : 'select'); // "枠を描く…" from the menu lights the button too
    Object.keys(P.buttons).forEach(function (k) {
      var on = k === active;
      P.buttons[k].classList.toggle('on', on);
      P.buttons[k].setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (a && a.svg) a.svg.classList.toggle('tool-armed', !!P.tool && P.tool !== 'frame');
  };
  P.cancel = function (quiet) {
    var a = app();
    if (P.tool === 'frame' && a && a.frames && a.frames.disarm) a.frames.disarm();
    var ct = customOf(P.tool);
    if (ct && ct.disarm) ct.disarm(a);
    P.tool = null; P.sticky = false; pending = null;
    P.sync();
    if (!quiet && a) a.requestRender();
  };
  P.choose = function (it, shift) {
    var a = app();
    if (!a) return;
    if (it.key === 'icons') { if (VT.IconPalette) VT.IconPalette.toggle(); return; } // not a placing tool: its own panel
    if (a.interaction && a.interaction.mode === 'link') a.interaction.cancel(); // a half-drawn menu line
    if (a.editor.isEditing()) a.editor.commit();
    if (P.tool === 'frame' && a.frames.disarm) a.frames.disarm();
    if (a.frames.isArmed() && a.frames.disarm) a.frames.disarm();
    var cur = customOf(P.tool);
    if (cur && cur.disarm) cur.disarm(a); // leaving a drawing tool drops what it had half drawn
    if (it.key === 'select') { P.cancel(); return; }
    if (it.arm) { P.tool = it.key; P.sticky = !!shift; it.arm(a, !!shift); P.sync(); return; }
    P.tool = it.key; P.sticky = !!shift && (it.kind || it.key === 'table') ? true : false;
    if (it.key === 'frame') a.frames.arm(); // frames.js takes the drag
    else if (it.key === 'link') a.toast('元の箱か線をクリックしてください（Esc でやめる）');
    else a.toast(it.label + 'を置く場所をクリックしてください（Esc でやめる）');
    P.sync();
  };

  // ---------- the sheet click while a tool is active ----------
  function toWorld(e) { var ia = app().interaction; return ia.toWorld(ia.screenPt(e)); }
  function active() { // does the palette take this press? (not while another gesture of the sheet is going)
    var a = app();
    if (!a || !P.tool || P.tool === 'frame' || customOf(P.tool)) return false;
    if (a.frames.isArmed()) { P.cancel(true); return false; }
    return !a.interaction.mode;
  }

  function onDown(e) {
    if (e.button !== 0 || !active()) return;
    var a = app();
    e.preventDefault(); e.stopPropagation(); // the sheet's own handlers (move / marquee / link) never see this press
    pending = { tool: P.tool, sticky: P.sticky, kind: null, id: null };
    if (P.tool.indexOf('kind-') === 0) pending.kind = P.tool.slice(5);
    if (P.tool === 'link') {
      var h = a.interaction.hit(e.target), id = h.nodeId || (h.kind === 'edge' ? h.edgeId : null);
      if (!id || ['node', 'group', 'handle', 'band', 'tpart', 'edge'].indexOf(h.kind) < 0) { pending = null; a.toast('線の元になる箱か線をクリックしてください'); return; }
      pending.id = id;
    }
    if (a.editor.isEditing()) a.editor.commit();
  }
  function onUp(e) {
    if (!pending) return;
    var a = app(), p = pending;
    pending = null;
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    var wp = toWorld(e);
    a.history.mark();
    if (p.tool === 'link') {
      P.cancel(true);
      a.interaction.startLinkFrom(p.id, e.clientX, e.clientY); // the next click drops it (interaction.js)
      return;
    }
    if (!p.sticky) P.cancel(true);
    if (p.kind && VT.Kinds.get(p.kind).groupKind) VT.Kinds.get(p.kind).create(a, wp);
    else if (p.kind) {
      var id = a.createNodeAt(wp.x, wp.y, undefined, p.kind);
      a.editor.begin(id, true);
    } else if (p.tool === 'table') {
      a.createTable(3, 3, wp);
    }
    P.sync();
    a.requestRender();
  }

  function install() {
    var a = app();
    if (!a) return;
    a.toolPalette = P;
    a.svg.addEventListener('pointerdown', onDown, true);
    a.svg.addEventListener('pointerup', onUp, true);
    window.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (P.tool && P.tool !== 'frame' && !a.editor.isEditing()) { e.preventDefault(); P.cancel(); a.toast('ツールを解除しました'); }
      setTimeout(P.sync, 0); // frames.js may have disarmed the frame tool on this same Esc
    }, true);
    window.addEventListener('pointerup', function () { setTimeout(P.sync, 0); }, true); // a frame was drawn
    P.build();
  }

  // main.js (the app) runs before this file's DOMContentLoaded work: VT.app exists once the scripts have run
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install);
  else install();
  return P;
})();
