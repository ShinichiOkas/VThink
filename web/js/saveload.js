// Save / load a whole sheet as a JSON file (.vthink.json). Format: docs/saveload-format.md.
//
//   [ファイル ▾] in the toolbar:  保存（JSON）  Ctrl+S  /  ファイルから開く…（現在のシートを置き換え）  /  ファイルを取り込む…（現在のシートに追加）
//   Drop a .vthink.json on the canvas: 取り込み (add) at the drop point.
//
// The file is made GENERICALLY from the Y.Doc, not from per-kind code: every entry of the maps nodes / contents / edges becomes
// one JSON object holding all its keys (so a kind or attribute added later, e.g. edge.route = 'curve', is saved and restored
// untouched). Nested Yjs types inside an entry (a table's rows / cols arrays and its maps) are saved as plain JSON and
// listed in the entry's "$y" ({"rows": "array", "cells": "map"}) so loading can rebuild them as the same Yjs types.
//
//   replace (開く)   one Yjs transaction with origin VT.LOCAL = ONE Ctrl+Z step (nodes / contents / edges are the undo scope).
//                    Host only. Sheet settings and named styles are merged in (the file's keys win) and are NOT part of the undo step.
//   add (取り込む)   all ids are made new (nothing of the sheet is overwritten), the picture is moved to the view centre /
//                    drop point, the new boxes are selected, ONE Ctrl+Z step. Guests may do it.
//   attachments      bytes live in the host's blob store (content-addressed). EVERY attachment the page can read is embedded as
//                    base64 in "attachments" (host and guest alike: the file alone brings the pictures / files back in any sheet, on
//                    any host). Only past EMBED_ALL in all (what a browser can still read back as one file) the rest stays a reference
//                    (hash); loading a reference fetches it from the file's own sheet of the same host when it can.
var VT = window.VT || (window.VT = {});

VT.SaveLoad = (function () {
  var FORMAT = 'vthink-sheet', VERSION = 1;
  var CORE_MAPS = ['nodes', 'contents', 'edges', 'settings', 'styles'];
  // A file is read back as ONE string (Chrome: at most ~512 M characters), so the whole file stays under 500 MB and the embedded
  // attachments under 360 MB (base64 = 4/3 of the bytes -> 480 MB of text). A single blob is at most 50 MB on the host.
  var MAX_FILE_BYTES = 500 * 1024 * 1024; // text of the whole file
  var MAX_ENTITIES = 60000;
  var EMBED_ALL = 360 * 1024 * 1024;
  var SHEET_RE = /^[A-Za-z0-9_-]{1,64}$/;
  var HASH_RE = /^[0-9a-f]{64}$/;
  var BAD_KEYS = { '__proto__': 1, 'constructor': 1, 'prototype': 1 };

  // ---------------------------------------------------------------- writing
  function plain(v) { return v === undefined ? null : JSON.parse(JSON.stringify(v)); }

  function sortedObj(o) {
    var out = {};
    Object.keys(o).sort().forEach(function (k) { out[k] = o[k]; });
    return out;
  }

  // One Y.Map entry -> a plain object (+ "$y" when it holds nested Yjs types)
  function entityOf(ym) {
    var o = {}, y = null;
    ym.forEach(function (v, k) {
      if (v instanceof Y.Array) { o[k] = v.toJSON(); (y = y || {})[k] = 'array'; }
      else if (v instanceof Y.Map) { o[k] = v.toJSON(); (y = y || {})[k] = 'map'; }
      else if (Y.Text && v instanceof Y.Text) { o[k] = v.toString(); (y = y || {})[k] = 'text'; }
      else if (v !== undefined) o[k] = plain(v);
    });
    o = sortedObj(o);
    if (y) o.$y = sortedObj(y);
    return o;
  }

  function entitiesOf(ymap) {
    var list = [];
    ymap.forEach(function (ym, id) {
      if (ym instanceof Y.Map) { var e = entityOf(ym); if (e.id === undefined) e.id = id; list.push(e); }
    });
    list.sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    return list;
  }

  function plainMap(ymap) {
    var o = {};
    ymap.forEach(function (v, k) { o[k] = v instanceof Y.AbstractType ? v.toJSON() : plain(v); });
    return sortedObj(o);
  }

  // Every blob (content hash, uploaded icon) the file refers to
  // An imported SVG icon is "b:<hash>" in its CONTENT's `icon` (icons.js); old data may hold it in the node's `icon`. Both are blobs.
  function iconHash(v) { return typeof v === 'string' && v.indexOf('b:') === 0 && HASH_RE.test(v.slice(2)) ? v.slice(2) : null; }
  function blobHashes(nodes, contents) {
    var h = {};
    contents.forEach(function (c) {
      if (typeof c.hash === 'string' && HASH_RE.test(c.hash)) h[c.hash] = c;
      var ih = iconHash(c.icon);
      if (ih) h[ih] = h[ih] || { name: (c.text ? String(c.text).split('\n')[0] : 'icon') + '.svg', mime: 'image/svg+xml' };
    });
    nodes.forEach(function (n) {
      var ih = iconHash(n.icon);
      if (ih) h[ih] = h[ih] || { name: n.label || 'icon.svg', mime: 'image/svg+xml' };
    });
    return h;
  }

  // The sheet as a JS object (no attachment bytes yet). Always read from the Y.Doc, never from the derived mirror.
  function snapshot(app) {
    var ydoc = app.ydoc;
    var nodes = entitiesOf(ydoc.getMap('nodes')), contents = entitiesOf(ydoc.getMap('contents')), edges = entitiesOf(ydoc.getMap('edges'));
    var file = {
      format: FORMAT,
      version: VERSION,
      savedAt: new Date().toISOString(),
      generator: 'VThink',
      sheet: { name: app.sheet },
      settings: plainMap(ydoc.getMap('settings')),
      styles: plainMap(ydoc.getMap('styles')),
      nodes: nodes,
      contents: contents,
      edges: edges
    };
    // any other top-level map of the document (a future feature) rides along untouched
    var maps = {}, any = false;
    ydoc.share.forEach(function (t, name) {
      if (CORE_MAPS.indexOf(name) >= 0) return;
      var m = t instanceof Y.Map ? t : (t instanceof Y.AbstractType && !t._start && t._map && t._map.size ? ydoc.getMap(name) : null);
      if (m) { maps[name] = plainMap(m); any = true; }
    });
    if (any) file.maps = maps;
    file._hashes = blobHashes(nodes, contents); // internal, removed by embed()
    return file;
  }

  // The SELECTED PART of the sheet as a file object (same format; "partial" marks it as a part). Null when no box is selected.
  //   boxes   the selected boxes + everything inside a selected group / frame (a table is one box, all its cells come with it)
  //   lines   only those whose both ends (a table part "<table>#..." counts as its table) are among the boxes
  //   contents every content a kept box refers to (also a table's cell contents); inner nodes (anchors) live in those texts and in the lines' ends
  //   styles  none: a named style is copied into the boxes when applied, no box refers to it afterwards
  //   x / y   moved so the part's top-left corner is at (80, 120) (the loader places it like any import: new sheet as saved, "取り込む" at the view centre)
  // A box whose group is not selected becomes a top level box; it keeps the place it is drawn at (a group with an automatic layout derives its children's places).
  function snapshotPart(app) {
    var full = snapshot(app), byId = {}, keep = {}, i;
    full.nodes.forEach(function (n) { byId[n.id] = n; });
    app.sel.nodeIds().forEach(function (id) { id = String(id).split('#')[0]; if (byId[id]) keep[id] = true; });
    if (!Object.keys(keep).length) return null;
    for (var grew = true; grew;) {
      grew = false;
      full.nodes.forEach(function (n) { if (!keep[n.id] && typeof n.parentId === 'string' && keep[n.parentId]) { keep[n.id] = true; grew = true; } });
    }
    var shown = app.model.doc.nodes;
    var nodes = full.nodes.filter(function (n) { return keep[n.id]; }).map(function (n) {
      var o = plain(n);
      if (typeof o.parentId !== 'string' || !o.parentId || !keep[o.parentId]) {
        if (o.parentId && o.parentId !== 'root' && shown[o.id] && typeof shown[o.id].x === 'number' && typeof shown[o.id].y === 'number') { o.x = shown[o.id].x; o.y = shown[o.id].y; }
        o.parentId = 'root';
      }
      return o;
    });
    function base(end) { return end && typeof end.nodeId === 'string' ? end.nodeId.split('#')[0] : ''; }
    var edges = full.edges.filter(function (e) { return keep[base(e.from)] && keep[base(e.to)]; }).map(plain);
    var cmap = {}, need = {};
    full.contents.forEach(function (c) { cmap[c.id] = c; });
    (function scan(v, key) {
      if (typeof v === 'string') { if (!TEXT_KEYS[key] && cmap[v]) need[v] = true; }
      else if (Array.isArray(v)) v.forEach(function (x) { scan(x, key); });
      else if (v && typeof v === 'object') Object.keys(v).forEach(function (k) { scan(v[k], k); });
    })(nodes, '');
    var contents = full.contents.filter(function (c) { return need[c.id]; }).map(plain);
    var file = {
      format: FORMAT, version: VERSION, savedAt: full.savedAt, generator: 'VThink',
      sheet: { name: app.sheet },
      partial: { of: app.sheet, nodes: nodes.length, edges: edges.length },
      settings: {}, styles: {},
      nodes: nodes, contents: contents, edges: edges
    };
    var bb = bbox(sizedNodes(file));
    if (bb) {
      var dx = Math.round(80 - bb.x0), dy = Math.round(120 - bb.y0); // a group title sits above its boxes: keep it clear of the toolbar
      nodes.forEach(function (n) { n.x += dx; n.y += dy; });
      edges.forEach(function (e) {
        if (Array.isArray(e.waypoints)) e.waypoints = e.waypoints.map(function (p) { return p && typeof p.x === 'number' ? Object.assign({}, p, { x: p.x + dx, y: p.y + dy }) : p; });
      });
    }
    file._hashes = blobHashes(nodes, contents); // internal, removed by embed()
    return file;
  }

  function b64(buf) {
    var bytes = new Uint8Array(buf), s = '', i, CH = 0x8000;
    for (i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  }
  function unb64(s) {
    var bin = atob(s), n = bin.length, a = new Uint8Array(n);
    for (var i = 0; i < n; i++) a[i] = bin.charCodeAt(i);
    return a;
  }

  // Fetch the blobs the sheet uses and embed them (all of them, up to EMBED_ALL in all). Resolves the file object
  // (stats in file._stats, not serialized: embedded / tooBig = over EMBED_ALL, a reference only / missing = could not be read).
  function embed(app, file) {
    var hashes = file._hashes; delete file._hashes;
    var list = Object.keys(hashes).sort(), total = 0, att = {}, embedded = 0, tooBig = 0, missing = 0;
    var p = Promise.resolve();
    list.forEach(function (h) {
      p = p.then(function () {
        var info = hashes[h] || {};
        var declared = typeof info.size === 'number' ? info.size : 0;
        var entry = { name: info.name || null, mime: info.mime || null, size: declared || null, embedded: false };
        att[h] = entry;
        if (total + declared > EMBED_ALL) { tooBig++; return null; }
        return fetch('/blob/' + h + '?sheet=' + encodeURIComponent(app.sheet)).then(function (r) {
          if (!r.ok) { missing++; return null; }
          return r.arrayBuffer();
        }).then(function (buf) {
          if (!buf) return;
          if (total + buf.byteLength > EMBED_ALL) { tooBig++; entry.size = buf.byteLength; return; }
          total += buf.byteLength;
          entry.size = buf.byteLength; entry.encoding = 'base64'; entry.data = b64(buf); entry.embedded = true; embedded++;
        }, function () { missing++; });
      });
    });
    return p.then(function () {
      if (list.length) file.attachments = att;
      Object.defineProperty(file, '_stats', { value: { embedded: embedded, tooBig: tooBig, missing: missing, refs: tooBig + missing }, enumerable: false });
      return file;
    });
  }

  // Readable JSON: a few lines of header, then one entry (box / content / line / attachment) per line.
  // As a list of string PARTS (each attachment's base64 is its own part): the whole file can be bigger than one JS string may be.
  function toParts(file) {
    var out = ['{\n'], keys = Object.keys(file);
    keys.forEach(function (k, ki) {
      var v = file[k];
      out.push('  ' + JSON.stringify(k) + ': ');
      if ((k === 'nodes' || k === 'contents' || k === 'edges') && Array.isArray(v)) {
        out.push(v.length ? '[\n' + v.map(function (e) { return '    ' + JSON.stringify(e); }).join(',\n') + '\n  ]' : '[]');
      } else if (k === 'attachments' && v) {
        var hs = Object.keys(v);
        if (!hs.length) out.push('{}');
        else {
          out.push('{\n');
          hs.forEach(function (h, i) {
            var a = v[h], data = typeof a.data === 'string' ? a.data : null, rest = {};
            Object.keys(a).forEach(function (kk) { if (kk !== 'data') rest[kk] = a[kk]; });
            var head = JSON.stringify(rest);
            if (data === null) out.push('    ' + JSON.stringify(h) + ': ' + head);
            else { out.push('    ' + JSON.stringify(h) + ': ' + head.slice(0, -1) + (head.length > 2 ? ',' : '') + '"data":"'); out.push(data); out.push('"}'); } // base64: nothing to escape
            out.push(i < hs.length - 1 ? ',\n' : '\n');
          });
          out.push('  }');
        }
      } else out.push(JSON.stringify(v, null, 2).replace(/\n/g, '\n  '));
      out.push(ki < keys.length - 1 ? ',\n' : '\n');
    });
    out.push('}\n');
    return out;
  }
  function toText(file) { return toParts(file).join(''); }

  function stamp(d) {
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
  }

  function download(name, parts) {
    var blob = new Blob(Array.isArray(parts) ? parts : [parts], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }

  // ---------------------------------------------------------------- reading
  function ja(msg) { var e = new Error(msg); e.userMessage = msg; return e; }

  function cleanValue(v, depth) {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (depth > 10) return null;
    if (Array.isArray(v)) return v.map(function (x) { return cleanValue(x, depth + 1); });
    if (typeof v === 'object') {
      var o = {};
      Object.keys(v).forEach(function (k) { if (!BAD_KEYS[k]) o[k] = cleanValue(v[k], depth + 1); });
      return o;
    }
    return null;
  }

  function cleanEntity(e, what, idx) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) throw ja(what + ' の ' + (idx + 1) + ' 番目が壊れています（オブジェクトではありません）。');
    if (typeof e.id !== 'string' || !e.id || e.id.length > 200) throw ja(what + ' の ' + (idx + 1) + ' 番目に id がありません。');
    var o = {};
    Object.keys(e).forEach(function (k) { if (!BAD_KEYS[k]) o[k] = cleanValue(e[k], 0); });
    return o;
  }

  var TABLE_ARRAYS = { rows: 1, cols: 1 }, TABLE_MAPS = { colW: 1, rowH: 1, cells: 1, cellColor: 1 };

  // text -> {file: validated plain object, repaired: n, dropped: n}  or throws Error with .userMessage (Japanese)
  function parse(text) {
    if (typeof text !== 'string') throw ja('ファイルを読めませんでした。');
    if (text.length > MAX_FILE_BYTES) throw ja('ファイルが大きすぎます（' + Math.round(text.length / 1048576) + ' MB。上限 ' + Math.round(MAX_FILE_BYTES / 1048576) + ' MB）。');
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    var d;
    try { d = JSON.parse(text); } catch (e) { throw ja('JSON として読めません（ファイルが壊れているか、VThink のシートファイルではありません）。'); }
    if (!d || typeof d !== 'object' || Array.isArray(d) || d.format !== FORMAT) throw ja('VThink のシートファイルではありません（format が "' + FORMAT + '" ではありません）。');
    var ver = d.version;
    if (typeof ver !== 'number' || !isFinite(ver) || ver < 1 || Math.floor(ver) !== ver) throw ja('ファイルの版（version）が読めません。');
    if (ver > VERSION) throw ja('このファイルは新しい版の VThink（形式 version ' + ver + '）で保存されています。この VThink は version ' + VERSION + ' までです。VThink を更新してから開いてください。');
    ['nodes', 'contents', 'edges'].forEach(function (k) { if (d[k] !== undefined && !Array.isArray(d[k])) throw ja('ファイルの ' + k + ' が壊れています（配列ではありません）。'); });
    var nIn = d.nodes || [], cIn = d.contents || [], eIn = d.edges || [];
    if (nIn.length + cIn.length + eIn.length > MAX_ENTITIES) throw ja('ファイルの中身が多すぎます（上限 ' + MAX_ENTITIES + ' 件）。');
    var repaired = 0, dropped = 0, i;
    var contents = [], cById = {};
    for (i = 0; i < cIn.length; i++) {
      var c = cleanEntity(cIn[i], 'contents', i);
      if (cById[c.id]) { dropped++; continue; }
      if (typeof c.text !== 'string') { c.text = c.text == null ? '' : String(c.text); repaired++; }
      cById[c.id] = c; contents.push(c);
    }
    var nodes = [], nById = {};
    for (i = 0; i < nIn.length; i++) {
      var n = cleanEntity(nIn[i], 'nodes', i);
      if (nById[n.id]) { dropped++; continue; }
      nById[n.id] = n; nodes.push(n);
    }
    nodes.forEach(function (n) {
      if (typeof n.parentId !== 'string' || !n.parentId || (n.parentId !== 'root' && (!nById[n.parentId] || n.parentId === n.id))) { if (n.parentId !== 'root') repaired++; n.parentId = 'root'; }
      if (typeof n.x !== 'number') { n.x = 0; repaired++; }
      if (typeof n.y !== 'number') { n.y = 0; repaired++; }
      if (n.type !== 'group' && n.type !== 'table') {
        if (typeof n.w !== 'number' || n.w <= 0) { n.w = 120; repaired++; }
        if (typeof n.h !== 'number' || n.h <= 0) { n.h = 40; repaired++; }
      }
      if (typeof n.contentId !== 'string' || !n.contentId) { n.contentId = 'c_' + n.id; repaired++; }
      if (!cById[n.contentId]) { var nc = { id: n.contentId, text: '' }; cById[nc.id] = nc; contents.push(nc); repaired++; }
      if (!n.$y && n.type === 'table') { // a hand-made table file without "$y": rows / cols are arrays, the rest maps
        var y = {};
        Object.keys(n).forEach(function (k) {
          if (TABLE_ARRAYS[k] && Array.isArray(n[k])) y[k] = 'array';
          else if (TABLE_MAPS[k] && n[k] && typeof n[k] === 'object' && !Array.isArray(n[k])) y[k] = 'map';
        });
        n.$y = y;
      }
      if (n.$y) {
        var ok = {};
        Object.keys(n.$y).forEach(function (k) {
          var t = n.$y[k];
          if ((t === 'array' && Array.isArray(n[k])) || (t === 'map' && n[k] && typeof n[k] === 'object' && !Array.isArray(n[k])) || (t === 'text' && typeof n[k] === 'string')) ok[k] = t;
        });
        n.$y = ok;
      }
    });
    var edges = [], eById = {};
    for (i = 0; i < eIn.length; i++) {
      var e = cleanEntity(eIn[i], 'edges', i);
      var f = e.from, t = e.to;
      function ends(x) { return x && typeof x === 'object' && typeof x.nodeId === 'string' && nById[x.nodeId.split('#')[0]]; }
      if (eById[e.id] || !ends(f) || !ends(t)) { dropped++; continue; }
      eById[e.id] = e; edges.push(e);
    }
    var maxAttach = 0;
    var att = d.attachments && typeof d.attachments === 'object' && !Array.isArray(d.attachments) ? d.attachments : {};
    var attachments = {};
    Object.keys(att).forEach(function (h) {
      var a = att[h];
      if (HASH_RE.test(h) && a && typeof a === 'object') attachments[h] = { name: typeof a.name === 'string' ? a.name : null, mime: typeof a.mime === 'string' ? a.mime : null, size: typeof a.size === 'number' ? a.size : null, data: a.embedded && a.encoding === 'base64' && typeof a.data === 'string' ? a.data : null };
    });
    void maxAttach;
    var obj = (d.settings && typeof d.settings === 'object' && !Array.isArray(d.settings)) ? cleanValue(d.settings, 0) : {};
    var sty = (d.styles && typeof d.styles === 'object' && !Array.isArray(d.styles)) ? cleanValue(d.styles, 0) : {};
    var maps = {};
    if (d.maps && typeof d.maps === 'object' && !Array.isArray(d.maps)) {
      Object.keys(d.maps).forEach(function (k) {
        if (CORE_MAPS.indexOf(k) < 0 && !BAD_KEYS[k] && d.maps[k] && typeof d.maps[k] === 'object' && !Array.isArray(d.maps[k])) maps[k] = cleanValue(d.maps[k], 0);
      });
    }
    var sheetName = d.sheet && typeof d.sheet.name === 'string' ? d.sheet.name : '';
    return { file: { sheetName: sheetName, savedAt: typeof d.savedAt === 'string' ? d.savedAt : '', settings: obj, styles: sty, maps: maps, nodes: nodes, contents: contents, edges: edges, attachments: attachments }, repaired: repaired, dropped: dropped };
  }

  // ---------------------------------------------------------------- writing into the sheet
  // plain entity -> Y.Map (nested Yjs types from "$y")
  function toYEntity(e) {
    var y = e.$y || {}, m = new Y.Map();
    Object.keys(e).forEach(function (k) {
      if (k === '$y' || e[k] === undefined) return;
      var v = e[k], t = y[k];
      if (t === 'array' && Array.isArray(v)) { var ya = new Y.Array(); ya.push(v); m.set(k, ya); }
      else if (t === 'map' && v && typeof v === 'object' && !Array.isArray(v)) { var ym = new Y.Map(); Object.keys(v).forEach(function (kk) { if (!BAD_KEYS[kk]) ym.set(kk, v[kk]); }); m.set(k, ym); }
      else if (t === 'text' && typeof v === 'string') { var yt = new Y.Text(); yt.insert(0, v); m.set(k, yt); }
      else m.set(k, v);
    });
    return m;
  }

  // Add-mode id remap. Strings equal to an old node / content / edge id (or a table part id "<node>#...") are replaced; free text is left alone.
  var TEXT_KEYS = { text: 1, label: 1, name: 1, title: 1 };
  function remapDeep(v, map, key) {
    if (typeof v === 'string') {
      if (TEXT_KEYS[key]) return v;
      if (map[v] !== undefined) return map[v];
      var h = v.indexOf('#');
      if (h > 0 && map[v.slice(0, h)] !== undefined) return map[v.slice(0, h)] + v.slice(h);
      return v;
    }
    if (Array.isArray(v)) return v.map(function (x) { return remapDeep(x, map, key); });
    if (v && typeof v === 'object') { var o = {}; Object.keys(v).forEach(function (k) { o[k] = remapDeep(v[k], map, k); }); return o; }
    return v;
  }

  function bbox(nodes) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    nodes.forEach(function (n) {
      if (n.type === 'group' && !n.fixed) return; // an automatic group's own x/y/w/h is only a fallback: its outline comes from its children
      var w = typeof n.w === 'number' ? n.w : 0, h = typeof n.h === 'number' ? n.h : 0;
      if (n.x < x0) x0 = n.x; if (n.y < y0) y0 = n.y;
      if (n.x + w > x1) x1 = n.x + w; if (n.y + h > y1) y1 = n.y + h;
    });
    return x0 === Infinity ? null : { x0: x0, y0: y0, x1: x1, y1: y1 };
  }

  // copies of the file's boxes with the sizes the app derives (a table stores no w / h: it comes from rows / columns / texts)
  function sizedNodes(f) {
    var tn = {}, tc = {};
    f.nodes.forEach(function (n) { tn[n.id] = Object.assign({}, n); });
    f.contents.forEach(function (c) { tc[c.id] = c; });
    try { if (VT.Table) VT.Table.deriveAll(tn, tc); } catch (e) { /* keep the stored sizes */ }
    return Object.keys(tn).map(function (k) { return tn[k]; });
  }

  // The blob of every attachment goes to this sheet's store first (content addressed: re-sending is harmless). Embedded ones from
  // the file; a reference only (an older file: over 10 MB was not embedded; or over EMBED_ALL) from the file's own sheet on this host
  // (the host's page may read any sheet; a guest only its own). Resolves the number of attachments this sheet still lacks.
  function uploadAttachments(app, atts, srcSheet) {
    var fail = 0, p = Promise.resolve();
    function post(h, bytes) {
      return fetch('/blob?sheet=' + encodeURIComponent(app.sheet), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { if (!j || j.hash !== h) fail++; }, function () { fail++; });
    }
    function getBlob(sheet, h) {
      return fetch('/blob/' + h + '?sheet=' + encodeURIComponent(sheet)).then(function (r) { return r.ok ? r.arrayBuffer() : null; }, function () { return null; });
    }
    Object.keys(atts).forEach(function (h) {
      p = p.then(function () {
        var bytes;
        if (atts[h].data) {
          try { bytes = unb64(atts[h].data); } catch (e) { fail++; return null; }
          return post(h, bytes);
        }
        var other = typeof srcSheet === 'string' && SHEET_RE.test(srcSheet) && srcSheet !== app.sheet;
        return (other ? getBlob(srcSheet, h) : Promise.resolve(null)).then(function (buf) {
          if (buf) return post(h, buf);
          return getBlob(app.sheet, h).then(function (mine) { if (!mine) fail++; }); // already here (the same sheet)?
        });
      });
    });
    return p.then(function () { return fail; });
  }

  // write the file's whole drawing into `ydoc` (replacing nodes / contents / edges; settings / styles / maps are merged in). Call inside a transaction.
  function writeAll(ydoc, f) {
    var N = ydoc.getMap('nodes'), C = ydoc.getMap('contents'), E = ydoc.getMap('edges');
    var ysettings = ydoc.getMap('settings'), ystyles = ydoc.getMap('styles');
    N.forEach(function (_, k) { N.delete(k); });
    C.forEach(function (_, k) { C.delete(k); });
    E.forEach(function (_, k) { E.delete(k); });
    f.contents.forEach(function (c) { C.set(c.id, toYEntity(c)); });
    f.nodes.forEach(function (n) { N.set(n.id, toYEntity(n)); });
    f.edges.forEach(function (e) { E.set(e.id, toYEntity(e)); });
    Object.keys(f.settings).forEach(function (k) { ysettings.set(k, f.settings[k]); });
    Object.keys(f.styles).forEach(function (k) { ystyles.set(k, f.styles[k]); });
    Object.keys(f.maps).forEach(function (name) {
      var m; try { m = ydoc.getMap(name); } catch (e) { return; }
      Object.keys(f.maps[name]).forEach(function (k) { m.set(k, f.maps[name][k]); });
    });
  }

  // replace the whole drawing with the file's (one undo step)
  function applyReplace(app, parsed) {
    var f = parsed.file, ydoc = app.ydoc;
    app.editor.commit();
    app.sel.clear();
    app.history.mark();
    ydoc.transact(function () { writeAll(ydoc, f); }, VT.LOCAL);
    app.history.mark();
  }

  // The complete Yjs state of a NEW sheet holding the parsed file (built in a scratch document; nothing of this page's sheet is touched).
  // The host stores it as the new sheet (server/sheets.js POST /api/sheets/create).
  function buildState(parsed) {
    var d = new Y.Doc();
    d.transact(function () { writeAll(d, parsed.file); });
    var u = Y.encodeStateAsUpdate(d);
    d.destroy();
    return u;
  }

  // add the file's drawing to the sheet with new ids, centred on world point `at` (one undo step). Returns the new node ids.
  function applyImport(app, parsed, at) {
    var f = parsed.file, ydoc = app.ydoc, N = ydoc.getMap('nodes'), C = ydoc.getMap('contents'), E = ydoc.getMap('edges');
    var ystyles = ydoc.getMap('styles');
    var map = {};
    f.nodes.forEach(function (n) { map[n.id] = VT.newId('n'); });
    f.contents.forEach(function (c) { map[c.id] = VT.newId('c'); });
    f.edges.forEach(function (e) { map[e.id] = VT.newId('e'); });
    var bb = bbox(sizedNodes(f)), dx = 0, dy = 0;
    if (bb && at) { dx = Math.round(at.x - (bb.x0 + bb.x1) / 2); dy = Math.round(at.y - (bb.y0 + bb.y1) / 2); }
    app.editor.commit();
    app.history.mark();
    var ids = [];
    ydoc.transact(function () {
      var snap = VT.CellSync && f.edges.length ? VT.CellSync.snapshot(app.model) : null;
      f.contents.forEach(function (c) {
        var o = remapDeep(c, map, ''); o.id = map[c.id];
        C.set(o.id, toYEntity(o));
      });
      f.nodes.forEach(function (n) {
        var o = remapDeep(n, map, ''); o.id = map[n.id];
        o.x = n.x + dx; o.y = n.y + dy;
        if (o.parentId !== 'root') o.parentId = map[n.parentId] || 'root';
        N.set(o.id, toYEntity(o));
        ids.push(o.id);
      });
      f.edges.forEach(function (e) {
        var o = remapDeep(e, map, ''); o.id = map[e.id];
        if (Array.isArray(o.waypoints)) o.waypoints = o.waypoints.map(function (p) { return p && typeof p.x === 'number' ? Object.assign({}, p, { x: p.x + dx, y: p.y + dy }) : p; });
        E.set(o.id, toYEntity(o));
      });
      Object.keys(f.styles).forEach(function (k) { // named styles: add the ones the sheet does not have (a clash gets a new key)
        var s = f.styles[k], key = k;
        if (ystyles.has(key)) { if (JSON.stringify(ystyles.get(key)) === JSON.stringify(s)) return; key = VT.newId('st'); if (s && typeof s === 'object') s = Object.assign({}, s, { id: key }); }
        ystyles.set(key, s);
      });
      if (snap) VT.CellSync.reconcile(app.model, snap); // an imported line between a cell and a node syncs (cellsync.js)
    }, VT.LOCAL);
    app.history.mark();
    return ids;
  }

  // ---------------------------------------------------------------- UI
  function install(app) {
    var S = {};
    var busy = false;
    var toolbar = document.getElementById('toolbar');

    function counts() {
      return { nodes: Object.keys(app.model.doc.nodes).length, edges: Object.keys(app.model.doc.edges).length };
    }

    function roleIsGuest() {
      if (VT.share && VT.share.role) return Promise.resolve(VT.share.role === 'guest');
      return fetch('/api/share/state', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) { return j.role === 'guest'; }, function () { return false; });
    }

    // what the toast says about the attachments of a saved file
    function embedNote(st) {
      var bits = [];
      if (st.embedded) bits.push('添付 ' + st.embedded + ' 件を同梱');
      if (st.tooBig) bits.push('添付 ' + st.tooBig + ' 件は合計が大きすぎて入れられず参照のみ');
      if (st.missing) bits.push('添付 ' + st.missing + ' 件は読み出せず入っていません');
      return bits.length ? '（' + bits.join('・') + '）' : '';
    }

    // ----- save -----
    S.save = function () {
      if (busy) return Promise.resolve(false);
      busy = true;
      app.editor.commit();
      var file = snapshot(app), nHint = Object.keys(file._hashes).length;
      if (nHint) app.toast('保存しています…（添付 ' + nHint + ' 件を読み込み中）');
      return embed(app, file).then(function (f) {
        var name = app.sheet + '-' + stamp(new Date()) + '.vthink.json';
        download(name, toParts(f));
        var st = f._stats, note = embedNote(st);
        app.toast('保存しました: ' + name + '（箱 ' + f.nodes.length + '・線 ' + f.edges.length + '）' + note);
        S.last = { name: name, nodes: f.nodes.length, edges: f.edges.length, stats: st };
        return true;
      }).catch(function (e) {
        app.toast('保存できませんでした（' + (e && e.message || e) + '）');
        return false;
      }).then(function (ok) { busy = false; return ok; });
    };

    // ----- save as (名前を付けて保存): the whole sheet or the selected part, to a file of the user's choosing -----
    function fileNameFor(name) {
      var n = String(name || '').replace(/[\\\/:*?"<>|\u0000-\u001f]/g, '_').trim().replace(/\.vthink\.json$/i, '').replace(/\.json$/i, '').replace(/[. ]+$/, '');
      return (n || app.sheet) + '.vthink.json';
    }
    // Where to write: the browser's real save dialog (File System Access API: a secure page only, i.e. the host's http://localhost)
    // when there is one, else a plain download with the name typed in our own dialog. Must be called straight from the click (user activation).
    function pickTarget(fileName) {
      if (typeof window.showSaveFilePicker !== 'function') return Promise.resolve({ handle: null });
      try {
        return window.showSaveFilePicker({ suggestedName: fileName, types: [{ description: 'VThink のシート (.vthink.json)', accept: { 'application/json': ['.json'] } }] })
          .then(function (h) { return { handle: h }; }, function (e) { return e && e.name === 'AbortError' ? { cancelled: true } : { handle: null }; });
      } catch (e) { return Promise.resolve({ handle: null }); }
    }
    function writeTarget(target, fileName, parts) {
      if (!target.handle) { download(fileName, parts); return Promise.resolve({ name: fileName, picker: false }); }
      return target.handle.createWritable().then(function (w) {
        return w.write(new Blob(parts, { type: 'application/json' })).then(function () { return w.close(); });
      }).then(function () { return { name: target.handle.name || fileName, picker: true }; }, function () {
        download(fileName, parts); // the chosen place could not be written: fall back to a download
        return { name: fileName, picker: false };
      });
    }
    // o = {part: true|false, name: <file name typed by the user>}. Resolves true when a file was written.
    S.exportJson = function (o) {
      o = o || {};
      var part = !!o.part, fileName = fileNameFor(o.name);
      if (busy) return Promise.resolve(false);
      if (part && !app.sel.nodeIds().length) { app.toast('保存する箱を選んでから使ってください'); return Promise.resolve(false); }
      busy = true;
      return pickTarget(fileName).then(function (target) {
        if (target.cancelled) return false;
        app.editor.commit();
        var file = part ? snapshotPart(app) : snapshot(app);
        if (!file) { app.toast('保存する箱を選んでから使ってください'); return false; }
        var nHint = Object.keys(file._hashes).length;
        if (nHint) app.toast('保存しています…（添付 ' + nHint + ' 件を読み込み中）');
        return embed(app, file).then(function (f) {
          return writeTarget(target, fileName, toParts(f)).then(function (w) {
            var st = f._stats, note = embedNote(st);
            app.toast('保存しました: ' + w.name + '（' + (part ? '選択部分 ' : '') + '箱 ' + f.nodes.length + '・線 ' + f.edges.length + '）' + note);
            S.last = { name: w.name, picker: w.picker, part: part, nodes: f.nodes.length, edges: f.edges.length, stats: st };
            return true;
          });
        });
      }).catch(function (e) {
        app.toast('保存できませんでした（' + (e && e.message || e) + '）');
        return false;
      }).then(function (ok) { busy = false; return ok; });
    };

    // The state for a new sheet made from this one ("複製") or from the selected part: {state: Yjs update, hashes: [attachments it uses], nodes, edges}
    S.wholeAsState = function () {
      app.editor.commit();
      var file = snapshot(app);
      return { state: Y.encodeStateAsUpdate(app.ydoc), hashes: Object.keys(file._hashes), nodes: file.nodes.length, edges: file.edges.length };
    };
    S.partAsState = function () {
      app.editor.commit();
      var file = snapshotPart(app);
      if (!file) return null;
      var hashes = Object.keys(file._hashes); delete file._hashes;
      var parsed = parse(JSON.stringify(file));
      return { state: buildState(parsed), hashes: hashes, nodes: file.nodes.length, edges: file.edges.length };
    };
    S.hasSelection = function () { return app.sel.nodeIds().length > 0; };

    // ----- read a File object -----
    function readFile(file) {
      if (file.size > MAX_FILE_BYTES) return Promise.reject(ja('ファイルが大きすぎます（' + Math.round(file.size / 1048576) + ' MB。上限 ' + Math.round(MAX_FILE_BYTES / 1048576) + ' MB）。'));
      return file.text().then(function (t) { return { name: file.name || 'file', parsed: parse(t) }; });
    }
    function fail(name, e) {
      app.toast('「' + name + '」を読み込めませんでした: ' + (e && e.userMessage ? e.userMessage : '予期しないエラー（' + (e && e.message || e) + '）'));
    }
    function summary(p) { return '箱 ' + p.file.nodes.length + '・線 ' + p.file.edges.length; }
    function after(p, extra) {
      var bits = [];
      if (p.repaired) bits.push(p.repaired + ' 件を補正');
      if (p.dropped) bits.push(p.dropped + ' 件を除外');
      return bits.length ? '（' + bits.join('・') + '）' : '';
    }

    function fit() { if (app.fitAll) app.fitAll(); } // 表示 > 全体を表示

    // ----- open (replace) -----
    S.openFile = function (file) {
      return roleIsGuest().then(function (guest) {
        if (guest) { app.toast('ゲストは「開く（置き換え）」を使えません。ホストに頼むか「取り込む」を使ってください'); return false; }
        return readFile(file).then(function (r) {
          var cur = counts();
          if (cur.nodes || cur.edges) {
            if (!confirm('「' + r.name + '」（' + summary(r.parsed) + '）を開きます。\n現在のシート（箱 ' + cur.nodes + '・線 ' + cur.edges + '）の内容は置き換えられます（参加している全員の画面が置き換わります。Ctrl+Z で元に戻せます）。\nよろしいですか？')) return false;
          }
          app.toast('読み込んでいます…');
          return uploadAttachments(app, r.parsed.file.attachments, r.parsed.file.sheetName).then(function (failed) {
            applyReplace(app, r.parsed);
            fit();
            app.requestRender();
            app.toast('「' + r.name + '」を開きました（' + summary(r.parsed) + '）' + after(r.parsed) + (failed ? '（添付 ' + failed + ' 件をこのシートに送れませんでした）' : ''));
            return true;
          });
        });
      }).catch(function (e) { fail(file.name || 'file', e); return false; });
    };

    // ----- import (add) -----
    S.importFile = function (file, clientPt) {
      return readFile(file).then(function (r) {
        var at = clientPt ? VT.Attach.clientToWorld(clientPt) : VT.Attach.clientToWorld(null);
        return uploadAttachments(app, r.parsed.file.attachments, r.parsed.file.sheetName).then(function (failed) {
          var ids = applyImport(app, r.parsed, at);
          app.sel.clear();
          ids.forEach(function (id) { app.sel.add('node', id); });
          app.requestRender();
          app.toast('「' + r.name + '」を取り込みました（' + summary(r.parsed) + '）' + after(r.parsed) + (failed ? '（添付 ' + failed + ' 件をこのシートに送れませんでした）' : '') + '。Ctrl+Z で取り消せます');
          return true;
        });
      }).catch(function (e) { fail(file.name || 'file', e); return false; });
    };

    // ----- pickers -----
    function picker(id, onFile) {
      var inp = document.createElement('input');
      inp.type = 'file'; inp.id = id; inp.accept = '.json,application/json'; inp.style.display = 'none';
      inp.addEventListener('change', function () {
        var f = inp.files && inp.files[0];
        inp.value = '';
        if (f) onFile(f);
      });
      document.body.appendChild(inp);
      return inp;
    }
    var openInput = picker('file-open-input', function (f) { S.openFile(f); });
    var importInput = picker('file-import-input', function (f) { S.importFile(f, null); });

    // ----- the toolbar button + menu -----
    var btn = document.createElement('button');
    btn.id = 'btn-file'; btn.type = 'button'; btn.textContent = 'ファイル ▾';
    btn.title = '新規シート・シートを開く・名前を付けて保存（Ctrl+Shift+S）・JSON 保存（Ctrl+S）・開く・取り込む';
    var sheetSpan = toolbar.querySelector('.sheet');
    if (sheetSpan && sheetSpan.nextSibling) toolbar.insertBefore(btn, sheetSpan.nextSibling); else toolbar.appendChild(btn);

    // sheets = the host's sheet list (server/sheets.js) or null (guest / not available); the sheet items live in web/js/sheets.js
    function menuItems(guest, sheets) {
      var sh = VT.sheets, top = sh ? sh.menuTop(guest, sheets) : [], hasSel = S.hasSelection();
      return top.concat([
        { key: 'file-save', label: '保存（JSON）', shortcut: 'Ctrl+S', action: function () { S.save(); } },
        { key: 'file-saveas', label: '名前を付けて保存…', shortcut: 'Ctrl+Shift+S', disabled: !sh, reason: '準備中です', action: function () { sh.saveAsDialog(false, guest); } },
        { key: 'file-savepart', label: '選択部分を名前を付けて保存…', disabled: !sh || !hasSel, reason: !sh ? '準備中です' : '先に保存したい箱（や線）を選んでください', action: function () { sh.saveAsDialog(true, guest); } },
        { separator: true },
        { key: 'file-open', label: 'ファイルから開く…（現在のシートを置き換え）', disabled: guest, reason: 'ゲストは置き換えできません（ホストのみ）', action: function () { openInput.click(); } },
        { key: 'file-import', label: 'ファイルを取り込む…（現在のシートに追加）', action: function () { importInput.click(); } },
        { header: '.vthink.json をキャンバスにドロップしても取り込めます' }
      ]);
    }
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var menu = app.menus.menu;
      if (menu.isOpen()) { menu.close(); return; }
      var r = btn.getBoundingClientRect();
      roleIsGuest().then(function (guest) {
        return (VT.sheets && !guest ? VT.sheets.list() : Promise.resolve(null)).then(function (sheets) { menu.show(r.left, r.bottom + 2, menuItems(guest, sheets)); });
      });
    });

    // ----- Ctrl+S (JSON download) / Ctrl+Shift+S (名前を付けて保存) -----
    window.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.code === 'KeyS' || e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.shiftKey) S.save();
        else if (VT.sheets) roleIsGuest().then(function (guest) { VT.sheets.saveAsDialog(false, guest); });
      }
    }, true);

    // ----- drop a .vthink.json on the page -----
    window.addEventListener('drop', function (e) {
      var dt = e.dataTransfer;
      if (!dt || !dt.files || !dt.files.length) return;
      var mine = Array.prototype.filter.call(dt.files, function (f) { return /\.vthink\.json$/i.test(f.name || ''); });
      if (!mine.length) return; // anything else: the attachments handler
      e.preventDefault();
      e.stopPropagation();
      var pt = { x: e.clientX, y: e.clientY }, p = Promise.resolve();
      mine.forEach(function (f, i) { p = p.then(function () { return S.importFile(f, { x: pt.x + i * 24, y: pt.y + i * 24 }); }); });
    }, true);

    S.snapshot = function () { return snapshot(app); };
    return S;
  }

  var api = { FORMAT: FORMAT, VERSION: VERSION, iconHash: iconHash, snapshot: snapshot, snapshotPart: snapshotPart, buildState: buildState, embed: embed, toText: toText, toParts: toParts, parse: parse, install: install, applyReplace: applyReplace, applyImport: applyImport };
  return api;
})();

if (VT.app) VT.saveload = VT.SaveLoad.install(VT.app);
