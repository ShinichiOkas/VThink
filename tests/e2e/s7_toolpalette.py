"""S7 E2E: the left tool palette (web/js/toolpalette.js), two people, the real mouse.

The help text at the bottom of the page is gone. A vertical palette on the left lists a button for the select tool, for EVERY
creatable kind of the kind registry (built from it), and for 表 / 枠 / 線 / アイコン. Alice presses a kind's button and clicks the
sheet: a node of that kind is placed at the click (and its text editor opens); Bob sees it. 枠: press, drag a rectangle ->
a frame. 線: press, click a box, click another box -> a line. Esc and the 選択 button go back to select; Shift+click on a
kind's button keeps the tool for several in a row; アイコン opens the icon palette; the right-click menu still works.

Run: .venv\\Scripts\\python tests/e2e/s7_toolpalette.py   (free port + temp data dir)
Screenshots go to tests/e2e/out/s7_toolpalette_*.png.
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join
from lib import quiet
from stage1_smoke import OUT, check, step, wait_editor
from stage3_groups import wait_js

SHEET = "toolpalette"
VIEW = {"width": 1600, "height": 1000}
errors = []


def shot(page, name):
    p = OUT / f"s7_toolpalette_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def tool(page, key, shift=False):
    page.locator(f'#tool-palette .tp-btn[data-tool="{key}"]').click(modifiers=["Shift"] if shift else [])
    time.sleep(0.05)


def active_tool(page):
    return page.evaluate("() => { const b = document.querySelector('#tool-palette .tp-btn.on'); return b ? b.dataset.tool : null; }")


def nodes_of(page):
    """{id: kind name} of every node on the sheet."""
    return page.evaluate("() => { const N = VT.app.model.doc.nodes, o = {}; for (const i in N) o[i] = VT.Kinds.get(N[i]).name; return o; }")


def new_of(page, before):
    now = nodes_of(page)
    return {i: k for i, k in now.items() if i not in before}


def node_center(page, nid):
    return page.evaluate(
        """id => { const e = document.querySelector(`.node[data-node-id="${id}"] .box`); const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", nid)


def finish_edit(page, text=None):
    """After a placement the editor is open on the new node: type (if given) and commit."""
    if text is None:  # a kind with nothing to type (分岐点): the editor may stay closed
        time.sleep(0.15)
        if page.evaluate("VT.app.editor.isEditing()"):
            page.keyboard.press("Escape")
        return
    wait_editor(page)
    if text:
        page.keyboard.type(text)
    page.keyboard.press("Escape")  # Esc commits the edit (Enter would be a new line in a doc / class)
    page.wait_for_function("document.activeElement && document.activeElement.id !== 'editor'")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            pa = browser.new_context(viewport=VIEW).new_page()
            pb = browser.new_context(viewport=VIEW).new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, url, "Alice")
            join(pb, url, "Bob")

            step("the bottom help text is gone; the palette stands on the left, built from the kind registry")
            check(pa.locator("#help, .help").count() == 0, "no help element on the page")
            check("空白をダブルクリック" not in pa.inner_text("body"), "no operation text on the page")
            pal = pa.locator("#tool-palette")
            check(pal.is_visible(), "the tool palette is visible")
            bb = pal.bounding_box()
            check(bb["x"] < 20 and bb["width"] < 80 and bb["height"] > 200, f"a narrow vertical bar at the left edge: {bb}")
            keys = pa.evaluate("() => Array.from(document.querySelectorAll('#tool-palette .tp-btn')).map(b => b.dataset.tool)")
            kinds = pa.evaluate("() => VT.Kinds.names().filter(n => VT.Kinds.get(n).creatable)")
            want = ["select"] + ["kind-" + k for k in kinds] + ["table", "frame", "kind-mindmap", "draw-line", "draw-polygon", "draw-polyline", "link", "icons"]
            check(keys == want, f"buttons = select + every creatable kind {kinds} + table/frame + the drawing tools (直線/多角形/折れ線) + link/icons: {keys}")
            check(len(kinds) >= 7, f"the registry has {len(kinds)} creatable kinds (text, memo, doc, class, pill, chevron, junction ...)")
            tips = pa.evaluate("() => Array.from(document.querySelectorAll('#tool-palette .tp-btn')).map(b => b.title)")
            check(all(t and any(ord(c) > 127 for c in t) for t in tips), "every button has a Japanese tooltip")
            check(active_tool(pa) == "select", "the select tool is the active one at first")
            shot(pa, "01_palette")

            step("press a kind's button, click the sheet: that kind is placed at the click, the editor opens, Bob sees it")
            placed = {}
            for i, kind in enumerate(kinds):
                before = nodes_of(pa)
                x, y = 420 + (i % 4) * 230, 160 + (i // 4) * 160
                tool(pa, "kind-" + kind)
                check(active_tool(pa) == "kind-" + kind, f"{kind}: the button is lit while armed")
                check(pa.evaluate("document.getElementById('canvas').classList.contains('tool-armed')"), f"{kind}: the sheet shows the placing cursor")
                pa.mouse.click(x, y)
                made = new_of(pa, before)
                check(list(made.values()) == [kind], f"{kind}: exactly one node of that kind was made ({made})")
                nid = list(made)[0]
                placed[kind] = nid
                c = node_center(pa, nid)
                check(abs(c["x"] - x) < 3 and abs(c["y"] - y) < 3, f"{kind}: centred on the click ({c['x']:.0f},{c['y']:.0f} vs {x},{y})")
                check(active_tool(pa) == "select", f"{kind}: one-shot, back to the select tool")
                finish_edit(pa, None if kind == "junction" else kind + "!")
            wait_js(pb, "n => Object.keys(VT.app.model.doc.nodes).length === n", len(kinds))
            check(sorted(nodes_of(pb).values()) == sorted(kinds), "Bob sees all of them with the right kinds")
            check(pa.evaluate("id => VT.app.model.textOf(id)", placed["memo"]) == "memo!", "typed text went into the memo")
            shot(pa, "02_placed_kinds")

            step("Esc and the 選択 button leave the tool without placing; a plain click then only selects")
            n0 = len(nodes_of(pa))
            tool(pa, "kind-memo")
            pa.keyboard.press("Escape")
            check(active_tool(pa) == "select", "Esc: back to the select tool")
            pa.mouse.click(700, 700)
            check(len(nodes_of(pa)) == n0, "Esc: the next click placed nothing")
            tool(pa, "kind-doc")
            tool(pa, "select")
            pa.mouse.click(700, 700)
            check(active_tool(pa) == "select" and len(nodes_of(pa)) == n0, "the 選択 button: nothing placed either")

            step("Shift+click on a kind's button keeps the tool: several in a row, Esc ends")
            before = nodes_of(pa)
            tool(pa, "kind-pill", shift=True)
            pa.mouse.click(1100, 640)
            finish_edit(pa, "p1")
            check(active_tool(pa) == "kind-pill", "still armed after the first")
            pa.mouse.click(1250, 640)
            finish_edit(pa, "p2")
            pa.keyboard.press("Escape")
            check(active_tool(pa) == "select", "Esc ends the repeat")
            check(sorted(new_of(pa, before).values()) == ["pill", "pill"], "two pills placed")

            step("表: press, click -> a 3x3 table at the click")
            before = nodes_of(pa)
            tool(pa, "table")
            pa.mouse.click(450, 520)
            made = new_of(pa, before)
            check(len(made) >= 1 and active_tool(pa) == "select", f"a table was made and the tool reset ({made})")
            check(pa.evaluate("() => document.querySelectorAll('[data-tb=\"cell\"]').length") >= 9, "its 9 cells are drawn")

            step("枠: press, drag a rectangle -> a frame; the button lights while armed and goes back after")
            before = nodes_of(pa)
            tool(pa, "frame")
            check(active_tool(pa) == "frame", "the frame button is lit")
            pa.mouse.move(800, 480)
            pa.mouse.down()
            pa.mouse.move(900, 540, steps=6)
            pa.mouse.move(1050, 600, steps=6)
            pa.mouse.up()
            made = new_of(pa, before)
            check(list(made.values()) == ["group"], f"one frame (group) was made ({made})")
            fr = pa.evaluate("id => { const n = VT.app.model.doc.nodes[id]; return {fixed: !!n.fixed, w: n.w, h: n.h}; }", list(made)[0])
            check(fr["fixed"] and abs(fr["w"] - 250) < 4 and abs(fr["h"] - 120) < 4, f"manual frame of the dragged size {fr}")
            time.sleep(0.1)
            check(active_tool(pa) == "select", "back to the select tool after drawing")
            tool(pa, "frame")
            pa.keyboard.press("Escape")
            time.sleep(0.1)
            check(active_tool(pa) == "select" and not pa.evaluate("VT.app.frames.isArmed()"), "Esc disarms the frame tool")
            tool(pa, "frame")
            tool(pa, "kind-memo")
            check(not pa.evaluate("VT.app.frames.isArmed()") and active_tool(pa) == "kind-memo", "switching tools disarms the frame tool")
            pa.keyboard.press("Escape")

            step("線: press, click a box, click another box -> a line between them")
            a, b = placed["memo"], placed["doc"]
            e0 = pa.evaluate("Object.keys(VT.app.model.doc.edges).length")
            tool(pa, "link")
            ca = node_center(pa, a)
            pa.mouse.click(ca["x"], ca["y"])
            check(active_tool(pa) == "select" and pa.evaluate("VT.app.interaction.mode") == "link", "the line follows the pointer (mode link), tool reset")
            cb = node_center(pa, b)
            pa.mouse.move(cb["x"] - 30, cb["y"], steps=5)
            pa.mouse.click(cb["x"], cb["y"])
            ed = pa.evaluate("() => Object.values(VT.app.model.doc.edges).map(e => [e.from.nodeId, e.to.nodeId])")
            check(len(ed) == e0 + 1 and [a, b] in ed, f"a line memo -> doc was made {ed}")
            wait_js(pb, "n => Object.keys(VT.app.model.doc.edges).length === n", e0 + 1)
            tool(pa, "link")
            pa.mouse.click(1500, 900)  # empty sheet: no source
            check(active_tool(pa) == "link", "a click on empty space keeps the line tool waiting for a source box")
            pa.keyboard.press("Escape")
            check(active_tool(pa) == "select", "Esc leaves the line tool")

            step("アイコン opens the icon palette; the right-click menu is still there")
            tool(pa, "icons")
            pa.wait_for_selector("#icon-panel", state="visible", timeout=4000)
            tool(pa, "icons")
            time.sleep(0.1)
            check(not pa.locator("#icon-panel").is_visible(), "the button toggles the icon palette")
            pa.mouse.click(1300, 900, button="right")
            pa.wait_for_selector(".ctx-menu", state="visible", timeout=4000)
            check(pa.locator('.ctx-item[data-key="create-memo"]').count() == 1, "the right-click menu still offers メモを作る")
            pa.keyboard.press("Escape")
            time.sleep(0.1)

            shot(pa, "03_after")
            quiet(pa, 400)  # a time.sleep would deliver no page event to the listeners
            errs = list(errors)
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
        if errors:
            print("page errors:", errors)
        sys.exit(1)
