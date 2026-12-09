// Groups (囲み, spec 2.1) and avatars (化身, spec 3.3) — stage 3.
//
// Groups: a node {type:'group', parentId, contentId (= title)}. Children point at it with
// parentId and keep absolute coordinates. The outline is derived (auto-fit: children's
// bounds + padding + a title strip) in Model.rebuild() via VT.Groups.layout(). The sheet
// root ('root') is the implicit root group. A group left with no children is removed in the
// same transaction (drag-out, delete, ungroup).
// Avatars: nodes sharing one contentId. Text edits go to the shared content, so every
// avatar changes; each avatar keeps its own position, parent and edges.
var VT = window.VT || (window.VT = {});

VT.Groups = {
  PAD: 16,
  TITLE_H: 24,

  // Effective parent of every node ('root' when the parent is missing, not a group, or
  // would make a cycle — concurrent reparenting can produce one).
  parents: function (nodes) {
    var eff = {};
    for (var id in nodes) {
      var p = nodes[id].parentId;
      eff[id] = (p && p !== id && nodes[p] && nodes[p].type === 'group') ? p : 'root';
    }
    // break cycles: walk up; a node that reaches itself is moved to root
    for (var s in nodes) {
      var seen = {}, cur = s;
      while (cur !== 'root') {
        if (seen[cur]) { eff[cur] = 'root'; break; }
        seen[cur] = true;
        cur = eff[cur];
      }
    }
    return eff;
  },

  // Writes the derived outline of each group into nodes[id].{x,y,w,h} (the stored values
  // move to sx/sy/sw/sh) plus depth and the effective parent. Returns the new rect cache.
  layout: function (nodes, excluded, cache) {
    var G = VT.Groups, eff = G.parents(nodes), kids = {}, id;
    for (id in nodes) {
      nodes[id].parent = eff[id];
      (kids[eff[id]] || (kids[eff[id]] = [])).push(id);
    }
    var rects = {}, out = {};
    function rectOf(nid) {
      var n = nodes[nid];
      if (n.type !== 'group') return { x: n.x, y: n.y, w: n.w, h: n.h };
      if (rects[nid]) return rects[nid];
      var ks = kids[nid] || [], minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, any = false, out1 = false;
      for (var i = 0; i < ks.length; i++) {
        if (excluded && excluded[ks[i]]) { out1 = true; continue; }
        var r = rectOf(ks[i]);
        any = true;
        minX = Math.min(minX, r.x); minY = Math.min(minY, r.y);
        maxX = Math.max(maxX, r.x + r.w); maxY = Math.max(maxY, r.y + r.h);
      }
      var res;
      if (any) {
        res = { x: minX - G.PAD, y: minY - G.PAD - G.TITLE_H, w: maxX - minX + G.PAD * 2, h: maxY - minY + G.PAD * 2 + G.TITLE_H };
      }
      if (out1 && cache[nid]) {
        // something inside is being dragged by this client: the outline stays where it was
        // when the drag started (dropping inside it = stays, outside = leaves the group)
        var f = cache[nid];
        if (res) {
          var x0 = Math.min(f.x, res.x), y0 = Math.min(f.y, res.y);
          res = { x: x0, y: y0, w: Math.max(f.x + f.w, res.x + res.w) - x0, h: Math.max(f.y + f.h, res.y + res.h) - y0 };
        } else res = f;
      } else if (res) {
        // fitted to the children
      } else if (cache[nid]) {
        res = cache[nid];
      } else {
        res = { x: n.x || 0, y: n.y || 0, w: n.w || 120, h: n.h || 80 };
      }
      rects[nid] = res;
      return res;
    }
    for (id in nodes) {
      var n = nodes[id];
      var d = 0, c = eff[id];
      while (c !== 'root' && d < 64) { d++; c = eff[c]; }
      n.depth = d;
      if (n.type !== 'group') continue;
      var r = rectOf(id);
      n.sx = n.x; n.sy = n.y; n.sw = n.w; n.sh = n.h;
      n.x = r.x; n.y = r.y; n.w = r.w; n.h = r.h;
      out[id] = r;
    }
    return out;
  },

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

// Selection helpers. ui.selection is {kind:'node', id, ids?} (ids = multi-selection) or
// {kind:'edge', id} or null.
VT.selectedIds = function (ui) {
  var s = ui.selection;
  if (!s) return [];
  if (s.kind === 'node') return s.ids && s.ids.length ? s.ids.slice() : [s.id];
  if (s.kind === 'nodes') return (s.ids || []).slice();
  return [];
};
VT.isSelected = function (ui, id) { return VT.selectedIds(ui).indexOf(id) >= 0; };

VT.installGroups = function (app) {
  var G = VT.Groups;
  function nodes() { return app.model.doc.nodes; }
  function sel(ids) {
    ids = ids.filter(function (i) { return nodes()[i]; });
    app.ui.selection = ids.length ? { kind: 'node', id: ids[ids.length - 1], ids: ids } : null;
  }

  app.selectedNodeIds = function () {
    return VT.selectedIds(app.ui).filter(function (i) { return nodes()[i]; });
  };

  // Shift+click: add/remove a node to/from the selection.
  app.toggleSelect = function (id) {
    var ids = app.selectedNodeIds(), k = ids.indexOf(id);
    if (k >= 0) ids.splice(k, 1); else ids.push(id);
    sel(ids);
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
  app.groupAt = function (p, skip) {
    var N = nodes(), best = 'root', bestDepth = -1;
    for (var id in N) {
      var n = N[id];
      if (n.type !== 'group' || (skip && skip[id])) continue;
      if (G.contains(n, p) && n.depth > bestDepth) { best = id; bestDepth = n.depth; }
    }
    return best;
  };

  // Ops that remove the groups left with no children once the `leaving` nodes have left
  // their current parents (removed or moved elsewhere), recursively upward.
  function pruneOps(leaving, keep) {
    var N = nodes(), ops = [], gone = {}, check = {};
    leaving.forEach(function (id) { gone[id] = true; if (N[id]) check[N[id].parent] = true; });
    var changed = true;
    while (changed) {
      changed = false;
      for (var g in check) {
        if (g === 'root' || g === keep || gone[g] || !N[g]) continue;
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

  // Move nodes to a new parent; groups emptied by it disappear. Returns true if changed.
  app.reparent = function (ids, target) {
    var N = nodes(), ops = [], moving = {};
    ids.forEach(function (id) {
      if (!N[id] || N[id].parent === target) return;
      if (id === target || G.descendants(N, id).indexOf(target) >= 0) return; // no cycles
      ops.push({ type: 'updateNode', id: id, patch: { parentId: target } });
      moving[id] = true;
    });
    if (!ops.length) return false;
    // a group whose children all moved away is now empty (but never the drop target itself)
    ops = ops.concat(pruneOps(Object.keys(moving), target));
    app.model.apply({ type: 'batch', ops: ops });
    return true;
  };

  // Ctrl+G: put the selected nodes in a new group (inside their deepest common group).
  app.groupSelection = function () {
    var N = nodes(), ids = app.selectedNodeIds();
    // a selected node inside another selected group goes along with that group
    ids = ids.filter(function (id) { return !G.ancestors(N, id).some(function (a) { return ids.indexOf(a) >= 0; }); });
    if (!ids.length) { app.toast('囲む箱を選んでください（Shift+クリックで複数）'); return null; }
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
      { type: 'addContent', content: { id: cid, text: 'グループ' } },
      { type: 'addNode', node: { id: gid, type: 'group', parentId: common, contentId: cid,
        x: minX - G.PAD, y: minY - G.PAD - G.TITLE_H, w: maxX - minX + G.PAD * 2, h: maxY - minY + G.PAD * 2 + G.TITLE_H } }
    ];
    ids.forEach(function (id) { ops.push({ type: 'updateNode', id: id, patch: { parentId: gid } }); });
    app.model.apply({ type: 'batch', ops: ops });
    sel([gid]);
    app.requestRender();
    return gid;
  };

  // Ctrl+Shift+G: dissolve the selected groups; their children go to the group's parent.
  app.ungroupSelection = function () {
    var N = nodes(), groups = app.selectedNodeIds().filter(function (id) { return N[id].type === 'group'; });
    if (!groups.length) { app.toast('解くグループを選んでください'); return; }
    for (var i = 0; i < groups.length; i++) if (!app.movableByMe(groups[i])) return;
    var ops = [], freed = [];
    groups.forEach(function (g) {
      G.childrenOf(N, g).forEach(function (c) {
        ops.push({ type: 'updateNode', id: c, patch: { parentId: N[g].parent } });
        freed.push(c);
      });
      ops.push({ type: 'removeNode', id: g });
    });
    app.model.apply({ type: 'batch', ops: ops });
    sel(freed);
    app.requestRender();
  };

  // Delete: a group goes with everything inside it; groups left empty disappear.
  app.deleteSelection = function () {
    var N = nodes(), ids = app.selectedNodeIds(), gone = {}, order = [];
    for (var i = 0; i < ids.length; i++) if (!app.movableByMe(ids[i])) return false;
    ids.forEach(function (id) {
      var all = N[id].type === 'group' ? G.descendants(N, id).concat([id]) : [id];
      all.forEach(function (x) { if (!gone[x]) { gone[x] = true; order.push(x); } });
    });
    var ops = order.map(function (id) { return { type: 'removeNode', id: id }; });
    ops = ops.concat(pruneOps(order));
    app.model.apply({ type: 'batch', ops: ops });
    app.ui.selection = null;
    app.requestRender();
    return true;
  };

  // ---------- avatars ----------
  app.avatarsOf = function (id) {
    var N = nodes(), n = N[id];
    if (!n) return [];
    var r = [];
    for (var k in N) if (N[k].contentId === n.contentId && N[k].type !== 'group') r.push(k);
    r.sort();
    return r;
  };

  // A new avatar of node `id` (same content), offset by dx/dy, in parent `parentId`.
  app.makeAvatar = function (id, dx, dy, parentId) {
    var n = nodes()[id];
    if (!n || n.type === 'group') return null;
    var nid = VT.newId('n');
    app.model.apply({ type: 'addNode', node: { id: nid, type: n.type, parentId: parentId || n.parent || 'root',
      contentId: n.contentId, x: n.x + dx, y: n.y + dy, w: n.w, h: n.h } });
    return nid;
  };

  // Ctrl+D: an avatar of each selected box, a little to the lower right.
  app.avatarSelection = function () {
    var ids = app.selectedNodeIds().filter(function (id) { return nodes()[id].type !== 'group'; });
    if (!ids.length) { app.toast('化身にする箱を選んでください'); return; }
    var made = ids.map(function (id) { return app.makeAvatar(id, 30, 30); });
    sel(made);
    app.requestRender();
  };

  // Ctrl+Shift+D: the selected avatars get their own copy of the content.
  app.unlinkSelection = function () {
    var N = nodes(), ops = [];
    var ids = app.selectedNodeIds().filter(function (id) { return N[id].type !== 'group' && app.avatarsOf(id).length > 1; });
    if (!ids.length) { app.toast('化身を選んでください'); return; }
    for (var i = 0; i < ids.length; i++) if (app.deniedByLock(ids[i])) return;
    ids.forEach(function (id) {
      var cid = VT.newId('c');
      ops.push({ type: 'addContent', content: { id: cid, text: app.model.textOf(id) } });
      ops.push({ type: 'updateNode', id: id, patch: { contentId: cid } });
    });
    app.model.apply({ type: 'batch', ops: ops });
    app.toast('化身を解きました');
    app.requestRender();
  };

  // Clicking the avatar mark: select the next avatar and bring it to the middle of the view.
  app.jumpToNextAvatar = function (id) {
    var list = app.avatarsOf(id);
    if (list.length < 2) return;
    var next = list[(list.indexOf(id) + 1) % list.length];
    var n = nodes()[next], c = app.camera, r = app.svg.getBoundingClientRect();
    c.x = r.width / 2 - (n.x + n.w / 2) * c.k;
    c.y = r.height / 2 - (n.y + n.h / 2) * c.k;
    sel([next]);
    app.saveCamera();
    app.requestRender();
  };

  // ---------- dragging (called by VT.Interaction) ----------
  // Start: remember where everything that moves was; exclude it from the auto-fit so the
  // outline of the group it is leaving does not follow it.
  app.beginMove = function (id) {
    var N = nodes(), n = N[id], moving = [id];
    if (n.type === 'group') moving = moving.concat(G.descendants(N, id));
    var starts = {}, ex = {};
    moving.forEach(function (m) {
      var o = N[m];
      starts[m] = o.type === 'group' ? { x: o.sx, y: o.sy } : { x: o.x, y: o.y };
      ex[m] = true;
    });
    app.model.excluded = ex;
    app.model.relayout();
    return { moving: moving, starts: starts };
  };

  // Move a group and everything in it by (dx, dy) from where they started (one transaction).
  app.moveGroupBy = function (mv, dx, dy) {
    var ops = mv.moving.map(function (m) {
      var s = mv.starts[m];
      return { type: 'updateNode', id: m, patch: { x: s.x + dx, y: s.y + dy } };
    });
    app.model.apply({ type: 'batch', ops: ops });
  };

  // Where would a drop at world point p put node `id`?
  app.dropTarget = function (id, p) {
    var N = nodes(), skip = {};
    skip[id] = true;
    if (N[id] && N[id].type === 'group') G.descendants(N, id).forEach(function (d) { skip[d] = true; });
    return app.groupAt(p, skip);
  };

  // End of a move: drop into the group under the pointer (or out to the sheet).
  app.endMove = function (id, p) {
    var target = nodes()[id] ? app.dropTarget(id, p) : null;
    app.model.excluded = null;
    app.ui.dropGroupId = null;
    var changed = target && app.reparent([id], target);
    if (!changed) app.model.relayout();
    app.requestRender();
    return target;
  };
};
