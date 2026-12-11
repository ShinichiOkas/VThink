"""E2E for review L6 (A-3, A-8, A-10, A-11): small gates on keys and the pointer.

One person (and Bob watching locks):
  1. A-3: boxes A and B side by side, B right under A's east handle. A click on that handle (no movement) adds no line;
     a real drag from it to B still draws one.
  2. A-11: Alice drags box C and presses Enter (and F2) during the drag -> no editor opens; after the release Bob
     sees no lock left on C.
  3. A-8: with the 多角形 tool chosen, Alice opens her name dialog (her chip) and types: Backspace removes a letter and
     Enter submits the name.
  4. A-10: the group menu without a box of the group selected has no greyed 「中心を選択ノードにする」.
  5. No page errors.

Run: .venv\\Scripts\\python tests/e2e/s8_key_gates.py     Screenshots: tests/e2e/out/s8kg_*.png
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import Host, join
from stage1_smoke import OUT, check, edges, handle_center, step
from stage3_groups import box, click_empty, groups, make_box, title_center

errors = []
SHEET = "keygates"


def shot(page, name):
    p = OUT / f"s8kg_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s8kg-")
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

            step("1. A click on a line handle (no movement) draws no line, even with a box under it")
            a = make_box(pa, 300, 250, "box A")
            b = make_box(pa, 600, 250, "box B")
            # put B right against A's east side, so A's east handle sits over B
            pa.evaluate("""([a, b]) => { const m = VT.app.model, A = m.doc.nodes[a];
                             m.apply({type: 'updateNode', id: b, patch: {x: A.x + A.w + 2, y: A.y}}); }""", [a, b])
            click_empty(pa)
            ra = box(pa, a)
            pa.mouse.move(ra["cx"], ra["cy"], steps=3)
            h = handle_center(pa, a, "e")
            under = pa.evaluate("([x, y]) => { const g = document.elementsFromPoint(x, y).map(e => e.closest('.node')).filter(Boolean)[0]; return g ? g.dataset.nodeId : null; }", [h["x"] + 3, h["y"]])
            check(under in (a, b), f"the handle sits at the border of A and B ({under})")
            pa.mouse.move(h["x"], h["y"], steps=2)
            pa.mouse.down()
            pa.mouse.up()
            time.sleep(0.3)
            check(len(edges(pa)) == 0, "a click on the handle adds no line")
            click_empty(pa)
            pa.mouse.move(ra["cx"], ra["cy"], steps=3)
            h = handle_center(pa, a, "e")
            rb = box(pa, b)
            pa.mouse.move(h["x"], h["y"], steps=2)
            pa.mouse.down()
            pa.mouse.move(rb["cx"] + 10, rb["cy"] + 5, steps=10)
            pa.mouse.up()
            check(len(edges(pa)) == 1, "a drag from the handle onto B draws one line")
            shot(pa, "01_handle")

            step("2. Enter / F2 during a drag do not open the editor; no lock is left after the release")
            c = make_box(pa, 400, 520, "box C")
            click_empty(pa)
            rc = box(pa, c)
            pa.mouse.move(rc["cx"], rc["cy"], steps=3)
            pa.mouse.down()
            pa.mouse.move(rc["cx"] + 40, rc["cy"] + 10, steps=8)
            pa.keyboard.press("Enter")
            pa.keyboard.press("F2")
            check(not pa.evaluate("VT.app.editor.isEditing()"), "no editor during the drag")
            pa.mouse.move(rc["cx"] + 80, rc["cy"] + 20, steps=8)
            pa.mouse.up()
            check(not pa.evaluate("VT.app.editor.isEditing()"), "no editor after the release")
            pb.wait_for_function("() => Object.keys(VT.app.ui.locks || {}).length === 0", timeout=8000)
            check(pa.evaluate("VT.app.presence.myLock") is None, "Alice holds nothing")
            check(True, "Bob sees no lock left")

            step("3. With the 多角形 tool chosen, the name dialog still takes Backspace and Enter")
            pa.locator('#tool-palette .tp-btn[data-tool="draw-polygon"]').click()
            pa.click("#people .chip.me")
            pa.wait_for_selector("#name-dialog", state="visible")
            on = pa.evaluate("() => { const b = document.querySelector('#tool-palette .tp-btn.on'); return b ? b.dataset.tool : null; }")
            check(on == "draw-polygon", f"the polygon tool is still chosen ({on})")
            pa.wait_for_function("document.activeElement && document.activeElement.id === 'name-input'", timeout=10000)  # focused by a timer
            pa.keyboard.press("Control+a")
            pa.keyboard.type("Alicex")
            pa.keyboard.press("Backspace")
            check(pa.input_value("#name-input") == "Alice", f"Backspace removed a letter ({pa.input_value('#name-input')!r})")
            pa.keyboard.press("Enter")
            pa.wait_for_selector("#name-dialog", state="hidden", timeout=15000)
            check(True, "Enter submitted the name")
            pa.keyboard.press("Escape")

            step("4. The group menu without a selected box inside has no greyed 'center' item")
            click_empty(pa)
            pa.mouse.click(box(pa, c)["cx"], box(pa, c)["cy"])
            pa.keyboard.press("Control+g")
            g = [x for x in groups(pa)][0]
            click_empty(pa)
            t = title_center(pa, g)
            pa.mouse.click(t["x"], t["y"], button="right")
            pa.wait_for_selector(".ctx-menu", state="visible", timeout=5000)
            keys = pa.evaluate("() => Array.from(document.querySelectorAll('.ctx-menu [data-key]')).map(e => e.dataset.key)")
            check("ungroup" in keys, f"the group menu is open {keys}")
            check("center" not in keys, "no 'center' item")
            shot(pa, "02_group_menu")
            pa.keyboard.press("Escape")

            step("5. No page errors")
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
