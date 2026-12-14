"""Slice I1 E2E: icons. Alice and Bob, the real mouse, the real palette.

Alice opens the palette (toolbar "アイコン…"), searches by Japanese and English names, places several icons with a
click (they stay open and cascade), drags one onto the sheet, recolours one from its right-click menu, resizes it
with the corner handle (ratio kept), edits a label; Bob sees all of it; Ctrl+Z undoes resize and colour. Then the
SVG part: a dropped SVG is sanitized and shown as an icon node; an EVIL SVG (script, onload, javascript: href, external
image / use / css url, foreignObject) runs nothing and loads nothing (a probe server counts requests); the stored blob is the
clean text and is served as a download, never inline; a raw evil blob that a peer uploaded behind our back is re-sanitized
when drawn. "マイアイコンに登録" puts an imported icon into the palette (kept in localStorage); it can be placed again. A pasted
SVG source becomes an icon node. After a reload everything is still there.

Run: .venv\\Scripts\\python tests/e2e/s6_icons.py   (free port + temp data dir)
Screenshots go to tests/e2e/out/s6_icons_*.png.
"""
import http.server
import shutil
import socket
import sys
import tempfile
import threading
import time

from playwright.sync_api import sync_playwright

from host import Host, join, reload
from stage1_smoke import OUT, check, step
from stage3_attachments import drop_files, paste
from stage3_groups import box, click_empty, wait_js, watch_errors, errors
from ux_menu_groups import choose, item, rclick

SHEET = "icons"
VIEW = {"width": 1600, "height": 1000}


def shot(page, name):
    p = OUT / f"s6_icons_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


# ---- a probe server: any request that reaches it means an external reference was followed ----
class Probe(http.server.BaseHTTPRequestHandler):
    hits = []

    def do_GET(self):
        Probe.hits.append(self.path)
        self.send_response(404)
        self.end_headers()

    def log_message(self, *a):
        pass


def start_probe():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), Probe)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, port


def evil_svg(port):
    u = f"http://127.0.0.1:{port}"
    return f"""<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100" onload="window.__xss='onload-root'">
 <script>window.__xss='script'</script>
 <style>@import url({u}/css-import); rect {{ fill: url({u}/css-url) }}</style>
 <image href="{u}/image" xlink:href="{u}/image2" width="10" height="10"/>
 <a xlink:href="javascript:window.__xss='a-href'"><rect x="0" y="0" width="40" height="40" fill="#2b7de9" onclick="window.__xss='onclick'" onmouseover="window.__xss='over'"/></a>
 <use xlink:href="{u}/use#x"/>
 <foreignObject x="0" y="50" width="50" height="50"><iframe xmlns="http://www.w3.org/1999/xhtml" src="{u}/iframe"></iframe></foreignObject>
 <circle cx="70" cy="70" r="22" fill="url({u}/fill)" style="fill:url({u}/stylefill);stroke:#0a0;stroke-width:4"/>
 <path d="M10 90 L40 60" stroke="javascript:window.__xss='stroke'" stroke-width="5" fill="none"/>
 <animate attributeName="href" values="javascript:window.__xss='anim'"/>
 <set attributeName="onmouseover" to="window.__xss='set'"/>
 <circle id="ok" cx="20" cy="80" r="10" fill="#e5484d" onmouseover="window.__xss='over2'"/>
</svg>""".encode()


GOOD_SVG = b"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect x="2" y="2" width="45" height="46" fill="#2b7de9"/><circle cx="75" cy="25" r="22" fill="#f76b15" stroke="#333" stroke-width="3"/></svg>"""
PASTED_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path d="M5 35 L20 5 L35 35 Z" fill="#8e4ec6"/></svg>'


def icon_nodes(page):
    return page.evaluate(
        """() => Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'icon').map(n => ({id: n.id, icon: VT.app.model.doc.contents[n.contentId].icon, icolor: n.icolor || null, cid: n.contentId,
            x: n.x, y: n.y, w: n.w, h: n.h, text: VT.app.model.doc.contents[n.contentId].text})).sort((a, b) => a.id < b.id ? -1 : 1)""")


def art(page, nid):
    """What is really drawn inside icon node nid: counts of shapes, fills, and any forbidden element / attribute."""
    return page.evaluate(
        """id => { const g = document.querySelector(`.node[data-node-id="${id}"]`);
            const a = g && g.querySelector('.icon-art'); if (!a) return null;
            const bad = Array.from(a.querySelectorAll('*')).filter(e => !['g','path','circle','ellipse','rect','line','polyline','polygon','defs','linearGradient','radialGradient','stop','clipPath','mask','symbol','use','text','tspan'].includes(e.localName)).map(e => e.localName);
            const onattrs = Array.from(a.querySelectorAll('*')).flatMap(e => Array.from(e.attributes).map(x => x.name)).filter(n => /^on/i.test(n) || /href/i.test(n));
            const shapes = Array.from(a.querySelectorAll('path,circle,rect,ellipse,polygon,polyline,line'));
            return {shapes: shapes.length, fills: shapes.map(s => getComputedStyle(s).fill), strokes: shapes.map(s => getComputedStyle(s).stroke),
                    bad: bad, onattrs: onattrs, html: a.outerHTML.length, label: (g.querySelector('.icon-label') || {}).textContent || ''}; }""", nid)


def svg_file_to_icon(page, x, y, name, data):
    """Since the SVG-thumbnail slice a dropped SVG is a FILE node (original kept, thumbnail); the strict sanitizer is the
    right-click item 'アイコンにする' of that file node. Drop -> wait for the file node -> right-click -> convert."""
    n0 = page.evaluate("Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'file').length")
    drop_files(page, x, y, [(name, "image/svg+xml", data)])
    wait_js(page, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'file').length === n", n0 + 1)
    fid = page.evaluate("(nm) => Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'file' && VT.app.model.doc.contents[n.contentId].name === nm).map(n => n.id)[0]", name)
    click_empty(page)
    b = box(page, fid)
    rclick(page, b["cx"], b["cy"])
    choose(page, "to-icon")
    wait_js(page, "id => VT.app.model.node(id).type === 'icon'", fid)
    return fid


def panel_count(page):
    return page.evaluate("document.querySelectorAll('#icon-panel .ip-item').length")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s6i-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    probe, pport = start_probe()
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport=VIEW, accept_downloads=True)
            cb = browser.new_context(viewport=VIEW)
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            requests = []
            for p in (pa, pb):
                p.on("request", lambda r: requests.append(r.url))
            dialogs = []
            for p in (pa, pb):
                p.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
            join(pa, url, "Alice")
            join(pb, url, "Bob")
            pb.wait_for_function("document.querySelectorAll('#people .chip').length === 2")

            # ---------------------------------------------------------------- palette
            step("Alice opens the palette from the toolbar: 196 icons (162 of the library + 14 arrows + 20 emotions), category tabs, マイアイコン tab")
            pa.click("#btn-icons")
            pa.wait_for_selector("#icon-panel .ip-item")
            pa.wait_for_function("document.querySelectorAll('#icon-panel .ip-item').length === 196")
            tabs = pa.evaluate("Array.from(document.querySelectorAll('#icon-panel .ip-tab')).map(t => t.textContent)")
            check(tabs[0] == "すべて" and "AI" in tabs and "人物" in tabs and any(t.startswith("マイアイコン") for t in tabs), f"tabs {tabs}")
            check(pa.inner_text("#icon-panel .ip-count") == "196 件", "count shows 196 件")
            pa.wait_for_function("Array.from(document.querySelectorAll('#icon-panel .ip-item img')).slice(0, 20).every(i => i.complete && i.naturalWidth > 0)")
            shot(pa, "01_palette")
            # the probe really sees a request that leaves the page (so 'no hit' below means something)
            pa.evaluate("p => { new Image().src = 'http://127.0.0.1:' + p + '/selftest'; }", pport)
            deadline = time.time() + 5
            while "/selftest" not in Probe.hits and time.time() < deadline:
                time.sleep(0.1)
            check("/selftest" in Probe.hits, "probe self-test: a request from the page reaches the probe server")
            Probe.hits.clear()
            requests.clear()

            step("search by Japanese name and by English name; a category tab narrows")
            pa.fill("#icon-panel .ip-search", "エージェント")
            n_ja = panel_count(pa)
            check(0 < n_ja < 20, f"Japanese search 'エージェント' -> {n_ja} icons")
            pa.fill("#icon-panel .ip-search", "ai-chip")
            check(pa.locator('#icon-panel .ip-item[data-icon="ai_ai-chip"]').count() == 1, "English search 'ai-chip' finds ai_ai-chip")
            pa.fill("#icon-panel .ip-search", "")
            pa.click('#icon-panel .ip-tab[data-cat="people"]')
            n_people = panel_count(pa)
            check(0 < n_people < 196, f"tab 人物 -> {n_people} icons")
            pa.click('#icon-panel .ip-tab[data-cat="all"]')
            shot(pa, "02_search")

            # ---------------------------------------------------------------- click to place (several in a row)
            step("Alice clicks 3 icons: three icon nodes in the middle of the view (laid out in a grid, never stacked), the panel stays open")
            ids_wanted = ["ai_ai-chip", "device_pc", "biz_chart"]
            avail = pa.evaluate("Array.from(document.querySelectorAll('#icon-panel .ip-item')).map(i => i.dataset.icon)")
            ids_wanted = [i for i in ids_wanted if i in avail]
            for extra in avail:
                if len(ids_wanted) >= 3:
                    break
                if extra not in ids_wanted:
                    ids_wanted.append(extra)
            names = {}
            for iid in ids_wanted:
                it = pa.locator(f'#icon-panel .ip-item[data-icon="{iid}"]')
                it.scroll_into_view_if_needed()
                names[iid] = it.locator(".ip-name").inner_text().replace("／", "\n")
                it.click()
                wait_js(pa, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'icon').length === n", len([k for k in names]))
            nodes = icon_nodes(pa)
            check(len(nodes) == 3 and pa.is_visible("#icon-panel"), "3 icon nodes, the panel is still open")
            check(len({(n["x"], n["y"]) for n in nodes}) == 3, "they do not stack: three different positions")
            check(all(n["w"] == 64 and n["h"] == 64 for n in nodes), "default size 64x64")
            check({n["icon"] for n in nodes} == set(ids_wanted), "each node points to the clicked icon")
            check(sorted(n["text"] for n in nodes) == sorted(names.values()), f"label = the icon's name {sorted(names.values())}")
            for n in nodes:
                wait_js(pa, "id => { const a = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art`); return a && a.querySelector('path'); }", n["id"])
                wait_js(pb, "id => { const a = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art`); return a && a.querySelector('path'); }", n["id"])
            check(True, "Alice and Bob both draw the three icons (art present)")
            check(pa.evaluate("document.querySelectorAll('.node.k-icon').length") == 3, "nodes are of kind icon (frameless)")
            click_empty(pa)
            look = pa.evaluate("""id => { const b = getComputedStyle(document.querySelector(`.node[data-node-id="${id}"] .box`)); return [b.fill, b.strokeWidth]; }""", nodes[0]["id"])
            check(look[0] in ("rgba(0, 0, 0, 0)", "transparent") and look[1] == "0px", f"transparent, no frame by default {look}")
            lab = art(pa, nodes[0]["id"])["label"]
            check(lab and lab in [v.replace("\n", "") for v in names.values()], f"the label is drawn under the icon: {lab!r}")
            shot(pa, "03_three_icons")

            # ---------------------------------------------------------------- drag from palette
            step("Alice drags an icon from the palette onto the sheet at (500, 700)")
            iid = avail[5]
            src = pa.locator(f'#icon-panel .ip-item[data-icon="{iid}"]')
            src.scroll_into_view_if_needed()
            src.drag_to(pa.locator("#canvas"), target_position={"x": 500, "y": 700})
            wait_js(pa, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'icon').length === n", 4)
            dropped = [n for n in icon_nodes(pa) if n["icon"] == iid][0]
            check(abs(dropped["x"] + 32 - 500) < 4 and abs(dropped["y"] + 32 - 700) < 4, f"it landed where it was dropped: centre ({dropped['x'] + 32}, {dropped['y'] + 32})")
            wait_js(pb, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'icon').length === n", 4)
            check(not any(n.get("type") == "text" for n in []), "(drag did not make a text box)")
            texts = pa.evaluate("Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'text').length")
            check(texts == 0, "dragging did not create a stray text box")

            pa.click("#icon-panel .ip-close")
            check(not pa.is_visible("#icon-panel"), "the panel closes with ✕")

            # ---------------------------------------------------------------- colour via the right-click menu
            step("Alice right-clicks the first icon -> アイコン色 -> 赤; both see the red icon")
            target = nodes[0]["id"]
            click_empty(pa)
            b = box(pa, target)
            rclick(pa, b["cx"], b["cy"])
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check("アイコン色" in labels and "背景色" in labels, f"menu has アイコン色 next to 背景色: {labels}")
            red_idx = pa.evaluate("VT.PALETTE.findIndex(c => c[1] === '赤')")
            red = pa.evaluate("VT.PALETTE[%d][0]" % red_idx)
            choose(pa, "icolor", f"icolor-{red_idx}")
            wait_js(pb, "([id, c]) => VT.app.model.node(id).icolor === c", [target, red])
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                p.wait_for_function("id => { const s = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`); return s && getComputedStyle(s).fill === 'rgb(229, 72, 77)'; }", arg=target)
                a = art(p, target)
                check(all(f == "rgb(229, 72, 77)" for f in a["fills"]), f"{who}: every shape of the icon is red {set(a['fills'])}")
            click_empty(pa)
            shot(pa, "04_red_icon")

            # ---------------------------------------------------------------- resize with the corner handle
            step("Alice selects it and drags the bottom-right corner: ratio kept (64 -> ~104 square), Bob sees it")
            pa.mouse.click(b["cx"], b["cy"])
            pa.wait_for_selector(f'.node[data-node-id="{target}"] .rz-handle.rz-se')
            hbox = pa.evaluate("id => { const r = document.querySelector(`.node[data-node-id=\"${id}\"] .rz-handle.rz-se`).getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }", target)
            pa.mouse.move(hbox["x"], hbox["y"], steps=2)
            pa.mouse.down()
            pa.mouse.move(hbox["x"] + 40, hbox["y"] + 10, steps=8)
            pa.mouse.up()
            wait_js(pb, "id => VT.app.model.node(id).w > 100", target)
            nb = pb.evaluate("id => { const n = VT.app.model.node(id); return [n.w, n.h]; }", target)
            check(nb[0] == nb[1] and 100 <= nb[0] <= 110, f"Bob: square, ~104 ({nb})")
            check(art(pb, target)["shapes"] >= 1, "Bob's picture is still drawn after the resize")
            shot(pb, "05_bob_resized")

            step("Alice edits the label (double-click -> type -> Enter); Bob sees it under the icon")
            pa.mouse.dblclick(b["cx"], b["cy"])
            pa.wait_for_function("document.activeElement && document.activeElement.id === 'editor'")
            ed = pa.evaluate("(() => { const r = document.getElementById('editor').getBoundingClientRect(); return [r.top, r.height]; })()")
            bb = box(pa, target)
            check(ed[0] >= bb["y"] + bb["h"] - 1, f"the textarea sits under the icon ({ed[0]:.0f} >= {bb['y'] + bb['h']:.0f})")
            pa.keyboard.press("Control+a")
            pa.keyboard.type("経理エージェント")
            pa.keyboard.press("Enter")
            wait_js(pb, "id => VT.app.model.textOf(id) === '経理エージェント'", target)
            pb.wait_for_function("id => (document.querySelector(`.node[data-node-id=\"${id}\"] .icon-label`) || {}).textContent === '経理エージェント'", arg=target)
            check(pa.evaluate("id => { const n = VT.app.model.node(id); return n.w; }", target) == nb[0], "editing the label did not change the icon's size")
            check(pa.evaluate("id => VT.app.model.node(id).icolor", target) == red, "colour kept")

            step("Ctrl+Z x2 -> label, then resize undone (64x64), then colour undone; both screens follow")
            click_empty(pa)
            pa.keyboard.press("Control+z")   # label
            wait_js(pb, "id => VT.app.model.textOf(id) !== '経理エージェント'", target)
            pa.keyboard.press("Control+z")   # resize
            wait_js(pb, "id => VT.app.model.node(id).w === 64", target)
            check(pa.evaluate("id => VT.app.model.node(id).h", target) == 64, "resize undone with one step")
            pa.keyboard.press("Control+z")   # colour
            wait_js(pb, "id => VT.app.model.node(id).icolor == null", target)
            pb.wait_for_function("id => { const s = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`); return s && getComputedStyle(s).fill === 'rgb(0, 0, 0)'; }", arg=target)
            check(True, "Bob: the icon is back to its own colour (black)")
            pa.keyboard.press("Control+y"); pa.keyboard.press("Control+y"); pa.keyboard.press("Control+y")
            wait_js(pb, "([id, c]) => VT.app.model.node(id).icolor === c && VT.app.model.node(id).w > 100", [target, red])

            # ---------------------------------------------------------------- SVG: benign
            step("Alice drops a plain two-colour SVG: an icon node with its own colours, proportion kept (100x50)")
            before = len(icon_nodes(pa))
            svg_file_to_icon(pa, 900, 300, "ふたいろ.svg", GOOD_SVG)
            wait_js(pa, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'icon').length === n", before + 1)
            good = [n for n in icon_nodes(pa) if n["icon"].startswith("b:")][0]
            check(good["w"] == 96 and good["h"] == 48 and good["text"] == "ふたいろ", f"96x48 (2:1) labelled by file name: {good}")
            wait_js(pb, "id => { const a = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art`); return a && a.querySelectorAll('rect,circle').length === 2; }", good["id"])
            a = art(pb, good["id"])
            check(sorted(a["fills"]) == sorted(["rgb(43, 125, 233)", "rgb(247, 107, 21)"]), f"Bob sees both colours {a['fills']}")
            check(pa.evaluate("document.querySelectorAll('.node.k-file, .node.k-image').length") == 0, "it is NOT a file / image node any more (spec 3.4 changed)")
            shot(pa, "06_svg_dropped")

            # ---------------------------------------------------------------- SVG: evil
            step("Alice drops an EVIL SVG (script, onload, javascript: href on a wrapping <a>, external image/use/css/iframe)")
            n0 = len(icon_nodes(pa))
            svg_file_to_icon(pa, 1000, 500, "evil.svg", evil_svg(pport))
            wait_js(pa, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'icon').length === n", n0 + 1)
            evil = [n for n in icon_nodes(pa) if n["text"] == "evil"][0]
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                p.wait_for_function("id => { const a = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art`); return a && a.querySelector('rect'); }", arg=evil["id"])
                a = art(p, evil["id"])
                check(a["bad"] == [] and a["onattrs"] == [], f"{who}: only allow-listed elements, no on*/href attributes (bad={a['bad']} on={a['onattrs']})")
                check(a["shapes"] >= 3, f"{who}: the harmless shapes are drawn ({a['shapes']})")
            time.sleep(1.2)
            shot(pa, "07_evil_svg_inert")
            # hover / click what was an onmouseover / onclick / a-href target
            eb = box(pa, evil["id"])
            pa.mouse.move(eb["x"] + 5, eb["y"] + 5, steps=3)
            pa.mouse.click(eb["x"] + 5, eb["y"] + 5)
            pa.mouse.dblclick(eb["x"] + 8, eb["y"] + 8)
            time.sleep(0.4)
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                check(p.evaluate("window.__xss === undefined"), f"{who}: nothing ran (window.__xss is {p.evaluate('String(window.__xss)')})")
                check(p.evaluate("document.querySelectorAll('#canvas script, #canvas style, #canvas foreignObject, #canvas iframe, #canvas image, #canvas a, #canvas animate, #canvas set').length") == 0, f"{who}: no script/style/foreignObject/iframe/image/a/animate in the page")
            check(not Probe.hits, f"the probe server got NO request ({Probe.hits})")
            check(not [r for r in requests if f":{pport}" in r], "no browser request went to an external URL")
            check(not dialogs, f"no alert/dialog ({dialogs})")
            # the stored blob is the clean text, served as a download
            res = pa.evaluate("""async id => { const n = VT.app.model.node(id); const r = await fetch(VT.Icons.urlOf(VT.app.model.doc.contents[n.contentId].icon));
                return {text: await r.text(), type: r.headers.get('content-type'), disp: r.headers.get('content-disposition'), nosniff: r.headers.get('x-content-type-options')}; }""", evil["id"])
            bad_words = ["script", "onload", "onclick", "onmouseover", "javascript", "foreignObject", "iframe", "@import", "http://127", "<image", "<a ", "<style", "<animate", "<set"]
            found = [w for w in bad_words if w.lower() in res["text"].lower()]
            check(not found, f"the stored blob contains none of {bad_words} (found {found})")
            check(res["text"].startswith("<svg") and "<rect" in res["text"], "the stored blob is the rebuilt clean SVG")
            check(res["type"] == "application/octet-stream" and "attachment" in (res["disp"] or "") and res["nosniff"] == "nosniff",
                  f"the blob is served as a download, not inline: {res['type']} / {res['disp']}")

            step("a RAW evil blob uploaded behind our back (a hostile peer) is re-sanitized when drawn")
            raw = pb.evaluate("""async svg => { const r = await fetch('/blob?sheet=' + VT.app.sheet, {method: 'POST', headers: {'Content-Type': 'application/octet-stream'}, body: svg});
                return (await r.json()).hash; }""", evil_svg(pport).decode())
            pb.evaluate("""h => { const cid = VT.newId('c'), nid = VT.newId('n');
                VT.app.model.apply({type: 'addNode', content: {id: cid, text: 'raw', icon: 'b:' + h}, node: {id: nid, type: 'icon', parentId: 'root', contentId: cid, x: 1100, y: 150, w: 80, h: 80}}); }""", raw)
            raw_node = lambda p: p.evaluate("Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'icon' && VT.app.model.doc.contents[n.contentId].text === 'raw').map(n => n.id)[0]")
            wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'icon' && VT.app.model.doc.contents[n.contentId].text === 'raw')")
            rid = raw_node(pa)
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                p.wait_for_function("id => { const a = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art`); return a && a.querySelector('rect'); }", arg=rid)
                a = art(p, rid)
                check(a["bad"] == [] and a["onattrs"] == [], f"{who}: the raw blob is drawn only through the allow-list")
                check(p.evaluate("window.__xss === undefined"), f"{who}: nothing ran")
            time.sleep(1.0)
            check(not Probe.hits, f"still no request to the probe server ({Probe.hits})")

            step("an icon colour that is not a plain #hex (a hostile peer) is ignored, never put into fill / stroke")
            pb.evaluate("""id => VT.app.model.apply({type: 'updateNode', id, patch: {icolor: 'url(http://127.0.0.1:1/x);javascript:1'}})""", good["id"])
            pa.wait_for_function("id => VT.app.model.node(id).icolor && VT.app.model.node(id).icolor.indexOf('javascript') >= 0", arg=good["id"])
            time.sleep(0.3)
            attrs = pa.evaluate("id => Array.from(document.querySelectorAll(`.node[data-node-id=\"${id}\"] .icon-art *`)).flatMap(e => Array.from(e.attributes).map(a => a.value))", good["id"])
            check(not [v for v in attrs if "javascript" in v or "127.0.0.1" in v], "the hostile colour never reached the SVG")
            check(art(pa, good["id"])["fills"][0] == "rgb(43, 125, 233)", "the icon keeps its own colours")
            pb.evaluate("id => VT.app.model.apply({type: 'updateNode', id, patch: {icolor: null}})", good["id"])
            time.sleep(1.0)
            check(not Probe.hits, "still no request to the probe")

            step("Ctrl+D (avatar) of an icon: the avatar draws the same icon and label (the icon lives in the shared content)")
            click_empty(pa)
            gb = box(pa, good["id"])
            pa.mouse.click(gb["cx"], gb["cy"])
            pa.keyboard.press("Control+d")
            wait_js(pa, "cid => Object.values(VT.app.model.doc.nodes).filter(n => n.contentId === cid).length === 2", good["cid"])
            av = [n for n in icon_nodes(pa) if n["cid"] == good["cid"] and n["id"] != good["id"]][0]
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                p.wait_for_function("id => { const a = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art`); return a && a.querySelectorAll('rect,circle').length === 2; }", arg=av["id"])
                check(art(p, av["id"])["label"] == "ふたいろ", f"{who}: the avatar draws the icon and its label")
            shot(pa, "06b_avatar")
            pa.keyboard.press("Control+z")
            wait_js(pa, "cid => Object.values(VT.app.model.doc.nodes).filter(n => n.contentId === cid).length === 1", good["cid"])

            # ---------------------------------------------------------------- マイアイコン
            step("Alice right-clicks the plain SVG icon -> マイアイコンに登録; the palette's マイアイコン tab shows it")
            gb = box(pa, good["id"])
            click_empty(pa)
            rclick(pa, gb["cx"], gb["cy"])
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check("マイアイコンに登録" in labels, f"menu has マイアイコンに登録 {labels}")
            choose(pa, "icon-register")
            check(len(pa.evaluate("VT.Icons.mine()")) == 1, "registered in the browser's マイアイコン (localStorage)")
            pa.click("#btn-icons")
            pa.click('#icon-panel .ip-tab[data-cat="mine"]')
            pa.wait_for_selector("#icon-panel .ip-mine")
            check(panel_count(pa) == 1, "the マイアイコン tab lists it")
            shot(pa, "08_my_icons")
            n1 = len(icon_nodes(pa))
            pa.click("#icon-panel .ip-mine")
            wait_js(pa, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'icon').length === n", n1 + 1)
            again = [n for n in icon_nodes(pa) if n["icon"].startswith("b:") and n["text"] == "ふたいろ"]
            check(len(again) == 2, "clicking it places the same icon again (a node with its blob in this sheet)")
            wait_js(pb, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'icon').length === n", n1 + 1)

            step("the palette's 取り込み button registers a file picked from disk")
            svg_path = OUT / "s6_icons_input.svg"
            svg_path.write_bytes(PASTED_SVG.encode())
            pa.set_input_files("#icon-panel input[type=file]", str(svg_path))
            wait_js(pa, "() => VT.Icons.mine().length === 2")
            check(pa.locator("#icon-panel .ip-mine").count() == 2, "two マイアイコン in the palette")

            step("a pasted SVG source becomes an attached SVG file (thumbnail card, original kept; not a text box); 'アイコンにする' makes it an icon")
            pa.click("#icon-panel .ip-close")
            n2 = len(icon_nodes(pa))
            pa.mouse.move(300, 850)
            pa.mouse.move(310, 860)
            paste(pa, text=PASTED_SVG)
            wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).some(x => x.type === 'file' && VT.app.model.doc.contents[x.contentId].name === 'pasted.svg')")
            check(pa.evaluate("Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'text').length") == 0, "no text box with the SVG source")
            pid = pa.evaluate("Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'file' && VT.app.model.doc.contents[x.contentId].name === 'pasted.svg')[0].id")
            click_empty(pa)
            pbx = box(pa, pid)
            rclick(pa, pbx["cx"], pbx["cy"])
            choose(pa, "to-icon")
            wait_js(pa, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'icon').length === n", n2 + 1)

            # ---------------------------------------------------------------- reload
            step("after a reload everything is still there (nodes, colour, art, マイアイコン)")
            total = len(icon_nodes(pa))
            wait_js(pb, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'icon').length === n", total)
            reload(pa)
            check(len(icon_nodes(pa)) == total, f"{total} icon nodes after reload")
            wait_js(pa, "id => { const a = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art`); return a && a.querySelector('path'); }", target)
            check(pa.evaluate("id => VT.app.model.node(id).icolor", target) == red, "the colour survived")
            check(art(pa, target)["fills"][0] == "rgb(229, 72, 77)", "and is drawn red")
            wait_js(pa, "id => { const a = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art`); return a && a.querySelectorAll('rect,circle').length === 2; }", good["id"])
            check(len(pa.evaluate("VT.Icons.mine()")) == 2, "マイアイコン survived the reload")
            pa.click("#btn-icons")
            pa.wait_for_selector("#icon-panel .ip-item")
            shot(pa, "09_after_reload")

            step("no browser errors; no request ever left for the probe")
            # a failed load to the probe counts (it must never be asked), except the positive control above (/selftest: 404)
            probe_selftest = f"[http://127.0.0.1:{pport}/selftest]"
            real = [e for e in errors if ("Failed to load resource" not in e or ":" + str(pport) in e) and not e.endswith(probe_selftest)]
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
