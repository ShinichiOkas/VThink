// Copy / cut / paste of the selection (Ctrl+C / Ctrl+X / Ctrl+V and the right-click menus).
//
//   Ctrl+C   the selected boxes (a group / frame with everything inside, a table whole, attachments, boxes with inner nodes ...) and the
//            lines between them go to the SYSTEM clipboard as text:  "vthink-clip:" + JSON  (a person who pastes it into a text editor
//            gets readable JSON; a little text/html summary rides along). The JSON is a sheet file (docs/saveload-format.md, format
//            "vthink-sheet") plus a "clip" header, so it is validated by VT.SaveLoad.parse like a file from outside.
//   Ctrl+V   a paste event whose text starts with the marker = VThink boxes: they are placed as INDEPENDENT copies (new ids everywhere:
//            boxes, contents, lines, inner-node ids) with the top-left of their bounding rectangle at the mouse pointer (the pointer
//            while it is over the sheet; else the centre of the view). Pasting the same thing again at the same spot shifts it by 16 px
//            each time. The pasted boxes are selected; ONE Ctrl+Z removes all of it. Anything else on the clipboard (Excel cells ->
//            a table, a picture -> an attachment, plain text -> a text box) is left to attachments.js as before.
//   Ctrl+X   copy + delete (one Ctrl+Z puts them back). Not while someone else holds one of the boxes (copy still works).
//   Typing in a text field / the box editor: the browser's own text copy / paste, untouched.
//   Fallback: the last copy is also kept in memory (this tab); a paste whose clipboard is empty / unreadable uses it.
//
// Pasting a box dropped on a group puts it in that group (the same rule as dragging, app.groupAt); inside a group with a live layout
// (mind map / tree / grid) it goes to the top level instead (the layout would draw it somewhere else).
// Attachments: bytes live in the sheet's blob store. Pasting into ANOTHER sheet (same host) fetches them from the source sheet and uploads
// them to this one; small ones are also embedded in the clipboard text, so another PC's host gets them too.
var VT = window.VT || (window.VT = {});

VT.Clipboard = (function () {
  var MARK = 'vthink-clip:';
  var SHIFT_PX = 16;             // a repeated paste at the same spot moves by this many screen px
  var EMBED_ONE = 4 * 1024 * 1024, EMBED_ALL = 12 * 1024 * 1024; // attachments embedded in the clipboard text
  var HASH_RE = /^[0-9a-f]{64}$/;
  var TEXT_KEYS = { text: 1, label: 1, name: 1, title: 1 };

  // ---------------------------------------------------------------- plain <-> Yjs entities (same shape as saveload.js)
  function entityOf(ym) {
    var o = {}, y = null;
    ym.forEach(function (v, k) {
      if (v instanceof Y.Array) { o[k] = v.toJSON(); (y = y || {})[k] = 'array'; }
      else if (v instanceof Y.Map) { o[k] = v.toJSON(); (y = y || {})[k] = 'map'; }
      else if (Y.Text && v instanceof Y.Text) { o[k] = v.toString(); (y = y || {})[k] = 'text'; }
      else if (v !== undefined) o[k] = v === null ? null : JSON.parse(JSON.stringify(v));
    });
    if (y) o.$y = y;
    return o;
  }
  function toYEntity(e) {
    var y = e.$y || {}, m = new Y.Map();
    Object.keys(e).forEach(function (k) {
      if (k === '$y' || e[k] === undefined) return;
      var v = e[k], t = y[k];
      if (t === 'array' && Array.isArray(v)) { var ya = new Y.Array(); ya.push(v); m.set(k, ya); }
      else if (t === 'map' && v && typeof v === 'object' && !Array.isArray(v)) { var ym = new Y.Map(); Object.keys(v).forEach(function (kk) { ym.set(kk, v[kk]); }); m.set(k, ym); }
      else if (t === 'text' && typeof v === 'string') { var yt = new Y.Text(); yt.insert(0, v); m.set(k, yt); }
      else m.set(k, v);
    });
    return m;
  }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
  function strHash(s) { var h = 5381, i; for (i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return s.length + ':' + h; }
  function b64(buf) {
    var bytes = new Uint8Array(buf), s = '', i, CH = 0x8000;
    for (i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  }
  function unb64(s) { var bin = atob(s), n = bin.length, a = new Uint8Array(n), i; for (i = 0; i < n; i++) a[i] = bin.charCodeAt(i); return a; }

  function install(app) {
    var C = {};
    var G = VT.Groups, A = VT.Attach;
    var mem = null;            // {text, key}: the last copy of this tab
    var pointer = null;        // client position of the mouse while it is over the sheet, else null
    var last = null;           // the last paste: {key, x, y, n} (to shift a repeat at the same spot)
    var forced = false;        // a menu command runs execCommand('copy' | 'cut') through the same handlers
    var copySeq = 0;
    function nodes() { return app.model.doc.nodes; }

    app.svg.addEventListener('pointermove', function (e) { pointer = { x: e.clientX, y: e.clientY }; });
    app.svg.addEventListener('pointerleave', function () { pointer = null; });

    // ---------------------------------------------------------------- what is copied
    // The selected boxes (top-most ones + everything inside a group), as ids in order.
    function closure() {
      var N = nodes(), ids = app.selectedNodeIds();
      var roots = ids.filter(function (id) { return !G.ancestors(N, id).some(function (a) { return ids.indexOf(a) >= 0; }); });
      var inSet = {}, order = [];
      roots.forEach(function (r) {
        [r].concat(N[r].type === 'group' ? G.descendants(N, r) : []).forEach(function (x) { if (!inSet[x] && N[x]) { inSet[x] = true; order.push(x); } });
      });
      return { roots: roots, order: order, inSet: inSet };
    }

    function heldReason() { // why the selection cannot be cut right now (someone else holds a box of it), or null
      var cl = closure(), i, l;
      for (i = 0; i < cl.order.length; i++) {
        l = app.presence.lockedByOther(cl.order[i]);
        if (l) return l.name + ' さんが操作中です';
        if (nodes()[cl.order[i]].type === 'table' && app.tableHeldBy && app.tableHeldBy(cl.order[i])) return 'ほかの人が表を編集中です';
      }
      return null;
    }

    // -> {text, html, nodes, edges, blobs: {hash: {name, mime, size}}, payload} or null when nothing copyable is selected
    function build() {
      var N = nodes(), cl = closure();
      if (!cl.order.length) return null;
      var ydoc = app.ydoc, YN = ydoc.getMap('nodes'), YC = ydoc.getMap('contents'), YE = ydoc.getMap('edges');
      var nlist = [], clist = [], seenC = {}, blobs = {}, i;
      function addContent(cid) {
        if (!cid || seenC[cid]) return;
        var yc = YC.get(cid);
        if (!(yc instanceof Y.Map)) return;
        seenC[cid] = true;
        var e = entityOf(yc); if (e.id === undefined) e.id = cid;
        clist.push(e);
        if (typeof e.hash === 'string' && HASH_RE.test(e.hash)) blobs[e.hash] = { name: e.name || null, mime: e.mime || null, size: typeof e.size === 'number' ? e.size : null };
      }
      cl.order.forEach(function (id) {
        var yn = YN.get(id);
        if (!(yn instanceof Y.Map)) return;
        var e = entityOf(yn); if (e.id === undefined) e.id = id;
        nlist.push(e);
        addContent(e.contentId);
        if (e.cells && typeof e.cells === 'object') Object.keys(e.cells).forEach(function (k) { addContent(e.cells[k]); }); // a table's cells
        if (typeof e.icon === 'string' && e.icon.indexOf('b:') === 0 && HASH_RE.test(e.icon.slice(2))) blobs[e.icon.slice(2)] = blobs[e.icon.slice(2)] || { name: 'icon.svg', mime: null, size: null };
      });
      var elist = [];
      YE.forEach(function (ye, eid) {
        var raw = entityOf(ye);
        if (!raw.from || !raw.to) return;
        if (!cl.inSet[VT.Table.baseId(raw.from.nodeId)] || !cl.inSet[VT.Table.baseId(raw.to.nodeId)]) return;
        if (raw.id === undefined) raw.id = eid;
        elist.push(raw);
      });
      // where the picture is DRAWN (a mirror rect: a group's outline, a table's size; a box inside a live layout is drawn away from its stored x / y)
      var box = { x: Infinity, y: Infinity }, roots = {};
      cl.roots.forEach(function (id) {
        var n = N[id];
        roots[id] = { x: n.x, y: n.y, w: n.w, h: n.h, type: n.type, fixed: !!n.fixed };
        if (n.x < box.x) box.x = n.x;
        if (n.y < box.y) box.y = n.y;
      });
      var file = {
        format: 'vthink-sheet', version: 1, generator: 'VThink clipboard',
        clip: { v: 1, id: VT.newId('k'), sheet: app.sheet, origin: location.origin, box: box, roots: roots },
        nodes: nlist, contents: clist, edges: elist
      };
      var payload = file;
      var text = MARK + JSON.stringify(file);
      var summary = 'VThink の箱 ' + nlist.length + ' 個' + (elist.length ? '・線 ' + elist.length + ' 本' : '');
      return { text: text, html: '<meta charset="utf-8"><span data-vthink-clip="1">' + summary + '</span>', nodes: nlist.length, edges: elist.length, blobs: blobs, payload: payload, summary: summary };
    }

    // ---------------------------------------------------------------- copy / cut events
    function skipTarget(e) { // typing somewhere: the browser's own copy / paste
      if (forced) return false;
      if (app.editor.isEditing()) return true;
      var t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return true;
      var s = window.getSelection && window.getSelection();
      if (s && !s.isCollapsed && String(s).length) return true; // the person selected page text (e.g. the share URL): that is what Ctrl+C means
      return false;
    }

    function remember(b) {
      mem = { text: b.text, key: strHash(b.text) };
      copySeq++;
      embedLater(b, copySeq);
    }

    // Small attachments also go INTO the clipboard text (a few moments after the copy), so a paste on another PC's host brings them.
    function embedLater(b, seq) {
      var hs = Object.keys(b.blobs);
      if (!hs.length) return;
      var total = 0, att = {}, p = Promise.resolve();
      hs.forEach(function (h) {
        var info = b.blobs[h], declared = typeof info.size === 'number' ? info.size : 0;
        if (declared > EMBED_ONE) return;
        p = p.then(function () {
          if (seq !== copySeq || total + declared > EMBED_ALL) return null;
          return fetch('/blob/' + h + '?sheet=' + encodeURIComponent(app.sheet)).then(function (r) { return r.ok ? r.arrayBuffer() : null; }).then(function (buf) {
            if (!buf || buf.byteLength > EMBED_ONE || total + buf.byteLength > EMBED_ALL) return;
            total += buf.byteLength;
            att[h] = { name: info.name, mime: info.mime, size: buf.byteLength, embedded: true, encoding: 'base64', data: b64(buf) };
          }, function () { /* leave it a reference */ });
        });
      });
      p.then(function () {
        if (seq !== copySeq || !Object.keys(att).length) return;
        var file = Object.assign({}, b.payload, { attachments: att });
        var text = MARK + JSON.stringify(file);
        mem = { text: text, key: strHash(b.text) }; // same key: it is still "the same copy" for the repeat shift
        if (document.hasFocus() && navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).catch(function () { /* not allowed now: the reference-only text stays on the clipboard */ });
        }
      });
    }

    function onCopy(e, cut) {
      if (skipTarget(e)) return;
      var b = build();
      if (!b) {
        if (!forced && !app.sel.edgeIds().length) app.toast('コピーする箱を選んでください');
        else if (!forced) app.toast('線だけはコピーできません（両端の箱もいっしょに選んでください）');
        return;
      }
      if (cut) {
        var why = heldReason();
        if (why) { e.preventDefault(); app.toast(why + '。切り取りはできません（コピーはできます）'); return; }
      }
      if (!e.clipboardData) return;
      e.clipboardData.setData('text/plain', b.text);
      e.clipboardData.setData('text/html', b.html);
      e.preventDefault();
      remember(b);
      C.lastCopy = { nodes: b.nodes, edges: b.edges };
      if (cut) {
        app.history.mark();
        app.deleteSelection();
        app.toast(b.summary + 'を切り取りました（Ctrl+Z で戻せます）');
      } else app.toast(b.summary + 'をコピーしました');
    }
    window.addEventListener('copy', function (e) { onCopy(e, false); }, true);
    window.addEventListener('cut', function (e) { onCopy(e, true); }, true);

    // Menu commands: through the same handler (execCommand fires the copy / cut event), else straight to the clipboard API.
    function viaCommand(cmd) {
      var fired = false, probe = function () { fired = true; };
      window.addEventListener(cmd, probe, true);
      forced = true;
      var ok = false;
      try { ok = document.execCommand(cmd); } catch (err) { ok = false; }
      forced = false;
      window.removeEventListener(cmd, probe, true);
      return ok && fired;
    }
    C.copy = function () {
      app.editor.commit();
      if (viaCommand('copy')) return true;
      var b = build();
      if (!b) { app.toast('コピーする箱を選んでください'); return false; }
      remember(b);
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(b.text).catch(function () { app.toast('ブラウザが許可していないため、この画面の中だけにコピーしました'); });
      app.toast(b.summary + 'をコピーしました');
      return true;
    };
    C.cut = function () {
      app.editor.commit();
      var why = heldReason();
      if (why) { app.toast(why + '。切り取りはできません（コピーはできます）'); return false; }
      if (viaCommand('cut')) return true;
      var b = build();
      if (!b) { app.toast('切り取る箱を選んでください'); return false; }
      remember(b);
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(b.text).catch(function () { /* in-tab copy still works */ });
      app.history.mark();
      app.deleteSelection();
      app.toast(b.summary + 'を切り取りました（Ctrl+Z で戻せます）');
      return true;
    };

    // ---------------------------------------------------------------- paste
    window.addEventListener('paste', function (e) {
      if (skipTarget(e)) return;
      var cd = e.clipboardData;
      if (!cd) return;
      var text = cd.getData('text/plain') || '';
      var files = (cd.files && cd.files.length) || 0, i;
      if (!files && cd.items) for (i = 0; i < cd.items.length; i++) if (cd.items[i].kind === 'file') files++;
      if (text.indexOf(MARK) === 0) {
        e.preventDefault(); e.stopImmediatePropagation();
        C.paste(text, pointer);
      } else if (!text && !files && mem) { // the clipboard gave us nothing: this tab's own last copy
        e.preventDefault(); e.stopImmediatePropagation();
        C.paste(mem.text, pointer);
      }
    }, true);

    // 'where': a client point {x, y} or null (= the centre of the view). Returns a Promise of the new root ids ([] if nothing was pasted).
    C.paste = function (text, where) {
      var meta, parsed;
      try {
        var raw = text.slice(MARK.length);
        meta = JSON.parse(raw).clip;
        parsed = VT.SaveLoad.parse(raw);
      } catch (err) {
        app.toast('貼り付けられません: ' + (err && err.userMessage ? err.userMessage : 'クリップボードの内容を読めませんでした'));
        return Promise.resolve([]);
      }
      if (!meta || !meta.box || !meta.roots || !parsed.file.nodes.length) { app.toast('貼り付けられるものがありません'); return Promise.resolve([]); }
      // the spot is fixed NOW (the pointer may move while attachments travel)
      var wp = A.clientToWorld(where), k = app.camera.k || 1, key = typeof meta.id === 'string' ? meta.id : strHash(text.length > 400 ? text.slice(0, 200) + text.slice(-200) : text); // one copy = one id (a repeat of it is shifted)
      var at = { x: wp.x, y: wp.y }, n = 0;
      var tol = 4 / k;
      if (last && last.key === key && Math.abs(last.x - wp.x) <= tol && Math.abs(last.y - wp.y) <= tol) {
        n = last.n + 1;
        at = { x: last.x + n * SHIFT_PX / k, y: last.y + n * SHIFT_PX / k };
        last = { key: key, x: last.x, y: last.y, n: n };
      } else last = { key: key, x: wp.x, y: wp.y, n: 0 };
      return transferBlobs(meta, parsed.file).then(function (res) {
        var ids = apply(parsed.file, meta, at);
        var bits = [];
        if (res.failed) bits.push('添付 ' + res.failed + ' 件はこのシートに送れませんでした');
        app.toast(parsed.file.nodes.length + ' 個' + (parsed.file.edges.length ? '・線 ' + parsed.file.edges.length + ' 本' : '') + 'を貼り付けました' + (bits.length ? '（' + bits.join('・') + '）' : '') + '（Ctrl+Z で取り消せます）');
        return ids;
      });
    };

    function blobHashes(f) {
      var h = {};
      f.contents.forEach(function (c) { if (typeof c.hash === 'string' && HASH_RE.test(c.hash)) h[c.hash] = 1; });
      f.nodes.forEach(function (nn) { if (typeof nn.icon === 'string' && nn.icon.indexOf('b:') === 0 && HASH_RE.test(nn.icon.slice(2))) h[nn.icon.slice(2)] = 1; });
      return Object.keys(h);
    }

    // Another sheet / another host: the attachments' bytes go to THIS sheet's blob store first (content addressed: re-sending is harmless).
    function transferBlobs(meta, f) {
      var res = { failed: 0 };
      var hs = blobHashes(f);
      if (!hs.length || (meta.sheet === app.sheet && meta.origin === location.origin)) return Promise.resolve(res);
      var p = Promise.resolve();
      hs.forEach(function (h) {
        p = p.then(function () {
          var emb = f.attachments && f.attachments[h] && f.attachments[h].data, get;
          if (emb) { try { get = Promise.resolve(unb64(emb)); } catch (e1) { get = Promise.resolve(null); } }
          else if (meta.origin === location.origin && typeof meta.sheet === 'string') {
            get = fetch('/blob/' + h + '?sheet=' + encodeURIComponent(meta.sheet)).then(function (r) { return r.ok ? r.arrayBuffer() : null; }).then(function (b) { return b ? new Uint8Array(b) : null; }, function () { return null; });
          } else get = Promise.resolve(null);
          return get.then(function (bytes) {
            if (!bytes) { res.failed++; return null; }
            return fetch('/blob?sheet=' + encodeURIComponent(app.sheet), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes })
              .then(function (r) { return r.ok ? r.json() : null; })
              .then(function (j) { if (!j || j.hash !== h) res.failed++; }, function () { res.failed++; });
          });
        });
      });
      return p.then(function () { return res; });
    }

    // Replace every string that is an old node id (a part id "<table>#..." too) inside a plain value; free text keys are left alone.
    function remapDeep(v, map, key) {
      if (typeof v === 'string') {
        if (TEXT_KEYS[key]) return v;
        if (map[v] !== undefined) return map[v];
        var h = v.indexOf('#');
        if (h > 0 && map[v.slice(0, h)] !== undefined) return map[v.slice(0, h)] + v.slice(h);
        return v;
      }
      if (Array.isArray(v)) return v.map(function (x) { return remapDeep(x, map, key); });
      if (v && typeof v === 'object') { var o = {}; Object.keys(v).forEach(function (kk) { o[kk] = remapDeep(v[kk], map, kk); }); return o; }
      return v;
    }

    // A copy of content `c` with new inner-node ids ({@id}..{/@id}); marks[oldId] = newId is filled for the lines that end on those ranges.
    var MARK_RE = /\{(\/?)@([a-z0-9]{3,12})\}/g;
    function copyContent(c, marks) {
      var o = clone(c), all = '';
      Object.keys(o).forEach(function (k) { if (typeof o[k] === 'string') all += o[k]; });
      Object.keys(o).forEach(function (k) {
        if (k === 'id' || typeof o[k] !== 'string' || o[k].indexOf('{') < 0) return;
        o[k] = o[k].replace(MARK_RE, function (m, slash, id) {
          if (!marks[id]) { marks[id] = VT.Inner.newId(all); all += marks[id]; }
          return '{' + slash + '@' + marks[id] + '}';
        });
      });
      return o;
    }

    // Where a pasted top-level box goes: the group under its centre (the drag rule), else the top level.
    function parentFor(rect) {
      var N = nodes(), gid = app.groupAt({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }, null, rect);
      if (gid === 'root' || !N[gid]) return 'root';
      if (G.isLive(N[gid]) || G.ancestors(N, gid).some(function (a) { return G.isLive(N[a]); })) return 'root';
      if (app.presence.lockedByOther(gid)) return 'root';
      return gid;
    }

    // Write the copies. ONE Yjs transaction = ONE Ctrl+Z step. Returns the new top-level box ids.
    function apply(f, meta, at) {
      var ydoc = app.ydoc, YN = ydoc.getMap('nodes'), YC = ydoc.getMap('contents'), YE = ydoc.getMap('edges');
      var dx = Math.round(at.x - meta.box.x), dy = Math.round(at.y - meta.box.y);
      var map = {}, cById = {}, inSet = {}, nodeMarks = {}, newContents = [], newNodes = [], newEdges = [], newRoots = [];
      f.contents.forEach(function (c) { cById[c.id] = c; });
      f.nodes.forEach(function (nn) { inSet[nn.id] = true; map[nn.id] = VT.newId(nn.type === 'group' ? 'g' : 'n'); });
      f.nodes.forEach(function (nn) {
        var o = remapDeep(nn, map, ''), marks = nodeMarks[nn.id] = {};
        o.id = map[nn.id];
        // each box gets its OWN content (a copy of an avatar is an independent box, not another view of the same text)
        var base = cById[nn.contentId] || { id: nn.contentId, text: '' };
        var nc = copyContent(base, marks); nc.id = VT.newId('c'); o.contentId = nc.id; newContents.push(nc);
        if (o.cells && typeof o.cells === 'object') {
          Object.keys(o.cells).forEach(function (ck) {
            var cc = cById[nn.cells[ck]];
            if (!cc) { delete o.cells[ck]; return; }
            var cn = copyContent(cc, {}); cn.id = VT.newId('c'); o.cells[ck] = cn.id; newContents.push(cn);
          });
        }
        var rootInfo = meta.roots[nn.id];
        if (rootInfo) { // a top-level box: placed from where it is DRAWN
          o.x = Math.round(rootInfo.x + dx); o.y = Math.round(rootInfo.y + dy);
          o.parentId = parentFor({ x: o.x, y: o.y, w: rootInfo.w, h: rootInfo.h, type: rootInfo.type, fixed: rootInfo.fixed });
          newRoots.push(o.id);
        } else {
          o.x = nn.x + dx; o.y = nn.y + dy;
          o.parentId = inSet[nn.parentId] ? map[nn.parentId] : 'root';
        }
        newNodes.push(o);
      });
      f.edges.forEach(function (e) {
        var o = remapDeep(e, map, '');
        o.id = VT.newId('e');
        ['from', 'to'].forEach(function (side) {
          var end = e[side], base = end && VT.Table.baseId(end.nodeId), mk = nodeMarks[base];
          if (o[side] && end && end.anchorId) o[side].anchorId = (mk && mk[end.anchorId]) || null;
          if (o[side] && !o[side].anchorId) delete o[side].anchorId;
        });
        if (Array.isArray(o.waypoints)) o.waypoints = o.waypoints.map(function (p) { return p && typeof p.x === 'number' ? Object.assign({}, p, { x: p.x + dx, y: p.y + dy }) : p; });
        newEdges.push(o);
      });
      app.editor.commit();
      app.history.mark();
      ydoc.transact(function () {
        newContents.forEach(function (c) { YC.set(c.id, toYEntity(c)); });
        newNodes.forEach(function (nn) { YN.set(nn.id, toYEntity(nn)); });
        newEdges.forEach(function (e) { YE.set(e.id, toYEntity(e)); });
      }, VT.LOCAL);
      app.history.mark();
      app.sel.clear();
      newRoots.forEach(function (id) { app.sel.add('node', id); });
      app.requestRender();
      C.lastPaste = { roots: newRoots, nodes: newNodes.length, edges: newEdges.length, dx: dx, dy: dy };
      return newRoots;
    }

    // ---------------------------------------------------------------- the right-click menus
    // 貼り付け from a menu: the system clipboard cannot be read without the browser's permission, so ask for the text; VThink boxes
    // paste here (cp = the right-click position); anything else goes to the old path (`legacy`: pictures, tab-separated text, text).
    C.menuPaste = function (cp, legacy) {
      var cb = navigator.clipboard;
      function fromMemory(why) {
        if (mem) { app.toast(why); C.paste(mem.text, cp); return true; }
        return false;
      }
      if (!cb || !cb.readText) { if (!fromMemory('ブラウザが許可していないため、この画面でコピーしたものを貼り付けました')) legacy(); return; }
      cb.readText().then(function (t) {
        if (t && t.indexOf(MARK) === 0) C.paste(t, cp);
        else legacy(); // a picture / tab-separated text / plain text: the old path
      }, function () {
        if (!fromMemory('ブラウザが許可していないため、この画面でコピーしたものを貼り付けました')) legacy();
      });
    };

    // コピー / 切り取り / 貼り付け go in before 削除 (the item key 'delete') of every box / group / line menu
    C.decorate = function (items, cp) {
      var at = -1, i;
      for (i = 0; i < items.length; i++) if (items[i] && items[i].key === 'delete') at = i;
      if (at < 0) return items;
      var cl = closure(), why = cl.order.length ? null : '箱を選んでください（線だけはコピーできません）', held = why ? why : heldReason();
      var add = [
        { key: 'clip-copy', label: 'コピー', shortcut: 'Ctrl+C', disabled: !!why, reason: why, action: function () { C.copy(); } },
        { key: 'clip-cut', label: '切り取り', shortcut: 'Ctrl+X', disabled: !!held, reason: held, action: function () { C.cut(); } },
        { key: 'clip-paste', label: '貼り付け', shortcut: 'Ctrl+V', action: function () { C.menuPaste(cp, function () { app.toast('貼り付けるものがありません（箱をコピーするか、ブラウザの許可を確かめてください）'); }); } },
        { separator: true }
      ];
      items.splice.apply(items, [at, 0].concat(add));
      return items;
    };

    C.MARK = MARK;
    C.build = build;
    C.pointer = function () { return pointer; };
    return C;
  }

  return { MARK: MARK, install: install };
})();

if (VT.app) VT.clipboard = VT.app.clipboard = VT.Clipboard.install(VT.app);
