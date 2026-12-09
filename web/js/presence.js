// Presence and soft locks over Yjs awareness (spec 6, decided Q2: who holds a lock is visible).
//
// Local awareness state:  { user: {name, color}, cursor: {x, y} | null (world units),
//                           lock: {nodeId, kind: 'move'|'edit'} | null }
// A node is locked by the holder with the LOWEST clientID among everyone claiming it
// (deterministic when two people grab at the same instant). The loser drops its lock
// and its drag/edit stops (app.onLockLost).
// Locks vanish when released (drop / commit) and when the holder disconnects
// (the host removes the connection's awareness state at once).
var VT = window.VT || (window.VT = {});

VT.COLORS = ['#e5484d', '#2b7de9', '#30a46c', '#f76b15', '#8e4ec6', '#d6409f', '#0d9488', '#a18072', '#3e63dd', '#ca8a04'];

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

// Try to take the lock on nodeId. Returns false (and takes nothing) if someone else holds it.
VT.Presence.prototype.acquire = function (nodeId, kind) {
  if (this.lockedByOther(nodeId)) return false;
  this.myLock = { nodeId: nodeId, kind: kind };
  this.aw.setLocalStateField('lock', this.myLock);
  return true;
};

VT.Presence.prototype.release = function (nodeId) {
  if (!this.myLock || (nodeId && this.myLock.nodeId !== nodeId)) return;
  this.myLock = null;
  this.aw.setLocalStateField('lock', null);
};

VT.Presence.prototype.refresh = function () {
  var me = this.me(), claims = {}, peers = [];
  this.aw.getStates().forEach(function (st, id) {
    if (!st) return;
    var u = st.user || { name: '?', color: '#888' };
    if (id !== me && st.user) peers.push({ clientID: id, name: u.name, color: u.color, cursor: st.cursor || null });
    if (st.lock && st.lock.nodeId) {
      var c = claims[st.lock.nodeId];
      if (!c || id < c.clientID) claims[st.lock.nodeId] = { clientID: id, name: u.name, color: u.color, kind: st.lock.kind };
    }
  });
  peers.sort(function (a, b) { return a.clientID - b.clientID; });
  this.app.ui.me = me;
  this.app.ui.locks = claims;
  this.app.ui.peers = peers;
  if (this.myLock) {
    var w = claims[this.myLock.nodeId];
    if (w && w.clientID !== me) {
      var lost = this.myLock.nodeId;
      this.release();
      if (this.app.onLockLost) this.app.onLockLost(lost, w);
    }
  }
  if (this.app.onPresence) this.app.onPresence();
};
