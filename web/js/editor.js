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
  this.field = 'text'; // which content key a node edit writes (kinds.js `fields`: a class has text / props / ops)
  this.isNew = false;
  var self = this;
  textarea.addEventListener('input', function () { self.onInput(); });
  textarea.addEventListener('keydown', function (e) { self.onKeyDown(e); });
  textarea.addEventListener('blur', function () { self.commit(); if (self.wait) self.standBy(null); });
  textarea.addEventListener('compositionstart', function () { if (self.wait && !self.isEditing()) self.startTyping(); });
  ['copy', 'cut', 'paste'].forEach(function (type) { // standing by: these belong to the sheet (clipboard.js)
    textarea.addEventListener(type, function (e) {
      if (self.wait && !self.isEditing()) self.passOn(e, new ClipboardEvent(type, { clipboardData: e.clipboardData, bubbles: true, cancelable: true }));
    });
  });
  // keep canvas interactions from firing while the pointer is on the editor
  textarea.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  textarea.addEventListener('wheel', function (e) { e.stopPropagation(); });
  // the box / line being edited can disappear under the editor (someone clears the sheet, replaces it, restores a
  // snapshot, deletes a row of the table): close the editor and say so (review A-6)
  if (app.model && app.model.onChange) app.model.onChange(function (op) { self.closeIfGone(op); });
};

// After a change of the model: when what is being edited no longer exists, the editor closes. When someone else's
// change removed it, a toast says so, and the text typed in it is put on the clipboard (it is gone from the sheet).
VT.Editor.prototype.closeIfGone = function (op) {
  if (!this.isEditing() || (op && op.type === 'anim')) return;
  var app = this.app, isEdge = !!this.edgeId;
  var gone = isEdge ? !app.model.edge(this.edgeId) : !app.model.node(this.nodeId);
  if (!gone) return;
  var typed = this.ta.value || '';
  this.commit(); // the node / line is missing: commit writes nothing, it only closes and lets go of the lock
  if (op && op.type === 'local') return; // my own operation: nothing to tell
  var what = isEdge ? '線' : '箱';
  function say(copied) {
    app.toast('ほかの人の操作で、編集中の' + what + 'が消えました' + (copied ? '（打っていた文字はクリップボードに写しました）' : ''));
  }
  var cb = typeof navigator !== 'undefined' && navigator.clipboard;
  if (typed.trim() && cb && cb.writeText) {
    var p;
    try { p = cb.writeText(typed); } catch (e) { p = null; }
    if (p && p.then) p.then(function () { say(true); }, function () { say(false); });
    else say(false);
  } else say(false);
};

VT.Editor.prototype.isEditing = function () { return this.nodeId !== null || !!this.edgeId; };

// field: which content key to edit (a class node has 'text' = name, 'props', 'ops'); default the main text
// opts: now = take the focus at once: keys pressed right after this land in the editor (a key made the box);
//       replace = start empty: what is typed replaces the text (it comes back when nothing was typed)
VT.Editor.prototype.begin = function (nodeId, isNew, field, opts) {
  opts = opts || {};
  var n0 = this.app.model.node(nodeId), k0 = n0 && VT.Kinds.get(n0);
  if (k0 && k0.beforeEdit && k0.beforeEdit(this.app, n0)) return; // the kind opens it its own way (imagegroup.js)
  if (this.isEditing()) this.commit();
  var n = this.app.model.node(nodeId); // a table's cell is a node too (derived part, table.js)
  if (!n) return;
  if (n.type === 'row' || n.type === 'col') return; // nothing to type into
  var kind = VT.Kinds.get(n);
  if (kind.activate) { kind.activate(this.app, nodeId, field); return; } // picture / file: open / download
  if (this.app.deniedByLock(nodeId)) return; // someone else is moving/editing it
  this.app.presence.acquire(nodeId, 'edit');
  this.nodeId = nodeId;
  this.isNew = !!isNew;
  this.field = field && VT.Kinds.fieldsOf(n).indexOf(field) >= 0 && !kind.composite ? field : 'text';
  this.app.ui.editingId = nodeId;
  this.wait = null; // no longer standing by (standBy)
  this.ta.classList.remove('standby');
  this.before = opts.replace ? this.app.model.textOf(nodeId) : null;
  if (opts.replace) { if (this.ta.value) this.ta.value = ''; } // an empty one is left alone: an IME conversion may be running in it
  else this.ta.value = this.field === 'text' ? this.app.model.textOf(nodeId) : VT.Kinds.getField(this.app.model, n, this.field);
  this.ta.style.display = 'block';
  this.position();
  this.app.requestRender();
  var ta = this.ta, self = this;
  function focus() {
    if (self.nodeId !== nodeId) return; // already committed (a quick next click)
    if (document.activeElement !== ta) ta.focus();
    if (opts.replace) return;
    // a new box (or one still called "no name"): the whole text is selected, so typing replaces it
    if (isNew || ta.value === VT.DEFAULT_TEXT || ta.value === VT.Kinds.defaultText(n)) ta.setSelectionRange(0, ta.value.length);
    else ta.setSelectionRange(ta.value.length, ta.value.length);
  }
  if (opts.now || opts.replace) focus(); else setTimeout(focus, 0);
};

// ---------- typing on a selected box (groupkinds.js `typeToEdit`) ----------
// The empty, invisible editor has the focus while box `id` is selected, so the first key typed is already in it. It has to be
// there BEFORE the key: an IME starts a conversion only in a text field that has the focus. Every key that is not text goes on
// to the sheet as if the focus were there. null = nobody stands by.
VT.Editor.prototype.standBy = function (id) {
  if (this.isEditing()) return;
  var ta = this.ta, ae = document.activeElement;
  if (id && ae && ae !== ta && ae !== document.body && !this.app.svg.contains(ae)) id = null; // the focus is in a dialog, the title box ...
  if (!id) {
    if (!this.wait) return;
    this.wait = null;
    ta.classList.remove('standby');
    ta.style.display = 'none';
    if (document.activeElement === ta) ta.blur();
    return;
  }
  this.wait = id;
  var at = VT.toScreen(this.app.camera, this.app.model.node(id)), s = ta.style;
  ta.classList.add('standby');
  s.display = 'block';
  s.left = Math.max(0, Math.min(at.x, window.innerWidth - 60)) + 'px'; // on the screen: the focus must not scroll the page
  s.top = Math.max(0, Math.min(at.y, window.innerHeight - 60)) + 'px';
  s.width = '20px'; s.height = '20px';
  if (document.activeElement !== ta) { ta.value = ''; ta.focus({ preventScroll: true }); }
};
VT.Editor.prototype.startTyping = function () { // the first text for the box standing by; false = someone else holds it
  var id = this.wait;
  this.app.history.mark();
  this.begin(id, false, null, { replace: true });
  return this.nodeId === id;
};
VT.Editor.prototype.waitKey = function (e) {
  var space = e.code === 'Space' && !e.isComposing; // a key of the sheet, also with the IME on
  if (!space && (e.isComposing || e.keyCode === 229)) { this.startTyping(); return; }
  if (!space && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { if (!this.startTyping()) e.preventDefault(); return; }
  this.passOn(e, new KeyboardEvent('keydown', { key: e.key, code: e.code, keyCode: e.keyCode, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey,
    metaKey: e.metaKey, repeat: e.repeat, bubbles: true, cancelable: true }));
};
VT.Editor.prototype.passOn = function (e, copy) { if (!document.body.dispatchEvent(copy)) e.preventDefault(); };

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
  var at = VT.toScreen(cam, { x: b.cx - w / 2, y: b.cy - h / 2 });
  s.left = at.x + 'px';
  s.top = at.y + 'px';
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
  if (VT.FormatBar) VT.FormatBar.sync(this); // the inline B / I / size / colour bar above a rich-text box (richtext.js)
  if (VT.InnerUI) VT.InnerUI.sync(this); // the 「内部ノードにする」 button under the editor while text is selected (innerui.js)
  this.ta.classList.remove('wrapping'); // set again below for a node whose text wraps
  this.ta.style.transform = '';
  if (this.edgeId) { this.positionEdge(); return; }
  if (!this.nodeId) return;
  var n = this.app.model.node(this.nodeId);
  if (!n) return;
  var cam = this.app.camera, T = VT.Text;
  var s = this.ta.style;
  s.overflow = '';
  if (n.type === 'cell') { // a table cell: the textarea covers the cell, text from the top left
    s.textAlign = 'left';
    var atc = VT.toScreen(cam, n);
    s.left = atc.x + 'px';
    s.top = atc.y + 'px';
    s.width = (n.w * cam.k) + 'px';
    s.height = (n.h * cam.k) + 'px';
    s.fontSize = (T.FONT_SIZE * cam.k) + 'px';
    s.lineHeight = (T.LINE_H * cam.k) + 'px';
    s.padding = (VT.Table.PAD_Y * cam.k - 2) + 'px ' + (VT.Table.PAD_X * cam.k - 2) + 'px';
    return;
  }
  if (n.type === 'table') { // the table's name on its title bar
    s.textAlign = 'left';
    var att = VT.toScreen(cam, { x: n.x + 22, y: n.y });
    s.left = att.x + 'px';
    s.top = att.y + 'px';
    s.width = (Math.max(140, Math.min(n.w - 26, 320)) * cam.k) + 'px';
    s.height = (VT.Table.GRIP_H * cam.k) + 'px';
    s.fontSize = (13 * cam.k) + 'px';
    s.lineHeight = (VT.Table.GRIP_H * cam.k - 6) + 'px';
    s.padding = '0 ' + (6 * cam.k) + 'px';
    return;
  }
  if (n.type === 'group') { // the title strip of a group
    var tw = Math.max(160, Math.min(n.w, 320));
    var gx = n.tpos === 'center' ? n.x + Math.max(0, n.w - tw) / 2 : n.x; // title position of a frame: left (default) or middle
    var atg = VT.toScreen(cam, { x: gx, y: n.y });
    s.left = atg.x + 'px';
    s.top = atg.y + 'px';
    s.width = (tw * cam.k) + 'px';
    s.height = (VT.Groups.TITLE_H * cam.k) + 'px';
    s.fontSize = (13 * cam.k) + 'px';
    s.lineHeight = (VT.Groups.TITLE_H * cam.k - 6) + 'px';
    s.padding = '0 ' + (6 * cam.k) + 'px';
    s.textAlign = 'left';
    s.fontFamily = s.fontWeight = s.fontStyle = s.textDecoration = s.color = '';
    return;
  }
  var kind = VT.Kinds.get(n), content = this.app.model.doc.contents[n.contentId] || {};
  if (kind.editor) { // a kind with its own editing area (doc: the whole page, class: one compartment)
    var kst = T.styleOf(content), r = kind.editor(n, this.field, content, kst);
    T.applyTo(this.ta, kst, cam.k);
    s.textAlign = r.align || '';
    var atk = VT.toScreen(cam, r);
    s.left = atk.x + 'px';
    s.top = atk.y + 'px';
    s.width = (r.w * cam.k) + 'px';
    s.height = (r.h * cam.k) + 'px';
    s.fontSize = (r.size * cam.k) + 'px';
    s.lineHeight = (r.lineH * cam.k) + 'px';
    s.fontWeight = r.bold ? '700' : s.fontWeight;
    s.color = kst.color;
    s.padding = (r.padY * cam.k) + 'px ' + (r.padX * cam.k) + 'px';
    s.overflow = r.scroll ? 'auto' : 'hidden';
    return;
  }
  s.textAlign = '';
  var st = T.styleOf(this.app.model.doc.contents[n.contentId]); // the box's own font (text styling lives with the content)
  // a rich-text box shows its RAW markup while editing, which is wider / taller than the drawn text: grow the editor around the node
  var ex = 0, ey = 0, wrapLines = 0, wrapW = 0;
  if (VT.TextRenderers.of(VT.Kinds.get(n)) === VT.TextRenderers.specs.rich) {
    var rm = T.measure(this.ta.value, st), wrap = VT.RichText.wrapOf(n, st);
    var L = wrap ? VT.RichText.layout(this.ta.value, st, VT.Badges ? VT.Badges.leadW(content) : 0, true, false, wrap) : null;
    if (L && L.maxW) { // the text wraps (a long text, a memo / box of manual size): the editor keeps the node width, grows only downwards
      wrapW = L.maxW; // and its text area is exactly as wide as the drawn lines, so it breaks them at the same places
      wrapLines = Math.max(1, Math.round(L.h / st.lineH));
      ey = Math.max(0, Math.max(T.MIN_H, L.h + T.PAD_Y * 2) - n.h);
    } else { ex = Math.max(0, rm.w + 8 - n.w); ey = Math.max(0, rm.h - n.h); }
  }
  var atn = VT.toScreen(cam, { x: n.x - ex / 2, y: n.y - ey / 2 });
  // wrapping text: the text area is laid out at zoom 1 and scaled (a font scaled with the zoom is not exactly as wide, and the
  // lines would break elsewhere than in the drawing, which is measured at zoom 1)
  var k = wrapW ? 1 : cam.k;
  s.left = atn.x + 'px';
  s.top = atn.y + 'px';
  s.width = ((n.w + ex) * k) + 'px';
  s.height = ((n.h + ey) * k) + 'px';
  T.applyTo(this.ta, st, k);
  s.fontSize = (st.size * k) + 'px';
  s.lineHeight = (st.lineH * k) + 'px';
  s.color = st.color;
  var lines = wrapLines || this.ta.value.split('\n').length;
  var padY = Math.max(0, ((n.h + ey) * k - lines * st.lineH * k) / 2 - 2);
  var padX = wrapW ? Math.max(0, (n.w - wrapW) / 2 - 2) : 4 * k; // 2: the border
  s.padding = padY + 'px ' + padX + 'px';
  this.ta.classList.toggle('wrapping', !!wrapW);
  s.transform = wrapW && cam.k !== 1 ? 'scale(' + cam.k + ')' : '';
};

VT.Editor.prototype.onInput = function () {
  if (this.edgeId) {
    this.app.model.apply({ type: 'updateEdge', id: this.edgeId, patch: { label: this.ta.value } });
    this.position();
    return;
  }
  if (!this.nodeId) { // text that came while standing by without a key (dictation, an emoji panel, a committed word)
    var typed = this.ta.value;
    if (!this.wait || !typed.trim() || !this.startTyping()) { this.ta.value = ''; return; }
    this.ta.value = typed;
  }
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
  this.applyText(n, text, this.field);
  this.position();
};

// Set one content key (default the main text) of a node's content; every avatar shows it, so resize
// them all (kinds.js sizeFor: a box re-measures around its own center, doc / class only grow to fit).
VT.Editor.prototype.applyText = function (n, text, field) {
  var model = this.app.model;
  field = field || 'text';
  var merged = Object.assign({}, model.doc.contents[n.contentId]);
  merged[field] = text;
  var ops = [field === 'text' ? { type: 'setText', contentId: n.contentId, text: text } : { type: 'updateContent', id: n.contentId, patch: (function () { var p = {}; p[field] = text; return p; })() }], all = model.doc.nodes;
  for (var id in all) {
    var o = all[id];
    if (o.contentId !== n.contentId || VT.Kinds.get(o).composite) continue;
    var patch = VT.Kinds.sizeFor(o, merged);
    if (patch) ops.push({ type: 'updateNode', id: id, patch: patch });
  }
  model.apply({ type: 'batch', ops: ops });
};

VT.Editor.prototype.onKeyDown = function (e) {
  e.stopPropagation(); // global shortcuts (Space, Delete) must not see typing
  if (this.wait && !this.isEditing()) { this.waitKey(e); return; }
  if (e.isComposing || e.keyCode === 229) return; // IME composition
  if (this.app.groupKinds.editKey(this, e)) return; // inside a derived group (a mind map: Tab = a child)
  var cell = this.nodeId && VT.Table.parse(this.nodeId);
  if (cell && cell.kind === 'cell' && !this.edgeId) { // spreadsheet-style: Enter = down, Tab = right (Shift+Tab = left), Shift+Enter = new line
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.moveCell(1, 0, false); return; }
    if (e.key === 'Tab') { e.preventDefault(); this.moveCell(0, e.shiftKey ? -1 : 1, true); return; }
  }
  var nk = this.nodeId && !this.edgeId ? VT.Kinds.get(this.app.model.node(this.nodeId)) : null;
  if (e.key === 'Enter' && !e.shiftKey) {
    // a plain Enter commits (box, memo, a class's name); in a Markdown page / a class's lists it is a new line and Ctrl+Enter commits
    if (!nk || nk.enterCommits(this.field) || e.ctrlKey || e.metaKey) { e.preventDefault(); this.commit(); }
  }
  else if (e.key === 'Escape') { e.preventDefault(); this.commit(); }
};

// Idempotent: safe to call from blur, pointerdown and keys.
VT.Editor.prototype.commit = function () {
  if (this.edgeId) { this.commitEdge(); return; }
  if (!this.nodeId) return;
  var id = this.nodeId, field = this.field, before = this.before;
  this.before = null;
  this.nodeId = null;
  this.field = 'text';
  this.isNew = false;
  this.app.ui.editingId = null;
  this.app.presence.release(id);
  this.ta.style.display = 'none';
  if (document.activeElement === this.ta) this.ta.blur();
  var text = this.app.model.textOf(id), n = this.app.model.node(id);
  if (n && (n.type === 'cell' || n.type === 'table')) { /* a cell / a table name may stay empty */ }
  else if (n && field === 'text' && text.trim() === '') { // never delete on commit: an emptied text goes back to the kind's default
    if (n.type === 'group') this.app.model.apply({ type: 'setText', contentId: n.contentId, text: VT.DEFAULT_TEXT });
    else this.applyText(n, before || VT.Kinds.defaultText(n));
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
