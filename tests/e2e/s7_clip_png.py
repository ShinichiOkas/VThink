"""E2E S7: Ctrl+C puts a high-resolution PNG of the selection on the clipboard too (web/js/clipimage.js, web/js/clipboard.js), so another
app (PowerPoint, Word, Teams, Paint ...) pastes a picture. Real keys / mouse; the browser's own clipboard (headless: not the person's OS one).

  1. Ctrl+C on two boxes + a line (zoomed to 50 %): the clipboard holds image/png + text/html + text/plain; the PNG is 3x the selection
     at 100 % zoom (+ margin), white background, the red box is red in it, the line is drawn; text/plain = the boxes' texts (no
     "vthink-clip" JSON); text/html = <img data-vthink-clip src="data:image/png...">.
  2. Ctrl+V into ANOTHER sheet (another context): the boxes and the line come back (not a picture attachment). Same sheet: the same.
  3. A table: text/plain is still the TSV, text/html the <table data-vthink-clip>, + image/png.
  4. Kinds that draw pictures / HTML (an image attachment, a Markdown doc = <foreignObject>): the PNG is made (canvas not tainted) and
     the attachment's picture is in it.
  5. Right-click 「画像としてコピー（PNG）」: ONLY image/png on the clipboard.
  6. A huge selection is scaled down under 8192 px a side.

Run: .venv\\Scripts\\python tests/e2e/s7_clip_png.py
"""
import shutil
import sys
import tempfile

from playwright.sync_api import sync_playwright

from host import Host, join
from stage1_smoke import check, step
from stage3_groups import box, make_box, watch_errors, errors, tiny_png, wait_js

SHEET, SHEET2 = "pngA", "pngB"


def N(page):
    return page.evaluate("() => VT.app.model.doc.nodes")


def E(page):
    return page.evaluate("() => VT.app.model.doc.edges")


def read_clip(page):
    """The clipboard's first item: its types, the texts, and the PNG decoded into window.__px (ImageData).
    Small attachments are embedded a moment after the copy (the clipboard is written again): a read crossing that is tried again."""
    for i in range(10):
        try:
            return _read_clip(page)
        except Exception as e:
            if "Clipboard data has changed" not in str(e) or i == 9:
                raise
            page.wait_for_timeout(300)


def _read_clip(page):
    return page.evaluate(
        """async () => { const items = await navigator.clipboard.read(), it = items[0], o = {types: it.types.slice()};
             for (const t of ['text/plain', 'text/html']) if (it.types.includes(t)) o[t] = await (await it.getType(t)).text();
             window.__px = null;
             if (it.types.includes('image/png')) {
               const bm = await createImageBitmap(await it.getType('image/png'));
               const c = new OffscreenCanvas(bm.width, bm.height), x = c.getContext('2d');
               x.drawImage(bm, 0, 0); window.__px = x.getImageData(0, 0, bm.width, bm.height); o.w = bm.width; o.h = bm.height;
             }
             return o; }""")


def px(page, x, y):
    return page.evaluate("([x, y]) => { const d = window.__px, i = (Math.round(y) * d.width + Math.round(x)) * 4; return [d.data[i], d.data[i + 1], d.data[i + 2], d.data[i + 3]]; }", [x, y])


def nonwhite(page):
    return page.evaluate("() => { const d = window.__px.data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235) n++; return n; }")


def wait_image(page, kind="copy"):
    page.wait_for_function(f"() => VT.app.clipboard.lastImage && VT.app.clipboard.lastImage.kind === '{kind}'", timeout=30000)
    li = page.evaluate("() => VT.app.clipboard.lastImage")
    check(not li.get("error"), f"the PNG was made ({li})")
    return li


def to_img(li, wx, wy):
    return ((wx - li["x"]) * li["scale"], (wy - li["y"]) * li["scale"])


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7png-")
    host = Host(tmp).start()
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            perms = ["clipboard-read", "clipboard-write"]
            pa = browser.new_context(viewport={"width": 1400, "height": 900}, permissions=perms).new_page()
            pb = browser.new_context(viewport={"width": 1400, "height": 900}, permissions=perms).new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, host.sheet_url(SHEET), "Alice")
            join(pb, host.sheet_url(SHEET2), "Bob")

            # ------------------------------------------------------------ 1
            step("two boxes (one red) and a line, zoom 50 %, select both, Ctrl+C")
            a = make_box(pa, 300, 250, "alpha")
            b = make_box(pa, 560, 330, "beta")
            pa.evaluate("([a]) => VT.app.model.apply({type: 'updateNode', id: a, patch: {bg: '#e53935'}})", [a])
            r1, r2 = box(pa, a), box(pa, b)
            pa.mouse.move(r1["cx"], r1["y"] + r1["h"] - 2)
            pa.evaluate("""([a, b]) => VT.app.connect(a, b)""", [a, b])
            check(len(E(pa)) == 1, "a line alpha -> beta")
            pa.evaluate("() => { VT.app.camera = {x: 100, y: 60, k: 0.5}; VT.app.requestRender(); }")
            pa.evaluate("([a, b]) => { VT.app.sel.clear(); VT.app.sel.add('node', a); VT.app.sel.add('node', b); VT.app.requestRender(); }", [a, b])
            pa.mouse.move(1300, 850)
            pa.keyboard.press("Control+c")
            li = wait_image(pa)
            cam = pa.evaluate("() => VT.app.camera")
            check(cam["k"] == 0.5 and cam["x"] == 100, f"the camera is back as it was {cam}")
            check(sorted(pa.evaluate("() => VT.app.sel.nodeIds()")) == sorted([a, b]), "the selection is back as it was")
            nn = N(pa)
            x0 = min(nn[a]["x"], nn[b]["x"]); y0 = min(nn[a]["y"], nn[b]["y"])
            x1 = max(nn[a]["x"] + nn[a]["w"], nn[b]["x"] + nn[b]["w"]); y1 = max(nn[a]["y"] + nn[a]["h"], nn[b]["y"] + nn[b]["h"])
            sw, sh = x1 - x0, y1 - y0
            check(li["scale"] == 3, f"scale 3 at zoom 50 % ({li['scale']})")
            check(abs(li["w"] - (sw + 24)) <= 6 and abs(li["h"] - (sh + 24)) <= 6, f"the picture covers the selection + 12 px margin: {li['w']}x{li['h']} vs {sw}x{sh}")
            cl = read_clip(pa)
            check("image/png" in cl["types"] and "text/plain" in cl["types"] and "text/html" in cl["types"], f"clipboard types {cl['types']}")
            check(cl["w"] == li["pw"] and cl["h"] == li["ph"] and abs(cl["w"] - 3 * li["w"]) <= 1, f"PNG {cl['w']}x{cl['h']} px = 3x {li['w']}x{li['h']}")
            check("vthink-clip" not in cl["text/plain"], "text/plain holds no VThink JSON")
            check(cl["text/plain"].replace("\r\n", "\n") == "alpha\nbeta", f"text/plain is the boxes' texts {cl['text/plain']!r}")
            check("data-vthink-clip=" in cl["text/html"] and "<img" in cl["text/html"] and "data:image/png;base64," in cl["text/html"], "text/html is the picture carrying VThink's payload")
            check(px(pa, 2, 2)[:3] == [255, 255, 255], f"white background {px(pa, 2, 2)}")
            rx, ry = to_img(li, nn[a]["x"] + 8, nn[a]["y"] + nn[a]["h"] / 2)
            red = px(pa, rx, ry)
            check(red[0] > 200 and red[1] < 90 and red[2] < 90, f"the red box is red in the picture {red}")
            check(nonwhite(pa) > 2000, "the picture is not blank")
            # the line: somewhere between the boxes, along the straight segment between their centres, a dark pixel
            ca = (nn[a]["x"] + nn[a]["w"] / 2, nn[a]["y"] + nn[a]["h"] / 2); cb_ = (nn[b]["x"] + nn[b]["w"] / 2, nn[b]["y"] + nn[b]["h"] / 2)
            hit = False
            for t in [i / 40 for i in range(8, 33)]:
                wx, wy = ca[0] + (cb_[0] - ca[0]) * t, ca[1] + (cb_[1] - ca[1]) * t
                inside = any(nn[k]["x"] - 2 <= wx <= nn[k]["x"] + nn[k]["w"] + 2 and nn[k]["y"] - 2 <= wy <= nn[k]["y"] + nn[k]["h"] + 2 for k in (a, b))
                if inside:
                    continue
                ix, iy = to_img(li, wx, wy)
                for dx in range(-4, 5):
                    for dy in range(-4, 5):
                        p = px(pa, ix + dx, iy + dy)
                        if p[0] < 150 and p[1] < 150 and p[2] < 150:
                            hit = True
                            break
                    if hit:
                        break
                if hit:
                    break
            check(hit, "the line is drawn in the picture")
            sel_blue = pa.evaluate("""([li]) => { const d = window.__px.data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 70 && d[i+1] > 100 && d[i+1] < 150 && d[i+2] > 210) n++; return n; }""", [li])
            check(sel_blue < 40, f"no selection highlight (blue) in the picture ({sel_blue} px)")

            # ------------------------------------------------------------ 2
            step("Ctrl+V into another sheet: the boxes and the line, not a picture")
            pb.mouse.move(600, 400, steps=3)
            pb.keyboard.press("Control+v")
            wait_js(pb, "() => Object.keys(VT.app.model.doc.nodes).length === 2")
            nb_ = N(pb)
            check(sorted(v["type"] for v in nb_.values()) == ["text", "text"], f"two boxes, no picture attachment {[v['type'] for v in nb_.values()]}")
            check(len(E(pb)) == 1, "...and the line between them")
            texts = sorted(pb.evaluate("() => Object.values(VT.app.model.doc.nodes).map(n => VT.app.model.textOf(n.id))"))
            check(texts == ["alpha", "beta"], f"their texts {texts}")
            step("Ctrl+V into the same sheet: the same")
            pa.mouse.move(700, 600, steps=3)
            pa.keyboard.press("Control+v")
            wait_js(pa, "() => Object.keys(VT.app.model.doc.nodes).length === 4")
            check(all(v["type"] == "text" for v in N(pa).values()), "no picture attachment on the same sheet either")

            # ------------------------------------------------------------ 3
            step("a table: TSV + <table> as before, + the PNG")
            pa.evaluate("() => { VT.app.camera = {x: 0, y: 0, k: 1}; VT.app.requestRender(); }")
            tid = pa.evaluate("() => VT.app.createTable(2, 2, {x: 200, y: 600}, [['a1', 'b1'], ['a2', 'b2']])")
            pa.evaluate("([t]) => { VT.app.sel.clear(); VT.app.sel.add('node', t); VT.app.requestRender(); }", [tid])
            pa.mouse.move(1300, 850)
            pa.evaluate("() => { VT.app.clipboard.lastImage = null; }")
            pa.keyboard.press("Control+c")
            wait_image(pa)
            cl = read_clip(pa)
            check(cl["text/plain"] == "a1\tb1\r\na2\tb2\r\n", f"table text/plain is the TSV {cl['text/plain']!r}")
            check("<table" in cl["text/html"] and "data-vthink-clip=" in cl["text/html"], "table text/html is the <table> with the payload")
            check("image/png" in cl["types"] and nonwhite(pa) > 200, "...and the PNG of the table")
            n0 = len(N(pb))
            pb.keyboard.press("Control+v")
            wait_js(pb, f"() => Object.keys(VT.app.model.doc.nodes).length === {n0 + 1}")
            check(any(v["type"] == "table" for v in N(pb).values()), "the table pastes back as a table")

            # ------------------------------------------------------------ 4
            step("an image attachment and a Markdown doc (<foreignObject>): the PNG is made and shows the picture")
            pa.evaluate("""([b64]) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
                              VT.Attach.addFiles([new File([u], 'rb.png', {type: 'image/png'})], {x: 900, y: 200}); }""",
                        [__import__("base64").b64encode(tiny_png()).decode()])
            wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'image') && document.querySelector('.att-image image, .att-face image')")
            img_id = pa.evaluate("() => Object.values(VT.app.model.doc.nodes).find(n => n.type === 'image').id")
            doc_id = pa.evaluate("() => VT.app.createNodeAt(1100, 450, null, 'doc')")
            pa.wait_for_timeout(300)
            pa.evaluate("([i, d]) => { VT.app.sel.clear(); VT.app.sel.add('node', i); VT.app.sel.add('node', d); VT.app.requestRender(); }", [img_id, doc_id])
            pa.evaluate("() => { VT.app.clipboard.lastImage = null; }")
            pa.keyboard.press("Control+c")
            li = wait_image(pa)
            cl = read_clip(pa)
            ni = N(pa)[img_id]
            p_red = px(pa, *to_img(li, ni["x"] + ni["w"] * 0.25, ni["y"] + ni["h"] * 0.5))
            p_blue = px(pa, *to_img(li, ni["x"] + ni["w"] * 0.75, ni["y"] + ni["h"] * 0.5))
            check(p_red[0] > 150 and p_red[2] < 110 and p_blue[2] > 150 and p_blue[0] < 110, f"the attachment's picture is in the PNG (left {p_red}, right {p_blue})")

            # ------------------------------------------------------------ 5
            step("right-click 「画像としてコピー（PNG）」: only the picture")
            pa.evaluate("([a]) => { VT.app.sel.clear(); VT.app.sel.add('node', a); VT.app.requestRender(); }", [a])
            ra = box(pa, a)
            pa.mouse.click(ra["cx"], ra["cy"], button="right")
            item = pa.locator('.ctx-menu .ctx-item[data-key="clip-image"]')
            check(item.count() == 1 and "画像としてコピー" in item.inner_text(), "the box menu has 画像としてコピー（PNG）")
            item.click()
            li = wait_image(pa, "image")
            cl = read_clip(pa)
            check(cl["types"] == ["image/png"], f"only image/png {cl['types']}")
            check(cl["w"] == li["pw"] and nonwhite(pa) > 500, f"the picture {cl['w']}x{cl['h']}")

            # ------------------------------------------------------------ 6
            step("a very wide selection is scaled down under 8192 px")
            far = pa.evaluate("() => VT.app.createNodeAt(6000, 300, null)")
            pa.evaluate("([a, f]) => { VT.app.sel.clear(); VT.app.sel.add('node', a); VT.app.sel.add('node', f); VT.app.requestRender(); }", [a, far])
            pa.evaluate("() => { VT.app.clipboard.lastImage = null; }")
            pa.mouse.move(1300, 850)
            pa.keyboard.press("Control+c")
            li = wait_image(pa)
            check(li["pw"] <= 8192 and li["ph"] <= 8192 and li["scale"] < 3 and li["pw"] * li["ph"] <= 32e6, f"capped {li['pw']}x{li['ph']} at scale {li['scale']:.2f}")

            if errors:
                raise AssertionError("page errors: " + "; ".join(errors))
            print("S7 CLIP PNG OK", flush=True)
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except Exception as e:
        print("FAIL:", repr(e), file=sys.stderr, flush=True)
        sys.exit(1)
