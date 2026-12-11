// Presence and soft locks over Yjs awareness (spec 6, decided Q2: who holds a lock is visible).
//
// Local awareness state:  { user: {name, color}, cursor: {x, y} | null (world units),
//                           lock: {nodeIds: [id...], kind: 'move'|'edit'|'resize'} | null }
// A node is locked by the holder with the LOWEST clientID among everyone claiming it
// (deterministic when two people grab at the same instant). The loser drops its lock
// and its drag/edit stops (app.onLockLost).
// Locks vanish when released (drop / commit) and when the holder disconnects
// (the host removes the connection's awareness state at once).
var VT = window.VT || (window.VT = {});

VT.COLORS = ['#e5484d', '#2b7de9', '#30a46c', '#f76b15', '#8e4ec6', '#d6409f', '#0d9488', '#a18072', '#3e63dd', '#ca8a04'];

// what a lock holder is doing, for the name tag / tooltip: 'move' (also the default), 'edit', 'resize'
VT.lockWord = function (kind) { return kind === 'edit' ? '編集中' : kind === 'resize' ? 'サイズ変更中' : kind === 'rotate' ? '回転中' : '移動中'; };

VT.Presence = function (app, awareness) {
  this.app = app;
  this.aw = awareness;
  this.myLock = null;
  this.cursorTimer = null;
  this.pendingCursor = undefined;
  var self = this;
  awareness.on('change', function () { self.refresh(); });
  this.refresh();
};

VT.Presence.prototype.me = function () { return this.aw.clientID; };

// A peer's user as this page shows it: what comes over the network is checked here, once (C-10). The name is at most 24 characters
// (the same cut as our own, main.js setUser), the colour is '#rrggbb' or the default grey.
VT.Presence.NAME_MAX = 24;
VT.Presence.cleanUser = function (u) {
  u = u && typeof u === 'object' ? u : {};
  var name = typeof u.name === 'string' ? u.name.slice(0, VT.Presence.NAME_MAX) : '';
  var color = typeof u.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(u.color) ? u.color : '#888';
  return { name: name || '?', color: color };
};

// The sync connection is back (main.js, status 'connected'). While it was down, y-websocket dropped everybody else's presence here but kept
// their clocks, so the same presence sent again by the host would be refused until each of them changes something (15 s or more, C-3):
// forget those clocks, and send my own presence again with a new clock so every page takes it at once.
VT.Presence.prototype.rejoin = function () {
  var aw = this.aw, me = this.me(), gone = [];
  aw.meta.forEach(function (m, id) { if (id !== me && !aw.getStates().has(id)) gone.push(id); });
  for (var i = 0; i < gone.length; i++) aw.meta.delete(gone[i]);
  if (aw.getLocalState() !== null) aw.setLocalState(aw.getLocalState());
};

VT.Presence.prototype.setUser = function (user) {
  this.aw.setLocalStateField('user', { name: user.name, color: user.color });
};

// Colors already used by other people here (to give a newcomer a distinct one).
VT.Presence.prototype.usedColors = function () {
  var used = {}, me = this.me();
  this.aw.getStates().forEach(function (st, id) { if (id !== me && st && st.user) used[VT.Presence.cleanUser(st.user).color] = true; });
  return used;
};

// throttled: at most one awareness message per 30 ms, the last position always goes out
VT.Presence.prototype.setCursor = function (p) {
  this.pendingCursor = p ? { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 } : null;
  if (this.cursorTimer) return;
  var self = this;
  this.flushCursor();
  this.cursorTimer = setTimeout(function () { self.cursorTimer = null; if (self.pendingCursor !== undefined) self.flushCursor(); }, 30);
};

VT.Presence.prototype.flushCursor = function () {
  var c = this.pendingCursor;
  this.pendingCursor = undefined;
  this.aw.setLocalStateField('cursor', c);
};

// Who (other than me) effectively holds nodeId, or null.
VT.Presence.prototype.lockedByOther = function (nodeId) {
  var l = this.app.ui.locks[nodeId];
  return l && l.clientID !== this.me() ? l : null;
};

// The lock of someone else on any id that passes test(id), or null (the effective locks: avatars and synced
// cells are already spread in by expand). Undo's guard (history.js `heldBy`) asks this.
VT.Presence.prototype.heldWhere = function (test) {
  var locks = this.app.ui.locks || {}, me = this.me();
  for (var k in locks) if (locks[k].clientID !== me && test(k)) return locks[k];
  return null;
};

// "May I change / remove `id`?" in one place: the lock of someone else on it or on what goes with it, or null.
//   - the id itself (a box, a line, a part of a table; edit locks cover avatars and synced cells, see expand)
//   - a table: any of its rows / columns / cells (someone typing in a cell)
//   - opts.inside: for a group, everything inside it, tables inside it included (deleting / cutting a group)
//   - opts.parts === false: the parts of tables do not count (moving / aligning: a cell being typed in does not stop it)
VT.Presence.prototype.holderOf = function (id, opts) {
  var N = this.app.model ? this.app.model.doc.nodes : {}, T = VT.Table, G = VT.Groups, ids = {};
  var parts = !opts || opts.parts !== false;
  ids[id] = true;
  if (opts && opts.inside && N[id] && N[id].type === 'group' && G) G.descendants(N, id).forEach(function (d) { ids[d] = true; });
  return this.heldWhere(function (k) {
    if (ids[k]) return true;
    var p = parts && T && T.parse(k);
    return !!p && !!ids[p.tableId];
  });
};

// Try to take the lock on nodeId (or an array of ids, e.g. a selected group being dragged).
// Boxes someone else holds are skipped. Returns the ids actually taken ([] = nothing).
VT.Presence.prototype.acquire = function (nodeIds, kind) {
  if (!Array.isArray(nodeIds)) nodeIds = [nodeIds];
  var self = this;
  var got = nodeIds.filter(function (id) { return !self.lockedByOther(id); });
  if (!got.length) return [];
  this.myLock = { nodeIds: got, kind: kind };
  this.aw.setLocalStateField('lock', { nodeIds: got.slice(), kind: kind });
  return got;
};

// Release everything I hold. With nodeId: only if that box is among what I hold. With kind: only a lock of that
// kind (the end of a drag lets go of its 'move' lock, never of an 'edit' lock taken meanwhile).
VT.Presence.prototype.release = function (nodeId, kind) {
  if (!this.myLock || (nodeId && this.myLock.nodeIds.indexOf(nodeId) < 0)) return;
  if (kind && this.myLock.kind !== kind) return;
  this.myLock = null;
  this.aw.setLocalStateField('lock', null);
};

// Editing content locks every avatar of it (spec 3.3): an 'edit' lock on one node also
// claims all nodes with the same contentId. Moving locks only that node.
// Editing a table cell or a box that a line keeps in sync with cells (cellsync.js) also claims the whole synced
// group: every cell and every box (with their avatars) whose text follows it (review C-7).
VT.Presence.prototype.recompute = function () {
  if (this.app.model) this.app.ui.locks = this.expand(this.rawClaims || []);
};

VT.Presence.prototype.expand = function (raw) {
  var claims = {}, model = this.app.model, nodes = model ? model.doc.nodes : {};
  function claim(nodeId, c) {
    var o = claims[nodeId];
    if (!o || c.clientID < o.clientID) claims[nodeId] = c;
  }
  function avatarsOf(n, c, except) {
    for (var k in nodes) if (k !== except && nodes[k].contentId === n.contentId && nodes[k].type !== 'group') claim(k, c);
  }
  var synced = null; // built on the first edit claim: key ('x:' cell id | 'n:' content id) -> the keys synced with it
  function syncedWith(key) {
    if (!synced) synced = VT.Presence.syncGroups(model);
    return synced[key] || null;
  }
  for (var i = 0; i < raw.length; i++) {
    var c = raw[i];
    claim(c.nodeId, c);
    if (c.kind !== 'edit') continue;
    var n = nodes[c.nodeId];
    if (n && n.type !== 'group') avatarsOf(n, c, c.nodeId);
    var key = n ? (n.contentId ? 'n:' + n.contentId : null) : (VT.Table && VT.Table.parse(c.nodeId) ? 'x:' + c.nodeId : null);
    var group = key && syncedWith(key);
    if (!group) continue;
    for (var g = 0; g < group.length; g++) {
      var gk = group[g];
      if (gk.charAt(0) === 'x') claim(gk.slice(2), c);
      else for (var nk in nodes) if (nodes[nk].contentId === gk.slice(2) && nodes[nk].type !== 'group') claim(nk, c);
    }
  }
  return claims;
};

// The groups of cells / boxes a line keeps in sync (cellsync.js): {key: [keys of the same group]}, key 'x:<cell id>'
// or 'n:<content id>'. Only keys that are synced with something are in it.
VT.Presence.syncGroups = function (model) {
  var out = {};
  if (!model || !VT.CellSync || !VT.CellSync.links) return out;
  var ls = VT.CellSync.links(model);
  if (!ls.length) return out;
  var parent = {};
  function find(k) { while (parent[k] !== k) { parent[k] = parent[parent[k]]; k = parent[k]; } return k; }
  function add(k) { if (!(k in parent)) parent[k] = k; }
  ls.forEach(function (l) {
    var a = 'x:' + l.cell.pid, b = 'n:' + l.node.cid;
    add(a); add(b);
    parent[find(a)] = find(b);
  });
  var members = {};
  Object.keys(parent).forEach(function (k) { var r = find(k); (members[r] || (members[r] = [])).push(k); });
  Object.keys(parent).forEach(function (k) { out[k] = members[find(k)]; });
  return out;
};

VT.Presence.prototype.refresh = function () {
  var me = this.me(), raw = [], peers = [];
  this.aw.getStates().forEach(function (st, id) {
    if (!st) return;
    var u = VT.Presence.cleanUser(st.user);
    if (id !== me && st.user) peers.push({ clientID: id, name: u.name, color: u.color, cursor: st.cursor || null });
    var l = st.lock;
    if (!l) return;
    var ids = l.nodeIds || (l.nodeId ? [l.nodeId] : []);
    for (var i = 0; i < ids.length; i++) raw.push({ nodeId: ids[i], clientID: id, name: u.name, color: u.color, kind: l.kind });
  });
  peers.sort(function (a, b) { return a.clientID - b.clientID; });
  this.rawClaims = raw;
  var claims = this.expand(raw);
  this.app.ui.me = me;
  this.app.ui.locks = claims;
  this.app.ui.peers = peers;
  if (this.myLock) {
    // boxes someone with a lower clientID grabbed at the same instant: give those up, keep the rest
    var lost = [], keep = [];
    this.myLock.nodeIds.forEach(function (nid) {
      var w = claims[nid];
      if (w && w.clientID !== me) lost.push({ id: nid, winner: w }); else keep.push(nid);
    });
    if (lost.length) {
      if (keep.length) {
        this.myLock = { nodeIds: keep, kind: this.myLock.kind };
        this.aw.setLocalStateField('lock', { nodeIds: keep.slice(), kind: this.myLock.kind });
      } else {
        this.release();
      }
      for (var j = 0; j < lost.length; j++) if (this.app.onLockLost) this.app.onLockLost(lost[j].id, lost[j].winner);
    }
  }
  if (this.app.onPresence) this.app.onPresence();
};
