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

  // lower-case input name -> the name used to create the element
  var ELEMENTS = {};
  ['g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'defs', 'lineargradient', 'radialgradient', 'stop',
    'clippath', 'mask', 'symbol', 'use', 'text', 'tspan'].forEach(function (n) { ELEMENTS[n] = n; });
  ELEMENTS.lineargradient = 'linearGradient'; ELEMENTS.radialgradient = 'radialGradient'; ELEMENTS.clippath = 'clipPath';

  var ATTRS = {};
  ['id', 'd', 'points', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'width', 'height', 'dx', 'dy', 'offset',
    'transform', 'fill', 'fill-opacity', 'fill-rule', 'clip-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
    'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity', 'opacity', 'stop-color', 'stop-opacity',
    'display', 'clip-path', 'mask', 'gradientUnits', 'gradientTransform', 'spreadMethod', 'clipPathUnits', 'maskUnits',
    'maskContentUnits', 'font-size', 'font-weight', 'text-anchor'].forEach(function (n) { ATTRS[n] = 1; });
  var CAMEL = {}; // lower-case -> the case the attribute needs
  Object.keys(ATTRS).forEach(function (n) { CAMEL[n.toLowerCase()] = n; });

  var VALUE_OK = /^[-\w\s.,#%()+]*$/;      // no : / ; \ " ' & < >
  var ID_OK = /^[A-Za-z_][\w.-]{0,63}$/;
  var URL_ANY = /url\s*\(([^)]*)\)/gi;
  var REF_OK = /^#[A-Za-z_][\w.-]{0,63}$/;
  var DISPLAY_OK = { none: 1, inline: 1, block: 1 };

  function valueOk(name, v) {
    if (v.length > (name === 'd' || name === 'points' ? 200000 : 400)) return false;
    if (!VALUE_OK.test(v)) return false;
    var m;
    URL_ANY.lastIndex = 0;
    while ((m = URL_ANY.exec(v))) if (!REF_OK.test(m[1].trim())) return false; // only url(#id)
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
  var curRules = [];
  function readSheet(doc) {
    var rules = [], sheets = doc.getElementsByTagNameNS(NS, 'style'), i;
    for (i = 0; i < sheets.length && i < 4; i++) {
      var css = (sheets[i].textContent || '').slice(0, 60000).replace(/\/\*[\s\S]*?\*\//g, '').replace(/@[^{;]*;/g, '').replace(/@[^{]*\{[^{}]*\}/g, '');
      var re = /([^{}]+)\{([^{}]*)\}/g, m;
      while ((m = re.exec(css)) && rules.length < 400) {
        var decls = {};
        m[2].split(';').forEach(function (d) {
          var k = d.indexOf(':');
          if (k < 0) return;
          var pn = CAMEL[d.slice(0, k).trim().toLowerCase()], pv = d.slice(k + 1).replace(/!important/i, '').trim();
          if (pn && pn !== 'id' && pn !== 'd' && valueOk(pn, pv)) decls[pn] = pv;
        });
        m[1].split(',').forEach(function (sel) {
          var s = /^\s*([A-Za-z][\w-]*)?(?:\.([\w-]+))?(?:#([\w-]+))?\s*$/.exec(sel);
          if (s && (s[1] || s[2] || s[3])) rules.push({ tag: s[1] ? s[1].toLowerCase() : '', cls: s[2] || '', id: s[3] || '', decls: decls });
        });
      }
    }
    return rules;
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
  var UNWRAP = { a: 1, 'switch': 1 };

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
    if (ctx.over) return { ok: false, error: 'SVG が複雑すぎます' };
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

  return { NS: NS, parse: parse, build: build, serialize: serialize, MAX_BYTES: MAX_BYTES };
})();
