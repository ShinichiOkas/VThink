// Undo/redo (stage 2): Y.UndoManager scoped to this client's own edits.
// Only transactions with origin VT.LOCAL are tracked, so Ctrl+Z never undoes
// what other people drew.
//
// A user gesture (pointerdown, key press, button) calls mark(), which closes the
// current undo step; everything until the next mark merges into one step
// (e.g. create box + type its text, or a whole drag). Steps that ended up changing
// nothing (a new box left empty and auto-removed) are skipped by Y.UndoManager.
var VT = window.VT || (window.VT = {});

VT.History = function (model) {
  this.model = model;
  this.um = new Y.UndoManager([model.ynodes, model.ycontents, model.yedges], {
    trackedOrigins: new Set([VT.LOCAL]),
    captureTimeout: 2147483647 // steps are split by mark(), not by time
  });
};

VT.History.prototype.mark = function () { this.um.stopCapturing(); };

VT.History.prototype.canUndo = function () { return this.um.undoStack.length > 0; };
VT.History.prototype.canRedo = function () { return this.um.redoStack.length > 0; };
VT.History.prototype.undo = function () { return this.um.undo() !== null; };
VT.History.prototype.redo = function () { return this.um.redo() !== null; };
