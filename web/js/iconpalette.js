// The icon palette (slice I1): a panel at the right edge with the bundled icons (category tabs + search by Japanese /
// English name) and "マイアイコン" (SVGs the user imported). Click an icon = place it in the middle of the view (a little
// cascaded, so several clicks do not stack); drag one onto the sheet = place it there. The panel stays open, so many
// icons can be placed in a row. Opened by the toolbar button, the canvas menu "アイコンを置く…" and a node's menu.
var VT = window.VT || (window.VT = {});

VT.IconPalette = (function () {
  var P = { MIME: 'application/x-vthink-icon', cat: '', query: '', root: null };

  function el(tag, cls, parent, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function norm(s) { return String(s || '').normalize('NFKC').toLowerCase(); }

  P.build = function () {
    var root = P.root = el('div', null, document.body);
    root.id = 'icon-panel';
    root.style.display = 'none';
    var head = el('div', 'ip-head', root);
    el('b', null, head, 'アイコン');
    P.count = el('span', 'ip-count', head);
    var close = el('button', 'ip-close', head, '✕');
    close.type = 'button'; close.title = '閉じる'; close.addEventListener('click', function () { P.close(); });
    var search = P.search = el('input', 'ip-search', root);
    search.type = 'search'; search.placeholder = '検索（日本語名・英名）'; search.autocomplete = 'off'; search.spellcheck = false;
    search.addEventListener('input', function () { P.query = norm(search.value.trim()); P.refresh(); });
    search.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Escape') P.close(); }); // typing must not trigger sheet shortcuts
    P.tabs = el('div', 'ip-tabs', root);
    P.grid = el('div', 'ip-grid', root);
    var foot = el('div', 'ip-foot', root);
    var imp = el('button', 'ip-import', foot, 'SVG を取り込む…');
    imp.type = 'button'; imp.title = '自分の SVG を選んで「マイアイコン」に登録する（サニタイズして取り込む）';
    var file = P.file = el('input', null, foot);
    file.type = 'file'; file.accept = '.svg,image/svg+xml'; file.multiple = true; file.style.display = 'none';
    imp.addEventListener('click', function () { file.value = ''; file.click(); });
    file.addEventListener('change', function () { P.importFiles(Array.prototype.slice.call(file.files || [])); });
    el('div', 'ip-hint', foot, 'クリック: 真ん中に置く ／ ドラッグ: 好きな位置へ ／ 置いた後は右クリックで色・ラベル');
    // dropping an icon from the panel onto the sheet
    window.addEventListener('drop', function (e) {
      var dt = e.dataTransfer;
      if (!dt || Array.prototype.indexOf.call(dt.types || [], P.MIME) < 0) return;
      if (e.target && e.target.closest && e.target.closest('#icon-panel')) return;
      var d; try { d = JSON.parse(dt.getData(P.MIME)); } catch (x) { return; }
      var wp = VT.Attach.clientToWorld({ x: e.clientX, y: e.clientY });
      P.placeDropped(d, wp);
    });
  };

  // the label of a placed bundled icon: its name, a "A／B" name on two lines (narrower under the icon)
  P.labelOf = function (name) { return String(name || '').replace(/／/g, '\n'); };

  P.placeDropped = function (d, wp) {
    var I = VT.Icons;
    if (d.kind === 'mine') { var m = I.mine().filter(function (x) { return x.id === d.id; })[0]; if (m) I.placeMine(m, wp.x, wp.y); }
    else if (I.isId(d.id)) I.place(d.id, P.labelOf(d.name), wp.x, wp.y);
  };
  P.placeClicked = function (d) {
    var I = VT.Icons;
    if (d.kind === 'mine') { var m = I.mine().filter(function (x) { return x.id === d.id; })[0]; if (m) I.placeMine(m); }
    else if (I.isId(d.id)) I.placeAtCenter(d.id, P.labelOf(d.name));
  };

  P.importFiles = function (files) {
    var I = VT.Icons, i = 0, n = 0;
    (function next() {
      if (i >= files.length) { if (n) VT.app.toast(n + ' 個をマイアイコンに登録しました'); return; }
      var f = files[i++];
      if (f.size > 4 * VT.SvgSanitize.MAX_BYTES) { VT.app.toast('「' + f.name + '」は大きすぎます'); next(); return; }
      f.text().then(function (raw) {
        var name = (f.name || 'icon').replace(/\.svg$/i, '') || 'icon', p = VT.SvgSanitize.parse(raw);
        if (!p.ok) { VT.app.toast('「' + name + '」を取り込めませんでした（' + p.error + '）'); return; }
        I.addMine(name, VT.SvgSanitize.serialize(p.spec, p.viewBox)); n++;
        P.cat = 'mine'; P.refresh();
      }).then(next);
    })();
  };

  function item(parent, d, thumb, label, tip) {
    var b = el('button', 'ip-item', parent);
    b.type = 'button'; b.draggable = true; b.title = tip; b.setAttribute('data-icon', d.id);
    b.appendChild(thumb);
    el('span', 'ip-name', b, label);
    b.addEventListener('click', function () { P.placeClicked(d); });
    b.addEventListener('dragstart', function (e) {
      e.dataTransfer.setData(P.MIME, JSON.stringify(d));
      e.dataTransfer.effectAllowed = 'copy';
    });
    return b;
  }

  P.refresh = function () {
    if (!P.root) return;
    var I = VT.Icons, cat = I.catalog, mine = I.mine(), q = P.query;
    // tabs
    while (P.tabs.firstChild) P.tabs.removeChild(P.tabs.firstChild);
    var tabs = [['', 'すべて']].concat((cat ? cat.categories : []).map(function (c) { return [c.id, c.label]; }), [['mine', 'マイアイコン（' + mine.length + '）']]);
    tabs.forEach(function (t) {
      var b = el('button', 'ip-tab' + (P.cat === t[0] ? ' active' : ''), P.tabs, t[1]);
      b.type = 'button'; b.setAttribute('data-cat', t[0] || 'all');
      b.addEventListener('click', function () { P.cat = t[0]; P.refresh(); });
    });
    // grid
    while (P.grid.firstChild) P.grid.removeChild(P.grid.firstChild);
    var shown = 0, labels = {}, bare = {};
    if (cat) cat.categories.forEach(function (c) { labels[c.id] = c.label; if (c.bare) bare[c.id] = true; });
    if (cat && P.cat !== 'mine') {
      cat.icons.forEach(function (ic) {
        if (P.cat && ic.category !== P.cat) return;
        // kw: extra search words some icons carry (感情: 怒り, だめ, OK ...)
        if (q && norm([ic.ja, ic.name, ic.id, ic.kw || '', labels[ic.category]].join(' ')).indexOf(q) < 0) return;
        var img = document.createElement('img');
        img.src = '/icons/svg/' + ic.file; img.loading = 'lazy'; img.draggable = false; img.alt = '';
        var nm = ic.ja || ic.name;
        // a "bare" category (矢印: PowerPoint-style block arrows, 感情) is placed without a label under it
        item(P.grid, { kind: 'builtin', id: ic.id, name: bare[ic.category] ? '' : nm }, img, nm, nm + '（' + ic.name + '）');
        shown++;
      });
    }
    if (!P.cat || P.cat === 'mine') {
      mine.forEach(function (m) {
        if (q && norm(m.name).indexOf(q) < 0) return;
        var p = VT.SvgSanitize.parse(m.text);
        if (!p.ok) return;
        var svg = document.createElementNS(VT.SvgSanitize.NS, 'svg');
        svg.setAttribute('viewBox', p.viewBox.join(' ')); svg.setAttribute('class', 'ip-thumb');
        svg.appendChild(VT.SvgSanitize.build(p.spec, { prefix: 'ip' + m.id + '-' }));
        var b = item(P.grid, { kind: 'mine', id: m.id, name: m.name }, svg, m.name, m.name + '（マイアイコン）');
        b.classList.add('ip-mine');
        var del = el('span', 'ip-del', b, '×');
        del.title = 'マイアイコンから外す';
        del.addEventListener('click', function (e) { e.stopPropagation(); I.removeMine(m.id); });
        shown++;
      });
    }
    if (!shown) el('div', 'ip-empty', P.grid, P.cat === 'mine' && !mine.length ? 'まだありません。下の「SVG を取り込む…」か、置いた SVG を右クリック→マイアイコンに登録' : '見つかりません');
    P.count.textContent = shown + ' 件';
  };

  P.open = function () {
    if (!P.root) P.build();
    P.root.style.display = 'flex';
    VT.Icons.loadCatalog().then(function () { P.refresh(); });
    P.refresh();
    var b = document.getElementById('btn-icons'); if (b) b.classList.add('on');
  };
  P.close = function () {
    if (P.root) P.root.style.display = 'none';
    var b = document.getElementById('btn-icons'); if (b) b.classList.remove('on');
  };
  P.toggle = function () { if (P.root && P.root.style.display !== 'none') P.close(); else P.open(); };

  document.addEventListener('DOMContentLoaded', function () {
    var b = document.getElementById('btn-icons');
    if (b) b.addEventListener('click', function () { P.toggle(); });
  });
  return P;
})();
