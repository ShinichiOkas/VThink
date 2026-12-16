// Layout toolbar of a group (stage 4): [自由] [マインドマップ] [ツリー→] [ツリー↓] [グリッド].
// It floats over the title of the group that is selected (or whose box is selected); the
// layout switch is a shared action: it writes the group's `layout` attribute
// ({active, radial:{centerNodeId}, tree:{rootNodeId, direction}, grid:{cols}}) and every client
// derives the same positions from it (VT.Layout, groups.js). Everything else about the sheet
// (the boxes' own x/y) stays untouched until 自由 is chosen: then the drawn arrangement is kept
// (written into the boxes' own x/y) and the user goes on moving boxes freely from there.
var VT = window.VT || (window.VT = {});

VT.installLayouts = function (app) {
  var G = VT.Groups, bar = document.getElementById('layout-bar');
  function nodes() { return app.model.doc.nodes; }

  // The group the toolbar belongs to: the selected group, or the group of the selected boxes.
  function context() {
    var N = nodes(), ids = app.selectedNodeIds().sort();
    if (!ids.length) return null;
    if (ids.length === 1 && N[ids[0]].type === 'group') return N[ids[0]].imgg || VT.GroupKinds.of(N[ids[0]]) ? null : { gid: ids[0], kids: [] }; // an image group has no layout (imagegroup.js), a derived group its own (groupkinds.js)
    var par = N[ids[0]].parent;
    if (!par || par === 'root' || (N[par] && (N[par].imgg || VT.GroupKinds.of(N[par])))) return null;
    for (var i = 1; i < ids.length; i++) if (N[ids[i]].parent !== par) return null;
    return { gid: par, kids: ids };
  }

  function items(gid) {
    return G.childrenOf(nodes(), gid).map(function (id) { var n = nodes()[id]; return { id: id, w: n.w, h: n.h, x: n.sx, y: n.sy }; });
  }
  function pairs() {
    var E = app.model.doc.edges, r = [];
    for (var id in E) r.push([VT.Table.baseId(E[id].from.nodeId), VT.Table.baseId(E[id].to.nodeId)]);
    return r;
  }
  function copy(o) { return JSON.parse(JSON.stringify(o)); }

  // kind: 'free' | 'radial' | 'tree' | 'grid'; dir: 'right' | 'down' (tree);
  // centerId (optional): the center / root box (else the selected child, else the most connected).
  // Switching a live layout (radial/tree/grid) to 自由 keeps the arrangement: the positions that
  // are drawn now become the boxes' own x/y (decision 2026-12-09, spec 2.2), in the same
  // transaction, so one Ctrl+Z brings the live layout back.
  app.setGroupLayout = function (gid, kind, dir, centerId) {
    var N = nodes(), g = N[gid];
    if (!g || g.type !== 'group' || VT.GroupKinds.of(g)) return false;
    if (app.deniedByLock(gid)) return false;
    app.editor.commit();
    app.history.mark(); // one switch = one Ctrl+Z step
    if (app.model.anim) { app.model.anim = null; app.model.relayout(); N = nodes(); g = N[gid]; } // finish a running slide first
    var cur = g.layout ? copy(g.layout) : { active: 'free' }, next = copy(cur), its = items(gid), ps = pairs();
    var pick = centerId || app.selectedNodeIds().filter(function (k) { return N[k] && N[k].parent === gid; }).sort()[0] || null;
    var cr = cur.radial && cur.radial.centerNodeId, tr = cur.tree && cur.tree.rootNodeId;
    next.active = kind;
    if (kind === 'radial') next.radial = { centerNodeId: VT.Layout.pickRoot([pick, cr, tr], its, ps) };
    else if (kind === 'tree') next.tree = { rootNodeId: VT.Layout.pickRoot([pick, tr, cr], its, ps), direction: dir === 'down' ? 'down' : 'right' };
    else if (kind === 'grid') next.grid = cur.grid || { cols: 0 };
    var patch = { layout: next }, ops = [];
    // leaving the free layout: the group's own position becomes the anchor of the derived layout
    if (!G.isLive(g) && kind !== 'free') { patch.x = g.x; patch.y = g.y; }
    if (G.isLive(g) && kind === 'free') {
      // 自由 keeps the previous arrangement: bake what is drawn into the boxes' own positions
      G.descendants(N, gid).forEach(function (id) { ops.push({ type: 'updateNode', id: id, patch: { x: N[id].x, y: N[id].y } }); });
      patch.x = g.x; patch.y = g.y;
    }
    ops.push({ type: 'updateNode', id: gid, patch: patch });
    app.model.excluded = null;
    app.model.apply({ type: 'batch', ops: ops });
    app.toast('レイアウト: ' + VT.Layout.nameOf(next) + (G.isLive(g) && kind === 'free' ? '（今の並びのまま自由に動かせます）' : ''));
    app.requestRender();
    return true;
  };

  var buttons = bar.querySelectorAll('button');
  bar.addEventListener('mousedown', function (e) { e.preventDefault(); }); // keep the focus/selection
  bar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  bar.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    var c = context();
    if (!b || !c) return;
    var k = b.getAttribute('data-layout');
    app.setGroupLayout(c.gid, k, b.getAttribute('data-dir'));
  });

  app.layoutBar = {
    update: function () {
      var c = context(), N = nodes();
      if (!c || !N[c.gid] || app.editor.isEditing()) { bar.style.display = 'none'; return; }
      var g = N[c.gid], cam = app.camera, active = g.layoutActive || 'free';
      var dir = (g.layout && g.layout.tree && g.layout.tree.direction) || 'right';
      for (var i = 0; i < buttons.length; i++) {
        var k = buttons[i].getAttribute('data-layout'), on = k === active;
        if (k === 'tree') on = active === 'tree' && buttons[i].getAttribute('data-dir') === dir;
        buttons[i].classList.toggle('active', on);
      }
      bar.setAttribute('data-group-id', c.gid);
      bar.style.display = 'flex';
      var x = cam.x + g.x * cam.k, y = cam.y + g.y * cam.k - bar.offsetHeight - 4;
      if (y < 46) y = cam.y + g.y * cam.k + G.TITLE_H * cam.k + 4;
      bar.style.left = Math.max(4, x) + 'px';
      bar.style.top = y + 'px';
    }
  };
};
