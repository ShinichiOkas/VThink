// Text editing overlay: an HTML textarea placed over the node being edited.
// Enter = commit, Shift+Enter = newline, Esc or clicking outside = commit.
// A node created just now and left empty is removed on commit.
var VT = window.VT || (window.VT = {});

VT.Editor = function (app, textarea) {
  this.app = app;
  this.ta = textarea;
  this.nodeId = null;
  this.isNew = false;
  var self = this;
  textarea.addEventListener('input', function () { self.onInput(); });
  textarea.addEventListener('keydown', function (e) { self.onKeyDown(e); });
  textarea.addEventListener('blur', function () { self.commit(); });
  // keep canvas interactions from firing while the pointer is on the editor
  textarea.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  textarea.addEventListener('wheel', function (e) { e.stopPropagation(); });
};

VT.Editor.prototype.isEditing = function () { return this.nodeId !== null; };

VT.Editor.prototype.begin = function (nodeId, isNew) {
  if (this.nodeId) this.commit();
  var n = this.app.model.node(nodeId);
  if (!n) return;
  if (this.app.deniedByLock(nodeId)) return; // someone else is moving/editing it
  this.app.presence.acquire(nodeId, 'edit');
  this.nodeId = nodeId;
  this.isNew = !!isNew;
  this.app.ui.editingId = nodeId;
  this.ta.value = this.app.model.textOf(nodeId);
  this.ta.style.display = 'block';
  this.position();
  this.app.requestRender();
  var ta = this.ta;
  setTimeout(function () {
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }, 0);
};

VT.Editor.prototype.position = function () {
  if (!this.nodeId) return;
  var n = this.app.model.node(this.nodeId);
  if (!n) return;
  var cam = this.app.camera, T = VT.Text;
  var s = this.ta.style;
  s.left = (n.x * cam.k + cam.x) + 'px';
  s.top = (n.y * cam.k + cam.y) + 'px';
  s.width = (n.w * cam.k) + 'px';
  s.height = (n.h * cam.k) + 'px';
  s.fontSize = (T.FONT_SIZE * cam.k) + 'px';
  s.lineHeight = (T.LINE_H * cam.k) + 'px';
  var lines = this.ta.value.split('\n').length;
  var padY = Math.max(0, (n.h * cam.k - lines * T.LINE_H * cam.k) / 2 - 2);
  s.padding = padY + 'px ' + (4 * cam.k) + 'px';
};

VT.Editor.prototype.onInput = function () {
  if (!this.nodeId) return;
  var model = this.app.model;
  var n = model.node(this.nodeId);
  if (!n) return;
  var text = this.ta.value;
  var m = VT.Text.measure(text);
  // grow/shrink around the center so the box does not jump while typing
  var cx = n.x + n.w / 2, cy = n.y + n.h / 2;
  model.apply({ type: 'setText', contentId: n.contentId, text: text });
  model.apply({ type: 'updateNode', id: n.id, patch: { w: m.w, h: m.h, x: cx - m.w / 2, y: cy - m.h / 2 } });
  this.position();
};

VT.Editor.prototype.onKeyDown = function (e) {
  e.stopPropagation(); // global shortcuts (Space, Delete) must not see typing
  if (e.isComposing || e.keyCode === 229) return; // IME composition
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.commit(); }
  else if (e.key === 'Escape') { e.preventDefault(); this.commit(); }
};

// Idempotent: safe to call from blur, pointerdown and keys.
VT.Editor.prototype.commit = function () {
  if (!this.nodeId) return;
  var id = this.nodeId, isNew = this.isNew;
  this.nodeId = null;
  this.isNew = false;
  this.app.ui.editingId = null;
  this.app.presence.release(id);
  this.ta.style.display = 'none';
  if (document.activeElement === this.ta) this.ta.blur();
  var text = this.app.model.textOf(id);
  if (isNew && text.trim() === '') {
    this.app.model.apply({ type: 'removeNode', id: id });
    if (this.app.ui.selection && this.app.ui.selection.id === id) this.app.ui.selection = null;
  } else {
    this.app.ui.selection = { kind: 'node', id: id };
  }
  this.app.requestRender();
};
