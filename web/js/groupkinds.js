// Derived groups: a group with a behaviour of its own INSIDE it (a mind map; an org chart could be the next one).
//
// A derived group is an ordinary group in the sheet: type 'group' with `gkind: '<name>'`. So everything that works on a group
// (moving it, lines to it, locks, undo, saving, copying, frames around it) works on it unchanged, and a VThink that does not
// know the kind shows a plain group with the same boxes. What is special comes from its KIND, which inherits the kind 'group'
// (kinds.js: VT.Kinds.get(node) gives the derived kind for such a node):
//
//   VT.GroupKinds.define('orgchart', { label: '組織図', create: function (app, wp) {...}, arrange: function (N, gid, items) {...}, ... });
//
// The common code asks the kind at the places below and nowhere else; a new derived group is one new file (and its line in
// index.html). Each hook is optional; `c` = {app, gid, g (the group's node), N (all nodes), id (the one member it is about, or null), ids}.
//   label, tip, glyph(svg, el)  the palette button (no `create` = no button);   create(app, wp) puts one on the sheet
//   arrange(N, gid, items)      where the members go: {pos: {id: {x, y}}, w, h, ax, ay}. items [{id, w, h}]; (ax, ay) = the point of the
//                               arrangement that sits on the group's own stored x / y. It may also set on the mirror nodes:
//                               `face` {bg, bcolor, bwidth, rx, tcolor ...} (the look of a member that has none of its own) and
//                               `hidden` = the id of the member it is folded into (not drawn; lines to it end on that one)
//   arrangeName(g)              the word in the title tag
//   draw(view, layer, c, ui, cam)    decoration in world coordinates under the members (branches ...), on every draw. `data-members` = the ids of the
//                               members an element belongs to: it is in the picture of a copy that has all of them
//   key(c, e) -> handled        a key while one or more members (c.ids) are selected
//   editKey(c, e, editor) -> handled   a key while member c.id is being typed into (never during an IME conversion)
//   editKeys                    what the menu of a member shows as the keys that edit it (none: 'Enter / F2')
//   ctrlPick                    true: Ctrl+click adds a member to the selection, as Shift+click does everywhere
//   typeToEdit                  true: typing on a selected member replaces its text (also with the IME)
//   bar(c) -> [{key, label, title, on, act}]    buttons over the title while the group or a member is selected
//   press(c, act, e)            a press on one of its own marks: an element of class 'gk-act' with data-act and data-node-id (member c.id)
//   newLine(c)                  attributes of a line drawn between two members
//   grab(c, ids) -> {ids, why}  members `ids` are about to be dragged: what really moves (more members, or [c.gid] = the whole group; none + why = not now)
//   over(c, ids, wp) -> plan | null    something is dragged with the pointer at wp in the group: where it would go (kept in ui.gkDrag.plan for `draw`)
//   drop(c, ids, plan) -> ops   it is let go there (ids: members, or boxes from elsewhere that are to become members)
//   leave(c, ids, target) -> ops       members let go outside: they go to the group `target`, or 'root'
//   add(c, made, wp, from) -> ops      a box {content, node} about to be made at wp in the group, maybe pulled out of member `from`: may change `made`
//   pasteText(c, text) -> handled      plain text pasted while member c.id is selected
//   branch(c, ids) -> ids       what is copied when members `ids` are;   copyText(c, ids) -> the text of it for other programs
//   twin(c) -> fields           for the node of a new avatar of member c.id, made in the same group (its place there)
//   arrive(app, gid, pid, at, nodes, contents, edges, tops) -> ops     pasted copies, changed in place (see mindmaptext.js)
//   menu(c, lock) -> items      first in the menu of member c.id, or (no c.id) of the group;   noGroup: why members cannot be grouped
//   removal(c, ids) -> {ids, keep, why, next}   what goes when members `ids` are deleted, what stays and why, what is selected then
var VT = window.VT || (window.VT = {});

VT.GroupKinds = {
  define: function (name, spec) {
    spec.parent = spec.parent || 'group';
    spec.groupKind = true;
    spec.creatable = false; // made by its own `create`, not as a single box
    return VT.Kinds.define(name, spec);
  },
  names: function () { return VT.Kinds.names().filter(function (k) { return VT.Kinds.get(k).groupKind; }); },
  // the kind of a derived group, or null (a plain group, any other box)
  of: function (n) { var k = n && n.type === 'group' ? VT.Kinds.get(n) : null; return k && k.groupKind ? k : null; },
  // {kind, gid, g, id} of the derived group that box `id` is a member of, or null
  around: function (N, id) {
    var p = N[id] && N[id].parent, k = p && p !== 'root' ? this.of(N[p]) : null;
    return k ? { kind: k, gid: p, g: N[p], id: id } : null;
  }
};

VT.installGroupKinds = function (app) {
  var GK = VT.GroupKinds;
  function nodes() { return app.model.doc.nodes; }
  function ctx(gid, id, ids) { var N = nodes(); return { app: app, gid: gid, g: N[gid], N: N, id: id || null, ids: ids || (id ? [id] : []) }; }

  function keepOf(gid) { var k = {}; k[gid] = true; return k; }

  // the derived group all selected boxes are members of: {kind, c} or null
  function selected() {
    var ids = app.selectedNodeIds(), a = ids.length ? GK.around(nodes(), ids[0]) : null;
    if (!a || ids.some(function (i) { return nodes()[i].parent !== a.gid; })) return null;
    return { kind: a.kind, c: ctx(a.gid, ids.length === 1 ? ids[0] : null, ids) };
  }

  app.groupKinds = {
    ctx: ctx,
    selected: selected,
    editKeys: function (id) { var a = GK.around(nodes(), id); return (a && a.kind.editKeys) || 'Enter / F2'; },
    ctrlPick: function (id) { var a = GK.around(nodes(), id); return !!(a && a.kind.ctrlPick); },
    twin: function (id) { var a = GK.around(nodes(), id); return a && a.kind.twin ? a.kind.twin(ctx(a.gid, id)) : {}; },
    // interaction.js: a key with no editor open and no drag going
    key: function (e) {
      var s = selected();
      return !!(s && s.kind.key && !app.sel.edgeIds().length && s.kind.key(s.c, e));
    },
    // editor.js: a key while a box is typed into
    editKey: function (ed, e) {
      var a = ed.nodeId && GK.around(nodes(), ed.nodeId);
      return !!(a && a.kind.editKey && a.kind.editKey(ctx(a.gid, a.id), e, ed));
    },
    press: function (id, act, e) { // interaction.js: a press on a mark of the kind's own
      var a = GK.around(nodes(), id);
      if (a && a.kind.press && !app.deniedByLock(id)) a.kind.press(ctx(a.gid, id), act, e);
    },
    newLine: function (from, to) { // main.js connect: what a line between two members of the same group starts with
      var a = GK.around(nodes(), from), b = GK.around(nodes(), to);
      return a && b && a.gid === b.gid && a.kind.newLine ? a.kind.newLine(ctx(a.gid)) : null;
    },
    // ---------- dragging (interaction.js startMove, groups.js beginMove / endMove) ----------
    // what moves when the boxes `ids` are dragged: {ids, from: the derived group of the dragged members, why}
    grab: function (ids) {
      var N = nodes(), out = [], by = {}, why = null, from = null;
      ids.forEach(function (id) {
        var a = GK.around(N, id);
        if (a && a.kind.grab && ids.indexOf(a.gid) < 0) (by[a.gid] = by[a.gid] || { kind: a.kind, ids: [] }).ids.push(id); else out.push(id);
      });
      Object.keys(by).forEach(function (gid) {
        var r = by[gid].kind.grab(ctx(gid, null, by[gid].ids), by[gid].ids);
        why = why || r.why || null;
        if (r.ids[0] !== gid && r.ids.length) from = gid;
        r.ids.forEach(function (i) { if (out.indexOf(i) < 0) out.push(i); });
      });
      return { ids: out, from: from, why: why };
    },
    // the pointer is at wp during the drag `mv`: the derived group a drop would go into, or null. A little outside still counts for its own members.
    dragOver: function (mv, wp) {
      if (!mv.top.length) return null; // a refused drag moves nothing
      var N = nodes(), gid = app.groupAt(wp, mv.skip), f = mv.from && N[mv.from], M = 40, k, plan;
      if (f && gid === f.parent && wp.x > f.x - M && wp.x < f.x + f.w + M && wp.y > f.y - M && wp.y < f.y + f.h + M) gid = mv.from;
      k = GK.of(N[gid]);
      plan = k && k.over ? k.over(ctx(gid), mv.top, wp) : null;
      app.ui.gkDrag = mv.from || plan ? { gid: plan ? gid : null, plan: plan, from: mv.from, ids: mv.top } : null;
      return plan ? gid : null;
    },
    // end of the drag: true = done here
    dropped: function (mv) {
      var d = app.ui.gkDrag, N = nodes(), top = mv.top.filter(function (id) { return N[id]; }), ops = [], out = {};
      app.ui.gkDrag = null;
      if (!d || !top.length) return false;
      if (d.plan) ops = GK.of(N[d.gid]).drop(ctx(d.gid), top, d.plan);
      else { // out of the derived group(s): each to the group under the grabbed box
        top.forEach(function (id) { var a = GK.around(N, id); if (a && a.kind.leave) (out[a.gid] = out[a.gid] || []).push(id); });
        Object.keys(out).forEach(function (gid) { ops = ops.concat(GK.of(N[gid]).leave(ctx(gid), out[gid], app.dropTarget(mv, mv.grabbed && out[gid].indexOf(mv.grabbed) >= 0 ? mv.grabbed : out[gid][0]))); });
        ops = ops.concat(top.filter(function (id) { var a = GK.around(N, id); return !(a && a.kind.leave); }).map(function (id) { return { type: 'updateNode', id: id, patch: { parentId: app.dropTarget(mv, id) } }; }));
      }
      ops = ops.concat(app.pruneOps(top, N[d.gid] ? keepOf(d.gid) : {}));
      if (ops.length) app.model.apply({ type: 'batch', ops: ops });
      return true;
    },
    // ---------- copy / paste (clipboard.js, styleops.js) ----------
    branch: function (ids) { // the selected boxes, members with what belongs to them
      var N = nodes(), by = {}, out = [];
      ids.forEach(function (id) {
        var a = GK.around(N, id);
        if (a && a.kind.branch && ids.indexOf(a.gid) < 0) (by[a.gid] = by[a.gid] || []).push(id); else out.push(id);
      });
      Object.keys(by).forEach(function (gid) { out = out.concat(GK.of(N[gid]).branch(ctx(gid, null, by[gid]), by[gid])); });
      return out;
    },
    // the texts of `ids` (a copy) as [{id, text}], the members of one group together
    copyText: function (ids) {
      var N = nodes(), by = {}, out = [];
      ids.forEach(function (id) {
        var a = GK.around(N, id);
        if (!a || !a.kind.copyText) { out.push({ id: id, text: null }); return; }
        if (!by[a.gid]) { by[a.gid] = { ids: [] }; out.push(by[a.gid]); }
        by[a.gid].ids.push(id);
      });
      Object.keys(by).forEach(function (gid) { by[gid].id = by[gid].ids[0]; by[gid].text = GK.of(N[gid]).copyText(ctx(gid, null, by[gid].ids), by[gid].ids); });
      return out;
    },
    pasteText: function (text) { // true = taken by the selected member
      var s = selected();
      return !!(s && s.c.id && s.kind.pasteText && s.kind.pasteText(s.c, text));
    },
    // copies about to be written (changed in place); wp: the pointer. Returns operations to apply with them. Members copied go under the
    // selected member; anything goes into the derived group under the pointer.
    arrive: function (copy, wp) {
      var N = nodes(), s = selected(), gid = null, pid = null, at = null, k, plan;
      var members = copy.nodes.some(function (n) { return copy.tops.indexOf(n.id) >= 0 && n.tparent !== undefined; });
      if (s && s.c.id && s.kind.arrive && members) { gid = s.c.gid; pid = s.c.id; }
      else {
        gid = app.groupAt(wp); k = GK.of(N[gid]);
        plan = k && k.arrive && k.over && !app.presence.lockedByOther(gid) ? k.over(ctx(gid), [], wp) : null;
        if (plan) { pid = plan.pid; at = plan.at; }
      }
      if (pid) return GK.of(N[gid]).arrive(app, gid, pid, at, copy.nodes, copy.contents, copy.edges, copy.tops);
      GK.names().forEach(function (name) { k = VT.Kinds.get(name); if (members && k.arrive) k.arrive(app, null, null, null, copy.nodes, copy.contents, copy.edges, copy.tops); });
      return [];
    },
    // ---------- menus.js / groups.js ----------
    menu: function (id, lock) { // items for a member, or for the derived group itself
      var a = GK.around(nodes(), id), k = GK.of(nodes()[id]);
      if (k) return k.menu ? k.menu(ctx(id), lock) : [];
      return a && a.kind.menu ? a.kind.menu(ctx(a.gid, id), lock) : [];
    },
    noGroup: function (ids) { // why these boxes cannot be put in a new group, or null
      var why = null;
      ids.forEach(function (id) { var a = GK.around(nodes(), id); if (a) why = why || a.kind.noGroup || null; });
      return why;
    },
    // main.js createNodeAt: a box about to be made at wp in group gid
    adopt: function (gid, made, wp, from) {
      var k = GK.of(nodes()[gid]);
      return k && k.add ? k.add(ctx(gid), made, wp, from) : [];
    },
    // attachments.js: a new box (a pasted / dropped file) at wp, on the sheet unless it goes into a derived group: that of member `under`, else the one at wp
    place: function (made, wp, under) {
      var N = nodes(), a = under && GK.around(N, under), gid = a ? a.gid : app.groupAt(wp), k = GK.of(N[gid]);
      if (!k || !k.add || app.presence.lockedByOther(gid)) return [];
      made.node.parentId = gid;
      return k.add(ctx(gid), made, wp, a ? under : undefined);
    },
    // interaction.js finishLink: a line pulled out of member `id` to the empty place wp of its own derived group -> the new member's id, or null
    pulled: function (id, wp) {
      var a = GK.around(nodes(), id);
      return a && a.kind.add && app.groupAt(wp) === a.gid ? app.createNodeAt(wp.x, wp.y, a.gid, undefined, id) : null;
    },
    // groups.js deleteSelection: {ids, keep, why, next} for the selected boxes `ids`
    removal: function (ids) {
      var N = nodes(), by = {}, out = { ids: [], keep: [], why: null, next: null };
      ids.forEach(function (id) {
        var a = GK.around(N, id);
        if (a && a.kind.removal && ids.indexOf(a.gid) < 0) (by[a.gid] = by[a.gid] || { kind: a.kind, ids: [] }).ids.push(id);
        else out.ids.push(id);
      });
      Object.keys(by).forEach(function (gid) {
        var r = by[gid].kind.removal(ctx(gid, null, by[gid].ids), by[gid].ids);
        out.ids = out.ids.concat(r.ids); out.keep = out.keep.concat(r.keep || []);
        out.why = out.why || r.why || null; out.next = r.next || out.next;
      });
      return out;
    }
  };

  // ---------- the buttons over the title ----------
  var bar = document.createElement('div'), shown = '';
  bar.id = 'gk-bar';
  bar.className = 'layout-bar';
  bar.style.display = 'none';
  bar.addEventListener('mousedown', function (e) { e.preventDefault(); }); // keep the focus / selection
  bar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  document.body.appendChild(bar);
  function updateBar() {
    var ids = app.selectedNodeIds(), one = ids.length === 1 ? GK.of(nodes()[ids[0]]) : null, s = one ? { kind: one, c: ctx(ids[0]) } : selected();
    var list = s && s.kind.bar && !app.editor.isEditing() && !(app.interaction && app.interaction.mode) ? s.kind.bar(s.c) : null;
    if (!list || !list.length) { bar.style.display = 'none'; return; }
    var sig = JSON.stringify([s.c.gid, list.map(function (b) { return [b.key, b.label, !!b.on]; })]);
    if (sig !== shown) {
      shown = sig;
      while (bar.firstChild) bar.removeChild(bar.firstChild);
      list.forEach(function (b) {
        var el = document.createElement('button');
        el.type = 'button'; el.tabIndex = -1; el.textContent = b.label; el.title = b.title || '';
        el.setAttribute('data-key', b.key);
        if (b.on) el.className = 'active';
        el.addEventListener('click', function () { app.history.mark(); b.act(); });
        bar.appendChild(el);
      });
      bar.setAttribute('data-group-id', s.c.gid);
    }
    bar.style.display = 'flex';
    var g = s.c.g, cam = app.camera, y = cam.y + g.y * cam.k - bar.offsetHeight - 4;
    if (y < 46) y = cam.y + g.y * cam.k + VT.Groups.TITLE_H * cam.k + 4;
    bar.style.left = Math.max(4, cam.x + g.x * cam.k) + 'px';
    bar.style.top = y + 'px';
  }

  app.afterRender(function () {
    updateBar();
    if (app.editor.isEditing()) return;
    var N = nodes(), gone = app.sel.nodeIds().filter(function (i) { return N[i] && N[i].hidden; });
    if (gone.length) { // someone folded what I had selected: the folded one is selected instead
      gone.forEach(function (i) { app.sel.remove('node', i); if (N[N[i].hidden] && !N[N[i].hidden].hidden) app.sel.add('node', N[i].hidden); });
      app.requestRender();
      return;
    }
    var s = selected(); // typing on a selected member writes into it (editor.js standBy); a picture / file has no text to write into
    app.editor.standBy(s && s.c.id && s.kind.typeToEdit && !app.sel.edgeIds().length && !VT.Kinds.get(N[s.c.id]).activate ? s.c.id : null);
  });
};
