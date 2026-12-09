// Persistence to localStorage (stage 1). Saved synchronously on every mutation
// so an immediate reload never loses the last op.
var VT = window.VT || (window.VT = {});

VT.Storage = {
  SHEET_KEY: 'vthink.sheet.v1',
  CAMERA_KEY: 'vthink.camera.v1',

  loadSheet: function () {
    try {
      var s = localStorage.getItem(this.SHEET_KEY);
      return s ? JSON.parse(s) : null;
    } catch (e) {
      console.warn('VThink: failed to load sheet', e);
      return null;
    }
  },
  saveSheet: function (doc) {
    try { localStorage.setItem(this.SHEET_KEY, JSON.stringify(doc)); }
    catch (e) { console.warn('VThink: failed to save sheet', e); }
  },
  loadCamera: function () {
    try {
      var s = localStorage.getItem(this.CAMERA_KEY);
      return s ? JSON.parse(s) : null;
    } catch (e) { return null; }
  },
  saveCamera: function (cam) {
    try { localStorage.setItem(this.CAMERA_KEY, JSON.stringify(cam)); } catch (e) { /* ignore */ }
  }
};
