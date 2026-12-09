# S7: Markdown / HTML attachments shown as documents (web/js/docview.js)

A `.md` / `.markdown` / `.html` / `.htm` file added to the canvas (drop, paste, "画像・ファイル…") is a file node that **shows the document itself**
instead of a thumbnail of its first lines. New nodes are created 380 x 440; an older, card-sized (>= 90 px tall) md / html file node becomes a
document at once; a short one-line file row stays a row. Test: `tests/e2e/s7_docview.py` (screenshots `tests/e2e/out/s7_docview_*.png`).

- **Markdown**: drawn by `VT.Markdown.render`, the renderer of the doc kind (same `md-doc` look). `markdown.js` also gained GFM tables (a doc node shows them too).
  No raw HTML, `javascript:` stays text, links are inert (a click does nothing, as on a doc node).
- **HTML**: `<iframe sandbox="" srcdoc>` (no scripts, no same-origin, no forms, no popups, no top navigation) whose document starts with a CSP meta
  `default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:`, built from a source that a strict allow-list sanitizer rebuilt first
  (script / iframe / object / embed / base / meta / link / media dropped, `on*` dropped, `<a href>` only to `#fragment`, images only `data:`, css `url()` only `data:`).
  CSS and `data:` images work; **external images / style sheets / scripts are never read** (the caption says "HTML・表示のみ"). Links do nothing (safe default).
- **Scrolling**: the page has its own (thin, visible) scrollbars. **Wheel rule**: over a page that overflows, the wheel scrolls the page and never zooms
  the canvas, also at the ends of the page (`overscroll-behavior: contain`); over a page that fits it zooms as before; **Ctrl+wheel always zooms the canvas**
  (over an HTML page a shield takes the wheel while Ctrl is down; a trackpad pinch over an HTML page is the browser's own zoom, which the sandbox hides from us).
- **Moving / selecting**: a drag inside the page selects text / drags its scrollbars; the node moves by the 9 px ring around the page and by the caption strip
  (the outer 4 px of the border start a line, as on every box). A click on a Markdown page selects the node (a click inside an HTML page cannot: the frame is opaque).
  The document node is **resizable** (corner handles; min 160 x 120) - the only file node that is. Double click on the caption / ring = take the file out (as before); the
  right-click menu is unchanged.
- **Size limit**: only the first **2 MB** of a file are shown ("先頭 2 MB のみ" in the caption); the file itself is stored and taken out whole.
- **Guests**: the page is fetched through the same `GET /blob/<hash>?sheet=` the guest listener already allows (own sheet only); no new route.
