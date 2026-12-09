// Layout toolbar of a group (stage 4): [自由] [マインドマップ] [ツリー→] [ツリー↓] [グリッド] [整列して自由に].
// It floats over the title of the group that is selected (or whose box is selected); the
// layout switch is a shared action: it writes the group's `layout` attribute
// ({active, radial:{centerNodeId}, tree:{rootNodeId, direction}, grid:{cols}}) and every client
// derives the same positions from it (VT.Layout, groups.js). Everything else about the sheet
// (the boxes' own x/y) stays untouched, so switching back to 自由 restores them.
var VT = window.VT || (window.VT = {});

VT.installLayouts = function (app) {
  var G = VT.Groups, bar = document.getElementById('layout-bar');
  function nodes() { return app.model.doc.nodes; }

  // The group the toolbar belongs to: the selected group, or the group of the selected boxes.
  function context() {
    var N = nodes(), ids = app.selectedNodeIds().sort();
    if (!ids.length) return null;
    if (ids.length === 1 && N[ids[0]].type === 'group') return { gid: ids[0], kids: [] };
    var par = N[ids[0]].parent;
    if (!par || par === 'root') return null;
    for (var i = 1; i < ids.length; i++) if (N[ids[i]].parent !== par) return null;
    return { gid: par, kids: ids };
  }

  function items(gid) {
    return G.childrenOf(nodes(), gid).map(function (id) { var n = nodes()[id]; return { id: id, w: n.w, h: n.h, x: n.sx, y: n.sy }; });
  }
  function pairs() {
    var E = app.model.doc.edges, r = [];
    for (var id in E) r.push([E[id].from.nodeId, E[id].to.nodeId]);
    return r;
  }
  function copy(o) { return JSON.parse(JSON.stringify(o)); }

  // kind: 'free' | 'radial' | 'tree' | 'grid'; dir: 'right' | 'down' (tree)
  app.setGroupLayout = function (gid, kind, dir) {
    var N = nodes(), g = N[gid];
    if (!g || g.type !== 'group') return false;
    if (app.deniedByLock(gid)) return false;
    app.editor.commit();
    app.history.mark(); // one switch = one Ctrl+Z step
    var cur = g.layout ? copy(g.layout) : { active: 'free' }, next = copy(cur), its = items(gid), ps = pairs();
    var ctx = context(), pick = ctx && ctx.gid === gid ? ctx.kids.filter(function (k) { return N[k] && N[k].parent === gid; })[0] : null;
    var cr = cur.radial && cur.radial.centerNodeId, tr = cur.tree && cur.tree.rootNodeId;
    next.active = kind;
    if (kind === 'radial') next.radial = { centerNodeId: VT.Layout.pickRoot([pick, cr, tr], its, ps) };
    else if (kind === 'tree') next.tree = { rootNodeId: VT.Layout.pickRoot([pick, tr, cr], its, ps), direction: dir === 'down' ? 'down' : 'right' };
    else if (kind === 'grid') next.grid = cur.grid || { cols: 0 };
    var patch = { layout: next };
    // leaving the free layout: the group's own position becomes the anchor of the derived layout
    if (!G.isLive(g) && kind !== 'free') { patch.x = g.x; patch.y = g.y; }
    app.model.apply({ type: 'updateNode', id: gid, patch: patch });
    app.toast('レイアウト: ' + VT.Layout.nameOf(next));
    app.requestRender();
    return true;
  };

  // 整列して自由に: write the derived positions into the boxes' own x/y once, then free.
  app.bakeGroupLayout = function (gid) {
    var N = nodes(), g = N[gid];
    if (!g || g.type !== 'group') return false;
    if (!G.isLive(g)) { app.toast('すでに自由配置です'); return false; }
    if (app.deniedByLock(gid)) return false;
    app.editor.commit();
    app.history.mark();
    var ops = [], cur = copy(g.layout);
    G.descendants(N, gid).forEach(function (id) {
      ops.push({ type: 'updateNode', id: id, patch: { x: N[id].x, y: N[id].y } });
    });
    cur.active = 'free';
    ops.push({ type: 'updateNode', id: gid, patch: { layout: cur, x: g.x, y: g.y } });
    app.model.excluded = null;
    app.model.anim = null; // positions are final now (no slide)
    app.model.apply({ type: 'batch', ops: ops });
    app.toast('整列して自由配置にしました');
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
    if (k === 'bake') app.bakeGroupLayout(c.gid);
    else app.setGroupLayout(c.gid, k, b.getAttribute('data-dir'));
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
        if (k === 'bake') buttons[i].disabled = active === 'free';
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
