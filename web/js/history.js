// Undo/redo (stage 2): Y.UndoManager scoped to this client's own edits.
// Only transactions with origin VT.LOCAL are tracked, so Ctrl+Z never undoes
// what other people drew.
//
// A user gesture (pointerdown, key press, button) calls mark(), which closes the
// current undo step; everything until the next mark merges into one step
// (e.g. create box + type its text, or a whole drag). Steps that ended up changing
// nothing (a new box left empty and auto-removed) are skipped by Y.UndoManager.
//
// Guard (review L4): before a step runs, look at what it would remove or change. The step is refused
//   - when someone else holds (lock) a box / line / table part it touches (`heldBy`, given by main.js), or
//   - when it would remove something someone else wrote into or hangs on (text, a row's cells, a line,
//     an avatar, a box in a group), e.g. undoing the creation of a box another person has written in.
// A refused step does not run; `refused` = {reason: 'lock', who} | {reason: 'others'} tells the caller why.
var VT = window.VT || (window.VT = {});

VT.History = function (model) {
  this.model = model;
  this.um = new Y.UndoManager([model.ynodes, model.ycontents, model.yedges], {
    trackedOrigins: new Set([VT.LOCAL]),
    captureTimeout: 2147483647 // steps are split by mark(), not by time
  });
  this.mayWrite = null; // function () -> bool: false = nothing may be written now (viewonly.js)
  this.heldBy = null;   // function (test(id) -> bool) -> the lock of someone else on an id passing test, or null
  this.refused = null;  // why the last undo / redo did not run (null = it ran, or there was nothing to do)
};

VT.History.prototype.mark = function () { this.um.stopCapturing(); };

// A drag stopped without finishing (Esc, pointercancel, a lost lock; interaction.js cancel) has put back what it wrote:
// depth() taken when it started, drop(that) takes the steps written since off the undo stack (they change nothing now)
// and starts a new step, so the next change does not merge into the step below. drop(null) only starts a new step.
VT.History.prototype.depth = function () { return this.um.undoStack.length; };
VT.History.prototype.drop = function (depth) {
  var stack = this.um.undoStack;
  if (depth != null && stack.length > depth) stack.splice(depth);
  this.um.stopCapturing();
};

VT.History.prototype.canUndo = function () { return this.um.undoStack.length > 0; };
VT.History.prototype.canRedo = function () { return this.um.redoStack.length > 0; };
VT.History.prototype.undo = function () { return this.step('undo'); };
VT.History.prototype.redo = function () { return this.step('redo'); };

// Run the top step of the undo / redo stack after vetting it. Y.UndoManager on its own runs on to the
// next step when the top one changes nothing; here it sees one step at a time, so every step that
// actually runs has been vetted.
VT.History.prototype.step = function (which) {
  var um = this.um;
  this.refused = null;
  if (this.mayWrite && !this.mayWrite()) return false;
  for (;;) {
    var stack = um[which + 'Stack'];
    if (!stack.length) return false;
    var why = this.vet(stack[stack.length - 1]);
    if (why) {
      // a lock is for a moment: keep the step, Ctrl+Z works again once they let go.
      // someone else's writes stay for good: drop the step, the next Ctrl+Z goes to the step before.
      if (why.reason !== 'lock') stack.pop();
      this.refused = why;
      return false;
    }
    var below = stack.splice(0, stack.length - 1);
    var done = false;
    try { done = (which === 'undo' ? um.undo() : um.redo()) !== null; }
    finally { Array.prototype.unshift.apply(um[which + 'Stack'], below); }
    if (done) return true;
  }
};

// ---------- vetting one step ----------
(function () {

// the struct holding clock `clock` of `client`, or null
function structAt(store, client, clock) {
  var structs = store.clients.get(client);
  if (!structs || !structs.length) return null;
  var last = structs[structs.length - 1];
  if (clock >= last.id.clock + last.length) return null;
  try { return structs[Y.findIndexSS(structs, clock)]; } catch (e) { return null; }
}

// f(item, from, to) for every Item covering the ranges of a delete set; [from, to) = the covered offsets inside the item
function eachItem(store, ds, f) {
  ds.clients.forEach(function (ranges, client) {
    for (var i = 0; i < ranges.length; i++) {
      var clock = ranges[i].clock, end = clock + ranges[i].len;
      while (clock < end) {
        var s = structAt(store, client, clock);
        if (!s) break;
        if (s instanceof Y.Item) f(s, clock - s.id.clock, Math.min(end, s.id.clock + s.length) - s.id.clock);
        clock = s.id.clock + s.length;
      }
    }
  });
}

// the live copy of an item an earlier undo / redo brought back (Y.UndoManager follows the same chain)
function followRedone(store, item, off) {
  while (item.redone) {
    var id = Y.createID(item.redone.client, item.redone.clock + off);
    var next = Y.getItem(store, id);
    off = id.clock - next.id.clock;
    item = next;
  }
  return { item: item, off: off };
}

function itemValues(item, from, to) {
  var c = item.content && item.content.getContent ? item.content.getContent() : [];
  return c.slice(from, to);
}

// true when any item in the type (every key's whole history, deleted ones too, and nested types) is by someone else
function foreignIn(type, me) {
  if (!type) return false;
  var hit = false;
  function walk(it) {
    for (; it && !hit; it = it.left) {
      if (it.id.client !== me) { hit = true; return; }
      if (it.content instanceof Y.ContentType && foreignIn(it.content.type, me)) { hit = true; return; }
    }
  }
  if (type._map) type._map.forEach(function (last) { if (!hit) walk(last); });
  for (var it = type._start; it && !hit; it = it.right) {
    if (it.id.client !== me || (it.content instanceof Y.ContentType && foreignIn(it.content.type, me))) hit = true;
  }
  return hit;
}
// an entry of a top-level map (a node / content / edge Y.Map): made or touched by someone else
function foreignEntry(ymap, me) {
  return !!ymap && ((ymap._item && ymap._item.id.client !== me) || foreignIn(ymap, me));
}
// every item ever written under key `k` of a Y.Map: is one by someone else?
function foreignKey(ymap, k, me) {
  if (!ymap || !ymap._map) return false;
  for (var it = ymap._map.get(k); it; it = it.left) if (it.id.client !== me) return true;
  return false;
}

var ROW_COL_MAPS = { rows: ['cells', 'cellColor', 'rowH'], cols: ['cells', 'cellColor', 'colW'] };

// null = the step may run; {reason:'lock', who} | {reason:'others'} = refuse it
VT.History.prototype.vet = function (stackItem) {
  var model = this.model, ydoc = model.ydoc, store = ydoc.store, me = ydoc.clientID;
  var roots = [model.ynodes, model.ycontents, model.yedges];
  var N = model.doc.nodes, E = model.doc.edges;
  var T = VT.Table;
  var ids = {}, tparts = [], others = false;

  function inScope(item) { return roots.some(function (r) { return Y.isParentOf(r, item); }); }
  // item -> its top-level entry: {root: 'nodes'|'contents'|'edges', key, chain: [entry item, field item, ...]}
  function locate(item) {
    var chain = [item], p = item.parent;
    while (p && p._item) { chain.unshift(p._item); p = p._item.parent; }
    var root = p === model.ynodes ? 'nodes' : p === model.ycontents ? 'contents' : p === model.yedges ? 'edges' : null;
    return root ? { root: root, key: chain[0].parentSub, chain: chain } : null;
  }
  // who points at what (built once per vet, only when needed): content -> nodes / table cells, parent -> children, node -> lines
  var index = null;
  function idx() {
    if (index) return index;
    index = { byContent: {}, cellsOf: {}, byParent: {}, byTree: {}, edgesOf: {} };
    function add(m, k, v) { (m[k] || (m[k] = [])).push(v); }
    for (var id in N) {
      var n = N[id];
      add(index.byContent, n.contentId, id);
      add(index.byParent, n.parentId, id);
      if (n.tparent) add(index.byTree, n.tparent, id); // a tree in a derived group (tree.js)
      if (n.type === 'table' && n.cells && T) for (var ck in n.cells) { var rc = ck.split('|'); add(index.cellsOf, n.cells[ck], T.cellPid(id, rc[0], rc[1])); }
    }
    for (var eid in E) {
      var e = E[eid], f = e.from && e.from.nodeId, t = e.to && e.to.nodeId;
      if (f) add(index.edgesOf, T ? T.baseId(f) : f, eid);
      if (t && t !== f) add(index.edgesOf, T ? T.baseId(t) : t, eid);
    }
    return index;
  }
  function nodesWithContent(cid) { return idx().byContent[cid] || []; }
  // a row / column id of table tid goes away: anything someone else keyed by it (cells, colours, sizes, cell texts)?
  // (one pass over the table's keyed maps, kept for the rest of this vet)
  var rcCache = {};
  function foreignRowCol(tid, field, rc) {
    var ck = tid + ' ' + field;
    if (!rcCache[ck]) {
      var hit = rcCache[ck] = {}, yt = model.ynodes.get(tid);
      if (yt) ROW_COL_MAPS[field].forEach(function (mk) {
        var ym = yt.get(mk);
        if (!ym || !ym._map) return;
        ym._map.forEach(function (last, k) {
          var parts = String(k).split('|');
          var at = mk === 'cells' || mk === 'cellColor' ? (field === 'rows' ? parts[0] : parts[1]) : k;
          if (hit[at]) return;
          if (foreignKey(ym, k, me) || (mk === 'cells' && foreignEntry(model.ycontents.get(ym.get(k)), me))) hit[at] = true;
        });
      });
    }
    return !!rcCache[ck][rc];
  }
  // a removed node / line must not leave things behind: lines on it, boxes in it (and, when its text goes, boxes showing
  // that text: see touch). Fine only when they go in this same step, or the key pointing at it gets its old value
  // back in this same step (a box's parentId / contentId, a line's end). Not "written by me": a step dropped
  // earlier (refused) can leave my own later things alive.
  function leaving(ymap) { return !!ymap && !!ymap._item && goneEntries.has(ymap._item); }
  function stays(ymap, keys) {
    if (!ymap || leaving(ymap)) return false;
    for (var i = 0; i < keys.length; i++) { var cur = ymap._map && ymap._map.get(keys[i]); if (cur && goneItems.has(cur)) return false; }
    return true;
  }
  function leavesRefs(nid) {
    var i, l;
    for (l = idx().edgesOf[nid] || [], i = 0; i < l.length; i++) if (stays(model.yedges.get(l[i]), ['from', 'to'])) return true;
    for (l = idx().byParent[nid] || [], i = 0; i < l.length; i++) if (l[i] !== nid && stays(model.ynodes.get(l[i]), ['parentId'])) return true;
    for (l = idx().byTree[nid] || [], i = 0; i < l.length; i++) if (l[i] !== nid && stays(model.ynodes.get(l[i]), ['tparent'])) return true;
    return false;
  }

  // what this item touches: which ids must not be held by someone else; and (gone = it would be removed) whose writes go with it
  function touch(item, from, to, gone) {
    var loc = locate(item);
    if (!loc) return;
    var key = loc.key, depth = loc.chain.length, field = depth >= 2 ? loc.chain[1].parentSub : null;
    if (loc.root === 'edges') ids[key] = true;
    else if (loc.root === 'contents') {
      nodesWithContent(key).concat(idx().cellsOf[key] || []).forEach(function (id) { ids[id] = true; });
    } else if (field === 'rows' || field === 'cols') {
      ids[key] = true;
      if (depth >= 3) itemValues(item, from, to).forEach(function (v) {
        tparts.push(field === 'rows' ? { tid: key, row: v } : { tid: key, col: v });
        if (gone && !others && foreignRowCol(key, field, v)) others = true;
      });
    } else if ((field === 'cells' || field === 'cellColor') && depth >= 3) {
      var p = String(loc.chain[2].parentSub || '').split('|');
      ids[T ? T.cellPid(key, p[0], p[1]) : key] = true;
    } else {
      ids[key] = true;
      if (depth === 1) tparts.push({ tid: key }); // a whole table: any of its parts
    }
    if (!gone || others) return;
    if (depth === 1) {
      if (foreignEntry(item.content && item.content.type, me) || (loc.root !== 'contents' && leavesRefs(key))) others = true;
      if (!others && loc.root === 'contents') {
        var nn = nodesWithContent(key);
        for (var i = 0; i < nn.length; i++) if (stays(model.ynodes.get(nn[i]), ['contentId'])) { others = true; break; }
      }
    } else if (item.content instanceof Y.ContentType && foreignIn(item.content.type, me)) others = true;
  }

  var gone = [], back = [], goneEntries = new Set(), goneItems = new Set();
  eachItem(store, stackItem.insertions, function (item, from, to) {
    var f = followRedone(store, item, from);
    if (f.item.deleted || !inScope(f.item)) return;
    gone.push([f.item, f.off, f.off + (to - from)]);
    goneItems.add(f.item);
    if (f.item.parent && !f.item.parent._item) goneEntries.add(f.item); // a whole node / content / line
  });
  eachItem(store, stackItem.deletions, function (item, from, to) {
    if (item.deleted && inScope(item) && !Y.isDeleted(stackItem.insertions, item.id)) back.push([item, from, to]);
  });
  // what is inside an entry that goes away as a whole is covered by the entry's own check
  function insideGone(item) {
    for (var p = item.parent; p && p._item; p = p._item.parent) if (goneEntries.has(p._item)) return true;
    return false;
  }
  gone.forEach(function (g) { if (!insideGone(g[0])) touch(g[0], g[1], g[2], true); });
  back.forEach(function (b) { touch(b[0], b[1], b[2], false); });

  if (this.heldBy) {
    var who = this.heldBy(function (id) {
      if (ids[id]) return true;
      var p = T && T.parse(id);
      if (!p) return false;
      return tparts.some(function (t) {
        return t.tid === p.tableId && ((t.row === undefined && t.col === undefined) || (t.row !== undefined && p.rowId === t.row) || (t.col !== undefined && p.colId === t.col));
      });
    });
    if (who) return { reason: 'lock', who: who };
  }
  return others ? { reason: 'others' } : null;
};
})();
