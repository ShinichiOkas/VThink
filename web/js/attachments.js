// Images and file attachments (stage 3).
//
// - Drop files on the canvas, paste them (Ctrl+V), or use the toolbar button:
//   png/jpeg/gif/webp become image nodes, anything else a file node (icon + name + size).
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

  blobUrl: function (c, download) {
    var u = '/blob/' + c.hash + '?sheet=' + encodeURIComponent(VT.app.sheet);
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
    // a picture only needs its size attributes updated while it is being resized (recreating the
    // <image> would reload it); a file node's icon/name is laid out for its size, so it is redrawn
    var key = c.hash + '|' + n.type + (n.type === 'image' ? '' : '|' + n.w + '|' + n.h);
    if (n.type === 'image' && g._faceKey === key && g._img) {
      g._img.setAttribute('width', Math.max(1, n.w - 4)); g._img.setAttribute('height', Math.max(1, n.h - 4));
      return;
    }
    if (g._faceKey === key) return;
    g._faceKey = key;
    if (g._face) g.removeChild(g._face);
    var f = g._face = view.el('g', { 'class': 'att-face att-' + n.type, 'data-hash': c.hash }, g);
    if (n.type === 'image') {
      var pad = 2;
      var img = view.el('image', {
        'class': 'att-img', x: pad, y: pad, width: Math.max(1, n.w - pad * 2), height: Math.max(1, n.h - pad * 2),
        preserveAspectRatio: 'xMidYMid meet', href: VT.Attach.blobUrl(c, false)
      }, f);
      g._img = img;
      img.addEventListener('load', function () { img.setAttribute('data-loaded', '1'); });
      img.addEventListener('error', function () { img.setAttribute('data-error', '1'); });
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
      st.textContent = VT.Attach.fmtSize(c.size || 0) + VT.Attach.FILE_HINT;
    }
  },

  // ---------- resizing a picture (stage 6) ----------
  // A selected picture shows 4 corner handles (drawn into its <g class="node"> by renderResize, called
  // from view.js). Dragging one resizes about the opposite corner: the aspect ratio is kept unless
  // Shift is held. The new x/y/w/h go through Model.apply (updateNode), one undo step per drag, and
  // the node is soft-locked ('resize') while dragging. The midpoint circles stay connection handles.
  MIN_SIDE: 24,   // shortest side of a picture (world units), same floor as a new picture
  MAX_SIDE_PX: 4000,
  RZ_CORNERS: ['nw', 'ne', 'se', 'sw'],
  RZ_HINT: 'ドラッグでサイズ変更（縦横比を保つ・Shift で自由）',

  renderResize: function (view, g, n, ui, cam) {
    var A = VT.Attach, lk = ui.locks && ui.locks[n.id];
    var show = n.type === 'image' && !!ui.selection.nodes[n.id] && Object.keys(ui.selection.nodes).length === 1 &&
      !(lk && lk.clientID !== ui.me) && ui.editingId !== n.id;
    if (!g._rz) {
      if (!show) return;
      var rz = g._rz = view.el('g', { 'class': 'rz' });
      for (var i = 0; i < 4; i++) {
        var hd = view.el('rect', { 'class': 'rz-handle rz-' + A.RZ_CORNERS[i], 'data-corner': A.RZ_CORNERS[i], 'data-node-id': n.id }, rz);
        view.el('title', null, hd).textContent = A.RZ_HINT;
      }
    }
    g._rz.style.display = show ? '' : 'none';
    if (!show) return;
    if (g._rz.parentNode !== g || g._rz.nextSibling !== g._mark) g.insertBefore(g._rz, g._mark); // above the picture, below the avatar mark
    var s = 9 / cam.k, pts = { nw: [0, 0], ne: [n.w, 0], se: [n.w, n.h], sw: [0, n.h] };
    for (var j = 0; j < 4; j++) {
      var r = g._rz.childNodes[j], p = pts[r.getAttribute('data-corner')];
      r.setAttribute('x', p[0] - s / 2); r.setAttribute('y', p[1] - s / 2);
      r.setAttribute('width', s); r.setAttribute('height', s);
      r.setAttribute('stroke-width', 1.5 / cam.k);
    }
  },

  // New rectangle for dragging `corner` ('nw'|'ne'|'se'|'sw') of `start` {x,y,w,h} to world point `p`;
  // the opposite corner stays put. free = false keeps start's aspect ratio.
  resizeRect: function (start, corner, p, free) {
    var A = VT.Attach, MIN = A.MIN_SIDE, MAX = A.MAX_SIDE_PX;
    var sx = corner.charAt(1) === 'e' ? 1 : -1, sy = corner.charAt(0) === 's' ? 1 : -1;
    var fx = sx > 0 ? start.x : start.x + start.w, fy = sy > 0 ? start.y : start.y + start.h;
    var w = sx * (p.x - fx), h = sy * (p.y - fy);
    if (free) {
      w = Math.min(MAX, Math.max(MIN, w)); h = Math.min(MAX, Math.max(MIN, h));
    } else {
      var k = Math.max(w / start.w, h / start.h);
      var kmin = Math.max(MIN / start.w, MIN / start.h), kmax = Math.min(MAX / start.w, MAX / start.h);
      k = Math.min(kmax, Math.max(kmin, k));
      w = start.w * k; h = start.h * k;
    }
    w = Math.round(w); h = Math.round(h);
    return { x: sx > 0 ? fx : fx - w, y: sy > 0 ? fy : fy - h, w: w, h: h };
  },

  // The size read-out and the Shift hint next to the corner being dragged (screen-constant size).
  renderResizeTip: function (view, ui, cam) {
    var t = ui.resizeTip;
    if (!t) return;
    var g = view.el('g', { 'class': 'rz-tip', transform: 'translate(' + t.x + ',' + t.y + ') scale(' + (1 / cam.k) + ')' }, view.layerGuides);
    var w = VT.Text.measureSmall(t.text) + 12;
    view.el('rect', { x: 10, y: 10, width: w, height: 20, rx: 4, ry: 4 }, g);
    view.el('text', { x: 16, y: 24 }, g).textContent = t.text;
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

  // Save an attachment under its own name (images too; double-click opens an image instead).
  download: function (nodeId) {
    var app = VT.app, n = app.model.node(nodeId), c = n && app.model.doc.contents[n.contentId];
    if (!c || !c.hash) return;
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
    return { x: (pt.x - r.left - cam.x) / cam.k, y: (pt.y - r.top - cam.y) / cam.k };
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
    return fetch('/blob?sheet=' + encodeURIComponent(VT.app.sheet), {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file
    }).then(function (r) {
      if (r.status === 413) throw new Error('too large');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  },

  // Upload the files one after another and add one node per file around `client` (screen point).
  addFiles: function (files, client) {
    var A = VT.Attach, app = VT.app, wp = A.clientToWorld(client), i = 0, off = 0;
    var limitMb = Math.round(A.maxBytes / 1024 / 1024);
    function next() {
      if (i >= files.length) return Promise.resolve();
      var f = files[i++], name = f.name || 'file';
      if (f.size > A.maxBytes) {
        app.toast('「' + name + '」は大きすぎて貼れません（上限 ' + limitMb + ' MB）');
        return next();
      }
      if (f.size > 1024 * 1024) app.toast('「' + name + '」を送っています…');
      var isImg = !!A.IMAGE_MIMES[(f.type || '').toLowerCase()];
      var dims = isImg ? A.imageSize(f).catch(function () { return null; }) : Promise.resolve(null);
      return Promise.all([A.upload(f), dims]).then(function (r) {
        var info = r[0], d = r[1];
        var kind = d && d.w > 0 && d.h > 0 ? 'image' : 'file';
        var w, h;
        if (kind === 'image') {
          var s = Math.min(1, A.MAX_SIDE / Math.max(d.w, d.h));
          w = Math.max(24, Math.round(d.w * s)); h = Math.max(24, Math.round(d.h * s));
        } else {
          var sizeLine = A.fmtSize(info.size) + A.FILE_HINT;
          w = Math.max(180, Math.min(320, Math.max(VT.Text.measure(name).w + 44, VT.Text.measureSmall(sizeLine) + 60)));
          h = A.FILE_H;
        }
        var cid = VT.newId('c'), nid = VT.newId('n');
        app.history.mark(); // one dropped file = one undo step
        app.model.apply({
          type: 'addNode',
          content: { id: cid, kind: kind, hash: info.hash, name: name, mime: f.type || 'application/octet-stream', size: info.size, w: d ? d.w : 0, h: d ? d.h : 0 },
          node: { id: nid, type: kind, parentId: 'root', contentId: cid, x: Math.round(wp.x - w / 2 + off), y: Math.round(wp.y - h / 2 + off), w: w, h: h }
        });
        off += 24;
        app.sel.only('node', nid);
        app.requestRender();
      }, function (e) {
        app.toast(e.message === 'too large'
          ? '「' + name + '」は大きすぎて貼れません（上限 ' + limitMb + ' MB）'
          : '「' + name + '」を送れませんでした（' + e.message + '）');
      }).then(next);
    }
    return next();
  },

  // Pasted / dropped plain text -> a text box with that text, centered on `client`.
  addText: function (text, client) {
    var app = VT.app;
    var wp = VT.Attach.clientToWorld(client);
    if (VT.Table.parseTSV(text)) { // tab-separated (Excel, spreadsheets): a table with those cells
      app.history.mark();
      return app.tableFromText(text, wp);
    }
    text = String(text).replace(/\r\n?/g, '\n').replace(/\s+$/, '');
    if (!text.trim()) return null;
    var m = VT.Text.measure(text);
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
      if (app.editor.isEditing()) return;
      var t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      var cd = e.clipboardData;
      if (!cd) return;
      // Excel copies carry a picture of the cells as well: tab-separated text wins over the files
      var tsv = cd.getData('text/plain');
      if (tsv && VT.Table.parseTSV(tsv)) { e.preventDefault(); A.addText(tsv, A.lastClient); return; }
      var files = Array.prototype.slice.call(cd.files || []);
      if (!files.length && cd.items) {
        for (var i = 0; i < cd.items.length; i++) {
          if (cd.items[i].kind === 'file') { var f = cd.items[i].getAsFile(); if (f) files.push(f); }
        }
      }
      if (files.length) { e.preventDefault(); A.addFiles(files, A.lastClient); return; }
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
