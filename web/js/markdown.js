// A small, SAFE Markdown renderer for document nodes (stage 6). Text -> HTML string.
//
// Safety: nothing from the source is ever passed through as markup. Every piece of text is HTML-escaped
// first (& < > " '), then only a fixed set of tags is produced by the rules below. Links are only
// made for http(s) and mailto URLs (anything else, such as javascript:, stays plain text); they get
// rel="noopener noreferrer" target="_blank". Raw HTML in the source is shown as text.
//
// Supported: # headings (1-6), **bold** / __bold__, *italic* / _italic_, ~~strike~~, `code`, fenced
// ``` code blocks, - * + bullet lists and 1. numbered lists (nested by indentation), > quotes,
// --- *** ___ horizontal rules, [text](url) links. A single line break inside a paragraph is a <br>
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

  function blocks(src) {
    var lines = String(src).replace(/\r\n?/g, '\n').split('\n'), out = [], i = 0, m;
    while (i < lines.length) {
      var ln = lines[i];
      if (/^\s*$/.test(ln)) { i++; continue; }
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

  return { render: blocks, esc: esc, inline: inline };
})();
