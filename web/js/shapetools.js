// Drawing tools and handle dragging of the shape nodes (shapes.js): 直線 / 多角形 / 折れ線 in the tool palette, and the
// vertex handles of a selected line / polygon.
//
//   直線     press, drag, release. Shift = 15 degree steps. A plain click makes a default 120 long horizontal line.
//   多角形   click the vertices one after the other; click the first vertex, double-click or Enter closes it (3+ vertices);
//   折れ線   the same but open (2+ vertices; double-click or Enter ends it). Backspace takes the last vertex back, Esc cancels.
//   handles  a selected line has two end handles, a polygon a handle on every vertex and a small one on every side
//            (press + drag = a new vertex there). Double-click on a vertex deletes it (right-click menu: この頂点を削除).
//
// Drawing over a picture (a plain `image` node) makes it an image group first (imagegroup.js), in the SAME undo step, so the
// mark becomes a child of the picture. Nothing is written to the document until the shape is finished (one undo step).
// Installed after main.js (needs VT.app); the palette buttons come from VT.ToolPalette.addTool (toolpalette.js).
var VT = window.VT || (window.VT = {});

(function () {
  var app = VT.app, S = VT.Shapes;
  if (!app || !S) return;
  var svg = app.svg, NS = VT.View.NS, model = app.model;
  var tool = null;        // {kind: 'line' | 'polygon' | 'polyline', sticky, pts: [{x, y}], cur, down, wrapId}
  var drag = null;        // a handle being dragged {id, idx, mid, pts, moved, start}
  var quietUntil = 0;     // swallow the double-click that trails a finishing click until then (ms)

  // overlay for the shape being drawn (world coordinates, inside the viewport so it follows pan / zoom)
  var ov = document.createElementNS(NS, 'g');
  ov.setAttribute('id', 'layer-shape-draw');
  ov.style.pointerEvents = 'none';
  svg.querySelector('#viewport').appendChild(ov);

  function wp(e) { var ia = app.interaction; return ia.toWorld(ia.screenPt(e)); }
  function el(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function snapAngle(a, p) { // p constrained to 15 degree steps around a
    var dx = p.x - a.x, dy = p.y - a.y, len = Math.hypot(dx, dy), ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12);
    return { x: a.x + Math.cos(ang) * len, y: a.y + Math.sin(ang) * len };
  }
  function nearFirst(p) { return tool.kind === 'polygon' && tool.pts.length >= 3 && Math.hypot(p.x - tool.pts[0].x, p.y - tool.pts[0].y) * app.camera.k < 10; }

  function draw() {
    while (ov.firstChild) ov.removeChild(ov.firstChild);
    if (!tool) return;
    var k = app.camera.k, pts = tool.pts.slice(), c = tool.cur;
    if (tool.kind === 'line') pts = tool.down ? [tool.down, c] : [];
    else if (c) pts.push(c);
    if (pts.length < 2) return;
    var polygon = tool.kind === 'polygon', d = '';
    pts.forEach(function (p, i) { d += (i ? 'L' : 'M') + p.x + ',' + p.y + ' '; });
    if (polygon && pts.length >= 3) el('path', { d: d + 'Z', fill: S.DEF_COLOR, 'fill-opacity': 0.1, stroke: 'none' }, ov);
    el('path', { d: d, fill: 'none', stroke: S.DEF_COLOR, 'stroke-width': S.DEF_WIDTH, 'stroke-linejoin': 'round', 'stroke-dasharray': '7 5', opacity: 0.85 }, ov);
    if (tool.kind !== 'line') {
      tool.pts.forEach(function (p, i) { el('circle', { cx: p.x, cy: p.y, r: (i === 0 && nearFirst(c || p) ? 8 : 4.5) / k, fill: '#fff', stroke: S.DEF_COLOR, 'stroke-width': 2 / k }, ov); });
    }
  }

  // ---------- creating ----------
  // the `image` node under the pointer when the first press of a shape lands on a picture (-> image group), else null
  function imageAt(e) {
    var els = document.elementsFromPoint(e.clientX, e.clientY);
    for (var i = 0; i < els.length; i++) {
      var g = els[i].closest && els[i].closest('.node, .group, .imgg-img');
      if (!g) continue;
      if (g.classList.contains('node') && g.getAttribute('data-kind') === 'image') return g.getAttribute('data-node-id');
      if (g.classList.contains('group') || g.classList.contains('imgg-img')) return null; // a group (or an image group) is in front: its own children rule
    }
    return null;
  }

  function create(kindName, world, extra, wrapId) {
    var patch = S.patchFor(world), center = { x: patch.x + patch.w / 2, y: patch.y + patch.h / 2 }, ops = [], parent;
    var wn = wrapId && model.node(wrapId);
    if (wn && VT.ImageGroup && !app.presence.lockedByOther(wrapId) && VT.Groups.contains(wn, center)) { ops = VT.ImageGroup.wrapOps(app, wrapId); parent = wrapId; }
    else parent = app.groupAt ? app.groupAt(center) : 'root';
    var cid = VT.newId('c'), nid = VT.newId('n');
    ops.push({ type: 'addContent', content: { id: cid, text: '' } });
    ops.push({ type: 'addNode', node: Object.assign({ id: nid, type: kindName, parentId: parent, contentId: cid }, patch, extra || {}) });
    app.history.mark();
    model.apply({ type: 'batch', ops: ops });
    app.sel.only('node', nid);
    return nid;
  }

  function finish(e) { // the shape is done
    var t = tool, nid = null;
    if (!t) return;
    if (t.kind === 'line') {
      var a = t.down, b = t.cur || a;
      if (Math.hypot(b.x - a.x, b.y - a.y) * app.camera.k < 6) b = { x: a.x + 120, y: a.y }; // a plain click: a default horizontal line
      nid = create('line', [a, b], null, t.wrapId);
    } else {
      var min = t.kind === 'polygon' ? 3 : 2;
      if (t.pts.length < min) { app.toast(min + ' 点以上クリックしてください（Esc でやめる）'); return; }
      nid = create('polygon', t.pts, t.kind === 'polyline' ? { open: true } : null, t.wrapId);
    }
    quietUntil = performance.now() + 450;
    var sticky = t.sticky;
    tool.pts = []; tool.down = null; tool.cur = null; tool.wrapId = null;
    draw();
    if (!sticky) VT.ToolPalette.cancel(true);
    VT.ToolPalette.sync();
    app.requestRender();
    return nid;
  }

  function onDown(e) {
    if (!tool || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    if (app.editor.isEditing()) app.editor.commit();
    var p = wp(e);
    if (tool.kind === 'line') {
      tool.down = p; tool.cur = p; tool.wrapId = imageAt(e);
      svg.setPointerCapture(e.pointerId);
      draw();
      return;
    }
    if (!tool.pts.length) tool.wrapId = imageAt(e);
    if (nearFirst(p)) { finish(e); return; }
    var last = tool.pts[tool.pts.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) * app.camera.k >= 6) tool.pts.push(p); // a double-click's second press adds no vertex
    tool.cur = p;
    draw();
  }
  function onMove(e) {
    if (!tool) return;
    var p = wp(e);
    if (tool.kind === 'line') {
      if (!tool.down) return;
      e.stopPropagation();
      tool.cur = e.shiftKey ? snapAngle(tool.down, p) : p;
    } else {
      tool.cur = p;
    }
    draw();
  }
  function onUp(e) {
    if (!tool || e.button !== 0) return;
    if (tool.kind === 'line' && tool.down) {
      e.preventDefault(); e.stopPropagation();
      try { svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      finish(e);
    } else if (tool.kind !== 'line') {
      e.stopPropagation();
    }
  }
  svg.addEventListener('pointerdown', onDown, true);
  svg.addEventListener('pointermove', onMove, true);
  svg.addEventListener('pointerup', onUp, true);
  svg.addEventListener('dblclick', function (e) {
    if (!tool && performance.now() >= quietUntil) return;
    e.preventDefault(); e.stopPropagation(); // the double-click that ends a polygon is not a "new box here" / "edit" for the sheet
    if (tool && tool.kind !== 'line') finish(e);
  }, true);
  window.addEventListener('keydown', function (e) {
    if (!tool || tool.kind === 'line' || app.editor.isEditing()) return;
    var t = e.target; // typing in a field (the name dialog, a colour box ...): its own Enter / Backspace (review A-8)
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finish(e); }
    else if (e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); tool.pts.pop(); draw(); }
  }, true);

  function arm(kind, sticky) {
    tool = { kind: kind, sticky: !!sticky, pts: [], cur: null, down: null, wrapId: null };
    var msg = { line: '直線: 始点から終点までドラッグ（Shift で 15° 刻み・クリックだけなら標準の長さ・Esc でやめる）',
      polygon: '多角形: 頂点を順にクリック（最初の点か、ダブルクリック／Enter で閉じる・Backspace で一つ戻す・Esc でやめる）',
      polyline: '折れ線: 点を順にクリック（ダブルクリック／Enter で終わり・Backspace で一つ戻す・Esc でやめる）' }[kind];
    app.toast(msg);
  }
  function disarm() { if (tool) { tool = null; draw(); } }

  // ---------- palette buttons ----------
  function glyph(kind) {
    var s = el('svg', { viewBox: '0 0 28 20', 'class': 'tp-glyph', width: 28, height: 20 }), c = S.DEF_COLOR;
    if (kind === 'line') {
      el('line', { x1: 5, y1: 16, x2: 23, y2: 4, stroke: c, 'stroke-width': 2, 'stroke-linecap': 'round' }, s);
      [[5, 16], [23, 4]].forEach(function (q) { el('circle', { cx: q[0], cy: q[1], r: 2.3, fill: '#fff', stroke: '#2b7de9', 'stroke-width': 1.2 }, s); });
    } else if (kind === 'polygon') {
      el('polygon', { points: '4,15 9,4 20,3 25,12 15,17', fill: 'rgba(229,72,77,0.18)', stroke: c, 'stroke-width': 1.6, 'stroke-linejoin': 'round' }, s);
    } else {
      el('polyline', { points: '3,16 9,5 16,13 25,4', fill: 'none', stroke: c, 'stroke-width': 1.8, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, s);
    }
    return s;
  }
  var DEFS = [
    ['line', 'draw-line', '直線', '直線を描く（押してから、始点から終点へドラッグ。Shift で 15° 刻み。Shift+クリックで続けて描く）'],
    ['polygon', 'draw-polygon', '多角形', '多角形を描く（押してから、頂点を順にクリック。最初の点かダブルクリックで閉じる。Shift+クリックで続けて描く）'],
    ['polyline', 'draw-polyline', '折れ線', '折れ線（閉じない）を描く（押してから、点を順にクリック。ダブルクリックで終わり。Shift+クリックで続けて描く）']
  ];
  DEFS.forEach(function (d) {
    VT.ToolPalette.addTool({ key: d[1], label: d[2], tip: d[3], glyph: function () { return glyph(d[0]); },
      arm: function (a, sticky) { arm(d[0], sticky); }, disarm: function () { disarm(); } });
  });

  // ---------- vertex handles ----------
  function applyWorld(id, world) { model.apply({ type: 'updateNode', id: id, patch: S.patchFor(world) }); }

  svg.addEventListener('pointerdown', function (e) {
    if (e.button !== 0 || tool) return;
    var t = e.target.closest && e.target.closest('.shape-pt, .shape-mid');
    if (!t) return;
    e.preventDefault(); e.stopPropagation();
    var id = t.getAttribute('data-node-id'), n = model.node(id);
    if (!n || app.deniedByLock(id)) return;
    if (app.editor.isEditing()) app.editor.commit();
    app.history.mark();
    if (!app.presence.acquire([id], 'resize').length) return;
    svg.setPointerCapture(e.pointerId);
    drag = { id: id, idx: +t.getAttribute('data-idx'), mid: t.classList.contains('shape-mid'), moved: false, sx: e.clientX, sy: e.clientY, pts: S.world(n), line: VT.Kinds.get(n).name === 'line' };
  }, true); // capture: the sheet's own pointerdown (move / marquee) never sees a press on a handle
  svg.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var d = drag, n = model.node(d.id);
    if (!n) { drag = null; return; }
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 3) return;
    if (!d.moved && d.mid) { // pressing a side handle makes a new vertex in the middle of that side
      var a = d.pts[d.idx], b = d.pts[(d.idx + 1) % d.pts.length];
      d.pts.splice(d.idx + 1, 0, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      d.idx = d.idx + 1; d.mid = false;
    }
    d.moved = true;
    var p = wp(e), other = d.line ? d.pts[d.idx === 0 ? 1 : 0] : null;
    if (e.shiftKey && other) p = snapAngle(other, p);
    d.pts[d.idx] = p;
    applyWorld(d.id, d.pts);
  }, false);
  function endDrag(e) {
    if (!drag) return;
    var id = drag.id;
    drag = null;
    try { svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    app.presence.release(id);
    app.requestRender();
  }
  svg.addEventListener('pointerup', endDrag, false);
  svg.addEventListener('pointercancel', endDrag, false);

  // ---------- vertex commands (menu, double-click) ----------
  app.shapes = {
    // index of the vertex of polygon / line `id` within ~10 screen px of world point p, or -1
    vertexNear: function (id, p) {
      var n = model.node(id); if (!n) return -1;
      var w = S.world(n), best = -1, bd = 12 / app.camera.k;
      w.forEach(function (q, i) { var dd = Math.hypot(q.x - p.x, q.y - p.y); if (dd <= bd) { bd = dd; best = i; } });
      return best;
    },
    deleteVertex: function (id, idx) {
      var n = model.node(id); if (!n || VT.Kinds.get(n).name !== 'polygon') return false;
      var w = S.world(n), min = n.open ? 2 : 3;
      if (w.length <= min) { app.toast('頂点は ' + min + ' 個より減らせません'); return false; }
      if (app.deniedByLock(id)) return false;
      w.splice(idx, 1);
      applyWorld(id, w);
      app.requestRender();
      return true;
    },
    isDrawing: function () { return !!tool; }
  };
  svg.addEventListener('dblclick', function (e) {
    if (tool || performance.now() < quietUntil) return; // the double-click that ends a shape lands on the new shape's last vertex handle: it must not delete it
    var t = document.elementFromPoint(e.clientX, e.clientY), h = t && t.closest && t.closest('.shape-pt');
    if (!h) return;
    e.preventDefault(); e.stopPropagation();
    app.history.mark();
    app.shapes.deleteVertex(h.getAttribute('data-node-id'), +h.getAttribute('data-idx'));
  }, true);

  app.requestRender();
})();
