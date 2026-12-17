// Hover zoom: while the drawing is zoomed out so far that a node's text cannot be read, resting the mouse on the node shows it
// large, in front of everything. Looking only: nothing here touches the document, the undo steps, the other people's screens or a
// copied picture, so it also works while the server is out of reach (viewonly.js).
//
//   too small?   decided per node: (its text size) x (zoom) < MIN_PX. A node whose text mixes sizes counts by the size in the middle of
//                its characters (half of them are that size or smaller), so a short heading or a small note does not decide alone.
//   what         a copy of the drawn element: a node, a table, the text of a line, the title strip of a group. Nothing that only a
//                selected / hovered node shows. Nodes without text (pictures, icons without a label) have none.
//   how large    the text becomes SHOW_PX on the screen. Larger than MAX_PART of the screen: only the part around the mouse is shown,
//                and it follows the mouse.
//   where        over the node, moved inwards at the edges of the screen. On a plate in the colour of the sheet (some nodes have
//                no background). The mouse goes through it: clicks, drags and the wheel reach what lies below.
//
// The copy lives in a closed shadow tree outside #canvas, with the page's rules inside: its ids, classes and data-* never meet
// those of the drawing (hit tests, url(#...) references, querySelector, clipimage.js).
var VT = window.VT || (window.VT = {});

VT.HoverZoom = (function () {
  // ---- to tune by feel ----
  var H = {
    MIN_PX: 9,      // text smaller than this on the screen is "too small to read"
    SHOW_PX: 14,    // the size it is shown at
    DELAY_MS: 150,  // the mouse rests this long
    MAX_PART: 0.6   // at most this part of the screen's width / height
  };
  var PAD = 8, EDGE = 6;  // px: around the copy; to the edge of the screen
  var NS = 'http://www.w3.org/2000/svg';
  // not part of what is shown (besides clipimage.js STRIP): marks for the mouse, HTML pages' wheel shield
  var DROP = '.gk-act:not(.folded), .tb-bound, .dv-shield, .render-failed-mark';
  // text that does not decide whether the node can be read: marks, hints, column letters, small print of a file
  var MINOR = 'title, .gk-act, .avatar-mark, .badge, .group-layout-tag, .tb-hdr-text, .tb-grip-icon, .placeholder, .cls-hint, .icon-art, .icon-missing-mark, .att-ext, .att-size, .att-gen, .att-thumb-line, .att-guest-mark, .render-failed-mark';
  var STATES = ['selected', 'editing', 'locked', 'drop-target', 'link-target', 'gk-dragged', 'reconnecting'];
  var MAX_TEXTS = 2000;   // text pieces looked at to find the size
  var FOLLOW_MS = 200;    // the copy follows a change of the sheet at most this often (someone may be dragging; a large table takes 60 ms)

  var app = null, host = null, root = null, svg = null, world = null, sheet = null, ruleCount = -1;
  var timer = 0, later = 0, at = null;  // at: where the mouse is (client px), null = not on the drawing
  var lastCam = '';
  var cur = null;                     // what is shown: {key, kind, id, size, box (world), cam}

  // ---------- what is under the mouse ----------
  // -> {kind: 'node' | 'table' | 'group' | 'edge', id} or null
  function under(target) {
    if (!target || !app.svg.contains(target)) return null;
    var h = app.interaction.hit(target), id = h.tableId || h.nodeId;
    if (h.edgeId) return { kind: 'edge', id: h.edgeId };
    if (!id) return null;
    id = VT.Table.baseId(id);
    var n = app.model.node(id);
    return n ? { kind: n.type === 'group' ? 'group' : n.type === 'table' ? 'table' : 'node', id: id } : app.model.edge(id) ? { kind: 'edge', id: id } : null;
  }
  // the drawn element and the parts of it that are shown (null = all of it)
  function drawn(t) {
    var v = app.view, g;
    if (t.kind === 'edge') { g = v.edgeEls[t.id]; return g && g._label && g._lg.style.display !== 'none' ? { el: g, parts: [g._lg] } : null; }
    if (t.kind === 'group') { g = v.groupEls[t.id]; return g && !g.classList.contains('imggroup') ? { el: g, parts: [g.childNodes[1], g.childNodes[2], g.childNodes[5]] } : null; }
    g = t.kind === 'table' ? (v.tableEls[t.id] || {}).g : v.nodeEls[t.id];
    return g ? { el: g, parts: null } : null;
  }
  // the text size of what is shown, in the drawing's own units (px at 100 %); 0 = no text
  function textSize(d) {
    var by = {}, total = 0, seen = new Map(), texts = 0;
    (d.parts || [d.el]).forEach(function (el) {
      var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), t;
      while ((t = w.nextNode()) && texts < MAX_TEXTS) {
        var chars = t.data.replace(/[\s​]+/g, '').length, p = t.parentNode, size;
        if (!chars) continue;
        texts++;
        size = seen.get(p);
        if (size === undefined) {
          size = p.closest(MINOR) || p.closest('svg') !== app.svg || !p.getClientRects().length ? 0 : parseFloat(getComputedStyle(p).fontSize) || 0;
          seen.set(p, size);
        }
        if (size) { by[size] = (by[size] || 0) + chars; total += chars; }
      }
    });
    var sizes = Object.keys(by).map(Number).sort(function (a, b) { return a - b; }), sum = 0;
    for (var i = 0; i < sizes.length; i++) { sum += by[sizes[i]]; if (sum * 2 >= total) return sizes[i]; }
    return 0;
  }

  // ---------- the copy ----------
  function pageRules() { // the page's CSS for the shadow tree; made again when a rule was added
    var lists = [], n = 0;
    Array.prototype.forEach.call(document.styleSheets, function (s) { try { lists.push(s.cssRules); n += s.cssRules.length; } catch (e) { /* another origin's */ } });
    if (n === ruleCount) return;
    ruleCount = n;
    sheet.replaceSync(lists.map(function (l) { return Array.prototype.map.call(l, function (r) { return r.cssText; }).join('\n'); }).join('\n'));
  }
  function build() {
    host = document.createElement('div');
    host.id = 'hover-zoom';
    host.className = 'view-ok'; // also while the server is out of reach (viewonly.js)
    host.style.cssText = 'position:fixed;left:0;top:0;display:none;z-index:36;pointer-events:none;box-sizing:border-box;overflow:hidden;' +
      'background:#f7f7f4;border-radius:8px;box-shadow:0 0 0 1px rgba(60,70,90,.35),0 6px 22px rgba(20,30,50,.35);user-select:none';
    root = host.attachShadow({ mode: 'closed' });
    sheet = new CSSStyleSheet();
    var own = new CSSStyleSheet();
    own.replaceSync('*{pointer-events:none !important}');
    root.adoptedStyleSheets = [sheet, own];
    svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('style', 'display:block;width:100%;height:100%');
    root.appendChild(svg);
    document.body.appendChild(host);
  }
  function copyOf(t, d) {
    var g = d.el.cloneNode(!d.parts), out = document.createElementNS(NS, 'g');
    if (d.parts) d.parts.forEach(function (p) { g.appendChild(p.cloneNode(true)); });
    STATES.forEach(function (c) { g.classList.remove(c); });
    Array.prototype.forEach.call(g.querySelectorAll(VT.ClipImage.STRIP + ', ' + DROP), function (el) { el.remove(); });
    out.appendChild(g);
    // what a derived group draws for this member alone (the line under a topic)
    if (t.kind === 'node') Array.prototype.forEach.call(app.view.layerGroups.querySelectorAll('.mm-under[data-members="' + CSS.escape(t.id) + '"]'), function (el) { out.appendChild(el.cloneNode(true)); });
    return out;
  }
  function copyScroll() { // a page with its own scrollbar shows the same place
    var d = cur && drawn(cur), from = d ? d.el.querySelectorAll('.dv-md') : [], to = from.length ? world.querySelectorAll('.dv-md') : [];
    for (var i = 0; i < to.length; i++) { to[i].scrollTop = from[i].scrollTop; to[i].scrollLeft = from[i].scrollLeft; }
  }

  // ---------- showing ----------
  function blocked() {
    return !at || !!app.interaction.mode || app.editor.isEditing() || !!(app.menus && app.menus.menu.isOpen());
  }
  function show(t) {
    var d = drawn(t), size = d ? textSize(d) : 0;
    if (!size || size * app.camera.k >= H.MIN_PX) return hide();
    if (!host) build();
    pageRules();
    if (world) world.remove();
    world = copyOf(t, d);
    world.removeAttribute('transform');
    host.style.display = '';
    svg.appendChild(world);
    var b = world.getBBox();
    if (!(b.width > 0 && b.height > 0)) return hide();
    cur = { kind: t.kind, id: t.id, size: size, box: b };
    place();
    copyScroll();
  }
  // where along one axis: s / len = the node on the screen, full = its length enlarged, m = the mouse, view = the screen's length
  // -> {pos, len, off} (off: how much of the enlarged copy is cut off before the part shown)
  function along(s, len, full, m, view) {
    var max = Math.round(view * H.MAX_PART), w = Math.min(full + PAD * 2, max), cut = full + PAD * 2 > max;
    var mid = cut || m < s - EDGE || m > s + len + EDGE ? m : s + len / 2; // over the node; a part, or a text far along its line / frame: at the mouse
    var pos = Math.max(EDGE, Math.min(view - EDGE - w, mid - w / 2)), off = -PAD;
    if (cut) off = Math.max(-PAD, Math.min(full + PAD - w, (m - s) / len * full - (m - pos))); // the place under the mouse stays under it
    return { pos: pos, len: w, off: off };
  }
  function place() {
    var c = app.camera, r = app.svg.getBoundingClientRect(), b = cur.box, S = H.SHOW_PX / cur.size;
    var x = along(b.x * c.k + c.x, b.width * c.k, b.width * S, at.x - r.left, r.width);
    var y = along(b.y * c.k + c.y, b.height * c.k, b.height * S, at.y - r.top, r.height);
    host.style.width = x.len + 'px'; host.style.height = y.len + 'px';
    host.style.transform = 'translate(' + (r.left + x.pos) + 'px,' + (r.top + y.pos) + 'px)';
    world.setAttribute('transform', 'translate(' + (-x.off - b.x * S) + ',' + (-y.off - b.y * S) + ') scale(' + S + ')');
    cur.cam = c.x + ',' + c.y + ',' + c.k;
  }
  function hide() {
    if (!cur && !(host && host.style.display === '')) return;
    cur = null;
    host.style.display = 'none';
    if (world) { world.remove(); world = null; }
  }

  // ---------- when ----------
  function arm() {
    clearTimeout(timer);
    timer = setTimeout(function () {
      if (blocked()) return;
      var t = under(document.elementFromPoint(at.x, at.y));
      if (t) show(t);
    }, H.DELAY_MS);
  }
  function leave() { at = null; clearTimeout(timer); hide(); }
  function onMove(e) {
    if (e.pointerType === 'touch') return;
    if (e.buttons) return leave();
    at = { x: e.clientX, y: e.clientY };
    if (cur) {
      var t = under(e.target);
      if (t && t.id === cur.id) { place(); return; }
      hide();
    }
    arm();
  }
  // after every draw: gone when a gesture or an edit began; after a zoom / a move of the screen the mouse has to rest again
  function drawnAgain() {
    if (cur ? blocked() : !at) { if (cur) hide(); return; }
    var c = app.camera, cam = c.x + ',' + c.y + ',' + c.k;
    if (cam === (cur ? cur.cam : lastCam)) return;
    lastCam = cam;
    hide();
    arm();
  }
  function changed() { // the sheet changed (also by someone else): what is shown follows
    if (!cur || later) return;
    later = setTimeout(function () {
      later = 0;
      if (!cur || blocked()) return;
      var t = under(document.elementFromPoint(at.x, at.y));
      if (t && t.id === cur.id) show(t); else { hide(); arm(); }
    }, FOLLOW_MS);
  }

  H.attach = function (a) {
    app = a;
    var s = app.svg;
    s.addEventListener('pointermove', onMove);
    s.addEventListener('pointerover', onMove); // entering an HTML page: no moves are reported inside it
    s.addEventListener('pointerleave', leave);
    s.addEventListener('pointerdown', leave);
    s.addEventListener('pointerup', function (e) { if (e.pointerType !== 'touch') { at = { x: e.clientX, y: e.clientY }; arm(); } });
    s.addEventListener('scroll', function () { if (cur) copyScroll(); }, true);
    app.afterRender(drawnAgain);
    app.model.onChange(changed);
  };
  // for the tests: what is shown now (the shadow tree is closed)
  H.shown = function () {
    if (!cur) return null;
    var r = host.getBoundingClientRect();
    return { kind: cur.kind, id: cur.id, size: cur.size, x: r.left, y: r.top, w: r.width, h: r.height, text: world.textContent, root: root };
  };
  return H;
})();

VT.HoverZoom.attach(VT.app);
