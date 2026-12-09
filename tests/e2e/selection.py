"""E2E: right-drag pans the view, left-drag on empty space selects (marquee), and the
selected boxes move / delete / undo together. Driven with the mouse and keys like a user.

Run: .venv\\Scripts\\python tests/e2e/selection.py
Screenshots go to tests/e2e/out/sel_*.png.
"""
import shutil
import sys
import tempfile

from playwright.sync_api import sync_playwright

from host import Host, join
from stage1_smoke import OUT, camera, check, drag, edges, handle_center, node_by_text, nodes, on_border, step, wait_editor

errors = []


def shot(page, name):
    p = OUT / f"sel_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def world(page, text):
    return page.evaluate(
        """t => { const m = VT.app.model; const n = Object.values(m.doc.nodes).find(n => m.textOf(n.id) === t);
                  return n ? {x: n.x, y: n.y} : null; }""", text)


def selected(page):
    return page.evaluate("() => ({nodes: VT.app.sel.nodeIds().map(id => VT.app.model.textOf(id)).sort(), edges: VT.app.sel.edgeIds().length})")


def make_box(page, x, y, text):
    page.mouse.dblclick(x, y)
    wait_editor(page)
    page.keyboard.type(text)
    page.keyboard.press("Enter")
    return node_by_text(page, text)


def connect(page, a, b):
    page.mouse.move(a["cx"], a["cy"], steps=3)
    h = handle_center(page, a["id"], "e")
    drag(page, h["x"], h["y"], b["cx"], b["cy"])


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-sel-")
    host = Host(tmp).start()
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ctx = browser.new_context(viewport={"width": 1280, "height": 800})
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
            page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
            join(page, host.sheet_url("sel"), "Solo")
            # record every context-menu event that reaches the window and whether the page blocked it
            page.evaluate("() => { window.__cm = []; window.addEventListener('contextmenu', e => window.__cm.push(e.defaultPrevented)); }")

            step("make boxes A, B, C in a row; lines A-B and B-C")
            a = make_box(page, 300, 350, "A")
            b = make_box(page, 520, 350, "B")
            c = make_box(page, 740, 350, "C")
            connect(page, a, b)
            connect(page, b, c)
            page.mouse.click(1100, 650)  # empty: clear selection
            check(len(nodes(page)) == 3 and len(edges(page)) == 2, "3 boxes, 2 lines")
            check(selected(page) == {"nodes": [], "edges": 0}, "click on empty space cleared the selection")
            shot(page, "00_three_boxes")

            step("right-drag on empty space by (-120,-60): the view pans, nothing is selected")
            before, wa = camera(page), world(page, "A")
            drag(page, 1100, 650, 980, 590, button="right")
            after = camera(page)
            check(abs(after["x"] - before["x"] + 120) < 1 and abs(after["y"] - before["y"] + 60) < 1, "camera moved by the drag delta")
            check(world(page, "A") == wa, "boxes did not move in the drawing")
            check(page.evaluate("document.getElementById('marquee').style.display") == "none", "no selection rectangle on right-drag")

            step("right-drag starting on box B by (+150,+40): pans, B is not dragged")
            b = node_by_text(page, "B")
            before, wb = camera(page), world(page, "B")
            page.mouse.move(b["cx"], b["cy"], steps=3)
            page.mouse.down(button="right")
            page.mouse.move(b["cx"] + 150, b["cy"] + 40, steps=12)
            check(page.evaluate("VT.app.presence.myLock") is None, "no lock taken while right-dragging over a box")
            page.mouse.up(button="right")
            after = camera(page)
            check(abs(after["x"] - before["x"] - 150) < 1 and abs(after["y"] - before["y"] - 40) < 1, "camera moved by the drag delta")
            check(world(page, "B") == wb, "B kept its place in the drawing")
            b2 = node_by_text(page, "B")
            check(abs(b2["cx"] - b["cx"] - 150) < 1, "B moved on screen only with the view")
            check(selected(page) == {"nodes": [], "edges": 0}, "right-drag selected nothing")

            step("plain right click (no movement) does nothing")
            before = camera(page)
            page.mouse.click(1000, 700, button="right")
            check(camera(page) == before and selected(page) == {"nodes": [], "edges": 0}, "right click: no pan, no selection")
            step("right-drag from the canvas released over the toolbar: still no context menu")
            drag(page, 600, 200, 100, 25, button="right")
            drag(page, 300, 500, 800, 675, button="right")  # pan back
            cm = page.evaluate("window.__cm")
            check(len(cm) >= 1 and all(cm), f"browser context menu suppressed on every right button release ({len(cm)} events, all prevented)")
            shot(page, "01_after_right_drag")

            step("left-drag on empty space: rectangle over A and B, cutting through C")
            a, b, c = node_by_text(page, "A"), node_by_text(page, "B"), node_by_text(page, "C")
            x0, y0 = a["x"] - 40, a["y"] - 50
            x1, y1 = c["cx"], c["y"] + c["h"] + 50  # ends in the middle of C: C is not fully inside
            page.mouse.move(x0, y0, steps=3)
            page.mouse.down()
            page.mouse.move(x1, y1, steps=15)
            mq = page.evaluate("(() => { const r = document.getElementById('marquee'); return r.style.display === 'none' ? null : r.getBoundingClientRect().toJSON(); })()")
            check(mq is not None and abs(mq["x"] - x0) < 1.5 and abs(mq["width"] - (x1 - x0)) < 1.5, f"selection rectangle drawn from the press point to the mouse {mq}")
            check(selected(page)["nodes"] == ["A", "B"], "A and B highlighted while dragging")
            shot(page, "02_marquee_dragging")
            page.mouse.up()
            check(page.evaluate("document.getElementById('marquee').style.display") == "none", "rectangle gone after release")
            s = selected(page)
            check(s == {"nodes": ["A", "B"], "edges": 1}, f"A, B and the A-B line selected; C (cut by the rectangle) is not: {s}")
            cls = page.evaluate("() => Array.from(document.querySelectorAll('#layer-nodes .node.selected')).map(g => g.querySelector('.label').textContent)")
            check(sorted(cls) == ["A", "B"], f"selection highlight on A and B {cls}")
            check(page.evaluate("document.querySelectorAll('#layer-edges .edge.selected').length") == 1, "A-B line highlighted")
            shot(page, "03_marquee_selected")

            step("drag B by (+100,+120): A moves with it, C stays, the lines follow")
            wa, wb, wc = world(page, "A"), world(page, "B"), world(page, "C")
            e_before = edges(page)
            b = node_by_text(page, "B")
            page.mouse.move(b["cx"], b["cy"], steps=3)
            page.mouse.down()
            page.mouse.move(b["cx"] + 100, b["cy"] + 120, steps=15)
            check(page.evaluate("VT.app.presence.myLock && VT.app.presence.myLock.nodeIds.length") == 2, "both boxes held (locked) while moving")
            shot(page, "04_group_dragging")
            page.mouse.up()
            check(page.evaluate("VT.app.presence.myLock") is None, "locks released on drop")
            wa2, wb2, wc2 = world(page, "A"), world(page, "B"), world(page, "C")
            dx, dy = wb2["x"] - wb["x"], wb2["y"] - wb["y"]
            check(abs(dx - 100) < 8 and abs(dy - 120) < 8, f"B followed the mouse ({dx:.1f},{dy:.1f})")
            check(abs((wa2["x"] - wa["x"]) - dx) < 0.5 and abs((wa2["y"] - wa["y"]) - dy) < 0.5, "A moved by exactly the same amount")
            check(wc2 == wc, "C did not move")
            a, b, c = node_by_text(page, "A"), node_by_text(page, "B"), node_by_text(page, "C")
            es = edges(page)
            ab = [e for e in es if on_border(a, e["x1"], e["y1"]) and on_border(b, e["x2"], e["y2"])]
            bc = [e for e in es if on_border(b, e["x1"], e["y1"]) and on_border(c, e["x2"], e["y2"])]
            check(len(ab) == 1 and len(bc) == 1, "A-B and B-C lines still attached to the moved boxes")
            check(es != e_before, "lines were redrawn")
            check(selected(page)["nodes"] == ["A", "B"], "still A and B selected after the drag")
            shot(page, "05_group_moved")

            step("Delete: A and B go, with both of their lines")
            page.keyboard.press("Delete")
            check(sorted(n["text"] for n in nodes(page)) == ["C"] and len(edges(page)) == 0, "only C left, no lines")
            shot(page, "06_deleted")

            step("one Ctrl+Z: A, B and both lines come back where they were")
            page.keyboard.press("Control+z")
            check(sorted(n["text"] for n in nodes(page)) == ["A", "B", "C"] and len(edges(page)) == 2, "3 boxes, 2 lines back")
            check(world(page, "A") == wa2 and world(page, "B") == wb2, "at their moved positions")
            shot(page, "07_undo")

            step("Ctrl+Z again: the group move is undone in one step")
            page.keyboard.press("Control+z")
            check(world(page, "A") == wa and world(page, "B") == wb, "A and B back to before the move")

            step("Shift+click adds, plain click on a selected box collapses to it")
            a, c = node_by_text(page, "A"), node_by_text(page, "C")
            page.mouse.click(a["cx"], a["cy"])
            page.keyboard.down("Shift")
            page.mouse.click(c["cx"], c["cy"])
            page.keyboard.up("Shift")
            check(selected(page)["nodes"] == ["A", "C"], "Shift+click: A and C selected")
            page.keyboard.down("Shift")
            page.mouse.click(c["cx"], c["cy"])
            page.keyboard.up("Shift")
            check(selected(page)["nodes"] == ["A"], "Shift+click on a selected box drops it")
            page.keyboard.down("Shift")
            page.mouse.click(c["cx"], c["cy"])
            page.keyboard.up("Shift")
            page.mouse.click(c["cx"], c["cy"])
            check(selected(page)["nodes"] == ["C"], "plain click on one of the selected boxes selects only it")
            page.mouse.click(1100, 700)
            check(selected(page) == {"nodes": [], "edges": 0}, "click on empty space clears")

            step("Shift+marquee adds to the selection")
            a, b = node_by_text(page, "A"), node_by_text(page, "B")
            page.mouse.click(c["cx"], c["cy"])
            page.keyboard.down("Shift")
            drag(page, a["x"] - 30, a["y"] - 40, a["x"] + a["w"] + 30, a["y"] + a["h"] + 40)
            page.keyboard.up("Shift")
            check(selected(page)["nodes"] == ["A", "C"], "C kept, A added")

            check(not errors, f"no page errors: {errors}")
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
