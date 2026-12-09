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
//   resizable  true -> a grip at the bottom right;  minSize(n, content) -> {w, h}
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
  aliases: { box: 'text' },
  specs: {},     // as defined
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
    if (t && typeof t === 'object') t = t.type;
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
    var look = this.merged(n && n.type, 'look'), out = Object.assign({}, n), k;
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
    var sz = k.size ? k.size(content) : VT.Text.measure(content.text, VT.Text.styleOf(content));
    var node = { id: id, type: k.name, parentId: parentId || 'root', contentId: cid, x: wx - sz.w / 2, y: wy - sz.h / 2, w: sz.w, h: sz.h };
    return { content: content, node: node };
  },

  // The size a node should get after its content (or text style) changed to `content`:
  // {w, h, x, y} patch or null (= unchanged). Kinds with `fit` only GROW (the user's resize stays),
  // the others re-measure around their centre (the original box behaviour).
  sizeFor: function (n, content) {
    var k = this.get(n), st = VT.Text.styleOf(content), m, cx, cy;
    if (k.fit) {
      m = k.fit(n, content, st);
      var w = Math.max(n.w, m.w), h = Math.max(n.h, m.h);
      return w === n.w && h === n.h ? null : { w: w, h: h };
    }
    m = k.measure ? k.measure(content.text, st, n) : VT.Text.measure(content.text, st);
    cx = n.x + n.w / 2; cy = n.y + n.h / 2;
    return { w: m.w, h: m.h, x: cx - m.w / 2, y: cy - m.h / 2 };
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

  // Cached face of a node's <g>: rebuild only when `key` changes. build(f) fills the new face <g>.
  face: function (view, g, key, build) {
    if (g._faceKey === key && g._face && g._face.parentNode === g) return g._face;
    g._faceKey = key;
    if (g._face && g._face.parentNode === g) g.removeChild(g._face);
    var f = g._face = view.el('g', { 'class': 'kind-face' }, g);
    build(f);
    return f;
  }
};

// ---------- the base kind: today's box ----------
VT.Kinds.define('text', {
  label: 'ボックス', createLabel: 'ボックスを作る', creatable: true,
  look: { rx: 6 },
  content: { text: VT.DEFAULT_TEXT },
  contentFields: {},
  fields: ['text'],
  avatar: true, textStyle: true, composite: false, resizable: false, ownLabel: false, frameOnly: false,
  measure: function (text, st) { return VT.Text.measure(text, st); },
  size: function (content) { return VT.Text.measure(content.text, VT.Text.styleOf(content)); },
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
  specs: {},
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
  menu: null
});
