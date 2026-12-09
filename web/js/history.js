// Undo/redo over the Model.apply op stream (stage 1: whole-document snapshots).
//
// A user gesture (pointerdown, key press, button) calls mark(). The first
// mutating op after a mark saves a snapshot of the document *before* it, so
// one gesture = one undo step (e.g. create box + type its text, or a whole drag).
// Undo/redo replace the document with a 'load' op, which is never recorded.
var VT = window.VT || (window.VT = {});

VT.History = function (model, limit) {
  this.model = model;
  this.limit = limit || 200;
  this.undoStack = [];
  this.redoStack = [];
  this.armed = true;
  this.restoring = false;
  var self = this;
  model.onBeforeApply = function (op) { self.beforeApply(op); };
};

VT.History.prototype.mark = function () { this.armed = true; };

VT.History.prototype.beforeApply = function (op) {
  if (this.restoring || op.type === 'load' || !this.armed) return;
  this.armed = false;
  this.undoStack.push(JSON.stringify(this.model.toJSON()));
  if (this.undoStack.length > this.limit) this.undoStack.shift();
  this.redoStack = [];
};

VT.History.prototype.restore = function (from, to) {
  var current = JSON.stringify(this.model.toJSON());
  // skip steps that changed nothing (e.g. a new box left empty and auto-removed)
  while (from.length && from[from.length - 1] === current) from.pop();
  if (!from.length) return false;
  to.push(current);
  this.restoring = true;
  try { this.model.apply({ type: 'load', doc: JSON.parse(from.pop()) }); }
  finally { this.restoring = false; }
  this.armed = true;
  return true;
};

VT.History.prototype.undo = function () { return this.restore(this.undoStack, this.redoStack); };
VT.History.prototype.redo = function () { return this.restore(this.redoStack, this.undoStack); };
