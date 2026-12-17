// Images and file attachments (stage 3).
//
// - Drop files on the canvas, paste them (Ctrl+V), or use the toolbar button:
//   png/jpeg/gif/webp become image nodes, anything else a file node (icon + name + size).
//   In a mind map they become topics: Ctrl+V = under the selected topic, else (and a drop) at the pointer, like any box (groupkinds.js `place`).
// - Ctrl+V with plain text makes a text box with that text at the mouse position.
// - The bytes go to the host (POST /blob?sheet=..., content-addressed by SHA-256) BEFORE
//   the node is added, so everyone who sees the node can fetch them (GET /blob/<hash>).
// - The Y.Doc content holds only {kind, hash, name, mime, size, w, h} (w, h = natural
//   picture size). The node is an ordinary box (type 'image' | 'file'): it moves, links,
//   snaps, locks, deletes and undoes like a text box. Its picture/icon is drawn by
//   renderFace() on top of the box, after the box's own children, with no pointer events.
var VT = window.VT || (window.VT = {});

VT.Attach = {
  MAX_SIDE: 320, // longest side of a new image node on the canvas (world units)
  maxBytes: 50 * 1024 * 1024, // replaced by the host's limit (/api/ping)
  IMAGE_MIMES: { 'image/png': 1, 'image/jpeg': 1, 'image/gif': 1, 'image/webp': 1 },
  FILE_H: 52,
  FILE_HINT: '・ダブルクリックで取り出す',
  lastClient: null,

  // The hash comes from the shared drawing (a guest can write anything there): only a real SHA-256 ever becomes a URL.
  // Every caller checks okHash first; a bad one is drawn as a broken-file card and never requested (C-01).
  HASH_RE: /^[0-9a-f]{64}$/,
  okHash: function (h) { return typeof h === 'string' && VT.Attach.HASH_RE.test(h); },

  blobUrl: function (c, download) {
    var u = '/blob/' + (VT.Attach.okHash(c.hash) ? c.hash : 'invalid') + '?sheet=' + encodeURIComponent(VT.app.sheet);
    if (download) u += '&dl=1&name=' + encodeURIComponent(c.name || 'file');
    return u;
  },

  fmtSize: function (n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  },

  // Draw the picture / file icon of an attachment node inside its <g class="node">.
  renderFace: function (view, g, n, model) {
    var c = model.doc.contents[n.contentId];
    if (!c || !c.hash) return;
    if (!VT.Attach.okHash(c.hash)) { VT.Attach.renderBroken(view, g, n, c); return; }
    // a picture only needs its size attributes updated while it is being resized (recreating the
    // <image> would reload it); a file node's icon/name is laid out for its size, so it is redrawn
    // a file node tall enough is a thumbnail card (thumbs.js: svg / text / video / Office ...); a short one is the classic icon + name row
    // a .md / .html file node tall enough shows the DOCUMENT itself, scrollable (docview.js); until it is read: the card with a spinner
    var dv = VT.DocView && VT.DocView.isView(n, c) ? VT.DocView.get(c) : null, dvOk = !!dv && dv.state === 'ok';
    var card = n.type === 'file' && VT.Thumbs && n.h >= VT.Thumbs.MIN_H, th = card ? (dv ? { state: dv.state, kind: dv.kind, id: dv.id } : VT.Thumbs.get(c)) : null;
    var guest = !!(VT.GuestFiles && VT.GuestFiles.isGuest(c.hash)); // the host's page: a file a guest added gets a 「ゲストから」 mark (guestfiles.js)
    // every file node is resizable (nodekinds.js 'file'): a card / document page is laid out again in place (no rebuild while dragging);
    // the one-line row is cheap and redrawn for its size
    var key = c.hash + '|' + n.type + (n.type === 'image' || dvOk || card ? '' : '|' + n.w + '|' + n.h) + (card ? '|card' + (th ? th.id + th.state : '') : '') + (dvOk ? '|dv' : '') + (guest ? '|guest' : '');
    if (n.type === 'image' && g._faceKey === key && g._img) {
      g._img.setAttribute('width', Math.max(1, n.w - 4)); g._img.setAttribute('height', Math.max(1, n.h - 4));
      return;
    }
    if (dvOk && g._faceKey === key && g._dv) { VT.DocView.resize(g._dv, n); return; } // a resized page: no rebuild (scroll position / loaded page stay)
    if (card && !dvOk && g._faceKey === key && g._card) { // a resized thumbnail card: the parts move, the picture is not loaded again
      if (g._cardWH !== n.w + 'x' + n.h) { g._cardWH = n.w + 'x' + n.h; VT.Thumbs.layoutCard(g._card, n, VT.Attach.caption(c, n)); }
      return;
    }
    if (g._faceKey === key) return;
    g._faceKey = key;
    g._dv = null; g._card = null;
    if (g._face) g.removeChild(g._face);
    var f = g._face = view.el('g', { 'class': 'att-face att-' + n.type, 'data-hash': c.hash }, g);
    if (dvOk) {
      f.setAttribute('data-thumb', 'doc'); f.setAttribute('data-thumb-kind', 'doc-' + dv.kind);
      g._dv = VT.DocView.render(view, f, n, c, dv, VT.Attach.caption(c, n));
    } else if (n.type === 'image') {
      var pad = 2;
      var img = view.el('image', {
        'class': 'att-img', x: pad, y: pad, width: Math.max(1, n.w - pad * 2), height: Math.max(1, n.h - pad * 2),
        preserveAspectRatio: 'xMidYMid meet', href: VT.Attach.blobUrl(c, false)
      }, f);
      g._img = img;
      img.addEventListener('load', function () { img.setAttribute('data-loaded', '1'); });
      img.addEventListener('error', function () { img.setAttribute('data-error', '1'); });
    } else if (card) {
      f.setAttribute('data-thumb', th ? th.state : 'none');
      if (th && th.kind) f.setAttribute('data-thumb-kind', th.kind);
      g._card = VT.Thumbs.renderCard(view, f, n, c, th, VT.Attach.caption(c, n));
      g._cardWH = n.w + 'x' + n.h;
    } else {
      // document icon with a folded corner
      var ix = 10, iy = (n.h - 32) / 2;
      view.el('path', { 'class': 'att-icon', d: 'M' + ix + ',' + iy + ' h17 l9,9 v23 h-26 z M' + (ix + 17) + ',' + iy + ' v9 h9' }, f);
      var ext = (/\.([A-Za-z0-9]{1,4})$/.exec(c.name || '') || [, ''])[1].toUpperCase();
      if (ext) { var et = view.el('text', { 'class': 'att-ext', x: ix + 13, y: iy + 26, 'text-anchor': 'middle' }, f); et.textContent = ext; }
      var name = c.name || 'file';
      var nt = view.el('text', { 'class': 'att-name', x: 46, y: n.h / 2 - 3 }, f);
      nt.textContent = VT.Attach.fit(name, n.w - 56);
      var st = view.el('text', { 'class': 'att-size', x: 46, y: n.h / 2 + 13 }, f);
      var sz = VT.Attach.fmtSize(c.size || 0);
      st.textContent = VT.Text.measureSmall(sz + VT.Attach.FILE_HINT) <= n.w - 52 ? sz + VT.Attach.FILE_HINT : sz; // a narrowed row drops the hint
    }
    if (guest) { f.setAttribute('data-guest', '1'); VT.GuestFiles.renderMark(view, f); }
  },

  // the name / size under a card or a document page, fitted to the node's width
  caption: function (c, n) { return { name: VT.Attach.fit(c.name || 'file', n.w - 16), size: VT.Attach.fmtSize(c.size || 0) }; },

  // (resizing: the generic corner handles of kinds.js VT.Resize; the image kind is `resizable` + `keepAspect`, the file kind `resizable`)

  // The size a NEW file node of this file gets (also 「元の大きさに戻す」, nodekinds.js): an .md / .html = a document page (docview.js),
  // a file expected to get a thumbnail = a card (thumbs.js; svgPic: the svg was decoded), else the one-line row fitted to its name.
  defaultFileSize: function (name, mime, size, svgPic) {
    var A = VT.Attach, sizeLine = A.fmtSize(size || 0) + A.FILE_HINT;
    if (VT.DocView && VT.DocView.expects(name, mime)) return { w: VT.DocView.DEFAULT.w, h: VT.DocView.DEFAULT.h };
    if (svgPic || (VT.Thumbs && VT.Thumbs.expectsThumb(name, mime))) return { w: VT.Thumbs.BIG.w, h: VT.Thumbs.BIG.h };
    return { w: Math.max(180, Math.min(320, Math.max(VT.Text.measure(name || 'file').w + 44, VT.Text.measureSmall(sizeLine) + 60))), h: A.FILE_H };
  },

  // Shorten a name (keeping its end, usually the extension) to fit `px` at 14px.
  fit: function (name, px) {
    function wd(s) { return VT.Text.measure(s).w - VT.Text.PAD_X * 2; }
    if (wd(name) <= px) return name;
    for (var keep = name.length - 1; keep > 2; keep--) {
      var tail = Math.min(8, Math.floor(keep / 2)), head = keep - tail;
      var s = name.slice(0, head) + '…' + name.slice(name.length - tail);
      if (wd(s) <= px) return s;
    }
    return name.slice(0, 1) + '…';
  },

  // Context menu "画像・ファイルを追加…": pick files and put them around the screen point `pt`.
  pick: function (pt) {
    var input = document.getElementById('attach-input');
    if (!input) return;
    VT.Attach.pickPoint = pt || null;
    input.value = '';
    input.click();
  },

  // An attachment whose hash is not a SHA-256 (a broken or hostile entry in the shared drawing): a card that says so, no request.
  renderBroken: function (view, g, n, c) {
    var key = 'broken|' + n.w + '|' + n.h + '|' + (c.name || '');
    if (g._faceKey === key) return;
    g._faceKey = key; g._img = null; g._dv = null;
    if (g._face) g.removeChild(g._face);
    var f = g._face = view.el('g', { 'class': 'att-face att-broken', 'data-broken': '1' }, g);
    var narrow = n.w < 180 && n.h >= 76; // a small box: icon on top, the words centred under it (a low one keeps the row layout)
    var ix = narrow ? n.w / 2 - 13 : 10, iy = narrow ? Math.max(4, n.h / 2 - 40) : Math.max(4, (n.h - 32) / 2);
    view.el('path', { 'class': 'att-icon att-icon-broken', d: 'M' + ix + ',' + iy + ' h17 l9,9 v23 h-26 z M' + (ix + 6) + ',' + (iy + 12) + ' l14,14 M' + (ix + 20) + ',' + (iy + 12) + ' l-14,14' }, f);
    var tx = narrow ? n.w / 2 : 46, ty = narrow ? iy + 50 : n.h / 2 - 3, anchor = narrow ? 'middle' : 'start', room = narrow ? n.w - 8 : n.w - 56;
    var nt = view.el('text', { 'class': 'att-name', x: tx, y: ty, 'text-anchor': anchor, style: narrow ? 'font-size:12px' : '' }, f);
    nt.textContent = VT.Attach.fit('壊れたファイル', room);
    var st = view.el('text', { 'class': 'att-size', x: tx, y: ty + 16, 'text-anchor': anchor }, f);
    st.textContent = VT.Attach.fit((c.name ? c.name + ' · ' : '') + '中身を読めません', room);
  },
  brokenToast: function () { VT.app.toast('このファイルは壊れています（中身の指し先が正しくありません）'); },

  // Save an attachment under its own name (images too; double-click opens an image instead).
  download: function (nodeId) {
    var app = VT.app, n = app.model.node(nodeId), c = n && app.model.doc.contents[n.contentId];
    if (!c || !c.hash) return;
    if (!VT.Attach.okHash(c.hash)) { VT.Attach.brokenToast(); return; }
    var a = document.createElement('a');
    a.href = VT.Attach.blobUrl(c, true);
    a.download = c.name || 'file';
    document.body.appendChild(a);
    a.click();
    a.remove();
  },

  // Double-click / Enter on an attachment: image opens in a new tab, file downloads.
  open: function (nodeId) {
    var app = VT.app, n = app.model.node(nodeId);
    if (!n) return;
    var c = app.model.doc.contents[n.contentId];
    if (!c || !c.hash) return;
    if (!VT.Attach.okHash(c.hash)) { VT.Attach.brokenToast(); return; }
    if (n.type === 'image') { window.open(VT.Attach.blobUrl(c, false), '_blank'); return; }
    var a = document.createElement('a');
    a.href = VT.Attach.blobUrl(c, true);
    a.download = c.name || 'file';
    document.body.appendChild(a);
    a.click();
    a.remove();
  },

  clientToWorld: function (pt) {
    var app = VT.app, r = app.svg.getBoundingClientRect(), cam = app.camera;
    if (!pt) pt = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    return VT.toWorld(cam, { x: pt.x - r.left, y: pt.y - r.top });
  },

  imageSize: function (file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file).then(function (b) { var s = { w: b.width, h: b.height }; if (b.close) b.close(); return s; });
    }
    return new Promise(function (ok, ng) {
      var u = URL.createObjectURL(file), im = new Image();
      im.onload = function () { URL.revokeObjectURL(u); ok({ w: im.naturalWidth, h: im.naturalHeight }); };
      im.onerror = function () { URL.revokeObjectURL(u); ng(new Error('not an image')); };
      im.src = u;
    });
  },

  upload: function (file) {
    return fetch('/blob?sheet=' + encodeURIComponent(VT.app.sheet) + (file.name ? '&name=' + encodeURIComponent(file.name) : ''), { // the name: a guest's file is saved under it in the host's Downloads
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file
    }).then(function (r) {
      if (r.status === 413) throw new Error('too large');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  },

  // The size a new picture of d.w x d.h pixels gets on the sheet: its own ratio, at most MAX_SIDE and 80 % of what is visible;
  // a tiny one is enlarged until it can be grabbed (24).
  imageBox: function (d) {
    var A = VT.Attach, r = VT.app.svg.getBoundingClientRect(), k = VT.app.camera.k || 1;
    var most = Math.min(A.MAX_SIDE / Math.max(d.w, d.h), 0.8 * r.width / k / d.w, 0.8 * r.height / k / d.h);
    var s = Math.min(most, Math.max(1, 24 / Math.min(d.w, d.h)));
    return { w: Math.max(1, Math.round(d.w * s)), h: Math.max(1, Math.round(d.h * s)) };
  },

  // Why an upload failed, for the user. No answer at all: the host's server is gone (the sheet itself goes on working meanwhile), or something cut the request.
  uploadError: function (e) {
    if (!(e instanceof TypeError)) return e.message;
    return VT.app.status !== 'connected' ? 'VThink のサーバにつながっていません。サーバを起動し、つながってから貼り直してください'
      : 'サーバへの送信が途中で切れたか、ブラウザに止められました: ' + e.message;
  },

  // Upload the files one after another and add one node per file around `client` (screen point).
  // under: the topic of a mind map they go under; else the place decides.
  addFiles: function (files, client, under) {
    var A = VT.Attach, app = VT.app, wp = A.clientToWorld(client), i = 0, off = 0;
    var limitMb = Math.round(A.maxBytes / 1024 / 1024);
    function next() {
      if (i >= files.length) return Promise.resolve();
      var f = files[i++];
      return placeFile(f).then(next);
    }
    function placeFile(f) {
      var name = f.name || 'file';
      if (f.size > A.maxBytes) {
        app.toast('「' + name + '」は大きすぎて貼れません（上限 ' + limitMb + ' MB）');
        return Promise.resolve();
      }
      if (f.size > 1024 * 1024) app.toast('「' + name + '」を送っています…');
      var isImg = !!A.IMAGE_MIMES[(f.type || '').toLowerCase()];
      var dims = isImg ? A.imageSize(f).catch(function () { return null; }) : Promise.resolve(null);
      var svgOk = !isImg && VT.Thumbs && VT.Thumbs.kindOf({ name: name, mime: f.type }) === 'svg' ? VT.Thumbs.probeSvg(f) : Promise.resolve(null); // an SVG the browser can draw (<= 20 MB) is a thumbnail card, else the one-line file
      return Promise.all([A.upload(f), dims, svgOk]).then(function (r) {
        var info = r[0], d = r[1], svgPic = r[2];
        var kind = d && d.w > 0 && d.h > 0 ? 'image' : 'file';
        var w, h;
        if (kind === 'image') {
          var box = A.imageBox(d);
          w = box.w; h = box.h;
        } else {
          var ds = A.defaultFileSize(name, f.type, info.size, !!svgPic); // document page / thumbnail card / one-line row
          w = ds.w; h = ds.h;
        }
        var cid = VT.newId('c'), nid = VT.newId('n');
        var made = {
          content: { id: cid, kind: kind, hash: info.hash, name: name, mime: f.type || 'application/octet-stream', size: info.size, w: d ? d.w : 0, h: d ? d.h : 0 },
          node: { id: nid, type: kind, parentId: 'root', contentId: cid, x: Math.round(wp.x - w / 2 + off), y: Math.round(wp.y - h / 2 + off), w: w, h: h }
        };
        var ops = app.groupKinds.place(made, wp, under);
        if (made.node.tparent) under = made.node.tparent; // the next files: its brothers, not its children
        app.history.mark(); // one dropped file = one undo step
        app.model.apply({ type: 'batch', ops: ops.concat([{ type: 'addNode', content: made.content, node: made.node }]) });
        app.history.mark();
        off += 24;
        app.sel.only('node', nid);
        app.requestRender();
      }, function (e) {
        app.toast(e.message === 'too large'
          ? '「' + name + '」は大きすぎて貼れません（上限 ' + limitMb + ' MB）'
          : '「' + name + '」を送れませんでした（' + A.uploadError(e) + '）');
      });
    }
    return next();
  },

  // Pasted / dropped plain text -> a text box with that text, centered on `client`.
  addText: function (text, client) {
    var app = VT.app;
    var wp = VT.Attach.clientToWorld(client);
    var linkUrl = VT.LinkNode && VT.LinkNode.urlOf(text); // exactly one http(s) URL -> a link node (linknode.js)
    if (linkUrl) return VT.LinkNode.add(linkUrl, wp);
    if (VT.Icons && VT.Icons.looksLikeSvgText(text)) { // pasted SVG source -> an attached .svg file (thumbnail card, original kept)
      return VT.Attach.addFiles([new File([text], 'pasted.svg', { type: 'image/svg+xml' })], client);
    }
    if (VT.Table.parseTSV(text)) { // tab-separated (Excel, spreadsheets): a table with those cells
      app.history.mark();
      return app.tableFromText(text, wp);
    }
    text = String(text).replace(/\r\n?/g, '\n').replace(/\s+$/, '');
    if (!text.trim()) return null;
    var m = VT.Kinds.get('text').size({ text: text }); // the box's own measure (a long text wraps, richtext.js)
    var cid = VT.newId('c'), nid = VT.newId('n');
    app.history.mark();
    app.model.apply({
      type: 'addNode',
      content: { id: cid, text: text },
      node: { id: nid, type: 'text', parentId: 'root', contentId: cid, x: Math.round(wp.x - m.w / 2), y: Math.round(wp.y - m.h / 2), w: m.w, h: m.h }
    });
    app.sel.only('node', nid);
    app.requestRender();
    return nid;
  },

  init: function (app) {
    var A = VT.Attach, svg = app.svg;
    fetch('/api/ping').then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.maxBlobBytes) A.maxBytes = j.maxBlobBytes;
      if (j && j.thumbs && VT.Thumbs) VT.Thumbs.setCaps(j.thumbs, !!j.hostPage); // is there an Office on the host, may it make thumbnails
    }).catch(function () { /* keep the default */ });

    svg.addEventListener('pointermove', function (e) { A.lastClient = { x: e.clientX, y: e.clientY }; });

    function hasFiles(dt) { return dt && Array.prototype.indexOf.call(dt.types || [], 'Files') >= 0; }
    // anywhere on the page: never let the browser navigate away to a dropped file
    window.addEventListener('dragover', function (e) {
      if (!e.dataTransfer) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    window.addEventListener('drop', function (e) {
      var dt = e.dataTransfer;
      if (!dt) return;
      e.preventDefault();
      var pt = { x: e.clientX, y: e.clientY };
      A.lastClient = pt;
      if (hasFiles(dt) && dt.files && dt.files.length) A.addFiles(Array.prototype.slice.call(dt.files), pt);
      else { var t = dt.getData('text/plain'); if (t) A.addText(t, pt); }
    });

    document.addEventListener('paste', function (e) {
      var t = e.target, cd = e.clipboardData;
      if (!cd) return;
      if (app.editor.isEditing() || (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable))) { // the browser's own paste: it can do nothing with a picture
        if (!e.defaultPrevented && cd.files && cd.files.length && !cd.getData('text/plain')) app.toast('文字の入力中は画像を貼れません。入力を終えて（Esc）から貼ってください');
        return;
      }
      // Excel copies carry a picture of the cells as well: tab-separated text wins over the files
      var tsv = cd.getData('text/plain');
      if (tsv && VT.Table.parseTSV(tsv)) { e.preventDefault(); A.addText(tsv, A.lastClient); return; }
      var files = Array.prototype.slice.call(cd.files || []);
      if (!files.length && cd.items) {
        for (var i = 0; i < cd.items.length; i++) {
          if (cd.items[i].kind === 'file') { var f = cd.items[i].getAsFile(); if (f) files.push(f); }
        }
      }
      if (files.length) {
        e.preventDefault();
        var s = app.groupKinds.selected(), under = s && s.c.id && s.kind.add ? s.c.id : null; // one topic of a mind map is selected: under it, as a pasted list
        if (under && app.deniedByLock(under)) return;
        A.addFiles(files, app.clipboard ? app.clipboard.pointer() : A.lastClient, under);
        return;
      }
      var text = cd.getData('text/plain');
      if (text) { e.preventDefault(); A.addText(text, A.lastClient); }
    });

    // toolbar button: pick files, placed at the center of the view
    var btn = document.getElementById('btn-attach'), input = document.getElementById('attach-input');
    if (btn && input) {
      btn.addEventListener('click', function () { A.pickPoint = null; input.value = ''; input.click(); });
      input.addEventListener('change', function () {
        var pt = A.pickPoint; A.pickPoint = null; // set by the context menu: the right-click position
        if (input.files && input.files.length) A.addFiles(Array.prototype.slice.call(input.files), pt);
      });
    }
  }
};

document.addEventListener('DOMContentLoaded', function () { if (VT.app) VT.Attach.init(VT.app); });
