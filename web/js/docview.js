// Markdown / HTML attachments shown AS DOCUMENTS inside their file node (instead of a thumbnail of the first lines).
//
//   .md .markdown   rendered by VT.Markdown, the very renderer of the doc kind (nodekinds.js): same look (class md-doc), no raw HTML,
//                   links open as on a doc node: a click on a link never navigates the app page (its default is stopped here), and
//                   linknode.js (L.targetAt: an `.md-doc a[href]` under the pointer) opens an http / https link in a new tab and hands a mailto:
//                   link to a new window too (never this tab); the same click also selects the node (decided 2026-12-11, B-13: 開く). (No hand cursor over such a link: linknode.js shows it on doc nodes only.)
//   .html .htm      shown by a sandboxed <iframe srcdoc> (sandbox="" = no scripts, no same-origin, no forms, no popups, no top navigation)
//                   whose document starts with a CSP <meta> (default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:),
//                   inside an app page whose own CSP <meta> says frame-src about: data: blob: (index.html), and whose source was first rebuilt by
//                   a strict allow-list sanitizer (script / iframe / object / embed / base / meta / link dropped, on* attributes dropped, links
//                   only to #fragments, images only data: URLs, css url() only data:). What each layer stops: the sandbox = scripts, forms,
//                   popups, top navigation; the frame's CSP = every load (images, css, fonts, fetch ...); the page's frame-src = the frame
//                   navigating ITSELF (a sandbox="" frame may follow <a> / <area> / svg <a> links: only frame-src or the sanitizer stops that);
//                   the sanitizer = strips all of it before. The e2e test (s7_docview.py) clicks every link kind with the sanitizer bypassed.
//   Over 2 MB only the first 2 MB are shown (the caption says so); the bytes of the file are untouched.
//
// Scrolling: the node holds a scroll area (overflow:auto, thin visible scrollbars). THE WHEEL RULE: over a Markdown page that overflows, the wheel
// scrolls THE PAGE and never zooms the canvas (also at its ends, overscroll-behavior: contain); over a Markdown page that fits it zooms as before;
// over an HTML page the wheel NEVER zooms (a sandboxed frame keeps the wheel to itself); Ctrl+wheel always zooms the canvas (over an HTML page a
// shield takes the wheel while Ctrl is down). Dragging inside the page selects text / drags its scrollbars; the node is moved by its edge ring or
// its caption strip. The attachment's file is still taken out by double-clicking the caption / the ring, or by the right-click menu.
var VT = window.VT || (window.VT = {});

VT.DocView = (function () {
  var D = {
    MIN_H: 90,                       // a file node at least this tall is shown as a document
    DEFAULT: { w: 380, h: 440 },     // size of a NEW md / html file node
    MIN: { w: 160, h: 120 },         // smallest size the user can give it (every file node is resizable, see nodekinds.js 'file')
    MAX_BYTES: 2 * 1024 * 1024,
    RETRY_MS: 5000, RETRY_MAX_MS: 5 * 60 * 1000, // a failed fetch is asked again after 5 s, 10 s, 20 s ... at most every 5 minutes
    CAP_H: 36, PAD: 9,               // the ring of PAD px around the page is the node's own: grab it to move (the outer 4 px start a line, as on any box)
    cache: Object.create(null),  // (own names only: the hashes come from the sheet)
    uid: 0,
    CSP: "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'"
  };
  var XHTML = 'http://www.w3.org/1999/xhtml';

  function extOf(name) { var m = /\.([A-Za-z0-9]{1,8})$/.exec(name || ''); return m ? m[1].toLowerCase() : ''; }
  // 'md' | 'html' | null
  D.kindOf = function (c) {
    var ext = extOf(c && c.name), mime = String(c && c.mime || '').toLowerCase().split(';')[0];
    if (ext === 'md' || ext === 'markdown' || ext === 'mdown' || ext === 'mkd' || mime === 'text/markdown') return 'md';
    if (ext === 'html' || ext === 'htm' || ext === 'xhtml' || mime === 'text/html' || mime === 'application/xhtml+xml') return 'html';
    return null;
  };
  D.expects = function (name, mime) { return !!D.kindOf({ name: name, mime: mime }); };
  // a file node is a document view when it is one of the kinds and big enough (a short row is the classic icon + name)
  D.isView = function (n, c) { return !!(n && n.type === 'file' && c && c.hash && n.h >= D.MIN_H && D.kindOf(c)); };

  // ---------- loading ----------
  function readUpTo(url, max) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      if (!r.body || !r.body.getReader) return r.arrayBuffer().then(function (b) { return { bytes: new Uint8Array(b.slice(0, max)), truncated: b.byteLength > max }; });
      var rd = r.body.getReader(), parts = [], n = 0;
      function pump() {
        return rd.read().then(function (x) {
          if (!x.done) { parts.push(x.value); n += x.value.length; }
          if (x.done || n > max) {
            var truncated = n > max;
            if (!x.done && rd.cancel) rd.cancel();
            var out = new Uint8Array(Math.min(n, max)), o = 0;
            parts.forEach(function (p) { var take = Math.min(p.length, out.length - o); if (take > 0) { out.set(p.subarray(0, take), o); o += take; } });
            return { bytes: out, truncated: truncated };
          }
          return pump();
        });
      }
      return pump();
    });
  }
  // UTF-8 first. Not UTF-8: an HTML page says its charset; a Markdown file has no such mark, and one that is not UTF-8 here is most
  // probably Shift_JIS (decided 2026-12-12, B-12).
  function decode(bytes, kind) {
    var text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) {
      var head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048)), m = kind === 'html' ? /charset\s*=\s*["']?([\w-]+)/i.exec(head) : null;
      var label = (m && m[1]) || (kind === 'md' ? 'shift_jis' : 'utf-8');
      try { text = new TextDecoder(label).decode(bytes); } catch (e2) { text = new TextDecoder('utf-8').decode(bytes); } // a Shift_JIS page, an unknown label ...
    }
    return text.replace(/^﻿/, '');
  }
  function load(entry, c) {
    readUpTo(VT.Attach.blobUrl(c, false), D.MAX_BYTES).then(function (r) {
      var text = decode(r.bytes, entry.kind);
      if (text.indexOf('\u0000') >= 0) return fail(entry);
      var patch = { state: 'ok', truncated: r.truncated, truncatedNote: r.truncated };
      if (entry.kind === 'html') {
        var s = sanitizeHtml(text);
        if (s == null) return fail(entry);
        patch.srcdoc = s;
      } else patch.text = text;
      finish(entry, patch);
    }, function (e) { failedFetch(entry, e); }).catch(function () { fail(entry); }); // (a failure after the fetch: not a document)
  }
  function finish(entry, patch) {
    Object.keys(patch).forEach(function (k) { entry[k] = patch[k]; });
    entry.id = ++D.uid;
    if (VT.app) VT.app.requestRender();
  }
  function fail(entry) { finish(entry, { state: 'none' }); } // not a document (for good)
  // the fetch failed (the host was out of reach, a hiccup): no document for now, asked again after a while (B-13)
  function failedFetch(entry, e) {
    if (/^HTTP (400|403)$/.test(e && e.message)) return fail(entry); // refused (not this sheet's, a bad name): asking again changes nothing
    var wait = Math.min(D.RETRY_MAX_MS, D.RETRY_MS * Math.pow(2, entry.tries || 0));
    finish(entry, { state: 'none', again: Date.now() + wait, tries: (entry.tries || 0) + 1 });
    setTimeout(function () { if (VT.app) VT.app.requestRender(); }, wait + 50);
  }

  // The state of an attachment's document: {state:'pending'} | {state:'ok', kind, text | srcdoc, truncated} | {state:'none'}; null when not md / html.
  D.get = function (c) {
    if (!c || !c.hash) return null;
    var kind = D.kindOf(c);
    if (!kind) return null;
    var e = D.cache[c.hash];
    if (e && !(e.again && Date.now() >= e.again)) return e;
    // (asked again: it stays 'none' on the screen until the answer is in, no spinner each time)
    e = D.cache[c.hash] = { state: e ? 'none' : 'pending', kind: kind, id: ++D.uid, tries: e ? e.tries : 0 };
    load(e, c);
    return e;
  };

  // ---------- the HTML sanitizer (client side, before the iframe; the sandbox + CSP are the other two layers) ----------
  var DROP = /^(script|noscript|iframe|frame|frameset|object|embed|applet|base|link|meta|template|portal|foreignobject|animate|animatemotion|animatetransform|set|handler|listener|audio|video|source|track|dialog)$/;
  var URL_ATTR = /^(href|src|xlink:href|action|formaction|poster|background|data|srcset|ping|cite|longdesc|usemap|codebase|manifest|icon|lowsrc|dynsrc|archive|profile|classid)$/;
  var DATA_IMG = /^data:image\/(png|jpe?g|gif|webp|bmp|avif|x-icon|svg\+xml)[;,]/i;
  // css: @import dropped, every url(...) emptied unless it starts right away with data:image/, old IE script hooks broken.
  // Every step is one pass over the text (time in proportion to its length). Longer than the shown part of a file: nothing is kept.
  function cleanCss(s) {
    s = String(s);
    if (s.length > D.MAX_BYTES) return '';
    return emptyUrls(s.replace(/@import[^;]*;?/gi, '')).replace(/expression\s*\(|behavior\s*:|-moz-binding\s*:/gi, 'x(');
  }
  // url( ... ) up to the first ")" -> url(); kept as it is when "data:image/" follows "url(" directly (no space, no quote).
  // A url( with no ")" after it stays as it is. (Same output as the earlier single regex, url\(\s*(['"]?)(?!data:image\/)[^)]*\1\s*\).)
  function emptyUrls(s) {
    var re = /url\(/gi, out = '', from = 0, close = -1, m;
    while ((m = re.exec(s))) {
      var p = m.index + 4;
      if (close < p) { close = s.indexOf(')', p); if (close < 0) break; } // the first ")" at or after p; looked up again only once passed
      if (/^data:image\//i.test(s.slice(p, p + 11))) continue;          // kept; the scan goes on right after this "url("
      out += s.slice(from, m.index) + 'url()';
      from = re.lastIndex = close + 1;
    }
    return out + s.slice(from);
  }
  // one pass over a parsed document; returns how many things it had to change
  function cleanDoc(doc) {
    var changed = 0, all = Array.prototype.slice.call(doc.querySelectorAll('*'));
    all.forEach(function (el) {
      if (!el.parentNode) return;
      var tag = el.localName.toLowerCase();
      if (DROP.test(tag)) { el.parentNode.removeChild(el); changed++; return; }
      Array.prototype.slice.call(el.attributes).forEach(function (a) {
        var name = a.name.toLowerCase(), v = a.value;
        if (/^on/.test(name) || name === 'target' || name === 'srcdoc' || name === 'http-equiv') { el.removeAttribute(a.name); changed++; return; }
        if (name === 'style') { var cs = cleanCss(v); if (cs !== v) { el.setAttribute(a.name, cs); changed++; } return; }
        if (URL_ATTR.test(name)) {
          var t = v.replace(/[\u0000- ]+/g, '');
          var keep = ((name === 'href' || name === 'xlink:href') && /^#/.test(t) && /^(a|area|use|image)$/.test(tag) && tag !== 'image') ||
            ((name === 'src' || name === 'background' || name === 'poster') && DATA_IMG.test(t));
          if (!keep) { el.removeAttribute(a.name); changed++; }
        }
      });
      if (tag === 'style') { var s0 = el.textContent, s1 = cleanCss(s0); if (s0 !== s1) { el.textContent = s1; changed++; } }
    });
    return changed;
  }
  // -> the srcdoc string, or null when the page cannot be made safe in 3 passes
  function sanitizeHtml(src) {
    var parse = function (s) { return new DOMParser().parseFromString(s, 'text/html'); }; // an inert document: no script runs, nothing loads
    var doc = parse(src), out = '';
    for (var pass = 0; pass < 3; pass++) {
      cleanDoc(doc);
      out = '<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="' + D.CSP + '"><meta charset="utf-8">' +
        '<style>html{background:#fff}</style>' + doc.head.innerHTML + '</head>' + doc.body.outerHTML + '</html>';
      var again = parse(out);
      var hc = again.head.children, mine = (hc[0] && hc[0].localName === 'meta' ? 1 : 0) + (hc[1] && hc[1].localName === 'meta' ? 1 : 0);
      // what we wrote must itself be clean: re-parse it, count what a second pass would still remove (our own 2 metas, CSP + charset, are first in the head)
      var extra = cleanDoc(again) - mine;
      if (extra <= 0) return out;
      doc = again;
    }
    return null;
  }
  D.sanitizeHtml = sanitizeHtml; // (for the test)
  D._cleanCss = cleanCss;         // (for tests/unit/docview_css.test.js: no DOM needed)

  // ---------- drawing (called by attachments.js renderFace) ----------
  // Builds the face of a file node that is a document view; returns a handle for resize(). entry.state must be 'ok'.
  D.render = function (view, f, n, c, entry, caption) {
    var h = { entry: entry, f: f };
    h.bg = view.el('rect', { 'class': 'att-thumb-bg', rx: 3, ry: 3 }, f);
    h.fo = view.el('foreignObject', { 'class': 'dv-fo' }, f);
    var wrap = document.createElementNS(XHTML, 'div');
    wrap.setAttribute('class', 'dv-wrap');
    h.fo.appendChild(wrap);
    if (entry.kind === 'md') {
      var d = document.createElementNS(XHTML, 'div');
      d.setAttribute('class', 'md-doc dv-body dv-md');
      d.setAttribute('data-dv', 'md');
      VT.Text.applyTo(d, VT.Text.styleOf(c));
      d.style.fontSize = '14px';
      d.innerHTML = VT.Markdown.render(entry.text || ''); // escaped + whitelisted tags only (markdown.js)
      var stop = function (e) { if (e.target.closest && e.target.closest('a')) e.preventDefault(); }; // the page never follows a link itself; linknode.js opens it (new tab), as on a doc node
      d.addEventListener('click', stop); d.addEventListener('auxclick', stop);
      wrap.appendChild(d);
    } else {
      var fr = document.createElementNS(XHTML, 'iframe');
      fr.setAttribute('class', 'dv-body dv-frame');
      fr.setAttribute('data-dv', 'html');
      fr.setAttribute('sandbox', ''); // everything off: no scripts, no same-origin, no forms, no popups, no top navigation
      fr.setAttribute('referrerpolicy', 'no-referrer');
      fr.setAttribute('tabindex', '-1');
      fr.setAttribute('title', c.name || 'HTML');
      fr.setAttribute('srcdoc', entry.srcdoc);
      wrap.appendChild(fr);
      var sh = document.createElementNS(XHTML, 'div'); // over the page only while Ctrl is down: Ctrl+wheel there zooms the canvas
      sh.setAttribute('class', 'dv-shield');
      wrap.appendChild(sh);
    }
    h.name = view.el('text', { 'class': 'att-name', 'text-anchor': 'middle' }, f);
    h.size = view.el('text', { 'class': 'att-size', 'text-anchor': 'middle' }, f);
    h.name.textContent = caption.name;
    var note = entry.kind === 'html' ? '　HTML・表示のみ' : '';
    h.size.textContent = caption.size + (entry.truncated ? '・先頭 2 MB のみ' : '') + note;
    if (entry.kind === 'html') {
      var tt = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      tt.textContent = 'HTML は表示専用です（スクリプト・フォーム・リンク・外部の画像や CSS は読み込みません）。ダブルクリックでファイルを取り出します';
      h.size.appendChild(tt);
    }
    D.resize(h, n);
    return h;
  };

  // size / position of the parts (no DOM rebuild: the scroll position and the loaded page stay)
  D.resize = function (h, n) {
    var P = D.PAD, aw = Math.max(8, n.w - P * 2), ah = Math.max(8, n.h - P - D.CAP_H);
    h.bg.setAttribute('x', P); h.bg.setAttribute('y', P); h.bg.setAttribute('width', aw); h.bg.setAttribute('height', ah);
    h.fo.setAttribute('x', P + 1); h.fo.setAttribute('y', P + 1); h.fo.setAttribute('width', Math.max(1, aw - 2)); h.fo.setAttribute('height', Math.max(1, ah - 2));
    h.name.setAttribute('x', n.w / 2); h.name.setAttribute('y', n.h - 20);
    h.size.setAttribute('x', n.w / 2); h.size.setAttribute('y', n.h - 6);
  };

  // ---------- pointer / wheel rules (used by interaction.js) ----------
  // Is this pointer target a page of a document view (md body)? Then the page owns the gesture (select text, scrollbar): no node move starts.
  D.ownsPointer = function (target) { return !!(target && target.closest && target.closest('.dv-body')); };
  // wheel over a page that overflows -> the page scrolls (return true), unless Ctrl is down (the canvas zooms)
  D.wheelScrolls = function (e) {
    if (e.ctrlKey || e.metaKey) return false;
    var b = e.target && e.target.closest && e.target.closest('.dv-md');
    return !!b && (b.scrollHeight > b.clientHeight + 1 || b.scrollWidth > b.clientWidth + 1);
  };

  // Ctrl held -> the shield over an HTML page takes the wheel (a sandboxed page would otherwise get it: the browser would zoom the whole
  // page). Focus that a click put into the frame is given back so the key press is seen here.
  D.init = function () {
    var body = document.body;
    function ctrl(e) { body.classList.toggle('dv-ctrl', !!(e.ctrlKey || e.metaKey)); }
    window.addEventListener('keydown', ctrl, true);
    window.addEventListener('keyup', ctrl, true);
    window.addEventListener('pointermove', ctrl, true);
    // a file dragged in from the desktop must reach the canvas' drop handler, not the sandboxed frame under the pointer: the shield covers the pages during a drag
    window.addEventListener('dragenter', function () { body.classList.add('dv-drag'); }, true);
    window.addEventListener('drop', function () { body.classList.remove('dv-drag'); }, true);
    window.addEventListener('dragend', function () { body.classList.remove('dv-drag'); }, true);
    window.addEventListener('dragleave', function (e) { if (!e.relatedTarget) body.classList.remove('dv-drag'); }, true);
    window.addEventListener('blur', function () {
      body.classList.remove('dv-ctrl');
      var a = document.activeElement;
      if (a && a.classList && a.classList.contains('dv-frame')) setTimeout(function () { try { a.blur(); window.focus(); } catch (e) { /* ignore */ } }, 0);
    });
  };
  document.addEventListener('DOMContentLoaded', D.init);

  return D;
})();
