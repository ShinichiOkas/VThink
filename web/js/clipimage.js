// The picture of a selection as a PNG (for the clipboard: Ctrl+C / コピー / 画像としてコピー（PNG）, web/js/clipboard.js).
//
//   snapshot(app, nodeSet, edgeSet)   SYNCHRONOUS (call it inside the copy event, before a cut deletes anything): the sheet is drawn once
//                                     more at zoom 1 with nothing selected and no locks shown, the elements of the given boxes / lines are
//                                     cloned out of the live SVG (handles, hit areas, avatar marks and tooltips dropped), measured, and the
//                                     sheet is drawn back as it was. Nothing paints in between, so the person sees no flicker.
//                                     -> {root, x, y, w, h, scale, pw, ph} or null (nothing drawable)
//   rasterize(snap)                   ASYNC: pictures (<image> / <img>) become data URLs (their own live URLs: a guest's differ), the clone
//                                     becomes a stand-alone SVG with the page's CSS inside, drawn on a canvas at `scale` on white.
//                                     -> Promise of {blob (image/png), pw, ph, scale, x, y, w, h}
//
// Size: 3x the size at 100 % zoom (independent of the current zoom), a 12 px margin; scaled down when a side would pass 8192 px or the
// picture 32 M pixels. Text is drawn by the same system fonts as the page.
var VT = window.VT || (window.VT = {});

VT.ClipImage = (function () {
  var NS = 'http://www.w3.org/2000/svg', XLINK = 'http://www.w3.org/1999/xlink';
  var SCALE = 3, MAX_SIDE = 8192, MAX_PIXELS = 32 * 1000 * 1000, MARGIN = 12, LOAD_MS = 20000;
  var SKIP_LAYERS = { 'layer-locks': 1, 'layer-guides': 1, 'layer-cursors': 1, 'layer-table-over': 1, 'layer-edge-ends': 1, 'temp-line': 1 };
  var STRIP = '.handle, .edge-band, .hit, .group-hit, .rz-wrap, .rz, .rot, .avatar-mark, .lock-outline, .lock-tag, .drop-anchor, title';

  function b64bytes(bytes) {
    var s = '', i, CH = 0x8000;
    for (i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  }
  function cssText() {
    var out = [];
    Array.prototype.forEach.call(document.styleSheets, function (sh) {
      var rules = null;
      try { rules = sh.cssRules; } catch (e) { rules = null; } // another origin's sheet: not readable, not needed
      if (!rules) return;
      for (var i = 0; i < rules.length; i++) out.push(rules[i].cssText);
    });
    return out.join('\n');
  }

  function snapshot(app, nodeSet, edgeSet) {
    var view = app.view;
    if (!view || !view.viewport) return null;
    var ui = app.ui, saved = { cam: app.camera, sel: ui.selection, locks: ui.locks };
    var wrap = document.createElementNS(NS, 'g');
    try {
      app.camera = { x: 0, y: 0, k: 1 };
      ui.selection = { nodes: {}, edges: {} };
      ui.locks = {};
      view.render(app);
      Array.prototype.forEach.call(view.viewport.childNodes, function (layer) {
        if (layer.nodeType !== 1 || layer.tagName.toLowerCase() !== 'g' || SKIP_LAYERS[layer.id]) return;
        var out = layer.cloneNode(false);
        out.removeAttribute('id');
        Array.prototype.forEach.call(layer.childNodes, function (el) {
          if (el.nodeType !== 1) return;
          var eid = el.getAttribute('data-edge-id'), nid = el.getAttribute('data-node-id') || el.getAttribute('data-table-id');
          if ((eid && edgeSet[eid]) || (!eid && nid && nodeSet[nid])) out.appendChild(el.cloneNode(true));
          else Array.prototype.forEach.call(el.querySelectorAll('[data-members]'), function (d) { // a derived group's decoration between copied members (groupkinds.js)
            if (d.getAttribute('data-members').split(' ').every(function (m) { return nodeSet[m]; })) out.appendChild(d.cloneNode(true));
          });
        });
        if (out.childNodes.length) wrap.appendChild(out);
      });
    } finally {
      app.camera = saved.cam; ui.selection = saved.sel; ui.locks = saved.locks;
      app.requestRender();
    }
    if (!wrap.childNodes.length) return null;
    Array.prototype.forEach.call(wrap.querySelectorAll(STRIP), function (el) { if (el.parentNode) el.parentNode.removeChild(el); });
    // measure the clone itself (text that overflows its box, an icon's label under it, a line's bend all count; dropped handles do not)
    var probe = document.createElementNS(NS, 'svg');
    probe.setAttribute('style', 'position:fixed;left:-20000px;top:0;width:10px;height:10px;overflow:hidden;pointer-events:none;opacity:0');
    probe.appendChild(wrap);
    document.body.appendChild(probe);
    var bb;
    try { bb = wrap.getBBox(); } catch (e) { bb = null; }
    probe.removeChild(wrap);
    document.body.removeChild(probe);
    if (!bb || !(bb.width > 0 || bb.height > 0)) return null;
    var x = Math.floor(bb.x - MARGIN), y = Math.floor(bb.y - MARGIN);
    var w = Math.ceil(bb.x + bb.width + MARGIN) - x, h = Math.ceil(bb.y + bb.height + MARGIN) - y;
    var scale = Math.min(SCALE, MAX_SIDE / w, MAX_SIDE / h, Math.sqrt(MAX_PIXELS / (w * h)));
    var pw = Math.max(1, Math.round(w * scale)), ph = Math.max(1, Math.round(h * scale));
    var cs = getComputedStyle(app.svg);
    var root = document.createElementNS(NS, 'svg');
    root.setAttribute('xmlns', NS);
    root.setAttributeNS('http://www.w3.org/2000/xmlns/', 'xmlns:xlink', XLINK);
    root.setAttribute('width', pw); root.setAttribute('height', ph);
    root.setAttribute('viewBox', x + ' ' + y + ' ' + w + ' ' + h);
    root.setAttribute('style', 'font-family:' + cs.fontFamily + ';font-size:' + cs.fontSize + ';color:' + cs.color);
    var st = document.createElementNS(NS, 'style');
    st.textContent = cssText();
    root.appendChild(st);
    var bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('x', x); bg.setAttribute('y', y); bg.setAttribute('width', w); bg.setAttribute('height', h); bg.setAttribute('fill', '#ffffff');
    root.appendChild(bg);
    root.appendChild(wrap);
    return { root: root, x: x, y: y, w: w, h: h, scale: scale, pw: pw, ph: ph };
  }

  // A picture's own URL -> a data URL (same origin / blob: / data:), or null (another origin, gone, ...)
  function dataUrlOf(url, cache) {
    if (!url) return Promise.resolve(null);
    if (/^data:/i.test(url)) return Promise.resolve(url);
    if (cache[url]) return cache[url];
    var abs;
    try { abs = new URL(url, location.href); } catch (e) { return Promise.resolve(null); }
    if (abs.protocol !== 'blob:' && abs.origin !== location.origin) return Promise.resolve(null);
    cache[url] = fetch(abs.href).then(function (r) { return r.ok ? r.blob() : null; }).then(function (bl) {
      if (!bl) return null;
      return new Promise(function (res) { var fr = new FileReader(); fr.onload = function () { res(fr.result); }; fr.onerror = function () { res(null); }; fr.readAsDataURL(bl); });
    }, function () { return null; });
    return cache[url];
  }

  function inlinePictures(root) {
    var cache = {}, jobs = [];
    Array.prototype.forEach.call(root.querySelectorAll('image'), function (im) {
      var href = im.getAttribute('href') || im.getAttributeNS(XLINK, 'href');
      jobs.push(dataUrlOf(href, cache).then(function (d) {
        if (!d) { if (im.parentNode) im.parentNode.removeChild(im); return; }
        im.removeAttributeNS(XLINK, 'href');
        im.setAttribute('href', d);
      }));
    });
    Array.prototype.forEach.call(root.querySelectorAll('img'), function (im) {
      jobs.push(dataUrlOf(im.getAttribute('src'), cache).then(function (d) {
        if (!d) { if (im.parentNode) im.parentNode.removeChild(im); return; }
        im.setAttribute('src', d);
      }));
    });
    Array.prototype.forEach.call(root.querySelectorAll('iframe, script'), function (el) { if (el.parentNode) el.parentNode.removeChild(el); }); // not drawn in a picture
    return Promise.all(jobs);
  }

  function rasterize(snap) {
    return inlinePictures(snap.root).then(function () {
      var text = new XMLSerializer().serializeToString(snap.root);
      var url = 'data:image/svg+xml;base64,' + b64bytes(new TextEncoder().encode(text)); // a data: URL (not blob:) keeps the canvas readable with <foreignObject>
      return new Promise(function (res, rej) {
        var img = new Image(), done = false;
        var t = setTimeout(function () { if (!done) { done = true; rej(new Error('the picture took too long')); } }, LOAD_MS);
        img.onload = function () { if (!done) { done = true; clearTimeout(t); res(img); } };
        img.onerror = function () { if (!done) { done = true; clearTimeout(t); rej(new Error('the picture could not be drawn')); } };
        img.src = url;
      });
    }).then(function (img) {
      var cv = document.createElement('canvas');
      cv.width = snap.pw; cv.height = snap.ph;
      var ctx = cv.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      return new Promise(function (res, rej) {
        try {
          cv.toBlob(function (bl) {
            if (!bl) { rej(new Error('PNG encoding failed')); return; }
            res({ blob: bl, pw: cv.width, ph: cv.height, scale: snap.scale, x: snap.x, y: snap.y, w: snap.w, h: snap.h });
          }, 'image/png');
        } catch (e) { rej(e); }
      });
    });
  }

  function blobToBase64(bl) {
    return bl.arrayBuffer().then(function (buf) { return b64bytes(new Uint8Array(buf)); });
  }

  return { snapshot: snapshot, rasterize: rasterize, blobToBase64: blobToBase64, STRIP: STRIP, SCALE: SCALE, MAX_SIDE: MAX_SIDE, MAX_PIXELS: MAX_PIXELS, MARGIN: MARGIN };
})();
