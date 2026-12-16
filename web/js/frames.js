// Frames (G1): manual-size groups ("枠"). A frame IS a group (same membership, nesting, move-with-children,
// lines, undo, sync) whose outline the user sizes: group attribute `fixed: true` (see groups.js). It stays when
// it is empty (auto-size groups are still removed when they become empty).
//
//   app.createFrame(x, y, w, h)   a new frame (world rect); the nodes of the same group whose centre lies inside
//                                 it become its children (what you see is what is inside). Returns its id.
//   app.setFrameFixed(gid, on)    "枠のサイズを固定" (the drawn outline becomes the frame's own rect) /
//                                 "枠を自動サイズに戻す" (outline fitted to the children again)
//   app.fitFrame(gid)             "内容に合わせる": a manual frame sized to its children (stays manual)
//   app.setFrameAttr(ids, patch)  title position / fill / corner radius (one undo step)
//   app.frames.arm()              "枠を描く…": the next drag on the sheet draws a frame (Esc / a click: default size)
//
// Resizing uses VT.Resize (kinds.js: 4 corner handles, rendered by view.js renderGroups); the right-click items are in
// menus.js (groupMenu / canvasMenu).
var VT = window.VT || (window.VT = {});

VT.Frames = {
  DEFAULT_W: 320,
  DEFAULT_H: 200,
  // menu options: [attribute value (null = the default look), label, key part]
  TPOS: [[null, '左上', 'left'], ['center', '上中央', 'center']],
  FILLS: [[0, 'なし', 'none'], [null, '薄い（標準）', 'std'], [0.35, '半透明', '35'], [0.7, '濃い', '70'], [1, '不透明', '100']],
  RADII: [[0, 'なし（0）', '0'], [4, '小（4）', '4'], [null, '標準（10）', 'std'], [20, '大（20）', '20']],

  // Does this group offer the four corner handles? A manual-size frame (fixed) always. An auto-size group too: dragging a corner
  // turns it manual at the rectangle it is drawn with (interaction.js startResize) - except inside a mind map / tree / grid group,
  // where the layout draws it away from any rectangle of its own (same limit as 枠のサイズを固定, see app.frameFixReason).
  resizable: function (nodes, n) {
    if (!n || n.type !== 'group' || VT.Kinds.get(n).arrange) return false; // a derived group has the size of what it arranges
    if (n.fixed) return true;
    return !VT.Groups.ancestors(nodes, n.id).some(function (a) { return VT.Groups.isLive(nodes[a]); });
  }
};

VT.installFrames = function (app) {
  var G = VT.Groups, svg = app.svg, armed = false, drag = null;
  var LIVE_WHY = 'レイアウトが自動のグループの中では、自動サイズの枠を固定できません（外側を自由配置に戻してください）';
  app.frameFixReason = function (gid) { // why a frame cannot be fixed now (null = it can)
    var N = app.model.doc.nodes;
    return G.ancestors(N, gid).some(function (a) { return G.isLive(N[a]); }) ? LIVE_WHY : null;
  };
  function nodes() { return app.model.doc.nodes; }

  app.createFrame = function (x, y, w, h) {
    var N = nodes(), cx = x + w / 2, cy = y + h / 2;
    var parent = app.groupAt({ x: cx, y: cy });
    var gid = VT.newId('g'), cid = VT.newId('c');
    var ops = [
      { type: 'addContent', content: { id: cid, text: VT.DEFAULT_TEXT } },
      { type: 'addNode', node: { id: gid, type: 'group', parentId: parent, contentId: cid, x: x, y: y, w: w, h: h, fixed: true } }
    ];
    // what is drawn inside the new frame (siblings in the same group, centre inside) belongs to it
    for (var id in N) {
      var n = N[id];
      if (n.parent !== parent || app.presence.lockedByOther(id)) continue;
      var mx = n.x + n.w / 2, my = n.y + n.h / 2;
      if (mx >= x && mx <= x + w && my >= y && my <= y + h) ops.push({ type: 'updateNode', id: id, patch: { parentId: gid } });
    }
    app.model.apply({ type: 'batch', ops: ops });
    app.sel.only('node', gid);
    app.requestRender();
    return gid;
  };

  app.setFrameFixed = function (gid, on) {
    var g = nodes()[gid];
    if (!g || g.type !== 'group') return false;
    if (on && G.ancestors(nodes(), gid).some(function (a) { return G.isLive(nodes()[a]); })) { app.toast(LIVE_WHY); return false; }
    var patch = on ? { fixed: true, x: g.x, y: g.y, w: Math.round(g.w), h: Math.round(g.h) } : { fixed: null };
    var ok = app.setNodeAttr([gid], patch);
    if (ok) app.toast(on ? '枠のサイズを固定しました（四隅のハンドルで大きさを変えられます）' : '枠を自動サイズに戻しました');
    return ok;
  };

  app.fitFrame = function (gid) {
    var N = nodes(), g = N[gid], ks = g ? G.childrenOf(N, gid) : [];
    if (!g || !ks.length) { app.toast('中身がありません'); return false; }
    var x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    ks.forEach(function (k) { var n = N[k]; x1 = Math.min(x1, n.x); y1 = Math.min(y1, n.y); x2 = Math.max(x2, n.x + n.w); y2 = Math.max(y2, n.y + n.h); });
    // x / y are written in STORED terms (a layout above may draw the frame away from them): stored = drawn - (drawn - stored)
    var dx = g.sx == null ? 0 : g.x - g.sx, dy = g.sy == null ? 0 : g.y - g.sy;
    return app.setNodeAttr([gid], { fixed: true, x: Math.round(x1 - G.PAD - dx), y: Math.round(y1 - G.PAD - G.TITLE_H - dy), w: Math.round(x2 - x1 + G.PAD * 2), h: Math.round(y2 - y1 + G.PAD * 2 + G.TITLE_H) });
  };

  app.setFrameAttr = function (ids, patch) { return app.setNodeAttr(ids, patch); };

  // ---------- "枠を描く…": drag a rectangle on the sheet ----------
  function disarm() {
    armed = false; drag = null;
    svg.classList.remove('drawing-frame');
    app.ui.marquee = null;
  }
  function scr(e) { var r = svg.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  function world(p) { return VT.toWorld(app.camera, p); }

  svg.addEventListener('pointerdown', function (e) {
    if (!armed || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation(); // the sheet's own handlers (move / marquee ...) never see this press
    if (app.editor.isEditing()) app.editor.commit();
    app.history.mark();
    drag = { a: scr(e), moved: false };
    svg.setPointerCapture(e.pointerId);
  }, true);
  svg.addEventListener('pointermove', function (e) {
    if (!drag) return;
    e.stopPropagation();
    var p = scr(e);
    drag.moved = drag.moved || Math.hypot(p.x - drag.a.x, p.y - drag.a.y) >= 6;
    app.ui.marquee = drag.moved ? { x: Math.min(p.x, drag.a.x), y: Math.min(p.y, drag.a.y), w: Math.abs(p.x - drag.a.x), h: Math.abs(p.y - drag.a.y) } : null;
    app.requestRender();
  }, true);
  svg.addEventListener('pointerup', function (e) {
    if (!drag) return;
    e.stopPropagation();
    try { svg.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    var d = drag, p = scr(e), a = world(d.a), b = world(p);
    disarm();
    if (d.moved) {
      var w = Math.max(60, Math.abs(b.x - a.x)), h = Math.max(40, Math.abs(b.y - a.y));
      app.createFrame(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.round(w), Math.round(h));
    } else {
      app.createFrame(a.x, a.y, VT.Frames.DEFAULT_W, VT.Frames.DEFAULT_H); // a plain click: default size, top-left at the click
    }
    app.toast('枠を作りました（四隅のハンドルで大きさを変えられます）');
    app.requestRender();
  }, true);
  window.addEventListener('keydown', function (e) {
    if (armed && e.key === 'Escape') { e.preventDefault(); disarm(); app.requestRender(); app.toast('枠を描くのをやめました'); }
  }, true);

  app.frames = {
    arm: function () {
      armed = true;
      svg.classList.add('drawing-frame');
      app.toast('空白をドラッグして枠を描きます（クリックだけなら標準の大きさ・Esc でやめる）');
    },
    disarm: function () { if (armed) { disarm(); app.requestRender(); } }, // the tool palette (toolpalette.js) switches tools
    isArmed: function () { return armed; }
  };
};
