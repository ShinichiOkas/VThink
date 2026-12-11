// Icons (slice I1): the node kind `icon` (a picture drawn from a single-colour SVG icon, with its label UNDER it),
// the bundled icon set (web/icons/svg + catalog.json), icons the user imports (sanitized SVG, kept as a blob of the
// sheet and, on request, in "マイアイコン" of the palette), and the placing function the palette (iconpalette.js) uses.
//
// The node:    type 'icon'   node attrs: rot (degrees clockwise, only the picture turns; missing = 0), flipX / flipY (true = the picture
//              is mirrored in its own frame, inside the turn: 左右反転 / 上下反転, VT.Rotate.flipTransform / flipPatch), icolor ('#rrggbb',
//              missing = the icon's own colours); the CONTENT holds the label (text) and which icon it is: `icon` ('<catalog id>' |
//              'b:<sha256 of a sanitized SVG blob>', contentFields { icon }, read as content.icon; older data had it on the node, which
//              saveload.js / clipboard.js still collect as a blob). Frameless and transparent by default
//              (look), the box is exactly the icon square, the label is drawn below it. Resizable, ratio kept (VT.Resize).
//              Block arrows (content icon 'arrow_<name>', the 「矢印」 category) are the exception: free ratio (Shift keeps it), drawn by
//              VT.ArrowShapes from the box's w x h (a long arrow has a long shaft, not a squashed head), and turned in their own frame
//              (VT.Rotate.frame / patch: nearer 90° / 270° the box is the turned frame, so a long right arrow turned 90° is a long down arrow).
// Never drawn from raw SVG: every icon text is parsed by svgsanitize.js and rebuilt from an allow-list.
var VT = window.VT || (window.VT = {});

VT.Icons = (function () {
  var K = VT.Kinds;
  var BUILTIN_RE = /^[a-z0-9]+_[a-z0-9-]{1,60}$/, BLOB_RE = /^b:[0-9a-f]{64}$/;
  var MINE_KEY = 'vthink.myicons';
  var I = {
    DEFAULT_SIZE: 64,
    IMPORT_SIDE: 96,
    catalog: null,        // {categories, icons} once loaded
    cache: Object.create(null),   // (own names only: the ids come from the sheet) icon id -> {state: 'ok', spec, vb} | {state: 'error'}   (absent = not asked yet)
    pending: Object.create(null),
    uid: 0
  };

  I.isId = function (id) { return typeof id === 'string' && (BUILTIN_RE.test(id) || BLOB_RE.test(id)); };
  I.urlOf = function (id) {
    if (BLOB_RE.test(id)) return '/blob/' + id.slice(2) + '?sheet=' + encodeURIComponent(VT.app.sheet);
    return '/icons/svg/' + id + '.svg';
  };
  I.isSvg = function (f) { return !!f && (/^image\/svg\+xml/i.test(f.type || '') || /\.svg$/i.test(f.name || '')); };
  // Does the text start like an SVG file: white space, an optional <?xml ...?>, comments, an optional <!DOCTYPE ...>, then <svg.
  // Read once from left to right (time in proportion to the length); the same answer as
  //   /^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i
  I.looksLikeSvgText = function (t) {
    var s = String(t || ''), n = s.length, WS = /\s/;
    function word(i, w) { // s[i..] is w (lower-case ASCII), letters compared without case
      if (i + w.length > n) return false;
      for (var k = 0; k < w.length; k++) {
        var c = s.charCodeAt(i + k);
        if (c >= 65 && c <= 90) c += 32;
        if (c !== w.charCodeAt(k)) return false;
      }
      return true;
    }
    function skipWs(i) { while (i < n && WS.test(s.charAt(i))) i++; return i; }
    function svgFrom(j) { // optional <!DOCTYPE ...> then <svg + white space or >
      if (word(j, '<!doctype')) {
        var gt = s.indexOf('>', j + 9);
        if (gt < 0) return false;
        j = skipWs(gt + 1);
      }
      return word(j, '<svg') && j + 4 < n && (s.charAt(j + 4) === '>' || WS.test(s.charAt(j + 4)));
    }
    var i = skipWs(0);
    if (word(i, '<?xml')) {
      var end = s.indexOf('>', i + 5);
      if (end < i + 6 || s.charAt(end - 1) !== '?') return false;
      i = skipWs(end + 1);
    }
    if (svgFrom(i)) return true;
    if (!word(i, '<!--')) return false;
    // comments: the run of them can end after any --> that comes after the first <!--
    for (var e = s.indexOf('-->', i + 4); e >= 0; e = s.indexOf('-->', e + 1)) {
      if (svgFrom(skipWs(e + 3))) return true;
    }
    return false;
  };

  // ---------- the catalog ----------
  I.loadCatalog = function () {
    if (I.catalogPromise) return I.catalogPromise;
    I.catalogPromise = fetch('/icons/catalog.json').then(function (r) { return r.json(); }).then(function (c) {
      I.catalog = c;
      I.byId = Object.create(null);
      c.icons.forEach(function (ic) { I.byId[ic.id] = ic; });
      return c;
    }).catch(function () { I.catalogPromise = null; return { categories: [], icons: [] }; });
    return I.catalogPromise;
  };
  I.displayName = function (id) {
    var ic = I.byId && I.byId[id];
    return ic ? (ic.ja || ic.name) : '';
  };

  // ---------- reading an icon: fetch -> sanitize -> cache (never drawn from the raw text) ----------
  I.get = function (id) {
    var e = I.cache[id];
    if (e) return e;
    if (!I.isId(id) || I.pending[id]) return null;
    I.pending[id] = true;
    fetch(I.urlOf(id)).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }).then(function (text) {
      var p = VT.SvgSanitize.parse(text);
      I.cache[id] = p.ok ? { state: 'ok', spec: p.spec, vb: p.viewBox } : { state: 'error' };
    }, function () {
      I.cache[id] = { state: 'error' };
      setTimeout(function () { if (I.cache[id] && I.cache[id].state === 'error') { delete I.cache[id]; I.pending[id] = false; } }, 4000); // a blob may arrive late: ask again
    }).then(function () { delete I.pending[id]; if (VT.app) VT.app.requestRender(); });
    return null;
  };
  // Seed the cache from text we already hold (a just imported SVG), so the node draws at once.
  I.remember = function (id, parsed) { I.cache[id] = { state: 'ok', spec: parsed.spec, vb: parsed.viewBox }; };

  // The SVG elements of an icon at a colour ('' = its own), as a fresh fragment under a nested <svg> of size w x h.
  I.draw = function (view, parent, ent, w, h, color) {
    var vb = ent.vb;
    var svg = view.el('svg', { 'class': 'icon-art', x: 0, y: 0, width: Math.max(1, w), height: Math.max(1, h), viewBox: vb.join(' '), preserveAspectRatio: 'xMidYMid meet' }, parent);
    svg.appendChild(VT.SvgSanitize.build(ent.spec, { color: color || '', prefix: 'ic' + (++I.uid) + '-' }));
    return svg;
  };

  // ---------- the kind ----------
  function labelLines(c) { var t = c && c.text; return t ? String(t).split('\n') : []; }
  K.define('icon', {
    label: 'アイコン', creatable: false,
    look: { bg: 'transparent', bwidth: 0, rx: 4 },
    content: { text: '' }, // an emptied label stays empty (no "no name")
    contentFields: { icon: '' }, // which icon ('<catalog id>' | 'b:<hash>'): content key, so avatars share it
    size: function () { return { w: I.DEFAULT_SIZE, h: I.DEFAULT_SIZE }; },
    resizable: true, ownLabel: true,
    keepAspect: function (n, c) { return c && VT.ArrowShapes.has(c.icon) ? 'shift' : true; }, // block arrows stretch freely (Shift keeps the ratio)
    turnsFrame: function (n, c) { return !!(c && VT.ArrowShapes.has(c.icon)); }, // ... and turn in their own frame (VT.Rotate.frame)
    rotatable: true, // node attr `rot` (degrees): the picture turns about the box centre, the box and the label do not (VT.Rotate, kinds.js)
    minSize: function () { return { w: 24, h: 24 }; },
    maxSize: function () { return { w: 1200, h: 1200 }; },
    fit: function () { return { w: 0, h: 0 }; }, // editing the label never changes the icon's size
    // the textarea sits right under the icon (where the label is drawn)
    editor: function (n, field, c, st) {
      var w = Math.max(n.w + 60, 140), lines = Math.max(1, labelLines(c).length);
      return { x: n.x + n.w / 2 - w / 2, y: n.y + n.h + 2, w: w, h: lines * st.lineH + 8, align: 'center', padX: 4, padY: 2, size: st.size, lineH: st.lineH };
    },
    render: function (view, g, n, model) {
      var c = model.doc.contents[n.contentId] || {}, st = VT.Text.styleOf(c), arrow = VT.ArrowShapes.has(c.icon), ent = arrow ? null : I.get(c.icon);
      var fr = arrow ? VT.Rotate.frame(n, n.w, n.h) : null, rot = fr ? fr.transform : VT.Rotate.transform(n, n.w, n.h);
      var flip = VT.Rotate.flipTransform(n, fr ? fr.w : n.w, fr ? fr.h : n.h); // mirrored in the picture's own frame, inside the turn
      var key = [c.icon, n.icolor || '', arrow ? 'arrow' : ent ? ent.state : 'loading', n.w, n.h, rot, flip, c.text, VT.Text.styleSig(st)].join('\u0001');
      K.face(view, g, key, function (f) {
        f.setAttribute('class', 'kind-face icon-face');
        var into = rot ? view.el('g', { 'class': 'icon-rot', transform: rot }, f) : f;
        if (flip) into = view.el('g', { 'class': 'icon-flip', transform: flip }, into);
        if (arrow) I.drawArrow(view, into, c.icon, fr.w, fr.h, n.icolor);
        else if (ent && ent.state === 'ok') I.draw(view, into, ent, n.w, n.h, n.icolor);
        else {
          view.el('rect', { 'class': 'icon-missing', x: 2, y: 2, width: Math.max(1, n.w - 4), height: Math.max(1, n.h - 4), rx: 6, ry: 6 }, f);
          if (ent) { var q = view.el('text', { 'class': 'icon-missing-mark', x: n.w / 2, y: n.h / 2 + 6, 'text-anchor': 'middle' }, f); q.textContent = '?'; }
        }
        var lines = labelLines(c);
        if (!lines.length) return;
        var LH = st.lineH, top = n.h + 6, maxW = 0;
        lines.forEach(function (s) { maxW = Math.max(maxW, VT.Text.measure(s, st).w - VT.Text.PAD_X * 2); });
        view.el('rect', { 'class': 'icon-labelhit', x: n.w / 2 - maxW / 2 - 6, y: n.h, width: maxW + 12, height: lines.length * LH + 10 }, f);
        var t = view.el('text', { 'class': 'icon-label', 'text-anchor': 'middle' }, f);
        VT.Text.applyTo(t, st);
        if (st.color) t.style.fill = st.color;
        lines.forEach(function (s, i) { view.el('tspan', { x: n.w / 2, y: top + LH * i + LH * 0.75 }, t).textContent = s || '​'; });
      });
    },
    // right-click: "アイコン色" next to 背景色, and (imported icons) "マイアイコンに登録"
    menu: function (ctx, items, id) {
      var app = ctx.app, n = app.model.node(id), why = ctx.lockReason([id], false);
      var cur = n.icolor == null ? '' : n.icolor, atBg = -1, atLink = -1;
      items.forEach(function (it, i) { if (it.key === 'bg') atBg = i; if (it.key === 'link') atLink = i; });
      var color = ctx.gate(why, { key: 'icolor', label: 'アイコン色', submenu: ctx.colorItems('icolor', cur, function (v) { app.setNodeAttr([id], { icolor: v }); }, why) });
      var extra = [];
      var iconId = (app.model.doc.contents[n.contentId] || {}).icon || '';
      if (VT.Rotate.of(n)) extra.push(ctx.gate(why, { key: 'icon-unrotate', label: '回転を戻す', action: function () {
        var m = app.model.node(id); // a stretched block arrow turned near 90° gets its box back the long way (VT.Rotate.patch)
        if (m) I.patchNode(id, VT.Rotate.patch(m, I.storedRect(m), VT.Rotate.of(m), 0));
      } }));
      extra = extra.concat(I.flipItems(ctx, [id]));
      if (VT.ArrowShapes.has(iconId) && (n.w !== I.DEFAULT_SIZE || n.h !== I.DEFAULT_SIZE)) extra.push(ctx.gate(why, { key: 'icon-size-reset', label: '元の大きさに戻す', action: function () {
        var m = app.model.node(id), r = m && I.storedRect(m); // the square of a new arrow, about the same centre (the turn is kept)
        if (m) I.patchNode(id, { x: Math.round(r.x + r.w / 2 - I.DEFAULT_SIZE / 2), y: Math.round(r.y + r.h / 2 - I.DEFAULT_SIZE / 2), w: I.DEFAULT_SIZE, h: I.DEFAULT_SIZE });
      } }));
      if (BLOB_RE.test(iconId)) extra.push({ key: 'icon-register', label: 'マイアイコンに登録', action: function () { I.registerMineFromNode(id); } });
      extra.push({ key: 'icon-palette', label: 'アイコンパレットを開く', action: function () { VT.IconPalette && VT.IconPalette.open(); } });
      items.splice.apply(items, [atLink < 0 ? items.length : atLink + 1, 0].concat(extra)); // after 線を引く… (later index first, so atBg stays valid)
      items.splice(atBg + 1, 0, color); // right after 背景色
    }
  });

  // A block arrow (VT.ArrowShapes) drawn for a w x h frame: the same nested <svg class="icon-art"> with one path as a bundled icon.
  I.drawArrow = function (view, parent, iconId, w, h, color) {
    var a = VT.ArrowShapes.draw(iconId, w, h);
    var svg = view.el('svg', { 'class': 'icon-art', x: 0, y: 0, width: Math.max(1, w), height: Math.max(1, h), viewBox: a.vb.join(' '), preserveAspectRatio: 'none' }, parent);
    view.el('path', { fill: /^#[0-9a-fA-F]{3,8}$/.test(color || '') ? color : '#000000', 'fill-rule': 'evenodd', d: a.d }, svg);
    return svg;
  };
  // the node's box in STORED terms (a node in a mind map / tree / grid group is drawn away from its stored x / y: sx / sy)
  I.storedRect = function (n) { return { x: n.sx == null ? n.x : n.sx, y: n.sy == null ? n.y : n.sy, w: n.w, h: n.h }; };
  I.patchNode = function (id, patch) { VT.app.setNodeAttr([id], patch); }; // one undo step, refused (toast) while someone else holds it

  // ---------- flipping: 左右反転 / 上下反転 (VT.Rotate.flipPatch, kinds.js) ----------
  // Every icon of `ids` is mirrored about its own centre as seen on screen; one batch = one undo step (the menu click marks it).
  I.flip = function (ids, axis) {
    var app = VT.app, N = app.model.doc.nodes;
    ids = ids.filter(function (id) { return N[id] && N[id].type === 'icon'; });
    if (!ids.length) return false;
    for (var i = 0; i < ids.length; i++) if (app.deniedByLock(ids[i])) return false; // someone else holds it (toast)
    app.model.apply({ type: 'batch', ops: ids.map(function (id) { return { type: 'updateNode', id: id, patch: VT.Rotate.flipPatch(N[id], axis) }; }) });
    app.requestRender();
    return true;
  };
  // the two menu items for the icons among `ids` ([] if there are none); ctx = {gate, lockReason} of menus.js
  I.flipItems = function (ctx, ids) {
    var N = VT.app.model.doc.nodes;
    ids = ids.filter(function (id) { return N[id] && N[id].type === 'icon'; });
    if (!ids.length) return [];
    var why = ctx.lockReason(ids, false);
    return [
      ctx.gate(why, { key: 'icon-flip-h', label: '左右反転', action: function () { I.flip(ids, 'x'); } }),
      ctx.gate(why, { key: 'icon-flip-v', label: '上下反転', action: function () { I.flip(ids, 'y'); } })
    ];
  };

  // ---------- placing ----------
  // A new icon node centred at world (wx, wy). `id` an icon id; `name` the label.
  I.place = function (id, name, wx, wy, size) {
    var app = VT.app, w = size && size.w || I.DEFAULT_SIZE, h = size && size.h || I.DEFAULT_SIZE;
    var cid = VT.newId('c'), nid = VT.newId('n');
    var parent = app.groupAt ? app.groupAt({ x: wx, y: wy }) : 'root';
    app.history.mark(); // one icon = one undo step
    app.model.apply({
      type: 'addNode',
      content: { id: cid, text: name || '', icon: id }, // the icon is part of the CONTENT (avatars / unlinking carry it)
      node: { id: nid, type: 'icon', parentId: parent, contentId: cid, x: Math.round(wx - w / 2), y: Math.round(wy - h / 2), w: w, h: h }
    });
    app.sel.only('node', nid);
    app.requestRender();
    return nid;
  };

  // World point to place the next icon "in the middle of the view" (left of the open palette), a little cascaded.
  I.nextCenter = function () {
    var app = VT.app, r = app.svg.getBoundingClientRect(), cam = app.camera;
    var panel = document.getElementById('icon-panel'), pw = panel && panel.style.display !== 'none' ? panel.getBoundingClientRect().width : 0;
    var mid = VT.toWorld(cam, { x: (r.width - pw) / 2, y: r.height / 2 }), cx = mid.x, cy = mid.y, N = VT.app.model.doc.nodes;
    // slots of a 4-wide grid around the middle, in reading order: the first one no existing node (with its label) sits on
    var D = I.DEFAULT_SIZE, pitchX = D + 96, pitchY = D + 56, pick = null;
    for (var k = 0; k < 64 && !pick; k++) {
      var p = { x: cx + ((k % 4) - 1.5) * pitchX, y: cy + (Math.floor(k / 4) - 1) * pitchY };
      var hit = false;
      for (var id in N) {
        var n = N[id];
        if (n.type === 'group' || n.type === 'table') continue;
        if (p.x + D / 2 + 20 > n.x && p.x - D / 2 - 20 < n.x + n.w && p.y + D / 2 + 30 > n.y && p.y - D / 2 - 10 < n.y + n.h + 28) { hit = true; break; }
      }
      if (!hit) pick = p;
    }
    return pick || { x: cx, y: cy };
  };
  I.placeAtCenter = function (id, name) { var p = I.nextCenter(); return I.place(id, name, p.x, p.y); };

  // ---------- user SVGs ----------
  // File -> sanitized text -> blob of the sheet. Resolves {id:'b:<hash>', name, parsed, text} or null (a toast says why).
  I.importFile = function (file) {
    var app = VT.app, name = (file.name || 'icon.svg').replace(/\.svg$/i, '') || 'icon';
    if (file.size > 4 * VT.SvgSanitize.MAX_BYTES) { app.toast('「' + name + '」は大きすぎます（SVG の上限 ' + (VT.SvgSanitize.MAX_BYTES / 1024) + ' KB）'); return Promise.resolve(null); }
    return file.text().then(function (raw) { return I.importText(raw, name); });
  };
  I.importText = function (raw, name) {
    var app = VT.app, p = VT.SvgSanitize.parse(raw);
    if (!p.ok) { app.toast('「' + name + '」を取り込めませんでした（' + p.error + '）'); return Promise.resolve(null); }
    var text = VT.SvgSanitize.serialize(p.spec, p.viewBox);
    return VT.Attach.upload(new File([text], name + '.svg', { type: 'image/svg+xml' })).then(function (info) {
      var id = 'b:' + info.hash;
      I.remember(id, p);
      return { id: id, name: name, parsed: p, text: text };
    }, function (e) { app.toast('「' + name + '」を送れませんでした（' + e.message + '）'); return null; });
  };
  // A file node holding an SVG -> the same node turned into an icon node (links, position, group kept; one undo step).
  // The SVG goes through the strict sanitizer; if it cannot be sanitized (too big / complex / script-only ...) a toast says why and nothing changes.
  I.fileNodeToIcon = function (nodeId) {
    var app = VT.app, n = app.model.node(nodeId), c = n && app.model.doc.contents[n.contentId];
    if (!c || !c.hash) return Promise.resolve(null);
    if (!VT.Attach.okHash(c.hash)) { VT.Attach.brokenToast(); return Promise.resolve(null); }
    var name = (c.name || 'icon').replace(/\.svg$/i, '') || 'icon';
    return fetch(VT.Attach.blobUrl(c, false)).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }).then(function (raw) {
      return I.importText(raw, name);
    }).then(function (r) {
      if (!r) return null;
      var cur = app.model.node(nodeId);
      if (!cur || cur.type !== 'file') return null; // changed / deleted meanwhile
      var vb = r.parsed.viewBox, s = I.IMPORT_SIDE / Math.max(vb[2], vb[3]);
      var w = Math.max(24, Math.round(vb[2] * s)), h = Math.max(24, Math.round(vb[3] * s)), cid = VT.newId('c');
      app.history.mark();
      app.model.apply({ type: 'batch', ops: [
        { type: 'addContent', content: { id: cid, text: name, icon: r.id } },
        { type: 'updateNode', id: nodeId, patch: { type: 'icon', contentId: cid, x: Math.round(cur.x + cur.w / 2 - w / 2), y: Math.round(cur.y + cur.h / 2 - h / 2), w: w, h: h } }
      ] });
      app.sel.only('node', nodeId);
      app.requestRender();
      app.toast('アイコンにしました（Ctrl+Z で元のファイルに戻せます）');
      return nodeId;
    });
  };
  // A dropped / pasted SVG file -> an icon node around world point wp (+ off)
  I.addSvgFile = function (file, wp, off) {
    return I.importFile(file).then(function (r) {
      if (!r) return;
      var vb = r.parsed.viewBox, s = I.IMPORT_SIDE / Math.max(vb[2], vb[3]);
      var id = I.place(r.id, r.name, wp.x + off, wp.y + off, { w: Math.max(24, Math.round(vb[2] * s)), h: Math.max(24, Math.round(vb[3] * s)) });
      VT.app.toast('SVG を取り込みました（右クリック→マイアイコンに登録で、パレットに残せます）');
      return id;
    });
  };

  // ---------- マイアイコン (localStorage: the sanitized SVG text itself, so it can be used in any sheet) ----------
  I.mine = function () { try { return JSON.parse(localStorage.getItem(MINE_KEY) || '[]') || []; } catch (e) { return []; } };
  I.saveMine = function (list) { try { localStorage.setItem(MINE_KEY, JSON.stringify(list)); } catch (e) { VT.app.toast('マイアイコンを保存できません（ブラウザの保存領域がいっぱいです）'); } };
  I.addMine = function (name, text) {
    var list = I.mine(), hit = list.filter(function (m) { return m.text === text; })[0];
    if (hit) return hit;
    var m = { id: 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: name || 'icon', text: text };
    list.push(m);
    I.saveMine(list);
    if (VT.IconPalette) VT.IconPalette.refresh();
    return m;
  };
  I.removeMine = function (mid) { I.saveMine(I.mine().filter(function (m) { return m.id !== mid; })); if (VT.IconPalette) VT.IconPalette.refresh(); };
  I.registerMineFromNode = function (nodeId) {
    var app = VT.app, n = app.model.node(nodeId), ent = n && I.get((app.model.doc.contents[n.contentId] || {}).icon);
    if (!ent || ent.state !== 'ok') { app.toast('アイコンを読み込み中です。少し待ってからもう一度'); return; }
    I.addMine(app.model.textOf(nodeId) || 'icon', VT.SvgSanitize.serialize(ent.spec, ent.vb));
    app.toast('マイアイコンに登録しました（パレットの「マイアイコン」）');
  };
  // Use a マイアイコン in this sheet: its text becomes a blob of the sheet, the node points to it
  I.placeMine = function (m, wx, wy) {
    var app = VT.app, p = VT.SvgSanitize.parse(m.text);
    if (!p.ok) { app.toast('このアイコンは使えません（' + p.error + '）'); return Promise.resolve(null); }
    return VT.Attach.upload(new File([m.text], m.name + '.svg', { type: 'image/svg+xml' })).then(function (info) {
      var id = 'b:' + info.hash, vb = p.viewBox, s = I.DEFAULT_SIZE / Math.max(vb[2], vb[3]) * 1.0;
      I.remember(id, p);
      var pt = wx == null ? I.nextCenter() : { x: wx, y: wy };
      return I.place(id, m.name, pt.x, pt.y, { w: Math.max(24, Math.round(vb[2] * s)), h: Math.max(24, Math.round(vb[3] * s)) });
    }, function (e) { app.toast('送れませんでした（' + e.message + '）'); return null; });
  };

  // "アイコンを置く…" in the canvas right-click menu (appended after the "xxxを作る" items of the registry)
  var createItems = K.createItems;
  K.createItems = function (app, wp) {
    var out = createItems.call(this, app, wp);
    out.push({ key: 'create-icon', label: 'アイコンを置く…', action: function () { if (VT.IconPalette) VT.IconPalette.open(); } });
    return out;
  };

  return I;
})();
