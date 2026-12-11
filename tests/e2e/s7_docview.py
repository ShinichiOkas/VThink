"""S7 E2E: Markdown / HTML attachments are shown AS DOCUMENTS inside their file node (web/js/docview.js).

  - a .md (long: headings, lists, a table, code, a quote, a hostile line) added with the REAL file chooser is drawn by the doc kind's renderer
    (same .md-doc look), scrolls inside the node (a visible scrollbar), the wheel over it scrolls the page and does NOT zoom the canvas,
    Ctrl+wheel zooms the canvas, a drag inside selects text and does not move the node, a drag of the caption strip moves it, it can be resized
  - a .html (styled, inline image, table, long) is rendered in a sandboxed iframe: CSS and the data: image work, it scrolls, Ctrl+wheel zooms
    the canvas also after a click inside the page
  - a HOSTILE .html (script, onerror, onload, external img / link / meta refresh / form / javascript: link / iframe / base) runs nothing, the probe
    server sees no request, the parent page (window.top, VT) is not reached; the iframe is sandbox="" with a CSP <meta>
  - a hostile .md (<script>, raw HTML, javascript: link) is as harmless as on a doc node
  - links in a .md open (decided 2026-12-11, B-13): a real click on an https link = window.open(url, '_blank', 'noopener,noreferrer'), a
    mailto: link is handed to a NEW window too (never '_self'), the app page does not navigate, the click selects the node
    (window.open is recorded, not run: a real mailto: would start this PC's mail program)
  - a guest of an invitation sees the same documents; a file over 2 MB is shown by its first 2 MB (caption says so)

Run: .venv\\Scripts\\python tests/e2e/s7_docview.py        Screenshots: tests/e2e/out/s7_docview_*.png
"""
import base64
import shutil
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

from host import Host, join
from lib import quiet
from s6_icons import Probe, start_probe
from stage1_smoke import OUT, check, step
from stage3_attachments import PNG1, drop_files
from stage3_groups import click_empty, errors, watch_errors

SHEET = "docview"
VIEW = {"width": 1500, "height": 950}


def shot(page, name):
    p = OUT / f"s7_docview_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def long_md():
    out = ["# 設計メモ VThink", "", "これは **太字** と *斜体* と `code` を含む本文です。[リンク](https://example.com/x) もあります。", "",
           "## 一覧", "", "- 一つ目", "- 二つ目", "  - 入れ子", "1. 番号1", "2. 番号2", "", "## 表", "",
           "| 名前 | 値 | 備考 |", "|:---|---:|:---:|", "| alpha | 1 | left |", "| beta | 22 | mid |", "| gamma | 333 | **強調** |", "",
           "## コード", "", "```", "def hello():", "    return 'a very long line of code that does not fit the node width so a horizontal scrollbar is needed ' * 3", "```", "",
           "> 引用文です", "", "---", "",
           "<script>window.__xss='md-script'</script>", "<img src=x onerror=\"window.__xss='md-onerror'\">", "[悪いリンク](javascript:window.__xss='md-js')", ""]
    for i in range(1, 61):
        out.append(f"段落 {i}: " + "あいうえお " * 8)
        out.append("")
    out.append("## 最後の見出し")
    out.append("END-OF-DOCUMENT")
    return "\n".join(out).encode("utf-8")


def good_html():
    img = base64.b64encode(PNG1).decode()
    rows = "".join(f"<tr><td>row {i}</td><td>{i * 7}</td></tr>" for i in range(1, 8))
    paras = "".join(f"<p>HTML paragraph {i}: " + "The quick brown fox jumps over the lazy dog. " * 4 + "</p>" for i in range(1, 40))
    return f"""<!DOCTYPE html><html><head><meta charset="utf-8"><title>Styled</title>
<style>body{{font-family:sans-serif;background:#fffbe6}} h1{{color:#c0392b}} td{{border:1px solid #333;padding:2px 8px}} .big{{background:#2b7de9;color:#fff;padding:6px}}</style></head>
<body><h1 id="top">Styled HTML page</h1><div class="big">blue block</div>
<img id="pic" src="data:image/png;base64,{img}" width="200"><table>{rows}</table>{paras}<p id="endmark">END-OF-HTML</p></body></html>""".encode("utf-8")


def evil_html(port):
    u = f"http://127.0.0.1:{port}"
    return f"""<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="refresh" content="0;url={u}/meta-refresh">
<base href="{u}/base/">
<link rel="stylesheet" href="{u}/link-css">
<style>@import url({u}/css-import); body{{background:url({u}/css-bg)}}</style>
<script>window.__xss='script'; try {{ window.top.__xss='top' }} catch (e) {{}}; fetch('{u}/script-fetch')</script></head>
<body onload="window.__xss='body-onload'">
<img id="area-img" usemap="#m" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" width="200" height="40"><map name="m"><area shape="rect" coords="0,0,200,40" href="{u}/area-click"></map>
<svg width="200" height="40"><a id="svg-a" href="{u}/svg-a-click"><rect width="200" height="40" fill="red"/></a></svg>
<svg xmlns:xlink="http://www.w3.org/1999/xlink" width="200" height="40"><a id="svg-x" xlink:href="{u}/svg-xlink-click"><rect width="200" height="40" fill="blue"/></a></svg>
<h1 style="color:#c0392b;background:url({u}/inline-style-bg)">EVIL PAGE (visible text)</h1>
<img src="{u}/img" onerror="window.__xss='img-onerror'" onload="window.__xss='img-onload'">
<img src="x" onerror="window.__xss='img-onerror2'">
<form action="{u}/form" method="post"><input name="a" value="1"><button type="submit">send</button></form>
<a id="evil-link" href="{u}/link-click">external link</a> <a id="js-link" href="javascript:window.__xss='js-link'">js link</a>
<iframe src="{u}/iframe"></iframe><object data="{u}/object"></object><embed src="{u}/embed">
<svg onload="window.__xss='svg-onload'"><script>window.__xss='svg-script'</script><foreignObject><iframe src="{u}/svg-iframe"></iframe></foreignObject></svg>
<video src="{u}/video" autoplay></video><audio src="{u}/audio" autoplay></audio>
<p>and then a long text so that it scrolls</p>{'<p>filler line</p>' * 60}
</body></html>""".encode("utf-8")


def views(page):
    return page.evaluate(
        """() => Array.from(document.querySelectorAll('#layer-nodes .att-face.att-file[data-thumb="doc"]')).map(f => {
            const g = f.closest('.node'); const r = g.querySelector('.box').getBoundingClientRect();
            const b = f.querySelector('.dv-body'); const br = b ? b.getBoundingClientRect() : null;
            const name = f.querySelector('.att-name');
            return {id: g.dataset.nodeId, kind: f.dataset.thumbKind, name: name ? name.textContent : null, x: r.x, y: r.y, w: r.width, h: r.height,
                    bx: br && br.x, by: br && br.y, bw: br && br.width, bh: br && br.height, tag: b ? b.tagName : null,
                    sh: b && b.scrollHeight, ch: b && b.clientHeight, sw: b && b.scrollWidth, cw: b && b.clientWidth, st: b && b.scrollTop,
                    size: (f.querySelector('.att-size') || {}).textContent};
        })""")


def view_named(page, name):
    return next((v for v in views(page) if v["name"] and v["name"].startswith(name)), None)


def wait_view(page, name, timeout=15000):
    page.wait_for_function(
        """n => Array.from(document.querySelectorAll('#layer-nodes .att-face.att-file[data-thumb="doc"] .att-name')).some(t => t.textContent.startsWith(n))""",
        arg=name, timeout=timeout)
    return view_named(page, name)


def pan(page, dx, dy):
    """move the view (the nodes stay where they are in the sheet) so the next file lands on empty canvas"""
    page.evaluate("([dx, dy]) => { VT.app.camera.x += dx; VT.app.camera.y += dy; VT.app.requestRender(); }", [dx, dy])


def center_on(page, nid, k):
    """zoom to k with the node in the middle of the window"""
    page.evaluate(
        """([id, k]) => { const n = VT.app.model.node(id), r = VT.app.svg.getBoundingClientRect(); VT.app.camera.k = k;
            VT.app.camera.x = 750 - r.left - k * (n.x + n.w / 2); VT.app.camera.y = 480 - r.top - k * (n.y + n.h / 2); VT.app.requestRender(); }""", [nid, k])


def click_in_frame(page, frame_el, frame, css):
    """a REAL mouse click on an element inside a (sandboxed) iframe"""
    r = frame.evaluate("(s) => { const e = document.querySelector(s); if (!e) return null; e.scrollIntoView({block: 'center'}); const b = e.getBoundingClientRect(); return {x: b.x + b.width / 2, y: b.y + b.height / 2}; }", css)
    if r is None:
        return False
    time.sleep(0.2)
    r = frame.evaluate("(s) => { const b = document.querySelector(s).getBoundingClientRect(); return {x: b.x + b.width / 2, y: b.y + b.height / 2}; }", css)
    bb = frame_el.bounding_box()
    page.mouse.click(bb["x"] + r["x"], bb["y"] + r["y"])
    return True


def cam(page):
    return page.evaluate("({x: VT.app.camera.x, y: VT.app.camera.y, k: VT.app.camera.k})")


def node_rect(page, nid):
    return page.evaluate("id => { const r = document.querySelector(`.node[data-node-id=\"${id}\"] .box`).getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height}; }", nid)


def frame_of(page, name):
    """the iframe element handle + its Frame (opaque origin: we can only read it from the test side)."""
    h = page.evaluate_handle(
        """n => Array.from(document.querySelectorAll('#layer-nodes .att-face')).find(f => (f.querySelector('.att-name') || {}).textContent.startsWith(n)).querySelector('iframe')""", name)
    return h.as_element()


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7dv-")
    fix = Path(tmp) / "fix"
    fix.mkdir()
    srv, pport = start_probe()
    host = Host(Path(tmp) / "h1", extra_args=["--share-bind", "127.0.0.1"]).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch(ignore_default_args=["--hide-scrollbars"])  # headless hides scrollbars by default: show them like a real window
            pa = browser.new_context(viewport=VIEW).new_page()
            watch_errors(pa, "Alice")
            pa.add_init_script("window.__xss = undefined;")
            join(pa, url, "Alice")

            # ---------------------------------------------------------------- Markdown
            step("MD: a long .md added with the real file chooser is drawn as a document (doc kind renderer), not as its first lines")
            md = fix / "設計メモ.md"
            md.write_bytes(long_md())
            with pa.expect_file_chooser() as fc:
                pa.click("#btn-attach")
            fc.value.set_files(str(md))
            v = wait_view(pa, "設計メモ.md")
            check(v["kind"] == "doc-md" and v["tag"] == "DIV", f"the node is a document view {v['kind']}")
            check(v["w"] > 300 and v["h"] > 380, f"created viewer-sized {v['w']:.0f}x{v['h']:.0f}")
            html = pa.evaluate("document.querySelector('.dv-md').innerHTML")
            check("<h1>設計メモ VThink</h1>" in html and "<strong>太字</strong>" in html and "<li>一つ目" in html, "headings / bold / lists are rendered")
            check("<table>" in html and "<th" in html and "<td" in html and html.count("<tr>") == 4, "the table is rendered (1 header + 3 rows)")
            check("<pre><code>def hello" in html and "<blockquote>" in html and "<hr>" in html, "code block, quote, rule are rendered")
            check(pa.evaluate("document.querySelector('.dv-md').classList.contains('md-doc')"), "it carries the doc kind's own class md-doc")
            check(pa.evaluate("window.__xss === undefined"), "nothing ran from the hostile lines in the md (window.__xss unset)")
            check(pa.evaluate("document.querySelectorAll('.dv-md script, .dv-md img, .dv-md iframe').length") == 0, "no <script> / <img> / <iframe> element came out of the md")
            hrefs = pa.evaluate("Array.from(document.querySelectorAll('.dv-md a')).map(a => a.getAttribute('href'))")
            check(hrefs == ["https://example.com/x"], f"only the https link is a link; javascript: stays plain text {hrefs}")
            check(v["sh"] > v["ch"] + 200, f"the page is longer than the node: scrollHeight {v['sh']} > clientHeight {v['ch']}")
            ov = pa.evaluate("getComputedStyle(document.querySelector('.dv-md')).overflowY")
            check(ov == "auto", f"overflow-y is auto (a scrollbar) {ov}")
            check(v["bw"] - v["cw"] >= 6, f"a vertical scrollbar takes room: body {v['bw']:.0f} wide, client {v['cw']}")
            pre = pa.evaluate("(() => { const p = document.querySelector('.dv-md pre'); return [p.scrollWidth, p.clientWidth, getComputedStyle(p).overflowX]; })()")
            check(pre[0] > pre[1] and pre[2] == "auto", f"the long code line scrolls sideways inside its block (scrollWidth {pre[0]} > {pre[1]}, overflow-x {pre[2]})")
            shot(pa, "01_md_top")

            step("MD: the wheel over the page scrolls the page and does not zoom the canvas; Ctrl+wheel zooms the canvas")
            c0 = cam(pa)
            pa.mouse.move(v["bx"] + v["bw"] / 2, v["by"] + v["bh"] / 2)
            for _ in range(4):
                pa.mouse.wheel(0, 200)
                time.sleep(0.05)
            time.sleep(0.3)
            v2 = view_named(pa, "設計メモ.md")
            c1 = cam(pa)
            check(v2["st"] > 300, f"the page scrolled (scrollTop {v2['st']:.0f})")
            check(abs(c1["k"] - c0["k"]) < 1e-6 and c1["x"] == c0["x"], f"the canvas did not zoom or pan {c0} -> {c1}")
            for _ in range(60):  # to the very end, then keep wheeling: still no zoom
                pa.mouse.wheel(0, 800)
            time.sleep(0.4)
            v3 = view_named(pa, "設計メモ.md")
            check(v3["st"] + v3["ch"] >= v3["sh"] - 2, f"scrolled to the end ({v3['st']:.0f}+{v3['ch']} of {v3['sh']})")
            pa.mouse.wheel(0, 800)
            time.sleep(0.3)
            check(abs(cam(pa)["k"] - c0["k"]) < 1e-6, "more wheel at the end of the page: still no canvas zoom")
            shot(pa, "02_md_scrolled_end")
            pa.keyboard.down("Control")
            pa.mouse.wheel(0, -300)
            time.sleep(0.3)
            pa.keyboard.up("Control")
            c2 = cam(pa)
            check(c2["k"] > c0["k"] * 1.2, f"Ctrl+wheel zooms the canvas (k {c0['k']:.2f} -> {c2['k']:.2f})")
            pa.keyboard.down("Control")
            pa.mouse.wheel(0, 300)
            time.sleep(0.3)
            pa.keyboard.up("Control")
            pa.evaluate("el => { el.scrollTop = 0; }", pa.query_selector(".dv-md"))

            step("MD: a drag inside the page selects text and does not move the node; a drag of the caption strip moves it")
            v = view_named(pa, "設計メモ.md")
            n0 = node_rect(pa, v["id"])
            pa.mouse.move(v["bx"] + 40, v["by"] + 40)
            pa.mouse.down()
            pa.mouse.move(v["bx"] + 260, v["by"] + 70, steps=8)
            pa.mouse.up()
            n1 = node_rect(pa, v["id"])
            sel = pa.evaluate("String(window.getSelection())")
            check(abs(n1["x"] - n0["x"]) < 1 and abs(n1["y"] - n0["y"]) < 1, "the node did not move")
            check(len(sel) > 5, f"text is selected {sel[:30]!r}")
            check(pa.evaluate("VT.app.sel.nodeIds().length") == 1, "the click selected the node")
            capx, capy = n0["x"] + n0["w"] / 2, n0["y"] + n0["h"] - 8
            pa.mouse.move(capx, capy)
            pa.mouse.down()
            pa.mouse.move(capx + 120, capy + 60, steps=8)
            pa.mouse.up()
            n2 = node_rect(pa, v["id"])
            check(abs(n2["x"] - n0["x"] - 120) < 3 and abs(n2["y"] - n0["y"] - 60) < 3, f"the caption strip drags the node ({n2['x'] - n0['x']:.0f},{n2['y'] - n0['y']:.0f})")
            ex, ey = n2["x"] + n2["w"] - 6, n2["y"] + n2["h"] * 0.3  # inside the 9 px ring, outside the 4 px line-start band
            pa.mouse.move(ex, ey)
            pa.mouse.down()
            pa.mouse.move(ex + 40, ey + 30, steps=5)
            pa.mouse.up()
            n3 = node_rect(pa, v["id"])
            check(abs(n3["x"] - n2["x"] - 42) < 4, f"the edge drags the node too ({n3['x'] - n2['x']:.0f})")

            step("MD: resize (corner handle) keeps the scroll position and the page; a double click inside the page selects a word, a double click on the caption takes the file out")
            pa.evaluate("el => { el.scrollTop = 400; }", pa.query_selector(".dv-md"))
            n3 = node_rect(pa, v["id"])
            hd = pa.evaluate("id => { const r = document.querySelector(`.node[data-node-id=\"${id}\"] .rz-se`).getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }", v["id"])
            pa.mouse.move(hd["x"], hd["y"])
            pa.mouse.down()
            pa.mouse.move(hd["x"] + 90, hd["y"] + 70, steps=6)
            pa.mouse.up()
            n4 = node_rect(pa, v["id"])
            check(n4["w"] > n3["w"] + 60 and n4["h"] > n3["h"] + 50, f"the document node is resizable {n3['w']:.0f}x{n3['h']:.0f} -> {n4['w']:.0f}x{n4['h']:.0f}")
            st = pa.evaluate("document.querySelector('.dv-md').scrollTop")
            check(300 < st < 500, f"the page kept its place while resizing, not reset to the top (scrollTop {st:.0f}; the browser's scroll anchoring follows the reflow)")
            v = view_named(pa, "設計メモ.md")
            pa.mouse.dblclick(v["bx"] + 60, v["by"] + 60)
            time.sleep(0.5)
            check(pa.evaluate("!document.getElementById('editor') || document.getElementById('editor').style.display === 'none'"), "a double click in the page opens no editor")
            with pa.expect_download(timeout=8000) as dl:
                pa.mouse.dblclick(n4["x"] + n4["w"] / 2, n4["y"] + n4["h"] - 8)
            check(dl.value.suggested_filename == "設計メモ.md", f"a double click on the caption takes the file out ({dl.value.suggested_filename})")
            click_empty(pa)
            shot(pa, "03_md_resized")

            # ---------------------------------------------------------------- HTML
            step("HTML: a styled .html is rendered as HTML (CSS, a data: image, a table) in a sandboxed iframe, with a scrollbar")
            pan(pa, -900, 0)
            drop_files(pa, 900, 480, [("styled.html", "text/html", good_html())])
            v = wait_view(pa, "styled.html")
            check(v["kind"] == "doc-html" and v["tag"] == "IFRAME", f"an iframe view {v['kind']} {v['tag']}")
            sb = pa.evaluate("document.querySelector('iframe.dv-frame').getAttribute('sandbox')")
            check(sb == "", f"sandbox attribute is empty (everything off): {sb!r}")
            doc = pa.evaluate("document.querySelector('iframe.dv-frame').getAttribute('srcdoc')")
            check("Content-Security-Policy" in doc and "default-src 'none'" in doc, "the document starts with a CSP meta")
            time.sleep(0.8)
            fh = frame_of(pa, "styled.html")
            fr = fh.content_frame()
            check(fr is not None, "the iframe has its own frame")
            fh_h1 = fr.evaluate("(() => { const h = document.querySelector('h1'); const s = getComputedStyle(h); const im = document.getElementById('pic'); return {text: h.textContent, color: s.color, bg: getComputedStyle(document.body).backgroundColor, imgOk: im.complete && im.naturalWidth > 0, scrollH: document.documentElement.scrollHeight, clientH: document.documentElement.clientHeight}; })()")
            check(fh_h1["text"] == "Styled HTML page" and fh_h1["color"] == "rgb(192, 57, 43)", f"CSS applies (h1 {fh_h1['color']})")
            check(fh_h1["bg"] == "rgb(255, 251, 230)", f"body background from the page's CSS {fh_h1['bg']}")
            check(fh_h1["imgOk"], "the data: image is loaded")
            check(fh_h1["scrollH"] > fh_h1["clientH"] + 200, f"the page is longer than the node ({fh_h1['scrollH']} > {fh_h1['clientH']}): the iframe has a scrollbar")
            shot(pa, "04_html_top")

            step("HTML: the wheel scrolls the page inside; Ctrl+wheel zooms the canvas (also right after a click inside the page)")
            c0 = cam(pa)
            pa.mouse.move(v["bx"] + v["bw"] / 2, v["by"] + v["bh"] / 2)
            for _ in range(5):
                pa.mouse.wheel(0, 300)
                time.sleep(0.05)
            time.sleep(0.4)
            top = fr.evaluate("document.documentElement.scrollTop")
            check(top > 400, f"the page scrolled inside the iframe (scrollTop {top})")
            check(abs(cam(pa)["k"] - c0["k"]) < 1e-6, "the canvas did not zoom")
            for _ in range(40):
                pa.mouse.wheel(0, 800)
            time.sleep(0.4)
            check(abs(cam(pa)["k"] - c0["k"]) < 1e-6, "wheel at the end of the iframe page: still no canvas zoom")
            shot(pa, "05_html_scrolled")
            pa.mouse.click(v["bx"] + v["bw"] / 2, v["by"] + 60)  # a click INSIDE the page: the frame takes the focus
            time.sleep(0.3)
            pa.keyboard.down("Control")
            time.sleep(0.2)
            pa.mouse.wheel(0, -300)
            time.sleep(0.4)
            pa.keyboard.up("Control")
            c1 = cam(pa)
            check(c1["k"] > c0["k"] * 1.2, f"Ctrl+wheel over the HTML page zooms the canvas (k {c0['k']:.2f} -> {c1['k']:.2f})")
            pa.keyboard.down("Control")
            pa.mouse.wheel(0, 300)
            time.sleep(0.3)
            pa.keyboard.up("Control")
            time.sleep(0.2)
            click_empty(pa)
            v = view_named(pa, "styled.html")
            n0 = node_rect(pa, v["id"])
            capx, capy = n0["x"] + n0["w"] / 2, n0["y"] + n0["h"] - 8
            pa.mouse.move(capx, capy)
            pa.mouse.down()
            pa.mouse.move(capx - 60, capy + 40, steps=6)
            pa.mouse.up()
            n1 = node_rect(pa, v["id"])
            check(abs(n1["x"] - n0["x"] + 60) < 3 and abs(n1["y"] - n0["y"] - 40) < 3, "the HTML node is moved by its caption strip")
            check("表示のみ" in (view_named(pa, "styled.html")["size"] or ""), f"the caption says it is display-only: {view_named(pa, 'styled.html')['size']!r}")
            shot(pa, "06_md_and_html")

            step("a zoomed canvas (k=0.5 and k=1.6): both viewers scroll by the wheel inside, are drawn right, and the caption strip still drags by the pointer distance")
            for nm, k in (("設計メモ.md", 0.5), ("styled.html", 0.5), ("設計メモ.md", 1.6), ("styled.html", 1.6)):
                v = view_named(pa, nm)
                center_on(pa, v["id"], k)
                time.sleep(0.4)
                v = view_named(pa, nm)
                shot(pa, f"09_zoom_{'md' if nm.endswith('md') else 'html'}_{k}")
                check(abs(v["bw"] - (v["w"] - 20 * k)) < 2 and abs(v["bh"] - (v["h"] - (9 + 36 + 2) * k)) < 2, f"{nm} @k={k}: page drawn {v['bw']:.0f}x{v['bh']:.0f} inside the node {v['w']:.0f}x{v['h']:.0f}")
                pa.mouse.move(v["bx"] + v["bw"] / 2, v["by"] + v["bh"] / 2)
                if nm.endswith("md"):
                    before = pa.evaluate("document.querySelector('.dv-md').scrollTop")
                    pa.mouse.wheel(0, 150)
                    time.sleep(0.3)
                    after = pa.evaluate("document.querySelector('.dv-md').scrollTop")
                else:
                    f2 = frame_of(pa, nm).content_frame()
                    f2.evaluate("document.documentElement.scrollTop = 0")
                    time.sleep(0.2)
                    before = f2.evaluate("document.documentElement.scrollTop")
                    pa.mouse.wheel(0, 150)
                    time.sleep(0.3)
                    after = f2.evaluate("document.documentElement.scrollTop")
                check(after > before + 20, f"{nm} @k={k}: the wheel scrolled the page inside ({before:.0f} -> {after:.0f})")
                check(abs(cam(pa)["k"] - k) < 1e-6, f"{nm} @k={k}: the canvas did not zoom")
                n0 = node_rect(pa, v["id"])
                cx, cy = n0["x"] + n0["w"] * 0.3, n0["y"] + n0["h"] - 8 * k  # off the middle: the bottom-centre dot starts a line
                pa.mouse.move(cx, cy)
                pa.mouse.down()
                pa.mouse.move(cx + 50, cy + 30, steps=5)
                pa.mouse.up()
                n1 = node_rect(pa, v["id"])
                check(abs(n1["x"] - n0["x"] - 50) < 3 and abs(n1["y"] - n0["y"] - 30) < 3, f"{nm} @k={k}: the caption strip drags the node by the pointer distance ({n1['x'] - n0['x']:.0f},{n1['y'] - n0['y']:.0f})")
                pa.evaluate("VT.app.camera.k = 1; VT.app.requestRender()")
            pa.evaluate("VT.app.camera.k = 1; VT.app.camera.x = 0; VT.app.camera.y = 0; VT.app.requestRender()")

            step("HTML that FITS the node: the wheel over it does not zoom either (a sandboxed frame never hands the wheel to the canvas); Ctrl+wheel does")
            pan(pa, -2400, 0)
            drop_files(pa, 900, 480, [("short.html", "text/html", "<!DOCTYPE html><html><body><h2>short page</h2><p>fits</p></body></html>".encode())])
            v = wait_view(pa, "short.html")
            time.sleep(0.8)
            c0 = cam(pa)
            pa.mouse.move(v["bx"] + v["bw"] / 2, v["by"] + v["bh"] / 2)
            pa.mouse.wheel(0, 300)
            time.sleep(0.3)
            check(abs(cam(pa)["k"] - c0["k"]) < 1e-6, "wheel over a short HTML page: the canvas does not zoom (rule: over an HTML page the wheel never zooms)")
            pa.keyboard.down("Control")
            pa.mouse.wheel(0, -300)
            time.sleep(0.3)
            pa.keyboard.up("Control")
            check(cam(pa)["k"] > c0["k"] * 1.2, "Ctrl+wheel over it zooms the canvas")
            pa.keyboard.down("Control")
            pa.mouse.wheel(0, 300)
            time.sleep(0.2)
            pa.keyboard.up("Control")
            sh_pe = pa.evaluate("""() => { const s = document.querySelector('.dv-shield'); window.dispatchEvent(new DragEvent('dragenter', {bubbles: true})); const a = getComputedStyle(s).pointerEvents;
                window.dispatchEvent(new DragEvent('drop', {bubbles: true})); return [a, getComputedStyle(s).pointerEvents]; }""")
            check(sh_pe == ["auto", "none"], f"while a drag is over the window the shield covers the HTML pages (so a dropped file reaches the canvas, not the frame), and goes away after the drop {sh_pe}")

            # ---------------------------------------------------------------- hostile HTML
            step("HOSTILE HTML: nothing runs, no request leaves, the parent page is untouched")
            Probe.hits.clear()
            pa.evaluate(f"fetch('http://127.0.0.1:{pport}/control', {{mode: 'no-cors'}}).catch(() => 0)")  # positive control: the probe CAN see a request from this browser
            time.sleep(0.5)
            check(Probe.hits == ["/control"], f"(control) the probe server does see a request when the page itself makes one {Probe.hits}")
            Probe.hits.clear()
            pan(pa, -800, 0)
            drop_files(pa, 900, 480, [("evil.html", "text/html", evil_html(pport))])
            v = wait_view(pa, "evil.html")
            time.sleep(2.5)
            fr = frame_of(pa, "evil.html").content_frame()
            txt = fr.evaluate("document.body.innerText") if fr else ""
            check("EVIL PAGE (visible text)" in txt, "the harmless text of the page is shown")
            check(fr.evaluate("window.__xss === undefined"), "no script ran inside the frame (its window.__xss unset)")
            check(pa.evaluate("window.__xss === undefined"), "the parent window.__xss is unset (top untouched)")
            doc = pa.evaluate("Array.from(document.querySelectorAll('iframe.dv-frame')).map(f => f.getAttribute('srcdoc')).find(s => s.includes('EVIL PAGE'))")
            low = doc.lower()
            bad = [w for w in ("<script", "onerror", "onload", "javascript:", "<iframe", "<object", "<embed", "<base", "<link", "http-equiv=\"refresh", "action=", "http://127.0.0.1", "<video", "<audio", "<foreignobject", "@import") if w in low]
            check(not bad, f"the srcdoc given to the iframe holds none of {bad or 'script / on* / refresh / external reference'}")
            check("content-security-policy" in low and "default-src 'none'" in low, "the CSP meta is there")
            sb = pa.evaluate("Array.from(document.querySelectorAll('iframe.dv-frame')).filter(f => f.getAttribute('srcdoc').includes('EVIL PAGE')).map(f => f.getAttribute('sandbox'))")
            check(sb == [""], f"sandbox is empty: {sb}")
            link = fr.evaluate("document.getElementById('evil-link') && document.getElementById('evil-link').getAttribute('href')")
            check(link is None, f"the external <a> lost its href ({link!r}); a click goes nowhere")
            fel = frame_of(pa, "evil.html")
            for css in ("#area-img", "#svg-a", "#svg-x", "#evil-link", "#js-link", "button"):
                check(click_in_frame(pa, fel, fr, css), f"real mouse click on {css} inside the hostile page")
                time.sleep(0.4)
            time.sleep(0.8)
            check(Probe.hits == [], f"the probe server saw NO request after real clicks on <area>, svg <a>, xlink:href, <a>, javascript: and a form button ({Probe.hits})")
            check(fr.evaluate("window.__xss === undefined"), "still nothing ran in the frame")
            check(pa.evaluate("window.__xss === undefined && typeof window.top.VT === 'object'"), "the app is intact")
            shot(pa, "07_hostile_html")
            # the same hostile page with the sanitizer OFF, EVERY vector kept (meta refresh, base, ...): the sandbox + the frame's CSP meta + the app page's
            # frame-src policy (index.html) alone must hold, also against real clicks on links (a sandbox="" frame may navigate ITSELF; frame-src stops that)
            step("HOSTILE HTML, sanitizer bypassed: sandbox + CSP (frame's and the app page's frame-src) alone run nothing, load nothing, follow no link")
            Probe.hits.clear()
            raw = evil_html(pport).decode()
            pa.evaluate(
                """(raw) => {
                    const mk = document.createElement('iframe'); mk.id = 'rawtest'; mk.setAttribute('sandbox', '');
                    mk.setAttribute('srcdoc', raw.replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="' + VT.DocView.CSP + '">'));
                    mk.style.cssText = 'position:fixed;left:100px;top:100px;width:500px;height:400px;z-index:9999;background:#fff';
                    document.body.appendChild(mk); }""", raw)
            time.sleep(2.5)
            rel = pa.query_selector("#rawtest")
            rfr = rel.content_frame()
            check(rfr is not None and "EVIL PAGE" in rfr.evaluate("document.body.innerText"), "(control) the unsanitized page really rendered in the bare sandbox")
            for css in ("#area-img", "#svg-a", "#svg-x", "#evil-link", "#js-link", "button"):
                click_in_frame(pa, rel, rfr, css)
                time.sleep(0.5)
            time.sleep(1.0)
            check(pa.evaluate("window.__xss === undefined"), "sandboxed + CSP only: parent untouched")
            check(Probe.hits == [], f"sandboxed + CSP only: the probe saw no request, also after real clicks on every link kind ({Probe.hits})")
            pa.evaluate("document.getElementById('rawtest').remove()")

            step("HOSTILE MD: <script>, raw <img onerror>, javascript: link are inert (checked above on the page itself); the md node text is plain")
            check(pa.evaluate("window.__xss === undefined"), "window.__xss still unset")

            # ---------------------------------------------------------------- links in an attached .md (decided 2026-12-11, B-13: 開く)
            step("MD links (B-13 決定: 開く): a click on an https link opens a NEW tab, a mailto: link is handed to a NEW window; the app page never navigates; the click selects the node")
            pan(pa, -800, 0)
            links_md = "# Links\n\n[web](https://example.invalid/md-link)\n\n[mail](mailto:someone@example.invalid)\n".encode("utf-8")
            drop_files(pa, 750, 400, [("links.md", "text/markdown", links_md)])
            wait_view(pa, "links.md")
            # window.open is recorded, not run: a real mailto: would start this PC's mail program
            pa.evaluate("() => { window.__opened = []; window.__realOpen = window.open; window.open = (u, t, f) => { window.__opened.push([String(u), t || '', f || '']); return null; }; }")
            page_url = pa.url
            lnid = pa.evaluate("""() => { const f = Array.from(document.querySelectorAll('#layer-nodes .att-face')).find(f => (f.querySelector('.att-name') || {}).textContent === 'links.md');
                return f.closest('.node').dataset.nodeId; }""")

            def md_link(i):
                return pa.evaluate("""([id, i]) => { const a = document.querySelectorAll(`.node[data-node-id="${id}"] .dv-md a`)[i]; const r = a.getClientRects()[0];
                    return {href: a.getAttribute('href'), x: r.left + r.width / 2, y: r.top + r.height / 2}; }""", [lnid, i])
            a0, a1 = md_link(0), md_link(1)
            check([a0["href"], a1["href"]] == ["https://example.invalid/md-link", "mailto:someone@example.invalid"], f"the .md has the https and the mailto link {[a0['href'], a1['href']]}")
            click_empty(pa)
            pa.mouse.click(a0["x"], a0["y"])
            time.sleep(0.6)
            op = pa.evaluate("window.__opened")
            check(op == [["https://example.invalid/md-link", "_blank", "noopener,noreferrer"]], f"https link: window.open(url, '_blank', 'noopener,noreferrer') {op}")
            check(pa.evaluate("id => VT.app.sel.nodeIds().includes(id)", lnid), "the same click selects the node")
            time.sleep(0.6)  # (not a double-click)
            pa.mouse.click(a1["x"], a1["y"])
            time.sleep(0.6)
            op = pa.evaluate("window.__opened")
            check(len(op) == 2 and op[1][0] == "mailto:someone@example.invalid" and op[1][1] == "_blank" and "noopener" in op[1][2],
                  f"mailto link: handed to a NEW window, never '_self' (this tab) {op}")
            check(pa.url == page_url and pa.evaluate("() => !!(window.VT && VT.app && window.__opened)"), f"the app page did not navigate ({pa.url})")
            pa.evaluate("() => { window.open = window.__realOpen; }")
            shot(pa, "07b_md_links")

            # ---------------------------------------------------------------- guest + big file
            step("a file over 2 MB is shown by its first 2 MB; a guest of an invitation sees the documents too")
            big = ("# BIGDOC\n\n" + "line of a big markdown file\n\n" * 90000).encode("utf-8")
            assert len(big) > 2 * 1024 * 1024
            pan(pa, -800, 0)
            drop_files(pa, 900, 480, [("big.md", "text/markdown", big)])
            vb = wait_view(pa, "big.md", 30000)
            check("2 MB" in (vb["size"] or ""), f"the caption says only the first 2 MB are shown: {vb['size']!r}")
            check(vb["sh"] > vb["ch"], "the big page scrolls")
            pa.click("#btn-share")
            pa.wait_for_selector("#share-dialog", state="visible")
            pa.click("#share-start")
            pa.wait_for_selector("#share-pane-on", state="visible")
            share_url = pa.input_value("#share-url")
            pa.click("#share-close-on")
            pb = browser.new_context(viewport=VIEW).new_page()
            watch_errors(pb, "Bob")
            pb.add_init_script("window.__xss = undefined;")
            join(pb, share_url, "Bob")
            vm = wait_view(pb, "設計メモ.md", 30000)
            vh = wait_view(pb, "styled.html", 30000)
            check("<h1>設計メモ VThink</h1>" in pb.evaluate("document.querySelector('.dv-md').innerHTML"), "Bob sees the rendered Markdown")
            time.sleep(0.8)
            fb = frame_of(pb, "styled.html").content_frame()
            check(fb.evaluate("getComputedStyle(document.querySelector('h1')).color") == "rgb(192, 57, 43)", "Bob sees the styled HTML")
            Probe.hits.clear()
            wait_view(pb, "evil.html", 30000)
            quiet(pb, 2000)
            check(Probe.hits == [] and pb.evaluate("window.__xss === undefined"), f"the guest's browser runs / loads nothing from the hostile page ({Probe.hits})")
            shot(pb, "08_guest")

            # (the bare-sandbox control page makes the browser log: blocked form, refused refresh; the positive control asks the probe for /control: 404)
            probe_control = f"[http://127.0.0.1:{pport}/control]"
            errs = [e for e in errors if "Content Security Policy" not in e and "Blocked script" not in e and "sandboxed" not in e and not e.endswith(probe_control)]
            check(not errs, f"no page errors: {errs}")
        finally:
            if browser:
                browser.close()
            host.stop()
    srv.shutdown()
    shutil.rmtree(tmp, ignore_errors=True)
    print("\nALL STEPS PASSED")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(run())
    except AssertionError as e:
        print("\nFAILED:", e, flush=True)
        sys.exit(1)
