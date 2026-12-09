// The node kinds of stage 6, all defined through the registry in kinds.js (every one inherits the base
// kind 'text' = the plain box: move, select, lock, avatar, lines, groups, layouts, undo, styles, menus).
//
//   text    (base)  the box. Centered text, auto size.
//   memo            sticky note: yellow, folded corner + shadow. Short text, centered (inherits the box's editing).
//   doc             document: white "paper", thin rounded frame. Markdown is edited in a textarea and drawn
//                   rendered (headings, lists, bold ...) when not editing. Resizable.
//   class           UML class: name / properties / operations in three compartments split by rules.
//                   Properties and operations are multi-line lists (one item per line). Resizable.
//   attachment      (abstract) picture / file nodes of stage 3: image (resizable, ratio kept), file.
//   group, table    see kinds.js.
//
// A kind's DEFAULT look (look) is used where the node has no bg / bcolor / bstyle / bwidth of its own, so
// the style menu's "標準" gives the kind's colours back. Content keys of a kind (class: props, ops) live
// in the content Y.Map next to `text` (see VT.Kinds.contentFields).
var VT = window.VT || (window.VT = {});

(function () {
  var K = VT.Kinds, XHTML = 'http://www.w3.org/1999/xhtml';

  // ---------- memo ----------
  var MEMO_MIN_W = 120, MEMO_MIN_H = 84;
  K.define('memo', {
    label: 'メモ', createLabel: 'メモを作る', creatable: true,
    look: { bg: '#fff1a8', bcolor: '#cfae1a', bwidth: 1, rx: 2 },
    measure: function (text, st, n, content) {
      var m = K.measureText(this, text, st, content);
      return { w: Math.max(m.w, MEMO_MIN_W), h: Math.max(m.h, MEMO_MIN_H) };
    },
    size: function (content) { return this.measure(content.text, VT.Text.styleOf(content), null, content); },
    // the folded corner (bottom right); the shadow is CSS (.k-memo .box)
    render: function (view, g, n) {
      K.face(view, g, n.w + 'x' + n.h, function (f) {
        var s = 16, w = n.w, h = n.h;
        f.setAttribute('class', 'kind-face memo-face');
        view.el('path', { 'class': 'memo-fold', d: 'M' + (w - s) + ',' + h + ' L' + w + ',' + (h - s) + ' L' + w + ',' + h + ' Z' }, f);
      });
    }
  });

  // ---------- doc (Markdown) ----------
  K.define('doc', {
    label: '文章', createLabel: '文章を作る', creatable: true,
    look: { bg: '#ffffff', bcolor: '#8f9bad', bwidth: 1, rx: 5 },
    content: { text: '# ' + VT.DEFAULT_TEXT },
    size: function () { return { w: 300, h: 200 }; },
    resizable: true, ownLabel: true,
    enterCommits: function () { return false; }, // Enter = a new line; Ctrl+Enter / Esc / click outside commit
    minSize: function () { return { w: 160, h: 80 }; },
    // height needed to show the rendered Markdown at the node's width (grow only, see Kinds.sizeFor)
    fit: function (n, content, st) {
      var d = K.scratch();
      d.style.width = Math.max(n.w, 160) + 'px';
      d.style.fontSize = st.size + 'px';
      d.style.fontFamily = st.fontKey ? st.family : '';
      d.innerHTML = VT.Markdown.render(content.text || '');
      return { w: 0, h: Math.max(80, Math.ceil(d.scrollHeight)) };
    },
    editor: function (n, field, content, st) {
      return { x: n.x, y: n.y, w: n.w, h: n.h, align: 'left', padX: 10, padY: 8, size: st.size, lineH: Math.round(st.size * 1.5), scroll: true };
    },
    // <foreignObject> with the rendered Markdown (never editable in place; pointer events go to the box)
    render: function (view, g, n, model) {
      var c = model.doc.contents[n.contentId] || {}, st = VT.Text.styleOf(c);
      var key = [c.text, n.w, n.h, VT.Text.styleSig(st)].join('\u0001');
      K.face(view, g, key, function (f) {
        f.setAttribute('class', 'kind-face doc-face');
        var fo = view.el('foreignObject', { x: 0, y: 0, width: Math.max(1, n.w), height: Math.max(1, n.h) }, f);
        var d = document.createElementNS(XHTML, 'div');
        d.setAttribute('class', 'md-doc');
        VT.Text.applyTo(d, st);
        d.style.fontSize = st.size + 'px';
        if (st.color) d.style.color = st.color;
        d.innerHTML = VT.Markdown.render(c.text || ''); // escaped + whitelisted tags only (markdown.js)
        fo.appendChild(d);
      });
    }
  });

  // ---------- class (UML) ----------
  var CLS = { HEAD_H: 30, PAD: 6, MIN_W: 160 };
  function lineList(s) { return s ? String(s).split('\n') : ['']; }
  function classLayout(c, st) {
    var LH = st.lineH, props = lineList(c.props).length, ops = lineList(c.ops).length;
    var propsH = props * LH + CLS.PAD * 2, opsH = ops * LH + CLS.PAD * 2;
    return { LH: LH, head: CLS.HEAD_H, propsH: propsH, opsH: opsH, total: CLS.HEAD_H + propsH + opsH };
  }
  function classFit(n, c, st) {
    var L = classLayout(c, st), bold = Object.assign({}, st, { bold: true }), w = CLS.MIN_W;
    lineList(c.text).forEach(function (s) { w = Math.max(w, VT.Text.measure(s, bold).w + 16); });
    lineList(c.props).concat(lineList(c.ops)).forEach(function (s) { w = Math.max(w, VT.Text.measure(s, st).w + 8); });
    return { w: Math.ceil(w), h: L.total };
  }
  K.define('class', {
    label: 'クラス', createLabel: 'クラスを作る', creatable: true,
    look: { bg: '#e6f0fb', bcolor: '#3b6ea8', bwidth: 1, rx: 0 },
    content: { text: VT.DEFAULT_TEXT, props: '', ops: '' },
    contentFields: { props: '', ops: '' },
    fields: ['text', 'props', 'ops'],
    size: function (content) { return classFit({ w: 0 }, content, VT.Text.styleOf(content)); },
    resizable: true, ownLabel: true,
    enterCommits: function (field) { return field === 'text'; }, // lists: Enter = next item; Ctrl+Enter / Esc / click outside commit
    fit: classFit,
    // "編集" has a submenu: which compartment to edit
    editItems: function (ctx, id) {
      var app = ctx.app, g = ctx.gate, why = ctx.lockReason([id]);
      var field = function (key, label, f) { return g(why, { key: key, label: label, action: function () { app.editor.begin(id, false, f); } }); };
      return [g(why, { key: 'edit', label: '編集', submenu: [field('edit-name', '名前', 'text'), field('edit-props', 'プロパティ', 'props'), field('edit-ops', '操作', 'ops')] })];
    },
    minSize: function (n, c) { var st = VT.Text.styleOf(c); return classFit(n, c || {}, st); },
    fieldAt: function (n, c, p) {
      var L = classLayout(c || {}, VT.Text.styleOf(c));
      if (p.y < L.head) return 'text';
      return p.y < L.head + L.propsH ? 'props' : 'ops';
    },
    // compartments: name (bold, centered), properties, operations (left aligned lists)
    editor: function (n, field, c, st) {
      var L = classLayout(c, st), x = n.x, w = n.w;
      if (field === 'text') return { x: x, y: n.y, w: w, h: L.head, align: 'center', padX: 8, padY: (L.head - L.LH) / 2 - 2, size: st.size, lineH: L.LH, bold: true };
      if (field === 'props') return { x: x, y: n.y + L.head, w: w, h: L.propsH, align: 'left', padX: 8, padY: CLS.PAD - 2, size: st.size, lineH: L.LH };
      return { x: x, y: n.y + L.head + L.propsH, w: w, h: Math.max(L.opsH, n.h - L.head - L.propsH), align: 'left', padX: 8, padY: CLS.PAD - 2, size: st.size, lineH: L.LH };
    },
    render: function (view, g, n, model, ui) {
      var c = model.doc.contents[n.contentId] || {}, st = VT.Text.styleOf(c);
      var key = [c.text, c.props, c.ops, n.w, n.h, VT.Text.styleSig(st)].join('\u0001');
      K.face(view, g, key, function (f) {
        f.setAttribute('class', 'kind-face class-face');
        var L = classLayout(c, st), w = n.w, y2 = L.head + L.propsH;
        view.el('line', { 'class': 'cls-rule', x1: 0, y1: L.head, x2: w, y2: L.head }, f);
        view.el('line', { 'class': 'cls-rule', x1: 0, y1: y2, x2: w, y2: y2 }, f);
        function put(cls, x, y, text, anchor, bold) {
          var t = view.el('text', { 'class': cls, x: x, y: y }, f);
          if (anchor) t.setAttribute('text-anchor', anchor);
          VT.Text.applyTo(t, bold ? Object.assign({}, st, { bold: true }) : st);
          if (bold) t.style.fontWeight = '700';
          if (st.color) t.style.fill = st.color;
          t.textContent = text || '​';
          return t;
        }
        // name (several lines are allowed but normally one)
        var names = lineList(c.text), nTop = (L.head - names.length * L.LH) / 2;
        names.forEach(function (s, i) { put('cls-name', w / 2, nTop + L.LH * i + L.LH * 0.75, s, 'middle', true); });
        var section = function (text, top, hint) {
          if (!text) { var h = put('cls-hint', 8, top + CLS.PAD + L.LH * 0.75, hint); h.style.fill = ''; return; }
          lineList(text).forEach(function (s, i) { put('cls-line', 8, top + CLS.PAD + L.LH * i + L.LH * 0.75, s); });
        };
        section(c.props, L.head, 'プロパティ');
        section(c.ops, y2, '操作');
      });
    }
  });

  // ---------- attachments (stage 3): picture and file nodes ----------
  K.define('attachment', {
    label: '添付', creatable: false, textStyle: false, frameOnly: true,
    render: function (view, g, n, model) { VT.Attach.renderFace(view, g, n, model); },
    activate: function (app, id) { VT.Attach.open(id); },
    editItems: function (ctx, id) {
      var n = ctx.app.model.node(id);
      return [{ key: 'edit', label: n.type === 'image' ? '開く（新しいタブ）' : '取り出す（ダウンロード）', action: function () { VT.Attach.open(id); } }];
    },
    extraItems: function (ctx, id) {
      var n = ctx.app.model.node(id);
      return [{ separator: true },
        { key: 'download', label: n.type === 'image' ? 'ダウンロード' : '開く／ダウンロード', action: function () { VT.Attach.download(id); } }];
    }
  });
  // a picture can be resized (corner handles, VT.Resize in kinds.js): ratio kept unless Shift, shortest side 24 (the floor of a new picture)
  K.define('image', { parent: 'attachment', label: '画像', resizable: true, keepAspect: true,
    minSize: function () { return { w: 24, h: 24 }; } });
  // a file node can be resized too: tall enough (thumbs.js MIN_H) it shows a thumbnail card (the picture keeps its ratio inside)
K.define('file', { parent: 'attachment', label: 'ファイル', resizable: true,
  minSize: function () { return { w: 120, h: 52 }; } });

})();
