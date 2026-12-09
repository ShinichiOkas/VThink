// Per-browser settings in localStorage (stage 2). The drawing itself is NOT stored
// here any more: the host server owns it (data/sheets/<name>.yjs).
//   - camera (pan/zoom) per sheet: each client has its own view (spec 6)
//   - the user's name and color (asked once, reused on every sheet)
var VT = window.VT || (window.VT = {});

VT.Storage = {
  CAMERA_KEY: 'vthink.camera.v2.',
  USER_KEY: 'vthink.user.v1',

  loadCamera: function (sheet) {
    try {
      var s = localStorage.getItem(this.CAMERA_KEY + sheet);
      return s ? JSON.parse(s) : null;
    } catch (e) { return null; }
  },
  saveCamera: function (sheet, cam) {
    try { localStorage.setItem(this.CAMERA_KEY + sheet, JSON.stringify(cam)); } catch (e) { /* ignore */ }
  },
  loadUser: function () {
    try {
      var s = localStorage.getItem(this.USER_KEY);
      var u = s ? JSON.parse(s) : null;
      return u && u.name ? u : null;
    } catch (e) { return null; }
  },
  saveUser: function (u) {
    try { localStorage.setItem(this.USER_KEY, JSON.stringify(u)); } catch (e) { /* ignore */ }
  }
};
