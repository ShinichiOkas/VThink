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
var VT = window.VT || (window.VT = {});

VT.Markdown = (function () {
  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }

  // inline: escape first, then recognise the few patterns on the escaped text
  function emph(s) { // bold / italic / strike on already escaped text
    return s.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^\w])__([^_\n]+?)__(?!\w)/g, '$1<strong>$2</strong>')
      .replace(/~~([^~\n]+?)~~/g, '<del>$1</del>')
      .replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>')
      .replace(/(^|[^_\w])_([^_\n]+?)_(?!\w)/g, '$1<em>$2</em>');
  }

  function inline(src) {
    var lifted = [];
    function lift(html) { lifted.push(html); return '\u0000' + (lifted.length - 1) + '\u0000'; }
    // code spans and links are lifted out first so their content is not interpreted again
    var s = esc(String(src).replace(/\u0000/g, '')).replace(/`([^`\n]+)`/g, function (_, c) { return lift('<code>' + c + '</code>'); });
    // links: [text](url) -- the url is checked on the escaped text; quotes are already &quot; so it cannot leave the attribute
    s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, function (m, text, url) {
      if (!/^(https?:\/\/|mailto:)/i.test(url)) return m;
      return lift('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + emph(text) + '</a>');
    });
    // a bare http(s) URL is a link too (auto-link; lifted so that _ and * inside it are not read as emphasis)
    s = s.replace(/(^|[\s(（「])(https?:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)[^\s\u0000])+)/g, function (m, pre, url) {
      var tail = /[.,;:!?)\]）」』。、]+$/.exec(url), cut = tail ? tail[0] : '';
      url = url.slice(0, url.length - cut.length);
      if (!/^https?:\/\/[^/?#\s]+/i.test(url)) return m;
      return pre + lift('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + url + '</a>') + cut;
    });
    s = emph(s);
    // restore; a lifted link may contain a lifted code span (a placeholder inside a placeholder's html): repeat until none is left
    for (var guard = 0; guard < 8 && /\u0000\d+\u0000/.test(s); guard++) s = s.replace(/\u0000(\d+)\u0000/g, function (_, i) { return lifted[+i]; });
    return s;
  }

  var LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

  // consecutive list lines starting at lines[i] -> {html, next}; nesting by indentation
  function list(lines, i) {
    var items = []; // {indent, ordered, text}
    while (i < lines.length) {
      var m = LIST.exec(lines[i]);
      if (!m) break;
      items.push({ indent: m[1].replace(/\t/g, '    ').length, ordered: /\d/.test(m[2]), text: m[3] });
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
    var s = line.trim().replace(/^\|/, '').replace(/\|$/, ''), out = [], cur = '';
    for (var k = 0; k < s.length; k++) {
      if (s[k] === '\\' && s[k + 1] === '|') { cur += '|'; k++; } else if (s[k] === '|') { out.push(cur.trim()); cur = ''; } else cur += s[k];
    }
    out.push(cur.trim());
    return out;
  }
  var TSEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  function table(lines, i) { // -> {html, next} or null
    if (i + 1 >= lines.length || lines[i].indexOf('|') < 0 || lines[i + 1].indexOf('|') < 0 || !TSEP.test(lines[i + 1])) return null;
    var head = cells(lines[i]), seps = cells(lines[i + 1]);
    if (head.length !== seps.length) return null;
    var al = seps.map(function (c) { return /^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : /^:-/.test(c) ? 'left' : ''; });
    function row(tag, cs) {
      var h = '<tr>';
      for (var c = 0; c < head.length; c++) h += '<' + tag + (al[c] ? ' style="text-align:' + al[c] + '"' : '') + '>' + inline(cs[c] || '') + '</' + tag + '>';
      return h + '</tr>';
    }
    var html = '<table><thead>' + row('th', head) + '</thead><tbody>';
    i += 2;
    while (i < lines.length && !/^\s*$/.test(lines[i]) && lines[i].indexOf('|') >= 0) html += row('td', cells(lines[i++]));
    return { html: html + '</tbody></table>', next: i };
  }

  function blocks(src) {
    var lines = String(src).replace(/\r\n?/g, '\n').split('\n'), out = [], i = 0, m;
    while (i < lines.length) {
      var ln = lines[i];
      if (/^\s*$/.test(ln)) { i++; continue; }
      var tb = table(lines, i);
      if (tb) { out.push(tb.html); i = tb.next; continue; }
      if ((m = /^\s*```/.exec(ln))) { // fenced code
        var code = []; i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
        i++; // the closing fence (or the end)
        out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>');
        continue;
      }
      if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(ln))) { out.push('<h' + m[1].length + '>' + inline(m[2]) + '</h' + m[1].length + '>'); i++; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(ln)) { out.push('<hr>'); i++; continue; }
      if (/^\s*>/.test(ln)) { // quote: the inner lines are rendered as blocks again
        var q = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ''));
        out.push('<blockquote>' + blocks(q.join('\n')) + '</blockquote>');
        continue;
      }
      if (LIST.test(ln)) { var r = list(lines, i); out.push(r.html); i = r.next; continue; }
      var p = [];
      while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^\s*```/.test(lines[i]) && !/^#{1,6}\s/.test(lines[i]) &&
        !/^\s*>/.test(lines[i]) && !LIST.test(lines[i]) && !/^\s*([-*_])(\s*\1){2,}\s*$/.test(lines[i])) p.push(inline(lines[i++]));
      out.push('<p>' + p.join('<br>') + '</p>');
    }
    return out.join('');
  }

  // ---------- inner nodes (inner.js) ----------
  // The inner-node markers ({@id}..{/@id}) never reach the renderer: render() draws the text without them, so the page looks (and
  // wraps) exactly as without them. To FIND a range on the rendered page, renderMarked() renders the same text with private-use
  // sentinels at the range borders; the caller (nodekinds.js) removes them from the DOM again and measures with a DOM Range.
  var SENT = /[][a-z0-9]+/g, SENT_ANY = /[-]/g;
  function render(src) { return blocks(String(src == null ? '' : VT.Inner.strip(src)).replace(SENT_ANY, '')); }

  // text -> html with sentinels, or null when the sentinels would change the rendering (then the ranges are not measured and the
  // line falls back to the node body)
  function renderMarked(src) {
    var sp = VT.Inner.split(src), t = sp.text.replace(SENT_ANY, ''), ins = [];
    if (!sp.marks.length) return null;
    // offsets were computed on sp.text; recompute them on t (sentinel characters typed by someone are dropped)
    var drop = function (p) { return sp.text.slice(0, p).replace(SENT_ANY, '').length; };
    sp.marks.forEach(function (m) { ins.push({ p: drop(m.s), s: '' + m.id + '' }, { p: drop(m.e), s: '' + m.id + '' }); });
    ins.sort(function (a, b) { return b.p - a.p; }); // from the back, so the offsets stay valid
    var marked = t;
    ins.forEach(function (x) { marked = marked.slice(0, x.p) + x.s + marked.slice(x.p); });
    // a sentinel in front of a block prefix (# - 1. >) would hide it from the block rules: put it behind the prefix
    var S = '(?:[\\uE000\\uE002][a-z0-9]+\\uE001)+';
    var lead = new RegExp('^([ \\t]*)(' + S + ')((?:[ \\t]*(?:#{1,6}[ \\t]+|[-*+][ \\t]+|\\d+[.)][ \\t]+|>[ \\t]?))+)');
    marked = marked.split('\n').map(function (ln) { return ln.replace(lead, '$1$3$2'); }).join('\n');
    var html = blocks(marked);
    return html.replace(SENT, '') === blocks(t) ? html : null; // the guard: the marked page minus the sentinels IS the plain page
  }

  return { render: render, renderMarked: renderMarked, esc: esc, inline: inline };
})();
