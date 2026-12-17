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

  // 「自動サイズに戻す」 of a node of manual size (n.fixed: a memo, a box whose width was set): right after "枠線"
  function autoSizeItem(ctx, items, id) {
    var app = ctx.app, n = app.model.node(id);
    if (!n || !n.fixed) return;
    var why = ctx.lockReason([id]), at = -1;
    items.forEach(function (it, i) { if (it.key === 'border') at = i; });
    items.splice(at >= 0 ? at + 1 : items.length, 0, ctx.gate(why, { key: 'memo-auto', label: '自動サイズに戻す', action: function () {
      var cur = app.model.node(id);
      if (!cur) return;
      var sp = K.sizeFor(Object.assign({}, cur, { fixed: null }), app.model.doc.contents[cur.contentId] || {}) || {}; // re-measured around its centre
      app.model.apply({ type: 'updateNode', id: id, patch: Object.assign({ fixed: null }, sp) });
      app.requestRender();
    } }));
  }
  // the box itself (badges.js keeps this hook when it adds its own)
  K.extend('text', { menu: function (ctx, items, id) { var n = ctx.app.model.node(id); if (n && K.get(n).name === K.BASE) autoSizeItem(ctx, items, id); } });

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
    // Manual size: dragging a corner handle (VT.Resize, kinds.js) sets n.fixed. A manual-size memo keeps its w / h, WRAPS its text at
    // its width (richtext.js, wrapWidth) and may not get lower than the wrapped text needs (minHeightAt); editing the text
    // only grows it (fitWhen -> fit). An auto-size memo (no n.fixed) is exactly what it was: its width follows the text.
    resizable: true, fixedOnResize: true,
    minSize: function () { return { w: 72, h: 36 }; },
    fitWhen: function (n) { return !!n.fixed; },
    wrapWidth: function (n) { return n.fixed ? Math.max(20, n.w - VT.Text.PAD_X * 2) : null; },
    minHeightAt: function (n, content, w) {
      var m = VT.TextRenderers.specs.rich.measureWrapped(content ? content.text || '' : '', VT.Text.styleOf(content), content, Math.max(20, w - VT.Text.PAD_X * 2));
      return Math.ceil(m.h);
    },
    fit: function (n, content, st) {
      var m = VT.TextRenderers.specs.rich.measureWrapped(content.text || '', st, content, Math.max(20, n.w - VT.Text.PAD_X * 2));
      return { w: 0, h: Math.ceil(m.h) };
    },
    menu: function (ctx, items, id) { autoSizeItem(ctx, items, id); },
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
  // Inner nodes (inner.js) on a rendered page: render the text once more with sentinels at the range borders (Markdown.renderMarked),
  // take the sentinels out of the DOM again and ask a DOM Range for the rectangles. Done in a hidden copy of the page with the node's
  // width and font, so it needs neither the drawn face nor the camera; the page itself is rendered from the text without markers.
  var docMeasure = null;
  function docInnerRects(n, c, st) {
    var html = VT.Markdown.renderMarked(c.text || '');
    if (!html) return {};
    if (!docMeasure) {
      docMeasure = document.createElement('div');
      docMeasure.className = 'md-doc md-scratch';
      docMeasure.style.cssText = 'position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none;box-sizing:border-box;height:auto;max-height:none';
      document.body.appendChild(docMeasure);
    }
    var d = docMeasure;
    d.style.width = Math.max(1, n.w) + 'px';
    VT.Text.applyTo(d, st);
    d.style.fontSize = st.size + 'px';
    d.innerHTML = html;
    var tw = document.createTreeWalker(d, NodeFilter.SHOW_TEXT), tn, texts = [], pend = {}, out = {};
    while ((tn = tw.nextNode())) texts.push(tn);
    texts.forEach(function (t) {
      var re = /([])([a-z0-9]+)/g, m, removed = 0, data = t.data;
      while ((m = re.exec(data))) {
        var rec = pend[m[2]] = pend[m[2]] || {}, at = [t, m.index - removed];
        removed += m[0].length;
        if (m[1] === '') rec.s = at; else rec.e = at;
      }
      if (removed) t.data = data.replace(/[][a-z0-9]+/g, '');
    });
    var o = d.getBoundingClientRect();
    Object.keys(pend).forEach(function (id) {
      var p = pend[id];
      if (!p.s || !p.e) return;
      var r = document.createRange();
      try { r.setStart(p.s[0], p.s[1]); r.setEnd(p.e[0], p.e[1]); } catch (err) { return; }
      var rows = [];
      Array.prototype.slice.call(r.getClientRects()).forEach(function (q) {
        if (q.width < 0.5 || q.height < 0.5) return;
        var box = { x: q.left - o.left, y: q.top - o.top, w: q.width, h: q.height }, last = rows[rows.length - 1];
        if (last && Math.abs(last.y - box.y) < Math.max(3, box.h / 2)) { // another piece of the same row (<strong>, <code> ...)
          var x1 = Math.max(last.x + last.w, box.x + box.w); last.x = Math.min(last.x, box.x); last.w = x1 - last.x;
          last.h = Math.max(last.h, box.h);
        } else rows.push(box);
      });
      if (rows.length) out[id] = rows;
    });
    d.innerHTML = '';
    return out;
  }
  K.define('doc', {
    innerRects: docInnerRects,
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
  function lineList(s) { return s ? VT.Inner.strip(s).split('\n') : ['']; } // without the inner-node markers (inner.js): they are never drawn or measured
  // Inner nodes (inner.js) of a class: ranges inside the name / the property list / the operation list. One rect per row the range
  // covers, placed where the compartment draws that row (name: bold, centred; lists: left aligned at x = 8).
  function classInnerRects(n, c, st) {
    var out = {}, L = classLayout(c, st), RT = VT.RichText, bold = Object.assign({}, st, { bold: true });
    var tops = { text: null, props: L.head + CLS.PAD, ops: L.head + L.propsH + CLS.PAD };
    ['text', 'props', 'ops'].forEach(function (f) {
      var sp = VT.Inner.split(c[f] == null ? '' : c[f]);
      if (!sp.marks.length) return;
      var lines = sp.text.split('\n'), top0 = f === 'text' ? (L.head - lines.length * L.LH) / 2 : tops[f], ls = 0, b = f === 'text' ? bold : st;
      var wOf = function (s) { return RT.textWidth(s, b.size, b.bold, b.italic, b.family); };
      lines.forEach(function (line, i) {
        var le = ls + line.length, base = f === 'text' ? n.w / 2 - wOf(line) / 2 : 8;
        sp.marks.forEach(function (m) {
          var a = Math.max(m.s, ls), z = Math.min(m.e, le);
          if (z <= a) return;
          var x0 = base + wOf(line.slice(0, a - ls)), x1 = base + wOf(line.slice(0, z - ls));
          if (x1 - x0 < 0.5) return;
          (out[m.id] = out[m.id] || []).push({ x: x0, y: top0 + L.LH * i, w: x1 - x0, h: L.LH });
        });
        ls = le + 1;
      });
    });
    return out;
  }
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
    innerRects: classInnerRects,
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
      var n = ctx.app.model.node(id), c = ctx.app.model.doc.contents[n.contentId];
      var out = [{ separator: true },
        { key: 'download', label: n.type === 'image' ? 'ダウンロード' : '開く／ダウンロード', action: function () { VT.Attach.download(id); } }];
      if (n.type === 'file' && VT.Icons && VT.Thumbs && VT.Thumbs.kindOf(c) === 'svg') { // a small plain SVG can be turned into an icon node (strict sanitizing; the colour / resize / マイアイコン features)
        var why = ctx.lockReason([id], false);
        out.push(ctx.gate(why, { key: 'to-icon', label: 'アイコンにする（SVG をサニタイズして置き換え）', action: function () { VT.Icons.fileNodeToIcon(id); } }));
      }
      if (VT.GuestFiles) out = out.concat(VT.GuestFiles.menuItems(n, c)); // host page only: a guest's file (ダウンロードフォルダで開く / Office でサムネイル)
      return out;
    }
  });
  // a picture can be resized (corner handles, VT.Resize in kinds.js): ratio kept unless Shift, shortest side 24 (the floor of a new picture)
  K.define('image', { parent: 'attachment', label: '画像', resizable: true, keepAspect: true,
    minSize: function () { return { w: 24, h: 24 }; } });
  // every file node is resizable by its corners, like a picture but with a free ratio (VT.Resize, kinds.js):
  //   a .md / .html shown as a document (docview.js): a scrollable viewer, the user sizes it to read (min 160 x 120, as before)
  //   any other file: a node at least Thumbs.MIN_H (90) tall is a card whose picture / first lines / big icon fit the new box
  //   (thumbs.js layoutCard, ratio kept); a lower one is the one-line row (icon + name + size). One minimum for both
  //   (FILE_MIN) so a drag may cross from row to card and back (the limits are read again at every move).
  // 「元の大きさに戻す」 (right-click) gives back the size a new node of the file gets (VT.Attach.defaultFileSize); one undo step.
  var FILE_MIN = { w: 120, h: 44 };
  function fileDefault(n, c) {
    if (!c || !VT.Attach.okHash(c.hash)) return { w: Math.max(n.w, 180), h: VT.Attach.FILE_H };
    // a card of a kind that has thumbnails: the card size, whatever this viewer's Office / thumbnail settings are (an untouched card offers no reset)
    if (VT.Thumbs && VT.Thumbs.kindOf(c) && n.h >= VT.Thumbs.MIN_H) return { w: VT.Thumbs.BIG.w, h: VT.Thumbs.BIG.h };
    return VT.Attach.defaultFileSize(c.name, c.mime, c.size, false);
  }
  K.define('file', { parent: 'attachment', label: 'ファイル',
    resizable: true,
    minSize: function (n, c) { return VT.DocView && VT.DocView.isView(n, c) ? VT.DocView.MIN : FILE_MIN; },
    menu: function (ctx, items, id) {
      var app = ctx.app, n = app.model.node(id), c = n && app.model.doc.contents[n.contentId];
      if (!n || (VT.DocView && VT.DocView.isView(n, c))) return; // a document page keeps its menu as it was (docview.js)
      var d = fileDefault(n, c);
      if (d.w === n.w && d.h === n.h) return;
      var why = ctx.lockReason([id]), at = -1;
      items.forEach(function (it, i) { if (it.key === 'download') at = i; });
      items.splice(at >= 0 ? at + 1 : items.length, 0, ctx.gate(why, { key: 'file-size-reset', label: '元の大きさに戻す', action: function () {
        var cur = app.model.node(id);
        if (!cur) return;
        var s = fileDefault(cur, app.model.doc.contents[cur.contentId]);
        app.model.apply({ type: 'updateNode', id: id, patch: { w: s.w, h: s.h } }); // the top-left corner stays
        app.requestRender();
      } }));
    }
  });

})();
