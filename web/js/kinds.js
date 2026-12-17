// Kind registry (stage 6): node kinds and edge kinds as a STRUCTURE with inheritance.
//
// A node's kind is its `type` attribute (a Y.Map key of the node). A node with no `type`, or an
// unknown one (a newer client), is read as the BASE kind 'text' (alias 'box'): the plain box that
// existed before stage 6. Everything a box can do (move, select, lock, copy/paste, undo, avatar,
// line ends, group membership, layout participation, right-click menu, style = background / frame /
// text colour / font) is defined ONCE on the base kind; a derived kind inherits all of it through
// the prototype chain and overrides only what is different:
//
//   VT.Kinds.define('memo', { parent: 'text', label: 'メモ', look: { bg: '#fff1a8' }, ... });
//
// Extension points of a node kind (every one is optional; the base kind has defaults):
//   label, createLabel, creatable      what the "xxxを作る" menu item says / whether it is offered
//   look       {bg, bcolor, bstyle, bwidth, rx}  DEFAULT look. Used where the node has no such attribute
//              (so a menu value "標準" = this kind's default). Missing attribute = the kind's look.
//   content    {text, ...}   initial content of a new node (Y.Map keys of the CONTENT, shared by avatars)
//   contentFields {k: default}  extra content keys of this kind (Yjs serialization: the keys are created
//              with these defaults by Model addNode; they are plain strings -> last writer wins per key)
//   fields     ['text', ...]  the content keys the editor can edit; the first one is the primary one
//   size(app)  {w, h}  size of a new node;  measure(text, style, n) -> {w, h}  auto size by text (base)
//   fit(n, content, style) -> {w, h}  minimum size for the content (resizable kinds: grow only)
//   resizable  true -> 4 corner handles (VT.Resize below);  keepAspect  (pictures) ratio kept unless Shift;
//              minSize(n, content) / maxSize(n, content) -> {w, h}
//              fixedOnResize  true | fn(n): a drag marks the node manual-size (n.fixed; memo, box);  fitWhen(n)  `fit` applies only then
//              wrapWidth(n) -> px | null  the text wraps at this width (richtext.js);  minHeightAt(n, content, w)  least height at width w
//              heightFollowsText(n)  a resize drag sets only the width, the height is minHeightAt (box of manual width)
//   autoWrap   (OWN property only, not inherited) the text's horizontal padding (px or fn(style)): a long text wraps at 20
//              characters' worth (richtext.js measureAuto / wrapOf). The box and the mind-map topic have it
//              rzOutset  screen px the corner handles stand OUTSIDE the box corners (polygon: a vertex handle may sit on a corner)
//   render(view, g, n, model, ui, cam)  draws the kind's face inside the node's <g> (after the base box)
//   ownLabel   true -> the base centered label is not drawn (the kind draws its own text)
//   avatar / textStyle / composite  capabilities (inherited flags): may have avatars / takes the
//              font + text colour menu / is drawn by its own renderer (group, table)
//   editor(n, field, content, cam) -> textarea geometry (world coords) or null (= over the whole node)
//   fieldAt(n, content, localPt) -> which content key a double-click at that point edits
//   enterCommits(field)  does a plain Enter finish the edit? (base yes; Markdown / lists: no, Ctrl+Enter does)
//   activate(app, id, field)  double-click / Enter. default: the text editor
//   nodeMenu(id, cp)  the WHOLE right-click menu of a node of this kind (group, table); default: the box menu built
//              from the hooks below
//   editItems(ctx, id)  menu items that start editing (default: one "編集");  extraItems(ctx, id) after "線を引く…"
//   frameOnly  true -> the style menu has only background / frame (no text styling)
//   menu(ctx, items, id)  free hook to change the node's right-click menu (called base -> derived)
//
// Edge kinds (VT.EdgeKinds) work the same way: the base kind 'line' (an edge with no `type`) holds the
// defaults (dir, style, width, color), `render` and `menu` hooks; a derived kind overrides them.
var VT = window.VT || (window.VT = {});

VT.Kinds = {
  BASE: 'text',
  aliases: Object.assign(Object.create(null), { box: 'text' }), // the tables are looked up with a type from the sheet: own names only
  specs: Object.create(null), // as defined
  resolved: {},  // spec with the prototype chain to its parent

  // spec.parent defaults to the base kind (the base itself has none)
  define: function (name, spec) {
    spec = spec || {};
    spec.name = name;
    if (name !== this.BASE && !spec.parent) spec.parent = this.BASE;
    this.specs[name] = spec;
    this.resolved = {};
    return spec;
  },

  // The resolved kind of a name / node / node mirror. Unknown / missing -> the base kind.
  get: function (t) {
    if (t && typeof t === 'object') t = t.type === 'group' && this.specs[t.gkind] && this.specs[t.gkind].groupKind ? t.gkind : t.type; // a derived group (groupkinds.js)
    t = this.aliases[t] || t;
    if (!this.specs[t]) t = this.BASE;
    var r = this.resolved[t];
    if (r) return r;
    var spec = this.specs[t], parent = spec.parent && spec.parent !== t ? this.get(spec.parent) : null;
    r = Object.create(parent || Object.prototype);
    for (var k in spec) r[k] = spec[k];
    r.name = t;
    r.parentKind = parent;
    this.resolved[t] = r;
    return r;
  },
  // base -> ... -> kind (for hooks that accumulate)
  chain: function (t) {
    var out = [], k = this.get(t);
    while (k) { out.unshift(k); k = k.parentKind; }
    return out;
  },
  // Add / override properties of a registered kind later (e.g. menus.js gives group and table their menu hook)
  extend: function (name, props) {
    Object.assign(this.specs[name], props);
    this.resolved = {};
  },
  isKind: function (n, name) { // is node n of kind `name` or derived from it?
    var k = this.get(n);
    while (k) { if (k.name === name) return true; k = k.parentKind; }
    return false;
  },
  can: function (n, cap) { return !!this.get(n)[cap]; },
  names: function () { return Object.keys(this.specs); },

  // An object-valued kind property (look, content) merged along the chain: base first, the derived kind overrides single keys.
  merged: function (t, prop) {
    var out = {};
    this.chain(t).forEach(function (k) { if (Object.prototype.hasOwnProperty.call(k, prop) && k[prop]) Object.assign(out, k[prop]); });
    return out;
  },

  // Look of a node: the node's own attributes over its kind's (inherited) default look.
  lookOf: function (n) {
    var look = Object.assign(this.merged(n && n.type, 'look'), n && n.face), out = Object.assign({}, n), k; // face: what the derived group it is in gives its members (groupkinds.js)
    for (k in look) if (out[k] == null) out[k] = look[k];
    return out;
  },

  // Merged `contentFields` (base -> derived) = the extra content keys of this kind with defaults.
  contentFieldsOf: function (t) {
    var out = {};
    this.chain(t).forEach(function (k) { if (Object.prototype.hasOwnProperty.call(k, 'contentFields')) Object.assign(out, k.contentFields); });
    return out;
  },

  // The editable content keys of a node's kind.
  fieldsOf: function (n) { return this.get(n).fields || ['text']; },
  defaultText: function (n) { var c = this.merged(n && n.type, 'content'); return c.text != null ? c.text : VT.DEFAULT_TEXT; },

  // Read one content key of node n ('text' = the main text).
  getField: function (model, n, field) {
    var c = model.doc.contents[n.contentId];
    var v = c ? c[field || 'text'] : '';
    return v == null ? '' : String(v);
  },

  // ops to add a node of kind `name` centered at (wx, wy): {content, node} for an addNode op
  newNode: function (name, wx, wy, parentId) {
    var k = this.get(name), id = VT.newId('n'), cid = VT.newId('c');
    var content = Object.assign({ id: cid }, this.merged(name, 'content'));
    var sz = k.size ? k.size(content) : this.measureText(k, content.text, VT.Text.styleOf(content), content);
    var node = { id: id, type: k.name, parentId: parentId || 'root', contentId: cid, x: wx - sz.w / 2, y: wy - sz.h / 2, w: sz.w, h: sz.h };
    return { content: content, node: node };
  },

  // The size a node should get after its content (or text style) changed to `content`:
  // {w, h, x, y} patch or null (= unchanged). Kinds with `fit` only GROW (the user's resize stays),
  // the others re-measure around their centre (the original box behaviour).
  sizeFor: function (n, content) {
    var k = this.get(n), st = VT.Text.styleOf(content), m, cx, cy;
    if (k.fit && (!k.fitWhen || k.fitWhen(n))) { // fitWhen: only some nodes of the kind are manual-size (memo: n.fixed)
      m = k.fit(n, content, st);
      var w = Math.max(n.w, m.w), h = Math.max(n.h, m.h);
      return w === n.w && h === n.h ? null : { w: w, h: h };
    }
    m = k.measure ? k.measure(content.text, st, n, content) : this.measureText(k, content.text, st, content);
    cx = n.x + n.w / 2; cy = n.y + n.h / 2;
    return { w: m.w, h: m.h, x: cx - m.w / 2, y: cy - m.h / 2 };
  },

  // May this node be resized? `resizable` is true / false, or a function (n, content) -> bool (a kind may decide per node)
  resizableOf: function (n, content) {
    var r = this.get(n).resizable;
    return typeof r === 'function' ? !!r(n, content) : !!r;
  },

  // Minimum size when the user resizes a node
  minSizeOf: function (n, content) {
    var k = this.get(n);
    if (k.minSize) return k.minSize(n, content);
    return { w: 60, h: 36 };
  },

  // Items "xxxを作る" of the canvas menu for every creatable kind except the base (which has its own item)
  createItems: function (app, wp) {
    var self = this, out = [];
    this.names().forEach(function (name) {
      var k = self.get(name);
      if (name === self.BASE || !k.creatable) return;
      out.push({ key: 'create-' + name, label: k.createLabel || (k.label + 'を作る'), action: function () {
        var id = app.createNodeAt(wp.x, wp.y, undefined, name);
        app.editor.begin(id, true);
      } });
    });
    return out;
  },

  // H0 (milestone K2): size of `text` as the kind's TEXT RENDERER measures it (plain lines, or rich runs).
  // content = the node's content (a renderer may read keys like the badge from it).
  // A kind with its own `autoWrap` (the box, a mind-map topic) wraps a long text at a set width (richtext.js measureAuto).
  measureText: function (kind, text, st, content) {
    var r = VT.TextRenderers.of(kind), pad = r.measureAuto && VT.RichText ? VT.RichText.autoPad(kind, st) : null;
    return pad != null ? r.measureAuto(text, st, content, pad) : r.measure(text, st, content);
  },

  // H0: node decorators = small extra drawings every non-composite node may get after its face (the attached
  // badge, ...). addDecorator(fn(view, g, n, model, ui, cam)); view.js calls decorate() once per node per render.
  decorators: [],
  addDecorator: function (fn) { this.decorators.push(fn); },
  decorate: function (view, g, n, model, ui, cam) {
    for (var i = 0; i < this.decorators.length; i++) this.decorators[i](view, g, n, model, ui, cam);
  },

  // A small off-screen DOM helper for kinds that must measure rendered HTML
  scratch: function () {
    if (!this._scratch) {
      var d = document.createElement('div');
      d.className = 'md-doc md-scratch';
      d.style.cssText = 'position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none;box-sizing:border-box;height:auto;max-height:none';
      document.body.appendChild(d);
      this._scratch = d;
    }
    return this._scratch;
  },

  // Cached face of a node's <g>: rebuild only when `key` changes. build(f) fills the new face <g>. The key is kept only once
  // build has finished: a build that throws is tried again on the next draw.
  face: function (view, g, key, build) {
    if (g._faceKey === key && g._face && g._face.parentNode === g) return g._face;
    g._faceKey = null;
    if (g._face && g._face.parentNode === g) g.removeChild(g._face);
    var f = g._face = view.el('g', { 'class': 'kind-face' }, g);
    build(f);
    g._faceKey = key;
    return f;
  }
};

// ---------- resizing (stage 6): ONE mechanism for every kind with `resizable: true` ----------
// A selected resizable node shows 4 corner handles (VT.Resize.render, called from view.js; the hit test and
// drag are interaction.js mode 'resize'). Dragging one resizes about the opposite corner; the node is
// soft-locked ('resize') while dragging; the new x/y/w/h go through Model.apply (one undo step per drag).
//   resizable true            offers the handles
//   keepAspect true           the aspect ratio is kept unless Shift is held (pictures); other kinds are free
//              or a function (n, content) -> true | false | 'shift'   per node; 'shift' = free, Shift keeps the ratio (block arrows, icons.js)
//   minSize(n, content)       smallest size (default 60 x 36);  maxSize(n, content)  largest (default 4000 square)
VT.Resize = {
  MAX_SIDE: 4000,
  CORNERS: ['nw', 'ne', 'se', 'sw'],
  aspectOf: function (n, k) {
    var ka = k && k.keepAspect;
    if (typeof ka === 'function') { var m = VT.app && VT.app.model, c = m && n ? m.doc.contents[n.contentId] : null; ka = ka(n, c); }
    return ka === 'shift' ? 'shift' : !!ka || !!(n && n.imgg);
  },
  // does a drag of a corner keep the aspect ratio (unless Shift)? a picture kind always; an image group (n.imgg, imagegroup.js) too
  keeps: function (n, k) { return VT.Resize.aspectOf(n, k) === true; },
  // is the ratio kept for this drag? `shift` = Shift held: it turns a keeping kind free and a 'shift' kind (block arrows) keeping
  keepsNow: function (n, k, shift) { var a = VT.Resize.aspectOf(n, k); return a === 'shift' ? !!shift : a && !shift; },
  hint: function (k, n) {
    var a = VT.Resize.aspectOf(n, k);
    return a === 'shift' ? 'ドラッグでサイズ変更（縦横自由・Shift で縦横比を保つ）' : a ? 'ドラッグでサイズ変更（縦横比を保つ・Shift で自由）' : 'ドラッグでサイズ変更';
  },

  limits: function (n, content) {
    var k = VT.Kinds.get(n), max = k.maxSize ? k.maxSize(n, content) : null;
    var lim = { min: VT.Kinds.minSizeOf(n, content), max: max || { w: this.MAX_SIDE, h: this.MAX_SIDE } };
    // minHeightAt(n, content, w): the least height at a given width (memo: the wrapped text must fit)
    if (k.minHeightAt) lim.minHAt = function (w) { return k.minHeightAt(n, content, w); };
    if (k.heightFollowsText && k.heightFollowsText(n)) lim.exactH = true; // a box of manual width: its height is its text's
    return lim;
  },

  render: function (view, g, n, ui, cam) {
    var R = VT.Resize, lk = ui.locks && ui.locks[n.id];
    var show = !!ui.selection.nodes[n.id] && Object.keys(ui.selection.nodes).length === 1 &&
      !(lk && lk.clientID !== ui.me) && ui.editingId !== n.id;
    if (!g._rz) {
      if (!show) return;
      var rz = g._rz = view.el('g', { 'class': 'rz' }), hint = R.hint(VT.Kinds.get(n), n);
      for (var i = 0; i < 4; i++) {
        var hd = view.el('rect', { 'class': 'rz-handle rz-' + R.CORNERS[i], 'data-corner': R.CORNERS[i], 'data-node-id': n.id }, rz);
        view.el('title', null, hd).textContent = hint;
      }
    }
    g._rz.style.display = show ? '' : 'none';
    if (!show) return;
    if (g._rz.parentNode !== g || g._rz.nextSibling !== g._mark) g.insertBefore(g._rz, g._mark); // above the face, below the avatar mark
    // rzOutset: the handles stand off the corners diagonally (a polygon's vertex handle on a corner would cover them, review A R5);
    // the drag keeps the grab offset (interaction.js startResize `off`), so the corner does not jump to the pointer
    var s = 9 / cam.k, o = (VT.Kinds.get(n).rzOutset || 0) / cam.k;
    var pts = { nw: [-o, -o], ne: [n.w + o, -o], se: [n.w + o, n.h + o], sw: [-o, n.h + o] };
    for (var j = 0; j < 4; j++) {
      var r = g._rz.childNodes[j], p = pts[r.getAttribute('data-corner')];
      r.setAttribute('x', p[0] - s / 2); r.setAttribute('y', p[1] - s / 2);
      r.setAttribute('width', s); r.setAttribute('height', s);
      r.setAttribute('stroke-width', 1.5 / cam.k);
    }
  },

  // New rectangle for dragging `corner` ('nw'|'ne'|'se'|'sw') of `start` {x,y,w,h} to world point `p`; the
  // opposite corner stays put. lim = {min:{w,h}, max:{w,h}}. keepAspect keeps start's aspect ratio.
  rect: function (start, corner, p, lim, keepAspect) {
    var min = lim.min, max = lim.max;
    var sx = corner.charAt(1) === 'e' ? 1 : -1, sy = corner.charAt(0) === 's' ? 1 : -1;
    var fx = sx > 0 ? start.x : start.x + start.w, fy = sy > 0 ? start.y : start.y + start.h;
    var w = sx * (p.x - fx), h = sy * (p.y - fy);
    if (!keepAspect) {
      w = Math.min(max.w, Math.max(min.w, w));
      var minH = lim.minHAt ? Math.min(max.h, Math.max(min.h, lim.minHAt(Math.round(w)))) : min.h;
      h = lim.exactH && lim.minHAt ? minH : Math.min(max.h, Math.max(minH, h));
    } else {
      var k = Math.max(w / start.w, h / start.h);
      var kmin = Math.max(min.w / start.w, min.h / start.h), kmax = Math.min(max.w / start.w, max.h / start.h);
      k = Math.min(kmax, Math.max(kmin, k));
      w = start.w * k; h = start.h * k;
    }
    w = Math.round(w); h = Math.round(h);
    return { x: sx > 0 ? fx : fx - w, y: sy > 0 ? fy : fy - h, w: w, h: h };
  },

  // The size read-out (and the Shift hint of pictures) next to the corner being dragged (screen-constant size).
  renderTip: function (view, ui, cam) {
    var t = ui.resizeTip;
    if (!t) return;
    var g = view.el('g', { 'class': 'rz-tip', transform: 'translate(' + t.x + ',' + t.y + ') scale(' + (1 / cam.k) + ')' }, view.layerGuides);
    var w = VT.Text.measureSmall(t.text) + 12;
    view.el('rect', { x: 10, y: 10, width: w, height: 20, rx: 4, ry: 4 }, g);
    view.el('text', { x: 16, y: 24 }, g).textContent = t.text;
  }
};

// ---------- rotating (icons): a kind with `rotatable: true` draws its picture turned by the node attr `rot` ----------
// `rot` = degrees clockwise, 0 < rot < 360 (missing = 0). Only the PICTURE turns (the kind's render does it, about the box
// centre); the box, its corner handles, its line anchors and the label stay axis-aligned (a turned picture keeps its box).
// A selected rotatable node shows a round handle above its centre, turned with the picture (render below); dragging it is
// interaction.js mode 'rotate' (Shift = 15° steps, one undo step per drag); 「回転を戻す」 is in the kind's menu.
VT.Rotate = {
  DIST: 26, // screen px from the box's edge to the handle
  STEP: 15, // Shift snaps to this
  of: function (n) { var r = n && +n.rot; return r && isFinite(r) ? ((r % 360) + 360) % 360 : 0; },
  // the angle (normalized, whole degrees; Shift = 15° steps) for a node whose drag started at `start` degrees, `delta` degrees turned
  angle: function (start, delta, snap) {
    var a = start + delta;
    a = snap ? Math.round(a / VT.Rotate.STEP) * VT.Rotate.STEP : Math.round(a);
    a = ((a % 360) + 360) % 360;
    return a;
  },
  // the transform that turns a w x h picture by the node's angle about its centre ('' = not turned)
  transform: function (n, w, h) { var r = VT.Rotate.of(n); return r ? 'rotate(' + r + ' ' + w / 2 + ' ' + h / 2 + ')' : ''; },

  // ---- flipping (node attrs `flipX` / `flipY`: true or missing) ----
  // The mirror is applied in the picture's OWN frame (w x h: the frame it is drawn in), inside the turn, as in PowerPoint:
  // drawn = rotate(rot) . frame placement . mirror . picture. The handle / rotate drag only know `rot`, so they work unchanged.
  // 左右反転 / 上下反転 mirror the picture AS SEEN ON SCREEN (flipPatch): the flag toggles and the turn becomes 360 - rot, so a
  // right arrow turned to point down still points down, and a ring arrow turns the other way at any angle. swapped() is the same
  // for rot and 360 - rot, so a stretched arrow's box never changes.
  flipTransform: function (n, w, h) {
    var fx = !!(n && n.flipX), fy = !!(n && n.flipY);
    return fx || fy ? 'matrix(' + (fx ? -1 : 1) + ' 0 0 ' + (fy ? -1 : 1) + ' ' + (fx ? w : 0) + ' ' + (fy ? h : 0) + ')' : '';
  },
  // the node patch for 左右反転 (axis 'x') / 上下反転 (axis 'y') of node n
  flipPatch: function (n, axis) {
    var k = axis === 'y' ? 'flipY' : 'flipX', p = {}, r = VT.Rotate.of(n);
    p[k] = n[k] ? null : true;
    if (r) p.rot = (360 - r) % 360 || null;
    return p;
  },

  // ---- pictures that stretch (block arrows, icons.js: kind hook `turnsFrame(n, content)`) ----
  // Their picture is drawn in its own frame, turned. Nearer to 90° / 270° than to 0° / 180° the frame is the box turned (h x w), so the
  // axis-aligned box (handles, line ends, selection) is where the turned picture is: a long right arrow turned 90° is a long down
  // arrow in a tall box. A turn that crosses 45° / 135° / … swaps the box's w and h about its centre (VT.Rotate.patch), so the
  // picture keeps its own length while it turns. Square boxes never swap.
  swapped: function (deg) { var a = ((deg % 360) + 360) % 360; return (a > 45 && a < 135) || (a > 225 && a < 315); },
  turnsFrame: function (n) {
    var k = n && VT.Kinds.get(n), m = VT.app && VT.app.model;
    return !!(k && k.turnsFrame && k.turnsFrame(n, m && n ? m.doc.contents[n.contentId] : null));
  },
  // {w, h, transform} of the picture of node n in its w x h box: the frame it is drawn in and how that frame is placed
  frame: function (n, w, h) {
    var r = VT.Rotate.of(n), sw = VT.Rotate.turnsFrame(n) && VT.Rotate.swapped(r);
    var fw = sw ? h : w, fh = sw ? w : h, t = r ? 'rotate(' + r + ' ' + w / 2 + ' ' + h / 2 + ')' : '';
    if (fw !== w || fh !== h) t += (t ? ' ' : '') + 'translate(' + (w - fw) / 2 + ' ' + (h - fh) / 2 + ')';
    return { w: fw, h: fh, transform: t };
  },
  // The node patch that turns n (box `start` {x, y, w, h} at angle `from`, in stored terms) to `ang` (0 = straight): rot, and for a
  // stretching picture whose swap state changes, the box with w and h swapped about the same centre.
  patch: function (n, start, from, ang) {
    var p = { rot: ang || null };
    if (!VT.Rotate.turnsFrame(n) || start.w === start.h) return p;
    if (VT.Rotate.swapped(from) !== VT.Rotate.swapped(ang)) {
      p.w = start.h; p.h = start.w;
      p.x = Math.round(start.x + (start.w - start.h) / 2); p.y = Math.round(start.y + (start.h - start.w) / 2);
    } else { p.x = start.x; p.y = start.y; p.w = start.w; p.h = start.h; } // back on the start's side within one drag
    return p;
  },
  render: function (view, g, n, ui, cam) {
    var lk = ui.locks && ui.locks[n.id];
    var show = !!ui.selection.nodes[n.id] && Object.keys(ui.selection.nodes).length === 1 &&
      !(lk && lk.clientID !== ui.me) && ui.editingId !== n.id;
    if (!g._rot) {
      if (!show) return;
      var rg = g._rot = view.el('g', { 'class': 'rot' });
      view.el('line', { 'class': 'rot-stem' }, rg);
      var hd = view.el('circle', { 'class': 'rot-handle', 'data-node-id': n.id }, rg);
      view.el('title', null, hd).textContent = 'ドラッグで回転（Shift で 15° 刻み）・右クリック「回転を戻す」で 0° に';
    }
    g._rot.style.display = show ? '' : 'none';
    if (!show) return;
    if (g._rot.parentNode !== g || g._rot.nextSibling !== g._mark) g.insertBefore(g._rot, g._mark);
    // the handle sits in the picture's "up" direction, beyond the box's corners (never on a corner handle); the stem starts at the box edge
    var d = VT.Rotate.DIST / cam.k, cx = n.w / 2, cy = n.h / 2, a = VT.Rotate.of(n) * Math.PI / 180;
    var ux = Math.sin(a), uy = -Math.cos(a);
    var edge = Math.min(Math.abs(ux) > 1e-6 ? cx / Math.abs(ux) : Infinity, Math.abs(uy) > 1e-6 ? cy / Math.abs(uy) : Infinity);
    var far = Math.max(edge + d, Math.sqrt(cx * cx + cy * cy) + d * 0.6);
    var stem = g._rot.childNodes[0], c = g._rot.childNodes[1];
    stem.setAttribute('x1', cx + ux * edge); stem.setAttribute('y1', cy + uy * edge); stem.setAttribute('x2', cx + ux * far); stem.setAttribute('y2', cy + uy * far);
    stem.setAttribute('stroke-width', 1.5 / cam.k);
    c.setAttribute('cx', cx + ux * far); c.setAttribute('cy', cy + uy * far); c.setAttribute('r', 6 / cam.k);
    c.setAttribute('stroke-width', 1.5 / cam.k);
  }
};

// ---------- text renderers (H0): how a kind's body text is measured and laid out in the node's <text> ----------
// A kind names one in its `textRenderer` (a registered name, or an object with the same two functions):
//   measure(text, style, content) -> {w, h, lines}     size the node needs for the text (content: the node's content, may be null)
//   layout(view, labelEl, text, n, style, content)     fill the node's <text class="label"> (tspans) for node n
// 'plain' = the original: one tspan per line, centered. richtext.js registers 'rich' (bold / size / colour runs).
VT.TextRenderers = {
  specs: {},
  define: function (name, r) { this.specs[name] = r; return r; },
  of: function (kind) {
    var r = kind && kind.textRenderer;
    if (typeof r === 'string') r = this.specs[r];
    return r || this.specs.plain;
  }
};
VT.TextRenderers.define('plain', {
  measure: function (text, st) { return VT.Text.measure(text, st); },
  layout: function (view, label, text, n, st) {
    while (label.firstChild) label.removeChild(label.firstChild);
    var lines = (text || '').split('\n');
    var T = VT.Text, LH = st ? st.lineH : T.LINE_H;
    var total = lines.length * LH;
    var top = (n.h - total) / 2;
    for (var i = 0; i < lines.length; i++) {
      var ts = view.el('tspan', { x: n.w / 2, y: top + LH * i + LH * 0.75 }, label);
      ts.textContent = lines[i] || '​';
    }
  }
});

// ---------- the base kind: today's box ----------
function isBox(n) { return !!n && n.type !== 'cell' && n.type !== 'row' && n.type !== 'col' && VT.Kinds.get(n).name === VT.Kinds.BASE; } // the box itself (or a node of an unknown kind), not a kind made from it
VT.Kinds.define('text', {
  label: 'ボックス', createLabel: 'ボックスを作る', creatable: true,
  look: { rx: 6 },
  content: { text: VT.DEFAULT_TEXT },
  contentFields: {},
  fields: ['text'],
  avatar: true, textStyle: true, composite: false, resizable: false, ownLabel: false, frameOnly: false,
  // the body text is drawn / measured by the kind's TEXT RENDERER (VT.TextRenderers: 'plain' here, 'rich' in richtext.js)
  textRenderer: 'plain',
  badgeable: true,   // may carry an attached badge (badges.js)
  measure: function (text, st, n, content) {
    if (n && n.fixed && isBox(n)) { // a box whose width the user set keeps it; its height is the text wrapped at that width
      var m = VT.TextRenderers.of(this).measureWrapped(text, st, content, Math.max(20, n.w - VT.Text.PAD_X * 2));
      return { w: n.w, h: m.h };
    }
    return VT.Kinds.measureText(this, text, st, content);
  },
  size: function (content) { return this.measure(content.text, VT.Text.styleOf(content), null, content); },
  // Long text wraps (richtext.js): a line longer than 20 characters' worth breaks and the box grows downwards. Own property only:
  // the kinds made from the box (memo, pill, chevron ...) do not inherit it (a mind-map topic has its own).
  autoWrap: function () { return VT.Text.PAD_X; },
  // The width of a box can be set by hand (corner handles): n.fixed, the text wraps at that width and the height follows the
  // text; right click 「自動サイズに戻す」 (menus.js) goes back. Only the box itself (these hooks are inherited, hence the checks).
  resizable: function (n) { return isBox(n); },
  fixedOnResize: function (n) { return isBox(n); },
  heightFollowsText: function (n) { return isBox(n); },
  minHeightAt: function (n, content, w) {
    if (!isBox(n)) return null;
    var st = VT.Text.styleOf(content), r = VT.TextRenderers.of(VT.Kinds.get(n));
    return r.measureWrapped ? Math.ceil(r.measureWrapped(content ? content.text || '' : '', st, content, Math.max(20, w - VT.Text.PAD_X * 2)).h) : null;
  },
  enterCommits: function () { return true; },
  fieldAt: function () { return 'text'; },
  editor: null,
  render: null
});

// groups and tables are kinds too: they inherit the node structure (lock, undo, line ends, selection,
// group membership) and switch off what makes no sense for them. They are drawn by renderGroups /
// renderTables (composite), not by the box renderer.
VT.Kinds.define('group', { label: 'グループ', creatable: false, composite: true, avatar: false, textStyle: false });
VT.Kinds.define('table', { label: '表', creatable: false, composite: true, avatar: false, textStyle: false });

// ---------- edge kinds ----------
VT.EdgeKinds = {
  BASE: 'line',
  specs: Object.create(null), // looked up with a type from the sheet: own names only
  resolved: {},
  define: function (name, spec) {
    spec = spec || {};
    spec.name = name;
    if (name !== this.BASE && !spec.parent) spec.parent = this.BASE;
    this.specs[name] = spec;
    this.resolved = {};
    return spec;
  },
  get: function (t) {
    if (t && typeof t === 'object') t = t.type;
    if (!this.specs[t]) t = this.BASE;
    var r = this.resolved[t];
    if (r) return r;
    var spec = this.specs[t], parent = spec.parent && spec.parent !== t ? this.get(spec.parent) : null;
    r = Object.create(parent || Object.prototype);
    for (var k in spec) r[k] = spec[k];
    r.name = t;
    r.parentKind = parent;
    this.resolved[t] = r;
    return r;
  },
  chain: function (t) {
    var out = [], k = this.get(t);
    while (k) { out.unshift(k); k = k.parentKind; }
    return out;
  },
  names: function () { return Object.keys(this.specs); },
  // the edge's attribute, else its kind's default
  attr: function (e, name) {
    var v = e && e[name];
    if (v != null) return v;
    for (var k = this.get(e); k; k = k.parentKind) { // the nearest kind that defines a default for this attribute
      if (Object.prototype.hasOwnProperty.call(k, 'defaults') && k.defaults && name in k.defaults) return k.defaults[name];
    }
    return undefined;
  }
};

// The base edge: a straight line with an arrowhead at the 'to' end (what every edge was before stage 6).
//   defaults: the values used when the edge has no such attribute
//   render(view, g, e, p, model)  extra drawing after the base stroke / arrow / label (none)
//   menu(ctx, items, eids)        change the edge menu (called base -> derived)
VT.EdgeKinds.define('line', {
  label: '線',
  defaults: { dir: 'forward', style: 'solid', width: 2, color: '' },
  render: null,
  menu: null,
  route: null
});

// H0: an edge kind may re-route its line: route(model, e, pts) -> a new array of points {x, y} (the first / last
// are the two ends) or a path object { pts, ... }, or nothing = unchanged. Called base -> derived through the chain; the ends, the midpoint
// (label position) and everything built on VT.Geo.edgePoints follow. The base line has none (E1 builds on this).
VT.EdgeKinds.routed = function (model, e, p) {
  if (!p || !this.get(e).route) return p; // hot path: the base line has no route
  var chain = this.chain(e), pts = p.pts, changed = false, extra = null;
  for (var i = 0; i < chain.length; i++) {
    var k = chain[i];
    if (!Object.prototype.hasOwnProperty.call(k, 'route') || !k.route) continue;
    var out = k.route(model, e, pts.slice());
    if (out && !Array.isArray(out) && out.pts) { extra = Object.assign(extra || {}, out); out = out.pts; } // a hook may also hand back a whole path object (pts + extras such as ortho / chain)
    if (out && out.length >= 2) { pts = out; changed = true; }
  }
  if (!changed) return p;
  var m = VT.Geo.pathMidpoint(pts);
  return Object.assign({}, p, extra || {}, { x1: pts[0].x, y1: pts[0].y, x2: pts[pts.length - 1].x, y2: pts[pts.length - 1].y, pts: pts, mx: m.x, my: m.y });
};
