// Reusable context menu (right-click menu). No knowledge of the drawing: callers pass items.
//
//   var menu = new VT.ContextMenu();
//   menu.show(clientX, clientY, items);
//   item = { label, key?, shortcut?, disabled?, reason?, checked?, danger?, action?, submenu?: [item...] }
//        | { separator: true }
//        | { header: 'text' }                       (a small grey caption)
//
// - Esc closes (the innermost submenu first is not needed: Esc closes everything)
// - a pointer press outside closes it (the press itself still goes through to the page)
// - a disabled item is greyed, shows `reason` as its tooltip and does nothing when clicked
//   (the menu stays open); shortcut hints sit on the right; a submenu opens to the right
//   on hover or click (to the left if there is no room)
// - each element carries data-key (item.key) so a test or a user script can address it
// - `onClose` / `beforeAction` hooks: beforeAction runs right before an item's action (the
//   app uses it to close the current undo step so one menu command = one Ctrl+Z)
var VT = window.VT || (window.VT = {});

VT.ContextMenu = function () {
  this.root = null;
  this.beforeAction = null;
  this.onClose = null;
  var self = this;
  // capture phase: runs before the page's own handlers, never blocks them
  window.addEventListener('pointerdown', function (e) {
    if (self.root && !self.root.contains(e.target)) self.close();
  }, true);
  window.addEventListener('keydown', function (e) {
    if (self.root && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); self.close(); }
  }, true);
  window.addEventListener('blur', function () { self.close(); });
  window.addEventListener('resize', function () { self.close(); });
};

VT.ContextMenu.prototype.isOpen = function () { return !!this.root; };

VT.ContextMenu.prototype.close = function () {
  if (!this.root) return;
  this.root.parentNode.removeChild(this.root);
  this.root = null;
  if (this.onClose) this.onClose();
};

VT.ContextMenu.prototype.show = function (x, y, items) {
  this.close();
  var self = this;
  var root = document.createElement('div');
  root.className = 'ctx-root';
  root.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  root.addEventListener('mousedown', function (e) { e.preventDefault(); }); // keep focus where it is
  this.root = root;
  var panel = this.build(items, 0);
  root.appendChild(panel);
  document.body.appendChild(root);
  this.place(panel, x, y);
  void self;
};

// Put a panel at (x, y) (viewport coordinates), moved back inside the window if needed.
VT.ContextMenu.prototype.place = function (panel, x, y) {
  var vw = window.innerWidth, vh = window.innerHeight;
  panel.style.left = '0px';
  panel.style.top = '0px';
  var r = panel.getBoundingClientRect();
  var left = x, top = y;
  if (left + r.width > vw - 4) left = Math.max(4, vw - r.width - 4);
  if (top + r.height > vh - 4) top = Math.max(4, vh - r.height - 4);
  panel.style.left = left + 'px';
  panel.style.top = top + 'px';
};

VT.ContextMenu.prototype.build = function (items, depth) {
  var self = this;
  var panel = document.createElement('div');
  panel.className = 'ctx-menu';
  panel.setAttribute('role', 'menu');
  panel.setAttribute('data-depth', String(depth));
  items.forEach(function (it) {
    if (!it) return;
    if (it.separator) {
      var sp = document.createElement('div');
      sp.className = 'ctx-sep';
      panel.appendChild(sp);
      return;
    }
    if (it.header) {
      var hd = document.createElement('div');
      hd.className = 'ctx-header';
      hd.textContent = it.header;
      panel.appendChild(hd);
      return;
    }
    var row = document.createElement('div');
    row.className = 'ctx-item' + (it.disabled ? ' disabled' : '') + (it.danger ? ' danger' : '');
    row.setAttribute('role', 'menuitem');
    if (it.key) row.setAttribute('data-key', it.key);
    if (it.disabled) { row.setAttribute('aria-disabled', 'true'); if (it.reason) row.title = it.reason; }
    var mark = document.createElement('span');
    mark.className = 'ctx-check';
    mark.textContent = it.checked ? '✓' : '';
    row.appendChild(mark);
    if (it.swatch !== undefined) {
      var sw = document.createElement('span');
      sw.className = 'ctx-swatch';
      sw.style.background = it.swatch || '#fff';
      row.appendChild(sw);
    }
    var label = document.createElement('span');
    label.className = 'ctx-label';
    label.textContent = it.label;
    row.appendChild(label);
    var hint = document.createElement('span');
    hint.className = 'ctx-hint';
    hint.textContent = it.submenu ? '▶' : (it.shortcut || '');
    row.appendChild(hint);
    if (it.submenu) {
      var sub = self.build(it.submenu, depth + 1);
      sub.classList.add('ctx-sub');
      sub.style.display = 'none';
      row.appendChild(sub);
      var open = function () {
        self.closeSiblings(panel, row);
        if (it.disabled) return;
        sub.style.display = 'block';
        var pr = row.getBoundingClientRect();
        sub.style.left = '0px'; sub.style.top = '0px';
        var sr = sub.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight;
        var left = pr.right - 2, top = pr.top - 4;
        if (left + sr.width > vw - 4) left = Math.max(4, pr.left - sr.width + 2);
        if (top + sr.height > vh - 4) top = Math.max(4, vh - sr.height - 4);
        sub.style.left = left + 'px';
        sub.style.top = top + 'px';
        row.classList.add('open');
      };
      row.addEventListener('mouseenter', open);
      row.addEventListener('click', function (e) { if (!sub.contains(e.target)) open(); });
    } else {
      row.addEventListener('mouseenter', function () { self.closeSiblings(panel, row); });
      row.addEventListener('click', function (e) {
        e.stopPropagation();
        if (it.disabled) return;
        self.close();
        if (self.beforeAction) self.beforeAction(it);
        if (it.action) it.action();
      });
    }
    panel.appendChild(row);
  });
  return panel;
};

// Hovering another row of the same panel closes the submenus opened from this panel.
VT.ContextMenu.prototype.closeSiblings = function (panel, except) {
  var rows = panel.children;
  for (var i = 0; i < rows.length; i++) {
    if (rows[i] === except || !rows[i].classList.contains('open')) continue;
    rows[i].classList.remove('open');
    var s = rows[i].querySelector(':scope > .ctx-sub');
    if (s) s.style.display = 'none';
  }
};
