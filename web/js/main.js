// App wiring: model + storage + view + editor + interaction.
var VT = window.VT || (window.VT = {});

(function () {
  var svg = document.getElementById('canvas');
  var app = {
    svg: svg,
    model: new VT.Model(VT.Storage.loadSheet() || VT.emptyDoc()),
    camera: VT.Storage.loadCamera() || { x: 0, y: 0, k: 1 },
    ui: { selection: null, editingId: null, guides: [], tempLine: null, dropTargetId: null }
  };
  VT.app = app;
  app.history = new VT.History(app.model);

  // undo/redo: drop the edit box and any selection that may no longer exist
  app.undo = function () { app.editor.commit(); app.ui.selection = null; app.history.mark(); return app.history.undo(); };
  app.redo = function () { app.editor.commit(); app.ui.selection = null; app.history.mark(); return app.history.redo(); };

  var view = new VT.View(svg);

  app.requestRender = function () {
    view.render(app);
    app.editor.position();
  };

  app.saveCamera = function () { VT.Storage.saveCamera(app.camera); };

  app.createNodeAt = function (wx, wy) {
    var m = VT.Text.measure('');
    var cid = VT.newId('c'), nid = VT.newId('n');
    app.model.apply({
      type: 'addNode',
      content: { id: cid, text: '' },
      node: { id: nid, type: 'text', parentId: 'root', contentId: cid, x: wx - m.w / 2, y: wy - m.h / 2, w: m.w, h: m.h }
    });
    return nid;
  };

  app.connect = function (fromId, toId) {
    if (fromId === toId) return null;
    var id = VT.newId('e');
    app.model.apply({
      type: 'addEdge',
      edge: { id: id, from: { nodeId: fromId, anchor: 'auto' }, to: { nodeId: toId, anchor: 'auto' }, label: '' }
    });
    return id;
  };

  app.editor = new VT.Editor(app, document.getElementById('editor'));
  app.interaction = new VT.Interaction(app);

  app.model.onChange(function () {
    VT.Storage.saveSheet(app.model.toJSON());
    app.requestRender();
  });

  document.getElementById('btn-clear').addEventListener('click', function () {
    if (!confirm('シートを全部消します。よろしいですか？')) return;
    app.editor.commit();
    app.ui.selection = null;
    app.history.mark();
    app.model.apply({ type: 'clear' });
  });

  window.addEventListener('pagehide', function () {
    app.editor.commit();
    VT.Storage.saveSheet(app.model.toJSON());
    app.saveCamera();
  });

  app.requestRender();
})();
