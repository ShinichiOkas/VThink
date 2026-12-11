"""Slice: an attached SVG is shown as a thumbnail of the ORIGINAL file (not an icon, not a bare file row).

Why: draw.io / Figma / Illustrator SVGs are big (> 256 KB), draw their text in <foreignObject> HTML, use <switch>, <style>
classes, embedded <image> data URLs. The strict icon sanitizer (256 KB, no foreignObject / image) rejected them and they ended
up as a file row without a picture. Now a file node's thumbnail is the original bytes shown through <image> (= <img>: static
mode, nothing runs, nothing external loads); the strict sanitizer is only for icon nodes ("アイコンにする").

Real browser, the real file chooser / drag&drop / Ctrl+V, Alice + Bob + a guest (second listener):
  - a synthetic draw.io-like SVG (> 256 KB, foreignObject text, switch, <style> class, <image> data URL) shows its picture
    (pixels of the picture's colours are counted inside the card), for Alice, Bob and the guest, and after a reload
  - a viewBox-only SVG (no width/height) keeps its proportion; a dropped SVG and a pasted SVG source are cards too
  - an EVIL SVG (script, onload, external <image>/<use>/css url/@import, javascript: link, foreignObject with iframe / img /
    form / link ...) runs nothing and loads nothing (a probe server counts requests, window.__xss stays unset), and its blob is
    still served as a download (octet-stream + attachment + nosniff), also when opened directly
  - a broken SVG and an SVG over 20 MB are the plain one-line file (the 20 MB one is never read back)
  - right-click 'アイコンにする' on a small plain SVG turns the node into an icon (link kept, one Ctrl+Z back to the file); a
    draw.io-like SVG is refused with a toast and stays a file; a .txt file has no such item

Run: .venv\\Scripts\\python tests/e2e/s7_svg_thumb.py   (free port + temp data dir; never starts Office)
Screenshots (synthetic files only) go to tests/e2e/out/s7_svg_*.png.
"""
import base64
import http.server
import shutil
import socket
import sys
import tempfile
import threading
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

from host import Host, console_text, join, reload
from lib import quiet
from stage1_smoke import OUT, check, step
from stage3_attachments import drop_files, paste, png
from stage3_groups import box, click_empty, wait_js
from ux_menu_groups import choose, item, rclick

SHEET = "svgthumb"
VIEW = {"width": 1600, "height": 1000}
errors = []


def shot(page, name):
    p = OUT / f"s7_svg_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {console_text(m)}") if m.type == "error" else None)


# ---- a probe server: any request that reaches it means an external reference was followed ----
class Probe(http.server.BaseHTTPRequestHandler):
    hits = []

    def do_GET(self):
        Probe.hits.append(self.path)
        self.send_response(404)
        self.end_headers()

    do_POST = do_GET

    def log_message(self, *a):
        pass


def start_probe():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), Probe)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, port


# ------------------------------------------------------------------ synthetic SVGs (nothing real, safe to publish)
RED, GREEN, YELLOW, BLUE = (224, 38, 45), (18, 163, 75), (245, 208, 0), (40, 80, 220)
BLUE_PNG = base64.b64encode(png(40, 40, lambda x, y: BLUE)).decode()


def drawio_like(extra_bytes=300_000):
    """Like draw.io's export: big, <style> class, <switch>+<foreignObject> HTML text, <image> data URL, style attributes."""
    filler = "".join(f'<rect x="{i % 900}" y="{(i // 900) % 500}" width="1" height="1" fill="#ffffff" stroke="none" pointer-events="none"/>' for i in range(extra_bytes // 80))
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" width="901px" height="501px" viewBox="-0.5 -0.5 901 501" content="&lt;mxfile host=&quot;app.diagrams.net&quot;&gt;&lt;/mxfile&gt;" style="background-color: rgb(255, 255, 255);">
<defs><style type="text/css">.pt {{ fill: rgb({GREEN[0]},{GREEN[1]},{GREEN[2]}); stroke: #000; }} .big {{ font: bold 20px sans-serif; }}</style></defs>
<g>
<rect x="20" y="20" width="400" height="200" fill="rgb({RED[0]}, {RED[1]}, {RED[2]})" stroke="rgb(0, 0, 0)" pointer-events="all"/>
<rect class="pt" x="460" y="20" width="400" height="200" pointer-events="all"/>
<g transform="translate(-0.5 -0.5)"><switch><foreignObject pointer-events="none" width="100%" height="100%" requiredFeatures="http://www.w3.org/TR/SVG11/feature#Extensibility" style="overflow: visible; text-align: left;"><div xmlns="http://www.w3.org/1999/xhtml" style="display: flex; align-items: unsafe center; justify-content: unsafe center; width: 398px; height: 1px; padding-top: 360px; margin-left: 261px;"><div data-drawio-colors="color: rgb(0, 0, 0); " style="box-sizing: border-box; font-size: 0px; text-align: center;"><div style="display: inline-block; font-size: 40px; font-family: Helvetica; color: rgb(0, 0, 0); line-height: 1.2; pointer-events: all; background-color: rgb({YELLOW[0]}, {YELLOW[1]}, {YELLOW[2]}); white-space: normal; word-wrap: normal; padding: 30px 150px;">draw.io text</div></div></div></foreignObject><text x="460" y="364" fill="rgb(0, 0, 0)" font-family="Helvetica" font-size="12px" text-anchor="middle">Text is not SVG - cannot display</text></switch></g>
<image x="20.5" y="260.5" width="200" height="200" xlink:href="data:image/png;base64,{BLUE_PNG}" preserveAspectRatio="none"/>
{filler}
</g>
<switch><g requiredFeatures="http://www.w3.org/TR/SVG11/feature#Extensibility"/><a transform="translate(0,-5)" xlink:href="https://www.drawio.com/doc/faq/svg-export-text-problems" target="_blank"><text text-anchor="middle" font-size="10px" x="50%" y="100%">Text is not SVG - cannot display</text></a></switch>
</svg>
""".encode("utf-8")


# no width / height, viewBox only, 4:1
VIEWBOX_ONLY = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><rect width="400" height="100" fill="rgb({RED[0]},{RED[1]},{RED[2]})"/><circle cx="350" cy="50" r="40" fill="rgb({GREEN[0]},{GREEN[1]},{GREEN[2]})"/></svg>'.encode()
PASTED = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="rgb({GREEN[0]},{GREEN[1]},{GREEN[2]})"/></svg>'
SMALL_PLAIN = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect x="2" y="2" width="45" height="46" fill="rgb({BLUE[0]},{BLUE[1]},{BLUE[2]})"/><circle cx="75" cy="25" r="22" fill="rgb({YELLOW[0]},{YELLOW[1]},{YELLOW[2]})"/></svg>'.encode()
BROKEN = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="red"'


def evil(port):
    p = f"http://127.0.0.1:{port}"
    return f"""<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 400 200" onload="window.__xss='onload-root'">
<defs><style>@import url({p}/imported.css); .x {{ fill: url({p}/css-fill); background: url({p}/css-bg); }}</style></defs>
<script>window.__xss = 'script'; new Image().src = '{p}/from-script';</script>
<script xlink:href="{p}/ext.js"></script>
<rect x="10" y="10" width="180" height="180" fill="rgb({GREEN[0]},{GREEN[1]},{GREEN[2]})" onclick="window.__xss='click'" onmouseover="window.__xss='over'"/>
<rect class="x" x="200" y="10" width="190" height="90" style="fill: url({p}/style-fill)"/>
<image href="{p}/image-href" x="200" y="100" width="90" height="90"/>
<image xlink:href="{p}/image-xlink" x="300" y="100" width="90" height="90"/>
<use href="{p}/use.svg#a"/><use xlink:href="{p}/use2.svg#a"/>
<a xlink:href="javascript:window.__xss='a-href'"><rect x="150" y="150" width="40" height="40" fill="rgb({RED[0]},{RED[1]},{RED[2]})"/></a>
<animate attributeName="href" values="javascript:window.__xss='anim'" dur="1s" repeatCount="indefinite"/>
<foreignObject x="0" y="0" width="400" height="200">
<body xmlns="http://www.w3.org/1999/xhtml" onload="window.__xss='fo-body'">
<iframe src="{p}/iframe"></iframe><img src="{p}/img" onerror="window.__xss='img-err'"/>
<link rel="stylesheet" href="{p}/link.css"/><video src="{p}/video" autoplay="autoplay"></video><audio src="{p}/audio" autoplay="autoplay"></audio>
<form action="{p}/form" method="post"><input name="q" autofocus="autofocus" onfocus="window.__xss='focus'"/><button type="submit">go</button></form>
<script>window.__xss = 'fo-script';</script><object data="{p}/object"></object><embed src="{p}/embed"/>
<div style="background: url({p}/div-bg); width: 50px; height: 50px">x</div>
<a href="{p}/anchor" target="_top">link</a>
</body></foreignObject>
</svg>""".encode()


def huge_svg(nbytes):
    head = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><!--'
    tail = b'--><rect width="10" height="10" fill="#369"/></svg>'
    return head + b"x" * (nbytes - len(head) - len(tail)) + tail


# ------------------------------------------------------------------ helpers
def file_nodes(page):
    return page.evaluate(
        """() => Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'file' || n.type === 'icon').map(n => {
            const c = VT.app.model.doc.contents[n.contentId] || {}; return {id: n.id, type: n.type, name: c.name || c.text, w: n.w, h: n.h, hash: c.hash || null, icon: c.icon || null}; })""")


def by_name(page, name):
    r = [n for n in file_nodes(page) if n["name"] == name]
    return r[0] if r else None


def wait_node(page, name, timeout=15000):
    page.wait_for_function("nm => Object.values(VT.app.model.doc.nodes).some(n => (VT.app.model.doc.contents[n.contentId] || {}).name === nm)", arg=name, timeout=timeout)
    return by_name(page, name)


def face(page, nid):
    return page.evaluate(
        """id => { const g = document.querySelector(`.node[data-node-id="${id}"]`); if (!g) return null;
            const f = g.querySelector('.att-face'); if (!f) return null; const im = f.querySelector('.att-thumb-img');
            return {thumb: f.getAttribute('data-thumb'), img: !!im, loaded: im ? im.getAttribute('data-loaded') === '1' : false, err: im ? im.getAttribute('data-error') === '1' : false,
                    href: im ? im.getAttribute('href') : null}; }""", nid)


def wait_thumb(page, nid, state="ok", timeout=15000):
    page.wait_for_function(
        """([id, st]) => { const f = document.querySelector(`.node[data-node-id="${id}"] .att-face`); if (!f || f.getAttribute('data-thumb') !== st) return false;
            if (st !== 'ok') return true; const im = f.querySelector('.att-thumb-img'); return !!im && im.getAttribute('data-loaded') === '1'; }""",
        arg=[nid, state], timeout=timeout)


def count_colors(helper, png_bytes, colors, tol=18):
    """Count pixels near each colour in a PNG (decoded by a throw-away page's canvas)."""
    helper.set_content(f'<img id="i" src="data:image/png;base64,{base64.b64encode(png_bytes).decode()}">')
    helper.wait_for_function("document.getElementById('i').complete && document.getElementById('i').naturalWidth > 0")
    return helper.evaluate(
        """([cols, tol]) => { const im = document.getElementById('i'), c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
            const x = c.getContext('2d'); x.drawImage(im, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; const out = cols.map(() => 0);
            for (let i = 0; i < d.length; i += 4) cols.forEach((k, j) => { if (Math.abs(d[i] - k[0]) <= tol && Math.abs(d[i + 1] - k[1]) <= tol && Math.abs(d[i + 2] - k[2]) <= tol) out[j]++; });
            return out; }""", [[list(c) for c in colors], tol])


def card_colors(page, helper, nid, colors):
    """Screenshot the card of node nid and count the picture's colours inside it."""
    b = box(page, nid)
    png_bytes = page.screenshot(clip={"x": b["x"], "y": b["y"], "width": b["w"], "height": b["h"]})
    return count_colors(helper, png_bytes, colors)


def move(page, nid, x, y):
    """Put node nid (its top-left) at world (x, y): the file chooser places every file at the centre of the view, they would overlap."""
    page.evaluate("([id, x, y]) => VT.app.model.apply({type: 'updateNode', id: id, patch: {x: x, y: y}})", [nid, x, y])
    page.wait_for_timeout(150)


def attach_via_chooser(page, path):
    with page.expect_file_chooser() as fc:
        page.click("#btn-attach")
    fc.value.set_files(str(path))


def run():
    tmp = Path(tempfile.mkdtemp(prefix="vthink-svg-"))
    files = tmp / "files"
    files.mkdir()
    (files / "draw.io 風 システム図.svg").write_bytes(drawio_like())
    (files / "evil.svg").write_bytes(evil(0))  # rewritten below with the probe port
    (files / "memo.txt").write_text("hello\nworld\n", encoding="utf-8")
    host = Host(tmp / "data", extra_args=["--share-bind", "127.0.0.1", "--share-test"]).start()
    probe, pport = start_probe()
    (files / "evil.svg").write_bytes(evil(pport))
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport=VIEW, accept_downloads=True)
            cb = browser.new_context(viewport=VIEW)
            ch = browser.new_context(viewport={"width": 400, "height": 300})
            helper = ch.new_page()
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            requests, dialogs = [], []
            for p in (pa, pb):
                p.on("request", lambda r: requests.append(r.url))
                p.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
            join(pa, url, "Alice")
            join(pb, url, "Bob")
            pb.wait_for_function("document.querySelectorAll('#people .chip').length === 2")
            pa.evaluate("p => { new Image().src = 'http://127.0.0.1:' + p + '/selftest'; }", pport)
            time.sleep(0.5)
            check(Probe.hits == ["/selftest"], f"the probe sees a request that leaves the page (so 'no hit' below means something): {Probe.hits}")
            Probe.hits.clear()
            requests.clear()

            # ------------------------------------------------ the draw.io-like SVG, attached with the real file chooser
            step("Alice attaches a draw.io-like SVG (> 256 KB, foreignObject text, switch, <style> class, <image> data URL) with the file chooser")
            dio = files / "draw.io 風 システム図.svg"
            check(dio.stat().st_size > 256 * 1024, f"the file is bigger than the old icon sanitizer's 256 KB ({dio.stat().st_size} bytes)")
            attach_via_chooser(pa, dio)
            dn = wait_node(pa, dio.name)
            move(pa, dn["id"], 120, 120)
            check(dn["type"] == "file", f"it is a FILE node (original kept), not an icon: {dn['type']}")
            check((dn["w"], dn["h"]) == (220, 170), f"it is created card-sized 220x170: {dn['w']}x{dn['h']}")
            wait_thumb(pa, dn["id"])
            f = face(pa, dn["id"])
            check(f["thumb"] == "ok" and f["img"] and f["loaded"] and not f["err"] and f["href"].startswith("blob:"), f"the card shows a picture of the original (blob: URL): {f['thumb']} {str(f['href'])[:40]}")
            time.sleep(0.4)
            cols = card_colors(pa, helper, dn["id"], [RED, GREEN, YELLOW, BLUE])
            check(all(c > 40 for c in cols), f"all four picture colours are really drawn in the card (red, green via <style> class, yellow = foreignObject HTML box, blue = <image> data URL): {cols}")
            shot(pa, "01_drawio_card")

            step("Bob and (below) the guest see the same picture; the blob is still a download, never inline")
            wait_js(pb, "n => Object.values(VT.app.model.doc.nodes).some(x => (VT.app.model.doc.contents[x.contentId] || {}).name === n)", dio.name)
            wait_thumb(pb, dn["id"])
            time.sleep(0.4)
            colsb = card_colors(pb, helper, dn["id"], [RED, GREEN, YELLOW, BLUE])
            check(all(c > 40 for c in colsb), f"Bob: the picture's colours {colsb}")
            hdr = pa.evaluate("""async h => { const r = await fetch('/blob/' + h + '?sheet=' + VT.app.sheet); return {type: r.headers.get('content-type'), disp: r.headers.get('content-disposition'), nosniff: r.headers.get('x-content-type-options'), n: (await r.arrayBuffer()).byteLength}; }""", dn["hash"])
            check(hdr["type"] == "application/octet-stream" and "attachment" in (hdr["disp"] or "") and hdr["nosniff"] == "nosniff" and hdr["n"] == dio.stat().st_size,
                  f"served untouched as a download: {hdr}")

            # ------------------------------------------------ the guest (second listener, whitelisted paths)
            step("Alice starts sharing; a guest (Carol) opens the link and sees the thumbnail too")
            pa.click("#btn-share")
            pa.wait_for_selector("#share-dialog", state="visible")
            pa.click("#share-start")
            pa.wait_for_selector("#share-pane-on", state="visible")
            share_url = pa.input_value("#share-url")
            pa.click("#share-close-on")
            cc = browser.new_context(viewport=VIEW)
            pc = cc.new_page()
            watch_errors(pc, "Carol")
            pc.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
            pc.on("request", lambda r: requests.append(r.url))
            join(pc, share_url, "Carol")
            check(pc.locator("#guest-badge").is_visible(), "Carol is a guest")
            wait_js(pc, "n => Object.values(VT.app.model.doc.nodes).some(x => (VT.app.model.doc.contents[x.contentId] || {}).name === n)", dio.name)
            wait_thumb(pc, dn["id"])
            time.sleep(0.4)
            colsc = card_colors(pc, helper, dn["id"], [RED, GREEN, YELLOW, BLUE])
            check(all(c > 40 for c in colsc), f"Carol (guest): the picture's colours {colsc}")
            shot(pc, "02_guest")

            # ------------------------------------------------ viewBox-only, dropped, pasted
            step("a viewBox-only SVG (no width/height) dropped on the canvas: a card, proportion 4:1 kept; a pasted SVG source: a card too")
            drop_files(pa, 1100, 300, [("横長.svg", "image/svg+xml", VIEWBOX_ONLY)])
            vn = wait_node(pa, "横長.svg")
            wait_thumb(pa, vn["id"])
            ratio = pa.evaluate("id => { const n = VT.app.model.node(id), e = VT.Thumbs.get(VT.app.model.doc.contents[n.contentId]); return e.w / e.h; }", vn["id"])
            check(abs(ratio - 4.0) < 0.2, f"natural proportion 4:1 is known to the card ({ratio:.2f})")
            vc = card_colors(pa, helper, vn["id"], [RED, GREEN])
            check(all(c > 40 for c in vc), f"red bar and green circle are drawn {vc}")
            # the picture fits the card with its proportion (an <image> with preserveAspectRatio meet): its shown box is 4:1
            sh = pa.evaluate("id => { const im = document.querySelector(`.node[data-node-id=\"${id}\"] .att-thumb-img`); return [+im.getAttribute('width'), +im.getAttribute('height'), im.getAttribute('preserveAspectRatio')]; }", vn["id"])
            check(sh[2] == "xMidYMid meet", f"fitted with meet (never stretched): {sh}")
            pa.mouse.move(300, 850)
            pa.mouse.move(310, 860)
            paste(pa, text=PASTED)
            pn = wait_node(pa, "pasted.svg")
            check(pn["type"] == "file", "a pasted SVG source is an attached file (not a text box, not an icon)")
            wait_thumb(pa, pn["id"])
            check(card_colors(pa, helper, pn["id"], [GREEN])[0] > 200, "the pasted SVG is drawn")
            shot(pa, "03_viewbox_pasted")

            # ------------------------------------------------ evil
            step("Alice attaches an EVIL SVG (script, onload, external image/use/css/@import, javascript: link, foreignObject iframe/img/form/link/video ...)")
            Probe.hits.clear()
            attach_via_chooser(pa, files / "evil.svg")
            en = wait_node(pa, "evil.svg")
            move(pa, en["id"], 420, 120)
            wait_thumb(pa, en["id"])
            wait_thumb(pb, en["id"])
            wait_thumb(pc, en["id"])
            time.sleep(2.5)
            eb = box(pa, en["id"])
            pa.mouse.move(eb["x"] + 20, eb["y"] + 20, steps=4)
            pa.mouse.click(eb["x"] + 20, eb["y"] + 20)
            pa.mouse.move(eb["x"] + 60, eb["y"] + 40, steps=4)
            time.sleep(0.6)
            for p, who in ((pa, "Alice"), (pb, "Bob"), (pc, "Carol")):
                check(p.evaluate("window.__xss === undefined"), f"{who}: nothing ran (window.__xss = {p.evaluate('String(window.__xss)')})")
                check(p.evaluate("document.querySelectorAll('#canvas script, #canvas foreignObject, #canvas iframe, #canvas form, #canvas video').length") == 0, f"{who}: no script / foreignObject / iframe / form / video entered the page")
            check(not Probe.hits, f"the probe server got NO request ({Probe.hits})")
            check(not [r for r in requests if f":{pport}" in r], "no browser request went to an external URL")
            check(not dialogs, f"no alert / dialog ({dialogs})")
            gr = card_colors(pa, helper, en["id"], [GREEN])[0]
            check(gr > 40, f"the harmless green square of the evil file is drawn ({gr})")
            shot(pa, "04_evil_card")

            step("opening the evil blob's URL directly does not run it either (download, not a page)")
            nav = ca.new_page()
            nav.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
            got_download = False
            try:
                with nav.expect_download(timeout=8000) as dl:
                    try:
                        nav.goto(f"{host.base}/blob/{en['hash']}?sheet={SHEET}")
                    except Exception:
                        pass  # "Download is starting"
                got_download = dl.value is not None
            except Exception as e:
                got_download = False
                print("  (no download event:", str(e)[:100], ")")
            time.sleep(0.8)
            check(got_download, "the browser downloads it (Content-Disposition: attachment)")
            check(nav.evaluate("window.__xss === undefined"), "the blank page it was opened in ran nothing")
            nav.close()
            check(not Probe.hits, f"still no request to the probe ({Probe.hits})")

            # ------------------------------------------------ fallbacks
            step("a broken SVG and an SVG over 20 MB are the plain one-line file; the big one is never read back")
            (files / "broken.svg").write_bytes(BROKEN)
            attach_via_chooser(pa, files / "broken.svg")
            bn = wait_node(pa, "broken.svg")
            move(pa, bn["id"], 700, 120)
            check((bn["w"], bn["h"]) == (bn["w"], 52) and bn["h"] == 52, f"broken: the one-line file row ({bn['w']}x{bn['h']})")
            fb = face(pa, bn["id"])
            check(fb["thumb"] is None and not fb["img"], f"broken: no thumbnail card {fb}")
            big = files / "huge.svg"
            big.write_bytes(huge_svg(20 * 1024 * 1024 + 4096))
            requests.clear()
            attach_via_chooser(pa, big)
            hn = wait_node(pa, "huge.svg", timeout=60000)
            move(pa, hn["id"], 960, 120)
            check(hn["h"] == 52, f"> 20 MB: the one-line file row ({hn['w']}x{hn['h']})")
            fh = face(pa, hn["id"])
            check(fh["thumb"] is None and not fh["img"], f"> 20 MB: no thumbnail {fh}")
            quiet(pa, 1000)  # a time.sleep would deliver no request event to the listener
            check(not [r for r in requests if hn["hash"] in r and "/blob/" in r], "the > 20 MB file was never fetched back for a picture")
            shot(pa, "05_fallback_rows")

            # ------------------------------------------------ アイコンにする
            step("right-click 'アイコンにする' on a small plain SVG: the node becomes an icon, its link stays; Ctrl+Z gives the file back")
            drop_files(pa, 260, 460, [("小さい.svg", "image/svg+xml", SMALL_PLAIN)])
            sn = wait_node(pa, "小さい.svg")
            wait_thumb(pa, sn["id"])
            pa.evaluate("""id => { const cid = VT.newId('c'), nid = VT.newId('n');
                VT.app.model.apply({type: 'addNode', content: {id: cid, text: 'link target'}, node: {id: nid, type: 'text', parentId: 'root', contentId: cid, x: 520, y: 480, w: 120, h: 40}});
                VT.app.model.apply({type: 'addEdge', edge: {id: 'e-icon', from: {nodeId: id, anchor: 'auto'}, to: {nodeId: nid, anchor: 'auto'}, label: '', dir: 'forward'}}); }""", sn["id"])
            click_empty(pa)
            sb = box(pa, sn["id"])
            rclick(pa, sb["cx"], sb["cy"])
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check(any("アイコンにする" in l for l in labels), f"the file node's menu has アイコンにする {labels}")
            choose(pa, "to-icon")
            wait_js(pa, "id => VT.app.model.node(id).type === 'icon'", sn["id"])
            ic = by_name(pa, "小さい")
            check(ic and ic["id"] == sn["id"] and ic["icon"] and ic["icon"].startswith("b:"), f"same node, now an icon with a sanitized blob: {ic}")
            check(pa.evaluate("!!VT.app.model.doc.edges['e-icon']"), "the line on it is still there")
            pa.wait_for_function("id => { const a = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art`); return a && a.querySelectorAll('rect,circle').length === 2; }", arg=sn["id"])
            wait_js(pb, "id => VT.app.model.node(id) && VT.app.model.node(id).type === 'icon'", sn["id"])
            shot(pa, "06_to_icon")
            pa.keyboard.press("Control+z")
            wait_js(pa, "id => VT.app.model.node(id).type === 'file'", sn["id"])
            wait_thumb(pa, sn["id"])
            check(pa.evaluate("!!VT.app.model.doc.edges['e-icon']"), "Ctrl+Z: back to the file node, line intact, thumbnail drawn again")

            step("the draw.io-like SVG cannot be sanitized: the menu item refuses with a toast and the node stays a file; a .txt has no such item")
            click_empty(pa)
            db = box(pa, dn["id"])
            rclick(pa, db["cx"], db["cy"])
            choose(pa, "to-icon")
            pa.wait_for_function("Array.from(document.querySelectorAll('.toast')).some(t => t.textContent.includes('取り込めませんでした'))", timeout=8000)
            check(pa.evaluate("id => VT.app.model.node(id).type", dn["id"]) == "file", "it stays a file node (and a picture)")
            attach_via_chooser(pa, files / "memo.txt")
            tn = wait_node(pa, "memo.txt")
            move(pa, tn["id"], 700, 330)
            click_empty(pa)
            tb = box(pa, tn["id"])
            rclick(pa, tb["cx"], tb["cy"])
            check(item(pa, "to-icon").count() == 0 and item(pa, "download").count() == 1, "the .txt file's menu has no アイコンにする")
            pa.keyboard.press("Escape")

            # ------------------------------------------------ reload
            step("after a reload the thumbnails are still drawn")
            reload(pa)
            wait_thumb(pa, dn["id"])
            wait_thumb(pa, vn["id"])
            time.sleep(0.4)
            check(all(c > 40 for c in card_colors(pa, helper, dn["id"], [RED, GREEN, YELLOW, BLUE])), "the draw.io-like SVG is drawn again after the reload")
            shot(pa, "07_after_reload")

            step("no browser errors, nothing ever reached the probe")
            probe_selftest = f"[http://127.0.0.1:{pport}/selftest]"  # the positive control asks the probe on purpose: 404
            real = [e for e in errors if not e.endswith(probe_selftest)]
            check(not real, f"no console errors / page errors: {real[:5]}")
            check(not Probe.hits, "probe server: 0 requests")
            print("\nALL OK", flush=True)
        finally:
            if browser:
                browser.close()
            probe.shutdown()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except Exception as e:
        import traceback; traceback.print_exc()
        print("FAILED:", e, flush=True)
        sys.exit(1)
