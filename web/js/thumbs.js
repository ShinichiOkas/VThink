// Thumbnails of file attachments: "as far as possible, show the file's content instead of a file icon".
//
//   VT.Thumbs.get(c)   -> {state:'pending'} | {state:'ok', href[, w, h]} | {state:'ok', lines:[...]} | {state:'none'}
//                         for a file node's content c ({hash, name, mime, size}); the first call starts the work, the
//                         node is redrawn (app.requestRender) when something arrives. The face is drawn by attachments.js.
//
// What makes a thumbnail, and where:
//   svg      the ORIGINAL bytes as a Blob (image/svg+xml) in an <image> (= <img>: static mode, nothing runs, nothing external is
//            loaded, foreignObject text is drawn). Over SVG_MAX (20 MB) / not decodable / slow -> the plain file row/icon.
//   raster   bmp / ico / avif ... the browser can decode but the host does not serve inline: fetched, re-typed, shown.
//   text     txt / md / csv / json / source code: the first lines, drawn by us (client side, SVG text).
//   video    the first frame (a <video> in memory, drawn to a canvas, client side).
//   office   pptx / docx / xlsx (+ legacy): the HOST makes a PNG with its Microsoft Office (server/thumbs.js, GET /thumb/<hash>),
//            only when Office is installed there and the host has not switched thumbnails off (ping.thumbs). Otherwise none.
// pdf: not done (no PDF renderer is bundled; Office does not export PDF pages as pictures).
var VT = window.VT || (window.VT = {});

VT.Thumbs = (function () {
  var T = {
    MIN_H: 90,            // a file node at least this tall is drawn as a thumbnail card; shorter = the classic icon + name line
    BIG: { w: 220, h: 170 }, // size of a new file node that is expected to get a thumbnail
    caps: { office: {}, enabled: false, detected: false },
    cache: Object.create(null), // hash -> entry (own names only: the hashes come from the sheet)
    RETRY_MS: 5000, RETRY_MAX_MS: 5 * 60 * 1000, // a 'none' that may change is asked again after 5 s, 10 s, 20 s ... at most every 5 minutes
    uid: 0
  };
  var OFFICE_KIND = {
    pptx: 'ppt', ppt: 'ppt', pptm: 'ppt', ppsx: 'ppt', pps: 'ppt', potx: 'ppt',
    docx: 'word', doc: 'word', docm: 'word', dotx: 'word', rtf: 'word',
    xlsx: 'excel', xls: 'excel', xlsm: 'excel', xlsb: 'excel'
  };
  var TEXT_EXT = ('txt md markdown csv tsv json jsonl log ini cfg conf yaml yml toml xml html htm css js mjs cjs ts tsx jsx py rb go rs java kt swift c h cpp hpp cs php sh bat ps1 sql tex').split(' ');
  var VIDEO_EXT = 'mp4 webm mov m4v ogv mkv'.split(' ');
  var RASTER_MIME = { bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff', jfif: 'image/jpeg' };

  function extOf(name) { var m = /\.([A-Za-z0-9]{1,5})$/.exec(name || ''); return m ? m[1].toLowerCase() : ''; }
  T.extOf = extOf;

  T.hostPage = false; // true only when the page came through the host's own listener (the ping says so): the host switch is for the host
  T.setCaps = function (c, hostPage) {
    if (!c) return;
    if (hostPage != null) T.hostPage = hostPage;
    var was = T.caps.enabled;
    T.caps = { office: c.office || {}, enabled: !!c.enabled, detected: c.detected !== false };
    if (was !== T.caps.enabled) { // switched on / off: forget the office answers and ask again
      Object.keys(T.cache).forEach(function (h) { if (T.cache[h].kind === 'office') delete T.cache[h]; });
    }
    if (!T.caps.detected && !T.retrying) { // the host is still asking the registry: ask again shortly
      T.retrying = true;
      setTimeout(function () {
        T.retrying = false;
        fetch('/api/ping').then(function (r) { return r.json(); }).then(function (j) { if (j && j.thumbs) T.setCaps(j.thumbs, !!j.hostPage); }).catch(function () { });
      }, 1000);
    }
    if (VT.app) VT.app.requestRender();
  };

  // 'svg' | 'raster' | 'text' | 'video' | 'office' | null  (by name / mime of the attachment)
  T.kindOf = function (c) {
    var ext = extOf(c && c.name), mime = String(c && c.mime || '').toLowerCase();
    if (ext === 'svg' || mime === 'image/svg+xml') return 'svg';
    if (RASTER_MIME[ext] || (/^image\//.test(mime) && !/^image\/(png|jpeg|gif|webp)$/.test(mime))) return 'raster';
    if (OFFICE_KIND[ext]) return 'office';
    if (/^video\//.test(mime) || VIDEO_EXT.indexOf(ext) >= 0) return 'video';
    if (TEXT_EXT.indexOf(ext) >= 0 || /^text\//.test(mime)) return 'text';
    return null;
  };
  T.officeKind = function (c) { return OFFICE_KIND[extOf(c && c.name)] || null; };

  // Will a NEW file node of this file most probably get a thumbnail? (then it is created card-sized at once)
  T.expectsThumb = function (name, mime) {
    var c = { name: name, mime: mime }, k = T.kindOf(c);
    if (k === 'svg') return false; // attachments.js decides for an svg by really decoding it first (T.probeSvg)
    if (k === 'office') return !!(T.caps.detected && T.caps.enabled && T.caps.office[T.officeKind(c)]);
    return k === 'raster' || k === 'text' || k === 'video';
  };

  function blobUrl(c) { return VT.Attach.blobUrl(c, false); }
  function done(entry, patch) {
    Object.keys(patch).forEach(function (k) { entry[k] = patch[k]; });
    entry.id = ++T.uid;
    if (VT.app) VT.app.requestRender();
  }
  function fail(entry) { done(entry, { state: 'none' }); } // this file gives no thumbnail (for good)
  // no thumbnail FOR NOW: the fetch failed, or the host said no Office thumbnail (its settings / what it allows may change, F-11).
  // Asked again after a while (B-13); `ticks`: also redraw then, so the card updates by itself.
  function later(entry, ticks) {
    var wait = Math.min(T.RETRY_MAX_MS, T.RETRY_MS * Math.pow(2, entry.tries || 0));
    done(entry, { state: 'none', again: Date.now() + wait, tries: (entry.tries || 0) + 1 });
    if (ticks) setTimeout(function () { if (VT.app) VT.app.requestRender(); }, wait + 50);
  }
  function failedFetch(entry, e) { // refused (not this sheet's, a bad name): asking again changes nothing
    if (/^HTTP (400|403)$/.test(e && e.message)) fail(entry); else later(entry, true);
  }

  // ---------- svg ----------
  // The ORIGINAL SVG, untouched, shown as a picture: the bytes become a Blob typed image/svg+xml and go to an <image> (the
  // same engine as <img>). A picture loaded that way is in "secure static mode": no script runs, nothing external is fetched
  // (http(s) <image>/<use>/css url() inside it are not followed), no forms / navigation; <foreignObject> HTML text IS drawn
  // (draw.io, Figma ...). That is why it needs no sanitizing here (the strict sanitizer is only for icon nodes, icons.js).
  T.SVG_MAX = 20 * 1024 * 1024; // a bigger SVG is not read at all: the plain file card
  function svgBlobUrl(blobOrFile) { return URL.createObjectURL(new Blob([blobOrFile], { type: 'image/svg+xml' })); }
  // Does the browser decode this SVG as a picture? -> Promise<{w, h}> (natural size; a viewBox-only SVG gets its viewBox ratio) or null
  T.probeSvg = function (file) {
    if (!file || file.size > T.SVG_MAX) return Promise.resolve(null);
    return new Promise(function (ok) {
      var url = svgBlobUrl(file), im = new Image(), over = false;
      var timer = setTimeout(function () { end(null); }, 15000);
      function end(r) { if (over) return; over = true; clearTimeout(timer); URL.revokeObjectURL(url); ok(r); }
      im.onload = function () { end({ w: im.naturalWidth || 0, h: im.naturalHeight || 0 }); };
      im.onerror = function () { end(null); };
      im.src = url;
    });
  };
  function loadSvg(entry, c) {
    if ((c.size || 0) > T.SVG_MAX) return fail(entry);
    fetch(blobUrl(c)).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); }).then(function (b) {
      if (b.size > T.SVG_MAX) return fail(entry);
      var url = svgBlobUrl(b), im = new Image(), over = false;
      var timer = setTimeout(function () { end(false); }, 20000);
      function end(good) {
        if (over) return; over = true; clearTimeout(timer);
        if (good) done(entry, { state: 'ok', href: url, w: im.naturalWidth || 1, h: im.naturalHeight || 1 });
        else { URL.revokeObjectURL(url); fail(entry); }
      }
      im.onload = function () { end(true); };
      im.onerror = function () { end(false); };
      im.src = url;
    }, function (e) { failedFetch(entry, e); }).catch(function () { fail(entry); }); // (a failure after the fetch: no thumbnail)
  }

  // ---------- raster the host does not serve inline ----------
  function loadRaster(entry, c) {
    fetch(blobUrl(c)).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); }).then(function (b) {
      var mime = /^image\//.test(c.mime || '') ? c.mime : (RASTER_MIME[extOf(c.name)] || 'image/png');
      var url = URL.createObjectURL(new Blob([b], { type: mime })), im = new Image();
      im.onload = function () { done(entry, { state: 'ok', href: url, w: im.naturalWidth, h: im.naturalHeight }); };
      im.onerror = function () { URL.revokeObjectURL(url); fail(entry); };
      im.src = url;
    }, function (e) { failedFetch(entry, e); }).catch(function () { fail(entry); }); // (a failure after the fetch: no thumbnail)
  }

  // ---------- text: the first lines ----------
  function readHead(url, max) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      if (!r.body || !r.body.getReader) return r.arrayBuffer().then(function (b) { return new Uint8Array(b.slice(0, max)); });
      var rd = r.body.getReader(), parts = [], n = 0;
      function pump() {
        return rd.read().then(function (x) {
          if (x.done || n >= max) {
            if (!x.done && rd.cancel) rd.cancel();
            var out = new Uint8Array(Math.min(n, max)), o = 0;
            parts.forEach(function (p) { var take = Math.min(p.length, out.length - o); out.set(p.subarray(0, take), o); o += take; });
            return out;
          }
          parts.push(x.value); n += x.value.length;
          return pump();
        });
      }
      return pump();
    });
  }
  function loadText(entry, c) {
    readHead(blobUrl(c), 4096).then(function (bytes) {
      var s = new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
      if (s.indexOf('\u0000') >= 0 || !s.trim()) return fail(entry);
      var lines = s.replace(/\r\n?/g, '\n').split('\n').slice(0, 16).map(function (l) { l = l.replace(/\t/g, '  '); return l.length > 56 ? l.slice(0, 55) + '…' : l; });
      done(entry, { state: 'ok', lines: lines });
    }, function (e) { failedFetch(entry, e); }).catch(function () { fail(entry); }); // (a failure after the fetch: no thumbnail)
  }

  // ---------- video: the first frame ----------
  function loadVideo(entry, c) {
    fetch(blobUrl(c)).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); }).then(function (b) {
      var ext = extOf(c.name), mime = /^video\//.test(c.mime || '') ? c.mime : (ext === 'webm' ? 'video/webm' : ext === 'mov' ? 'video/quicktime' : 'video/mp4');
      var url = URL.createObjectURL(new Blob([b], { type: mime })), v = document.createElement('video'), finished = false;
      function end(patch) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url);
        if (patch) done(entry, patch); else fail(entry);
      }
      var timer = setTimeout(function () { end(null); }, 20000);
      v.muted = true; v.preload = 'auto'; v.playsInline = true;
      v.onerror = function () { end(null); };
      v.onloadeddata = function () { try { v.currentTime = isFinite(v.duration) && v.duration > 0 ? Math.min(1, v.duration * 0.1) : 0.1; } catch (e) { end(null); } }; // (a recorded webm may have no duration)
      v.onseeked = function () {
        try {
          var w = v.videoWidth, h = v.videoHeight;
          if (!w || !h) return end(null);
          var k = Math.min(1, 480 / w), cv = document.createElement('canvas');
          cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
          cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
          end({ state: 'ok', href: cv.toDataURL('image/jpeg', 0.8), w: cv.width, h: cv.height });
        } catch (e) { end(null); }
      };
      v.src = url;
    }, function (e) { failedFetch(entry, e); }).catch(function () { fail(entry); }); // (a failure after the fetch: no thumbnail)
  }

  // ---------- office: ask the host (it makes the PNG with its Office; 202 = coming, poll) ----------
  function loadOffice(entry, c) {
    if (!VT.Attach.okHash(c.hash)) return fail(entry); // never put a hash from the shared drawing into a URL unchecked (C-01)
    var url = '/thumb/' + c.hash + '?sheet=' + encodeURIComponent(VT.app.sheet) + '&ext=' + encodeURIComponent(extOf(c.name)), tries = 0;
    function ask() {
      fetch(url).then(function (r) {
        if (r.status === 200) { done(entry, { state: 'ok', href: url }); return; }
        if (r.status === 202 && ++tries < 100) { setTimeout(ask, 1500); return; }
        later(entry, false); // the host's "none" (not allowed / switched off / failed): asked again at a later draw
      }).catch(function () { if (++tries < 4) setTimeout(ask, 2000); else failedFetch(entry); });
    }
    ask();
  }

  T.get = function (c) {
    if (!c || !c.hash) return null;
    var e = T.cache[c.hash], kind = T.kindOf(c);
    if (e && !(e.again && Date.now() >= e.again)) return e;
    var tries = e ? e.tries : 0;
    if (!kind) return (T.cache[c.hash] = { state: 'none', kind: null, id: ++T.uid });
    if (kind === 'office') {
      var ok = T.caps.detected && T.caps.enabled && T.caps.office[T.officeKind(c)];
      if (!T.caps.detected) return { state: 'pending', kind: kind, id: 0 }; // capabilities not known yet: not cached, asked again at the next draw
      if (!ok) return (T.cache[c.hash] = { state: 'none', kind: kind, id: ++T.uid });
    }
    // (asked again: it stays 'none' on the screen until the answer is in, no spinner each time)
    e = T.cache[c.hash] = { state: e ? 'none' : 'pending', kind: kind, id: ++T.uid, tries: tries };
    ({ svg: loadSvg, raster: loadRaster, text: loadText, video: loadVideo, office: loadOffice })[kind](e, c);
    return e;
  };

  // ---------- the card of a file node (called by attachments.js renderFace) ----------
  // The card is resizable (corner handles, kinds.js VT.Resize; nodekinds.js 'file'): renderCard builds the parts once and returns a
  // handle; layoutCard(handle, n, caption) only moves / sizes them for a new n.w / n.h (the <image> is not recreated while dragging).
  // A picture (svg / raster / video frame / Office PNG) fits the box keeping its ratio; the first lines of a text file grow with the
  // card (never smaller than at the default size); the big file icon of a card without a picture is scaled to the box.
  var CAP_H = 36, PAD = 4;
  T.CAP_H = CAP_H;
  var TEXT_BASE = { w: 220 - PAD * 2 - 4, h: 170 - PAD - CAP_H - 4 }; // the text area of a default-size card (BIG): its text is drawn 1:1
  T.renderCard = function (view, f, n, c, entry, caption) {
    var h = { f: f };
    h.bg = view.el('rect', { 'class': 'att-thumb-bg', rx: 3, ry: 3 }, f);
    if (entry && entry.state === 'ok' && entry.href) {
      var im = h.img = view.el('image', { 'class': 'att-thumb-img', preserveAspectRatio: 'xMidYMid meet', href: entry.href }, f);
      im.addEventListener('load', function () { im.setAttribute('data-loaded', '1'); });
      im.addEventListener('error', function () { im.setAttribute('data-error', '1'); });
    } else if (entry && entry.state === 'ok' && entry.lines) {
      var box = h.lines = view.el('svg', { 'class': 'att-thumb-text', preserveAspectRatio: 'xMinYMin meet' }, f); // a nested <svg> clips to its box
      entry.lines.forEach(function (l, i) {
        var t = view.el('text', { 'class': 'att-thumb-line', x: 5, y: 12 + i * 11.5 }, box);
        t.textContent = l || ' ';
      });
    } else {
      // no picture (yet / ever): the classic document icon, big, in the middle
      var g = h.icon = view.el('g', { 'class': 'att-thumb-icon' }, f);
      view.el('path', { 'class': 'att-icon', d: 'M0,0 h17 l9,9 v23 h-26 z M17,0 v9 h9' }, g);
      var ext = extOf(c.name).toUpperCase();
      if (ext) { var et = view.el('text', { 'class': 'att-ext', x: 13, y: 26, 'text-anchor': 'middle' }, g); et.textContent = ext; }
      if (entry && entry.state === 'pending') { h.gen = view.el('text', { 'class': 'att-gen' }, f); h.gen.textContent = 'サムネイル生成中…'; }
    }
    h.name = view.el('text', { 'class': 'att-name', 'text-anchor': 'middle' }, f);
    h.size = view.el('text', { 'class': 'att-size', 'text-anchor': 'middle' }, f);
    h.size.textContent = caption.size;
    T.layoutCard(h, n, caption);
    return h;
  };
  T.layoutCard = function (h, n, caption) {
    var aw = Math.max(8, n.w - PAD * 2), ah = Math.max(8, n.h - PAD - CAP_H);
    function put(el, a) { Object.keys(a).forEach(function (k) { el.setAttribute(k, a[k]); }); }
    put(h.bg, { x: PAD, y: PAD, width: aw, height: ah });
    var inner = { x: PAD + 2, y: PAD + 2, width: Math.max(1, aw - 4), height: Math.max(1, ah - 4) };
    if (h.img) put(h.img, inner);
    if (h.lines) {
      var k = Math.max(1, Math.min(inner.width / TEXT_BASE.w, inner.height / TEXT_BASE.h)); // bigger card = bigger text, never below 1:1
      put(h.lines, inner);
      h.lines.setAttribute('viewBox', '0 0 ' + (inner.width / k) + ' ' + (inner.height / k));
    }
    if (h.icon) {
      var s = Math.max(0.8, Math.min(2.2, Math.min(aw, ah) / 70)), iw = 36 * s, ih = 32 * s;
      h.icon.setAttribute('transform', 'translate(' + (PAD + aw / 2 - iw / 2) + ',' + (PAD + ah / 2 - ih / 2) + ') scale(' + s + ')');
    }
    if (h.gen) put(h.gen, { x: PAD + 6, y: PAD + ah - 6 });
    put(h.name, { x: n.w / 2, y: n.h - 20 });
    put(h.size, { x: n.w / 2, y: n.h - 6 });
    h.name.textContent = caption.name;
  };

  // ---------- host setting ("サムネイルを Office で作る"): the right-click menu 表示 > ... (menus.js) ----------
  T.setEnabled = function (on) {
    return fetch('/api/thumbs', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VThink': '1' }, body: JSON.stringify({ enabled: !!on }) })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { T.setCaps(j); return j; });
  };
  T.menuItems = function () {
    if (!T.hostPage || !T.caps.detected || !Object.keys(T.caps.office).some(function (k) { return T.caps.office[k]; })) return [];
    return [{
      key: 'thumbs-office', label: 'Office ファイルのサムネイルを作る（このPCの Office を使う）', checked: T.caps.enabled,
      action: function () { T.setEnabled(!T.caps.enabled).then(function (j) { VT.app.toast(j.enabled ? 'サムネイルを Office で作ります' : 'Office でのサムネイル作成を止めました（ファイルアイコンのまま）'); }, function () { VT.app.toast('設定を変えられませんでした'); }); }
    }];
  };

  return T;
})();
