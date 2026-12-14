// Orthogonal lines (slice E1). An edge with route:'ortho' is drawn as a polyline whose segments are all
// horizontal or vertical:  p1 s1 ... s2 p2   (p = where the line meets the box, s = the end of the 20-unit stub
// that leaves the box along the side's normal; the middle part s1 ... s2 is the "chain").
//
//   * automatic route (no `waypoints`): a small shortest-path search over the grid spanned by the two stub ends and the
//     boxes in the way (each inflated by MARGIN). Bends cost extra, so the result has few corners and does not
//     pass through other boxes whenever a way around exists.
//   * hand-bent route (edge.waypoints = [{x,y}, ...], absolute world points, possibly empty): the chain is
//     s1, the waypoints, s2; two consecutive points that are not on one horizontal / vertical line get a corner
//     between them, so the line stays orthogonal when a box is moved. Dragging a segment of the chain moves it
//     sideways (dragSegment) and the new corners become the waypoints; "経路を自動に戻す" deletes them.
//   * an end that is not fixed ('auto') takes the side of its box that faces the other box (the side never depends on the
//     waypoints, so dragging a segment never flips an end to another side); a fixed anchor (n/e/s/w, optionally with
//     a position t along that side) keeps its side.
// The straight route (the default) is untouched: the 'line' edge kind's route hook (kinds.js VT.EdgeKinds.routed, set at the
// bottom of this file) calls VT.Route.edgePoints only for route:'ortho'.
var VT = window.VT || (window.VT = {});

VT.Route = {
  MARGIN: 12,  // clearance between a routed line and the boxes it passes (less than the 20-unit stub)
  BEND: 28,    // cost of one corner, in world units of length
  REACH: 200,  // boxes farther than this from the two ends' bounding box are ignored
  DIRS: [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }], // e s w n
  cache: Object.create(null),   // (own names only: the ids come from the sheet) edge id -> { sig, chain }: the automatic route is recomputed only when something near it changed

  // ---------- ends ----------

  // The side of rect a that faces rect b (a point = a rect with w = h = 0); `sides` limits the choice (a table row: w / e).
  // Horizontal when the boxes are apart sideways (and not above each other), vertical when apart vertically; when
  // diagonal, along the larger gap, so a Z line leaves and enters on facing sides.
  facing: function (a, b, sides) {
    var hs = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w)), vs = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
    var dx = (b.x + b.w / 2) - (a.x + a.w / 2), dy = (b.y + b.h / 2) - (a.y + a.h / 2), horiz;
    if (hs > 0 && vs <= 0) horiz = true;
    else if (vs > 0 && hs <= 0) horiz = false;
    else if (hs > 0 && vs > 0) horiz = hs >= vs;
    else horiz = Math.abs(dx) >= Math.abs(dy);
    var side = horiz ? (dx >= 0 ? 'e' : 'w') : (dy >= 0 ? 's' : 'n');
    if (sides && sides.indexOf(side) < 0) { // e.g. a row only offers w / e: the one pointing most toward b
      var best = null, bd = -Infinity;
      for (var i = 0; i < sides.length; i++) {
        var nv = VT.Geo.NORMALS[sides[i]], d = nv.x * dx + nv.y * dy;
        if (d > bd) { bd = d; best = sides[i]; }
      }
      side = best || side;
    }
    return side;
  },

  // Side of rect r nearest to point p (inside it).
  nearestSide: function (r, p) {
    var dl = p.x - r.x, dr = r.x + r.w - p.x, dt = p.y - r.y, db = r.y + r.h - p.y, m = Math.min(dl, dr, dt, db);
    return m === dl ? 'w' : m === dr ? 'e' : m === dt ? 'n' : 's';
  },

  // One end of the line: { p: where it meets the box, d: unit direction the stub leaves in, s: the stub's end }.
  // `toward` = the rect the end faces. `inward`: the outer end of a group <-> box inside it leaves toward the inside.
  // A spot on another line (VT.Geo.edgeBox) offers only the two sides across that line (n.sides).
  // `nested`: this line joins a group and a box inside it: an end that is not fixed has no stub (the two are close).
  end: function (n, en, toward, inward, nested) {
    var Geo = VT.Geo, NV = Geo.NORMALS, anchor = en.anchor, side, p, d, fixed = !!(anchor && NV[anchor]);
    var kind = VT.Kinds.get(n);
    if (kind.edgeAnchor) return this.shapeEnd(n, kind, toward, nested);
    if (fixed) {
      side = anchor; p = Geo.anchorPoint(n, side, en.t); d = NV[side];
    } else if (inward) {
      side = this.nearestSide(n, { x: toward.x + toward.w / 2, y: toward.y + toward.h / 2 });
      p = Geo.nearestSidePoint(n, { x: toward.x + toward.w / 2, y: toward.y + toward.h / 2 });
      d = { x: -NV[side].x, y: -NV[side].y };
    } else {
      side = this.facing(n, toward, n.sides || VT.Table.anchorsOf(n)); p = Geo.anchorPoint(n, side); d = NV[side];
    }
    var len = !fixed && nested ? 0 : Geo.STUB;
    return { p: p, d: d, side: side, s: { x: p.x + d.x * len, y: p.y + d.y * len } };
  },

  // The end on a shape kind with an outline (line, polygon: shapes.js, kind hook edgeAnchor; it has no n/e/s/w sides, so a
  // fixed anchor is ignored as in VT.Geo.endPoint): p = the outline point nearest to the centre of `toward`, as for the
  // straight line. `dn` = the unit vector from p toward that centre: for the nearest point of a segment it is the outline's
  // normal (or lies between the two normals at a vertex), so leaving along it never crosses the shape right away. The curve
  // leaves along dn; the orthogonal route along the axis nearest to it (d; a tie, e.g. a 45 degree line, takes the side
  // facing `toward`, so the side does not flicker while a box is dragged).
  shapeEnd: function (n, kind, toward, nested) {
    var Geo = VT.Geo, NV = Geo.NORMALS, tc = { x: toward.x + toward.w / 2, y: toward.y + toward.h / 2 };
    var p = kind.edgeAnchor.call(kind, n, tc), vx = tc.x - p.x, vy = tc.y - p.y, l = Math.hypot(vx, vy);
    var face = this.facing(n, toward), side, dn;
    if (l < 1e-6) { side = face; dn = NV[side]; } // `toward` touches the outline: the side of the box facing it
    else {
      dn = { x: vx / l, y: vy / l };
      var ax = Math.abs(dn.x), ay = Math.abs(dn.y), hs = dn.x >= 0 ? 'e' : 'w', vs = dn.y >= 0 ? 's' : 'n';
      side = Math.abs(ax - ay) < 1e-3 ? (face === hs || face === vs ? face : hs) : (ax > ay ? hs : vs);
    }
    var d = NV[side], len = nested ? 0 : Geo.STUB;
    return { p: p, d: d, dn: dn, side: side, s: { x: p.x + d.x * len, y: p.y + d.y * len } };
  },

  // ---------- the whole line ----------

  // Same shape as VT.Geo.edgePoints: { x1, y1, x2, y2, pts, mx, my } plus ortho:true and, for the handles, the chain
  // (pts without the two meeting points). Null when an end is missing.
  // Both ends of a line ({ ea, eb }, see end()); null when a box is missing. Shared by the orthogonal and the curved route.
  ends: function (model, e) {
    var Geo = VT.Geo, a = model.endBox(e.from.nodeId), b = model.endBox(e.to.nodeId), ea, eb;
    if (!a || !b) return null;
    var ia = Geo.isInside(model, e.to.nodeId, e.from.nodeId), ib = Geo.isInside(model, e.from.nodeId, e.to.nodeId);
    if (ia || ib) { // a group and a box inside it: the group's end leaves toward the inside (unless its anchor is fixed)
      if (ia) { ea = this.end(a, e.from, b, true, true); eb = this.end(b, e.to, { x: ea.p.x, y: ea.p.y, w: 0, h: 0 }, false, true); }
      else { eb = this.end(b, e.to, a, true, true); ea = this.end(a, e.from, { x: eb.p.x, y: eb.p.y, w: 0, h: 0 }, false, true); }
    } else if (VT.Kinds.get(a).edgeAnchor || VT.Kinds.get(b).edgeAnchor) {
      // a shape (line, polygon) end sits on its outline nearest to the other end's reference point, as on the straight line
      // (VT.Geo.refPoint: a fixed end's stub, another shape's outline point, else the box centre); a box end then faces that
      // point on the outline, not the shape's bounding box
      var ka = VT.Kinds.get(a).edgeAnchor, kb = VT.Kinds.get(b).edgeAnchor, pt = function (q) { return { x: q.x, y: q.y, w: 0, h: 0 }; };
      if (ka) ea = this.end(a, e.from, pt(Geo.refPoint(b, e.to.anchor, e.to.t, Geo.center(a))));
      if (kb) eb = this.end(b, e.to, pt(Geo.refPoint(a, e.from.anchor, e.from.t, Geo.center(b))));
      if (!ka) ea = this.end(a, e.from, pt(eb.p));
      if (!kb) eb = this.end(b, e.to, pt(ea.p));
    } else {
      ea = this.end(a, e.from, b); eb = this.end(b, e.to, a);
    }
    return { ea: ea, eb: eb };
  },

  edgePoints: function (model, e) {
    var Geo = VT.Geo, es = this.ends(model, e);
    if (!es) return null;
    var ea = es.ea, eb = es.eb;
    var chain = Array.isArray(e.waypoints) ? this.through(ea, eb, e.waypoints) : this.auto(model, e, ea, eb);
    var pts = [ea.p], all = chain.concat([eb.p]);
    for (var i = 0; i < all.length; i++) { // a stub-less end repeats its point: draw it once (an arrowhead needs a real last segment)
      var q = pts[pts.length - 1];
      if (Math.abs(q.x - all[i].x) > 1e-6 || Math.abs(q.y - all[i].y) > 1e-6) pts.push(all[i]);
    }
    if (pts.length < 2) pts.push({ x: eb.p.x, y: eb.p.y });
    var m = Geo.pathMidpoint(pts);
    return { x1: ea.p.x, y1: ea.p.y, x2: eb.p.x, y2: eb.p.y, pts: pts, mx: m.x, my: m.y, ortho: true, chain: chain };
  },

  // ---------- hand-bent: through the waypoints ----------

  through: function (ea, eb, wps) {
    var Q = [ea.s];
    for (var i = 0; i < wps.length; i++) if (wps[i] && isFinite(wps[i].x) && isFinite(wps[i].y)) Q.push({ x: +wps[i].x, y: +wps[i].y });
    Q.push(eb.s);
    return this.orthoize(Q, ea.d, eb.d);
  },

  // Make a list of points orthogonal: between two points that are not on one axis-parallel line put a corner. The
  // corner continues the previous move first (fewer bends) unless that would go back into the box the line has just left,
  // or (last leg) would arrive at the end of the stub moving away from its box.
  orthoize: function (Q, d1, d2) {
    var out = [Q[0]], prev = d1, n = Q.length;
    for (var i = 1; i < n; i++) {
      var a = out[out.length - 1], b = Q[i];
      if (a.x === b.x && a.y === b.y) continue;
      if (a.x !== b.x && a.y !== b.y) {
        var sx = b.x > a.x ? 1 : -1, sy = b.y > a.y ? 1 : -1, last = i === n - 1;
        var cands = [{ c: { x: b.x, y: a.y }, u1: { x: sx, y: 0 }, u2: { x: 0, y: sy } }, { c: { x: a.x, y: b.y }, u1: { x: 0, y: sy }, u2: { x: sx, y: 0 } }];
        var best = null, bs = Infinity;
        for (var k = 0; k < 2; k++) {
          var cd = cands[k], dot1 = cd.u1.x * prev.x + cd.u1.y * prev.y, sc = 0;
          if (dot1 < 0) sc += 10;                  // would reverse
          else if (dot1 === 0) sc += 1;            // a turn right at a
          if (last && cd.u2.x * d2.x + cd.u2.y * d2.y > 0) sc += 10; // arrives moving away from its box
          if (sc < bs) { bs = sc; best = cd; }
        }
        out.push(best.c);
      }
      out.push(b);
      var l = out[out.length - 1], f = out[out.length - 2];
      prev = { x: Math.sign(l.x - f.x), y: Math.sign(l.y - f.y) };
    }
    return this.simplify(out);
  },

  // Drop repeated points and points in the middle of a straight run (the first and last point stay).
  simplify: function (pts) {
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], q = out[out.length - 1];
      if (q && Math.abs(q.x - p.x) < 1e-6 && Math.abs(q.y - p.y) < 1e-6) { if (i === pts.length - 1 && out.length > 1) { out[out.length - 1] = p; } continue; }
      out.push(p);
    }
    var res = [out[0]];
    for (var j = 1; j < out.length - 1; j++) {
      var a = res[res.length - 1], b = out[j], c = out[j + 1];
      if (Math.abs((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) < 1e-6) continue;
      res.push(b);
    }
    if (out.length > 1) res.push(out[out.length - 1]);
    return res;
  },

  // ---------- dragging a segment ----------

  // The chain Q (s1 ... s2) with its segment i (Q[i] - Q[i+1]) moved sideways by `dist` (perpendicular to it). The end
  // points s1 / s2 stay (a new little jog is put in next to them); the other corners of the segment move with it.
  // Returns the new waypoints (the chain without s1 and s2).
  dragSegment: function (Q, i, dist) {
    var A = Q[i], B = Q[i + 1], horiz = Math.abs(A.y - B.y) < 1e-6;
    var mv = function (p) { return horiz ? { x: p.x, y: p.y + dist } : { x: p.x + dist, y: p.y }; };
    var out = [], last = Q.length - 1;
    for (var k = 0; k <= last; k++) {
      if (k === i) { if (i === 0) out.push(Q[k]); out.push(mv(Q[k])); }
      else if (k === i + 1) { out.push(mv(Q[k])); if (k === last) out.push(Q[k]); }
      else out.push(Q[k]);
    }
    var s = this.simplify(out), wps = [];
    for (var j = 1; j < s.length - 1; j++) wps.push({ x: Math.round(s[j].x), y: Math.round(s[j].y) });
    return wps;
  },

  // Segments of a chain that can be dragged: [{ i, a, b, horiz, mx, my, len }] (zero-length ones left out).
  segments: function (chain) {
    var out = [];
    for (var i = 0; i + 1 < chain.length; i++) {
      var a = chain[i], b = chain[i + 1], len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      if (len < 1e-6) continue;
      out.push({ i: i, a: a, b: b, horiz: Math.abs(a.y - b.y) < 1e-6, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, len: len });
    }
    return out;
  },

  // ---------- automatic route ----------

  auto: function (model, e, ea, eb) {
    var sa = ea.s, sb = eb.s, R = this.REACH;
    var region = { x1: Math.min(sa.x, sb.x) - R, y1: Math.min(sa.y, sb.y) - R, x2: Math.max(sa.x, sb.x) + R, y2: Math.max(sa.y, sb.y) + R };
    var skip = {}, fb = VT.Table.baseId(e.from.nodeId), tb = VT.Table.baseId(e.to.nodeId); // a row / cell / column: its table is not in the way
    if (fb !== e.from.nodeId) skip[fb] = true;
    if (tb !== e.to.nodeId) skip[tb] = true;
    var obs = [], N = model.doc.nodes, M = this.MARGIN, sig = [sa.x, sa.y, ea.d.x, ea.d.y, sb.x, sb.y, eb.d.x, eb.d.y];
    for (var id in N) {
      var n = N[id];
      if (n.type === 'group' || skip[id]) continue;
      if (n.x > region.x2 || n.x + n.w < region.x1 || n.y > region.y2 || n.y + n.h < region.y1) continue;
      obs.push({ x1: n.x - M, y1: n.y - M, x2: n.x + n.w + M, y2: n.y + n.h + M });
      sig.push(n.x, n.y, n.w, n.h);
    }
    var key = sig.join(','), c = this.cache[e.id];
    if (c && c.sig === key) return c.chain;
    var chain = this.search(sa, ea.d, sb, eb.d, obs) || this.orthoize([sa, sb], ea.d, eb.d);
    if (Object.keys(this.cache).length > 3000) this.cache = Object.create(null);
    this.cache[e.id] = { sig: key, chain: chain };
    return chain;
  },

  // Cheapest orthogonal path from sa (leaving along da) to sb (arriving so that the stub sb -> box is a straight
  // continuation or a turn, never a U-turn) on the grid of the interesting x / y coordinates. null if none.
  search: function (sa, da, sb, db, obs) {
    var inside = function (r, p) { return p.x > r.x1 && p.x < r.x2 && p.y > r.y1 && p.y < r.y2; };
    var o = [], i, j;
    for (i = 0; i < obs.length; i++) if (!inside(obs[i], sa) && !inside(obs[i], sb)) o.push(obs[i]);
    var xs = [sa.x, sb.x, (sa.x + sb.x) / 2], ys = [sa.y, sb.y, (sa.y + sb.y) / 2];
    for (i = 0; i < o.length; i++) { xs.push(o[i].x1, o[i].x2); ys.push(o[i].y1, o[i].y2); }
    var uniq = function (a) { a.sort(function (p, q) { return p - q; }); var r = []; for (var k = 0; k < a.length; k++) if (!r.length || a[k] - r[r.length - 1] > 0.01) r.push(a[k]); return r; };
    xs = uniq(xs); ys = uniq(ys);
    var NX = xs.length, NY = ys.length, nearest = function (a, v) { var b = 0; for (var k = 1; k < a.length; k++) if (Math.abs(a[k] - v) < Math.abs(a[b] - v)) b = k; return b; };
    var DIRS = this.DIRS, di = function (d) { return d.x > 0 ? 0 : d.y > 0 ? 1 : d.x < 0 ? 2 : 3; };
    var start = nearest(xs, sa.x) + nearest(ys, sa.y) * NX, goal = nearest(xs, sb.x) + nearest(ys, sb.y) * NX;
    var d0 = di(da), dg = di(db), BEND = this.BEND;
    // is the grid step from (ix,iy) one cell in direction dir free of boxes? (cached: 0 unknown, 1 free, 2 blocked)
    var memo = {};
    var free = function (ix, iy, dir) {
      var jx = ix + DIRS[dir].x, jy = iy + DIRS[dir].y;
      if (jx < 0 || jy < 0 || jx >= NX || jy >= NY) return false;
      var lo = dir === 0 || dir === 1 ? [ix, iy] : [jx, jy], key = (dir & 1) + ',' + lo[0] + ',' + lo[1], m = memo[key];
      if (m) return m === 1;
      var x1 = Math.min(xs[ix], xs[jx]), x2 = Math.max(xs[ix], xs[jx]), y1 = Math.min(ys[iy], ys[jy]), y2 = Math.max(ys[iy], ys[jy]), ok = true;
      for (var k = 0; k < o.length && ok; k++) {
        var r = o[k];
        if (dir & 1) { if (xs[ix] > r.x1 && xs[ix] < r.x2 && y1 < r.y2 && y2 > r.y1) ok = false; } // vertical step
        else if (ys[iy] > r.y1 && ys[iy] < r.y2 && x1 < r.x2 && x2 > r.x1) ok = false;            // horizontal step
      }
      memo[key] = ok ? 1 : 2;
      return ok;
    };
    var dist = new Float64Array(NX * NY * 4), prev = new Int32Array(NX * NY * 4);
    for (i = 0; i < dist.length; i++) { dist[i] = Infinity; prev[i] = -1; }
    var heap = [], push = function (c, s) { // binary min-heap of [cost, state]
      heap.push([c, s]); var k = heap.length - 1;
      while (k > 0) { var p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; var t = heap[p]; heap[p] = heap[k]; heap[k] = t; k = p; }
    }, pop = function () {
      var top = heap[0], lastItem = heap.pop();
      if (heap.length) {
        heap[0] = lastItem; var k = 0;
        for (;;) {
          var l = 2 * k + 1, r = l + 1, m = k;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === k) break;
          var t = heap[m]; heap[m] = heap[k]; heap[k] = t; k = m;
        }
      }
      return top;
    };
    dist[start * 4 + d0] = 0;
    push(0, start * 4 + d0);
    while (heap.length) {
      var top = pop(), cost = top[0], st = top[1];
      if (cost > dist[st]) continue;
      var node = st >> 2, dir = st & 3, ix = node % NX, iy = (node - ix) / NX;
      for (var nd = 0; nd < 4; nd++) {
        if (nd === ((dir + 2) & 3)) continue; // no U-turn
        if (!free(ix, iy, nd)) continue;
        var jx = ix + DIRS[nd].x, jy = iy + DIRS[nd].y, nn = jx + jy * NX;
        var c = cost + Math.abs(xs[jx] - xs[ix]) + Math.abs(ys[jy] - ys[iy]) + (nd !== dir ? BEND : 0), ns = nn * 4 + nd;
        if (c < dist[ns]) { dist[ns] = c; prev[ns] = st; push(c, ns); }
      }
    }
    var bestS = -1, bestC = Infinity;
    for (var gd = 0; gd < 4; gd++) {
      if (gd === dg) continue; // arriving along the stub's outward direction would be a U-turn into the box
      var gc = dist[goal * 4 + gd] + (gd === ((dg + 2) & 3) ? 0 : BEND);
      if (gc < bestC) { bestC = gc; bestS = goal * 4 + gd; }
    }
    if (bestS < 0 || bestC === Infinity) return null;
    var path = [], s = bestS;
    while (s >= 0) { var nn2 = s >> 2, px = nn2 % NX; path.push({ x: xs[px], y: ys[(nn2 - px) / NX] }); s = prev[s]; }
    path.reverse();
    path[0] = { x: sa.x, y: sa.y }; path[path.length - 1] = { x: sb.x, y: sb.y };
    return this.simplify(path);
  }
};

// ---------- curved lines (route: 'curve') ----------
// A smooth line: a cubic Bezier from one end to the other. Each end leaves its box along the side's normal (the same ends as
// the orthogonal route: ends()), so two facing sides give an S, two sides at right angles an arc. With `waypoints` the curve
// is a spline through them (the tangent at a waypoint follows its two neighbours; the two ends keep the box normals). The result
// is the Bezier sampled into a polyline (CURVE_STEP world units per piece at most), so every reader of VT.Geo.edgePoints (drawing,
// arrowheads that follow the last piece, the click area, the label at the middle, locks, marquee) works on it unchanged.
VT.Route.CURVE_STEP = 6;

VT.Route.curvePath = function (model, e) {
  var es = this.ends(model, e);
  if (!es) return null;
  var ea = es.ea, eb = es.eb, P = [ea.p], wps = Array.isArray(e.waypoints) ? e.waypoints : [], i;
  for (i = 0; i < wps.length; i++) if (wps[i] && isFinite(wps[i].x) && isFinite(wps[i].y)) P.push({ x: +wps[i].x, y: +wps[i].y });
  P.push(eb.p);
  // a shape end (shapeEnd) leaves along the outline's normal itself (dn), not the axis the orthogonal route snaps it to
  var da = ea.dn || ea.d, db = eb.dn || eb.d;
  return { pts: this.spline(P, da, { x: -db.x, y: -db.y }), curve: true };
};

// Points P[0..n-1] -> a smooth polyline. d0 = the unit direction the curve leaves P[0] in, d1 = the one it arrives at P[n-1] in.
VT.Route.spline = function (P, d0, d1) {
  var n = P.length, u = [], i, out = [{ x: P[0].x, y: P[0].y }];
  var unit = function (x, y, dflt) { var l = Math.hypot(x, y); return l < 1e-9 ? dflt : { x: x / l, y: y / l }; };
  u[0] = d0; u[n - 1] = d1;
  for (i = 1; i < n - 1; i++) u[i] = unit(P[i + 1].x - P[i - 1].x, P[i + 1].y - P[i - 1].y, d0);
  for (i = 0; i + 1 < n; i++) {
    var a = P[i], b = P[i + 1], L = Math.hypot(b.x - a.x, b.y - a.y), first = i === 0, last = i + 2 === n;
    var ha = Math.max(first ? 30 : 0, L * (first ? 0.4 : 0.33)), hb = Math.max(last ? 30 : 0, L * (last ? 0.4 : 0.33));
    var c1 = { x: a.x + u[i].x * ha, y: a.y + u[i].y * ha }, c2 = { x: b.x - u[i + 1].x * hb, y: b.y - u[i + 1].y * hb };
    var steps = Math.max(12, Math.min(60, Math.ceil((L + ha + hb) / this.CURVE_STEP)));
    for (var k = 1; k <= steps; k++) {
      var t = k / steps, m = 1 - t, w0 = m * m * m, w1 = 3 * m * m * t, w2 = 3 * m * t * t, w3 = t * t * t;
      out.push({ x: w0 * a.x + w1 * c1.x + w2 * c2.x + w3 * b.x, y: w0 * a.y + w1 * c1.y + w2 * c2.y + w3 * b.y });
    }
  }
  return out;
};

// The one routing mechanism: the base edge kind's route hook (kinds.js). It runs first in the chain, so a derived edge kind's
// own route hook (H0) sees the orthogonal path and may refine it. An edge with route 'ortho' (own attribute, or a kind default)
// is laid out here, 'curve' is drawn as a smooth curve (above); every other edge keeps the straight path.
VT.EdgeKinds.specs.line.route = function (model, e) {
  var rt = VT.EdgeKinds.attr(e, 'route');
  if (rt === 'curve') return VT.Route.curvePath(model, e);
  if (rt !== 'ortho') return null;
  return VT.Route.edgePoints(model, e);
};
VT.EdgeKinds.resolved = {};
