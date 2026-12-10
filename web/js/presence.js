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

VT.Presence.prototype.setUser = function (user) {
  this.aw.setLocalStateField('user', { name: user.name, color: user.color });
};

// Colors already used by other people here (to give a newcomer a distinct one).
VT.Presence.prototype.usedColors = function () {
  var used = {}, me = this.me();
  this.aw.getStates().forEach(function (st, id) { if (id !== me && st.user) used[st.user.color] = true; });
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

// Release everything I hold. With nodeId: only if that box is among what I hold.
VT.Presence.prototype.release = function (nodeId) {
  if (!this.myLock || (nodeId && this.myLock.nodeIds.indexOf(nodeId) < 0)) return;
  this.myLock = null;
  this.aw.setLocalStateField('lock', null);
};

// Editing content locks every avatar of it (spec 3.3): an 'edit' lock on one node also
// claims all nodes with the same contentId. Moving locks only that node.
VT.Presence.prototype.recompute = function () {
  if (this.app.model) this.app.ui.locks = this.expand(this.rawClaims || []);
};

VT.Presence.prototype.expand = function (raw) {
  var claims = {}, nodes = this.app.model ? this.app.model.doc.nodes : {};
  function claim(nodeId, c) {
    var o = claims[nodeId];
    if (!o || c.clientID < o.clientID) claims[nodeId] = c;
  }
  for (var i = 0; i < raw.length; i++) {
    var c = raw[i];
    claim(c.nodeId, c);
    var n = nodes[c.nodeId];
    if (c.kind === 'edit' && n && n.type !== 'group') {
      for (var k in nodes) if (k !== c.nodeId && nodes[k].contentId === n.contentId && nodes[k].type !== 'group') claim(k, c);
    }
  }
  return claims;
};

VT.Presence.prototype.refresh = function () {
  var me = this.me(), raw = [], peers = [];
  this.aw.getStates().forEach(function (st, id) {
    if (!st) return;
    var u = st.user || { name: '?', color: '#888' };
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
