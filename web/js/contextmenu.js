// Reusable context menu (right-click menu). No knowledge of the drawing: callers pass items.
//
//   var menu = new VT.ContextMenu();
//   menu.show(clientX, clientY, items);
//   item = { label, key?, shortcut?, disabled?, reason?, checked?, danger?, action?, submenu?: [item...], icon?: a small element before the label }
//        | { separator: true }
//        | { header: 'text' }                       (a small grey caption)
//        | { swatchRow: [cell...] }                 (a row of colour cells; cell = { key, label, swatch, checked, action, ... })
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
    if (it.swatchRow) { // a row of colour cells (the colour book): each cell = { key, label, swatch, checked, action, disabled, reason }
      var sr0 = document.createElement('div');
      sr0.className = 'ctx-swatchrow';
      sr0.addEventListener('mouseenter', function () { self.closeSiblings(panel, sr0); });
      it.swatchRow.forEach(function (c) {
        var cell = document.createElement('div');
        cell.className = 'ctx-item ctx-cell' + (c.checked ? ' checked' : '') + (c.disabled ? ' disabled' : ''); // also a .ctx-item: same data-key addressing as a row
        cell.setAttribute('role', 'menuitem');
        if (c.key) cell.setAttribute('data-key', c.key);
        cell.title = c.disabled && c.reason ? c.reason : (c.label || '');
        cell.style.background = c.swatch || '#fff';
        if (c.swatch) cell.setAttribute('data-color', c.swatch);
        var ck = document.createElement('span');
        ck.className = 'ctx-check';
        ck.textContent = c.checked ? '✓' : '';
        cell.appendChild(ck);
        cell.addEventListener('click', function (e) {
          e.stopPropagation();
          if (c.disabled) return;
          self.close();
          if (self.beforeAction) self.beforeAction(c);
          if (c.action) c.action();
        });
        sr0.appendChild(cell);
      });
      panel.appendChild(sr0);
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
    if (it.icon) row.appendChild(it.icon);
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
        row.classList.add('open'); // raises the row above the parent's later rows (CSS z-index), so a submenu is never hit-covered by them
        sub.style.display = 'block';
        self.placeSub(sub, panel, row);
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

// Place the submenu `sub` of `row` (a row of `panel`). It opens to the right of the PARENT PANEL (not the row, so it never
// lies on the parent's own rows); when there is no room it opens to the left of the panel; when neither side fits (a narrow
// window) it takes the roomier side and is clamped inside the window (it may then cover part of the parent, but the open
// row has z-index so the submenu still wins the hit test). Vertically it starts at the row; near the window bottom it grows
// upward (its bottom edge at the row's bottom) and is clamped to the window; a taller-than-window submenu scrolls.
VT.ContextMenu.prototype.placeSub = function (sub, panel, row) {
  var vw = window.innerWidth, vh = window.innerHeight, M = 4;
  sub.style.maxHeight = (vh - 2 * M) + 'px';
  sub.style.overflowY = 'auto';
  sub.style.left = '0px'; sub.style.top = '0px';
  var sr = sub.getBoundingClientRect(), pp = panel.getBoundingClientRect(), pr = row.getBoundingClientRect();
  var right = pp.right - 2, left = pp.left - sr.width + 2, x, dir;
  var okR = right + sr.width <= vw - M, okL = left >= M;
  // keep the direction of the parent (a parent that opened to the left must not send its child back over the grandparent)
  var prefer = panel.getAttribute('data-dir') === 'left' ? 'left' : 'right';
  if (prefer === 'left' && okL) dir = 'left';
  else if (okR) dir = 'right';
  else if (okL) dir = 'left';
  else dir = (vw - pp.right >= pp.left) ? 'right' : 'left';
  if (dir === 'right') x = okR ? right : Math.max(M, vw - M - sr.width);
  else x = okL ? left : M;
  sub.setAttribute('data-dir', dir);
  var y = pr.top - 4;
  if (y + sr.height > vh - M) y = pr.bottom + 4 - sr.height; // grow upward from the row
  y = Math.max(M, Math.min(y, vh - M - sr.height));
  sub.style.left = x + 'px';
  sub.style.top = y + 'px';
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
