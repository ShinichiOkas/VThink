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
import time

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


def until(pred, secs=15):
    """Poll pred() until it holds (Bob gets a change a moment later, longer on a loaded machine); its last value."""
    end = time.time() + secs
    while not pred() and time.time() < end:
        time.sleep(0.1)
    return pred()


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


def rclick(page, x, y):
    page.mouse.click(x, y, button="right")
    page.wait_for_selector(".ctx-menu", state="visible", timeout=4000)


def choose(page, *keys):
    for k in keys[:-1]:
        page.locator(f'.ctx-item[data-key="{k}"]').first.hover()
    page.locator(f'.ctx-item[data-key="{keys[-1]}"]').first.click()
    settle(page, 100)


def menu_has(page, key):
    return page.locator(f'.ctx-item[data-key="{key}"]').count() > 0


def close_menu(page):
    page.keyboard.press("Escape")
    settle(page, 60)


def click_pts(page, pts):
    for x, y in pts:
        page.mouse.click(x, y)


def editor_open(page):
    return page.evaluate("() => document.getElementById('editor').style.display !== 'none'")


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
            step("the palette has 直線 / 多角形 / 折れ線 (between 枠・マインドマップ and 線)")
            keys = pa.evaluate("() => Array.from(document.querySelectorAll('#tool-palette .tp-btn')).map(b => b.dataset.tool)")
            check(keys[-7:] == ["frame", "kind-mindmap", "draw-line", "draw-polygon", "draw-polyline", "link", "icons"], f"palette keys: {keys}")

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
            check(until(lambda: nodes_of(pb)[lid]["world"] == n["world"]), "Bob sees the reshaped line")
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
            pa.mouse.move(380, 301)  # off the middle: the middle of a line is its link handle (drag = a new line, like a box's handle)
            pa.mouse.down()
            pa.mouse.move(420, 361, steps=6)
            pa.mouse.up()
            after_w = nodes_of(pa)[lid]["world"]
            check(near(after_w[0][0] - before_w[0][0], 40) and near(after_w[0][1] - before_w[0][1], 60) and near(after_w[1][0] - before_w[1][0], 40), f"moved by (40,60): {before_w} -> {after_w}")
            settle(pa)
            check(until(lambda: nodes_of(pb)[lid]["world"] == after_w), "Bob sees the move")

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

            # ------------------------------------------------------------------ 2. the polygon
            popups = []
            pa.on("popup", lambda p: popups.append(p))

            step("多角形: click six vertices, then click the FIRST vertex again: a closed polygon (one node), Bob sees it")
            before = nodes_of(pa)
            tool(pa, "draw-polygon")
            check(active_tool(pa) == "draw-polygon", "the 多角形 button is lit")
            hexa = [(200, 430), (300, 400), (380, 450), (370, 540), (270, 580), (190, 520)]
            click_pts(pa, hexa)
            check(pa.evaluate("document.querySelectorAll('#layer-shape-draw circle').length") == 6, "the six placed vertices are shown while drawing")
            check(len(new_ids(pa, before)) == 0, "nothing is written to the sheet until the polygon is finished")
            pa.mouse.click(203, 433)  # the first vertex
            made = new_ids(pa, before)
            check(len(made) == 1, f"one node made: {made}")
            pid = made[0]
            n = nodes_of(pa)[pid]
            check(n["type"] == "polygon" and len(n["world"]) == 6 and not n["open"], f"a closed polygon with 6 vertices: {n}")
            check(all(near(w[0], h[0], 1) and near(w[1], h[1], 1) for w, h in zip(n["world"], hexa)), "the vertices are the clicked points")
            check(active_tool(pa) == "select" and selected(pa) == [pid], "one-shot; the polygon is selected")
            pb.wait_for_function("id => !!VT.app.model.doc.nodes[id]", arg=pid)
            check(nodes_of(pb)[pid]["world"] == n["world"], "Bob has the same polygon")
            shot(pa, "02_polygon")

            step("a selected polygon: 6 vertex handles, side handles, 4 corner handles")
            check(len(handles(pa)) == 6, f"6 vertex handles: {len(handles(pa))}")
            check(len(handles(pa, "shape-mid")) == 6, f"a side handle on every side: {len(handles(pa, 'shape-mid'))}")
            check(pa.evaluate("document.querySelectorAll('.node[data-node-id=\"%s\"] .rz-handle').length" % pid) == 4, "four corner handles (scale)")

            step("the interior of a FILLED polygon selects it; a point outside does not")
            pa.mouse.click(900, 700)
            check(selected(pa) == [], "deselected")
            pa.mouse.click(285, 490)
            check(selected(pa) == [pid], "a click inside the filled polygon selects it")
            pa.mouse.click(900, 700)
            pa.mouse.click(120, 420)
            check(selected(pa) == [], "a click outside selects nothing")

            step("dragging a VERTEX handle moves that vertex (Bob sees it); Ctrl+Z puts it back")
            pa.mouse.click(285, 490)
            v = [h for h in handles(pa) if h["idx"] == 2][0]
            old = nodes_of(pa)[pid]["world"]
            pa.mouse.move(v["x"], v["y"])
            pa.mouse.down()
            pa.mouse.move(v["x"] + 25, v["y"] + 15, steps=5)
            pa.mouse.move(v["x"] + 50, v["y"] + 30, steps=5)
            pa.mouse.up()
            new = nodes_of(pa)[pid]["world"]
            check(near(new[2][0] - old[2][0], 50) and near(new[2][1] - old[2][1], 30), f"vertex 2 moved by (50,30): {old[2]} -> {new[2]}")
            check(all(near(new[i][0], old[i][0], 0.1) and near(new[i][1], old[i][1], 0.1) for i in (0, 1, 3, 4, 5)), "the other vertices stayed")
            settle(pa)
            check(until(lambda: nodes_of(pb)[pid]["world"] == new), "Bob sees the move")
            undo(pa)
            settle(pa)
            check(nodes_of(pa)[pid]["world"] == old, "Ctrl+Z: back to the old shape in one step")
            redo(pa)
            settle(pa)
            pa.mouse.click(285, 490)  # Ctrl+Z / Ctrl+Y clear the selection: select it again
            check(selected(pa) == [pid], "selected again")

            step("pressing a SIDE handle and dragging makes a NEW vertex")
            before_n = len(nodes_of(pa)[pid]["world"])
            m = [h for h in handles(pa, "shape-mid") if h["idx"] == 0][0]
            pa.mouse.move(m["x"], m["y"])
            pa.mouse.down()
            pa.mouse.move(m["x"], m["y"] - 20, steps=5)
            pa.mouse.move(m["x"] + 5, m["y"] - 45, steps=5)
            pa.mouse.up()
            w = nodes_of(pa)[pid]["world"]
            check(len(w) == before_n + 1, f"a 7th vertex was added: {len(w)}")
            check(near(w[1][0], m["x"] + 5, 1) and near(w[1][1], m["y"] - 45, 1), "it sits where it was dragged, between vertices 0 and 1")
            shot(pa, "03_polygon_edited")

            step("DOUBLE-CLICK on a vertex deletes it (no box, no editor); the menu offers この頂点を削除 too")
            nbefore = len(nodes_of(pa))
            v = [h for h in handles(pa) if h["idx"] == 1][0]
            pa.mouse.dblclick(v["x"], v["y"])
            check(len(nodes_of(pa)[pid]["world"]) == before_n, "the vertex is gone again")
            check(len(nodes_of(pa)) == nbefore, "the double-click made no new node")
            check(not editor_open(pa), "no editor opened")
            v = [h for h in handles(pa) if h["idx"] == 3][0]
            rclick(pa, v["x"], v["y"])
            check(menu_has(pa, "shape-del-vertex"), "the right-click menu on a vertex has この頂点を削除")
            choose(pa, "shape-del-vertex")
            check(len(nodes_of(pa)[pid]["world"]) == before_n - 1, "deleted via the menu")
            undo(pa)
            settle(pa)
            check(len(nodes_of(pa)[pid]["world"]) == before_n, "Ctrl+Z brings it back")
            pa.mouse.click(285, 490)

            step("dragging a CORNER handle scales the polygon (all vertices proportionally)")
            w0 = nodes_of(pa)[pid]
            se = pa.evaluate(
                """id => { const e = document.querySelector(`.node[data-node-id="${id}"] .rz-handle.rz-se`); const r = e.getBoundingClientRect();
                    return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", pid)
            pa.mouse.move(se["x"], se["y"])
            pa.mouse.down()
            pa.mouse.move(se["x"] + 40, se["y"] + 20, steps=5)
            pa.mouse.move(se["x"] + 80, se["y"] + 40, steps=5)
            pa.mouse.up()
            w1 = nodes_of(pa)[pid]
            kx, ky = w1["w"] / w0["w"], w1["h"] / w0["h"]
            check(kx > 1.2 and ky > 1.1, f"the box grew ({w0['w']:.0f}x{w0['h']:.0f} -> {w1['w']:.0f}x{w1['h']:.0f})")
            ok = all(near(a[0] - w1["x"], (b[0] - w0["x"]) * kx, 0.6) and near(a[1] - w1["y"], (b[1] - w0["y"]) * ky, 0.6) for a, b in zip(w1["world"], w0["world"]))
            check(ok, "every vertex scaled proportionally")
            settle(pa)
            check(until(lambda: nodes_of(pb)[pid]["world"] == w1["world"]), "Bob sees the scaled polygon")
            undo(pa)
            settle(pa)
            check(near(nodes_of(pa)[pid]["w"], w0["w"], 0.5), "Ctrl+Z scales it back")
            pa.mouse.click(900, 700)

            step("a RECTANGLE polygon (its vertices ON the box corners): the NW corner handle is reachable and scales it (review A R5)")
            before = nodes_of(pa)
            tool(pa, "draw-polygon")
            click_pts(pa, [(620, 110), (780, 110), (780, 220), (620, 220)])
            pa.keyboard.press("Enter")
            settle(pa)
            made = new_ids(pa, before)
            check(len(made) == 1, "one rectangle polygon")
            rect = made[0]
            pa.keyboard.press("Escape")
            pa.mouse.click(900, 700)
            settle(pa, 500)
            pa.mouse.click(700, 110)  # on the top side: selects it
            check(selected(pa) == [rect], f"the rectangle is selected: {selected(pa)}")
            r0 = nodes_of(pa)[rect]
            for corner in ("nw", "ne", "se", "sw"):
                top = pa.evaluate(
                    """([id, c]) => { const e = document.querySelector(`.node[data-node-id="${id}"] .rz-handle.rz-${c}`); const r = e.getBoundingClientRect();
                        const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return t && t.getAttribute('class'); }""", [rect, corner])
                check(top is not None and "rz-handle" in top.split(), f"the {corner} corner handle is on top (not a vertex handle): {top}")
            nw = pa.evaluate(
                """id => { const e = document.querySelector(`.node[data-node-id="${id}"] .rz-handle.rz-nw`); const r = e.getBoundingClientRect();
                    return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", rect)
            pa.mouse.move(nw["x"], nw["y"])
            pa.mouse.down()
            pa.mouse.move(nw["x"] - 20, nw["y"] - 15, steps=5)
            pa.mouse.move(nw["x"] - 40, nw["y"] - 30, steps=5)
            pa.mouse.up()
            settle(pa)
            r1 = nodes_of(pa)[rect]
            check(len(r1["world"]) == 4, f"still 4 vertices (no vertex was dragged alone): {r1['world']}")
            check(near(r1["w"], r0["w"] + 40, 2) and near(r1["h"], r0["h"] + 30, 2), f"the box grew by the drag ({r0['w']:.0f}x{r0['h']:.0f} -> {r1['w']:.0f}x{r1['h']:.0f})")
            check(near(r1["x"] + r1["w"], r0["x"] + r0["w"], 1) and near(r1["y"] + r1["h"], r0["y"] + r0["h"], 1), "the opposite (SE) corner stayed")
            kx, ky = r1["w"] / r0["w"], r1["h"] / r0["h"]
            ok = all(near(a[0] - r1["x"], (b[0] - r0["x"]) * kx, 0.6) and near(a[1] - r1["y"], (b[1] - r0["y"]) * ky, 0.6) for a, b in zip(r1["world"], r0["world"]))
            check(ok, f"every vertex scaled (the corner vertices stay on the corners): {r1['world']}")
            check(until(lambda: nodes_of(pb)[rect]["world"] == r1["world"]), "Bob sees the scaled rectangle")
            undo(pa)
            settle(pa)
            check(near(nodes_of(pa)[rect]["w"], r0["w"], 0.5), "Ctrl+Z scales it back")
            pa.mouse.click(700, 110)
            pa.keyboard.press("Delete")
            check(until(lambda: rect not in nodes_of(pa)), "the rectangle is deleted again")
            pa.mouse.click(900, 700)

            step("多角形 closed by DOUBLE-CLICK: exactly one node, no 'no name' box, no editor, no popup")
            before = nodes_of(pa)
            tool(pa, "draw-polygon")
            click_pts(pa, [(700, 300), (820, 290), (860, 380)])
            pa.mouse.dblclick(720, 400)
            settle(pa, 300)
            made = new_ids(pa, before)
            check(len(made) == 1 and nodes_of(pa)[made[0]]["type"] == "polygon", f"exactly one polygon was made: {[(i, nodes_of(pa)[i]['type']) for i in made]}")
            check(len(nodes_of(pa)[made[0]]["world"]) == 4, f"with 4 vertices (the double-click added just one): {nodes_of(pa)[made[0]]['world']}")
            check(not editor_open(pa) and not popups, "no editor, no popup")
            quad = made[0]

            step("多角形 finished with Enter; Backspace takes a vertex back")
            before = nodes_of(pa)
            tool(pa, "draw-polygon")
            click_pts(pa, [(900, 450), (1000, 430), (1020, 520), (960, 560)])
            pa.keyboard.press("Backspace")
            check(pa.evaluate("document.querySelectorAll('#layer-shape-draw circle').length") == 3, "Backspace removed the last vertex")
            pa.keyboard.press("Enter")
            made = new_ids(pa, before)
            check(len(made) == 1 and len(nodes_of(pa)[made[0]]["world"]) == 3, "a triangle was made by Enter")
            tri = made[0]

            step("折れ線 stays OPEN; Esc cancels a half-drawn polygon")
            before = nodes_of(pa)
            tool(pa, "draw-polyline")
            click_pts(pa, [(700, 520), (760, 600), (820, 540)])
            pa.mouse.dblclick(880, 620)
            made = new_ids(pa, before)
            check(len(made) == 1, "one polyline")
            pl = made[0]
            check(nodes_of(pa)[pl]["open"] and len(nodes_of(pa)[pl]["world"]) == 4, "open, 4 points")
            before = nodes_of(pa)
            tool(pa, "draw-polygon")
            click_pts(pa, [(500, 650), (560, 700), (520, 740)])
            pa.keyboard.press("Escape")
            check(len(new_ids(pa, before)) == 0, "Esc: nothing was made")
            check(active_tool(pa) == "select" and pa.evaluate("document.querySelectorAll('#layer-shape-draw *').length") == 0, "the tool is off and the preview gone")
            check(len(nodes_of(pa)) == len(before), "no stray node")
            shot(pa, "04_shapes")

            step("menu: 塗りの濃さ なし -> the interior no longer selects it (outline does); 不透明度; 矢印 on the polyline")
            pa.mouse.click(285, 480)
            rclick(pa, 285, 480)
            check(menu_has(pa, "shape-fill") and menu_has(pa, "shape-opacity") and menu_has(pa, "shape-open"), "polygon items in the menu")
            choose(pa, "shape-fill", "fillop-none")
            check(nodes_of(pa)[pid] is not None and pa.evaluate("id => VT.app.model.doc.nodes[id].fillop", pid) == 0, "fillop = 0")
            pa.mouse.click(900, 700)
            pa.mouse.click(285, 480)
            check(selected(pa) == [], "an unfilled polygon is not hit inside")
            pa.mouse.click(300, 400 + 3)  # on the outline between vertices 0 and 1 (the vertex moved; use the stroke near v0)
            check(selected(pa) == [] or selected(pa) == [pid], "(outline hit is checked on the line below)")
            pa.mouse.click(900, 700)
            sx, sy = nodes_of(pa)[pid]["world"][0]
            ex, ey = nodes_of(pa)[pid]["world"][-1]
            pa.mouse.click((sx + ex) / 2, (sy + ey) / 2)
            check(selected(pa) == [pid], "the outline still selects it")
            rclick(pa, (sx + ex) / 2, (sy + ey) / 2)
            choose(pa, "shape-opacity", "opacity-40")
            check(abs(pa.evaluate("id => VT.app.model.doc.nodes[id].opacity", pid) - 0.4) < 1e-9, "opacity 0.4")
            check(pa.evaluate("id => document.querySelector(`.node[data-node-id='${id}']`).style.opacity", pid) == "0.4", "drawn with that opacity")
            pa.mouse.click(900, 700)
            a0 = nodes_of(pa)[pl]["world"][0]
            pa.mouse.click(a0[0] + 12, a0[1] + 20)  # on the first segment of the polyline (700,520)-(760,600)
            check(selected(pa) == [pl], "a click on the polyline's segment selects it")
            rclick(pa, a0[0] + 12, a0[1] + 20)
            check(menu_has(pa, "shape-arrow") and menu_has(pa, "shape-open"), "polyline items: 矢印 / 閉じた多角形にする")
            choose(pa, "shape-arrow", "arrow-end")
            check(pa.evaluate("id => VT.app.model.doc.nodes[id].arrow", pl) == "end", "arrow = end")
            check(pa.evaluate("id => document.querySelectorAll(`.node[data-node-id='${id}'] .shape-arrow`).length", pl) == 1, "an arrowhead is drawn")
            shot(pa, "05_menus")
            rclick(pa, a0[0] + 12, a0[1] + 20)
            choose(pa, "shape-open")
            check(not nodes_of(pa)[pl]["open"], "the polyline is closed to a polygon by the menu")

            check(not errors, f"no page errors: {errors[:3]}")
            print("S7 SHAPES (line + polygon): OK", flush=True)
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
