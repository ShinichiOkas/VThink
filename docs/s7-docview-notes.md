# S7: Markdown / HTML attachments shown as documents (web/js/docview.js)

A `.md` / `.markdown` / `.html` / `.htm` file added to the canvas (drop, paste, "画像・ファイル…") is a file node that **shows the document itself**
instead of a thumbnail of its first lines. New nodes are created 380 x 440; an older, card-sized (>= 90 px tall) md / html file node becomes a
document at once; a short one-line file row stays a row. Test: `tests/e2e/s7_docview.py` (screenshots `tests/e2e/out/s7_docview_*.png`).

- **Markdown**: drawn by `VT.Markdown.render`, the renderer of the doc kind (same `md-doc` look). `markdown.js` also gained GFM tables (a doc node shows them too).
  No raw HTML, `javascript:` stays text. **Links open, as on a doc node** (decided 2026-12-11, spec B-13: 開く): a click on an http / https link
  opens it in a NEW tab (`window.open(url, '_blank', 'noopener,noreferrer')`, `web/js/linknode.js` `L.open`), a `mailto:` link is handed to a NEW
  window too (`L.openMail`: the mail program / the browser's mail handler takes it; never `_self`, so a web mail registered for `mailto:` cannot
  replace the app page). The app page itself never navigates (`docview.js` stops the link's default), and the same click selects the node.
  (No hand cursor over such a link; `linknode.js` shows it on doc nodes only.) The test clicks both kinds with `window.open` recorded, not run.
- **HTML**: `<iframe sandbox="" srcdoc>` (no scripts, no same-origin, no forms, no popups, no top navigation) whose document starts with a CSP meta
  `default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:`, built from a source that a strict allow-list sanitizer rebuilt first
  (script / iframe / object / embed / base / meta / link / media dropped, `on*` dropped, `<a href>` only to `#fragment`, images only `data:`, css `url()` only `data:`).
  CSS and `data:` images work; **external images / style sheets / scripts are never read** (the caption says "HTML・表示のみ"). **Links do nothing** (safe default).
  Layers: sandbox (scripts / forms / popups / top navigation), the frame's CSP (every load), the app page's own CSP meta in `index.html`
  (`frame-src about: data: blob:` - a `sandbox=""` frame may still navigate *itself* through `<a>` / `<area>` / svg links; only this or the sanitizer stops that),
  and the sanitizer. The test clicks every link kind with the sanitizer bypassed.
- **Scrolling**: the page has its own (thin, visible) scrollbars. **Wheel rule**: over a Markdown page that overflows, the wheel scrolls the page and never zooms
  the canvas, also at the ends of the page (`overscroll-behavior: contain`); over a Markdown page that fits it zooms as before; **over an HTML page the wheel never
  zooms** (a sandboxed frame keeps it); **Ctrl+wheel always zooms the canvas** (over an HTML page a shield takes the wheel while Ctrl is down). A trackpad pinch over an
  HTML page is the browser's own page zoom (the sandbox hides it from us), as is the browser's own right-click menu over an HTML page.
- **Moving / selecting**: a drag inside the page selects text / drags its scrollbars; the node moves by the 9 px ring around the page and by the caption strip
  (the outer 4 px of the border start a line, as on every box). A click on a Markdown page selects the node (a click inside an HTML page cannot: the frame is opaque;
  right-click, right-drag pan and Space-pan do not start over an HTML page either - use the ring / caption). A file dragged in from the desktop over an HTML page
  reaches the canvas (a shield covers the pages during a drag).
  The document node is **resizable** (corner handles; min 160 x 120); since 2026-12-10 every other file node is too (min 120 x 44, tests/e2e/s7_file_resize.py). Double click on the caption / ring = take the file out (as before); the
  right-click menu is unchanged.
- **Size limit**: only the first **2 MB** of a file are shown ("先頭 2 MB のみ" in the caption); the file itself is stored and taken out whole.
- **Guests**: the page is fetched through the same `GET /blob/<hash>?sheet=` the guest listener already allows (own sheet only); no new route.
