"""S7 E2E: line and polygon nodes (marks), two people, real mouse and keys.

Alice picks 直線 in the tool palette and drags: a line node (kind 'line', two vertices) appears for Bob too. Its end
handles reshape it, the stroke selects / moves it, Shift snaps 15 degrees, Ctrl+Z / Ctrl+Y work for both. A plain
click makes a default line. 多角形: click the vertices, close with the first vertex / double-click (the double-click must
NOT make a box or open an editor) / Enter; 折れ線 stays open; Esc cancels; Backspace takes a vertex back. A selected
polygon has vertex handles (drag), side handles (press+drag = a new vertex) and corner handles (scale); double-click on a
vertex and the menu delete it. Lines (edges) attach to the OUTLINE of a mark and follow it. Save / load keeps the points.

Run: .venv\\Scripts\\python tests/e2e/s7_shapes.py   (free port + temp data dir)
Screenshots go to tests/e2e/out/s7_shapes_*.png.
"""
import math
import shutil
import sys
import tempfile

from playwright.sync_api import sync_playwright

from host import Host, join
from stage1_smoke import OUT, check, step

SHEET = "shapes"
errors = []


def shot(page, name):
    p = OUT / f"s7_shapes_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def tool(page, key, shift=False):
    page.locator(f'#tool-palette .tp-btn[data-tool="{key}"]').click(modifiers=["Shift"] if shift else [])


def active_tool(page):
    return page.evaluate("() => { const b = document.querySelector('#tool-palette .tp-btn.on'); return b ? b.dataset.tool : null; }")


def nodes_of(page, kind=None):
    """{id: {type, x, y, w, h, pts (world), parent}} of every node (of that kind) in the model."""
    return page.evaluate(
        """kind => { const out = {}; const N = VT.app.model.doc.nodes;
            for (const id in N) { const n = N[id]; if (kind && n.type !== kind) continue;
                out[id] = {type: n.type, x: n.x, y: n.y, w: n.w, h: n.h, parent: n.parent, open: !!n.open, arrow: n.arrow || '',
                    world: (n.type === 'line' || n.type === 'polygon') ? VT.Shapes.world(n).map(p => [p.x, p.y]) : null}; }
            return out; }""", kind)


def new_ids(page, before, kind=None):
    return [i for i in nodes_of(page, kind) if i not in before]


def w2s(page, x, y):
    """World -> client (screen) coordinates."""
    c = page.evaluate("() => VT.app.camera")
    return x * c["k"] + c["x"], y * c["k"] + c["y"]


def s2w(page, x, y):
    c = page.evaluate("() => VT.app.camera")
    return (x - c["x"]) / c["k"], (y - c["y"]) / c["k"]


def near(a, b, tol=1.5):
    return abs(a - b) <= tol


def selected(page):
    return page.evaluate("() => Object.keys(VT.app.ui.selection.nodes)")


def handles(page, cls="shape-pt"):
    return page.evaluate(
        """cls => Array.from(document.querySelectorAll('#layer-shape-pts .' + cls)).map(c => {
            const r = c.getBoundingClientRect(); return {idx: +c.dataset.idx, x: r.x + r.width / 2, y: r.y + r.height / 2}; })""", cls)


def undo(page):
    page.keyboard.press("Control+z")


def redo(page):
    page.keyboard.press("Control+y")


def settle(page, ms=150):
    page.wait_for_timeout(ms)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7sh-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport={"width": 1280, "height": 800})
            cb = browser.new_context(viewport={"width": 1280, "height": 800})
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, url, "Alice")
            join(pb, url, "Bob")
            pb.wait_for_function("document.querySelectorAll('#people .chip').length === 2")

            # ------------------------------------------------------------------ 1. the line
            step("the palette has 直線 / 多角形 / 折れ線 (between 枠 and 線)")
            keys = pa.evaluate("() => Array.from(document.querySelectorAll('#tool-palette .tp-btn')).map(b => b.dataset.tool)")
            check(keys[-6:] == ["frame", "draw-line", "draw-polygon", "draw-polyline", "link", "icons"], f"palette keys: {keys}")

            step("Alice presses 直線 and drags (300,300) -> (520,380): one line node, selected, Bob sees it")
            tool(pa, "draw-line")
            check(active_tool(pa) == "draw-line", "the 直線 button is lit")
            check(pa.evaluate("document.getElementById('canvas').classList.contains('tool-armed')"), "the sheet shows the placing cursor")
            before = nodes_of(pa)
            pa.mouse.move(300, 300)
            pa.mouse.down()
            pa.mouse.move(420, 340, steps=6)
            check(pa.evaluate("document.querySelectorAll('#layer-shape-draw path').length") > 0, "a preview is drawn while dragging")
            pa.mouse.move(520, 380, steps=6)
            pa.mouse.up()
            made = new_ids(pa, before)
            check(len(made) == 1, f"exactly one node was made: {made}")
            lid = made[0]
            n = nodes_of(pa)[lid]
            check(n["type"] == "line" and len(n["world"]) == 2, f"it is a 'line' with two vertices: {n}")
            (x1, y1), (x2, y2) = n["world"]
            sx1, sy1 = w2s(pa, x1, y1)
            sx2, sy2 = w2s(pa, x2, y2)
            check(near(sx1, 300) and near(sy1, 300) and near(sx2, 520) and near(sy2, 380), f"the ends are where she pressed / released ({sx1:.0f},{sy1:.0f})-({sx2:.0f},{sy2:.0f})")
            check(selected(pa) == [lid], "the new line is selected")
            check(active_tool(pa) == "select", "one-shot: back to the select tool")
            pb.wait_for_function("id => !!VT.app.model.doc.nodes[id]", arg=lid)
            check(nodes_of(pb)[lid]["world"] == n["world"], "Bob has the same vertices")
            check(not pa.evaluate("!!document.querySelector('#editor') && document.querySelector('#editor').style.display !== 'none'"), "no text editor opened")
            hs = handles(pa)
            check(len(hs) == 2, f"a selected line shows two end handles: {hs}")
            shot(pa, "01_line")

            step("dragging an END HANDLE reshapes it: end 2 -> (560, 300)")
            h2 = [h for h in handles(pa) if h["idx"] == 1][0]
            pa.mouse.move(h2["x"], h2["y"])
            pa.mouse.down()
            pa.mouse.move(540, 330, steps=5)
            pa.mouse.move(560, 300, steps=5)
            pb.wait_for_selector("#layer-locks .lock-outline")
            pa.mouse.up()
            n = nodes_of(pa)[lid]
            ex, ey = w2s(pa, *n["world"][1])
            check(near(ex, 560) and near(ey, 300), f"end 2 follows the pointer ({ex:.0f},{ey:.0f})")
            sx, sy = w2s(pa, *n["world"][0])
            check(near(sx, 300) and near(sy, 300), "end 1 stays")
            settle(pa)
            check(nodes_of(pb)[lid]["world"] == n["world"], "Bob sees the reshaped line")
            pb.wait_for_function("document.querySelectorAll('#layer-locks .lock-outline').length === 0")
            check(True, "the lock is released")

            step("Ctrl+Z puts the end back, Ctrl+Y again (both clients)")
            undo(pa)
            settle(pa)
            sx2, sy2 = w2s(pa, *nodes_of(pa)[lid]["world"][1])
            check(near(sx2, 520) and near(sy2, 380), f"undo: end 2 back at (520,380) ({sx2:.0f},{sy2:.0f})")
            check(nodes_of(pb)[lid]["world"] == nodes_of(pa)[lid]["world"], "Bob follows the undo")
            redo(pa)
            settle(pa)
            sx2, sy2 = w2s(pa, *nodes_of(pa)[lid]["world"][1])
            check(near(sx2, 560) and near(sy2, 300), "redo: end 2 at (560,300) again")

            step("clicking the STROKE selects the line (not its bounding box); empty bbox space does not")
            pa.mouse.click(700, 600)  # empty
            check(selected(pa) == [], "nothing selected")
            mx, my = (300 + 560) / 2, (300 + 300) / 2
            pa.mouse.click(mx, my + 2)  # on the stroke (horizontal now)
            check(selected(pa) == [lid], "a click on the stroke selects it")
            pa.mouse.click(700, 600)
            pa.mouse.click(430, 345)  # inside the bbox? the line is horizontal at y=300: 45 px off
            check(selected(pa) == [], "a click 45px beside the line selects nothing")

            step("dragging the stroke moves the whole line (and Bob sees it)")
            before_w = nodes_of(pa)[lid]["world"]
            pa.mouse.move(430, 301)
            pa.mouse.down()
            pa.mouse.move(470, 361, steps=6)
            pa.mouse.up()
            after_w = nodes_of(pa)[lid]["world"]
            check(near(after_w[0][0] - before_w[0][0], 40) and near(after_w[0][1] - before_w[0][1], 60) and near(after_w[1][0] - before_w[1][0], 40), f"moved by (40,60): {before_w} -> {after_w}")
            settle(pa)
            check(nodes_of(pb)[lid]["world"] == after_w, "Bob sees the move")

            step("Shift while dragging a handle snaps to 15 degrees")
            h2 = [h for h in handles(pa) if h["idx"] == 1][0]
            h1 = [h for h in handles(pa) if h["idx"] == 0][0]
            pa.mouse.move(h2["x"], h2["y"])
            pa.mouse.down()
            pa.keyboard.down("Shift")
            pa.mouse.move(h1["x"] + 300, h1["y"] + 70, steps=6)  # about 13 degrees -> 15
            pa.mouse.up()
            pa.keyboard.up("Shift")
            w = nodes_of(pa)[lid]["world"]
            ang = math.degrees(math.atan2(w[1][1] - w[0][1], w[1][0] - w[0][0]))
            check(near(ang, 15, 0.5), f"angle snapped to 15 degrees ({ang:.2f})")

            step("a plain CLICK with the tool makes a default 120 long horizontal line")
            before = nodes_of(pa)
            tool(pa, "draw-line")
            pa.mouse.click(700, 500)
            made = new_ids(pa, before)
            check(len(made) == 1, "one line made by the click")
            w = nodes_of(pa)[made[0]]["world"]
            check(near(abs(w[1][0] - w[0][0]), 120, 1) and near(w[1][1], w[0][1], 0.5), f"a default horizontal line: {w}")
            check(len(nodes_of(pa, "line")) == 2, "two lines now")

            check(not errors, f"no page errors: {errors[:3]}")
            print("S7 SHAPES (line part): OK", flush=True)
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except Exception as ex:  # noqa: BLE001
        print("FAILED:", ex, flush=True)
        sys.exit(1)
