// Plain copies of the sheet's entities (nodes / contents / edges), shared by saving / loading (saveload.js) and copying /
// pasting (clipboard.js), which used to keep their own copies of these helpers.
//
//   VT.Entity.REFS             where a node / content / line holds the id of another one (lists of key paths; '*' = every value of a map)
//   VT.Entity.addRef(kind, path)   a node kind that keeps another id in its data names the place (kind: 'node' | 'content' | 'edge')
//   VT.Entity.eachRef(e, kind, fn) calls fn(id) for every id in e's reference places (a table part id "<id>#..." gives <id>)
//   VT.Entity.remap(e, map, kind)  a copy of the plain entity e whose reference places hold the new ids (map[old] = new; a table part
//                              id "<old>#..." becomes "<new>#..."). Nothing else changes, also e.id (the caller sets it).
//   VT.Entity.b64(buf)         bytes (ArrayBuffer / typed array) -> base64 text
//   VT.Entity.unb64(s)         base64 text -> Uint8Array (throws on bad text, as atob does)
//   VT.Entity.readBlob(url, room)  an attachment's bytes when the host sends at most `room` of them (saving and copying embed them)
var VT = window.VT || (window.VT = {});

VT.Entity = (function () {
  var own = Object.prototype.hasOwnProperty;

  var REFS = {
    node: [['parentId'], ['contentId'], ['cells', '*'], ['layout', 'radial', 'centerNodeId'], ['layout', 'tree', 'rootNodeId']],
    content: [],
    edge: [['from', 'nodeId'], ['to', 'nodeId']],
  };
  function addRef(kind, path) { (REFS[kind] = REFS[kind] || []).push(path.slice()); }

  // visit the strings at one key path of o (own keys only: the data come from a file / paste)
  function walk(o, path, i, fn) {
    if (!o || typeof o !== 'object') return;
    var k = path[i], keys = k === '*' ? Object.keys(o) : (own.call(o, k) ? [k] : []);
    keys.forEach(function (kk) {
      if (i < path.length - 1) walk(o[kk], path, i + 1, fn);
      else if (typeof o[kk] === 'string') { var nv = fn(o[kk]); if (nv !== undefined) o[kk] = nv; }
    });
  }
  function baseOf(v) { var h = v.indexOf('#'); return h > 0 ? v.slice(0, h) : v; }
  function eachRef(e, kind, fn) {
    (REFS[kind] || []).forEach(function (path) { walk(e, path, 0, function (v) { fn(baseOf(v)); }); });
  }
  // map is a plain object the caller fills with the old ids: only the ids put into it count (not names every object has)
  function newIdOf(v, map) {
    if (own.call(map, v) && map[v] !== undefined) return map[v];
    var h = v.indexOf('#'), base = h > 0 ? v.slice(0, h) : null;
    if (base !== null && own.call(map, base) && map[base] !== undefined) return map[base] + v.slice(h);
    return v;
  }
  function remap(e, map, kind) {
    var out = e === undefined ? e : JSON.parse(JSON.stringify(e));
    (REFS[kind] || []).forEach(function (path) { walk(out, path, 0, function (v) { return newIdOf(v, map); }); });
    return out;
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

  // Read an attachment's bytes to put them into a file / the clipboard, when they fit in `room` bytes. What decides is the size the
  // host sends (the answer's Content-Length, then the bytes read), never a size written in a content.
  // Resolves {buf} | {over: size} (too big: not read when the length is known first) | null (the host has no such file).
  function readBlob(url, room) {
    return fetch(url).then(function (r) {
      if (!r.ok) return null;
      var h = r.headers && r.headers.get ? r.headers.get('Content-Length') : null, len = h == null || h === '' ? NaN : Number(h);
      if (isFinite(len) && len >= 0 && len > room) {
        try { if (r.body && r.body.cancel) r.body.cancel(); } catch (e) { /* nothing to stop */ }
        return { over: len };
      }
      return r.arrayBuffer().then(function (buf) { return buf.byteLength > room ? { over: buf.byteLength } : { buf: buf }; });
    });
  }

  // ---------- Y.Map <-> plain object ----------
  // keys never copied into a nested map (they would reach the object's own machinery)
  var BAD_KEYS = Object.create(null);
  BAD_KEYS['__proto__'] = BAD_KEYS.constructor = BAD_KEYS.prototype = 1;
  // the shape of a table node: these parts are always Yjs types (cellsync.js, table.js read them so)
  var TABLE_SHAPE = Object.create(null);
  TABLE_SHAPE.rows = TABLE_SHAPE.cols = 'array';
  TABLE_SHAPE.colW = TABLE_SHAPE.rowH = TABLE_SHAPE.cells = TABLE_SHAPE.cellColor = 'map';

  function plain(v) { return v === undefined ? null : JSON.parse(JSON.stringify(v)); }
  function sortedObj(o) {
    var out = {};
    Object.keys(o).sort().forEach(function (k) { out[k] = o[k]; });
    return out;
  }

  // One Y.Map entry -> a plain object with sorted keys (+ "$y" naming the nested Yjs types)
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

  // plain entity -> Y.Map (nested Yjs types from "$y"). A table (type 'table') gets its rows / cols as Y arrays and its
  // cells / colW / rowH / cellColor as Y maps whatever "$y" says; a part that is not a list / an object becomes an empty one.
  function toYEntity(e) {
    var y = e.$y || {}, m = new Y.Map(), table = e.type === 'table';
    Object.keys(e).forEach(function (k) {
      if (k === '$y' || e[k] === undefined) return;
      var v = e[k], t = table && TABLE_SHAPE[k] ? TABLE_SHAPE[k] : y[k];
      if (t === 'array' && (Array.isArray(v) || table)) { var ya = new Y.Array(); if (Array.isArray(v)) ya.push(v); m.set(k, ya); }
      else if (t === 'map' && ((v && typeof v === 'object' && !Array.isArray(v)) || table)) {
        var ym = new Y.Map();
        if (v && typeof v === 'object' && !Array.isArray(v)) Object.keys(v).forEach(function (kk) { if (!BAD_KEYS[kk]) ym.set(kk, v[kk]); });
        m.set(k, ym);
      }
      else if (t === 'text' && typeof v === 'string') { var yt = new Y.Text(); yt.insert(0, v); m.set(k, yt); }
      else m.set(k, v);
    });
    return m;
  }

  return { REFS: REFS, addRef: addRef, eachRef: eachRef, remap: remap, b64: b64, unb64: unb64, readBlob: readBlob, entityOf: entityOf, toYEntity: toYEntity, TABLE_SHAPE: TABLE_SHAPE };
})();
