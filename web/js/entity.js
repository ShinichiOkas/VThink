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

  return { TEXT_KEYS: TEXT_KEYS, remapDeep: remapDeep, b64: b64, unb64: unb64 };
})();
