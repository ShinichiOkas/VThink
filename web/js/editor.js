// Text editing overlay: an HTML textarea placed over the node being edited.
// Enter = commit, Shift+Enter = newline, Esc or clicking outside = commit.
// A node created just now and left empty is removed on commit.
// The same overlay edits an edge's label (beginEdge): it sits on the line's midpoint,
// every keystroke is synced, and a blank label means "no label".
var VT = window.VT || (window.VT = {});

VT.Editor = function (app, textarea) {
  this.app = app;
  this.ta = textarea;
  this.nodeId = null;
  this.edgeId = null; // set while editing an edge label instead of a box
  this.isNew = false;
  var self = this;
  textarea.addEventListener('input', function () { self.onInput(); });
  textarea.addEventListener('keydown', function (e) { self.onKeyDown(e); });
  textarea.addEventListener('blur', function () { self.commit(); });
  // keep canvas interactions from firing while the pointer is on the editor
  textarea.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  textarea.addEventListener('wheel', function (e) { e.stopPropagation(); });
};

VT.Editor.prototype.isEditing = function () { return this.nodeId !== null || !!this.edgeId; };

VT.Editor.prototype.begin = function (nodeId, isNew) {
  if (this.isEditing()) this.commit();
  var n = this.app.model.node(nodeId); // a table's cell is a node too (derived part, table.js)
  if (!n) return;
  if (n.type === 'row' || n.type === 'col') return; // nothing to type into
  if (n.type === 'image' || n.type === 'file') { VT.Attach.open(nodeId); return; } // no text to edit: open / download
  if (this.app.deniedByLock(nodeId)) return; // someone else is moving/editing it
  this.app.presence.acquire(nodeId, 'edit');
  this.nodeId = nodeId;
  this.isNew = !!isNew;
  this.app.ui.editingId = nodeId;
  this.ta.value = this.app.model.textOf(nodeId);
  this.ta.style.display = 'block';
  this.position();
  this.app.requestRender();
  var ta = this.ta, self = this;
  setTimeout(function () {
    if (self.nodeId !== nodeId) return; // already committed (a quick next click)
    ta.focus();
    // a new box (or one still called "no name"): the whole text is selected, so typing replaces it
    if (isNew || ta.value === VT.DEFAULT_TEXT) ta.setSelectionRange(0, ta.value.length);
    else ta.setSelectionRange(ta.value.length, ta.value.length);
  }, 0);
};

// ---------- edge labels (spec 3.1, Q5): same textarea, placed on the line's midpoint ----------
VT.Editor.prototype.beginEdge = function (edgeId) {
  if (this.isEditing()) this.commit();
  var e = this.app.model.edge(edgeId);
  if (!e) return;
  if (this.app.deniedByLock(edgeId)) return; // someone else is editing this label
  this.app.presence.acquire(edgeId, 'edit');
  this.edgeId = edgeId;
  this.app.ui.editingEdgeId = edgeId;
  this.app.sel.only('edge', edgeId);
  this.ta.value = e.label || '';
  this.ta.classList.add('edge-label-editor');
  this.ta.style.display = 'block';
  this.position();
  this.app.requestRender();
  var ta = this.ta;
  setTimeout(function () {
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }, 0);
};

VT.Editor.prototype.positionEdge = function () {
  var model = this.app.model, e = model.edge(this.edgeId);
  var p = e && VT.Geo.edgePoints(model, e);
  if (!p) return;
  var cam = this.app.camera, T = VT.Text, s = this.ta.style;
  var b = VT.Geo.labelBox(p, this.ta.value);
  var w = b.w + 16, h = b.h + 6; // room for the caret and the border
  s.left = ((b.cx - w / 2) * cam.k + cam.x) + 'px';
  s.top = ((b.cy - h / 2) * cam.k + cam.y) + 'px';
  s.width = (w * cam.k) + 'px';
  s.height = (h * cam.k) + 'px';
  s.fontSize = (T.FONT_SIZE * cam.k) + 'px';
  s.lineHeight = (T.LINE_H * cam.k) + 'px';
  s.fontFamily = s.fontWeight = s.fontStyle = s.textDecoration = s.color = '';
  s.padding = (1 * cam.k) + 'px ' + (4 * cam.k) + 'px';
};

VT.Editor.prototype.commitEdge = function () {
  var id = this.edgeId;
  this.edgeId = null;
  this.app.ui.editingEdgeId = null;
  this.app.presence.release(id);
  this.ta.style.display = 'none';
  this.ta.classList.remove('edge-label-editor');
  if (document.activeElement === this.ta) this.ta.blur();
  var e = this.app.model.edge(id);
  if (e && (e.label || '').trim() === '' && e.label !== '') {
    this.app.model.apply({ type: 'updateEdge', id: id, patch: { label: '' } }); // blank label = none
  }
  // keep the edge selected so A (arrowheads) / Delete work right after Enter
  if (e) this.app.sel.only('edge', id); else this.app.sel.clear();
  this.app.requestRender();
};

VT.Editor.prototype.position = function () {
  if (this.edgeId) { this.positionEdge(); return; }
  if (!this.nodeId) return;
  var n = this.app.model.node(this.nodeId);
  if (!n) return;
  var cam = this.app.camera, T = VT.Text;
  var s = this.ta.style;
  if (n.type === 'cell') { // a table cell: the textarea covers the cell, text from the top left
    s.textAlign = 'left';
    s.left = (n.x * cam.k + cam.x) + 'px';
    s.top = (n.y * cam.k + cam.y) + 'px';
    s.width = (n.w * cam.k) + 'px';
    s.height = (n.h * cam.k) + 'px';
    s.fontSize = (T.FONT_SIZE * cam.k) + 'px';
    s.lineHeight = (T.LINE_H * cam.k) + 'px';
    s.padding = (VT.Table.PAD_Y * cam.k - 2) + 'px ' + (VT.Table.PAD_X * cam.k - 2) + 'px';
    return;
  }
  if (n.type === 'table') { // the table's name on its title bar
    s.textAlign = 'left';
    s.left = ((n.x + 22) * cam.k + cam.x) + 'px';
    s.top = (n.y * cam.k + cam.y) + 'px';
    s.width = (Math.max(140, Math.min(n.w - 26, 320)) * cam.k) + 'px';
    s.height = (VT.Table.GRIP_H * cam.k) + 'px';
    s.fontSize = (13 * cam.k) + 'px';
    s.lineHeight = (VT.Table.GRIP_H * cam.k - 6) + 'px';
    s.padding = '0 ' + (6 * cam.k) + 'px';
    return;
  }
  if (n.type === 'group') { // the title strip of a group
    var tw = Math.max(160, Math.min(n.w, 320));
    s.left = (n.x * cam.k + cam.x) + 'px';
    s.top = (n.y * cam.k + cam.y) + 'px';
    s.width = (tw * cam.k) + 'px';
    s.height = (VT.Groups.TITLE_H * cam.k) + 'px';
    s.fontSize = (13 * cam.k) + 'px';
    s.lineHeight = (VT.Groups.TITLE_H * cam.k - 6) + 'px';
    s.padding = '0 ' + (6 * cam.k) + 'px';
    s.textAlign = 'left';
    s.fontFamily = s.fontWeight = s.fontStyle = s.textDecoration = s.color = '';
    return;
  }
  s.textAlign = '';
  s.left = (n.x * cam.k + cam.x) + 'px';
  s.top = (n.y * cam.k + cam.y) + 'px';
  s.width = (n.w * cam.k) + 'px';
  s.height = (n.h * cam.k) + 'px';
  var st = T.styleOf(this.app.model.doc.contents[n.contentId]); // the box's own font (text styling lives with the content)
  T.applyTo(this.ta, st, cam.k);
  s.fontSize = (st.size * cam.k) + 'px';
  s.lineHeight = (st.lineH * cam.k) + 'px';
  s.color = st.color;
  var lines = this.ta.value.split('\n').length;
  var padY = Math.max(0, (n.h * cam.k - lines * st.lineH * cam.k) / 2 - 2);
  s.padding = padY + 'px ' + (4 * cam.k) + 'px';
};

VT.Editor.prototype.onInput = function () {
  if (this.edgeId) {
    this.app.model.apply({ type: 'updateEdge', id: this.edgeId, patch: { label: this.ta.value } });
    this.position();
    return;
  }
  if (!this.nodeId) return;
  var model = this.app.model;
  var n = model.node(this.nodeId);
  if (!n) return;
  var text = this.ta.value;
  if (n.type === 'cell') { // text goes to the cell's content (created on its first text); the row grows with the lines
    model.apply({ type: 'setCell', tableId: n.tableId, rowId: n.rowId, colId: n.colId, text: text });
    this.position();
    return;
  }
  if (n.type === 'table') {
    model.apply({ type: 'setText', contentId: n.contentId, text: text.replace(/\n/g, ' ') });
    this.position();
    return;
  }
  if (n.type === 'group') { // a group title: the outline keeps fitting its children
    model.apply({ type: 'setText', contentId: n.contentId, text: text.replace(/\n/g, ' ') });
    this.position();
    return;
  }
  this.applyText(n, text);
  this.position();
};

// Set the text of a box's content; every avatar shows it, so resize them all, each around its own center.
VT.Editor.prototype.applyText = function (n, text) {
  var model = this.app.model;
  var m = VT.Text.measure(text, VT.Text.styleOf(model.doc.contents[n.contentId]));
  var ops = [{ type: 'setText', contentId: n.contentId, text: text }], all = model.doc.nodes;
  for (var id in all) {
    var o = all[id];
    if (o.contentId !== n.contentId || o.type === 'group') continue;
    var cx = o.x + o.w / 2, cy = o.y + o.h / 2; // grow/shrink around the center so the box does not jump
    ops.push({ type: 'updateNode', id: id, patch: { w: m.w, h: m.h, x: cx - m.w / 2, y: cy - m.h / 2 } });
  }
  model.apply({ type: 'batch', ops: ops });
};

VT.Editor.prototype.onKeyDown = function (e) {
  e.stopPropagation(); // global shortcuts (Space, Delete) must not see typing
  if (e.isComposing || e.keyCode === 229) return; // IME composition
  var cell = this.nodeId && VT.Table.parse(this.nodeId);
  if (cell && cell.kind === 'cell' && !this.edgeId) { // spreadsheet-style: Enter = down, Tab = right (Shift+Tab = left), Shift+Enter = new line
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.moveCell(1, 0, false); return; }
    if (e.key === 'Tab') { e.preventDefault(); this.moveCell(0, e.shiftKey ? -1 : 1, true); return; }
  }
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.commit(); }
  else if (e.key === 'Escape') { e.preventDefault(); this.commit(); }
};

// Idempotent: safe to call from blur, pointerdown and keys.
VT.Editor.prototype.commit = function () {
  if (this.edgeId) { this.commitEdge(); return; }
  if (!this.nodeId) return;
  var id = this.nodeId;
  this.nodeId = null;
  this.isNew = false;
  this.app.ui.editingId = null;
  this.app.presence.release(id);
  this.ta.style.display = 'none';
  if (document.activeElement === this.ta) this.ta.blur();
  var text = this.app.model.textOf(id), n = this.app.model.node(id);
  if (n && (n.type === 'cell' || n.type === 'table')) { /* a cell / a table name may stay empty */ }
  else if (n && text.trim() === '') { // never delete on commit: an emptied text goes back to the default
    if (n.type === 'group') this.app.model.apply({ type: 'setText', contentId: n.contentId, text: VT.DEFAULT_TEXT });
    else this.applyText(n, VT.DEFAULT_TEXT);
  }
  if (n) this.app.sel.only('node', id); else this.app.sel.remove('node', id);
  this.app.requestRender();
};

// Table cell editing: Enter / Tab commit this cell and go on in the NEXT cell WITHOUT leaving the
// textarea (no blur, so keys typed right away still land in it). dRow/dCol: step; wrap: Tab runs on
// to the next / previous row. At the end of the table it just commits. One cell = one undo step.
VT.Editor.prototype.moveCell = function (dRow, dCol, wrap) {
  var app = this.app, model = app.model, p = VT.Table.parse(this.nodeId), tn = p && model.node(p.tableId);
  if (!tn || !tn._g) { this.commit(); return; }
  var g = tn._g, r = g.ri[p.rowId] + dRow, c = g.ci[p.colId] + dCol;
  if (wrap && c >= g.cols.length) { c = 0; r++; }
  if (wrap && c < 0) { c = g.cols.length - 1; r--; }
  if (r < 0 || r >= g.rows.length || c < 0 || c >= g.cols.length) { this.commit(); return; }
  var next = VT.Table.cellPid(p.tableId, g.rows[r], g.cols[c]);
  var lk = app.presence.lockedByOther(next);
  if (lk) { this.commit(); app.toast(lk.name + ' さんが編集中のセルです'); return; }
  var prev = this.nodeId;
  app.history.mark();
  app.presence.release(prev);
  app.presence.acquire(next, 'edit');
  this.nodeId = next;
  app.ui.editingId = next;
  app.sel.only('node', next);
  this.ta.value = model.textOf(next);
  this.position();
  this.ta.setSelectionRange(this.ta.value.length, this.ta.value.length);
  app.requestRender();
};
