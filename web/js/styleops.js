// Style operations (milestone M1, slice S1 + C1): the cheap ways to give many things the same look.
//
//   書式コピー / 書式貼り付け   copy the look of one box / frame / line, paste it onto the selection
//                                (Ctrl+Shift+C / Ctrl+Shift+V, right-click menu). Only the attributes both kinds have
//                                (a box and a line share: frame/line colour, kind of line, width).
//   スタイル（名前付き）          "スタイルとして保存…" stores the look of the selection under a name; "スタイルを適用▶"
//                                applies a stored look to the whole selection in one operation. The stored looks live in the
//                                sheet (Y.Doc top-level map `styles`) = shared by everybody; the standard looks (the meaning
//                                colours: 完了 / 作業中 / 計画 / 別管理 / 注意 / 既定) ship with the app.
//   色見本帳                      every colour menu shows the colours used last, the colours already used in this sheet, and
//                                the standard palette as one row of cells: one click, no OS colour dialog ("その他の色…" keeps it).
//   スタイルバー                  a small floating bar (top right) while something is selected: 背景 / 線・枠 / 文字 colour,
//                                line kind, width, UML (lines: the UML relations and the ends' shapes), スタイル — one level, applies to the whole selection.
//   複製 (Ctrl+Shift+Enter)       an independent copy of the selection (nested frames with everything inside, the lines
//                                between the copied boxes), shifted a little; the copy is selected so pressing it again cascades.
//
// A look is {kind:'node'|'edge', a:{key: value|null}}: null = "back to the original look" (the key is removed), a key that is
// absent is left alone. Node keys: bg bcolor bstyle bwidth (frame / background; a frame's bg is its tint) and tcolor font fsize
// bold italic underline strike (text; boxes only). Edge keys: color style width dir fromHead toHead (the ends' shapes: edgeheads.js).
// Every command is ONE undo step: the callers (menus: beforeAction, keys, the bar) close the current step first, the several
// model.apply calls inside merge into it.
var VT = window.VT || (window.VT = {});

VT.StyleOps = {
  NODE_FRAME: ['bg', 'bcolor', 'bstyle', 'bwidth'],
  NODE_TEXT: ['tcolor', 'font', 'fsize', 'bold', 'italic', 'underline', 'strike'],
  EDGE: ['color', 'style', 'width', 'dir', 'fromHead', 'toHead'],
  NODE_WIDTHS: [0, 1, 4, 6],
  EDGE_WIDTHS: [1, 2, 4, 6],
  HEX: /^#[0-9a-f]{6}$/i,
  RECENT_KEY: 'vthink.recentColors.v1',
  RECENT_MAX: 8,
  SHEET_MAX: 14,
  DUP_DX: 24,
  DUP_DY: 24,

  // The shipped looks (the legend colours of the reference: green = done, blue = in progress, grey = planned,
  // purple = managed elsewhere, red = attention). null resets the key.
  BUILTIN_NODE: [
    { id: 'std-default', name: '既定', a: { bg: null, bcolor: null, bstyle: null, bwidth: null, tcolor: null } },
    { id: 'std-done', name: '完了（緑）', a: { bg: '#e3f2e1', bcolor: '#2e7d32', bstyle: null, bwidth: null, tcolor: null } },
    { id: 'std-wip', name: '作業中（青）', a: { bg: '#e1ecf9', bcolor: '#1565c0', bstyle: null, bwidth: null, tcolor: null } },
    { id: 'std-plan', name: '計画（灰）', a: { bg: '#eeeeee', bcolor: '#616161', bstyle: 'dashed', bwidth: null, tcolor: null } },
    { id: 'std-other', name: '別管理（紫）', a: { bg: '#f3e5f5', bcolor: '#7b1fa2', bstyle: null, bwidth: null, tcolor: null } },
    { id: 'std-warn', name: '注意（赤）', a: { bg: '#fde7e7', bcolor: '#c62828', bstyle: null, bwidth: null, tcolor: null } }
  ],
  BUILTIN_EDGE: [
    { id: 'std-e-default', name: '既定', a: { color: null, style: null, width: null } },
    { id: 'std-e-done', name: '完了（緑）', a: { color: '#2e7d32', style: null, width: null } },
    { id: 'std-e-wip', name: '作業中（青）', a: { color: '#1565c0', style: null, width: null } },
    { id: 'std-e-plan', name: '計画（灰・破線）', a: { color: '#616161', style: 'dashed', width: null } },
    { id: 'std-e-other', name: '別管理（紫）', a: { color: '#7b1fa2', style: 'dashed', width: null } },
    { id: 'std-e-warn', name: '注意（赤・太）', a: { color: '#c62828', style: null, width: 4 } }
  ],

  pick: function (obj, keys) { // the listed keys that are present in obj
    var out = {};
    keys.forEach(function (k) { if (k in obj) out[k] = obj[k]; });
    return out;
  },
  isEmpty: function (o) { return !o || !Object.keys(o).length; },

  // A node look -> the line attributes both share (a box's frame is the line of a line)
  nodeToEdge: function (a) {
    var out = {}, S = VT.StyleOps;
    if ('bcolor' in a) out.color = a.bcolor;
    if ('bstyle' in a) out.style = a.bstyle;
    if ('bwidth' in a) { var w = a.bwidth; if (w == null) out.width = null; else if (S.EDGE_WIDTHS.indexOf(Number(w)) >= 0) out.width = Number(w); }
    return out;
  },
  // A line look -> the frame attributes of a box
  edgeToNode: function (a) {
    var out = {}, S = VT.StyleOps;
    if ('color' in a) out.bcolor = a.color;
    if ('style' in a) out.bstyle = a.style;
    if ('width' in a) { var w = a.width; if (w == null || Number(w) === 2) out.bwidth = null; else if (S.NODE_WIDTHS.indexOf(Number(w)) >= 0) out.bwidth = Number(w); }
    return out;
  }
};

VT.installStyleOps = function (app) {
  var S = VT.StyleOps, G = VT.Groups, ystyles = app.ydoc.getMap('styles');
  function nodes() { return app.model.doc.nodes; }
  function edges() { return app.model.doc.edges; }
  function selNodes() { return app.selectedNodeIds(); }
  function selEdges() { return app.sel.edgeIds().filter(function (e) { return edges()[e]; }); }
  var sel = app.selectNodes; // groups.js
  function shared(xs, f) { var v, first = true; for (var i = 0; i < xs.length; i++) { var y = f(xs[i]); if (first) { v = y; first = false; } else if (v !== y) return undefined; } return v; }
  function nz(v) { return v === undefined ? null : v; }

  // ---------- reading a look ----------
  function snapshotNode(id) {
    var n = nodes()[id], C = app.model.doc.contents, a = {};
    if (!n) return null;
    S.NODE_FRAME.forEach(function (k) { a[k] = nz(k === 'bg' && n.type === 'group' ? n.color : n[k]); });
    if (VT.Kinds.can(n, 'textStyle')) {
      var c = C[n.contentId] || {};
      S.NODE_TEXT.forEach(function (k) { a[k] = nz(c[k]); });
    }
    return { kind: 'node', a: a };
  }
  function snapshotEdge(eid) {
    var e = edges()[eid], a = {};
    if (!e) return null;
    S.EDGE.forEach(function (k) { a[k] = nz(e[k]); });
    return { kind: 'edge', a: a };
  }
  // the look of the first selected box (else line)
  function primarySnapshot() {
    var ids = selNodes().sort(), eids = selEdges().sort();
    if (ids.length) return snapshotNode(ids[0]);
    if (eids.length) return snapshotEdge(eids[0]);
    return null;
  }

  // ---------- applying a look ----------
  // cross: also onto the other kind (the shared attributes only). Returns how many things were changed.
  function applyLook(look, nids, eids, cross) {
    var A = look.a, np = null, tp = null, ep = null;
    nids = nids.filter(function (i) { return nodes()[i]; });
    eids = eids.filter(function (i) { return edges()[i]; });
    if (look.kind === 'node') {
      np = S.pick(A, S.NODE_FRAME); tp = S.pick(A, S.NODE_TEXT);
      if (cross) ep = S.nodeToEdge(A);
    } else {
      ep = S.pick(A, S.EDGE);
      if (cross) np = S.edgeToNode(A);
    }
    var n = 0;
    if (nids.length && (!S.isEmpty(np) || !S.isEmpty(tp))) {
      if (!S.isEmpty(np)) { if (app.setNodeAttr(nids, np) === false) return 0; }
      if (!S.isEmpty(tp)) app.setTextAttr(nids, tp);
      n += nids.length;
    }
    if (eids.length && !S.isEmpty(ep)) {
      var ordered = {};
      S.EDGE.forEach(function (k) { if (k in ep) ordered[k] = ep[k]; }); // color first (no toast note)
      app.setEdgeAttr(eids, ordered);
      n += eids.length;
    }
    noteLookColors(look);
    app.requestRender();
    return n;
  }
  function noteLookColors(look) {
    ['bg', 'bcolor', 'tcolor', 'color'].forEach(function (k) { if (look.a[k]) noteColor(look.a[k]); });
  }

  // ---------- 書式コピー / 貼り付け ----------
  app.styleClip = null;
  function copyFormat() {
    var snap = primarySnapshot();
    if (!snap) { app.toast('書式をコピーする箱・グループ・線を選んでください'); return false; }
    app.styleClip = snap;
    app.toast('書式をコピーしました（貼り付け: 対象を選んで Ctrl+Shift+V）');
    updateBar();
    return true;
  }
  function pasteFormat() {
    if (!app.styleClip) { app.toast('先に「書式をコピー」してください（Ctrl+Shift+C）'); return false; }
    var nids = selNodes(), eids = selEdges();
    if (!nids.length && !eids.length) { app.toast('貼り付ける先を選んでください'); return false; }
    var n = applyLook(app.styleClip, nids, eids, true);
    if (n) app.toast('書式を貼り付けました（' + n + ' 個）');
    return !!n;
  }

  // ---------- named styles (shared through the sheet) ----------
  function userStyles() {
    var out = [], all = ystyles.toJSON();
    for (var k in all) if (all[k] && all[k].a) out.push(all[k]);
    out.sort(function (x, y) { return (x.order || 0) - (y.order || 0) || (x.name < y.name ? -1 : 1); });
    return out;
  }
  function stylesFor(kind) {
    var b = kind === 'node' ? S.BUILTIN_NODE : S.BUILTIN_EDGE;
    return { builtin: b.map(function (p) { return Object.assign({ kind: kind, builtin: true }, p); }), user: userStyles().filter(function (p) { return p.kind === kind; }) };
  }
  function saveStyle(name) {
    var snap = primarySnapshot();
    name = (name || '').trim().slice(0, 40);
    if (!snap || !name) return null;
    var id = null, all = userStyles();
    all.forEach(function (p) { if (p.kind === snap.kind && p.name === name) id = p.id; }); // the same name replaces
    if (!id) id = VT.newId('st');
    var order = id && ystyles.get(id) ? ystyles.get(id).order : Date.now();
    app.ydoc.transact(function () { ystyles.set(id, { id: id, name: name, kind: snap.kind, a: snap.a, order: order }); });
    noteLookColors(snap);
    app.toast('スタイル「' + name + '」を保存しました（シートの全員が使えます）');
    return id;
  }
  function deleteStyle(id) {
    var p = ystyles.get(id);
    if (!p) return;
    app.ydoc.transact(function () { ystyles.delete(id); });
    app.toast('スタイル「' + p.name + '」を削除しました');
  }
  function applyStyle(p) {
    var n = applyLook(p, p.kind === 'node' ? selNodes() : [], p.kind === 'edge' ? selEdges() : [], false);
    if (n) app.toast('スタイル「' + p.name + '」を適用しました（' + n + ' 個）');
    else app.toast('「' + p.name + '」を適用できる' + (p.kind === 'node' ? '箱・グループ' : '線') + 'が選ばれていません');
    return n;
  }
  function lookSwatch(p) {
    var a = p.a, v = p.kind === 'node' ? (S.HEX.test(a.bg || '') ? a.bg : a.bcolor) : a.color;
    return S.HEX.test(v || '') ? v : '';
  }
  // the items of "スタイルを適用▶"
  function styleItems() {
    var hasN = selNodes().length > 0, hasE = selEdges().length > 0, out = [], users = [];
    [['node', hasN, '箱・グループ'], ['edge', hasE, '線']].forEach(function (kk) {
      if (!kk[1]) return;
      var L = stylesFor(kk[0]);
      out.push({ header: kk[2] + ' — 標準' });
      L.builtin.forEach(function (p) { out.push({ key: 'preset-' + p.id, label: p.name, swatch: lookSwatch(p), action: function () { applyStyle(p); } }); });
      if (L.user.length) {
        out.push({ header: kk[2] + ' — このシートのスタイル' });
        L.user.forEach(function (p) { out.push({ key: 'preset-' + p.id, label: p.name, swatch: lookSwatch(p), action: function () { applyStyle(p); } }); users.push(p); });
      }
    });
    if (users.length) {
      out.push({ separator: true });
      out.push({ key: 'preset-delete', label: 'スタイルを削除', submenu: users.map(function (p) {
        return { key: 'preset-del-' + p.id, label: p.name + '（' + (p.kind === 'node' ? '箱' : '線') + '）', action: function () { deleteStyle(p.id); } };
      }) });
    }
    return out;
  }

  // the name dialog of スタイルとして保存…
  var dlg = null;
  function askName(cb) {
    if (dlg) return;
    var snap = primarySnapshot();
    if (!snap) { app.toast('スタイルにする箱・グループ・線を選んでください'); return; }
    dlg = document.createElement('div');
    dlg.className = 'modal'; dlg.id = 'style-save-dialog';
    var form = document.createElement('form');
    form.className = 'modal-box';
    form.innerHTML = '<div class="modal-title">スタイルとして保存</div><div class="modal-note">選んでいる' + (snap.kind === 'node' ? '箱・グループ' : '線') +
      'の見た目に名前を付けます。このシートの全員が「スタイルを適用」から使えます（同じ名前は上書き）。</div>' +
      '<input id="style-name-input" type="text" maxlength="40" autocomplete="off" placeholder="例: 完了">' +
      '<button id="style-name-ok" type="submit">保存</button><button id="style-name-cancel" type="button">やめる</button>';
    dlg.appendChild(form);
    document.body.appendChild(dlg);
    var inp = form.querySelector('#style-name-input');
    function close() { if (dlg && dlg.parentNode) dlg.parentNode.removeChild(dlg); dlg = null; }
    form.addEventListener('submit', function (e) { e.preventDefault(); var v = inp.value; close(); cb(v); });
    form.querySelector('#style-name-cancel').addEventListener('click', close);
    inp.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Escape') close(); });
    dlg.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    setTimeout(function () { inp.focus(); }, 0);
  }
  function saveStyleAsk() { askName(function (name) { app.history.mark(); saveStyle(name); }); }

  // ---------- colour book ----------
  function recentColors() {
    try { var r = JSON.parse(localStorage.getItem(S.RECENT_KEY) || '[]'); return Array.isArray(r) ? r.filter(function (c) { return S.HEX.test(c); }) : []; } catch (e) { return []; }
  }
  function noteColor(c) {
    if (!c || !S.HEX.test(c)) return;
    c = c.toLowerCase();
    var r = recentColors().filter(function (x) { return x !== c; });
    r.unshift(c);
    try { localStorage.setItem(S.RECENT_KEY, JSON.stringify(r.slice(0, S.RECENT_MAX))); } catch (e) { /* ignore */ }
  }
  function sheetColors() { // the colours used in this sheet, most used first
    var cnt = {}, N = nodes(), E = edges(), C = app.model.doc.contents, k;
    function add(c) { if (c && S.HEX.test(c)) { c = c.toLowerCase(); cnt[c] = (cnt[c] || 0) + 1; } }
    for (k in N) { var n = N[k]; add(n.bg); add(n.bcolor); add(n.color); }
    for (k in C) add(C[k].tcolor);
    for (k in E) add(E[k].color);
    return Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a] || (a < b ? -1 : 1); });
  }
  var pickColor = app.pickColor; // the OS colour dialog (その他の色…), web/js/commands.js
  // The items of one colour menu. current: the shared value ('' = 標準, undefined = mixed); apply(valueOrNull);
  // extra: [[value, label, keyPart]] rows after 標準 (透明). Keys: <prefix>-<n> palette, -r<n> recent, -s<n> sheet, -0 標準, -custom.
  function colorItems(prefix, current, apply, why, extra) {
    var out = [], pal = VT.PALETTE, gate = function (it) { if (why) { it.disabled = true; it.reason = why; } return it; };
    var cur = typeof current === 'string' ? current.toLowerCase() : current;
    function go(v) { return function () { if (v) noteColor(v); apply(v || null); }; }
    function cell(key, c, label) { return gate({ key: key, label: label || c, swatch: c, checked: cur === c, action: go(c) }); }
    var recent = recentColors(), sheet = sheetColors().filter(function (c) { return recent.indexOf(c) < 0; }).slice(0, S.SHEET_MAX);
    if (recent.length) { out.push({ header: '最近使った色' }); out.push({ swatchRow: recent.map(function (c, i) { return cell(prefix + '-r' + i, c); }) }); }
    if (sheet.length) { out.push({ header: 'このシートの色' }); out.push({ swatchRow: sheet.map(function (c, i) { return cell(prefix + '-s' + i, c); }) }); }
    out.push({ header: '標準の色' });
    var cells = [];
    pal.forEach(function (c, i) { if (c[0]) cells.push(cell(prefix + '-' + i, c[0], c[1])); });
    out.push({ swatchRow: cells });
    out.push(gate({ key: prefix + '-0', label: '標準（元の見た目）', swatch: '', checked: cur === '', action: go('') }));
    (extra || []).forEach(function (x) { out.push(gate({ key: prefix + '-' + x[2], label: x[1], swatch: '', checked: cur === x[0], action: go(x[0]) })); });
    out.push({ separator: true });
    out.push(gate({ key: prefix + '-custom', label: 'その他の色…', action: function () { pickColor(current, function (v) { noteColor(v); apply(v); }); } }));
    return out;
  }

  // ---------- 複製 (C1) ----------
  function duplicate() {
    var N = nodes(), ids = app.groupKinds.branch(selNodes()); // members of a derived group: with what belongs to them
    var roots = ids.filter(function (id) { return !G.ancestors(N, id).some(function (a) { return ids.indexOf(a) >= 0; }); });
    if (!roots.length) { app.toast('複製する箱・グループを選んでください'); return false; }
    var inSet = {}, order = [], skipped = 0;
    roots.forEach(function (r) {
      [r].concat(N[r].type === 'group' ? G.descendants(N, r) : []).forEach(function (x) {
        if (inSet[x]) return;
        if (N[x].type === 'table') { skipped++; return; } // a table's structure is not copied yet
        inSet[x] = true; order.push(x);
      });
    });
    if (!order.length) { app.toast('表は複製できません（まだ）'); return false; }
    var ops = [], idMap = {}, cidMap = {}, C = app.model.doc.contents, newRoots = [];
    order.forEach(function (id) { idMap[id] = VT.newId(N[id].type === 'group' ? 'g' : 'n'); });
    order.forEach(function (id) {
      var raw = app.model.ynodes.get(id).toJSON(), cid = raw.contentId;
      if (!cidMap[cid]) {
        cidMap[cid] = VT.newId('c');
        ops.push({ type: 'addContent', content: Object.assign({}, C[cid] || { text: '' }, { id: cidMap[cid] }) });
      }
      var node = Object.assign({}, raw, { id: idMap[id], contentId: cidMap[cid], x: raw.x + S.DUP_DX, y: raw.y + S.DUP_DY });
      if (raw.tparent && inSet[raw.tparent]) node.tparent = idMap[raw.tparent]; else if (typeof raw.tord === 'number') node.tord = raw.tord + 1e-4; // a tree (tree.js): the copy of a branch comes right after it
      if (raw.troot && inSet[raw.troot]) node.troot = idMap[raw.troot];
      if (inSet[raw.parentId]) node.parentId = idMap[raw.parentId]; else newRoots.push(idMap[id]);
      if (raw.layout) { // a live layout (mind map / tree) names its centre / root box: point at the copy of it
        var lay = JSON.parse(JSON.stringify(raw.layout));
        if (lay.radial && idMap[lay.radial.centerNodeId]) lay.radial.centerNodeId = idMap[lay.radial.centerNodeId];
        if (lay.tree && idMap[lay.tree.rootNodeId]) lay.tree.rootNodeId = idMap[lay.tree.rootNodeId];
        node.layout = lay;
      }
      ops.push({ type: 'addNode', node: node });
    });
    var E = app.model.yedges, n = 0;
    var lines = E.toJSON(), within = VT.linesWithin(lines, function (end) { return !!inSet[end.nodeId]; }); // a line comes after the line it hangs on
    within.forEach(function (eid) { if (!idMap[eid]) idMap[eid] = VT.newId('e'); });
    within.forEach(function (eid) {
      var raw = lines[eid];
      ops.push({ type: 'addEdge', edge: Object.assign({}, raw, { id: idMap[eid], from: Object.assign({}, raw.from, { nodeId: idMap[raw.from.nodeId] }), to: Object.assign({}, raw.to, { nodeId: idMap[raw.to.nodeId] }) }) });
      n++;
    });
    app.model.apply({ type: 'batch', ops: ops });
    sel(newRoots);
    app.toast(order.length + ' 個' + (n ? '・線 ' + n + ' 本' : '') + 'を複製しました' + (skipped ? '（表 ' + skipped + ' 個は除く）' : '') + '（Ctrl+Z で戻せます）');
    app.requestRender();
    return true;
  }

  // ---------- the style bar ----------
  var bar = document.createElement('div');
  bar.id = 'style-bar'; bar.className = 'style-bar'; bar.style.display = 'none';
  var barMenu = new VT.ContextMenu();
  barMenu.beforeAction = function () { app.history.mark(); };
  var BTN = {};
  function mk(key, html, title) {
    var b = document.createElement('button');
    b.type = 'button'; b.setAttribute('data-key', key); b.title = title || ''; b.innerHTML = html;
    bar.appendChild(b); BTN[key] = b;
    return b;
  }
  function sep() { var s = document.createElement('span'); s.className = 'sb-sep'; bar.appendChild(s); return s; }
  var SEP = {};
  mk('sb-bg', '背景<i class="sb-sw"></i>', '背景色（選んだ箱・グループ）');
  mk('sb-line', '線・枠<i class="sb-sw"></i>', '枠線／線の色（選んだ箱・グループ・線）');
  mk('sb-text', '文字<i class="sb-sw"></i>', '文字色（選んだ箱）');
  SEP.a = sep();
  mk('sb-solid', '―', '実線'); mk('sb-dashed', '– –', '破線'); mk('sb-dotted', '···', '点線');
  mk('sb-width', '太さ▾', '枠線／線の太さ');
  mk('sb-uml', 'UML▾', '線を UML の関係にする・両端の形を選ぶ（選んだ線）');
  SEP.b = sep();
  mk('sb-style', 'スタイル▾', '名前付きスタイルの適用・保存、書式のコピーと貼り付け');
  document.body.appendChild(bar);
  bar.addEventListener('mousedown', function (e) { e.preventDefault(); }); // keep the focus / selection
  bar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  bar.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  function ctxNow() {
    var N = nodes(), E = edges(), nids = selNodes(), eids = selEdges();
    var texts = nids.filter(function (i) { return VT.Kinds.can(N[i], 'textStyle'); });
    var C = app.model.doc.contents;
    var cur = {
      bg: shared(nids, function (i) { var n = N[i], v = n.type === 'group' ? n.color : n.bg; return v == null ? '' : v; }),
      line: shared(nids.map(function (i) { return N[i].bcolor || ''; }).concat(eids.map(function (e) { return E[e].color || ''; })), function (x) { return x; }),
      text: shared(texts, function (i) { var v = C[N[i].contentId].tcolor; return v == null ? '' : v; }),
      style: shared(nids.map(function (i) { return N[i].bstyle || 'solid'; }).concat(eids.map(function (e) { return VT.EdgeKinds.attr(E[e], 'style') || 'solid'; })), function (x) { return x; })
    };
    return { nids: nids, eids: eids, texts: texts, cur: cur };
  }
  function setSwatch(btn, c) {
    var sw = btn.querySelector('.sb-sw');
    sw.style.background = c || '';
    sw.classList.toggle('mixed', c === undefined);
  }
  function updateBar() {
    var editing = app.editor && app.editor.isEditing && app.editor.isEditing();
    var c = ctxNow();
    if (editing || (!c.nids.length && !c.eids.length)) { bar.style.display = 'none'; return; }
    bar.style.display = 'flex';
    BTN['sb-bg'].style.display = c.nids.length ? '' : 'none';
    BTN['sb-uml'].style.display = c.eids.length ? '' : 'none';
    BTN['sb-text'].style.display = c.texts.length ? '' : 'none';
    setSwatch(BTN['sb-bg'], c.cur.bg); setSwatch(BTN['sb-line'], c.cur.line); setSwatch(BTN['sb-text'], c.cur.text);
    ['solid', 'dashed', 'dotted'].forEach(function (s) { BTN['sb-' + s].classList.toggle('on', c.cur.style === s); });
  }
  function popup(btn, items) {
    var r = btn.getBoundingClientRect();
    barMenu.show(Math.min(r.left, window.innerWidth - 240), r.bottom + 2, items);
  }
  function setLineColor(v) {
    var c = ctxNow();
    if (c.nids.length) app.setNodeAttr(c.nids, { bcolor: v });
    if (c.eids.length) app.setEdgeAttr(c.eids, { color: v });
  }
  function setLineStyle(v) { // v: null (solid) | 'dashed' | 'dotted'
    var c = ctxNow();
    if (c.nids.length) app.setNodeAttr(c.nids, { bstyle: v });
    if (c.eids.length) app.setEdgeAttr(c.eids, { style: v || 'solid' });
  }
  function widthItems() {
    var c = ctxNow(), opts = [[1, '細（1）', '1'], [null, '標準', 'std'], [4, '太（4）', '4'], [6, '極太（6）', '6']];
    if (c.nids.length && !c.eids.length) opts.unshift([0, 'なし（0）', '0']); // no frame (boxes only)
    return opts.map(function (o) {
      return { key: 'sbw-' + o[2], label: o[1], action: function () {
        if (c.nids.length) app.setNodeAttr(c.nids, { bwidth: o[0] });
        if (c.eids.length) app.setEdgeAttr(c.eids, { width: o[0] == null ? 2 : o[0] });
      } };
    });
  }
  function styleMenuItems() {
    return [
      { key: 'copyfmt', label: '書式をコピー', shortcut: 'Ctrl+Shift+C', action: copyFormat },
      { key: 'pastefmt', label: '書式を貼り付け', shortcut: 'Ctrl+Shift+V', disabled: !app.styleClip, reason: '先に「書式をコピー」してください', action: pasteFormat },
      { separator: true }
    ].concat(styleItems(), [{ separator: true }, { key: 'savestyle', label: 'スタイルとして保存…', action: saveStyleAsk }]);
  }
  bar.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var k = b.getAttribute('data-key'), c = ctxNow();
    app.editor.commit();
    if (k === 'sb-bg') popup(b, colorItems('sbbg', c.cur.bg, function (v) { app.setNodeAttr(ctxNow().nids, { bg: v }); }, null, [['transparent', '透明', 'transparent']]));
    else if (k === 'sb-line') popup(b, colorItems('sbline', c.cur.line, setLineColor, null));
    else if (k === 'sb-text') popup(b, colorItems('sbtext', c.cur.text, function (v) { app.setTextAttr(ctxNow().nids, { tcolor: v }); }, null));
    else if (k === 'sb-solid') { app.history.mark(); setLineStyle(null); }
    else if (k === 'sb-dashed') { app.history.mark(); setLineStyle('dashed'); }
    else if (k === 'sb-dotted') { app.history.mark(); setLineStyle('dotted'); }
    else if (k === 'sb-width') popup(b, widthItems());
    else if (k === 'sb-uml') popup(b, VT.EdgeHeads.umlItems(app, c.eids, null).concat([{ separator: true }], VT.EdgeHeads.endItems(app, c.eids, null)));
    else if (k === 'sb-style') popup(b, styleMenuItems());
    updateBar();
  });

  // the bar follows the selection: update after every render (selection, camera and model changes all render)
  app.afterRender(updateBar);

  // ---------- keys: Ctrl+Shift+C / Ctrl+Shift+V (format copy / paste), Ctrl+Shift+Enter (duplicate) ----------
  window.addEventListener('keydown', function (e) {
    if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return;
    if (app.editor.isEditing()) return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    var fn = e.code === 'KeyC' ? copyFormat : e.code === 'KeyV' ? pasteFormat : (e.code === 'Enter' || e.code === 'NumpadEnter') ? duplicate : null;
    if (!fn) return;
    e.preventDefault(); e.stopImmediatePropagation();
    app.history.mark(); // one key press = one undo step
    fn();
  }, true);

  // ---------- the right-click menus: items go in before 削除 ----------
  function decorate(items) {
    var N = nodes(), ids = selNodes(), eids = selEdges();
    if (!ids.length && !eids.length) return items;
    if (ids.length && !eids.length && ids.every(function (i) { return N[i].type === 'table'; })) return items;
    var at = -1;
    for (var i = 0; i < items.length; i++) if (items[i] && items[i].key === 'delete') at = i;
    if (at < 0) return items;
    var add = [
      { key: 'copyfmt', label: '書式をコピー', shortcut: 'Ctrl+Shift+C', action: copyFormat },
      { key: 'pastefmt', label: '書式を貼り付け', shortcut: 'Ctrl+Shift+V', disabled: !app.styleClip, reason: '先に「書式をコピー」してください', action: pasteFormat },
      { key: 'applystyle', label: 'スタイルを適用', submenu: styleItems() },
      { key: 'savestyle', label: 'スタイルとして保存…', action: saveStyleAsk }
    ];
    if (ids.length) add.push({ key: 'duplicate', label: '複製', shortcut: 'Ctrl+Shift+Enter', action: duplicate });
    add.push({ separator: true });
    items.splice.apply(items, [at, 0].concat(add)); // between the separator that precedes 削除 and 削除 itself
    return items;
  }

  app.styleops = {
    colorItems: colorItems, decorate: decorate, copyFormat: copyFormat, pasteFormat: pasteFormat, duplicate: duplicate,
    saveStyle: saveStyle, applyStyle: applyStyle, userStyles: userStyles, recentColors: recentColors, sheetColors: sheetColors,
    snapshotNode: snapshotNode, snapshotEdge: snapshotEdge, updateBar: updateBar, pickColor: pickColor
  };
  updateBar();
};
