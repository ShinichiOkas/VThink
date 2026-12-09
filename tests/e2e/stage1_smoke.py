"""Stage 1 smoke test: drive one user's drawing the way a user does.

Since stage 2 the page is served by the host server (server/main.js) and the sheet
lives on the host; this test starts its own server on a free port with a temp data dir.

Run: .venv/Scripts/python tests/e2e/stage1_smoke.py
Screenshots go to tests/e2e/out/.
"""
import math
import shutil
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

from host import Host, join, reload

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent / "out"
OUT.mkdir(parents=True, exist_ok=True)

errors = []
log = []


def step(msg):
    log.append(msg)
    print("[step]", msg, flush=True)


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)
    print("  ok:", msg, flush=True)


def shot(page, name):
    p = OUT / f"{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def nodes(page):
    return page.evaluate(
        """() => Array.from(document.querySelectorAll('#layer-nodes .node')).map(g => {
            const r = g.querySelector('.box').getBoundingClientRect();
            return {id: g.dataset.nodeId, text: g.querySelector('.label').textContent.replace(/\\u200b/g, ''),
                    x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2};
        })"""
    )


def edges(page):
    return page.evaluate(
        """() => Array.from(document.querySelectorAll('#layer-edges .edge')).map(g => {
            const l = g.querySelector('.line');  // polyline: end [stubs of fixed anchors] end
            const m = l.getCTM();
            const pts = Array.from(l.points).map(pt => { const q = new DOMPoint(pt.x, pt.y).matrixTransform(m); return {x: q.x, y: q.y}; });
            const a = pts[0], b = pts[pts.length - 1];
            // point halfway along the path (where the label sits)
            let total = 0; for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i-1].x, pts[i].y - pts[i-1].y);
            let half = total / 2, mid = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
            for (let i = 1; i < pts.length; i++) {
                const d = Math.hypot(pts[i].x - pts[i-1].x, pts[i].y - pts[i-1].y);
                if (d >= half && d > 1e-9) { mid = {x: pts[i-1].x + (pts[i].x - pts[i-1].x) * half / d, y: pts[i-1].y + (pts[i].y - pts[i-1].y) * half / d}; break; }
                half -= d;
            }
            return {id: g.dataset.edgeId, x1: a.x, y1: a.y, x2: b.x, y2: b.y, mx: mid.x, my: mid.y, pts: pts};
        })"""
    )


def node_by_text(page, text):
    for n in nodes(page):
        if n["text"] == text:
            return n
    raise AssertionError(f"no node with text {text!r}: {nodes(page)}")


def on_border(n, x, y, tol=1.5):
    inside_x = n["x"] - tol <= x <= n["x"] + n["w"] + tol
    inside_y = n["y"] - tol <= y <= n["y"] + n["h"] + tol
    near = min(abs(x - n["x"]), abs(x - n["x"] - n["w"]), abs(y - n["y"]), abs(y - n["y"] - n["h"]))
    return inside_x and inside_y and near <= tol


def wait_editor(page):
    page.wait_for_function("document.activeElement && document.activeElement.id === 'editor'")


def handle_center(page, node_id, anchor):
    return page.evaluate(
        """([id, a]) => { const r = document.querySelector(`.handle[data-node-id="${id}"][data-anchor="${a}"]`).getBoundingClientRect();
            return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""",
        [node_id, anchor],
    )


def drag(page, x1, y1, x2, y2, steps=15, hover_first=False, button="left"):
    if hover_first:
        page.mouse.move(x1 - 30, y1, steps=3)
    page.mouse.move(x1, y1, steps=3)
    page.mouse.down(button=button)
    page.mouse.move(x2, y2, steps=steps)
    page.mouse.up(button=button)


def camera(page):
    return page.evaluate("() => Object.assign({}, VT.app.camera)")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s1-")
    host = Host(tmp).start()
    URL = host.sheet_url("smoke")
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            ctx = browser.new_context(viewport={"width": 1280, "height": 800})
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
            page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
            join(page, URL, "Solo")
            check(len(nodes(page)) == 0, "fresh page has no boxes")

            step("double-click empty (320,300), type 'idea A', click outside")
            page.mouse.dblclick(320, 300)
            wait_editor(page)
            page.keyboard.type("idea A")
            shot(page, "00_typing")
            page.mouse.click(900, 120)
            a = node_by_text(page, "idea A")
            check(abs(a["cx"] - 320) < 2 and abs(a["cy"] - 300) < 2, f"box A centered at the click ({a['cx']:.0f},{a['cy']:.0f})")
            check(page.evaluate("document.getElementById('editor').style.display") == "none", "editor closed after clicking outside")

            step("double-click empty (720,460), type 'idea B', click outside")
            page.mouse.dblclick(720, 460)
            wait_editor(page)
            page.keyboard.type("idea B")
            page.mouse.click(900, 120)
            b = node_by_text(page, "idea B")
            check(len(nodes(page)) == 2, "2 boxes exist")
            shot(page, "01_two_boxes")

            step("hover A, drag from A's east handle onto B")
            page.mouse.move(a["cx"], a["cy"], steps=3)
            h = handle_center(page, a["id"], "e")
            drag(page, h["x"], h["y"], b["cx"], b["cy"])
            es = edges(page)
            check(len(es) == 1, "1 line exists")
            e = es[0]
            check(on_border(a, e["x1"], e["y1"]), f"line start ({e['x1']:.1f},{e['y1']:.1f}) is on A's border")
            check(on_border(b, e["x2"], e["y2"]), f"line end ({e['x2']:.1f},{e['y2']:.1f}) is on B's border")
            shot(page, "02_connected")

            step("drag box B (interior) to the right by (+180,+60)")
            drag(page, b["cx"], b["cy"], b["cx"] + 180, b["cy"] + 60)
            b2 = node_by_text(page, "idea B")
            check(abs(b2["cx"] - b["cx"] - 180) < 8 and abs(b2["cy"] - b["cy"] - 60) < 8, "B moved with the mouse")
            e2 = edges(page)[0]
            check(abs(e2["x2"] - e["x2"]) > 50, f"line end followed B ({e['x2']:.0f} -> {e2['x2']:.0f})")
            check(on_border(b2, e2["x2"], e2["y2"]), "line end still on B's border")
            check(on_border(a, e2["x1"], e2["y1"]), "line start still on A's border")
            shot(page, "03_moved")

            step("hover B, drag from B's south handle to empty (900,680), type 'idea C', Enter")
            page.mouse.move(b2["cx"], b2["cy"], steps=3)
            h = handle_center(page, b2["id"], "s")
            drag(page, h["x"], h["y"], 900, 680)
            wait_editor(page)
            page.keyboard.type("idea C")
            page.keyboard.press("Enter")
            c = node_by_text(page, "idea C")
            check(len(nodes(page)) == 3 and len(edges(page)) == 2, "3 boxes and 2 lines")
            check(abs(c["cx"] - 900) < 2 and abs(c["cy"] - 680) < 2, "C created where the line was released")
            shot(page, "04_three_boxes")

            step("reload the page")
            reload(page)
            ns = nodes(page)
            check(len(ns) == 3 and len(edges(page)) == 2, "after reload: 3 boxes and 2 lines persist")
            check(sorted(n["text"] for n in ns) == ["idea A", "idea B", "idea C"], "texts persist")
            shot(page, "05_after_reload")

            step("snap: drag C so its center x is 4px off A's center x")
            a = node_by_text(page, "idea A")
            c = node_by_text(page, "idea C")
            tx = a["cx"] + 4
            page.mouse.move(c["cx"], c["cy"], steps=3)
            page.mouse.down()
            page.mouse.move(tx, c["cy"], steps=15)
            guides = page.evaluate("document.querySelectorAll('#layer-guides .guide').length")
            check(guides >= 1, f"guide line shown while dragging ({guides})")
            shot(page, "06_snap_guide")
            page.mouse.up()
            c2 = node_by_text(page, "idea C")
            check(abs(c2["cx"] - a["cx"]) < 0.5, f"C center x snapped to A ({c2['cx']:.2f} vs {a['cx']:.2f})")
            check(page.evaluate("document.querySelectorAll('#layer-guides .guide').length") == 0, "guides removed after release")

            step("wheel zoom in at (640,400)")
            before = camera(page)
            wx = (640 - before["x"]) / before["k"]
            wy = (400 - before["y"]) / before["k"]
            page.mouse.move(640, 400)
            page.mouse.wheel(0, -300)
            page.wait_for_timeout(100)
            after = camera(page)
            check(after["k"] > before["k"] * 1.2, f"zoomed in (k {before['k']:.2f} -> {after['k']:.2f})")
            sx = wx * after["k"] + after["x"]
            sy = wy * after["k"] + after["y"]
            check(abs(sx - 640) < 0.5 and abs(sy - 400) < 0.5, "point under the cursor stayed put")
            shot(page, "07_zoomed")
            page.mouse.wheel(0, 300)
            page.wait_for_timeout(100)

            step("pan: right-drag empty space by (-150,-80)")
            before = camera(page)
            drag(page, 1150, 750, 1000, 670, button="right")
            after = camera(page)
            check(abs(after["x"] - before["x"] + 150) < 1 and abs(after["y"] - before["y"] + 80) < 1, "camera moved by the drag delta")
            shot(page, "08_panned")

            step("space+drag pans even over a box")
            before = camera(page)
            a = node_by_text(page, "idea A")
            page.keyboard.down("Space")
            drag(page, a["cx"], a["cy"], a["cx"] + 100, a["cy"] + 50)
            page.keyboard.up("Space")
            after = camera(page)
            a2 = node_by_text(page, "idea A")
            check(abs(after["x"] - before["x"] - 100) < 1, "space+drag panned")
            ax_world = page.evaluate("() => Object.values(VT.app.model.doc.nodes).find(n => VT.app.model.textOf(n.id) === 'idea A').x")
            check(abs((a2["cx"] - a["cx"]) - 100) < 1, f"box A moved on screen only with the camera (world x {ax_world:.0f})")

            step("select the A-B line by clicking it, press Delete")
            a = node_by_text(page, "idea A")
            b = node_by_text(page, "idea B")
            ab = [e for e in edges(page) if on_border(a, e["x1"], e["y1"]) or on_border(a, e["x2"], e["y2"])][0]
            page.mouse.click((ab["x1"] + ab["x2"]) / 2, (ab["y1"] + ab["y2"]) / 2)
            check(page.evaluate("VT.app.sel.edgeIds().length === 1 && VT.app.sel.nodeIds().length === 0"), "line selected")
            page.keyboard.press("Delete")
            check(len(edges(page)) == 1, "line deleted (1 left)")

            step("double-click B to edit, add text, Esc")
            page.mouse.dblclick(b["cx"], b["cy"])
            wait_editor(page)
            page.keyboard.type(" !")
            page.keyboard.press("Escape")
            check(node_by_text(page, "idea B !") is not None, "B text edited")

            step("click C, press Delete (removes C and its line)")
            c = node_by_text(page, "idea C")
            page.mouse.click(c["cx"], c["cy"])
            page.keyboard.press("Delete")
            check(len(nodes(page)) == 2 and len(edges(page)) == 0, "C and its line deleted")
            shot(page, "09_after_delete")

            step("Japanese text and multi-line (Shift+Enter)")
            page.mouse.dblclick(400, 600)
            wait_editor(page)
            page.keyboard.insert_text("考えの種")
            page.keyboard.press("Shift+Enter")
            page.keyboard.insert_text("二行目")
            page.keyboard.press("Enter")
            jp = [n for n in nodes(page) if "考えの種" in n["text"]]
            check(len(jp) == 1 and jp[0]["h"] > 40, "multi-line Japanese box")
            shot(page, "10_japanese")

            step("type 'idea', Enter, then a reflex Backspace: the box must survive")
            n_before = len(nodes(page))
            page.mouse.dblclick(1000, 300)
            wait_editor(page)
            page.keyboard.type("idea")
            page.keyboard.press("Enter")
            page.keyboard.press("Backspace")
            check(len(nodes(page)) == n_before + 1, "box still exists after Enter + Backspace")
            idea = node_by_text(page, "idea")
            check(idea["text"] == "idea", "text unchanged by Backspace")

            step("connect B -> idea, select idea, Delete -> gone with its line")
            b = node_by_text(page, "idea B !")
            page.mouse.move(b["cx"], b["cy"], steps=3)
            h = handle_center(page, b["id"], "e")
            drag(page, h["x"], h["y"], idea["cx"], idea["cy"])
            check(len(edges(page)) == 1, "line B -> idea exists")
            shot(page, "13_idea_connected")
            page.mouse.click(idea["cx"], idea["cy"])
            page.keyboard.press("Delete")
            check(len(nodes(page)) == n_before and len(edges(page)) == 0, "idea and its line deleted")

            step("Ctrl+Z brings the box back with its text and its line; survives reload")
            page.keyboard.press("Control+z")
            idea2 = node_by_text(page, "idea")
            check(abs(idea2["cx"] - idea["cx"]) < 1 and abs(idea2["cy"] - idea["cy"]) < 1, "restored at the same place")
            es = edges(page)
            check(len(es) == 1, "its line is back")
            check(on_border(idea2, es[0]["x2"], es[0]["y2"]) and on_border(b, es[0]["x1"], es[0]["y1"]), "line connects B and idea")
            shot(page, "14_undo_restored")

            step("Ctrl+Y redoes the delete; Ctrl+Z twice undoes delete and connect; Ctrl+Shift+Z redoes")
            page.keyboard.press("Control+y")
            check(len(nodes(page)) == n_before and len(edges(page)) == 0, "Ctrl+Y redid the delete")
            page.keyboard.press("Control+z")
            check(len(nodes(page)) == n_before + 1 and len(edges(page)) == 1, "Ctrl+Z restored again")
            page.keyboard.press("Control+z")
            check(len(nodes(page)) == n_before + 1 and len(edges(page)) == 0, "second Ctrl+Z undid the connect only")
            page.keyboard.press("Control+Shift+z")
            check(len(edges(page)) == 1, "Ctrl+Shift+Z redid the connect")

            step("reload: the undone state persisted")
            reload(page)
            check(node_by_text(page, "idea") is not None and len(edges(page)) == 1, "box and line persist across reload")

            step("clear button (accept the confirm)")
            page.once("dialog", lambda d: d.accept())
            page.click("#btn-clear")
            check(len(nodes(page)) == 0, "sheet cleared")
            reload(page)
            check(len(nodes(page)) == 0, "cleared sheet stays empty after reload")

            step("zoomed pass: wheel in at (640,400), then create / move / edge-drag at k>1")
            page.mouse.move(640, 400)
            page.mouse.wheel(0, -300)
            page.wait_for_timeout(100)
            k = camera(page)["k"]
            check(k > 1.2, f"zoomed in (k={k:.2f})")
            page.mouse.dblclick(640, 400)
            wait_editor(page)
            page.keyboard.type("zoomed")
            shot(page, "11_zoomed_typing")
            page.keyboard.press("Enter")
            z = node_by_text(page, "zoomed")
            check(abs(z["cx"] - 640) < 2 and abs(z["cy"] - 400) < 2, "zoomed: box centered at the click")
            drag(page, z["cx"], z["cy"], z["cx"] + 100, z["cy"] + 50)
            z2 = node_by_text(page, "zoomed")
            check(abs(z2["cx"] - z["cx"] - 100) < 1 and abs(z2["cy"] - z["cy"] - 50) < 1, "zoomed: box follows the mouse 1:1 on screen")
            # drag from the top border away from the midpoint handle
            bx, by = z2["x"] + z2["w"] * 0.2, z2["y"] + 1
            page.mouse.move(z2["cx"], z2["cy"], steps=3)
            drag(page, bx, by, 640, 160)
            wait_editor(page)
            page.keyboard.type("edge drag")
            page.keyboard.press("Enter")
            check(len(nodes(page)) == 2 and len(edges(page)) == 1, "box-border drag created a connected box")
            shot(page, "12_zoomed_edge_drag")

            step("IME guard: Enter during composition does not commit")
            page.mouse.dblclick(300, 600)
            wait_editor(page)
            page.keyboard.insert_text("あ")
            page.evaluate("""() => document.getElementById('editor').dispatchEvent(
                new KeyboardEvent('keydown', {key: 'Enter', isComposing: true, bubbles: true, cancelable: true}))""")
            check(page.evaluate("document.getElementById('editor').style.display") == "block", "editor still open after composing Enter")
            page.keyboard.press("Escape")
            check(len(nodes(page)) == 3, "IME box committed with Esc")

            check(not errors, f"no page errors: {errors}")
            print("\nALL STEPS PASSED")
            return 0
        finally:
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
