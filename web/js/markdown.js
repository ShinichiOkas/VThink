// A small, SAFE Markdown renderer for document nodes (stage 6). Text -> HTML string.
//
// Safety: nothing from the source is ever passed through as markup. Every piece of text is HTML-escaped
// first (& < > " '), then only a fixed set of tags is produced by the rules below. Links are only
// made for http(s) and mailto URLs (anything else, such as javascript:, stays plain text); they get
// rel="noopener noreferrer" target="_blank". Raw HTML in the source is shown as text.
//
// Supported: # headings (1-6), **bold** / __bold__, *italic* / _italic_, ~~strike~~, `code`, fenced
// ``` code blocks, GFM tables, - * + bullet lists and 1. numbered lists (nested by indentation), > quotes,
// --- *** ___ horizontal rules, [text](url) links and bare http(s) URLs (auto-links). A single line break inside a paragraph is a <br>
// (this is a note-taking tool, not a typesetting one).
//
// Time: every rule reads the text in time proportional to its length, and the input has limits: the first MAX_TOTAL characters
// are rendered (then "…"), a line longer than MAX_LINE is shown as plain text (no inline marks), quotes nest MAX_QUOTE levels deep
// (deeper ">" are text), a table pads short rows with at most MAX_PAD empty cells per page (later short rows keep only their own
// cells), and inner-node ranges are measured on texts up to MAX_MARKED characters.
var VT = window.VT || (window.VT = {});

VT.Markdown = (function () {
  var MAX_TOTAL = 2 * 1024 * 1024, MAX_LINE = 10000, MAX_QUOTE = 20, MAX_PAD = 100000, MAX_MARKED = 1024 * 1024;
  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  var ESC_ANY = /[&<>"']/, ESC_ALL = /[&<>"']/g;
  function esc(s) { s = String(s); return ESC_ANY.test(s) ? s.replace(ESC_ALL, function (c) { return ESC[c]; }) : s; }
  var WS = /\s/, BREAK = /[\n\r\u2028\u2029]/; // white space as \s; the characters `.` does not match

  // inline: escape first, then recognise the few patterns on the escaped text
  function emph(s) { // bold / italic / strike on already escaped text (each rule only where its character is)
    var star = s.indexOf('*') >= 0, under = s.indexOf('_') >= 0;
    if (star) s = s.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
    if (under) s = s.replace(/(^|[^\w])__([^_\n]+?)__(?!\w)/g, '$1<strong>$2</strong>');
    if (s.indexOf('~') >= 0) s = s.replace(/~~([^~\n]+?)~~/g, '<del>$1</del>');
    if (star) s = s.replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');
    if (under) s = s.replace(/(^|[^_\w])_([^_\n]+?)_(?!\w)/g, '$1<em>$2</em>');
    return s;
  }

  // s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, fn), read once from left to right: the next "]" (or line end) and the next ")" (or
  // white space) are looked up once and remembered while the reading moves on
  var LINK_END = /[\]\n]/g, URL_END = /[)\s]/g;
  function replaceLinks(s, fn) {
    var out = '', from = 0, i = 0, close = -2, stop = -2, m;
    while ((i = s.indexOf('[', i)) >= 0) {
      if (close !== -1 && close <= i) { LINK_END.lastIndex = i + 1; m = LINK_END.exec(s); close = m ? m.index : -1; } // first "]" or "\n" after i
      if (close < 0 || s.charAt(close) !== ']' || close === i + 1 || s.charAt(close + 1) !== '(') { i++; continue; }
      var u = close + 2;
      if (stop !== -1 && stop < u) { URL_END.lastIndex = u; m = URL_END.exec(s); stop = m ? m.index : -1; } // first ")" or white space from u
      if (stop < 0 || s.charAt(stop) !== ')' || stop === u) { i++; continue; }
      out += s.slice(from, i) + fn(s.slice(i, stop + 1), s.slice(i + 1, close), s.slice(u, stop));
      i = from = stop + 1;
    }
    return out + s.slice(from);
  }
  var URL_TAIL = '.,;:!?)]）」』。、'; // trailing punctuation that ends a sentence, not the URL

  function inline(src) {
    src = String(src);
    if (src.length > MAX_LINE || !/[`[*_~:]/.test(src)) return esc(src.replace(/\u0000/g, '')); // a very long line, or nothing to mark: plain text
    var lifted = [];
    function lift(html) { lifted.push(html); return '\u0000' + (lifted.length - 1) + '\u0000'; }
    // code spans and links are lifted out first so their content is not interpreted again
    var s = esc(src.replace(/\u0000/g, ''));
    if (s.indexOf('`') >= 0) s = s.replace(/`([^`\n]+)`/g, function (_, c) { return lift('<code>' + c + '</code>'); });
    // links: [text](url) -- the url is checked on the escaped text; quotes are already &quot; so it cannot leave the attribute
    s = replaceLinks(s, function (m, text, url) {
      if (!/^(https?:\/\/|mailto:)/i.test(url)) return m;
      return lift('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + emph(text) + '</a>');
    });
    // a bare http(s) URL is a link too (auto-link; lifted so that _ and * inside it are not read as emphasis)
    if (s.indexOf('http') >= 0) s = s.replace(/(^|[\s(（「])(https?:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)[^\s\u0000])+)/g, function (m, pre, url) {
      var e = url.length;
      while (e > 0 && URL_TAIL.indexOf(url.charAt(e - 1)) >= 0) e--;
      var cut = url.slice(e);
      url = url.slice(0, e);
      if (!/^https?:\/\/[^/?#\s]+/i.test(url)) return m;
      return pre + lift('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + url + '</a>') + cut;
    });
    s = emph(s);
    // restore; a lifted link may contain a lifted code span (a placeholder inside a placeholder's html): repeat until none is left
    for (var guard = 0; lifted.length && guard < 8 && /\u0000\d+\u0000/.test(s); guard++) s = s.replace(/\u0000(\d+)\u0000/g, function (_, i) { return lifted[+i]; });
    return s;
  }

  // a list line -> {lead, marker, text} or null. The same as /^(\s*)([-*+]|\d+[.)])\s+(.*)$/ (lead = $1, marker = $2, text = $3),
  // read once from the left
  function listItem(ln) {
    var len = ln.length, a = 0, b, t, c;
    while (a < len && WS.test(ln.charAt(a))) a++;
    c = ln.charAt(a);
    if (c === '-' || c === '*' || c === '+') b = a + 1;
    else {
      b = a;
      while (b < len && ln.charCodeAt(b) >= 48 && ln.charCodeAt(b) <= 57) b++;
      if (b === a || (ln.charAt(b) !== '.' && ln.charAt(b) !== ')')) return null;
      b++;
    }
    t = b;
    while (t < len && WS.test(ln.charAt(t))) t++;
    if (t === b) return null;
    var text = ln.slice(t);
    return BREAK.test(text) ? null : { lead: ln.slice(0, a), marker: ln.slice(a, b), text: text };
  }

  // a heading line -> [level, text] or null. The same as /^(#{1,6})\s+(.*?)\s*#*\s*$/ (level = $1.length, text = $2): the text is
  // what is left between the white space after the #s and the closing white space / #s / white space, read from each end once
  function heading(ln) {
    var len = ln.length, n = 0, a, e;
    while (n < len && ln.charCodeAt(n) === 35) n++;
    if (n < 1 || n > 6 || !WS.test(ln.charAt(n))) return null;
    a = n + 1;
    while (a < len && WS.test(ln.charAt(a))) a++;
    e = len;
    while (e > a && WS.test(ln.charAt(e - 1))) e--;
    while (e > a && ln.charCodeAt(e - 1) === 35) e--;
    while (e > a && WS.test(ln.charAt(e - 1))) e--;
    var text = ln.slice(a, e);
    return BREAK.test(text) ? null : [n, text];
  }

  // consecutive list lines starting at lines[i] -> {html, next}; nesting by indentation
  function list(lines, i) {
    var items = []; // {indent, ordered, text}
    while (i < lines.length) {
      var m = listItem(lines[i]);
      if (!m) break;
      items.push({ indent: m.lead.replace(/\t/g, '    ').length, ordered: /\d/.test(m.marker), text: m.text });
      i++;
    }
    var pos = 0;
    function level(indent) {
      var ordered = items[pos].ordered, html = '<' + (ordered ? 'ol' : 'ul') + '>';
      while (pos < items.length && items[pos].indent >= indent) {
        if (items[pos].indent > indent) { html += level(items[pos].indent); continue; } // deeper without a parent item
        if (items[pos].ordered !== ordered) break; // a bullet list followed by a numbered one: a new list
        html += '<li>' + inline(items[pos].text);
        pos++;
        if (pos < items.length && items[pos].indent > indent) html += level(items[pos].indent);
        html += '</li>';
      }
      return html + '</' + (ordered ? 'ol' : 'ul') + '>';
    }
    var out = '';
    while (pos < items.length) out += level(items[pos].indent);
    return { html: out, next: i };
  }

  // GFM tables: | a | b |  /  |---|:-:|  /  rows. Cells go through inline() (escaped); the only attributes written are fixed alignments.
  function cells(line) {
    var s = line.trim(), out = [], cur = '';
    if (s.charAt(0) === '|') s = s.slice(1);
    if (s.charAt(s.length - 1) === '|') s = s.slice(0, -1);
    for (var k = 0; k < s.length; k++) {
      if (s[k] === '\\' && s[k + 1] === '|') { cur += '|'; k++; } else if (s[k] === '|') { out.push(cur.trim()); cur = ''; } else cur += s[k];
    }
    out.push(cur.trim());
    return out;
  }
  // the separator line |---|:-:|. The same as /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/, read as: trim, drop one outer | on
  // each side, and every |-separated part (trimmed) is :?-+:?
  function isSep(line) {
    var t = line.trim();
    if (t.charAt(0) === '|') t = t.slice(1);
    if (t.charAt(t.length - 1) === '|') t = t.slice(0, -1);
    var parts = t.split('|');
    for (var k = 0; k < parts.length; k++) if (!/^:?-+:?$/.test(parts[k].trim())) return false;
    return true;
  }
  var padLeft = MAX_PAD; // empty cells still allowed for short table rows on this page (reset by render)
  function table(lines, i) { // -> {html, next} or null
    if (i + 1 >= lines.length || lines[i].indexOf('|') < 0 || lines[i + 1].indexOf('|') < 0 || !isSep(lines[i + 1])) return null;
    var head = cells(lines[i]), seps = cells(lines[i + 1]);
    if (head.length !== seps.length) return null;
    var al = seps.map(function (c) { return /^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : /^:-/.test(c) ? 'left' : ''; });
    function row(tag, cs) {
      var h = '<tr>';
      for (var c = 0; c < head.length; c++) {
        if (c >= cs.length) { if (padLeft <= 0) break; padLeft--; } // a short row is padded with empty cells, up to MAX_PAD per page
        h += '<' + tag + (al[c] ? ' style="text-align:' + al[c] + '"' : '') + '>' + (cs[c] ? inline(cs[c]) : '') + '</' + tag + '>';
      }
      return h + '</tr>';
    }
    var html = '<table><thead>' + row('th', head) + '</thead><tbody>';
    i += 2;
    while (i < lines.length && lines[i].indexOf('|') >= 0) html += row('td', cells(lines[i++]));
    return { html: html + '</tbody></table>', next: i };
  }

  function isRule(ln) { return /^\s*([-*_])(\s*\1){2,}\s*$/.test(ln); }

  // does this line end a paragraph: blank, a fence, a heading, a quote (when quotes still nest), a list item or a rule? Only the rules
  // that can start with the line's first visible character are tried
  var VISIBLE = /\S/;
  function endsParagraph(ln, quotes) {
    var k = ln.search(VISIBLE);
    if (k < 0) return true;
    var c = ln.charAt(k);
    if (c === '`') return /^\s*```/.test(ln);
    if (c === '>') return quotes;
    if (c === '#') return k === 0 && !!heading(ln);
    if ((c === '-' || c === '*' || c === '+' || (c >= '0' && c <= '9')) && listItem(ln)) return true;
    return (c === '-' || c === '*' || c === '_') && isRule(ln);
  }

  // the whole page (text already cut to MAX_TOTAL by limit) -> html
  function page(text) { padLeft = MAX_PAD; return blocks(text, 0); }

  // text -> html. depth = how many quotes this text is inside (0 = the page itself)
  function blocks(src, depth) {
    var quotes = depth < MAX_QUOTE; // deeper than MAX_QUOTE a ">" line is text
    var lines = String(src).replace(/\r\n?/g, '\n').split('\n'), out = [], i = 0, h;
    while (i < lines.length) {
      var ln = lines[i];
      if (/^\s*$/.test(ln)) { i++; continue; }
      var tb = table(lines, i);
      if (tb) { out.push(tb.html); i = tb.next; continue; }
      if (/^\s*```/.test(ln)) { // fenced code
        var code = []; i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
        i++; // the closing fence (or the end)
        out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>');
        continue;
      }
      if ((h = heading(ln))) { out.push('<h' + h[0] + '>' + inline(h[1]) + '</h' + h[0] + '>'); i++; continue; }
      if (isRule(ln)) { out.push('<hr>'); i++; continue; }
      if (quotes && /^\s*>/.test(ln)) { // quote: the inner lines are rendered as blocks again
        var q = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ''));
        out.push('<blockquote>' + blocks(q.join('\n'), depth + 1) + '</blockquote>');
        continue;
      }
      if (listItem(ln)) { var r = list(lines, i); out.push(r.html); i = r.next; continue; }
      var p = [];
      do p.push(inline(lines[i++])); // the first line is not any other block (checked above); the next ones end the paragraph if they are
      while (i < lines.length && !endsParagraph(lines[i], quotes));
      out.push('<p>' + p.join('<br>') + '</p>');
    }
    return out.join('');
  }

  // ---------- inner nodes (inner.js) ----------
  // The inner-node markers ({@id}..{/@id}) never reach the renderer: render() draws the text without them, so the page looks (and
  // wraps) exactly as without them. To FIND a range on the rendered page, renderMarked() renders the same text with private-use
  // sentinels at the range borders; the caller (nodekinds.js) removes them from the DOM again and measures with a DOM Range.
  var SENT = /[][a-z0-9]+/g, SENT_ANY = /[-]/g;
  // the first MAX_TOTAL characters of the text (markers included) -> [text, what to add after the page: "…" when cut]
  function limit(src) {
    var s = String(src == null ? '' : src);
    return s.length > MAX_TOTAL ? [s.slice(0, MAX_TOTAL), '<p>…</p>'] : [s, ''];
  }
  function render(src) { var lim = limit(src); return page(VT.Inner.strip(lim[0]).replace(SENT_ANY, '')) + lim[1]; }

  // text -> html with sentinels, or null when the sentinels would change the rendering, or the text is longer than MAX_MARKED (it is
  // rendered twice here); then the ranges are not measured and the line falls back to the node body
  function renderMarked(src) {
    if (String(src == null ? '' : src).length > MAX_MARKED) return null;
    var lim = limit(src), sp = VT.Inner.split(lim[0]), t = sp.text.replace(SENT_ANY, ''), ins = [], m;
    if (!sp.marks.length) return null;
    // offsets were computed on sp.text; recompute them on t (sentinel characters typed by someone are dropped)
    var typed = []; // where those sentinel characters are, in order
    SENT_ANY.lastIndex = 0;
    while ((m = SENT_ANY.exec(sp.text))) typed.push(m.index);
    var drop = function (p) { // p minus the sentinel characters before p
      var lo = 0, hi = typed.length;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (typed[mid] < p) lo = mid + 1; else hi = mid; }
      return p - lo;
    };
    sp.marks.forEach(function (m) { ins.push({ p: drop(m.s), s: '' + m.id + '' }, { p: drop(m.e), s: '' + m.id + '' }); });
    ins.sort(function (a, b) { return b.p - a.p; }); // from the back; of two at the same place the later one ends up first
    var marked = '', pos = 0; // built in one pass: the list read backwards is in text order
    for (var k = ins.length - 1; k >= 0; k--) { marked += t.slice(pos, ins[k].p) + ins[k].s; pos = ins[k].p; }
    marked += t.slice(pos);
    // a sentinel in front of a block prefix (# - 1. >) would hide it from the block rules: put it behind the prefix
    var S = '(?:[\\uE000\\uE002][a-z0-9]+\\uE001)+';
    var lead = new RegExp('^([ \\t]*)(' + S + ')((?:[ \\t]*(?:#{1,6}[ \\t]+|[-*+][ \\t]+|\\d+[.)][ \\t]+|>[ \\t]?))+)');
    marked = marked.split('\n').map(function (ln) { return ln.replace(lead, '$1$3$2'); }).join('\n');
    var html = page(marked);
    return html.replace(SENT, '') === page(t) ? html + lim[1] : null; // the guard: the marked page minus the sentinels IS the plain page
  }

  return { render: render, renderMarked: renderMarked, esc: esc, inline: inline };
})();
