"""S11 E2E: a picture on the clipboard + Ctrl+V. The clipboard is the real one (navigator.clipboard.write), the key is the real key.

  1. SHEET   where it lands, its size and ratio; move, resize, duplicate, delete, undo / redo; the other person; reload; saved file and back.
  2. MIXED   a picture next to text / HTML: what wins; typing somewhere; a plain group under the pointer.
  3. MAP     in a mind map it becomes a topic: under the selected one, or the one near the pointer; a dropped file too; keys, fold, drag, undo.
  4. ERRORS  too large, no answer from the server: the reason is on the screen; then the same Ctrl+V works.

Run: .venv\\Scripts\\python tests/e2e/s11_paste_image.py [section ...]     (free port + temp data dir)
Screenshots: tests/e2e/out/s11_*.png
"""
import json
import pathlib
import sys
import tempfile

import s10_mindmap as mm
from host import join, reload
from lib import check, session, shot, step, wait_page_saved
from stage3_attachments import PNG1, drop_files

VIEW = (1400, 900)
CLIP = """async ([w, h, html, text]) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
    const r = g.createLinearGradient(0, 0, w, h); r.addColorStop(0, '#11bb66'); r.addColorStop(1, '#3366cc'); g.fillStyle = r; g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff'; g.font = Math.round(Math.min(w, h) / 4) + 'px sans-serif'; g.fillText(w + ' x ' + h, w / 12, h / 2);
    const o = { 'image/png': await new Promise(f => c.toBlob(f, 'image/png')) };
    if (html != null) o['text/html'] = new Blob([html], { type: 'text/html' });
    if (text != null) o['text/plain'] = new Blob([text], { type: 'text/plain' });
    await navigator.clipboard.write([new ClipboardItem(o)]); }"""
BOXES = """() => { const d = VT.app.model.doc, r = {}; Object.values(d.nodes).forEach(n => { const c = d.contents[n.contentId] || {};
    r[n.id] = { id: n.id, type: n.type, x: n.x, y: n.y, w: n.w, h: n.h, parent: n.parent, tparent: n.tparent || null, text: c.text || '', hidden: !!n.hidden }; }); return r; }"""


def open_page(s, sheet, name="Alice"):
    page = s.page(*VIEW, permissions=["clipboard-read", "clipboard-write"])
    join(page, s.host.sheet_url(sheet), name)
    return page


def put(page, w=800, h=500, html=None, text=None):
    page.evaluate(CLIP, [w, h, html, text])


def boxes(page):
    return page.evaluate(BOXES)


def ctrl_v(page, count=1):
    """The real key. Returns the new boxes (exactly `count`)."""
    before = boxes(page)
    page.keyboard.press("Control+v")
    if count:
        page.wait_for_function("n => Object.keys(VT.app.model.doc.nodes).length >= n", arg=len(before) + count)
    page.wait_for_timeout(500)  # anything else this paste would add has had its chance
    mm.settle(page)
    new = [b for i, b in boxes(page).items() if i not in before]
    check(len(new) == count, f"{count} new box(es): {[(b['type'], b['text']) for b in new]}")
    return new[0] if count == 1 else new


def picture_on_screen(page, nid):
    page.wait_for_function("id => { const i = document.querySelector(`.node[data-node-id=\"${id}\"] image.att-img`); return i && i.dataset.loaded === '1'; }", arg=nid)
    return page.evaluate("id => { const r = document.querySelector(`.node[data-node-id=\"${id}\"] .box`).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 }; }", nid)


def sel_ids(page):
    return page.evaluate("() => VT.app.sel.nodeIds()")


def toast(page, part):
    page.wait_for_function("t => { const e = document.getElementById('toast'); return e.style.display !== 'none' && e.textContent.includes(t); }", arg=part)
    return page.inner_text("#toast")


def near(a, b, tol=2):
    return abs(a - b) <= tol


# ---------- 1 ----------
def sec_sheet(s):
    page, bob = open_page(s, "pi1"), open_page(s, "pi1", "Bob")
    step("1. Ctrl+V with the mouse on the sheet: the picture is there, its ratio kept, selected")
    page.mouse.move(500, 400)
    put(page, 1600, 1000)
    b = ctrl_v(page)
    r = picture_on_screen(page, b["id"])
    check(b["type"] == "image" and (b["w"], b["h"]) == (320, 200), f"a picture of 320 x 200: {b}")
    check(near(r["cx"], 500) and near(r["cy"], 400) and sel_ids(page) == [b["id"]], f"its middle is at the mouse, it is selected: {r}")
    picture_on_screen(bob, b["id"])
    check(True, "Bob sees it")
    step("1. a second one; one Ctrl+Z")
    c = ctrl_v(page)
    mm.undo(page)
    page.wait_for_function("id => !VT.app.model.doc.nodes[id]", arg=c["id"])
    check(b["id"] in boxes(page), "one Ctrl+Z takes one paste back")
    shot(page, "s11_1_sheet")
    step("1. moved, resized, duplicated, deleted, undone")
    page.mouse.move(r["cx"], r["cy"])
    page.mouse.down()
    page.mouse.move(r["cx"] + 150, r["cy"] + 60, steps=8)
    page.mouse.up()
    mm.settle(page)
    n = boxes(page)[b["id"]]
    check(near(n["x"] - b["x"], 150, 10) and near(n["y"] - b["y"], 60, 10), f"moved: {n}")
    page.mouse.click(r["cx"] + 150, r["cy"] + 60)
    h = page.evaluate("id => { const q = document.querySelector(`.node[data-node-id=\"${id}\"] .rz-handle.rz-se`).getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; }", b["id"])
    page.mouse.move(*h)
    page.mouse.down()
    page.mouse.move(h[0] + 160, h[1] + 20, steps=8)
    page.mouse.up()
    mm.settle(page)
    n = boxes(page)[b["id"]]
    check(n["w"] > 400 and near(n["w"] / n["h"], 1.6, 0.02), f"resized, ratio kept: {n}")
    page.keyboard.press("Control+d")
    page.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 2")
    page.keyboard.press("Delete")
    page.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 1")
    mm.undo(page)
    page.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 2")
    page.keyboard.press("Control+y")
    page.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 1")
    check(True, "Ctrl+D, Delete, Ctrl+Z, Ctrl+Y")
    step("1. the mouse outside the sheet: the middle of the view. Long, tiny, and zoomed-in: the ratio stays, it fits the view")
    page.keyboard.press("Escape")
    page.hover("#btn-file")
    put(page, 400, 300)
    r = picture_on_screen(page, ctrl_v(page)["id"])
    v = page.evaluate("() => { const r = VT.app.svg.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }")
    check(near(r["cx"], v[0]) and near(r["cy"], v[1]), f"{r} {v}")
    page.mouse.move(300, 650)
    put(page, 100, 2000)
    b = ctrl_v(page)
    check((b["w"], b["h"]) == (16, 320), f"100 x 2000: {b['w']} x {b['h']}")
    put(page, 10, 6)
    b = ctrl_v(page)
    check((b["w"], b["h"]) == (40, 24), f"10 x 6, large enough to grab: {b['w']} x {b['h']}")
    page.evaluate("() => { VT.app.camera.k = 4; VT.app.requestRender(); }")
    page.mouse.move(700, 450)
    put(page, 1600, 1000)
    r = picture_on_screen(page, ctrl_v(page)["id"])
    check(r["w"] <= 1400 * 0.81 and r["h"] <= 900 * 0.81 and near(r["w"] / r["h"], 1.6, 0.03), f"at 400 %: {r}")
    step("1. reload; saved to a file and opened in another sheet")
    want = sorted((b["type"], b["w"], b["h"]) for b in boxes(page).values())
    wait_page_saved(s.host, page=page)
    reload(page)
    check(sorted((b["type"], b["w"], b["h"]) for b in boxes(page).values()) == want, f"{want}")
    page.on("dialog", lambda d: d.accept())
    with page.expect_download() as d:
        page.keyboard.press("Control+s")
    f = pathlib.Path(tempfile.mkdtemp(prefix="vthink-pi-")) / "pi.vthink.json"
    d.value.save_as(str(f))
    check(all(a.get("data") for a in json.loads(f.read_text(encoding="utf-8"))["attachments"].values()), "the pictures are in the file")
    page.goto(s.host.sheet_url("pi1b"))
    page.wait_for_function("() => window.VT && VT.app && VT.app.synced === true")
    page.click("#btn-file")
    with page.expect_file_chooser() as fc:
        page.click('.ctx-root [data-key="file-open"]')
    fc.value.set_files(str(f))
    page.wait_for_function("n => Object.keys(VT.app.model.doc.nodes).length === n", arg=len(want))
    check(sorted((b["type"], b["w"], b["h"]) for b in boxes(page).values()) == want, "the same boxes")
    page.evaluate("() => VT.app.fitAll()")
    for i in boxes(page):
        picture_on_screen(page, i)


# ---------- 2 ----------
def sec_mixed(s):
    page = open_page(s, "pi2")
    step("2. a picture copied in a browser (<img> next to it), out of a table cell: the picture")
    page.mouse.move(300, 200)
    put(page, 300, 200, html='<img src="https://example.com/a.png">')
    check(ctrl_v(page)["type"] == "image", "<img>")
    put(page, 300, 200, html='<table><tr><td><img src="a.png"></td></tr></table>')
    check(ctrl_v(page)["type"] == "image", "a table with nothing but the picture (one cell)")
    put(page, 300, 200, html='<table><tr><td><img src="a.png"></td><td></td></tr></table>')
    check(ctrl_v(page)["type"] == "image", "... two cells")
    step("2. cells of Excel (text, <table> and a picture): a table / the text, not the picture")
    page.mouse.move(900, 300)
    put(page, 300, 200, html="<table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>", text="a\tb\r\nc\td\r\n")
    t = ctrl_v(page)
    check(t["type"] == "table", "2 x 2 cells: a table")
    page.mouse.move(900, 600)
    put(page, 300, 200, html="<table><tr><td>hello</td></tr></table>", text="hello\r\n")
    t = ctrl_v(page)
    check(t["type"] == "text" and t["text"] == "hello", "one cell: its text")
    page.mouse.move(300, 600)
    put(page, 300, 200, html="<table><tr><td></td><td></td></tr></table>", text="\t\r\n")
    check(ctrl_v(page)["type"] == "table", "empty cells of Excel: still a table")
    put(page, 300, 200, html="<p>hi</p>", text="hi")
    check(ctrl_v(page)["type"] == "image", "text next to a picture (a shape of PowerPoint): the picture, as before")
    step("2. VThink's own boxes carry a picture too: the boxes come back")
    page.keyboard.press("Escape")
    n = mm.node_by_text(page, "hello")
    page.mouse.click(n["cx"], n["cy"])
    page.keyboard.press("Control+c")
    page.wait_for_function("async () => { const i = (await navigator.clipboard.read())[0]; return i.types.includes('image/png') && i.types.includes('text/plain') && (await (await i.getType('text/plain')).text()).trim() === 'hello'; }")
    page.mouse.move(600, 750)
    t = ctrl_v(page)
    check(t["type"] == "text" and t["text"] == "hello", f"{t}")
    step("2. while typing: nothing is put on the sheet, and it says why; a text goes into the box as always")
    page.keyboard.press("Enter")
    mm.editing(page)
    put(page)
    ctrl_v(page, 0)
    check("入力中" in toast(page, "画像を貼れません"), "the reason")
    page.evaluate("t => navigator.clipboard.writeText(t)", "もじ")
    page.keyboard.press("Control+v")
    page.keyboard.press("Enter")
    mm.editing(page, False)
    check(boxes(page)[t["id"]]["text"] == "helloもじ", f"{boxes(page)[t['id']]['text']}")
    step("2. over a plain group: on the sheet, as before")
    page.keyboard.press("Escape")
    page.evaluate("""() => { const A = VT.app; A.sel.clear(); [[150, 640], [420, 780]].forEach(p => A.sel.add('node', A.createNodeAt(p[0], p[1]))); A.groupSelection(); A.sel.clear(); A.requestRender(); }""")
    page.wait_for_timeout(200)
    page.mouse.move(285, 712)
    put(page, 60, 40)
    check(page.evaluate("() => VT.app.groupAt(VT.Attach.clientToWorld({ x: 285, y: 712 }))") != "root", "the mouse is over the group")
    check(ctrl_v(page)["parent"] == "root", "the picture is not in it")


# ---------- 3 ----------
def branch_to(page, nid):
    return page.evaluate("id => { const e = document.querySelector(`.mm-branch[data-topic=\"${id}\"]`); return e && VT.app.model.textOf(e.dataset.parent); }", nid)


def parent_text(page, nid):
    b = boxes(page)
    return b[b[nid]["tparent"]]["text"] if b[nid]["tparent"] else None


def in_map(page, b, parent, what):
    picture_on_screen(page, b["id"])
    check(b["type"] == "image" and parent_text(page, b["id"]) == parent and branch_to(page, b["id"]) == parent, f"{what}: a child of {parent_text(page, b['id'])}, with a branch")
    check(near(b["w"] / b["h"], 1.6, 0.02), f"ratio kept: {b['w']} x {b['h']}")
    check(not mm.overlaps(page), f"nothing overlaps: {mm.overlaps(page)}")


def sec_map(s):
    page = open_page(s, "pi3")
    mm.sample(page)
    step("3. a topic selected, the mouse far away: the picture is its child; one Ctrl+Z")
    mm.pick(page, "市場")
    page.mouse.move(1300, 850)
    put(page)
    b = ctrl_v(page)
    in_map(page, b, "市場", "selected")
    check(sel_ids(page) == [b["id"]], "it is selected")
    shot(page, "s11_3_child")
    mm.undo(page)
    mm.settle(page)
    check(mm.tree(page) == mm.SAMPLE_TREE and b["id"] not in boxes(page), f"as before the paste: {mm.tree(page)}")
    step("3. a folded topic selected: it opens")
    mm.pick(page, "技術")
    page.keyboard.press("Control+/")
    mm.settle(page)
    in_map(page, ctrl_v(page), "技術", "folded")
    mm.undo(page)
    mm.settle(page)
    check("電池" not in mm.drawn(page), "one Ctrl+Z: folded as before")
    mm.pick(page, "技術")
    page.keyboard.press("Control+/")
    mm.settle(page)
    step("3. nothing selected, the mouse in the frame: the topic near it; in both arrangements")
    for kind in ("right", "radial"):
        mm.pick(page, "画面")
        mm.arrange(page, kind)
        mm.settle(page)
        page.evaluate("() => { VT.app.sel.clear(); VT.app.requestRender(); }")
        n = mm.node_by_text(page, "画面")
        page.mouse.move(n["cx"], n["cy"])
        b = ctrl_v(page)
        in_map(page, b, "画面", f"near 画面 ({kind})")
        mm.undo(page)
        mm.settle(page)
        n = mm.node_by_text(page, "画面")
        step(f"3. a picture FILE dropped at the same place ({kind}): the same result; two at once are brothers")
        before = boxes(page)
        drop_files(page, n["cx"], n["cy"], [("one.png", "image/png", PNG1), ("two.png", "image/png", PNG1)])
        page.wait_for_function("n => Object.keys(VT.app.model.doc.nodes).length === n", arg=len(before) + 2)
        mm.settle(page)
        new = [b for i, b in boxes(page).items() if i not in before]
        for b in new:
            in_map(page, b, "画面", "dropped")
        mm.undo(page)
        mm.undo(page)
        mm.settle(page)
        check(mm.tree(page) == mm.SAMPLE_TREE, f"two steps back: {mm.tree(page)}")
    step("3. the picture as a topic: typing does not open it, Tab = child, Enter = sibling, fold, drag, delete, reload")
    mm.pick(page, "市場")
    b = ctrl_v(page)
    pages = len(page.context.pages)
    page.keyboard.press("x")
    page.wait_for_timeout(300)
    check(len(page.context.pages) == pages and b["id"] in boxes(page), "a letter typed opens no tab")
    page.keyboard.press("Tab")
    mm.grow(page, ["説明", "<Enter>"])
    mm.editing(page, False)
    mm.settle(page)
    kid = mm.node_by_text(page, "説明")["id"]
    check(boxes(page)[kid]["tparent"] == b["id"], "Tab: a child of the picture")

    def pick_picture():
        page.evaluate("() => VT.app.fitAll()")  # (the map has grown under the tool palette)
        page.wait_for_timeout(300)
        r = picture_on_screen(page, b["id"])
        page.mouse.click(r["cx"], r["cy"])
        check(sel_ids(page) == [b["id"]], "the picture is selected")
        return r
    pick_picture()
    page.keyboard.press("Enter")
    mm.grow(page, ["弟", "<Enter>"])
    mm.editing(page, False)
    mm.settle(page)
    check(parent_text(page, mm.node_by_text(page, "弟")["id"]) == "市場" and not mm.overlaps(page), "Enter: a sibling")
    shot(page, "s11_3_family")
    pick_picture()
    page.keyboard.press("Control+/")
    mm.settle(page)
    check(boxes(page)[kid]["hidden"], "folded")
    page.keyboard.press("Control+/")
    mm.settle(page)
    page.keyboard.press("Escape")
    r, to = picture_on_screen(page, b["id"]), mm.node_by_text(page, "電池")
    page.mouse.move(r["cx"], r["cy"])
    page.mouse.down()
    page.mouse.move(r["cx"] + 8, r["cy"] + 4)
    page.mouse.move(to["cx"], to["cy"], steps=12)
    page.wait_for_timeout(100)
    page.mouse.up()
    mm.settle(page)
    check(parent_text(page, b["id"]) == "電池" and boxes(page)[kid]["tparent"] == b["id"] and not mm.overlaps(page), "dragged onto 電池, with its child")
    want = mm.tree(page)
    wait_page_saved(s.host, page=page)
    reload(page)
    mm.settle(page)
    check(mm.tree(page) == want and not mm.overlaps(page), f"after a reload: {want}")
    in_map(page, boxes(page)[b["id"]], "電池", "after a reload")
    pick_picture()
    page.keyboard.press("Delete")
    page.wait_for_function("id => !VT.app.model.doc.nodes[id]", arg=b["id"])
    check(kid not in boxes(page), "deleted with its child")
    mm.undo(page)
    page.wait_for_function("id => !!VT.app.model.doc.nodes[id]", arg=b["id"])
    check(mm.tree(page) == want, "and back")
    step("3. nothing selected, the mouse outside the frame: on the sheet")
    page.keyboard.press("Escape")
    page.evaluate("() => VT.app.sel.clear()")
    page.mouse.move(1330, 860)
    check(page.evaluate("() => VT.app.groupAt(VT.Attach.clientToWorld({ x: 1330, y: 860 }))") == "root", "outside")
    x = ctrl_v(page)
    check(x["parent"] == "root" and not x["tparent"] and mm.tree(page) == want, "an ordinary picture")


# ---------- 4 ----------
def sec_errors(s):
    page = open_page(s, "pi4")
    page.mouse.move(600, 400)
    put(page)
    step("4. too large: the limit is named")
    page.evaluate("() => { VT.Attach._max = VT.Attach.maxBytes; VT.Attach.maxBytes = 500; }")
    ctrl_v(page, 0)
    print("  " + toast(page, "大きすぎて貼れません"))
    page.evaluate("() => { VT.Attach.maxBytes = VT.Attach._max; }")
    step("4. the request gets no answer: the reason in words, nothing half-made; afterwards the same Ctrl+V works")
    s.errors.allow(r"/blob\?sheet=", "the upload is cut on purpose")
    page.route("**/blob?*", lambda r: r.abort())
    ctrl_v(page, 0)
    print("  " + toast(page, "途中で切れたか"))
    shot(page, "s11_4_cut")
    page.unroute("**/blob?*")
    picture_on_screen(page, ctrl_v(page)["id"])


SECTIONS = {"1": sec_sheet, "2": sec_mixed, "3": sec_map, "4": sec_errors}


def run():
    for k in sys.argv[1:] or SECTIONS:
        with session("s11") as s:
            SECTIONS[k](s)
    print("\nALL STEPS PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(run())
