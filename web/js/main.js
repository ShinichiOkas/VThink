// App wiring (stage 2): Y.Doc + host sync + presence + view + editor + interaction.
// The page is served by the host server at /s/<sheetName>; the sheet syncs over /ws/<sheetName>.
var VT = window.VT || (window.VT = {});

(function () {
  var m = /^\/s\/([A-Za-z0-9_-]{1,64})\/?$/.exec(location.pathname);
  var sheet = m ? m[1] : 'default';
  var svg = document.getElementById('canvas');
  var ydoc = new Y.Doc();
  var app = {
    svg: svg,
    sheet: sheet,
    ydoc: ydoc,
    model: new VT.Model(ydoc),
    camera: VT.Storage.loadCamera(sheet) || { x: 0, y: 0, k: 1 },
    ui: { selection: { nodes: {}, edges: {} }, editingId: null, editingEdgeId: null, dropAnchor: null, guides: [], tempLine: null, dropTargetId: null, marquee: null, locks: {}, peers: [] },
    synced: false,
    status: 'connecting',
    user: VT.Storage.loadUser()
  };
  VT.app = app;
  app.model.bendNow = function () { return app.ui.bend || null; }; // a line whose route is being bent: the lines on it follow the preview (VT.Geo.edgeBox)
  app.history = new VT.History(app.model);

  // Selection: any number of boxes and lines (ui.selection = {nodes: {id: true}, edges: {id: true}}).
  app.sel = {
    clear: function () { app.ui.selection = { nodes: {}, edges: {} }; },
    only: function (kind, id) { app.sel.clear(); app.sel.add(kind, id); },
    add: function (kind, id) { app.ui.selection[kind + 's'][id] = true; },
    remove: function (kind, id) { delete app.ui.selection[kind + 's'][id]; },
    toggle: function (kind, id) { if (app.sel.has(kind, id)) app.sel.remove(kind, id); else app.sel.add(kind, id); },
    has: function (kind, id) { return !!app.ui.selection[kind + 's'][id]; },
    copy: function () { return { nodes: Object.assign({}, app.ui.selection.nodes), edges: Object.assign({}, app.ui.selection.edges) }; },
    nodeIds: function () { return Object.keys(app.ui.selection.nodes); },
    edgeIds: function () { return Object.keys(app.ui.selection.edges); }
  };
  document.title = 'VThink - ' + sheet;

  var wsUrl = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
  app.provider = new YWebsocketProvider(wsUrl, sheet, ydoc, { disableBc: true });
  app.presence = new VT.Presence(app, app.provider.awareness);

  // undo/redo: drop the edit box and any selection that may no longer exist
  // A step that would remove / change what someone else holds or wrote does not run (history.js `vet`): say why.
  app.history.heldBy = function (test) { return app.presence.heldWhere(test); }; // the same locks every "may I change it" check reads (presence.js)
  function stepOrSay(which) {
    app.editor.commit(); app.sel.clear(); app.history.mark();
    var done = which === 'undo' ? app.history.undo() : app.history.redo();
    var r = app.history.refused, word = which === 'undo' ? '元に戻せません' : 'やり直せません';
    if (r && r.reason === 'lock') app.toast(r.who.name + ' さんが' + VT.lockWord(r.who.kind) + 'のため' + word);
    else if (r) app.toast('ほかの人が手を加えたため' + word + '（この 1 歩は飛ばします）');
    if (!done) app.requestRender(); // nothing changed in the model: draw the cleared selection
    return done;
  }
  app.undo = function () { return stepOrSay('undo'); };
  app.redo = function () { return stepOrSay('redo'); };

  var view = new VT.View(svg);
  app.view = view; // clipimage.js draws the selection once more (zoom 1, nothing selected) to make its picture
  var raf = 0, afterRender = [];
  // a part that follows what is drawn (the style bar, the button over a picture) registers here: it runs right after
  // every draw, in the order registered, in the same call (no frame later)
  app.afterRender = function (fn) { afterRender.push(fn); };
  app.requestRender = function () {
    view.render(app);
    app.editor.position();
    if (app.layoutBar) app.layoutBar.update();
    for (var i = 0; i < afterRender.length; i++) afterRender[i]();
  };
  // presence (cursors of others) can change at a high rate: coalesce into one frame
  app.requestRenderSoon = function () {
    if (raf) return;
    raf = requestAnimationFrame(function () { raf = 0; app.requestRender(); });
  };

  app.saveCamera = function () { VT.Storage.saveCamera(sheet, app.camera); };

  var toastTimer = 0;
  app.toast = function (msg) {
    if (VT.ViewOnly.hushed()) return; // a write was just refused: no 「…しました」
    var t = document.getElementById('toast');
    t.textContent = msg;
    t.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.style.display = 'none'; }, 1800);
  };
  // Returns true (and tells the user) when someone else holds nodeId.
  app.deniedByLock = function (nodeId) {
    var l = app.presence.lockedByOther(nodeId);
    if (!l) return false;
    app.toast(l.name + ' さんが操作中です');
    return true;
  };

  // A new node of `kind` (kinds.js; default the base box) centered at (wx, wy). Every new one starts as
  // "no name" (its kind's default content); inside a group's outline = a new node of that group.
  app.createNodeAt = function (wx, wy, parentId, kind, from) { // from: the member of a derived group it is pulled out of
    var made = VT.Kinds.newNode(kind || VT.Kinds.BASE, wx, wy, parentId || (app.groupAt ? app.groupAt({ x: wx, y: wy }) : 'root'));
    var ops = app.groupKinds ? app.groupKinds.adopt(made.node.parentId, made, { x: wx, y: wy }, from) : []; // in a derived group: its place there
    app.model.apply({ type: 'batch', ops: ops.concat([{ type: 'addNode', content: made.content, node: made.node }]) });
    return made.node.id;
  };

  // Sheet setting (shared by everyone on the sheet, kept in the Y.Doc map 'settings'; not an undo step): the shape a NEW line
  // starts with. 'straight' (default) | 'ortho' | 'curve'. Existing lines keep their own shape (menu 線の形 changes those).
  var ysettings = app.ydoc.getMap('settings');
  var ROUTE_NOTE = { straight: '新しい線は直線で引きます', ortho: '新しい線は直交（折れ線）で引きます', curve: '新しい線は曲線で引きます' };
  app.newEdgeRoute = function () { var v = ysettings.get('newEdgeRoute'); return v === 'ortho' || v === 'curve' ? v : 'straight'; };
  app.setNewEdgeRoute = function (v) {
    v = v === 'ortho' || v === 'curve' ? v : 'straight';
    app.ydoc.transact(function () { ysettings.set('newEdgeRoute', v); }); // transaction origin null: not tracked by Ctrl+Z
    app.toast(ROUTE_NOTE[v]);
  };

  // toAnchor: 'n'|'e'|'s'|'w' when the line was dropped on one of the target's handles
  // edgeKind: an edge kind other than the base 'line' (kinds.js VT.EdgeKinds); the base is stored as no `type`
  // fromInner / toInner: the id of a range of that node's text (inner nodes, web/js/inner.js) the end is attached to
  app.connect = function (fromId, toId, toAnchor, edgeKind, fromInner, toInner) {
    if (fromId === toId) return null;
    var id = VT.newId('e');
    var edge = { id: id, from: { nodeId: fromId, anchor: 'auto' }, to: { nodeId: toId, anchor: toInner ? 'auto' : (toAnchor || 'auto') }, label: '' };
    if (fromInner) edge.from.anchorId = fromInner;
    if (toInner) edge.to.anchorId = toInner;
    if (edgeKind && edgeKind !== VT.EdgeKinds.BASE) edge.type = edgeKind; // a derived kind supplies its own default direction
    else { edge.dir = 'forward'; if (app.newEdgeRoute() !== 'straight') edge.route = app.newEdgeRoute(); Object.assign(edge, app.groupKinds.newLine(fromId, toId)); } // the sheet's "new lines start orthogonal / curved" setting (shared)
    app.model.apply({ type: 'addEdge', edge: edge });
    return id;
  };

  // A on a selected edge: arrowheads none -> forward -> backward -> both -> none (synced)
  app.cycleEdgeDir = function (edgeId) {
    var e = app.model.edge(edgeId);
    if (!e) return;
    var next = { none: 'forward', forward: 'backward', backward: 'both', both: 'none' }[e.dir || 'forward'] || 'forward';
    app.setEdgeAttr([edgeId], { dir: next });
  };

  VT.installGroups(app); // groups (囲み) and avatars (化身): stage 3
  VT.installLayouts(app); // layout toolbar of a group: stage 4
  VT.installGroupKinds(app); // derived groups (groupkinds.js): keys, buttons, deleting inside them
  VT.installTables(app); // tables: create / structure / menus (stage 5)
  app.editor = new VT.Editor(app, document.getElementById('editor'));
  app.interaction = new VT.Interaction(app);
  VT.installFrames(app); // manual-size groups "枠" (G1, web/js/frames.js): create / draw / size mode
  VT.installCommands(app); // what menu items, keys and toolbars do (web/js/commands.js)
  VT.installMenus(app); // right-click menus (web/js/menus.js, contextmenu.js)
  VT.installStyleOps(app); // 書式コピー・スタイル・色見本帳・スタイルバー・複製 (web/js/styleops.js)

  // lost a simultaneous grab to someone with a lower clientID: stop what we were doing
  app.onLockLost = function (nodeId, winner) {
    app.interaction.dropFromGroup(nodeId); // that box stays with the winner; the rest of my group keeps moving
    if (app.editor.nodeId === nodeId || app.editor.edgeId === nodeId) app.editor.commit();
    app.toast(winner.name + ' さんが先に掴みました');
  };

  // avatars appear/disappear with edits: re-derive whose locks cover which avatars
  app.model.onChange(function () { app.presence.recompute(); app.requestRender(); });

  // ---------- toolbar: sheet, connection status, people ----------
  var elStatus = document.getElementById('status');
  var elPeople = document.getElementById('people');
  document.getElementById('sheet-name').textContent = sheet;
  var peopleKey = null;
  var connection = 'first'; // what the page says about the server: 'first' (just opened) | 'on' | 'offline' (viewonly.js)
  function renderToolbar() {
    elStatus.textContent = { on: '接続中', offline: '未接続', first: '読み込み中…' }[connection];
    elStatus.className = 'status ' + { on: 'connected', offline: 'disconnected', first: 'first' }[connection];
    var list = [];
    if (app.user) list.push({ name: app.user.name, color: app.user.color, me: true });
    for (var i = 0; i < app.ui.peers.length; i++) list.push(app.ui.peers[i]);
    // the chips are made again only when who is here changed (a name, a colour, someone came or left), not on every cursor move (C-13)
    var key = list.map(function (p) { return (p.me ? '*' : p.clientID) + '\u0001' + p.name + '\u0001' + p.color; }).join('\u0002');
    if (key === peopleKey) return;
    peopleKey = key;
    while (elPeople.firstChild) elPeople.removeChild(elPeople.firstChild);
    for (var j = 0; j < list.length; j++) {
      var chip = document.createElement('span');
      chip.className = 'chip' + (list[j].me ? ' me' : '');
      chip.style.background = list[j].color;
      chip.textContent = list[j].name + (list[j].me ? '（自分）' : '');
      if (list[j].me) { chip.title = 'クリックで名前を変える'; chip.addEventListener('click', function () { askName(); }); }
      elPeople.appendChild(chip);
    }
  }
  app.onConnection = function (c) { connection = c; renderToolbar(); };
  app.onPresence = function () { renderToolbar(); app.requestRenderSoon(); };

  app.provider.on('status', function (ev) {
    app.status = ev.status;
    if (ev.status === 'connected') app.presence.rejoin(); // see the others' presence (and be seen) at once after a reconnect (C-3)
    renderToolbar();
  });
  app.provider.on('sync', function (isSynced) {
    if (isSynced && !app.synced) { app.synced = true; app.requestRender(); }
  });

  VT.ViewOnly.attach(app); // no editing while the server is out of reach

  // ---------- who am I: ask the name once, remember it ----------
  var dlg = document.getElementById('name-dialog');
  var inp = document.getElementById('name-input');
  function pickColor() {
    var used = app.presence.usedColors();
    var free = VT.COLORS.filter(function (c) { return !used[c]; });
    var pool = free.length ? free : VT.COLORS;
    return pool[Math.floor(Math.random() * pool.length)];
  }
  function setUser(name) {
    name = (name || '').trim().slice(0, 24) || 'ゲスト';
    var color = app.user && app.user.color ? app.user.color : pickColor();
    app.user = { name: name, color: color };
    VT.Storage.saveUser(app.user);
    app.presence.setUser(app.user);
    renderToolbar();
  }
  function askName() {
    inp.value = app.user ? app.user.name : '';
    dlg.style.display = 'flex';
    setTimeout(function () { inp.focus(); inp.select(); }, 0);
  }
  document.getElementById('name-form').addEventListener('submit', function (e) {
    e.preventDefault();
    dlg.style.display = 'none';
    setUser(inp.value);
  });
  inp.addEventListener('keydown', function (e) { e.stopPropagation(); });
  if (app.user) app.presence.setUser(app.user);
  else askName();

  document.getElementById('btn-clear').addEventListener('click', function () {
    if (!confirm('シートを全部消します（参加している全員の画面から消えます）。よろしいですか？')) return;
    app.editor.commit();
    app.sel.clear();
    app.history.mark();
    app.model.apply({ type: 'clear' });
  });

  window.addEventListener('pagehide', function () {
    app.editor.commit();
    app.saveCamera();
  });

  renderToolbar();
  app.requestRender();
})();
