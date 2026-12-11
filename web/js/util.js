// Small helpers shared by many client files. Loaded first (web/index.html), so every later file may use them while it
// loads. Keep this file free of anything that needs another web/js file.
var VT = window.VT || (window.VT = {});

// a tiny helper for modules that carry their own CSS (keeps the big app.css free of merge fights)
VT.injectCss = function (id, css) {
  if (document.getElementById(id)) return;
  var s = document.createElement('style');
  s.id = id; s.textContent = css;
  document.head.appendChild(s);
};

// Screen <-> world coordinates of the drawing. cam = app.camera {x, y, k}: a world point p is drawn at p * k + (x, y), in
// pixels from the top left of the drawing (not of the page: subtract its getBoundingClientRect first).
VT.toWorld = function (cam, p) { return { x: (p.x - cam.x) / cam.k, y: (p.y - cam.y) / cam.k }; };
VT.toScreen = function (cam, p) { return { x: p.x * cam.k + cam.x, y: p.y * cam.k + cam.y }; };
