// Plain copies of the sheet's entities (nodes / contents / edges), shared by saving / loading (saveload.js) and copying /
// pasting (clipboard.js), which used to keep their own copies of these helpers.
//
//   VT.Entity.TEXT_KEYS        keys whose string values are free text (never taken for an id)
//   VT.Entity.remapDeep(v, map, key)
//                              a copy of the plain value v in which every string equal to an old id (map[old] = new), or a table part
//                              id "<old>#...", is replaced; strings under a TEXT_KEYS key are left alone. key = the key v sits under.
//   VT.Entity.b64(buf)         bytes (ArrayBuffer / typed array) -> base64 text
//   VT.Entity.unb64(s)         base64 text -> Uint8Array (throws on bad text, as atob does)
var VT = window.VT || (window.VT = {});

VT.Entity = (function () {
  var TEXT_KEYS = Object.create(null); // looked up with keys from a file / paste: own names only
  TEXT_KEYS.text = TEXT_KEYS.label = TEXT_KEYS.name = TEXT_KEYS.title = 1;
  var own = Object.prototype.hasOwnProperty;

  // map is a plain object the caller fills with the old ids: only the ids put into it count (not names every object has)
  function remapDeep(v, map, key) {
    if (typeof v === 'string') {
      if (TEXT_KEYS[key]) return v;
      if (own.call(map, v) && map[v] !== undefined) return map[v];
      var h = v.indexOf('#'), base = h > 0 ? v.slice(0, h) : null;
      if (base !== null && own.call(map, base) && map[base] !== undefined) return map[base] + v.slice(h);
      return v;
    }
    if (Array.isArray(v)) return v.map(function (x) { return remapDeep(x, map, key); });
    if (v && typeof v === 'object') { var o = {}; Object.keys(v).forEach(function (k) { o[k] = remapDeep(v[k], map, k); }); return o; }
    return v;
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

  return { TEXT_KEYS: TEXT_KEYS, remapDeep: remapDeep, b64: b64, unb64: unb64, entityOf: entityOf, toYEntity: toYEntity, TABLE_SHAPE: TABLE_SHAPE };
})();
