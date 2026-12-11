// SVG sanitizer (slice I1). An SVG from outside (a dropped / pasted file, a blob someone else uploaded) is NEVER put
// into the page as it came: it is parsed (DOMParser, an inert document: nothing runs), copied into a plain `spec` tree
// through ALLOW-LISTS (elements, attributes, value characters), and drawn by building new SVG elements from that spec.
//
//   VT.SvgSanitize.parse(text)  -> {ok: true, spec, viewBox:[x,y,w,h]} | {ok: false, error}
//   VT.SvgSanitize.build(spec, opts) -> DocumentFragment of fresh SVG elements
//        opts.color   one colour for the whole icon (every fill / stroke / stop-colour that is not "none")
//        opts.prefix  prepended to every id and to every #reference (several icons on one page do not clash)
//   VT.SvgSanitize.serialize(spec, viewBox) -> the clean SVG text (what is stored as the blob)
//
// What is dropped: every element not in ELEMENTS (script, style, foreignObject, image, a, animate, set, filter,
// switch, title, desc, any non-SVG namespace such as inkscape / c2pa metadata ...), every attribute not in ATTRS
// (on* handlers, class, style is read into allow-listed attributes only, href except `use` -> #id, xlink:*, ...), and
// every attribute VALUE that has a character outside  letters digits _ - . , # % ( ) + space  (so no `javascript:`,
// `data:`, `http://`, quotes, entities or CSS escapes), or a url(...) that is not exactly url(#id).
var VT = window.VT || (window.VT = {});

VT.SvgSanitize = (function () {
  var NS = 'http://www.w3.org/2000/svg';
  var MAX_BYTES = 256 * 1024, MAX_NODES = 4000, MAX_DEPTH = 24;
  var MAX_DRAWN = 20000; // elements drawn once every <use> / clip-path / mask is counted as a copy of what it points at (drawnCount)

  // The allow-lists are looked up with names from the SVG text: they answer only for the names put into them (no inherited keys).
  // lower-case input name -> the name used to create the element
  var ELEMENTS = Object.create(null);
  ['g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'defs', 'lineargradient', 'radialgradient', 'stop',
    'clippath', 'mask', 'symbol', 'use', 'text', 'tspan'].forEach(function (n) { ELEMENTS[n] = n; });
  ELEMENTS.lineargradient = 'linearGradient'; ELEMENTS.radialgradient = 'radialGradient'; ELEMENTS.clippath = 'clipPath';

  var ATTRS = Object.create(null);
  ['id', 'd', 'points', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'width', 'height', 'dx', 'dy', 'offset',
    'transform', 'fill', 'fill-opacity', 'fill-rule', 'clip-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
    'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity', 'opacity', 'stop-color', 'stop-opacity',
    'display', 'clip-path', 'mask', 'gradientUnits', 'gradientTransform', 'spreadMethod', 'clipPathUnits', 'maskUnits',
    'maskContentUnits', 'font-size', 'font-weight', 'text-anchor'].forEach(function (n) { ATTRS[n] = 1; });
  var CAMEL = Object.create(null); // lower-case -> the case the attribute needs
  Object.keys(ATTRS).forEach(function (n) { CAMEL[n.toLowerCase()] = n; });

  var VALUE_OK = /^[-\w\s.,#%()+]*$/;      // no : / ; \ " ' & < >
  var ID_OK = /^[A-Za-z_][\w.-]{0,63}$/;
  var REF_OK = /^#[A-Za-z_][\w.-]{0,63}$/;
  var DISPLAY_OK = Object.create(null);
  DISPLAY_OK.none = DISPLAY_OK.inline = DISPLAY_OK.block = 1;
  var WS = /\s/;

  // s[i..] is `word` (lower-case ASCII); letters compared without case, as an /i pattern does
  function wordAt(s, i, word) {
    if (i + word.length > s.length) return false;
    for (var k = 0; k < word.length; k++) {
      var c = s.charCodeAt(i + k);
      if (c >= 65 && c <= 90) c += 32;
      if (c !== word.charCodeAt(k)) return false;
    }
    return true;
  }

  // every url( ... ) in v is url(#id). Read once from left to right: the same answer as checking each match of
  // /url\s*\(([^)]*)\)/gi in turn.
  function urlsOk(v) {
    var i = 0, n = v.length;
    while (i < n) {
      if (!wordAt(v, i, 'url')) { i++; continue; }
      var j = i + 3;
      while (j < n && WS.test(v.charAt(j))) j++;
      if (v.charAt(j) !== '(') { i++; continue; }
      var close = v.indexOf(')', j + 1);
      if (close < 0) return true; // no ) after this url( : neither it nor any later url( is a url(...)
      if (!REF_OK.test(v.slice(j + 1, close).trim())) return false;
      i = close + 1;
    }
    return true;
  }

  function valueOk(name, v) {
    if (v.length > (name === 'd' || name === 'points' ? 200000 : 400)) return false;
    if (!VALUE_OK.test(v)) return false;
    if (!urlsOk(v)) return false; // only url(#id)
    if (/url/i.test(v) && !/url\s*\(/i.test(v)) return false;
    if (name === 'id' && !ID_OK.test(v)) return false;
    if (name === 'display' && !DISPLAY_OK[v]) return false;
    return true;
  }

  function parseViewBox(root) {
    var vb = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    if (vb.length === 4 && vb.every(isFinite) && vb[2] > 0 && vb[3] > 0 && vb[2] < 1e5 && vb[3] < 1e5) return vb;
    var w = parseFloat(root.getAttribute('width')), h = parseFloat(root.getAttribute('height'));
    if (isFinite(w) && isFinite(h) && w > 0 && h > 0 && w < 1e5 && h < 1e5) return [0, 0, w, h];
    return null;
  }

  // The <style> sheets of a document (never put into the page): only rules whose selector is  tag | .class | #id | tag.class  (lists with
  // commas allowed), declarations through the same allow-list as attributes. @rules, combinators, pseudo-classes: ignored.
  // Each sheet is read once from left to right (time in proportion to its length); each step gives the same result as the
  // pattern named in its comment.
  var curRules = [];
  var SHEETS = 4, SHEET_CHARS = 60000, RULES = 400;

  //  .replace(/\/\*[\s\S]*?\*\//g, '')
  function dropComments(s) {
    var out = '', from = 0, i = 0;
    for (;;) {
      var a = s.indexOf('/*', i);
      if (a < 0) break;
      var e = s.indexOf('*/', a + 2);
      if (e < 0) break; // no end: neither this nor any later /* is a comment
      out += s.slice(from, a);
      from = i = e + 2;
    }
    return out + s.slice(from);
  }
  //  .replace(/@[^{;]*;/g, '')
  function dropAtStatements(s) {
    var out = '', from = 0, i = 0, n = s.length;
    for (;;) {
      var a = s.indexOf('@', i);
      if (a < 0) break;
      var j = a + 1, c = '';
      while (j < n && (c = s.charAt(j)) !== '{' && c !== ';') j++;
      if (j >= n) break;
      if (c === ';') { out += s.slice(from, a); from = j + 1; }
      i = j + 1; // a { came first: no @ before it ends in ;
    }
    return out + s.slice(from);
  }
  //  .replace(/@[^{]*\{[^{}]*\}/g, '')
  function dropAtBlocks(s) {
    var out = '', from = 0, i = 0, n = s.length;
    for (;;) {
      var a = s.indexOf('@', i);
      if (a < 0) break;
      var p = s.indexOf('{', a + 1);
      if (p < 0) break;
      var q = p + 1, c = '';
      while (q < n && (c = s.charAt(q)) !== '{' && c !== '}') q++;
      if (q >= n) break;
      if (c === '}') { out += s.slice(from, a); from = i = q + 1; } else i = p + 1;
    }
    return out + s.slice(from);
  }
  // the rules of the sheets' texts: at most SHEETS sheets, SHEET_CHARS characters of each, RULES rules in all
  function readCss(texts) {
    var rules = [];
    for (var t = 0; t < texts.length && t < SHEETS; t++) {
      var css = dropAtBlocks(dropAtStatements(dropComments(String(texts[t] || '').slice(0, SHEET_CHARS))));
      // one rule per match of /([^{}]+)\{([^{}]*)\}/g
      var i = 0, n = css.length, c = '';
      while (i < n) {
        while (i < n && ((c = css.charAt(i)) === '{' || c === '}')) i++;
        var p = i;
        while (p < n && (c = css.charAt(p)) !== '{' && c !== '}') p++;
        if (p >= n) break;
        if (c === '}') { i = p + 1; continue; }
        var q = p + 1;
        while (q < n && (c = css.charAt(q)) !== '{' && c !== '}') q++;
        if (q >= n) break;
        if (c === '{') { i = p + 1; continue; }
        if (rules.length >= RULES) return rules;
        readRule(css.slice(i, p), css.slice(p + 1, q), rules);
        i = q + 1;
      }
    }
    return rules;
  }
  function readRule(selectors, body, rules) {
    var decls = {};
    body.split(';').forEach(function (d) {
      var k = d.indexOf(':');
      if (k < 0) return;
      var pn = CAMEL[d.slice(0, k).trim().toLowerCase()], pv = d.slice(k + 1).replace(/!important/i, '').trim();
      if (pn && pn !== 'id' && pn !== 'd' && valueOk(pn, pv)) decls[pn] = pv;
    });
    selectors.split(',').forEach(function (sel) {
      // trim() takes away the same white space as \s* at both ends
      var s = /^([A-Za-z][\w-]*)?(?:\.([\w-]+))?(?:#([\w-]+))?$/.exec(sel.trim());
      if (s && (s[1] || s[2] || s[3])) rules.push({ tag: s[1] ? s[1].toLowerCase() : '', cls: s[2] || '', id: s[3] || '', decls: decls });
    });
  }
  function readSheet(doc) {
    var sheets = doc.getElementsByTagNameNS(NS, 'style'), texts = [];
    for (var i = 0; i < sheets.length && i < SHEETS; i++) texts.push(sheets[i].textContent || '');
    return readCss(texts);
  }

  // read the attributes of one source element into {name: value}, allow-listed
  function readAttrs(el, tag) {
    var out = {}, i, a;
    for (i = 0; i < el.attributes.length; i++) {
      a = el.attributes[i];
      var ln = a.localName;
      if (a.namespaceURI && a.namespaceURI !== NS) {
        // the only foreign attribute we read: xlink:href on <use>, as an internal #id reference
        if (tag === 'use' && ln === 'href' && a.namespaceURI === 'http://www.w3.org/1999/xlink' && REF_OK.test(a.value.trim())) out.href = a.value.trim();
        continue;
      }
      if (ln === 'href') { if (tag === 'use' && REF_OK.test(a.value.trim())) out.href = a.value.trim(); continue; }
      var name = CAMEL[ln.toLowerCase()];
      if (!name || ln.toLowerCase().indexOf('on') === 0) continue;
      var v = a.value.trim();
      if (valueOk(name, v)) out[name] = v;
    }
    // rules of a <style> sheet (simple selectors only, see readSheet): they win over presentation attributes, lose against style=""
    if (curRules.length) {
      var cl = (el.getAttribute('class') || '').split(/\s+/), eid = el.getAttribute('id') || '';
      curRules.forEach(function (r) {
        if ((r.tag && r.tag !== tag) || (r.cls && cl.indexOf(r.cls) < 0) || (r.id && r.id !== eid)) return;
        for (var pn in r.decls) out[pn] = r.decls[pn];
      });
    }
    // style="fill:#f00;stroke:none": only allow-listed properties, each value checked like an attribute
    var st = el.getAttribute('style');
    if (st && st.length < 2000) {
      st.split(';').forEach(function (decl) {
        var k = decl.indexOf(':');
        if (k < 0) return;
        var pn = CAMEL[decl.slice(0, k).trim().toLowerCase()], pv = decl.slice(k + 1).trim();
        if (pn && pn !== 'id' && pn !== 'd' && valueOk(pn, pv)) out[pn] = pv;
      });
    }
    return out;
  }

  function copy(el, ctx, depth) {
    if (depth > MAX_DEPTH || ctx.count > MAX_NODES) { ctx.over = true; return null; }
    var ln = el.localName.toLowerCase();
    if (el.namespaceURI !== NS || !ELEMENTS[ln]) return null;
    ctx.count++;
    var node = { t: ELEMENTS[ln], a: readAttrs(el, ln), k: [] };
    if (ln === 'text' || ln === 'tspan') {
      for (var c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) { var s = c.nodeValue.replace(/\s+/g, ' ').slice(0, 200); if (s.trim()) node.k.push({ text: s }); }
        else if (c.nodeType === 1) { var sub = copy(c, ctx, depth + 1); if (sub) node.k.push(sub); }
      }
      return node;
    }
    node.k = copyKids(el, ctx, depth + 1);
    return node;
  }

  // <a> and <switch> only wrap other shapes: the wrapper goes (its href / handlers with it), its children are checked on their own
  var UNWRAP = Object.create(null);
  UNWRAP.a = UNWRAP['switch'] = 1;

  // the sanitized copies of el's element children (an unwrapped wrapper contributes its children)
  function copyKids(el, ctx, depth) {
    var out = [];
    for (var ch = el.firstChild; ch; ch = ch.nextSibling) {
      if (ch.nodeType !== 1) continue;
      if (ch.namespaceURI === NS && UNWRAP[ch.localName.toLowerCase()]) {
        if (depth > MAX_DEPTH) { ctx.over = true; continue; }
        Array.prototype.push.apply(out, copyKids(ch, ctx, depth + 1));
        continue;
      }
      var k = copy(ch, ctx, depth);
      if (k) out.push(k);
    }
    return out;
  }

  // How many elements are drawn from a sanitized tree: a <use href="#x">, clip-path="url(#x)" or mask="url(#x)" draws one more
  // copy of x (and of everything x points at in turn). A reference that leads back into itself is not drawn by the browser and
  // counts nothing. The count stops growing past MAX_DRAWN.
  function drawnCount(kids) {
    var byId = Object.create(null), memo = new Map(), busy = new Set(), REF = /url\s*\(\s*#([^)\s]+)\s*\)/gi;
    (function index(list) {
      for (var i = 0; i < list.length; i++) {
        var nd = list[i];
        if (nd.text != null) continue;
        if (nd.a.id && !(nd.a.id in byId)) byId[nd.a.id] = nd; // the first element with an id is the one a reference finds
        index(nd.k);
      }
    })(kids);
    function refsOf(nd) {
      var out = [], i, m;
      if (nd.t === 'use' && nd.a.href) out.push(nd.a.href.slice(1));
      var vals = [nd.a['clip-path'], nd.a.mask];
      for (i = 0; i < vals.length; i++) {
        if (!vals[i]) continue;
        REF.lastIndex = 0;
        while ((m = REF.exec(vals[i]))) out.push(m[1]);
      }
      return out;
    }
    function size(nd) {
      if (nd.text != null) return 0;
      if (memo.has(nd)) return memo.get(nd);
      if (busy.has(nd)) return 0;
      busy.add(nd);
      var n = 1, i, refs = refsOf(nd);
      for (i = 0; i < nd.k.length && n <= MAX_DRAWN; i++) n += size(nd.k[i]);
      for (i = 0; i < refs.length && n <= MAX_DRAWN; i++) if (byId[refs[i]]) n += size(byId[refs[i]]);
      busy.delete(nd);
      n = Math.min(n, MAX_DRAWN + 1);
      memo.set(nd, n);
      return n;
    }
    try {
      var total = 0;
      for (var i = 0; i < kids.length && total <= MAX_DRAWN; i++) total += size(kids[i]);
      return total;
    } catch (e) {
      return MAX_DRAWN + 1; // references nested too deep to follow
    }
  }

  function parse(text) {
    if (typeof text !== 'string' || !text.trim()) return { ok: false, error: '空のファイルです' };
    if (text.length > MAX_BYTES) return { ok: false, error: 'SVG が大きすぎます（上限 ' + (MAX_BYTES / 1024) + ' KB）' };
    var doc;
    try { doc = new DOMParser().parseFromString(text, 'image/svg+xml'); } catch (e) { return { ok: false, error: 'SVG として読めません' }; }
    var root = doc.documentElement;
    if (!root || doc.getElementsByTagName('parsererror').length || root.localName !== 'svg' || root.namespaceURI !== NS) {
      return { ok: false, error: 'SVG として読めません' };
    }
    var vb = parseViewBox(root);
    if (!vb) return { ok: false, error: 'SVG の大きさ（viewBox）がありません' };
    curRules = readSheet(doc);
    var ctx = { count: 0, over: false }, kids;
    try { kids = copyKids(root, ctx, 1); } finally { curRules = []; }
    if (ctx.over || drawnCount(kids) > MAX_DRAWN) return { ok: false, error: 'SVG が複雑すぎます' };
    if (!kids.length) return { ok: false, error: '描ける図形がありません' };
    // the root's own paint attributes (fill="#000" on <svg>) are kept as an implicit group
    var ra = readAttrs(root, 'g'), rootAttrs = {};
    ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'opacity'].forEach(function (n) { if (ra[n]) rootAttrs[n] = ra[n]; });
    return { ok: true, spec: { t: 'g', a: rootAttrs, k: kids }, viewBox: vb };
  }

  // rewrite one value for an instance: id prefix on #references, one colour for the whole icon
  function instValue(name, v, opts) {
    if (opts.color && (name === 'fill' || name === 'stroke' || name === 'stop-color')) return v === 'none' ? v : opts.color;
    if (opts.prefix && /url/i.test(v)) return v.replace(/url\s*\(\s*#([^)\s]+)\s*\)/gi, 'url(#' + opts.prefix + '$1)'); // not hex colours
    return v;
  }

  function make(node, opts) {
    if (node.text != null) return document.createTextNode(node.text);
    var el = document.createElementNS(NS, node.t);
    for (var n in node.a) {
      var v = node.a[n];
      if (n === 'id') { el.setAttribute('id', (opts.prefix || '') + v); continue; }
      if (n === 'href') { el.setAttribute('href', opts.prefix ? v.replace('#', '#' + opts.prefix) : v); continue; }
      el.setAttribute(n, instValue(n, v, opts));
    }
    if (opts.color && node.t === 'stop' && !node.a['stop-color']) el.setAttribute('stop-color', opts.color);
    for (var i = 0; i < node.k.length; i++) el.appendChild(make(node.k[i], opts));
    return el;
  }

  function build(spec, opts) {
    opts = { color: /^#[0-9a-fA-F]{3,8}$/.test(opts && opts.color || '') ? opts.color : '', prefix: /^[\w-]{0,40}$/.test(opts && opts.prefix || '') ? opts.prefix : '' }; // a colour from the (shared) document is only ever a plain #hex
    var frag = document.createDocumentFragment(), root = make(spec, opts);
    while (root.firstChild) frag.appendChild(root.firstChild);
    // the implicit root group's paint attributes (fill on <svg>) go to one <g>
    var g = document.createElementNS(NS, 'g');
    for (var n in spec.a) g.setAttribute(n, instValue(n, spec.a[n], opts));
    if (opts.color) g.setAttribute('fill', opts.color);
    g.appendChild(frag);
    var out = document.createDocumentFragment();
    out.appendChild(g);
    return out;
  }

  function serialize(spec, vb) {
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('xmlns', NS);
    svg.setAttribute('viewBox', vb.join(' '));
    svg.appendChild(build(spec, {}));
    return new XMLSerializer().serializeToString(svg);
  }

  return {
    NS: NS, parse: parse, build: build, serialize: serialize, MAX_BYTES: MAX_BYTES, MAX_DRAWN: MAX_DRAWN,
    // for tests/unit/svgsanitize.test.js (no DOM needed)
    _readCss: readCss, _valueOk: valueOk, _drawnCount: drawnCount
  };
})();
