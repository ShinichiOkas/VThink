// Groups (囲み, spec 2.1) and avatars (化身, spec 3.3) — stage 3.
//
// Groups: a node {type:'group', parentId, contentId (= title)}. Children point at it with
// parentId and keep absolute coordinates. The outline is derived (auto-fit: children's
// bounds + padding + a title strip) in Model.rebuild() via VT.Groups.layout(). The sheet
// root ('root') is the implicit root group. A group left with no children is removed in the
// same transaction (drag-out, delete, ungroup).
// Frames (G1, web/js/frames.js): a group with `fixed: true` is a MANUAL-SIZE group ("枠"): its outline is its own
// stored x/y/w/h (the user sizes it), it is not fitted to the children and it is NOT removed when empty. Other
// attributes: tpos 'left'|'center' (title position), fillop 0..1 (fill opacity; 0 = none), rx (corner radius),
// plus the existing color (tint) / bcolor / bstyle / bwidth. With a layout (radial/tree/grid) the children are still
// placed by the layout from the frame's top-left; only the outline stays manual.
// Avatars: nodes sharing one contentId. Text edits go to the shared content, so every
// avatar changes; each avatar keeps its own position, parent and edges.
var VT = window.VT || (window.VT = {});

VT.Groups = {
  PAD: 16,
  TITLE_H: 24,

  // Effective parent of every node ('root' when the parent is missing, not a group, or
  // would make a cycle — concurrent reparenting can produce one).
  parents: function (nodes) {
    var eff = {}, ids = Object.keys(nodes);
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i], p = nodes[id].parentId;
      eff[id] = (p && p !== id && nodes[p] && nodes[p].type === 'group') ? p : 'root';
    }
    // break cycles: in each cycle the group with the smallest id goes to the sheet, so every client cuts it the
    // same way whatever order its nodes come in (review C-8). state: 1 = on the path being walked, 2 = done
    var state = {};
    for (var a = 0; a < ids.length; a++) {
      var path = [], cur = ids[a];
      while (cur !== 'root' && !state[cur]) { state[cur] = 1; path.push(cur); cur = eff[cur]; }
      if (cur !== 'root' && state[cur] === 1) eff[path.slice(path.indexOf(cur)).sort()[0]] = 'root';
      for (var b = 0; b < path.length; b++) state[path[b]] = 2;
    }
    return eff;
  },

  // Derives the geometry of the whole tree into the plain mirror `nodes` (x/y/w/h) and returns
  // the group rect cache. Stored values move to sx/sy (every node) and sw/sh (groups).
  //  - free group (default): outline = children's bounds + padding + title strip (auto-fit)
  //  - radial / tree / grid group (stage 4): the children's positions are DERIVED by
  //    VT.Layout from the group's lines; the outline top-left is the group's own stored x/y
  //    (the anchor, so dragging the group moves the whole thing). A child group is one box
  //    in its parent's layout: its subtree is translated to the slot.
  // `edges` = the doc's lines (only lines between two direct children matter for a layout).
  layout: function (nodes, excluded, cache, edges) {
    var G = VT.Groups, eff = G.parents(nodes), kids = {}, id;
    var ids = Object.keys(nodes).sort();
    for (var ii = 0; ii < ids.length; ii++) {
      id = ids[ii];
      nodes[id].parent = eff[id];
      (kids[eff[id]] || (kids[eff[id]] = [])).push(id);
      nodes[id].sx = nodes[id].x; nodes[id].sy = nodes[id].y; // stored position
    }
    var rects = {}, pos = {}, role = {}, out = {};
    var pairs = [];
    for (var eid in (edges || {})) {
      var e = edges[eid];
      if (e && e.from && e.to) pairs.push([VT.Table.baseId(e.from.nodeId), VT.Table.baseId(e.to.nodeId)]);
    }
    function translate(gid, dx, dy) {
      var ks = kids[gid] || [];
      for (var i = 0; i < ks.length; i++) {
        var c = ks[i];
        if (nodes[c].type === 'group') {
          translate(c, dx, dy);
          rects[c] = { x: rects[c].x + dx, y: rects[c].y + dy, w: rects[c].w, h: rects[c].h };
        } else {
          pos[c] = { x: pos[c].x + dx, y: pos[c].y + dy };
        }
      }
    }
    function layoutSpec(n) {
      var l = n.layout, a = l && l.active;
      if (a === 'radial') return { kind: 'radial', centerNodeId: l.radial && l.radial.centerNodeId };
      if (a === 'tree') return { kind: 'tree', rootNodeId: l.tree && l.tree.rootNodeId, direction: (l.tree && l.tree.direction) === 'down' ? 'down' : 'right' };
      if (a === 'grid') return { kind: 'grid', cols: l.grid && l.grid.cols };
      return null;
    }
    function rectOf(nid) {
      var n = nodes[nid];
      if (n.type !== 'group') { pos[nid] = { x: n.sx, y: n.sy }; return { x: n.sx, y: n.sy, w: n.w, h: n.h }; }
      if (rects[nid]) return rects[nid];
      var ks = kids[nid] || [], i;
      // a manual-size frame: the outline is the stored rectangle whatever is inside
      var fixedRect = n.fixed ? { x: +n.sx || 0, y: +n.sy || 0, w: n.w > 0 ? +n.w : 120, h: n.h > 0 ? +n.h : 80 } : null;
      var own = VT.Kinds.get(n).arrange, spec = own ? null : layoutSpec(n);
      if (own && ks.length) { // a derived group places its members itself (groupkinds.js); its own x / y is the point (ax, ay) of the arrangement
        var boxes = ks.map(function (k) { var b = rectOf(k); return { id: k, x: b.x, y: b.y, w: b.w, h: b.h }; });
        var made = own(nodes, nid, boxes), gx = (+n.sx || 0) - made.ax, gy = (+n.sy || 0) - made.ay;
        boxes.forEach(function (b) {
          var at = made.pos[b.id];
          if (!at || (excluded && excluded[b.id] && !excluded[nid])) return; // dragged by this client: follows the pointer
          if (nodes[b.id].type === 'group') {
            translate(b.id, gx + at.x - b.x, gy + at.y - b.y);
            rects[b.id] = { x: gx + at.x, y: gy + at.y, w: b.w, h: b.h };
          } else pos[b.id] = { x: gx + at.x, y: gy + at.y };
        });
        rects[nid] = { x: gx - G.PAD, y: gy - G.PAD - G.TITLE_H, w: made.w + G.PAD * 2, h: made.h + G.PAD * 2 + G.TITLE_H };
        return rects[nid];
      }
      if (spec && ks.length) {
        var items = [], natural = {};
        for (i = 0; i < ks.length; i++) {
          var r0 = rectOf(ks[i]);
          natural[ks[i]] = r0;
          items.push({ id: ks[i], w: r0.w, h: r0.h, x: r0.x, y: r0.y });
        }
        var res = VT.Layout.compute(spec, items, pairs);
        var ox = typeof n.sx === 'number' ? n.sx : 0, oy = typeof n.sy === 'number' ? n.sy : 0;
        for (i = 0; i < ks.length; i++) {
          var k = ks[i], p = res.pos[k];
          // a child this client drags out of the (not moving) group follows the pointer
          if (excluded && excluded[k] && !excluded[nid]) continue;
          var ax = ox + G.PAD + p.x, ay = oy + G.PAD + G.TITLE_H + p.y;
          if (nodes[k].type === 'group') {
            translate(k, ax - natural[k].x, ay - natural[k].y);
            rects[k] = { x: ax, y: ay, w: natural[k].w, h: natural[k].h };
          } else {
            pos[k] = { x: ax, y: ay };
          }
        }
        for (var rid in res.role) role[rid] = res.role[rid];
        rects[nid] = fixedRect || { x: ox, y: oy, w: res.w + G.PAD * 2, h: res.h + G.PAD * 2 + G.TITLE_H };
        return rects[nid];
      }
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, any = false, out1 = false;
      for (i = 0; i < ks.length; i++) {
        // a child being dragged out of this group (the group itself stays) does not count
        if (excluded && excluded[ks[i]] && !excluded[nid]) { out1 = true; rectOf(ks[i]); continue; }
        var r = rectOf(ks[i]);
        any = true;
        minX = Math.min(minX, r.x); minY = Math.min(minY, r.y);
        maxX = Math.max(maxX, r.x + r.w); maxY = Math.max(maxY, r.y + r.h);
      }
      if (fixedRect) { rects[nid] = fixedRect; return fixedRect; }
      var res2;
      if (any) {
        res2 = { x: minX - G.PAD, y: minY - G.PAD - G.TITLE_H, w: maxX - minX + G.PAD * 2, h: maxY - minY + G.PAD * 2 + G.TITLE_H };
      }
      if (out1 && cache[nid]) {
        // something inside is being dragged by this client: the outline stays where it was
        // when the drag started (dropping inside it = stays, outside = leaves the group)
        var f = cache[nid];
        if (res2) {
          var x0 = Math.min(f.x, res2.x), y0 = Math.min(f.y, res2.y);
          res2 = { x: x0, y: y0, w: Math.max(f.x + f.w, res2.x + res2.w) - x0, h: Math.max(f.y + f.h, res2.y + res2.h) - y0 };
        } else res2 = f;
      } else if (res2) {
        // fitted to the children
      } else if (cache[nid]) {
        res2 = cache[nid];
      } else {
        res2 = { x: n.x || 0, y: n.y || 0, w: n.w || 120, h: n.h || 80 };
      }
      rects[nid] = res2;
      return res2;
    }
    // everything hangs off the sheet root (always free): plain boxes keep their position
    var rk = kids.root || [];
    for (var ri = 0; ri < rk.length; ri++) rectOf(rk[ri]);
    for (var ai = 0; ai < ids.length; ai++) if (nodes[ids[ai]].type === 'group') rectOf(ids[ai]);
    for (var bi = 0; bi < ids.length; bi++) {
      id = ids[bi];
      var nd = nodes[id], d = 0, c = eff[id];
      while (c !== 'root' && d < 64) { if (nodes[c].hidden && !nd.hidden) nd.hidden = nodes[c].hidden; d++; c = eff[c]; } // in a folded group: folded too
      nd.depth = d;
      if (nd.type === 'group') {
        var r1 = rects[id];
        nd.sw = nd.w; nd.sh = nd.h;
        nd.x = r1.x; nd.y = r1.y; nd.w = r1.w; nd.h = r1.h;
        nd.layoutActive = (nd.layout && nd.layout.active) || 'free';
        nd.layoutName = VT.Layout.nameOf(nd.layout);
        var dk = VT.Kinds.get(nd);
        if (dk.arrange) { nd.layoutActive = dk.name; nd.layoutName = dk.arrangeName ? dk.arrangeName(nd) : dk.label; }
        if (role[id]) nd.layoutRole = role[id]; // a group can be the center / root of its parent's layout
        out[id] = r1;
      } else {
        if (pos[id]) { nd.x = pos[id].x; nd.y = pos[id].y; }
        if (role[id]) nd.layoutRole = role[id];
      }
    }
    return out;
  },

  // A group whose children are placed by a layout rule (not free).
  isLive: function (g) { return !!(g && g.type === 'group' && ((g.layout && g.layout.active && g.layout.active !== 'free') || VT.Kinds.get(g).arrange)); },

  childrenOf: function (nodes, gid) {
    var r = [];
    for (var id in nodes) if (nodes[id].parent === gid) r.push(id);
    return r;
  },

  descendants: function (nodes, gid) {
    var r = [], stack = [gid];
    while (stack.length) {
      var p = stack.pop();
      for (var id in nodes) if (nodes[id].parent === p) { r.push(id); stack.push(id); }
    }
    return r;
  },

  ancestors: function (nodes, id) {
    var r = [], n = nodes[id], guard = 0;
    while (n && n.parent && n.parent !== 'root' && guard++ < 64) { r.push(n.parent); n = nodes[n.parent]; }
    return r;
  },

  contains: function (r, p) { return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h; }
};

VT.installGroups = function (app) {
  var G = VT.Groups;
  function nodes() { return app.model.doc.nodes; }
  // select exactly these nodes (app.sel: ui.selection = {nodes: {id: true}, edges: {id: true}})
  function sel(ids) {
    app.sel.clear();
    ids.forEach(function (i) { if (nodes()[i]) app.sel.add('node', i); });
  }
  app.selectNodes = sel;

  app.selectedNodeIds = function () {
    return app.sel.nodeIds().filter(function (i) { return nodes()[i]; });
  };

  // A node can't be moved while someone else moves it, one of its groups, or (for a group)
  // anything inside it. Text editing only checks the node itself (and its avatars).
  app.movableByMe = function (id) {
    if (app.deniedByLock(id)) return false;
    var N = nodes(), anc = G.ancestors(N, id), i, l;
    for (i = 0; i < anc.length; i++) {
      l = app.presence.lockedByOther(anc[i]);
      if (l && l.kind === 'move') { app.toast(l.name + ' さんがグループを動かしています'); return false; }
    }
    if (N[id] && N[id].type === 'group') {
      var ds = G.descendants(N, id);
      for (i = 0; i < ds.length; i++) {
        l = app.presence.lockedByOther(ds[i]);
        if (l && l.kind === 'move') { app.toast(l.name + ' さんが中の箱を動かしています'); return false; }
      }
    }
    return true;
  };

  // Innermost group whose outline contains world point p, skipping `skip` ids. 'root' if none.
  // Among groups of the same depth (overlapping manual frames) the one drawn on top wins (render order: depth, id).
  // `mover` (the node being dropped): a manual-size frame never joins a frame that is not bigger than itself
  // (dragging a big frame over a small one must not turn it inside out).
  app.groupAt = function (p, skip, mover) {
    var N = nodes(), best = 'root', bestDepth = -1;
    for (var id in N) {
      var n = N[id];
      if (n.type !== 'group' || n.hidden || (skip && skip[id])) continue;
      if (mover && mover.type === 'group' && (mover.fixed || n.fixed) && n.w * n.h <= mover.w * mover.h) continue;
      if (!G.contains(n, p)) continue;
      if (n.depth > bestDepth || (n.depth === bestDepth && id > best)) { best = id; bestDepth = n.depth; }
    }
    return best;
  };

  // Ops that remove the groups left with no children once the `leaving` nodes have left
  // their current parents (removed or moved elsewhere), recursively upward.
  function pruneOps(leaving, keep) { // keep: {groupId: true} never removed (drop targets)
    var N = nodes(), ops = [], gone = {}, check = {};
    leaving.forEach(function (id) { gone[id] = true; if (N[id]) check[N[id].parent] = true; });
    var changed = true;
    while (changed) {
      changed = false;
      for (var g in check) {
        if (g === 'root' || (keep && keep[g]) || gone[g] || !N[g] || N[g].fixed) continue; // a manual-size frame stays even when empty
        var left = G.childrenOf(N, g).filter(function (c) { return !gone[c]; });
        if (left.length === 0) {
          gone[g] = true;
          ops.push({ type: 'removeNode', id: g });
          check[N[g].parent] = true;
          changed = true;
        }
      }
    }
    return ops;
  }

  app.pruneOps = pruneOps;

  // Move nodes to new parents (moves: [{id, target}]); groups emptied by it disappear.
  // Returns true if anything changed.
  app.reparentEach = function (moves) {
    var N = nodes(), ops = [], moving = [], keep = {};
    moves.forEach(function (m) {
      var id = m.id, target = m.target;
      if (!N[id] || N[id].parent === target) return;
      if (id === target || G.descendants(N, id).indexOf(target) >= 0) return; // no cycles
      ops.push({ type: 'updateNode', id: id, patch: { parentId: target } });
      moving.push(id);
      keep[target] = true;
    });
    if (!ops.length) return false;
    // a group whose children all moved away is now empty (but never a drop target)
    ops = ops.concat(pruneOps(moving, keep));
    app.model.apply({ type: 'batch', ops: ops });
    return true;
  };
  app.reparent = function (ids, target) {
    return app.reparentEach(ids.map(function (id) { return { id: id, target: target }; }));
  };

  // Ctrl+G: put the selected nodes in a new group (inside their deepest common group).
  app.groupSelection = function () {
    var N = nodes(), ids = app.selectedNodeIds();
    // a selected node inside another selected group goes along with that group
    ids = ids.filter(function (id) { return !G.ancestors(N, id).some(function (a) { return ids.indexOf(a) >= 0; }); });
    if (!ids.length) { app.toast('囲む箱を選んでください（Shift+クリックで複数）'); return null; }
    var no = app.groupKinds && app.groupKinds.noGroup(ids);
    if (no) { app.toast(no); return null; }
    for (var i = 0; i < ids.length; i++) if (!app.movableByMe(ids[i])) return null;
    var chains = ids.map(function (id) { return G.ancestors(N, id); });
    var common = 'root';
    var first = chains[0];
    for (var a = 0; a < first.length; a++) {
      if (chains.every(function (c) { return c.indexOf(first[a]) >= 0; })) { common = first[a]; break; }
    }
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    ids.forEach(function (id) {
      var n = N[id];
      minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + n.w); maxY = Math.max(maxY, n.y + n.h);
    });
    var gid = VT.newId('g'), cid = VT.newId('c');
    var ops = [
      { type: 'addContent', content: { id: cid, text: VT.DEFAULT_TEXT } },
      { type: 'addNode', node: { id: gid, type: 'group', parentId: common, contentId: cid,
        x: minX - G.PAD, y: minY - G.PAD - G.TITLE_H, w: maxX - minX + G.PAD * 2, h: maxY - minY + G.PAD * 2 + G.TITLE_H } }
    ];
    ids.forEach(function (id) { ops.push({ type: 'updateNode', id: id, patch: { parentId: gid } }); });
    // a group whose boxes all went into the new one is now empty: it goes in the same step (review A-4)
    var keep = {}; keep[common] = true;
    ops = ops.concat(pruneOps(ids, keep));
    app.model.apply({ type: 'batch', ops: ops });
    sel([gid]);
    app.requestRender();
    return gid;
  };

  // Ctrl+Shift+G: dissolve the selected groups; their children go to the group's parent.
  // A kind may take its own groups apart its own way first (ungroupOwn, imagegroup.js: an image group turns back into a
  // picture); the other selected groups then dissolve as usual.
  app.ungroupSelection = function () {
    var N0 = nodes(), ids = app.selectedNodeIds(), own = ids.filter(function (id) {
      var k = N0[id] && VT.Kinds.get(N0[id]);
      return !!(k && k.ungroupOwn && k.ungroupOwn(app, N0[id]));
    });
    if (own.length) {
      var others = ids.filter(function (id) { return own.indexOf(id) < 0 && N0[id].type === 'group'; });
      if (!others.length) return;
      app.sel.clear(); others.forEach(function (id) { app.sel.add('node', id); });
    }
    dissolveSelected();
  };
  function dissolveSelected() {
    var N = nodes(), groups = app.selectedNodeIds().filter(function (id) { return N[id].type === 'group'; });
    if (!groups.length) { app.toast('解くグループを選んでください'); return; }
    for (var i = 0; i < groups.length; i++) if (!app.movableByMe(groups[i])) return;
    var ops = [], freed = [], dissolved = {}, keep = {};
    groups.forEach(function (g) { dissolved[g] = true; });
    // nested groups dissolved together: a child goes to the first ancestor that stays (review A-5)
    function stays(g) {
      var p = N[g].parent, guard = 0;
      while (p && p !== 'root' && dissolved[p] && guard++ < 64) p = N[p] ? N[p].parent : 'root';
      return p || 'root';
    }
    groups.forEach(function (g) {
      var target = stays(g);
      G.childrenOf(N, g).forEach(function (c) {
        if (dissolved[c]) return; // dissolved itself: its own children are moved by its own turn
        ops.push({ type: 'updateNode', id: c, patch: { parentId: target } });
        freed.push(c);
        keep[target] = true;
      });
    });
    groups.forEach(function (g) { ops.push({ type: 'removeNode', id: g }); });
    // a group left with nothing in it (it held only dissolved, empty frames) goes in the same step
    ops = ops.concat(pruneOps(groups, keep));
    app.model.apply({ type: 'batch', ops: ops });
    sel(freed);
    app.requestRender();
  };

  // Delete: selected lines and boxes; a group goes with everything inside it; groups left
  // empty disappear. Anything someone else holds (a box, a cell of a table, anything inside a group:
  // presence.holderOf) stays. One transaction = one Ctrl+Z restores all.
  // Returns {removed, kept, who}: how many of the selected boxes / lines went, how many stayed, and the
  // lock of the first one that stayed (null when none).
  app.deleteSelection = function () {
    var N = nodes(), ids = app.selectedNodeIds(), eids = app.sel.edgeIds(), gone = {}, order = [], who = null;
    var removed = 0, kept = 0, plan = app.groupKinds ? app.groupKinds.removal(ids) : { ids: ids }; // a derived group may take more along (a topic's branch) or keep one
    ids = plan.ids;
    if (plan.why) app.toast(plan.why);
    ids.forEach(function (id) {
      var held = app.presence.holderOf(id, { inside: true });
      if (held) { who = who || held; kept++; return; }
      removed++;
      var all = N[id].type === 'group' ? G.descendants(N, id).concat([id]) : [id];
      all.forEach(function (x) { if (!gone[x]) { gone[x] = true; order.push(x); } });
    });
    var ops = [];
    eids.forEach(function (id) {
      var held = app.presence.holderOf(id); // label being edited: keep it
      if (held) { who = who || held; kept++; return; }
      removed++;
      ops.push({ type: 'removeEdge', id: id });
    });
    ops = ops.concat(order.map(function (id) { return { type: 'removeNode', id: id }; })); // also removes their lines
    ops = ops.concat(pruneOps(order));
    if (ops.length) app.model.apply({ type: 'batch', ops: ops });
    app.sel.clear();
    if (plan.next && nodes()[plan.next]) app.sel.only('node', plan.next);
    app.requestRender();
    return { removed: removed, kept: kept, who: who };
  };

  // ---------- avatars ----------
  app.avatarsOf = function (id) {
    var N = nodes(), n = N[id];
    if (!n) return [];
    var r = [];
    for (var k in N) if (N[k].contentId === n.contentId && VT.Kinds.can(N[k], 'avatar')) r.push(k);
    r.sort();
    return r;
  };

  // A new avatar of node `id` (same content), offset by dx/dy, in parent `parentId`.
  app.makeAvatar = function (id, dx, dy, parentId) {
    var n = nodes()[id];
    if (!n || !VT.Kinds.can(n, 'avatar')) return null; // no avatars of groups / tables (3.3): kind flag `avatar`
    var nid = VT.newId('n');
    var node = { id: nid, type: n.type, parentId: parentId || n.parent || 'root', contentId: n.contentId, x: n.x + dx, y: n.y + dy, w: n.w, h: n.h };
    if (n.fixed) node.fixed = true; // a memo / box of manual size: its avatar has the same size and wraps the same
    if (node.parentId === n.parent && app.groupKinds) Object.assign(node, app.groupKinds.twin(id)); // its place in a derived group
    app.model.apply({ type: 'addNode', node: node });
    return nid;
  };

  // Ctrl+D: an avatar of each selected box, a little to the lower right.
  app.avatarSelection = function () {
    var ids = app.selectedNodeIds().filter(function (id) { return VT.Kinds.can(nodes()[id], 'avatar'); });
    if (!ids.length) { app.toast('化身にする箱を選んでください'); return; }
    var made = ids.map(function (id) { return app.makeAvatar(id, 30, 30); });
    sel(made);
    app.requestRender();
  };

  // Ctrl+Shift+D: the selected avatars get their own copy of the content.
  app.unlinkSelection = function () {
    var N = nodes(), ops = [];
    var ids = app.selectedNodeIds().filter(function (id) { return VT.Kinds.can(N[id], 'avatar') && app.avatarsOf(id).length > 1; });
    if (!ids.length) { app.toast('化身を選んでください'); return; }
    for (var i = 0; i < ids.length; i++) if (app.deniedByLock(ids[i])) return;
    ids.forEach(function (id) {
      var cid = VT.newId('c');
      // a full copy of the content (text, or an attachment's hash/name/...)
      ops.push({ type: 'addContent', content: Object.assign({}, app.model.doc.contents[app.model.node(id).contentId], { id: cid }) });
      ops.push({ type: 'updateNode', id: id, patch: { contentId: cid } });
    });
    app.model.apply({ type: 'batch', ops: ops });
    app.toast('化身を解きました');
    app.requestRender();
  };

  // Clicking the avatar mark: select the next avatar and bring it to the middle of the view.
  app.jumpToNode = function (id) {
    var n = nodes()[id], c = app.camera, r = app.svg.getBoundingClientRect();
    if (!n) return;
    c.x = r.width / 2 - (n.x + n.w / 2) * c.k;
    c.y = r.height / 2 - (n.y + n.h / 2) * c.k;
    sel([id]);
    app.saveCamera();
    app.requestRender();
  };
  app.jumpToNextAvatar = function (id) {
    var list = app.avatarsOf(id);
    if (list.length < 2) return;
    app.jumpToNode(list[(list.indexOf(id) + 1) % list.length]);
  };

  // ---------- dragging (called by VT.Interaction) ----------
  // Start of a move of the boxes/groups `ids` (a group brings everything inside it):
  // remember where everything was (a group's own stored x/y too), and exclude it all from
  // the auto-fit, so the outline of a group it is leaving stays put while dragging.
  app.beginMove = function (ids) {
    var N = nodes(), seen = {}, moving = [], starts = {}, restore = {};
    ids.forEach(function (id) {
      if (!N[id]) return;
      var all = [id].concat(N[id].type === 'group' ? G.descendants(N, id) : []);
      all.forEach(function (m) { if (!seen[m]) { seen[m] = true; moving.push(m); } });
    });
    // top = moved nodes whose group is not moving with them (these may change group on drop)
    var top = moving.filter(function (m) { return !seen[N[m].parent]; });
    moving.forEach(function (m) {
      var o = N[m];
      starts[m] = { x: o.sx, y: o.sy }; // the stored position (for a group: its anchor)
      // a box of a radial/tree/grid group follows the pointer from where it is DRAWN; if it
      // is dropped back into the same group its stored (free) position is put back
      if (o.type !== 'group' && !seen[o.parent] && VT.Groups.isLive(N[o.parent])) {
        starts[m] = { x: o.x, y: o.y };
        restore[m] = { x: o.sx, y: o.sy };
      }
    });
    // the exclusion from the layouts starts with the first movement (dragStarted), not on the press:
    // a click on a box of a grid / mind-map group must not draw it at its stored position (review A-9)
    return { moving: moving, top: top, starts: starts, skip: seen, restore: restore };
  };

  // The pointer really moved: from now on what moves is left out of the auto-fit and the layouts.
  app.dragStarted = function (mv) {
    app.model.excluded = mv.skip;
    app.model.relayout();
  };

  // Move everything by (dx, dy) from where it started (one transaction).
  app.moveBy = function (mv, dx, dy) {
    var ops = mv.moving.map(function (m) {
      var s = mv.starts[m];
      return { type: 'updateNode', id: m, patch: { x: s.x + dx, y: s.y + dy } };
    });
    app.model.apply({ type: 'batch', ops: ops });
  };

  function centerOf(n) { return { x: n.x + n.w / 2, y: n.y + n.h / 2 }; }

  // The group a drop would put node `id` in: the innermost one under its center.
  app.dropTarget = function (mv, id) {
    var n = nodes()[id];
    return n ? app.groupAt(centerOf(n), mv.skip, n) : 'root';
  };

  // End of a move: each moved box/group goes into the group its center was dropped in
  // (dropped outside its group = leaves it; onto another group = joins it).
  app.endMove = function (mv) {
    var N = nodes();
    var moves = mv.top.filter(function (id) { return N[id]; })
      .map(function (id) { return { id: id, target: app.dropTarget(mv, id) }; });
    // boxes of a radial/tree/grid group dropped back into the same group do not move: their
    // stored free position is put back (positions there are derived, spec stage 4)
    var back = [];
    moves.forEach(function (m) {
      if (mv.restore && mv.restore[m.id] && N[m.id].parent === m.target) {
        back.push({ type: 'updateNode', id: m.id, patch: { x: mv.restore[m.id].x, y: mv.restore[m.id].y } });
      }
    });
    app.model.excluded = null;
    app.ui.dropGroupId = null;
    if (app.groupKinds && app.groupKinds.dropped(mv)) { app.model.relayout(); app.requestRender(); return; } // into / out of a derived group (groupkinds.js)
    if (back.length) app.model.apply({ type: 'batch', ops: back });
    var changed = app.reparentEach(moves);
    if (!changed) app.model.relayout();
    app.requestRender();
  };

  // A move that ended without moving (or was cancelled): just stop excluding.
  app.abortMove = function () {
    app.ui.gkDrag = null;
    app.model.excluded = null;
    app.ui.dropGroupId = null;
    app.model.relayout();
  };
};

// A manual-size frame (frames.js) can be shrunk to a small label-sized box, not only to the 60 x 36 of a text box.
VT.Kinds.extend('group', { minSize: function () { return { w: 60, h: 40 }; } });
