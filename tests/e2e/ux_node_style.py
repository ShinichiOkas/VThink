"""UX E2E: font / text colour / background / frame of boxes from the right-click menu. Alice and Bob.

Alice right-clicks a box -> フォント▶書体▶明朝, 太字, 下線, 文字色 赤, 背景色 黄, 枠線 青 / 破線 / 極太:
the computed styles are checked for both and screenshots are taken. サイズ 超特大 grows the box and an
attached line still ends on its outline. Two selected boxes change in ONE action (one Ctrl+Z). Avatars
share the text style but not the frame. An edge gets a colour. An untouched box keeps the original look.
After a server restart everything is still there.
Screenshots: tests/e2e/out/ux_node_*.png.

Run: .venv\\Scripts\\python tests/e2e/ux_node_style.py
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join, reload, restart_noise
from lib import wait_page_saved
from stage1_smoke import OUT, check, edges, handle_center, node_by_text, on_border, step
from stage3_groups import box, click_empty, make_box, wait_js, watch_errors, errors
from ux_menu_groups import choose, item, rclick, shot as _shot

SHEET = "uxnode"
VIEW = {"width": 1600, "height": 1000}


def shot(page, name):
    _shot(page, "node_" + name)


def look(page, nid):
    """Computed look of a box: frame + text."""
    return page.evaluate(
        """id => { const g = document.querySelector(`.node[data-node-id="${id}"]`);
                  const b = getComputedStyle(g.querySelector('.box')), t = getComputedStyle(g.querySelector('.label'));
                  const n = VT.app.model.node(id);
                  return {fill: b.fill, stroke: b.stroke, sw: b.strokeWidth, dash: b.strokeDasharray,
                          family: t.fontFamily, size: t.fontSize, weight: t.fontWeight, fstyle: t.fontStyle,
                          deco: t.textDecorationLine, tfill: t.fill, w: n.w, h: n.h}; }""", nid)


def checked(page, *keys):
    return [k for k in keys if item(page, k).locator(".ctx-check").inner_text().strip() == "✓"]


def mattr(page, nid, k):
    return page.evaluate("([id, k]) => { const n = VT.app.model.node(id); return n[k] === undefined ? null : n[k]; }", [nid, k])


def cattr(page, nid, k):
    return page.evaluate("([id, k]) => { const c = VT.app.model.doc.contents[VT.app.model.node(id).contentId]; return c[k] === undefined ? null : c[k]; }", [nid, k])


def rbox(page, nid):
    b = box(page, nid)
    rclick(page, b["cx"], b["cy"])


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-uxnode-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport=VIEW)
            cb = browser.new_context(viewport=VIEW)
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, url, "Alice")
            join(pb, url, "Bob")

            step("Alice draws A, B, C and a line A -> B; C stays untouched")
            make_box(pa, 300, 250, "Hello")
            make_box(pa, 760, 250, "World")
            make_box(pa, 300, 560, "Third")
            ids = {n: node_by_text(pa, n)["id"] for n in ("Hello", "World", "Third")}
            A, B, C = ids["Hello"], ids["World"], ids["Third"]
            ba, bb = node_by_text(pa, "Hello"), node_by_text(pa, "World")
            pa.mouse.move(ba["cx"], ba["cy"], steps=3)
            h = handle_center(pa, A, "e")
            pa.mouse.move(h["x"], h["y"], steps=2)
            pa.mouse.down()
            pa.mouse.move(bb["cx"] - 5, bb["cy"], steps=12)
            pa.mouse.up()
            click_empty(pa)
            wait_js(pb, "n => Object.keys(VT.app.model.doc.edges).length === n", 1)
            base = look(pa, C)
            check(base["fill"] == "rgb(255, 255, 255)" and base["stroke"] == "rgb(85, 85, 85)" and base["sw"] == "1.2px" and base["dash"] == "none", f"untouched box keeps the original frame {base}")
            check(base["size"] == "14px" and base["weight"] == "400" and base["fstyle"] == "normal" and base["deco"] == "none" and base["tfill"] == "rgb(34, 34, 34)", f"... and the original text look {base}")
            check(pa.evaluate("id => { const n = VT.app.model.node(id); const m = VT.Text.measure('Third'); return n.w === m.w && n.h === m.h; }", C), "... and the original box size")
            shot(pa, "untouched")

            step("right-click A -> menu has フォント / 文字色 / 背景色 / 枠線")
            rbox(pa, A)
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check(all(x in labels for x in ("フォント", "文字色", "背景色", "枠線")), f"box menu {labels}")
            item(pa, "font").hover()
            item(pa, "font-family").hover()
            shot(pa, "menu_font")
            check(checked(pa, "font-ui", "font-gothic", "font-mincho", "font-mono", "font-hand") == ["font-ui"], "書体: 標準 is checked")
            choose(pa, "font", "font-family", "font-mincho")
            rbox(pa, A)
            choose(pa, "font", "deco-bold")
            rbox(pa, A)
            choose(pa, "font", "deco-underline")
            rbox(pa, A)
            choose(pa, "tcolor", "tcolor-4")
            rbox(pa, A)
            choose(pa, "bg", "bg-6")
            rbox(pa, A)
            choose(pa, "border", "border-color", "bcolor-9")
            rbox(pa, A)
            choose(pa, "border", "border-style", "bstyle-dashed")
            rbox(pa, A)
            choose(pa, "border", "border-width", "bwidth-6")
            click_empty(pa)
            wait_js(pb, "id => VT.app.model.node(id).bwidth === 6", A)
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                lk = look(p, A)
                check("Mincho" in lk["family"] or "serif" in lk["family"], f"{who}: font-family {lk['family'][:50]}")
                check(lk["weight"] == "700" and "underline" in lk["deco"], f"{who}: bold + underline ({lk['weight']}, {lk['deco']})")
                check(lk["tfill"] == "rgb(229, 72, 77)", f"{who}: text colour red {lk['tfill']}")
                check(lk["fill"] == "rgb(245, 197, 24)", f"{who}: background yellow {lk['fill']}")
                check(lk["stroke"] == "rgb(43, 125, 233)" and lk["sw"] == "6px" and lk["dash"] not in ("none", ""), f"{who}: frame blue / 6px / dashed {lk['stroke']} {lk['sw']} {lk['dash']}")
            shot(pa, "styled_alice")
            shot(pb, "styled_bob")
            rbox(pa, A)
            item(pa, "font").hover()
            check(checked(pa, "deco-bold", "deco-italic", "deco-underline", "deco-strike") == ["deco-bold", "deco-underline"], "太字 and 下線 are checked, 斜体 / 取り消し線 are not")
            item(pa, "font-family").hover()
            check(checked(pa, "font-ui", "font-mincho") == ["font-mincho"], "書体: 明朝 is checked")
            item(pa, "bg").hover()
            check(checked(pa, "bg-6") == ["bg-6"], "背景色: 黄 is checked")
            item(pa, "border").hover()
            item(pa, "border-style").hover()
            check(checked(pa, "bstyle-solid", "bstyle-dashed", "bstyle-dotted") == ["bstyle-dashed"], "枠線の線種: 破線 is checked")
            shot(pa, "menu_border")
            choose(pa, "font", "deco-underline")  # toggle off
            check(cattr(pa, A, "underline") is None, "下線 toggled off removes the attribute")
            click_empty(pa)

            step("editing a styled box: the editor uses the same font")
            b0 = box(pa, A)
            pa.mouse.dblclick(b0["cx"], b0["cy"])
            from stage1_smoke import wait_editor
            wait_editor(pa)
            ed = pa.evaluate("(() => { const s = getComputedStyle(document.getElementById('editor')); return [s.fontFamily, s.fontWeight, s.color]; })()")
            check(("Mincho" in ed[0] or "serif" in ed[0]) and ed[1] == "700" and ed[2] == "rgb(229, 72, 77)", f"the editor shows the box's font / weight / colour {ed}")
            pa.keyboard.press("Escape")
            click_empty(pa)

            step("サイズ 超特大: the box grows, the attached line still ends on its outline; one Ctrl+Z restores size and font")
            w0, h0 = look(pa, A)["w"], look(pa, A)["h"]
            rbox(pa, A)
            choose(pa, "font", "font-size", "fsize-32")
            wait_js(pb, "id => VT.app.model.doc.contents[VT.app.model.node(id).contentId].fsize === 32", A)
            click_empty(pa)
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                lk = look(p, A)
                check(lk["size"] == "32px" and lk["w"] >= w0 and lk["h"] > h0, f"{who}: 32px, box grew {w0:.0f}x{h0:.0f} -> {lk['w']:.0f}x{lk['h']:.0f}")
                e = [x for x in edges(p)][0]
                check(on_border(box(p, A), e["x1"], e["y1"], tol=5), f"{who}: the line still starts on A's outline ({e['x1']:.0f},{e['y1']:.0f})")
            shot(pa, "size32")
            pa.keyboard.press("Control+z")
            wait_js(pb, "id => VT.app.model.doc.contents[VT.app.model.node(id).contentId].fsize === undefined", A)
            lk = look(pa, A)
            check(lk["size"] == "14px" and abs(lk["w"] - w0) < 0.5 and abs(lk["h"] - h0) < 0.5, "one Ctrl+Z: size and box are back")
            check(cattr(pa, A, "font") == "mincho" and cattr(pa, A, "bold") is True, "... and nothing else was undone")

            step("two selected boxes, ONE menu action, ONE Ctrl+Z")
            pa.mouse.click(box(pa, B)["cx"], box(pa, B)["cy"])
            pa.keyboard.down("Shift")
            pa.mouse.click(box(pa, C)["cx"], box(pa, C)["cy"])
            pa.keyboard.up("Shift")
            check(len(pa.evaluate("VT.app.selectedNodeIds()")) == 2, "two boxes selected")
            rbox(pa, C)
            check(len(pa.evaluate("VT.app.selectedNodeIds()")) == 2, "right-click on a selected box keeps both selected")
            item(pa, "bg").hover()
            check(checked(pa, "bg-0") == ["bg-0"], "背景色: both are 標準 -> 標準 checked")
            choose(pa, "bg", "bg-7")
            wait_js(pb, "ids => ids.every(i => VT.app.model.node(i).bg === '#30a46c')", [B, C])
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                check(look(p, B)["fill"] == "rgb(48, 164, 108)" and look(p, C)["fill"] == "rgb(48, 164, 108)", f"{who}: both boxes green")
            rbox(pa, B)
            choose(pa, "font", "deco-italic")
            wait_js(pb, "ids => ids.every(i => VT.app.model.doc.contents[VT.app.model.node(i).contentId].italic === true)", [B, C])
            shot(pa, "two_boxes")
            pa.keyboard.press("Control+z")  # the italic step only
            wait_js(pb, "ids => ids.every(i => VT.app.model.doc.contents[VT.app.model.node(i).contentId].italic === undefined)", [B, C])
            check(mattr(pa, B, "bg") == "#30a46c" and mattr(pa, C, "bg") == "#30a46c", "Ctrl+Z undid only the last action")
            pa.keyboard.press("Control+z")
            wait_js(pb, "ids => ids.every(i => VT.app.model.node(i).bg === undefined)", [B, C])
            check(mattr(pa, B, "bg") is None and mattr(pa, C, "bg") is None, "one more Ctrl+Z reverts both boxes' background")
            check(look(pa, C)["fill"] == "rgb(255, 255, 255)", "C is back to the original look")
            click_empty(pa)

            step("avatars: the text style is shared, the frame is independent")
            pa.mouse.click(box(pa, C)["cx"], box(pa, C)["cy"])
            rbox(pa, C)
            choose(pa, "avatar")
            av = pa.evaluate("id => VT.app.avatarsOf(id)", C)
            check(len(av) == 2, f"two avatars {av}")
            C2 = [x for x in av if x != C][0]
            click_empty(pa)
            rbox(pa, C)
            choose(pa, "font", "deco-bold")
            rbox(pa, C)
            choose(pa, "border", "border-color", "bcolor-4")
            click_empty(pa)
            wait_js(pb, "id => VT.app.model.doc.contents[VT.app.model.node(id).contentId].bold === true", C2)
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                check(look(p, C2)["weight"] == "700", f"{who}: the other avatar is bold too (text style is shared)")
                check(look(p, C)["stroke"] == "rgb(229, 72, 77)" and look(p, C2)["stroke"] != "rgb(229, 72, 77)", f"{who}: only C has the red frame ({look(p, C2)['stroke']})")
            check(mattr(pa, C2, "bcolor") is None, "the avatar's node has no bcolor")
            shot(pa, "avatars")

            step("a line gets a colour from its menu")
            e = edges(pa)[0]
            rclick(pa, e["x1"] + (e["x2"] - e["x1"]) * 0.5, e["y1"] + (e["y2"] - e["y1"]) * 0.5)
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check("色" in labels, f"line menu has 色 {labels}")
            choose(pa, "ecolor", "ecolor-9")
            eid = e["id"]
            wait_js(pb, "id => VT.app.model.edge(id).color === '#2b7de9'", eid)
            click_empty(pa)
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                sc = p.evaluate("id => [getComputedStyle(document.querySelector(`.edge[data-edge-id=\"${id}\"] .stroke`)).stroke, getComputedStyle(document.querySelector(`.edge[data-edge-id=\"${id}\"] .arrow`)).fill]", eid)
                check(sc == ["rgb(43, 125, 233)", "rgb(43, 125, 233)"], f"{who}: the line and its arrowhead are blue {sc}")
            shot(pb, "edge_color")

            step("restart the server -> everything persists; the untouched look is unchanged")
            want = {i: look(pa, i) for i in (A, B, C, C2)}
            wait_page_saved(host, page=pa)  # the host has written it (a kill does not save)
            port = host.port
            host.stop()
            host = Host(tmp, port).start()
            reload(pa)
            for i in (A, B, C, C2):
                check(look(pa, i) == want[i], f"{i} looks the same after the restart")
            lk = look(pa, B)
            check(lk["fill"] == "rgb(255, 255, 255)" and lk["sw"] == "1.2px" and lk["size"] == "14px", "the untouched box is still the original look")
            check(look(pa, A)["stroke"] == "rgb(43, 125, 233)" and cattr(pa, A, "font") == "mincho", "A's styling persisted")
            shot(pa, "after_restart")

            errs = [x for x in errors if not restart_noise(x)]
            check(not errs, f"no page errors: {errs}")
            print("\nALL STEPS PASSED")
            return 0
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        sys.exit(run())
    except AssertionError as e:
        print("\nFAILED:", e, flush=True)
        sys.exit(1)
