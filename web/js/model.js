// VThink model: plain serializable JSON with a single mutation API (apply).
// Later stages can back this with Yjs by translating ops into Y.Map updates.
//
// Shape:
//   nodes:    { [id]: {id, type:'text', parentId:'root', contentId, x, y, w, h} }   (x,y = top-left, world units)
//   contents: { [id]: {id, text} }   (shared by avatar nodes in later stages)
//   edges:    { [id]: {id, from:{nodeId, anchor}, to:{nodeId, anchor}, label:''} }
//             anchor: 'auto' | 'n' | 'e' | 's' | 'w'
//   groups:   { }   (stage 3)
var VT = window.VT || (window.VT = {});

VT.newId = function (prefix) {
  var r = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  return (prefix || 'id') + '_' + r;
};

VT.emptyDoc = function () {
  return { version: 1, nodes: {}, contents: {}, edges: {}, groups: {} };
};

VT.Model = function (doc) {
  this.doc = doc || VT.emptyDoc();
  this.listeners = [];
};

VT.Model.prototype.onChange = function (fn) { this.listeners.push(fn); };

VT.Model.prototype.emit = function (op) {
  for (var i = 0; i < this.listeners.length; i++) this.listeners[i](op, this);
};

VT.Model.prototype.node = function (id) { return this.doc.nodes[id]; };
VT.Model.prototype.edge = function (id) { return this.doc.edges[id]; };
VT.Model.prototype.textOf = function (nodeId) {
  var n = this.doc.nodes[nodeId];
  if (!n) return '';
  var c = this.doc.contents[n.contentId];
  return c ? c.text : '';
};

// The only way to change the document.
// ops:
//   {type:'addNode', node, content?}       content omitted -> node.contentId must exist
//   {type:'updateNode', id, patch}         patch: any of x,y,w,h,parentId
//   {type:'setText', contentId, text}
//   {type:'removeNode', id}                also removes its edges and orphaned content
//   {type:'addEdge', edge}
//   {type:'removeEdge', id}
//   {type:'clear'}
//   {type:'load', doc}
VT.Model.prototype.apply = function (op) {
  if (this.onBeforeApply) this.onBeforeApply(op); // undo history hook
  var d = this.doc;
  switch (op.type) {
    case 'addNode':
      if (op.content) d.contents[op.content.id] = { id: op.content.id, text: op.content.text || '' };
      d.nodes[op.node.id] = Object.assign({ type: 'text', parentId: 'root' }, op.node);
      break;
    case 'updateNode':
      if (!d.nodes[op.id]) return;
      Object.assign(d.nodes[op.id], op.patch);
      break;
    case 'setText':
      if (!d.contents[op.contentId]) return;
      d.contents[op.contentId].text = op.text;
      break;
    case 'removeNode': {
      var n = d.nodes[op.id];
      if (!n) return;
      delete d.nodes[op.id];
      for (var eid in d.edges) {
        var e = d.edges[eid];
        if (e.from.nodeId === op.id || e.to.nodeId === op.id) delete d.edges[eid];
      }
      var shared = false;
      for (var nid in d.nodes) if (d.nodes[nid].contentId === n.contentId) { shared = true; break; }
      if (!shared) delete d.contents[n.contentId];
      break;
    }
    case 'addEdge':
      if (!d.nodes[op.edge.from.nodeId] || !d.nodes[op.edge.to.nodeId]) return;
      d.edges[op.edge.id] = Object.assign({ label: '' }, op.edge);
      break;
    case 'removeEdge':
      if (!d.edges[op.id]) return;
      delete d.edges[op.id];
      break;
    case 'clear':
      this.doc = d = VT.emptyDoc();
      break;
    case 'load':
      this.doc = d = Object.assign(VT.emptyDoc(), op.doc);
      break;
    default:
      throw new Error('unknown op: ' + op.type);
  }
  this.emit(op);
};

VT.Model.prototype.toJSON = function () { return this.doc; };
