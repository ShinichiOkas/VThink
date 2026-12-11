// Link nodes: a pasted URL becomes a card with the page's title, its domain and (when the host can make one) a picture of the page.
//
//   VT.LinkNode.urlOf(text)   -> the normalized URL when `text` is exactly ONE http(s) URL (surrounding blanks allowed), else null.
//                                (attachments.js addText calls this: the only connection to the paste path)
//   VT.LinkNode.add(url, wp)  -> the new node's id (a node of kind 'link' centred on world point wp)
//   VT.LinkNode.open(url)     -> opens the URL in a NEW browser tab (noopener, noreferrer); only http(s) is ever opened
//   VT.LinkNode.openMail(url) -> a mailto: link of a Markdown page, handed to a NEW window too (never this tab: a mail handler that is
//                                a web page, e.g. a web mail registered for mailto:, would otherwise replace the app page)
//
// Node: type 'link'; content {text: title (editable by double-click; empty = the domain is shown), url, tv: picture version}.
// The face: the page picture on top (when there is one), then the title, then the domain row = the OPEN area.
//
// Click rules (the canvas keeps "click = select / drag, double-click = edit"):
//   - a click (no drag) on a link card's domain row or its open icon opens the page; Ctrl/Cmd+click anywhere on the card opens it too;
//   - a click on a link inside a rendered Markdown page (doc node, and an attached .md shown as a document by docview.js: [text](url),
//     bare URLs, mailto:) opens it; the app page itself never navigates (decided 2026-12-11, B-13: 開く);
//   - a URL written inside the text of any other box / memo opens with Ctrl/Cmd+click on the URL (a plain click only selects / drags).
//   Pointer capture hands every click to the <svg>, so the target is found by position (like onDblClick in interaction.js).
//
// The picture and the page title come from the HOST (server/linkthumb.js: POST /api/link, GET /linkthumb/<hash>.png): it opens the page
// in its own headless Edge / Chrome. The client only asks and shows <img>-style pictures; no page content is ever rendered here.
var VT = window.VT || (window.VT = {});

VT.LinkNode = (function () {
  var L = {
    SIZE: { w: 240, h: 190 },
    CAP_H: 50,
    caps: { enabled: false, private: false, detected: false, browser: false, hostPage: false },
    ownUrls: Object.create(null), // (own names only: the urls come from the sheet) urls this page's person pasted / asked a refresh for
    cache: Object.create(null),   // url -> entry {state:'pending'|'ok'|'none', id, title, hash, thumb, v, why}
    uid: 0
  };

  // ---------- URLs ----------
  L.safeUrl = function (u) { // the only thing ever opened: an absolute http(s) URL
    if (typeof u !== 'string' || u.length > 4000 || !/^https?:\/\//i.test(u)) return false;
    try { var p = new URL(u); return (p.protocol === 'http:' || p.protocol === 'https:') && !!p.hostname; } catch (e) { return false; }
  };
  L.urlOf = function (text) {
    var s = String(text == null ? '' : text).trim();
    if (!s || s.length > 2000 || /\s/.test(s) || !/^https?:\/\//i.test(s)) return null;
    try {
      var u = new URL(s);
      if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return null;
      return u.href;
    } catch (e) { return null; }
  };
  L.hostOf = function (url) { try { return new URL(url).host; } catch (e) { return ''; } };
  L.open = function (url) {
    if (!L.safeUrl(url)) { if (VT.app) VT.app.toast('このアドレスは開けません（http / https のみ）'); return false; }
    window.open(url, '_blank', 'noopener,noreferrer');
    return true;
  };
  L.openMail = function (url) {
    if (typeof url !== 'string' || url.length > 4000 || !/^mailto:[^\s]+$/i.test(url)) return false;
    window.open(url, '_blank', 'noopener,noreferrer'); // the OS mail program / the browser's mail handler; this tab stays the app
    return true;
  };

  // ---------- what the host knows about a URL (title, picture) ----------
  function request(url, refresh, own) { // own: THIS person made / asked for the link just now (only then may the host's private-address switch apply)
    var entry = L.cache[url];
    function done(patch) {
      Object.keys(patch).forEach(function (k) { entry[k] = patch[k]; });
      entry.id = ++L.uid; entry.at = Date.now();
      var w = entry.waiters; entry.waiters = null;
      if (VT.app) VT.app.requestRender();
      (w || []).forEach(function (fn) { fn(entry); });
    }
    var tries = 0;
    function ask(first) {
      fetch('/api/link', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VThink': '1' },
        body: JSON.stringify({ url: url, sheet: VT.app.sheet, refresh: !!(refresh && first), own: !!own })
      }).then(function (r) {
        if (r.status === 200 || r.status === 202 || r.status === 404) return r.json().then(function (j) { return { code: r.status, j: j }; });
        throw new Error('HTTP ' + r.status);
      }).then(function (x) {
        var j = x.j || {};
        if (j.state === 'pending' && ++tries < 100) { setTimeout(function () { ask(false); }, 1500); return; }
        if (j.state === 'ok') done({ state: 'ok', title: j.title || '', hash: j.hash || '', thumb: !!j.thumb, v: j.v || 0, why: '', hostOnly: !!j.hostOnly });
        else done({ state: 'none', why: j.why || '', title: j.title || '' });
      }).catch(function () { if (++tries < 3) setTimeout(function () { ask(false); }, 2000); else done({ state: 'none', why: 'error' }); });
    }
    ask(true);
  }
  L.info = function (url, own) {
    if (!L.safeUrl(url)) return { state: 'none', id: 0, why: 'bad url' };
    if (own) L.ownUrls[url] = true; else own = !!L.ownUrls[url]; // (a URL this person pasted stays theirs for this page's lifetime)
    var e = L.cache[url];
    // (a 'none' is asked again after a while: the host may have changed its settings. And an answer that was asked for WITHOUT `own` --
    //  e.g. by the first redraw of a just pasted card -- is asked again as an own request: the host's private switch counts for that)
    if (e && !(e.state === 'none' && e.at && Date.now() - e.at > 30000) && !(own && !e.own && e.state !== 'ok')) return e;
    var old = e;
    e = L.cache[url] = { state: 'pending', id: ++L.uid, title: '', thumb: false, own: !!own };
    if (old && old.waiters) { e.waiters = old.waiters; old.waiters = null; }
    request(url, false, own);
    return e;
  };
  function settled(entry, fn) { // call fn(entry) when the host's answer for this entry is in (at once when it already is)
    if (entry.state !== 'pending') fn(entry); else (entry.waiters = entry.waiters || []).push(fn);
  }
  // What the host's answer writes into the drawing afterwards (title, picture version) is not an Undo step of its own (VT.UNTRACKED):
  // Ctrl+Z goes to what the person did. The title of an answer marked host-only (a page on a private address, server/linkthumb.js)
  // is never written: this page shows it from the cache, the others never get it through the sync (nor a saved JSON). The picture
  // version is only a time, it is still written (other host pages follow a new picture; a guest is never served it).
  function writeBack(cid, cur, title) {
    var app = VT.app, c = app.model.doc.contents[cid];
    if (!c || cur.state !== 'ok') return;
    var ops = [];
    if (cur.v && String(cur.v) !== String(c.tv || '')) ops.push({ type: 'updateContent', id: cid, patch: { tv: String(cur.v) } });
    if (title && cur.title && !cur.hostOnly && !String(c.text || '').trim()) ops.push({ type: 'setText', contentId: cid, text: cur.title });
    if (ops.length) app.model.apply({ type: 'batch', ops: ops }, VT.UNTRACKED);
  }
  L.refresh = function (nodeId) { // "サムネイルを更新": the host makes the picture again; the new version is written to the node so everybody reloads
    var app = VT.app, n = app.model.node(nodeId), c = n && app.model.doc.contents[n.contentId];
    if (!c || !L.safeUrl(c.url)) return;
    L.ownUrls[c.url] = true;
    var e = L.cache[c.url] = { state: 'pending', id: ++L.uid, title: '', thumb: false, own: true };
    app.requestRender();
    request(c.url, true, true);
    settled(e, function (cur) { writeBack(n.contentId, cur, false); });
  };
  // The card says picture version `tv`; this page's answer has another one: someone made a newer picture. Ask once for each version
  // the card names (`askedFor`), so a later version is asked for again, and an answer that is still older is not asked for in a loop.
  L.follow = function (url, tv, info) {
    if (!(info && info.state === 'ok' && tv && String(info.v) !== String(tv) && info.askedFor !== String(tv))) return info;
    var e = L.cache[url] = { state: 'pending', id: ++L.uid, title: info.title, thumb: info.thumb, own: info.own, hostOnly: info.hostOnly, askedFor: String(tv) };
    request(url, false);
    return e;
  };

  // ---------- the node ----------
  L.add = function (url, wp) {
    var app = VT.app, w = L.SIZE.w, h = L.SIZE.h, cid = VT.newId('c'), nid = VT.newId('n');
    app.history.mark();
    app.model.apply({
      type: 'addNode',
      content: { id: cid, text: '', url: url, tv: '' },
      node: { id: nid, type: 'link', parentId: 'root', contentId: cid, x: Math.round(wp.x - w / 2), y: Math.round(wp.y - h / 2), w: w, h: h }
    });
    app.sel.only('node', nid);
    app.requestRender();
    // the creator's client writes the page title once it is known (everybody else gets it through the sync)
    // (the person who pastes it: the only one whose host-side private switch counts)
    settled(L.info(url, true), function (cur) { writeBack(cid, cur, true); });
    return nid;
  };

  function clip(s, px) { // shorten with an ellipsis at the end so that it fits `px` (14 px font metrics: a little generous)
    function wd(t) { return VT.Text.measure(t).w - VT.Text.PAD_X * 2; }
    s = String(s || '');
    if (wd(s) <= px) return s;
    for (var n = s.length - 1; n > 0; n--) { var t = s.slice(0, n) + '…'; if (wd(t) <= px) return t; }
    return '…';
  }

  var GLOBE = 'M12,2 a10,10 0 1,0 0.001,0 z M2,12 h20 M12,2 c4,3 4,17 0,20 M12,2 c-4,3 -4,17 0,20';
  L.renderFace = function (view, g, n, model) {
    var c = model.doc.contents[n.contentId] || {}, url = String(c.url || ''), ok = L.safeUrl(url), info = ok ? L.info(url) : { state: 'none', id: 0 };
    if (ok) info = L.follow(url, c.tv, info); // another participant made a newer picture: ask again
    var host = ok ? L.hostOf(url) : '(開けないアドレス)', title = String(c.text || '').trim() || (info.title || '') || host;
    var key = [url, c.text, c.tv, n.w, n.h, info.id, info.state, VT.Text.styleSig(VT.Text.styleOf(c))].join('\u0001');
    VT.Kinds.face(view, g, key, function (f) {
      var pad = 6, capH = L.CAP_H, th = n.h - capH - pad, tw = n.w - pad * 2;
      f.setAttribute('class', 'kind-face link-face');
      f.setAttribute('data-link-state', info.state + (info.thumb ? '+thumb' : ''));
      if (th >= 28) {
        view.el('rect', { 'class': 'link-thumb-bg', x: pad, y: pad, width: tw, height: th, rx: 4, ry: 4 }, f);
        if (info.state === 'ok' && info.thumb && /^[0-9a-f]{64}$/.test(String(info.hash || ''))) {
          var box = view.el('svg', { x: pad, y: pad, width: tw, height: th }, f); // a nested <svg> clips the picture to the thumbnail box
          var im = view.el('image', {
            'class': 'link-thumb-img', x: 0, y: 0, width: tw, height: th, preserveAspectRatio: 'xMidYMin slice',
            href: '/linkthumb/' + info.hash + '.png?sheet=' + encodeURIComponent(VT.app.sheet) + '&v=' + encodeURIComponent(info.v || '')
          }, box);
          im.addEventListener('load', function () { im.setAttribute('data-loaded', '1'); });
          im.addEventListener('error', function () { im.setAttribute('data-error', '1'); });
        } else {
          var s = Math.max(0.8, Math.min(2.2, Math.min(tw, th) / 60)), gw = 24 * s;
          var gl = view.el('g', { transform: 'translate(' + (pad + tw / 2 - gw / 2) + ',' + (pad + th / 2 - gw / 2 - (info.state === 'pending' ? 6 : 0)) + ') scale(' + s + ')' }, f);
          view.el('path', { 'class': 'link-globe', d: GLOBE }, gl);
          if (info.state === 'pending') view.el('text', { 'class': 'att-gen', x: pad + 6, y: pad + th - 6 }, f).textContent = 'サムネイル生成中…';
        }
      }
      var t1 = view.el('text', { 'class': 'link-title', x: pad + 4, y: n.h - capH + 16 }, f);
      t1.textContent = clip(title, n.w - pad * 2 - 8);
      // the domain row = the open area (pointer events on: linknode.js finds it by position)
      var rowY = n.h - 26;
      var hit = view.el('rect', { 'class': 'link-open', x: pad, y: rowY, width: n.w - pad * 2, height: 22, rx: 4, ry: 4, 'data-node-id': n.id }, f);
      view.el('title', null, hit).textContent = ok ? 'クリックでブラウザの新しいタブで開く\n' + url : '開けないアドレス';
      var t2 = view.el('text', { 'class': 'link-host', x: pad + 4, y: rowY + 15 }, f);
      t2.textContent = clip(host, n.w - pad * 2 - 34);
      view.el('path', { 'class': 'link-ext', d: 'M' + (n.w - 15) + ',' + (rowY + 15) + ' v-9 h-9 v9 z M' + (n.w - 9) + ',' + (rowY + 4) + ' h6 v6 M' + (n.w - 3) + ',' + (rowY + 4) + ' l-8,8' }, f);
    });
  };

  // ---------- menus ----------
  function copyText(s) {
    function fallback() { var ta = document.createElement('textarea'); ta.value = s; ta.style.cssText = 'position:fixed;left:-1000px'; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) { /* ignore */ } ta.remove(); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(s).catch(fallback); else fallback();
  }
  function urlOfNode(id) { var app = VT.app, n = app.model.node(id), c = n && app.model.doc.contents[n.contentId]; return c ? String(c.url || '') : ''; }
  L.extraItems = function (ctx, id) {
    return [
      { separator: true },
      { key: 'link-open', label: 'リンクを開く', action: function () { L.open(urlOfNode(id)); } },
      { key: 'link-copy', label: 'URL をコピー', action: function () { copyText(urlOfNode(id)); VT.app.toast('URL をコピーしました'); } },
      { key: 'link-refresh', label: 'サムネイルを更新', action: function () { L.refresh(id); } }
    ];
  };

  // host settings (right-click the canvas > 表示)
  L.setCaps = function (c, hostPage) {
    if (!c) return;
    var changed = L.caps.enabled !== !!c.enabled || L.caps.private !== !!c.private;
    if (changed) Object.keys(L.cache).forEach(function (u) { if (L.cache[u].state === 'none') delete L.cache[u]; }); // the host switched something: 'no picture' answers are stale
    L.caps = { enabled: !!c.enabled, private: !!c.private, detected: c.detected !== false, browser: !!c.browser, hostPage: hostPage != null ? !!hostPage : L.caps.hostPage };
    if (VT.app) VT.app.requestRender();
  };
  function post(patch) {
    return fetch('/api/linkthumbs', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VThink': '1' }, body: JSON.stringify(patch) })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { L.setCaps(j); return j; });
  }
  L.menuItems = function () {
    if (!L.caps.hostPage) return [];
    return [
      { separator: true },
      {
        key: 'link-thumbs', label: 'リンク先のサムネイルを作る（このPCのブラウザでページを開く）', checked: L.caps.enabled,
        action: function () { post({ enabled: !L.caps.enabled }).then(function (j) { VT.app.toast(j.enabled ? 'リンク先のサムネイルを作ります' : 'リンク先の取得を止めました（ドメイン名だけのカードになります）'); }, function () { VT.app.toast('設定を変えられませんでした'); }); }
      },
      {
        key: 'link-private', label: '社内（プライベート）アドレスのサムネイルも作る', checked: L.caps.private,
        action: function () { post({ private: !L.caps.private }).then(function (j) { VT.app.toast(j.private ? '社内アドレスのサムネイルも作ります（招待参加者の分は除く）' : '社内アドレスのサムネイルは作りません'); }, function () { VT.app.toast('設定を変えられませんでした'); }); }
      }
    ];
  };

  // ---------- clicks ----------
  // Which URL is under the pointer inside the drawn text of a box? (SVG text: the character at the point -> the URL range around it)
  var URL_RE = /https?:\/\/[^\s<>"'`]+/g;
  function urlInLabel(label, e) {
    var svg = VT.app.svg;
    if (!label || !label.getCharNumAtPosition || !label.getScreenCTM) return null;
    var m = label.getScreenCTM();
    if (!m) return null;
    var pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    var idx;
    try { idx = label.getCharNumAtPosition(pt.matrixTransform(m.inverse())); } catch (err) { return null; }
    if (idx < 0) return null;
    // the text with a '\n' where a new line starts (a tspan with its own x); `map` gives each character's index in the SVG text
    var i, ch = label.childNodes, map = [], k = 0, out = '';
    for (i = 0; i < ch.length; i++) {
      var tt = ch[i], txt = tt.textContent;
      if (tt.nodeType === 1 && i > 0 && tt.hasAttribute && tt.hasAttribute('x')) { out += '\n'; map.push(-1); }
      for (var q = 0; q < txt.length; q++) { out += txt.charAt(q); map.push(k++); }
    }
    var pos = map.indexOf(idx), re = new RegExp(URL_RE.source, 'g'), mm;
    if (pos < 0) return null;
    while ((mm = re.exec(out))) {
      if (pos >= mm.index && pos < mm.index + mm[0].length) {
        var u = mm[0].replace(/[.,;:!?)\]}、。）」』】]+$/, '');
        return L.urlOf(u);
      }
    }
    return null;
  }
  function inRects(el, x, y) {
    var rs = el.getClientRects();
    for (var i = 0; i < rs.length; i++) { var r = rs[i]; if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true; }
    return false;
  }
  function docLinkAt(g, e) { // an <a> of a rendered Markdown page under the pointer
    var as = g.querySelectorAll('.md-doc a[href]');
    for (var i = 0; i < as.length; i++) if (inRects(as[i], e.clientX, e.clientY)) return as[i].getAttribute('href');
    return null;
  }
  // what a click at this pointer position would open: {url} or null.  plain = a click without Ctrl / Cmd
  L.targetAt = function (e) {
    var els = document.elementsFromPoint(e.clientX, e.clientY), g = null, i, mod = e.ctrlKey || e.metaKey;
    for (i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.closest && el.closest('.ctx-root, .editor-ta, textarea')) return null; // never through a menu / the text editor
      if (!g && el.closest) g = el.closest('.node');
      if (el.classList && el.classList.contains('link-open')) {
        var gg = el.closest('.node');
        return { url: urlOfNode(gg && gg.getAttribute('data-node-id')) };
      }
    }
    if (!g) return null;
    var kind = g.getAttribute('data-kind'), id = g.getAttribute('data-node-id');
    if (kind === 'link') return mod ? { url: urlOfNode(id) } : null;
    var a = docLinkAt(g, e);
    if (a) return { url: a };
    if (mod) {
      var u = urlInLabel(g.querySelector('text.label'), e);
      if (u) return { url: u };
    }
    return null;
  };

  L.init = function (app) {
    var svg = app.svg, down = null;
    fetch('/api/ping').then(function (r) { return r.json(); }).then(function (j) { if (j && j.links) L.setCaps(j.links, !!j.hostPage); }).catch(function () { });
    svg.addEventListener('pointerdown', function (e) { down = { x: e.clientX, y: e.clientY, button: e.button }; }, true);
    svg.addEventListener('click', function (e) {
      if (e.button !== 0 || (down && (Math.abs(e.clientX - down.x) > 4 || Math.abs(e.clientY - down.y) > 4))) return; // a drag is not a click
      if (e.detail > 1) return; // the second click of a double-click edits (interaction.js), it does not open again
      if (app.editor.isEditing() || e.shiftKey || e.altKey) return;
      var t = L.targetAt(e);
      if (t && t.url) { e.preventDefault(); if (/^mailto:/i.test(t.url)) L.openMail(t.url); else L.open(t.url); } // (a Markdown link may be mailto:)
    });
    // pointing at something that opens: a hand
    svg.addEventListener('pointermove', function (e) {
      if (e.buttons) return;
      var el = e.target, g = el && el.closest ? el.closest('.node') : null, hand = false;
      if (g) {
        var kind = g.getAttribute('data-kind');
        if (el.classList && el.classList.contains('link-open')) hand = true;
        else if (kind === 'doc') hand = !!docLinkAt(g, e);
        else if ((e.ctrlKey || e.metaKey) && kind !== 'link') hand = !!urlInLabel(g.querySelector('text.label'), e);
        else if ((e.ctrlKey || e.metaKey) && kind === 'link') hand = true;
      }
      svg.classList.toggle('over-link', hand);
    });
  };

  return L;
})();

// ---------- the kind ----------
VT.Kinds.define('link', {
  label: 'リンク', createLabel: 'リンクを作る', creatable: false, // made by pasting a URL
  look: { bg: '#f1f6fd', bcolor: '#4a86c5', bwidth: 1.5, rx: 8 },
  content: { text: '' },
  contentFields: { url: '', tv: '' },
  size: function () { return { w: VT.LinkNode.SIZE.w, h: VT.LinkNode.SIZE.h }; },
  resizable: true, ownLabel: true, frameOnly: true, avatar: true,
  minSize: function () { return { w: 150, h: 84 }; },
  fit: function () { return { w: 0, h: 0 }; }, // editing the title never changes the size
  // the title is edited in a strip over the title row of the card
  editor: function (n, field, content, st) {
    return { x: n.x + 6, y: n.y + n.h - VT.LinkNode.CAP_H + 2, w: n.w - 12, h: 22, align: 'left', padX: 4, padY: 2, size: 13, lineH: 18, scroll: false };
  },
  fieldAt: function () { return 'text'; },
  extraItems: function (ctx, id) { return VT.LinkNode.extraItems(ctx, id); },
  render: function (view, g, n, model) { VT.LinkNode.renderFace(view, g, n, model); }
});

document.addEventListener('DOMContentLoaded', function () { if (VT.app) VT.LinkNode.init(VT.app); });
