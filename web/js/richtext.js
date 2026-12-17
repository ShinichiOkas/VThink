// Rich text (milestone K2): bold / italic / size / colour MIXED inside one node's body, stored as light markup in the
// content's plain `text` string (so it syncs, undoes and survives exactly like any text, and old plain text is unchanged).
//
// Markup (everything else is literal text; unknown {...} stays literal):
//   **bold**        *italic*                    Markdown-like, same line
//   {small}..{/}    {big}..{/}   {huge}..{/}     size 0.8x / 1.3x / 1.7x of the node's font size
//   {size=10}..{/}                              absolute size (6-96)
//   {red}..{/}  {gray}..{/}  {color=#2b7de9}..{/}   colour (names: black gray white red orange yellow green teal blue navy purple pink; or #rgb / #rrggbb)
//   {b}..{/}  {i}..{/}                          bold / italic as tags
//   several in one tag: {small gray}..{/}       {/} (or {/small}) closes the innermost tag; an unclosed one runs to the end
//   \* \{ \\                                    a literal * { \
// A line / word / selection can mix them: "**状態**\n{small gray}メモの行{/}".
//
// The 'rich' text renderer (kinds.js VT.TextRenderers) measures and draws it; the base box inherits it (memo, pill,
// chevron too). The editor shows the raw markup in its textarea; the FORMAT BAR above it applies B / I / size / colour to the
// selection (or the current line) by writing the markup. Documents (kind 'doc') keep Markdown (markdown.js) and classes keep
// plain lists: they draw their own text and never use this renderer.
//
// SAFETY: runs are drawn only through textContent and validated style values (a number, a palette colour); nothing from the
// text is ever parsed as markup by the browser.
var VT = window.VT || (window.VT = {});

VT.RichText = (function () {
  var COLORS = { black: '#000000', gray: '#6b7280', grey: '#6b7280', white: '#ffffff', red: '#e5484d', orange: '#f76b15',
    yellow: '#d9a406', green: '#30a46c', teal: '#12a594', blue: '#2b7de9', navy: '#1f4f99', purple: '#8e4ec6', pink: '#e93d82' };
  var REL = { small: 0.8, big: 1.3, huge: 1.7 };
  var HEX = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
  var TAG = /^\{(\/[a-z]*|[^{}\n]{1,60})\}/i;

  function safeColor(v) {
    v = String(v || '').toLowerCase();
    if (COLORS[v]) return COLORS[v];
    return HEX.test(v) ? v : null;
  }

  // body of {...} -> function(cur) that applies it, or null when any word is unknown (then the braces stay literal text)
  function tagApplier(body) {
    var words = body.trim().split(/\s+/), acts = [];
    for (var i = 0; i < words.length; i++) {
      var w = words[i], lw = w.toLowerCase(), m, c;
      if (lw === 'b' || lw === 'bold') acts.push(function (cur) { cur.b = true; });
      else if (lw === 'i' || lw === 'italic') acts.push(function (cur) { cur.i = true; });
      else if (REL[lw]) (function (r) { acts.push(function (cur) { cur.rel = cur.rel * r; }); })(REL[lw]);
      else if ((m = /^size=(\d{1,3})$/i.exec(w)) && +m[1] >= 6 && +m[1] <= 96) (function (v) { acts.push(function (cur) { cur.size = v; cur.rel = 1; }); })(+m[1]);
      else if ((m = /^colou?r=(.+)$/i.exec(w)) && (c = safeColor(m[1]))) (function (v) { acts.push(function (cur) { cur.color = v; }); })(c);
      else if ((c = safeColor(w))) (function (v) { acts.push(function (cur) { cur.color = v; }); })(c);
      else return null;
    }
    return acts.length ? function (cur) { acts.forEach(function (a) { a(cur); }); } : null;
  }

  // text -> {runs: [{t, b, i, size, rel, color}], plain}   plain = no markup was used at all (draw it the original way)
  // The inner-node markers ({@id}..{/@id}, inner.js) are NOT markup of this renderer: they are stripped first (VT.Inner.split), so
  // text with only markers is still `plain`. withMarks = also split the runs at the marker borders and tag each run with the ids
  // of the ranges it lies in (run.inn), used only to find where a range is (innerRects), never to draw.
  function parse(text, withMarks) {
    var sp = VT.Inner.split(text), s = sp.text, n = s.length, i = 0, buf = '', runs = [], stack = [], touched = false;
    var cur = { b: false, i: false, size: null, rel: 1, color: null }, mdB = false, mdI = false;
    var bounds = [], bi = 0, active = {};
    if (withMarks) {
      sp.marks.forEach(function (mk) { bounds.push({ i: mk.s, id: mk.id, on: true }, { i: mk.e, id: mk.id, on: false }); });
      bounds.sort(function (a, b) { return a.i - b.i; });
    }
    function flush() {
      if (buf) {
        var run = { t: buf, b: cur.b, i: cur.i, size: cur.size, rel: cur.rel, color: cur.color };
        if (withMarks) { var ids = Object.keys(active); if (ids.length) run.inn = ids; }
        runs.push(run); buf = '';
      }
    }
    function lineEnd(from) { var e = s.indexOf('\n', from); return e < 0 ? n : e; }
    while (i < n) {
      while (bi < bounds.length && bounds[bi].i <= i) { flush(); if (bounds[bi].on) active[bounds[bi].id] = true; else delete active[bounds[bi].id]; bi++; }
      var ch = s.charAt(i);
      if (ch === '\\' && i + 1 < n && '*{\\'.indexOf(s.charAt(i + 1)) >= 0) { buf += s.charAt(i + 1); i += 2; touched = true; continue; }
      if (ch === '{') {
        var m = TAG.exec(s.slice(i, i + 64));
        if (m) {
          if (m[1].charAt(0) === '/') {
            if (stack.length) { flush(); cur = stack.pop(); i += m[0].length; touched = true; continue; }
          } else {
            var ap = tagApplier(m[1]);
            if (ap) { flush(); stack.push(Object.assign({}, cur)); ap(cur); i += m[0].length; touched = true; continue; }
          }
        }
      }
      if (ch === '*') {
        if (s.charAt(i + 1) === '*') {
          if (mdB) { flush(); cur.b = false; mdB = false; i += 2; touched = true; continue; }
          var j = s.indexOf('**', i + 2);
          if (j > i + 2 && j < lineEnd(i) && !/\s/.test(s.charAt(i + 2)) && !/\s/.test(s.charAt(j - 1))) {
            flush(); cur.b = true; mdB = true; i += 2; touched = true; continue;
          }
        } else if (mdI) {
          if (!/\s/.test(s.charAt(i - 1))) { flush(); cur.i = false; mdI = false; i++; touched = true; continue; }
        } else if ((i === 0 || !/[A-Za-z0-9_*]/.test(s.charAt(i - 1))) && i + 1 < n && !/[\s*]/.test(s.charAt(i + 1))) {
          var eol = lineEnd(i), k = i + 2, found = -1;
          for (; k < eol; k++) if (s.charAt(k) === '*' && s.charAt(k + 1) !== '*' && s.charAt(k - 1) !== '*' && !/\s/.test(s.charAt(k - 1))) { found = k; break; }
          if (found > 0) { flush(); cur.i = true; mdI = true; i++; touched = true; continue; }
        }
      }
      buf += ch; i++;
    }
    flush();
    return { runs: runs, plain: !touched };
  }

  function strip(text) { return parse(text).runs.map(function (r) { return r.t; }).join(''); }

  var ctx = null;
  function widthOf(t, size, bold, italic, family) {
    if (!ctx) ctx = document.createElement('canvas').getContext('2d');
    ctx.font = (italic ? 'italic ' : '') + (bold ? '700 ' : '') + size + 'px ' + family;
    return ctx.measureText(t).width;
  }

  // text + base style -> lines of positioned-by-width runs; null = draw it plain (no markup, no lead badge)
  //   lead: width reserved at the start of the FIRST line (an in-line badge, badges.js)
  // force: lay out even plain text (innerRects needs the positions); withMarks: split at the inner-node markers (see parse)
  // maxW (a memo of manual size, kinds `wrapWidth`): break the lines at this width (words / CJK characters); implies `force`
  // maxW may also be an AUTOMATIC wrap {inner, max} (the box, a mind-map topic; wrapOf below): a node whose text area is wider than
  // `max` never wraps (an older box: its text on one long line); the others break at min(max, inner + SLACK). Only the node's
  // stored width decides, never the width this PC's font gives the text.
  function layout(text, st, lead, force, withMarks, maxW) {
    var P = parse(text, withMarks), auto = maxW && typeof maxW === 'object' ? maxW : null;
    if (auto) maxW = null;
    if (P.plain && !lead && !force && !maxW && !auto) return null;
    var T = VT.Text, lines = [{ runs: [], w: 0, size: 0 }];
    P.runs.forEach(function (r) {
      var size = r.size != null ? r.size : Math.max(6, Math.round(st.size * r.rel)), bold = st.bold || r.b, italic = st.italic || r.i;
      r.t.split('\n').forEach(function (seg, si) {
        if (si > 0) lines.push({ runs: [], w: 0, size: 0 });
        if (!seg) return;
        var ln = lines[lines.length - 1], w = widthOf(seg, size, bold, italic, st.family);
        ln.runs.push({ t: seg, size: size, bold: r.b && !st.bold, italic: r.i && !st.italic, color: r.color, w: w, sizeDiff: size !== st.size, inn: r.inn });
        ln.w += w; ln.size = Math.max(ln.size, size);
      });
    });
    if (auto && auto.at) maxW = auto.at; // a box of manual width: always at its width
    else if (auto && auto.inner <= auto.max) {
      var nat = 0, aw = Math.max(20, Math.min(auto.max, auto.inner + WRAP.SLACK));
      lines.forEach(function (ln, idx) { nat = Math.max(nat, ln.w + (idx === 0 ? lead || 0 : 0)); });
      // did the PC that measured the node wrap it? Only then does its stored height hold more rows than the text has without
      // wrapping. A text that was not wrapped there stays unwrapped here too, even if this PC's font makes it wider than the limit
      var wasWrapped = auto.room == null || heightOf(lines, st) + T.lineHeight(st.size) * 0.75 <= auto.room;
      if (nat > aw && wasWrapped) maxW = aw;
    }
    if (auto && !maxW && P.plain && !lead && !force) return null; // nothing to break: drawn exactly as before (plain)
    if (maxW) {
      var wrapped = wrapLines(lines, st, maxW, lead || 0);
      // a font wider than on the PC that measured the node gives more rows than its stored height holds: break once more at the
      // node's whole width (the text may then use the padding) rather than draw rows outside the node. Never on that PC itself.
      if (auto && auto.room && auto.full > maxW && heightOf(wrapped, st) > auto.room) {
        var wider = wrapLines(lines, st, auto.full, lead || 0);
        if (heightOf(wider, st) < heightOf(wrapped, st)) { wrapped = wider; maxW = auto.full; }
      }
      lines = wrapped;
    }
    var total = 0, widest = 0;
    lines.forEach(function (ln, idx) {
      if (idx === 0) ln.w += lead || 0;
      ln.h = T.lineHeight(ln.size || st.size);
      total += ln.h; widest = Math.max(widest, ln.w);
    });
    return { lines: lines, w: widest, h: total, maxW: maxW || null }; // maxW: the width it broke at (null = not wrapped)
  }

  function heightOf(lines, st) { var h = 0; lines.forEach(function (ln) { h += VT.Text.lineHeight(ln.size || st.size); }); return h; }

  // Break every laid-out line at `maxW` (the first one has `lead` less room: the in-line badge). The places a line may break are
  // the browser's own (breakPlaces: Japanese between characters but not before 、。）」 or after （「, Latin at blanks and after
  // hyphens ...), so the drawing breaks where the editor's text area does. Blanks at a break are dropped. A piece wider than the
  // whole line is cut by characters (CSS overflow-wrap: anywhere). Runs keep their style (and inner-node tags).
  var NO_START = '、。，．,.）)」』】〕］｝〉》！？!?・：；ー々ゝゞぁぃぅぇぉっゃゅょァィゥェォッャュョ'; // only without a DOM (fallback)
  var segDiv = null, segCache = new Map(), SEG_MAX = 400;
  // the pieces of `s` the browser never breaks inside (trailing blanks stay with the piece before them), or null without a DOM.
  // A text with width 0 puts every piece on a line of its own; the line of each character tells where the pieces end.
  function breakPlaces(s) {
    if (segCache.has(s)) { var c = segCache.get(s); segCache.delete(s); segCache.set(s, c); return c; }
    if (typeof document === 'undefined' || !document.body || !document.createRange) return null;
    if (!segDiv) {
      segDiv = document.createElement('div');
      segDiv.setAttribute('aria-hidden', 'true');
      segDiv.style.cssText = 'position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none;width:0;white-space:pre-wrap;word-break:normal;overflow-wrap:normal;line-break:auto;font-size:14px;line-height:20px;padding:0;border:0';
    }
    if (!segDiv.parentNode) document.body.appendChild(segDiv);
    segDiv.textContent = s;
    var tn = segDiv.firstChild, r = document.createRange(), out = [], from = 0, top = null;
    if (!tn) return null;
    for (var i = 0; i < s.length; i++) {
      var cc = s.charCodeAt(i);
      if (cc >= 0xdc00 && cc <= 0xdfff) continue; // the second half of a surrogate pair goes with the first
      var e = i + 1 < s.length && cc >= 0xd800 && cc <= 0xdbff ? i + 2 : i + 1;
      r.setStart(tn, i); r.setEnd(tn, e);
      var rs = r.getClientRects(), y = rs.length ? rs[0].top : top;
      if (top !== null && y > top + 1 && i > from && !/^[ \t]+$/.test(s.slice(i, e))) { out.push(s.slice(from, i)); from = i; }
      top = y;
    }
    out.push(s.slice(from));
    segDiv.textContent = '';
    segCache.set(s, out);
    if (segCache.size > SEG_MAX) segCache.delete(segCache.keys().next().value);
    return out;
  }
  // a piece -> its characters (a whole emoji / letter with its marks stays one)
  var graphemes = typeof Intl !== 'undefined' && Intl.Segmenter ? (function (sg) { return function (u) { return Array.from(sg.segment(u), function (x) { return x.segment; }); }; })(new Intl.Segmenter(undefined, { granularity: 'grapheme' })) : function (u) { return Array.from(u); };
  function wrapLines(lines, st, maxW, lead) {
    var out = [];
    lines.forEach(function (ln) {
      var cur = { runs: [], w: 0, size: 0 }, avail = maxW - (out.length ? 0 : lead);
      function brk() { out.push(cur); cur = { runs: [], w: 0, size: 0 }; avail = maxW; }
      function put(r, t, w) {
        var last = cur.runs[cur.runs.length - 1];
        if (last && last.src === r) { last.t += t; last.w += w; }
        else cur.runs.push({ t: t, size: r.size, bold: r.bold, italic: r.italic, color: r.color, w: w, sizeDiff: r.sizeDiff, inn: r.inn, src: r });
        cur.w += w; cur.size = Math.max(cur.size, r.size);
      }
      // where pieces end in the whole line (offsets), from the browser; null = the old rule (words / characters, NO_START)
      var full = ln.runs.map(function (r) { return r.t; }).join(''), places = breakPlaces(full), ends = null;
      if (places) { ends = {}; var at = 0; places.forEach(function (pc) { at += pc.length; ends[at] = true; }); }
      var off = 0;
      ln.runs.forEach(function (r) {
        var bold = st.bold || r.bold, italic = st.italic || r.italic;
        var wd = function (s) { return widthOf(s, r.size, bold, italic, st.family); };
        var units = [];
        if (ends) { // cut the run at the piece ends, then each piece into its text and its trailing blanks
          var from = 0;
          for (var i = 1; i <= r.t.length; i++) {
            if (i === r.t.length || ends[off + i]) {
              var piece = r.t.slice(from, i), m = /^([\s\S]*?)([ \t]*)$/.exec(piece);
              if (m[1]) units.push({ t: m[1], glue: from === 0 && off > 0 && !ends[off] });
              if (m[2]) units.push({ t: m[2] });
              from = i;
            }
          }
        } else (r.t.match(/[\x21-\x7e]+|[ \t]+|[\s\S]/gu) || []).forEach(function (u) { units.push({ t: u, glue: NO_START.indexOf(u) >= 0 }); });
        off += r.t.length;
        units.forEach(function (un) {
          var u = un.t, w = wd(u), blank = /^[ \t]+$/.test(u);
          if (blank) { if (cur.w > 0 && cur.w + w <= avail) put(r, u, w); return; } // a blank that does not fit is dropped (the break)
          if (cur.w > 0 && cur.w + w > avail && !un.glue) brk(); // glue: the rest of a piece cut by a style change, or (no DOM) 、。
          if (w > avail - cur.w && u.length > 1 && (cur.w === 0 || !un.glue)) { // wider than a whole line: by characters
            graphemes(u).forEach(function (ch) {
              var cw = wd(ch);
              if (cur.w > 0 && cur.w + cw > avail) brk();
              put(r, ch, cw);
            });
            return;
          }
          put(r, u, w);
        });
      });
      out.push(cur);
    });
    return out;
  }

  // ---- automatic wrapping (a box, a mind-map topic) ----
  // A kind that has its OWN `autoWrap` (the horizontal padding of its text: a number or fn(style); not inherited, so memo / pill /
  // chevron ... stay as they are) wraps long text: a line longer than EM x the font size breaks, and the node grows downwards.
  // The drawing decides from the node's STORED width alone (wrapOf), never from how wide this PC's font makes the text: every
  // screen, the copied picture, the hover zoom and a saved file show the same lines, and an older node that is wider than the
  // limit (its text on one long line) is drawn as it always was. A new node is never wider than the limit (measureAuto).
  // SLACK: a font a little wider on another PC still breaks at the same places (the text may use that much of the padding).
  var WRAP = { EM: 20, SLACK: 12 };
  function wrapMax(st) { return Math.round(WRAP.EM * st.size); }
  function autoPad(k, st) {
    if (!k || !Object.prototype.hasOwnProperty.call(k, 'autoWrap') || !k.autoWrap) return null;
    return typeof k.autoWrap === 'function' ? k.autoWrap(st) : k.autoWrap;
  }
  var PARTS = { cell: 1, row: 1, col: 1 }; // the parts of a table resolve to the box kind but draw / edit their own way
  // the width a node's text wraps at: a number (kind `wrapWidth(n)`: a memo of manual size), {at} (a box whose width the user set),
  // an automatic wrap {inner, max} (see above), or null = never wraps
  function wrapOf(n, st) {
    var k = n && !PARTS[n.type] ? VT.Kinds.get(n) : null, w = k && k.wrapWidth ? k.wrapWidth(n) : null;
    if (w > 0) return w;
    st = st || VT.Text.styleOf(null);
    var pad = autoPad(k, st);
    if (pad == null) return null;
    // room / full: the height its rows may take and the widest they may be on a PC whose font is wider (see layout)
    var more = { room: n.h - 8, full: n.w - 4 };
    if (n.fixed && k.name === VT.Kinds.BASE) return Object.assign({ at: Math.max(20, n.w - pad * 2) }, more); // a box whose width the user set: wraps at that width
    return Object.assign({ inner: n.w - pad * 2, max: wrapMax(st) }, more);
  }

  var rich = {
    // The automatic size of a kind with `autoWrap` (kinds.js measureText): the plain measure while the text is short, else the
    // text wrapped at the limit. The width stays within the limit, so the drawing (layout with wrapOf: the stored width) wraps
    // it too, at the same places.
    measureAuto: function (text, st, content, pad) {
      var T = VT.Text, lead = VT.Badges ? VT.Badges.leadW(content) : 0, M = wrapMax(st), L0 = layout(text, st, lead, true);
      if (L0.w <= M) return rich.measure(text, st, content);
      var L1 = layout(text, st, lead, true, false, M);
      return {
        lines: L1.lines.map(function (ln) { return ln.runs.map(function (r) { return r.t; }).join(''); }), wrapped: true,
        w: Math.max(T.MIN_W, Math.min(M, Math.ceil(L1.w)) + pad * 2), h: Math.max(T.MIN_H, L1.h + T.PAD_Y * 2), tw: Math.min(M, L1.w), th: L1.h
      };
    },
    // size of the text wrapped at maxW (no node needed: the least height a memo of manual size may have, kinds minHeightAt)
    measureWrapped: function (text, st, content, maxW) {
      var T = VT.Text, lead = VT.Badges ? VT.Badges.leadW(content) : 0, L = layout(text, st, lead, true, false, maxW);
      return { w: Math.max(T.MIN_W, Math.ceil(L.w) + T.PAD_X * 2), h: Math.max(T.MIN_H, L.h + T.PAD_Y * 2), tw: L.w, th: L.h };
    },
    measure: function (text, st, content) {
      var T = VT.Text, lead = VT.Badges ? VT.Badges.leadW(content) : 0, L = layout(text, st, lead);
      if (!L) { // no markup: the original measure, plus the bare text block (tw / th) for kinds that pad it themselves
        var pm = T.measure(VT.Inner.strip(text), st), tw = 0;
        pm.lines.forEach(function (l) { tw = Math.max(tw, widthOf(l, st.size, st.bold, st.italic, st.family)); });
        pm.tw = tw; pm.th = pm.lines.length * st.lineH;
        return pm;
      }
      return {
        lines: L.lines.map(function (ln) { return ln.runs.map(function (r) { return r.t; }).join(''); }),
        w: Math.max(T.MIN_W, Math.ceil(L.w) + T.PAD_X * 2), h: Math.max(T.MIN_H, L.h + T.PAD_Y * 2), tw: L.w, th: L.h
      };
    },
    layout: function (view, label, text, n, st, content) {
      var lead = VT.Badges ? VT.Badges.leadW(content) : 0, L = layout(text, st, lead, false, false, wrapOf(n, st));
      if (!L) { VT.TextRenderers.specs.plain.layout(view, label, VT.Inner.strip(text), n, st, content); return; }
      while (label.firstChild) label.removeChild(label.firstChild);
      label.style.whiteSpace = 'pre';
      label.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
      var y = (n.h - L.h) / 2;
      L.lines.forEach(function (ln, idx) {
        var base = y + ln.h * 0.75, x = (n.w - ln.w) / 2 + (idx === 0 ? lead || 0 : 0);
        if (!ln.runs.length) {
          var e = view.el('tspan', { x: n.w / 2, y: base }, label);
          e.textContent = '​';
        }
        ln.runs.forEach(function (r) {
          var ts = view.el('tspan', { x: x, y: base, 'text-anchor': 'start', 'data-rt': '1' }, label);
          if (r.sizeDiff) ts.style.fontSize = r.size + 'px';
          if (r.bold) ts.style.fontWeight = '700';
          if (r.italic) ts.style.fontStyle = 'italic';
          if (r.color) ts.style.fill = r.color;
          ts.textContent = r.t;
          x += r.w;
        });
        y += ln.h;
      });
    },
    // where the inner-node ranges of `text` are (inner.js): { id: [{x, y, w, h}] } node-local, one rect per text row. The rows are
    // placed the way layout() above draws them (centred lines; the text never changes because of the markers)
    innerRects: function (text, st, n, content) {
      var out = {}, lead = VT.Badges ? VT.Badges.leadW(content) : 0;
      if (!VT.Inner.split(text).marks.length) return out;
      var L = layout(text, st, lead, true, true, wrapOf(n, st)), y = (n.h - L.h) / 2;
      L.lines.forEach(function (ln, idx) {
        var x = (n.w - ln.w) / 2 + (idx === 0 ? lead || 0 : 0), got = {};
        ln.runs.forEach(function (r) {
          (r.inn || []).forEach(function (id) {
            var g = got[id];
            if (!g) got[id] = { x0: x, x1: x + r.w }; else g.x1 = x + r.w;
          });
          x += r.w;
        });
        for (var id in got) (out[id] = out[id] || []).push({ x: got[id].x0, y: y, w: Math.max(1, got[id].x1 - got[id].x0), h: ln.h });
        y += ln.h;
      });
      return out;
    },
    // where the lead badge goes: left x and vertical centre of the first line (node-local), or null
    leadAt: function (text, st, n, content) {
      var lead = VT.Badges ? VT.Badges.leadW(content) : 0;
      if (!lead) return null;
      var L = layout(text, st, lead, false, false, wrapOf(n, st));
      return { x: (n.w - L.lines[0].w) / 2, y: (n.h - L.h) / 2 + L.lines[0].h / 2 };
    }
  };
  VT.TextRenderers.define('rich', rich);
  // the base box (and so memo / pill / chevron ...) draws its body text with it; doc / class / table draw their own
  VT.Kinds.extend('text', { textRenderer: 'rich',
    innerRects: function (n, c, st) { return rich.innerRects(c.text, st, n, c); } }); // inner nodes (inner.js): box / memo / pill ...
  // ... except the kinds that draw their own text (Markdown doc, class compartments, pictures / files, group / table titles)
  ['doc', 'class', 'attachment', 'group', 'table'].forEach(function (k) { VT.Kinds.extend(k, { textRenderer: 'plain' }); });
  ['attachment', 'group', 'table'].forEach(function (k) { VT.Kinds.extend(k, { innerRects: null }); }); // no free text to mark (doc / class have their own, nodekinds.js)
  // the plain renderer resets what the rich one set on a re-used label element
  var plain = VT.TextRenderers.specs.plain, plainLayout = plain.layout;
  plain.layout = function (view, label) { label.style.whiteSpace = ''; label.removeAttributeNS('http://www.w3.org/XML/1998/namespace', 'space'); plainLayout.apply(this, arguments); };

  return { parse: parse, strip: strip, textWidth: widthOf, COLORS: COLORS, safeColor: safeColor, rich: rich, layout: layout,
    wrapOf: wrapOf, autoPad: autoPad, WRAP: WRAP };
})();

// ================================================================== the format bar (inline B / I / size / colour)
// Floats above the editor's textarea while a rich-text node is edited. Every button acts on the textarea's SELECTION
// (no selection = the current line) by writing the markup around it and firing `input`, so the normal editing path stores
// it (synced, one Undo like typing). mousedown is cancelled so the textarea keeps focus and the selection.
VT.FormatBar = (function () {
  var SIZE_FAM = /\{(?:small|big|huge|size=\d+)\}/i, COLOR_FAM = /\{(?:color=[^{}\s]+|black|gray|grey|white|red|orange|yellow|green|teal|blue|navy|purple|pink|#[0-9a-f]{3,8})\}/i;
  var bar = null, ta = null, SWATCHES = ['gray', 'red', 'orange', 'green', 'blue', 'purple'];

  VT.injectCss('k2-fmtbar-css',
    '.fmt-bar{position:fixed;z-index:60;display:flex;gap:2px;align-items:center;padding:3px 4px;background:#fff;border:1px solid #c9d0da;border-radius:6px;box-shadow:0 2px 8px rgba(0,0,0,.18);font:13px "Segoe UI","Yu Gothic UI",sans-serif;user-select:none}' +
    '.fmt-bar button{min-width:26px;height:24px;border:1px solid transparent;background:transparent;border-radius:4px;cursor:pointer;padding:0 5px;font:inherit;color:#222}' +
    '.fmt-bar button:hover{background:#eef1f5;border-color:#d5dbe4}' +
    '.fmt-bar .fmt-sep{width:1px;height:16px;background:#d5dbe4;margin:0 3px}' +
    '.fmt-bar .fmt-sw{min-width:18px;width:18px;height:18px;border-radius:50%;padding:0;margin:0 1px;border:1px solid rgba(0,0,0,.25)}');

  function build() {
    bar = document.createElement('div');
    bar.className = 'fmt-bar'; bar.id = 'fmt-bar'; bar.style.display = 'none';
    function btn(fmt, label, title, style) {
      var b = document.createElement('button');
      b.type = 'button'; b.setAttribute('data-fmt', fmt); b.textContent = label; b.title = title;
      if (style) b.setAttribute('style', style);
      bar.appendChild(b);
      return b;
    }
    btn('bold', 'B', '太字（Ctrl+B）', 'font-weight:700');
    btn('italic', 'I', '斜体（Ctrl+I）', 'font-style:italic');
    btn('small', '小', '小さく（0.8 倍）', 'font-size:11px');
    btn('big', '大', '大きく（1.3 倍）', 'font-size:15px');
    var sep = document.createElement('span'); sep.className = 'fmt-sep'; bar.appendChild(sep);
    SWATCHES.forEach(function (c) {
      var b = btn('color:' + c, '', '文字色: ' + c);
      b.className = 'fmt-sw'; b.style.background = VT.RichText.COLORS[c];
    });
    var sep2 = document.createElement('span'); sep2.className = 'fmt-sep'; bar.appendChild(sep2);
    btn('clear', '解除', '選択（なければ行）の書式をはずす');
    // keep the textarea's focus + selection: cancel the default of the press
    bar.addEventListener('mousedown', function (e) { e.preventDefault(); e.stopPropagation(); });
    bar.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    bar.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button[data-fmt]');
      if (!b || !ta) return;
      e.preventDefault();
      if (VT.app) VT.app.history.mark(); // each format = its own Ctrl+Z step
      apply(b.getAttribute('data-fmt'));
    });
    document.body.appendChild(bar);
  }

  // ---- text surgery on the textarea ----
  function range() {
    var s = ta.selectionStart, e = ta.selectionEnd, v = ta.value;
    if (s === e) { // no selection: the current line
      s = s === 0 ? 0 : v.lastIndexOf('\n', s - 1) + 1;
      e = v.indexOf('\n', s); if (e < 0) e = v.length;
    }
    return [s, e];
  }
  function replace(s, e, str, selFrom, selTo) {
    ta.focus();
    ta.setRangeText(str, s, e, 'end');
    ta.setSelectionRange(selFrom, selTo);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
  // toggle a symmetric marker (** or *) per line of the range
  function toggleMark(mark) {
    var r = range(), v = ta.value, s = r[0], e = r[1], chunk = v.slice(s, e), L = mark.length;
    var lines = chunk.split('\n'), allOn = lines.every(function (l) { return !l.trim() || (l.length >= 2 * L + 1 && l.indexOf(mark) === 0 && l.lastIndexOf(mark) === l.length - L); });
    var out = lines.map(function (l) {
      if (!l.trim()) return l;
      if (allOn) return l.slice(L, l.length - L);
      var lead = /^\s*/.exec(l)[0], trail = /\s*$/.exec(l)[0], core = l.slice(lead.length, l.length - trail.length);
      return lead + mark + core + mark + trail;
    }).join('\n');
    replace(s, e, out, s, s + out.length);
  }
  // set / swap / toggle a {tag}..{/} span around the range. `fam` matches any tag of the same family (size / colour)
  function setSpan(open, fam) {
    var r = range(), v = ta.value, s = r[0], e = r[1], inner = v.slice(s, e);
    var famSrc = fam.source;
    var whole = new RegExp('^(' + famSrc + ')([\s\S]*)\{\/\}$', 'i').exec(inner);   // the selection IS a span of this family
    if (whole) {
      var body = whole[2];
      if (whole[1].toLowerCase() === open.toLowerCase()) replace(s, e, body, s, s + body.length);
      else replace(s, e, open + body + '{/}', s + open.length, s + open.length + body.length);
      return;
    }
    var around = new RegExp('(' + famSrc + ')$', 'i').exec(v.slice(Math.max(0, s - 70), s)); // the selection sits right inside one
    if (around && v.substr(e, 3) === '{/}') {
      var ts = s - around[1].length;
      if (around[1].toLowerCase() === open.toLowerCase()) replace(ts, e + 3, inner, ts, ts + inner.length);
      else replace(ts, s, open, ts + open.length, ts + open.length + inner.length);
      return;
    }
    replace(s, e, open + inner + '{/}', s + open.length, s + open.length + inner.length);
  }
  function clearFormat() {
    var r = range(), v = ta.value, s = r[0], e = r[1];
    var plain = VT.RichText.strip(v.slice(s, e)), ts = s, te = e;
    var tb = /\{[^{}\n]{1,60}\}$/.exec(v.slice(Math.max(0, s - 64), s));       // a tag right before + {/} right after: peel it too
    if (tb && v.substr(e, 3) === '{/}') { ts = s - tb[0].length; te = e + 3; }
    else if (v.slice(Math.max(0, s - 2), s) === '**' && v.substr(e, 2) === '**') { ts = s - 2; te = e + 2; }
    else if (v.charAt(s - 1) === '*' && v.charAt(e) === '*' && v.charAt(s - 2) !== '*') { ts = s - 1; te = e + 1; }
    replace(ts, te, plain, ts, ts + plain.length);
  }
  function apply(fmt) {
    if (fmt === 'bold') toggleMark('**');
    else if (fmt === 'italic') toggleMark('*');
    else if (fmt === 'small') setSpan('{small}', SIZE_FAM);
    else if (fmt === 'big') setSpan('{big}', SIZE_FAM);
    else if (fmt.indexOf('color:') === 0) setSpan('{' + fmt.slice(6) + '}', COLOR_FAM);
    else if (fmt === 'clear') clearFormat();
  }

  function keydown(e) {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    var k = e.key.toLowerCase();
    if (!bar || bar.style.display === 'none') return;
    if (k === 'b' || k === 'i') { e.preventDefault(); if (VT.app) VT.app.history.mark(); apply(k === 'b' ? 'bold' : 'italic'); }
  }

  // called from Editor.position() on every render: show / hide / place
  function sync(editor) {
    var on = false;
    if (editor.nodeId && !editor.edgeId && editor.field === 'text') {
      var n = editor.app.model.node(editor.nodeId);
      if (n && n.type !== 'cell' && n.type !== 'table' && n.type !== 'group' && n.type !== 'row' && n.type !== 'col') {
        on = VT.TextRenderers.of(VT.Kinds.get(n)) === VT.TextRenderers.specs.rich;
      }
    }
    if (!on) { if (bar) bar.style.display = 'none'; return; }
    if (!bar) { build(); }
    if (!ta) { ta = editor.ta; ta.addEventListener('keydown', keydown); }
    var r = editor.ta.getBoundingClientRect(), top = r.top - 34;
    if (top < 52) top = r.bottom + 6;
    bar.style.display = 'flex';
    bar.style.left = Math.max(4, r.left) + 'px';
    bar.style.top = top + 'px';
  }

  return { sync: sync, apply: function (f) { if (ta) apply(f); }, bar: function () { return bar; } };
})();
