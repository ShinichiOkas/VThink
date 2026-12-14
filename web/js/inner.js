// Inner nodes ("内部ノード", S7): a RANGE of a node's free text that lines can be attached to, without touching the text layout.
//
// The text stays exactly where it is, in the content's own text (memo / box: `text`; class: `text`, `props`, `ops`; doc: `text`).
// A range is marked INSIDE that text by a pair of invisible markers with the same id:
//
//     今日は{@k3x9a1}ここ{/@k3x9a1}につなぐ        id = 3..12 chars of [a-z0-9]
//
// The markers are the single source of truth (no parallel list that could drift): they ride along with typing, sync, Undo, avatars
// and JSON save / load for free, and they never move out of step with the text they wrap. Everything that MEASURES or DRAWS text strips
// the markers first (VT.Inner.split), so the drawn text, its wrapping and the node's size are identical with and without them. A marker
// that has no partner stays literal text (like an unknown {tag}).
//
// An edge end that is attached to a range carries `anchorId` (= the range id) next to nodeId (`{nodeId, anchor:'auto', anchorId}`).
// At draw time VT.Inner.resolveEdge turns it into an ordinary fixed side + position along it (the border of the node facing the other end,
// at the height of the text row), so every route (straight, orthogonal, curved) works unchanged; if the range is gone (text edited) the end
// falls back to the node body. innerui.js draws the highlight / handles / the short leader from the border to the text.
//
// A kind says where its ranges are with `innerRects(n, content, style) -> { id: [ {x, y, w, h}, ... ] }` (node-local, one rect per text row);
// a kind without the hook has no inner nodes. text (box, memo ...) is defined in richtext.js, doc and class in nodekinds.js.
var VT = window.VT || (window.VT = {});

VT.Inner = (function () {
  var OPEN = /\{@([a-z0-9]{3,12})\}/g, CLOSE = /\{\/@([a-z0-9]{3,12})\}/g;
  var cache = {}, cacheN = 0, EMPTY = Object.freeze([]);

  // text with markers -> { text: the text without the markers, marks: [{id, s, e}] } (s, e = offsets into the stripped text)
  function split(text) {
    var s = String(text == null ? '' : text);
    if (s.indexOf('{@') < 0) return { text: s, marks: EMPTY };
    var hit = cache[s];
    if (hit) return hit;
    var tokens = [], pairs = [], seen = {}, m;
    // where each id's closing markers are, in order (one pass), and how far each id's list has been used: the first closing marker
    // after an opening one is found without reading the text again
    var closes = Object.create(null), used = Object.create(null);
    CLOSE.lastIndex = 0;
    while ((m = CLOSE.exec(s))) (closes[m[1]] = closes[m[1]] || []).push(m.index);
    OPEN.lastIndex = 0;
    while ((m = OPEN.exec(s))) {
      var id = m[1];
      var close = '{/@' + id + '}', list = closes[id], from = m.index + m[0].length, k = used[id] || 0, ci = -1;
      if (list) { while (k < list.length && list[k] < from) k++; if (k < list.length) ci = list[k]; used[id] = ci < 0 ? k : k + 1; }
      if (ci < 0) continue;
      tokens.push({ at: m.index, len: m[0].length }, { at: ci, len: close.length });
      // the first pair of an id is the range; a later pair of the same id (pasted inside the same text) is drawn as plain
      // text: its markers are taken out too, it is not a second range (review C-15)
      if (seen[id]) continue;
      seen[id] = true;
      pairs.push({ id: id, o: m.index + m[0].length, c: ci });
    }
    var out;
    if (!pairs.length) out = { text: s, marks: EMPTY };
    else {
      tokens.sort(function (a, b) { return a.at - b.at; });
      var sum = [0]; // sum[i] = length of the first i markers
      for (var t = 0; t < tokens.length; t++) sum.push(sum[t] + tokens[t].len);
      var before = function (p) { // length of the markers that start before p
        var lo = 0, hi = tokens.length;
        while (lo < hi) { var mid = (lo + hi) >> 1; if (tokens[mid].at < p) lo = mid + 1; else hi = mid; }
        return sum[lo];
      };
      var clean = '', pos = 0;
      for (var i = 0; i < tokens.length; i++) { clean += s.slice(pos, tokens[i].at); pos = tokens[i].at + tokens[i].len; }
      clean += s.slice(pos);
      out = { text: clean, marks: pairs.map(function (p) { return { id: p.id, s: p.o - before(p.o), e: p.c - before(p.c) }; }) };
    }
    if (cacheN > 400) { cache = {}; cacheN = 0; }
    cache[s] = out; cacheN++;
    return out;
  }

  function strip(text) { return split(text).text; }

  // a fresh id that is not in `text`
  function newId(text) {
    for (var k = 0; k < 20; k++) {
      var id = Math.random().toString(36).slice(2, 8);
      if (id.length >= 4 && /^[a-z0-9]+$/.test(id) && String(text || '').indexOf(id) < 0) return id;
    }
    return 'i' + Date.now().toString(36).slice(-6);
  }

  // `text` with the range [s, e) (offsets into the text AS IT IS, markers included) wrapped in a marker pair
  function wrap(text, s, e, id) {
    return text.slice(0, s) + '{@' + id + '}' + text.slice(s, e) + '{/@' + id + '}' + text.slice(e);
  }
  // `text` without the markers of range `id` (the characters stay)
  function unwrap(text, id) {
    return String(text).split('{@' + id + '}').join('').split('{/@' + id + '}').join('');
  }

  // ---------- where the ranges are ----------
  var rectCache = {};
  function fieldsOf(n) { return VT.Kinds.fieldsOf(n); }
  function can(n) { return !!(n && n.type !== 'cell' && n.type !== 'row' && n.type !== 'col' && VT.Kinds.get(n).innerRects); }

  // { id: [rects] } of node n (node-local coordinates), cached by everything the layout depends on
  function rects(model, n) {
    if (!n || n.type === 'cell' || n.type === 'row' || n.type === 'col') return null;
    var k = VT.Kinds.get(n);
    if (!k.innerRects) return null;
    var c = model.doc.contents[n.contentId];
    if (!c) return null;
    var any = false, fs = fieldsOf(n), key = [k.name, Math.round(n.w * 100), Math.round(n.h * 100), VT.Text.styleSig(VT.Text.styleOf(c)), c.badge || '', c.badgePos || ''];
    for (var i = 0; i < fs.length; i++) { var v = c[fs[i]]; key.push(v == null ? '' : v); if (v && String(v).indexOf('{@') >= 0) any = true; }
    if (!any) return null;
    key = key.join('\u0001');
    var hit = rectCache[n.id];
    if (hit && hit.key === key) return hit.rects;
    var r = k.innerRects(n, c, VT.Text.styleOf(c)) || {};
    if (rectCache[n.id] === undefined && Object.keys(rectCache).length > 2000) rectCache = {};
    rectCache[n.id] = { key: key, rects: r };
    return r;
  }

  // the id of the innermost (smallest) range of node n under the world point wp, or null
  function hit(model, nid, wp) {
    var n = model.node(nid), r = n && rects(model, n);
    if (!r) return null;
    var lx = wp.x - n.x, ly = wp.y - n.y, best = null, bestA = Infinity, pad = 2;
    for (var id in r) {
      for (var i = 0; i < r[id].length; i++) {
        var q = r[id][i];
        if (lx >= q.x - pad && lx <= q.x + q.w + pad && ly >= q.y - pad && ly <= q.y + q.h + pad) {
          var a = q.w * q.h;
          if (a < bestA) { bestA = a; best = id; }
        }
      }
    }
    return best;
  }

  // ---------- edge ends ----------
  // The fixed side + position along it for an end attached to range `id` of node n, facing the point / node `toward`
  // ({anchor: 'w' | 'e', t: 0..1 down the side}), or null when the range does not exist (any more).
  function attach(model, n, id, toward) {
    var r = rects(model, n), list = r && r[id];
    if (!list || !list.length) return null;
    var q = list[0], tx = toward ? (toward.w != null ? toward.x + toward.w / 2 : toward.x) : null;
    var mid = n.x + n.w / 2, side;
    if (tx == null || Math.abs(tx - mid) < 1) side = q.x + q.w / 2 < n.w / 2 ? 'w' : 'e';
    else side = tx < mid ? 'w' : 'e';
    var t = (q.y + q.h / 2) / Math.max(1, n.h);
    return { anchor: side, t: Math.round(Math.max(0.04, Math.min(0.96, t)) * 1000) / 1000, rect: q };
  }

  // the edge with its range ends turned into plain side + t ends (the same object when it has none)
  function resolveEdge(model, e) {
    var f = e.from, t = e.to;
    if (!(f && f.anchorId) && !(t && t.anchorId)) return e;
    var out = Object.assign({}, e);
    ['from', 'to'].forEach(function (end) {
      var en = e[end];
      if (!en || !en.anchorId) return;
      var other = e[end === 'from' ? 'to' : 'from'], a = model.node(en.nodeId), b = other && model.endBox(other.nodeId);
      var at = a && attach(model, a, en.anchorId, b || null);
      out[end] = at ? { nodeId: en.nodeId, anchor: at.anchor, t: at.t, anchorId: en.anchorId } : { nodeId: en.nodeId, anchor: 'auto' };
    });
    return out;
  }

  // where a line coming from `toward` meets node n at range `id` (world point on the border), or null
  function borderPoint(model, n, id, toward) {
    var at = attach(model, n, id, toward);
    return at ? VT.Geo.anchorPoint(n, at.anchor, at.t) : null;
  }

  // edges that end on a range of node `nid`: [{edge, end: 'from'|'to', id}] (cached per document mirror)
  var endsCache = { edges: null, map: null };
  function endsOf(model, nid) {
    if (endsCache.edges !== model.doc.edges) {
      var map = {}, E = model.doc.edges;
      for (var eid in E) {
        ['from', 'to'].forEach(function (end) {
          var en = E[eid][end];
          if (en && en.anchorId) (map[en.nodeId] = map[en.nodeId] || []).push({ edge: E[eid], end: end, id: en.anchorId });
        });
      }
      endsCache = { edges: model.doc.edges, map: map };
    }
    return endsCache.map[nid] || EMPTY;
  }

  return { split: split, strip: strip, newId: newId, wrap: wrap, unwrap: unwrap, can: can, rects: rects, hit: hit, attach: attach,
    resolveEdge: resolveEdge, borderPoint: borderPoint, endsOf: endsOf, fieldsOf: fieldsOf };
})();
