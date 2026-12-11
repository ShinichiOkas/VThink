"""S7 E2E: link nodes - a pasted URL becomes a card (title, domain, a picture of the page), a click opens the page in a new tab.
(web/js/linknode.js, server/linkthumb.js)

Real browser, REAL keys (Ctrl+V with the clipboard), real clicks, the host PC's REAL Microsoft Edge makes the pictures.
The pages are served by a small test server on 127.0.0.1 (a coloured page; no Internet is used - except the optional example.com
step, VT_LINK_EXAMPLE=1, which opens https://example.com/ ONCE as the default-settings end-to-end run).

  - Ctrl+V of ONE http(s) URL -> a link node (domain + page title from <title> / og:title, Shift_JIS decoded); other text, several lines,
    javascript: / data: / file: / "url + words" stay ordinary text boxes
  - click (no drag) on the domain row opens a NEW TAB (popup event); Ctrl+click anywhere on the card opens; a plain click on the picture / a drag does not;
    right-click menu: リンクを開く / URL をコピー / サムネイルを更新; double-click edits the title
  - a javascript: / data: URL written into the content by someone (a guest can) is never opened
  - a URL inside the text of a box opens with Ctrl+click only; links of a rendered Markdown page (doc node) open with a click; javascript: is never a link
  - the picture: private (loopback) addresses are NOT fetched by default (the test server sees ZERO requests), with the host switch on the page
    is opened by the host's Edge and the PNG shows the page (colour checked); 更新 makes a new picture
  - the host switches: off = no request at all (domain only); the settings file keeps the Office thumbnail key too
  - a guest of an invitation: never gets a private address fetched and does not see the picture made of a private page
  - SSRF: the policy table (isPublicIp), the title fetch and the filtering proxy are exercised directly (loopback / link-local / metadata / RFC1918 /
    CGNAT / IPv6 forms / file: / credentials): nothing reaches the test server
  - no browser on this PC (VTHINK_LINK_BROWSER=nonexistent): title only, domain card
  - no browser process or profile folder of ours is left behind

Run: .venv\\Scripts\\python tests/e2e/s7_linknode.py        Screenshots: tests/e2e/out/s7_linknode_*.png
"""
import glob
import http.server
import json
import re
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout

from host import Host, join, ROOT, NODE, restart_noise
from stage1_smoke import OUT, check, step
from stage3_groups import watch_errors, errors
from ux_menu_groups import choose, rclick

SHEET = "links"
VIEW = {"width": 1500, "height": 950}


def shot(page, name):
    p = OUT / f"s7_linknode_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


# ---------------------------------------------------------------------------------------------------- the pages we link to
class Site(http.server.BaseHTTPRequestHandler):
    hits = []
    color = "#1fa35c"

    def do_GET(self):
        Site.hits.append(self.path)
        path = self.path.split("?")[0]
        if path == "/page":
            body = ('<html><head><title>VThink Link Probe</title></head><body style="margin:0;background:%s">'
                    '<h1 style="font:bold 120px sans-serif;color:#fff;padding:40px">LINK PROBE</h1></body></html>' % Site.color).encode()
            ctype = "text/html; charset=utf-8"
        elif path == "/og":
            body = ('<html><head><title>plain title</title><meta property="og:title" content="OG Title &amp; more"></head><body style="background:#c0392b"></body></html>').encode()
            ctype = "text/html; charset=utf-8"
        elif path == "/sjis":
            body = ('<html><head><meta charset="shift_jis"><title>日本語のタイトル</title></head><body style="background:#2c6fbb"><h1 style="color:#fff">sjis</h1></body></html>').encode("shift_jis")
            ctype = "text/html"
        else:
            body = b"<html><head><title>other</title></head><body style='background:#8e44ad'></body></html>"
            ctype = "text/html"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


def start_site():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), Site)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, port


def real_hits(prefixes=("/page", "/og", "/sjis", "/other", "/")):
    return [h for h in Site.hits]


# ---------------------------------------------------------------------------------------------------- helpers
def paste_text(page, text, x=500, y=420):
    page.mouse.move(x, y)  # the paste lands where the pointer last was
    page.evaluate("t => navigator.clipboard.writeText(t)", text)
    page.keyboard.press("Control+V")


def nodes_of(page, kind=None):
    return page.evaluate(
        """(kind) => Object.values(VT.app.model.doc.nodes).filter(n => !kind || n.type === kind).map(n => {
            const c = VT.app.model.doc.contents[n.contentId] || {};
            return {id: n.id, type: n.type, x: n.x, y: n.y, w: n.w, h: n.h, text: c.text, url: c.url, tv: c.tv}; })""", kind)


def link_by_url(page, url):
    for n in nodes_of(page, "link"):
        if n["url"] == url:
            return n
    return None


def wait_link(page, url, timeout=8000):
    page.wait_for_function("u => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'link' && (VT.app.model.doc.contents[n.contentId] || {}).url === u)", arg=url, timeout=timeout)
    return link_by_url(page, url)


def face(page, nid):
    return page.evaluate(
        """(id) => { const g = document.querySelector('.node[data-node-id="' + id + '"]'); if (!g) return null;
            const f = g.querySelector('.link-face'); const r = g.querySelector('.box').getBoundingClientRect();
            const row = g.querySelector('.link-open'); const rr = row ? row.getBoundingClientRect() : null;
            const im = g.querySelector('.link-thumb-img'); const ir = im ? im.getBoundingClientRect() : null;
            const t = g.querySelector('.link-title'), h = g.querySelector('.link-host');
            return {state: f ? f.getAttribute('data-link-state') : null, title: t ? t.textContent : null, host: h ? h.textContent : null,
                    box: {x: r.x, y: r.y, w: r.width, h: r.height}, row: rr ? {x: rr.x, y: rr.y, w: rr.width, h: rr.height} : null,
                    img: im ? {href: im.getAttribute('href'), loaded: im.getAttribute('data-loaded'), err: im.getAttribute('data-error'), x: ir.x, y: ir.y, w: ir.width, h: ir.height} : null}; }""", nid)


def wait_face(page, nid, pred_js, timeout=40000):
    page.wait_for_function("([id, pred]) => { const g = document.querySelector('.node[data-node-id=\"' + id + '\"]'); if (!g) return false; const f = g.querySelector('.link-face'); return !!f && (new Function('f', 'g', 'return ' + pred))(f, g); }", arg=[nid, pred_js], timeout=timeout)


def clear_nodes(page):
    page.evaluate("() => { VT.app.model.apply({type: 'clear'}); VT.app.requestRender(); }")


def popups(ctx):
    box = []
    ctx.on("page", lambda p: box.append(p))
    return box


def pump_pages(ctx, ms):
    """Wait up to ms while Playwright delivers its events. A popup reaches the sync API's "page" listeners only
    while a Playwright call is running; time.sleep() delivers nothing, so a late tab would show up in a LATER step."""
    try:
        ctx.wait_for_event("page", timeout=ms)
    except PWTimeout:
        pass


def no_stale_tab(ctx, what):
    pump_pages(ctx, 50)
    urls = [p.url for p in ctx.pages[1:]]
    check(not urls, f"{what}: no tab left over from an earlier step ({urls})")


def open_check(ctx, page, fn, url_start, what, timeout=6000, settle=700):
    no_stale_tab(ctx, what)
    box = []
    h = lambda p: box.append(p)
    ctx.on("page", h)
    try:
        with ctx.expect_page(timeout=timeout) as pi:
            fn()
        np = pi.value
        try:
            np.wait_for_load_state("domcontentloaded", timeout=10000)
        except Exception:
            pass
        pump_pages(ctx, settle)  # a second tab from the same click shows up here, not in the next step
    finally:
        ctx.remove_listener("page", h)
    urls = [p.url for p in box]
    for p in box:
        p.close()
    check(len(box) == 1, f"{what}: exactly one new tab ({urls})")
    check(np.url.startswith(url_start), f"{what}: a NEW tab opened on {np.url}")


def no_popup(ctx, fn, what, wait=1.5):
    no_stale_tab(ctx, what)
    box = []
    h = lambda p: box.append(p)
    ctx.on("page", h)
    try:
        fn()
        pump_pages(ctx, int(wait * 1000))  # returns at the first tab, if any
    finally:
        ctx.remove_listener("page", h)
    urls = [p.url for p in box]
    for p in box:
        p.close()
    check(not box, f"{what}: no tab opened ({urls})")


def png_color(page, href):
    """Dominant colour (r, g, b) of the picture at href, averaged over a block in the middle-left of the page picture."""
    return page.evaluate(
        """async (href) => { const b = await (await fetch(href)).blob(); const bm = await createImageBitmap(b);
            const c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height; const x = c.getContext('2d'); x.drawImage(bm, 0, 0);
            const d = x.getImageData(Math.floor(bm.width * 0.7), Math.floor(bm.height * 0.7), 20, 20).data; let r = 0, g = 0, bl = 0, n = d.length / 4;
            for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; bl += d[i + 2]; }
            return {w: bm.width, h: bm.height, rgb: [Math.round(r / n), Math.round(g / n), Math.round(bl / n)]}; }""", href)


def post_json(base, path, obj, headers=None, timeout=20):
    req = urllib.request.Request(base + path, data=json.dumps(obj).encode(), method="POST", headers=dict({"Content-Type": "application/json", "X-VThink": "1"}, **(headers or {})))
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"{}")
        except Exception:
            return e.code, {}


def get_status(url, headers=None):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers or {}), timeout=10) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, b""


def node_eval(script):
    out = subprocess.run([str(NODE), "-e", script], cwd=str(ROOT), capture_output=True, encoding="utf-8", timeout=60)
    if out.returncode != 0:
        raise AssertionError("node failed: " + out.stderr[-500:])
    return out.stdout.strip()


def wait_profiles_removed(base, timeout=120):
    """The host removes the browser's throw-away profile folder in the background, after the picture is saved. Wait for that before the
    host is stopped (a hard kill: nobody would remove a folder still held at that moment). -> the number still there (0 = all removed)."""
    deadline = time.time() + timeout
    while True:
        try:
            st, body = get_status(base + "/api/linkthumbs")
            n = json.loads(body).get("profileDirs") if st == 200 else None
        except OSError:  # a slow answer on a loaded PC: ask again
            n = None
        if n == 0 or time.time() > deadline:
            return n
        time.sleep(0.5)


# The hosts of this test get their own temp folder (TEMP/TMP below): the browser profiles they make are found there, and a
# browser of ours is one whose command line names that folder. Other runs on the machine (another e2e, the real VThink) use
# the same "vthink-link-" names in the real %TEMP%; they are not ours and must not count.
LINK_TMP = None


def browsers_left():
    q = ("$t = $env:VT_LINK_TMP; Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($t) "
         "-and $_.CommandLine -like '*vthink-link-*' -and $_.ProcessId -ne $PID } | ForEach-Object { $_.ProcessId }")
    env = dict(os.environ, VT_LINK_TMP=LINK_TMP)
    out = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", q], capture_output=True, encoding="mbcs", errors="replace", env=env).stdout or ""
    return [int(x) for x in out.split() if x.isdigit()]


def profile_dirs():
    return glob.glob(os.path.join(LINK_TMP, "vthink-link-*"))


# ---------------------------------------------------------------------------------------------------- the run
def run():
    os.environ.setdefault("VTHINK_LINK_TIMEOUT_MS", "70000")  # a loaded PC starts a fresh Edge profile slowly
    global LINK_TMP
    tmp = tempfile.mkdtemp(prefix="vthink-s7l-")
    LINK_TMP = os.path.join(tmp, "ostmp")
    os.makedirs(LINK_TMP)
    os.environ["TEMP"] = os.environ["TMP"] = LINK_TMP  # the hosts started below (and their browsers) use it as os.tmpdir()
    srv, sport = start_site()
    SITE = f"http://127.0.0.1:{sport}"
    before_dirs = set(profile_dirs())
    host = Host(Path(tmp) / "h1", extra_args=["--share-bind", "127.0.0.1"]).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ctx_a = browser.new_context(viewport=VIEW, permissions=["clipboard-read", "clipboard-write"])
            pa = ctx_a.new_page()
            watch_errors(pa, "Alice")
            pa.add_init_script("window.__x = undefined;")
            join(pa, url, "Alice")
            pa.wait_for_function("VT.LinkNode && VT.LinkNode.caps.hostPage === true && VT.LinkNode.caps.detected === true", timeout=15000)
            check(pa.evaluate("VT.LinkNode.caps.browser") is True, "the host found a browser for the link pictures")
            print("  link caps:", pa.evaluate("VT.LinkNode.caps"), flush=True)

            # ------------------------------------------------------------------------ Ctrl+V of a URL
            step("Ctrl+V of ONE URL makes a link node (private address, default settings: the card shows the domain and the host fetches NOTHING)")
            u1 = f"{SITE}/page"
            paste_text(pa, "  " + u1 + "  \n")
            n1 = wait_link(pa, u1)
            check(n1["type"] == "link", "a node of kind 'link' was made")
            wait_face(pa, n1["id"], "f.getAttribute('data-link-state') === 'none'", 8000)
            f1 = face(pa, n1["id"])
            check(f1["host"] == f"127.0.0.1:{sport}" and f1["row"], f"the card shows the domain row: {f1['host']}")
            time.sleep(1.5)
            check(len(Site.hits) == 0, f"private address: the test server saw ZERO requests ({Site.hits})")
            shot(pa, "01_domain_only")

            step("not a link: javascript: / data: / file: / URL + words / several URLs / plain text stay ordinary text boxes")
            for i, t in enumerate(["javascript:alert(1)", "data:text/html,<b>x</b>", "file:///C:/Windows/win.ini", f"see {u1} please", f"{u1}\n{u1}x", "hello world", "https://", "ftp://example.com/a"]):
                before = len(nodes_of(pa))
                paste_text(pa, t, 300 + i * 20, 200 + i * 40)
                time.sleep(0.25)
                ns = nodes_of(pa)
                check(len(ns) == before + 1 and ns[-1]["type"] != "link" or len(ns) == before + 1 and all(n["type"] != "link" or n["url"] == u1 for n in ns), f"{t!r}: no link node")
            check(len([n for n in nodes_of(pa, "link")]) == 1, "still exactly one link node")
            clear_nodes(pa)

            # ------------------------------------------------------------------------ host switch: private addresses
            step("host switch 社内アドレスも: on -> the host's Edge opens the page, the card gets title + picture")
            rclick(pa, 1200, 800)
            choose(pa, "view", "link-private")
            pa.wait_for_function("VT.LinkNode.caps.private === true")
            paste_text(pa, u1, 560, 400)
            n1 = wait_link(pa, u1)
            wait_face(pa, n1["id"], "f.getAttribute('data-link-state') === 'ok+thumb'", 150000)
            wait_face(pa, n1["id"], "!!g.querySelector('.link-thumb-img[data-loaded=\"1\"]')", 15000)
            f1 = face(pa, n1["id"])
            wait_face(pa, n1["id"], "g.querySelector('.link-title').textContent === 'VThink Link Probe'", 10000)
            n1 = link_by_url(pa, u1)
            check(face(pa, n1["id"])["title"] == "VThink Link Probe", "the page <title> is the card title on the host's page")
            check(n1["text"] == "", f"...but the title of a page on a private address is not written into the drawing (decided: not in the JSON): {n1['text']!r}")
            col = png_color(pa, f1["img"]["href"])
            print("  picture:", col, flush=True)
            check(col["w"] == 640 and col["h"] == 400 and col["rgb"][1] > 130 and col["rgb"][0] < 80, f"the PNG (640x400) shows the green page {col}")
            check(len(Site.hits) >= 1, f"the test server was visited by the host's Edge: {Site.hits[:4]}")
            check(n1["tv"], "the creator wrote the picture version into the node (tv)")
            time.sleep(0.5)
            shot(pa, "02_thumbnail")
            pa.evaluate("VT.app.camera.k = 1; VT.app.camera.x = 0; VT.app.camera.y = 0; VT.app.requestRender()")

            step("another title source: og:title wins over <title>; Shift_JIS is decoded")
            for path, want in (("/og", "OG Title & more"), ("/sjis", "日本語のタイトル")):
                u = SITE + path
                paste_text(pa, u, 900 if path == "/og" else 1150, 300)
                nu = wait_link(pa, u)
                wait_face(pa, nu["id"], "g.querySelector('.link-title').textContent === " + json.dumps(want), 150000)
                check(True, f"{path}: title {want!r}")

            # ------------------------------------------------------------------------ opening
            step("click opens a NEW tab: the domain row / the open icon; Ctrl+click anywhere on the card; a plain click on the picture or a drag does not")
            n1 = link_by_url(pa, u1)
            f1 = face(pa, n1["id"])
            row = f1["row"]
            open_check(ctx_a, pa, lambda: pa.mouse.click(row["x"] + 30, row["y"] + row["h"] / 2), u1, "click on the domain row")
            open_check(ctx_a, pa, lambda: pa.mouse.click(row["x"] + row["w"] - 10, row["y"] + row["h"] / 2), u1, "click on the open icon")
            bx = f1["box"]
            no_popup(ctx_a, lambda: pa.mouse.click(bx["x"] + bx["w"] / 2, bx["y"] + 40), "plain click on the picture (it only selects)")
            check(pa.evaluate("id => VT.app.sel.has('node', id)", n1["id"]), "the plain click on the picture selected the card")
            pa.keyboard.down("Control")
            open_check(ctx_a, pa, lambda: pa.mouse.click(bx["x"] + bx["w"] / 2, bx["y"] + 40), u1, "Ctrl+click on the picture")
            pa.keyboard.up("Control")

            def drag():
                pa.mouse.move(row["x"] + 30, row["y"] + row["h"] / 2)
                pa.mouse.down(); pa.mouse.move(row["x"] + 80, row["y"] + 80, steps=6); pa.mouse.up()
            n_before = link_by_url(pa, u1)
            no_popup(ctx_a, drag, "dragging the card by its domain row")
            n_after = link_by_url(pa, u1)
            check(abs(n_after["x"] - n_before["x"]) > 20 or abs(n_after["y"] - n_before["y"]) > 20, "the drag moved the card")
            f1 = face(pa, n1["id"]); row = f1["row"]; bx = f1["box"]

            step("right-click menu: リンクを開く / URL をコピー / サムネイルを更新; the card's items are there")
            rclick(pa, bx["x"] + bx["w"] / 2, bx["y"] + 40)
            for k in ("link-open", "link-copy", "link-refresh"):
                check(pa.locator(f'.ctx-item[data-key="{k}"]').count() == 1, f"menu item {k}")
            open_check(ctx_a, pa, lambda: pa.locator('.ctx-item[data-key="link-open"]').click(), u1, "メニュー リンクを開く")
            rclick(pa, bx["x"] + bx["w"] / 2, bx["y"] + 40)
            pa.locator('.ctx-item[data-key="link-copy"]').click()
            time.sleep(0.4)
            check(pa.evaluate("navigator.clipboard.readText()") == u1, "URL をコピー puts the URL on the clipboard")
            step("サムネイルを更新: the page changed colour -> a NEW picture, everybody's tv moves")
            old_tv = link_by_url(pa, u1)["tv"]
            Site.color = "#e67e22"
            time.sleep(1.1)
            rclick(pa, bx["x"] + bx["w"] / 2, bx["y"] + 40)
            pa.locator('.ctx-item[data-key="link-refresh"]').click()
            pa.wait_for_function("([u, tv]) => Object.values(VT.app.model.doc.nodes).some(n => (VT.app.model.doc.contents[n.contentId] || {}).url === u && (VT.app.model.doc.contents[n.contentId] || {}).tv !== tv && (VT.app.model.doc.contents[n.contentId] || {}).tv)", arg=[u1, old_tv], timeout=180000)
            wait_face(pa, n1["id"], "!!g.querySelector('.link-thumb-img[data-loaded=\"1\"]')", 20000)
            time.sleep(0.5)
            f1 = face(pa, n1["id"])
            col = png_color(pa, f1["img"]["href"])
            check(col["rgb"][0] > 180 and col["rgb"][2] < 90, f"the new picture shows the orange page {col}")
            Site.color = "#1fa35c"
            shot(pa, "03_after_refresh")

            step("double-click edits the title (it stays; the picture stays)")
            f1 = face(pa, n1["id"]); bx = f1["box"]
            pa.mouse.dblclick(bx["x"] + 60, bx["y"] + bx["h"] - 36)
            time.sleep(0.3)
            pa.keyboard.press("Control+A")
            pa.keyboard.type("My own title")
            pa.keyboard.press("Enter")
            time.sleep(0.3)
            check(link_by_url(pa, u1)["text"] == "My own title", "the title was edited by hand")
            check(face(pa, n1["id"])["title"] == "My own title", "...and the card shows it")
            f2 = face(pa, n1["id"])
            check(abs(f2["box"]["w"] - f1["box"]["w"]) < 1 and abs(f2["box"]["h"] - f1["box"]["h"]) < 1, "the card kept its size")

            step("resize with a corner handle (a link node is resizable); the picture follows")
            pa.mouse.click(bx["x"] + bx["w"] / 2, bx["y"] + 30)
            time.sleep(0.2)
            hd = pa.locator('.node[data-node-id="%s"] .rz-se' % n1["id"]).first.bounding_box()
            check(hd is not None, "the selected card shows its corner handle")
            pa.mouse.move(hd["x"] + hd["width"] / 2, hd["y"] + hd["height"] / 2)
            pa.mouse.down(); pa.mouse.move(hd["x"] + 90, hd["y"] + 60, steps=5); pa.mouse.up()
            time.sleep(0.3)
            check(face(pa, n1["id"])["box"]["w"] > f2["box"]["w"] + 40, "the card became wider")
            shot(pa, "04_resized")

            # ------------------------------------------------------------------------ never open an unsafe URL
            step("a javascript: / data: URL written into a link node (a guest can do that) is never opened and never fetched")
            hits0 = len(Site.hits)
            cid = pa.evaluate("""() => { const cid = VT.newId('c'), nid = VT.newId('n');
                VT.app.model.apply({type: 'addNode', content: {id: cid, text: 'evil', url: 'javascript:window.__x=1', tv: ''}, node: {id: nid, type: 'link', parentId: 'root', contentId: cid, x: 700, y: 560, w: 240, h: 190}});
                const cid2 = VT.newId('c'), nid2 = VT.newId('n');
                VT.app.model.apply({type: 'addNode', content: {id: cid2, text: 'evil2', url: 'data:text/html,<script>window.__x=2</script>', tv: ''}, node: {id: nid2, type: 'link', parentId: 'root', contentId: cid2, x: 980, y: 560, w: 240, h: 190}});
                VT.app.requestRender(); return [nid, nid2]; }""")
            time.sleep(0.5)
            for nid in cid:
                fb = face(pa, nid)
                check(fb["row"] is not None, "the evil card is drawn")
                no_popup(ctx_a, lambda: pa.mouse.click(fb["row"]["x"] + 20, fb["row"]["y"] + 10), "click on an evil card's row")
                pa.keyboard.down("Control")
                no_popup(ctx_a, lambda: pa.mouse.click(fb["box"]["x"] + 100, fb["box"]["y"] + 30), "Ctrl+click on an evil card")
                pa.keyboard.up("Control")
            check(pa.evaluate("window.__x") is None, "window.__x stayed undefined (nothing ran)")
            check(pa.evaluate("VT.LinkNode.open('javascript:alert(1)')") is False and pa.evaluate("VT.LinkNode.safeUrl('data:text/html,x')") is False, "VT.LinkNode.open / safeUrl refuse non-http(s)")
            check(len(Site.hits) == hits0, "nothing was fetched for them")

            # ------------------------------------------------------------------------ URLs inside text
            step("a URL inside the text of a box opens with Ctrl+click only; a plain click only selects")
            clear_nodes(pa)
            paste_text(pa, f"see {u1} please", 700, 300)
            pa.wait_for_function("Object.values(VT.app.model.doc.nodes).some(n => n.type === 'text')")
            tn = [n for n in nodes_of(pa) if n["type"] == "text"][0]
            pos = pa.evaluate(
                """(id) => { const g = document.querySelector('.node[data-node-id="' + id + '"]'); const lab = g.querySelector('text.label'); const t = lab.textContent;
                    const i = t.indexOf('http') + 8; const p = lab.getStartPositionOfChar(i); const e = lab.getEndPositionOfChar(i); const m = lab.getScreenCTM();
                    const pt = lab.ownerSVGElement.createSVGPoint(); pt.x = (p.x + e.x) / 2; pt.y = p.y - 5; const q = pt.matrixTransform(m);
                    const ws = lab.getStartPositionOfChar(1), we = lab.getEndPositionOfChar(1);
                    const pt2 = lab.ownerSVGElement.createSVGPoint(); pt2.x = (ws.x + we.x) / 2; pt2.y = ws.y - 5; const q2 = pt2.matrixTransform(m);
                    const pc = lab.ownerSVGElement.createSVGPoint(); pc.x = pt2.x; pc.y = pt2.y;
                    return {x: q.x, y: q.y, hx: q2.x, hy: q2.y, hchar: lab.getCharNumAtPosition(pc), url0: t.indexOf('http')}; }""", tn["id"])
            # the "words around the URL" point is the middle of the 'e' of "see" (it once was 28 px left of URL char 8: still ON the URL)
            check(0 <= pos["hchar"] < pos["url0"], f"the words point is on the word 'see' (char {pos['hchar']}, the URL starts at {pos['url0']})")
            no_popup(ctx_a, lambda: pa.mouse.click(pos["x"], pos["y"]), "plain click on a URL in a box")
            pa.keyboard.down("Control")
            open_check(ctx_a, pa, lambda: pa.mouse.click(pos["x"], pos["y"]), u1, "Ctrl+click on the URL inside the text")
            pa.keyboard.up("Control")
            pa.keyboard.down("Control")
            no_popup(ctx_a, lambda: pa.mouse.click(pos["hx"], pos["hy"]), "Ctrl+click on the words around the URL")
            pa.keyboard.up("Control")
            clear_nodes(pa)

            step("a rendered Markdown page (doc): [text](url) and a bare URL are links that open; javascript: is no link")
            md = f"# Links\n\n[Open the probe]({u1}) and also {SITE}/og then [bad](javascript:window.__x=3) done\n\n[mail](mailto:a@b.example)"
            pa.evaluate("""(md) => { const cid = VT.newId('c'), nid = VT.newId('n');
                VT.app.model.apply({type: 'addNode', content: {id: cid, text: md}, node: {id: nid, type: 'doc', parentId: 'root', contentId: cid, x: 300, y: 300, w: 420, h: 220}}); VT.app.requestRender(); }""", md)
            time.sleep(0.5)
            hrefs = pa.evaluate("Array.from(document.querySelectorAll('.md-doc a')).map(a => [a.getAttribute('href'), a.getAttribute('rel'), a.getAttribute('target')])")
            print("  doc anchors:", hrefs, flush=True)
            check([h[0] for h in hrefs] == [u1, SITE + "/og", "mailto:a@b.example"], "links: the [text](url), the bare URL (auto-link) and mailto; javascript: is not a link")
            check(all("noopener" in (h[1] or "") and h[2] == "_blank" for h in hrefs), "every link has rel=noopener noreferrer, target=_blank")
            apos = pa.evaluate("""() => { const a = document.querySelector('.md-doc a'); const r = a.getClientRects()[0]; return {x: r.left + r.width / 2, y: r.top + r.height / 2}; }""")
            open_check(ctx_a, pa, lambda: pa.mouse.click(apos["x"], apos["y"]), u1, "click on a Markdown link")
            apos2 = pa.evaluate("""() => { const a = document.querySelectorAll('.md-doc a')[1]; const r = a.getClientRects()[0]; return {x: r.left + r.width / 2, y: r.top + r.height / 2}; }""")
            open_check(ctx_a, pa, lambda: pa.mouse.click(apos2["x"], apos2["y"]), SITE + "/og", "click on a bare URL in Markdown")
            check(pa.evaluate("window.__x") is None, "the javascript: link ran nothing")
            shot(pa, "05_markdown")
            clear_nodes(pa)

            # ------------------------------------------------------------------------ a second person, a guest
            step("Bob (same host) sees the card + picture; a guest of an invitation never gets a PRIVATE address fetched and does not see its picture")
            paste_text(pa, u1, 600, 300)
            n1 = wait_link(pa, u1)
            wait_face(pa, n1["id"], "f.getAttribute('data-link-state') === 'ok+thumb'", 20000)
            pb = browser.new_context(viewport=VIEW).new_page()
            watch_errors(pb, "Bob")
            join(pb, url, "Bob")
            wait_link(pb, u1)
            wait_face(pb, n1["id"], "!!g.querySelector('.link-thumb-img[data-loaded=\"1\"]')", 20000)
            check(True, "Bob sees the picture")
            pa.click("#btn-share")
            pa.wait_for_selector("#share-dialog", state="visible")
            pa.click("#share-start")
            pa.wait_for_selector("#share-pane-on", state="visible")
            share_url = pa.input_value("#share-url")
            pa.click("#share-close-on")
            pg = browser.new_context(viewport=VIEW, permissions=["clipboard-read", "clipboard-write"]).new_page()
            watch_errors(pg, "Gina")
            join(pg, share_url, "Gina")
            wait_link(pg, u1)
            hash_ = pa.evaluate("VT.LinkNode.cache[%s].hash" % json.dumps(u1))
            wait_face(pg, n1["id"], "f.getAttribute('data-link-state').indexOf('none') === 0", 20000)
            gf = face(pg, n1["id"])
            check(gf["img"] is None and gf["state"].startswith("none"), f"the guest sees the domain card, not the picture of the private page ({gf['state']})")
            check(gf["title"] != "VThink Link Probe" and link_by_url(pg, u1)["text"] == "", f"...nor its title ({gf['title']!r})")
            from urllib.parse import urlparse
            sp = urlparse(share_url).port
            gst = pg.evaluate("async ([h, sheet]) => (await fetch('/linkthumb/' + h + '.png?sheet=' + sheet)).status", [hash_, SHEET])
            ast, _ = get_status(f"{host.base}/linkthumb/{hash_}.png?sheet={SHEET}")
            check(gst == 404 and ast == 200, f"the picture of a private page: guest {gst}, host page {ast}")
            hits0 = len(Site.hits)
            u2 = SITE + "/guest-asked"
            paste_text(pg, u2, 500, 600)
            wait_link(pg, u2)
            wait_face(pg, link_by_url(pg, u2)["id"], "f.getAttribute('data-link-state') === 'none'", 15000)
            time.sleep(1)
            check(len(Site.hits) == hits0, f"a guest pasting a private URL: nothing was fetched, not even by the HOST's page showing the guest's card (new: {Site.hits[hits0:]})")
            wait_face(pa, link_by_url(pa, u2)["id"], "f.getAttribute('data-link-state') === 'none'", 15000)
            st, j = post_json(host.base, "/api/link", {"url": SITE + "/not-own", "sheet": SHEET})
            check(j.get("state") == "none" and j.get("why") == "private" and len(Site.hits) == hits0, f"even with the host switch ON, a host page request that is not its own paste is refused ({j})")
            gp = pg.evaluate("async () => (await fetch('/api/linkthumbs')).status + ' ' + (await fetch('/api/linkthumbs', {method: 'POST', headers: {'X-VThink': '1'}, body: '{\"enabled\":false}'})).status")
            check(gp == "404 404", f"the settings API does not exist on the invitation listener ({gp})")
            check(pg.evaluate("VT.LinkNode.menuItems().length") == 0, "a guest's 表示 menu has no host switch")
            st, _ = get_status(f"http://127.0.0.1:{sp}/api/link", {"X-VThink": "1"})
            check(st in (403, 405), f"without the invitation cookie the share listener refuses /api/link ({st})")
            shot(pg, "06_guest")

            # ------------------------------------------------------------------------ SSRF, API level (the host page; private OFF)
            step("SSRF at the API: loopback / metadata / RFC1918 / CGNAT / IPv6 / decimal / hex / file: / credentials: nothing is fetched, nothing reaches the test server")
            pa.evaluate("VT.LinkNode.caps.private")
            st, j = post_json(host.base, "/api/linkthumbs", {"private": False})
            check(st == 200 and j["private"] is False, "private switched off again")
            hits0 = len(Site.hits)
            bad = [f"{SITE}/page", f"http://localhost:{sport}/page", f"http://[::1]:{sport}/page", f"http://127.1:{sport}/page", "http://2130706433/", "http://0x7f.0.0.1/",
                   "http://0.0.0.0/", "http://169.254.169.254/latest/meta-data/", "http://10.1.2.3/", "http://192.168.0.10/", "http://172.20.0.1/", "http://100.64.0.1/",
                   "http://[fe80::1]/", "http://[fd00::1]/", "http://[::ffff:127.0.0.1]/", "http://[::ffff:7f00:1]/",
                   "file:///C:/Windows/win.ini", "ftp://example.com/", "javascript:alert(1)", "http://user:pw@example.com/", "not a url", ""]
            for b in bad:
                st, j = post_json(host.base, "/api/link", {"url": b, "sheet": SHEET})
                check(j.get("state") == "none", f"{b!r} -> {j}")
            time.sleep(1)
            check(len(Site.hits) == hits0, "the test server still saw nothing")
            st, j = post_json(host.base, "/api/link", {"url": f"{SITE}/page", "sheet": SHEET}, headers={"X-VThink": "0"})
            check(st == 403, "POST without the header is refused")
            st, _ = get_status(f"{host.base}/api/link")
            check(st == 405, "GET /api/link does not start anything")
            st, _ = get_status(f"{host.base}/linkthumb/{'0' * 64}.png?sheet={SHEET}")
            check(st == 404, "an unknown picture is 404")
            st, _ = get_status(f"{host.base}/linkthumb/..%2f..%2fsettings.json?sheet={SHEET}")
            check(st in (400, 404), f"a path trick on /linkthumb is refused ({st})")

            # ------------------------------------------------------------------------ settings off
            step("host switch off: no request at all; the card is domain-only; the settings file keeps both keys")
            pa.evaluate("VT.app.model.apply({type: 'clear'})")
            rclick(pa, 1200, 800)
            choose(pa, "view", "link-thumbs")
            pa.wait_for_function("VT.LinkNode.caps.enabled === false")
            post_json(host.base, "/api/thumbs", {"enabled": False})
            post_json(host.base, "/api/linkthumbs", {"private": True})
            hits0 = len(Site.hits)
            u3 = SITE + "/off-now"
            paste_text(pa, u3, 500, 400)
            n3 = wait_link(pa, u3)
            wait_face(pa, n3["id"], "f.getAttribute('data-link-state') === 'none'", 10000)
            time.sleep(1.2)
            check(len(Site.hits) == hits0, "switched off: no request was made (not even the title)")
            check(face(pa, n3["id"])["host"] == f"127.0.0.1:{sport}", "the card shows the domain")
            st, j = post_json(host.base, "/api/link", {"url": u3, "sheet": SHEET})
            check(j == {"state": "none", "why": "off"}, f"API answer when off: {j}")
            sj = json.loads((Path(tmp) / "h1" / "settings.json").read_text())
            check(sj.get("linkThumbs") is False and sj.get("linkPrivate") is True and sj.get("thumbsEnabled") is False, f"settings.json keeps the Office key and the link keys: {sj}")
            post_json(host.base, "/api/linkthumbs", {"enabled": True})
            shot(pa, "07_off")
            pa.close()
            t_rm = time.time()
            left_dirs = wait_profiles_removed(host.base)
            check(left_dirs == 0, f"the host removed every browser profile folder it made ({left_dirs} left after {time.time() - t_rm:.1f} s)")
        finally:
            if browser:
                browser.close()
            host.stop()

    # ---------------------------------------------------------------------------------------------- policy + proxy, directly
    step("policy table (isPublicIp) and the filtering proxy exercised directly")
    table = node_eval("""const {isPublicIp}=require('./server/linkthumb');
      const t=['8.8.8.8','1.1.1.1','93.184.216.34','2606:4700:10::6814:179a','127.0.0.1','127.8.8.8','10.0.0.1','172.16.0.1','172.31.255.255','172.32.0.1','192.168.1.1','169.254.169.254','100.64.0.1','100.127.255.255','100.128.0.1','0.0.0.0','224.0.0.1','255.255.255.255','::','::1','::ffff:127.0.0.1','::ffff:8.8.8.8','::ffff:7f00:1','fe80::1','fd12:3456::1','fc00::1','ff02::1','64:ff9b::7f00:1','2002:7f00:1::','2001:db8::1','198.18.0.1','203.0.113.5'];
      console.log(JSON.stringify(t.map(x=>[x,isPublicIp(x)])));""")
    want_public = {"8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:10::6814:179a", "172.32.0.1", "100.128.0.1", "::ffff:8.8.8.8"}
    got = {a: b for a, b in json.loads(table)}
    wrong = [a for a, b in got.items() if b != (a in want_public)]
    check(not wrong, f"isPublicIp: {len(got)} addresses classified as expected (wrong: {wrong})")

    hits0 = len(Site.hits)
    out = node_eval("""const l=require('./server/linkthumb');
      (async()=>{
        const r={};
        const px=await l._startProxy(false);
        const raw=(port,data)=>new Promise(ok=>{const s=require('net').connect(port,'127.0.0.1',()=>s.write(data));let b='';s.on('data',d=>b+=d);s.on('close',()=>ok(b.split('\\r\\n')[0]));s.on('error',()=>ok('err'));setTimeout(()=>{s.destroy();ok(b.split('\\r\\n')[0]||'timeout')},5000);});
        r.connect=await raw(px.port,'CONNECT 127.0.0.1:%d HTTP/1.1\\r\\nHost: 127.0.0.1:%d\\r\\n\\r\\n');
        r.connect_meta=await raw(px.port,'CONNECT 169.254.169.254:80 HTTP/1.1\\r\\nHost: x\\r\\n\\r\\n');
        r.get=await raw(px.port,'GET http://127.0.0.1:%d/page HTTP/1.1\\r\\nHost: 127.0.0.1:%d\\r\\nConnection: close\\r\\n\\r\\n');
        r.get_localhost=await raw(px.port,'GET http://localhost:%d/page HTTP/1.1\\r\\nHost: localhost\\r\\nConnection: close\\r\\n\\r\\n');
        r.blocked=px.stats.blocked; px.close();
        const py=await l._startProxy(true);
        r.allowed=await raw(py.port,'GET http://127.0.0.1:%d/page HTTP/1.1\\r\\nHost: 127.0.0.1:%d\\r\\nConnection: close\\r\\n\\r\\n');
        py.close();
        const f1=await l._fetchHead(new URL('http://127.0.0.1:%d/page'),false);
        const f2=await l._fetchHead(new URL('http://127.0.0.1:%d/page'),true);
        r.fetch_off=f1; r.fetch_on={ok:f2.ok,title:f2.title};
        console.log(JSON.stringify(r)); process.exit(0);
      })();""".replace("%d", str(sport)))
    res = json.loads(out)
    print("  proxy / fetch:", res, flush=True)
    check(res["connect"].startswith("HTTP/1.1 403") and res["connect_meta"].startswith("HTTP/1.1 403") and res["get"].startswith("HTTP/1.1 403") and res["get_localhost"].startswith("HTTP/1.1 403"),
          "the proxy (private off) refuses CONNECT / GET to loopback, localhost and the metadata address")
    check(res["blocked"] == 4, "...and counted them as policy trips")
    check(len(Site.hits) == hits0 + 2 and res["allowed"].startswith("HTTP/1.1 200"), f"with private on the same request passes ({res['allowed']}); the only hits were that GET and the title fetch ({Site.hits[hits0:]})")
    check(res["fetch_off"] == {"ok": False, "why": "private"} and res["fetch_on"] == {"ok": True, "title": "VThink Link Probe"}, "the title fetch: refused when private is off; reads the title when on")

    # ---------------------------------------------------------------------------------------------- no browser on this PC
    step("no browser on this PC: the title still comes, the card has no picture, nothing is left behind")
    os.environ["VTHINK_LINK_BROWSER"] = str(Path(tmp) / "no-such-browser.exe")
    h2 = Host(Path(tmp) / "h2").start()
    try:
        post_json(h2.base, "/api/linkthumbs", {"private": True})
        with sync_playwright() as pw:
            b2 = pw.chromium.launch()
            try:
                c2 = b2.new_context(viewport=VIEW, permissions=["clipboard-read", "clipboard-write"])
                p2 = c2.new_page()
                watch_errors(p2, "Carol")
                join(p2, h2.sheet_url("plain"), "Carol")
                p2.wait_for_function("VT.LinkNode.caps.detected === true && VT.LinkNode.caps.browser === false", timeout=15000)
                u = SITE + "/og"
                paste_text(p2, u, 500, 400)
                nn = wait_link(p2, u)
                wait_face(p2, nn["id"], "g.querySelector('.link-title').textContent === 'OG Title & more'", 30000)
                ff = face(p2, nn["id"])
                check(ff["state"].startswith("ok") and "thumb" not in ff["state"] and ff["img"] is None, f"title only, no picture ({ff['state']})")
                shot(p2, "08_no_browser")
                p2.mouse.click(1000, 150)  # the person goes on: a click elsewhere, then Ctrl+Z
                p2.keyboard.press("Control+Z")
                p2.wait_for_function("u => !Object.values(VT.app.model.doc.nodes).some(n => (VT.app.model.doc.contents[n.contentId] || {}).url === u)", arg=u, timeout=5000)
                check(True, "one Ctrl+Z removes the pasted card (what the host's answer wrote afterwards is not an Undo step)")
            finally:
                b2.close()
    finally:
        h2.stop()
        del os.environ["VTHINK_LINK_BROWSER"]

    # ---------------------------------------------------------------------------------------------- the one real Internet run
    if os.environ.get("VT_LINK_EXAMPLE") == "1":
        step("DEFAULT settings, real Ctrl+V of https://example.com/ (the only Internet access of this test): title + picture; a guest sees it too")
        h3 = Host(Path(tmp) / "h3", extra_args=["--share-bind", "127.0.0.1"]).start()
        with sync_playwright() as pw:
            b3 = pw.chromium.launch()
            try:
                c3 = b3.new_context(viewport=VIEW, permissions=["clipboard-read", "clipboard-write"])
                p3 = c3.new_page()
                watch_errors(p3, "Dave")
                join(p3, h3.sheet_url("web"), "Dave")
                p3.wait_for_function("VT.LinkNode.caps.detected === true", timeout=15000)
                paste_text(p3, "https://example.com/", 500, 400)
                ne = wait_link(p3, "https://example.com/")
                wait_face(p3, ne["id"], "f.getAttribute('data-link-state') === 'ok+thumb'", 90000)
                wait_face(p3, ne["id"], "!!g.querySelector('.link-thumb-img[data-loaded=\"1\"]')", 15000)
                ne = link_by_url(p3, "https://example.com/")
                check(ne["text"] == "Example Domain", f"title from the real page: {ne['text']!r}")
                time.sleep(0.5)
                shot(p3, "09_example_com")
                p3.click("#btn-share")
                p3.wait_for_selector("#share-dialog", state="visible")
                p3.click("#share-start")
                p3.wait_for_selector("#share-pane-on", state="visible")
                su = p3.input_value("#share-url")
                p3.click("#share-close-on")
                pe = b3.new_context(viewport=VIEW).new_page()
                watch_errors(pe, "Eve")
                join(pe, su, "Eve")
                wait_face(pe, ne["id"], "!!g.querySelector('.link-thumb-img[data-loaded=\"1\"]')", 30000)
                check(True, "the guest sees the picture of the public page")
                shot(pe, "10_example_guest")
                left_dirs = wait_profiles_removed(h3.base)
                check(left_dirs == 0, f"the host removed every browser profile folder it made ({left_dirs} left)")
            finally:
                b3.close()
                h3.stop()

    left = browsers_left()
    dirs = [d for d in profile_dirs() if d not in before_dirs]
    check(not left, f"no browser process of ours is left running ({left})")
    check(not dirs, f"no profile folder of ours is left in the hosts' temp folder ({dirs})")
    # allowed: the hosts here are stopped with pages still open (the lost connection), and the guest Gina is refused on
    # purpose (404: the picture of a private page, the settings API on the invitation listener); nothing else
    gina_refused = re.compile(r"^Gina console\.error: .*status of 404 .*\[[^\]]*/(linkthumb/[0-9a-f]+\.png\?sheet=links|api/linkthumbs)\]$")
    errs = [e for e in errors if not restart_noise(e) and not gina_refused.match(e)]
    check(not errs, f"no page errors: {errs}")
    srv.shutdown()
    shutil.rmtree(tmp, ignore_errors=True)
    print("\nALL STEPS PASSED")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(run())
    except AssertionError as e:
        print("\nFAILED:", e, flush=True)
        if errors:
            print("page errors:", errors)
        sys.exit(1)
