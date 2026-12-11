"""UX E2E: new boxes start as "no name" and can be made with the mouse only.

Alice double-clicks 4 different empty spots in a row (no key press at all) -> 4 boxes titled
"no name" (none deleted, none lost); Bob sees 4. One of them is renamed with double-click +
typing (the whole default text is selected, so typing replaces it). A line pulled to empty
space and the menu item "ここにボックスを作る" also make "no name" boxes; a box whose text is
emptied goes back to "no name" instead of being deleted; a new group is titled "no name".

Run: .venv\\Scripts\\python tests/e2e/ux_create.py
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join
from stage1_smoke import OUT, check, step, wait_editor
from stage3_groups import box, drag, wait_js, watch_errors, errors

SHEET = "create"


def texts(page):
    return page.evaluate("() => { const m = VT.app.model; return Object.keys(m.doc.nodes).filter(i => m.doc.nodes[i].type !== 'group').sort().map(i => m.textOf(i)); }")


def ids(page):
    return page.evaluate("() => Object.keys(VT.app.model.doc.nodes).filter(i => VT.app.model.doc.nodes[i].type !== 'group').sort()")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-ux-create-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport={"width": 1400, "height": 800})
            cb = browser.new_context(viewport={"width": 1400, "height": 800})
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, url, "Alice")
            join(pb, url, "Bob")

            step("Alice double-clicks 4 empty spots in a row, mouse only (no key press)")
            for x, y in [(300, 250), (600, 250), (900, 250), (300, 500)]:
                pa.mouse.dblclick(x, y)  # the next double-click commits the previous box (pointer down outside)
            time.sleep(0.2)
            check(texts(pa) == ["no name"] * 4, f"4 boxes titled 'no name': {texts(pa)}")
            wait_js(pb, "() => Object.keys(VT.app.model.doc.nodes).length === 4")
            check(texts(pb) == ["no name"] * 4, "Bob sees 4 'no name' boxes")
            pa.screenshot(path=str(OUT / "ux_create_1.png"))

            step("a click on empty space after the last double-click commits it and keeps it")
            pa.mouse.click(1000, 600)
            time.sleep(0.2)
            check(texts(pa) == ["no name"] * 4, "still 4 boxes after clicking elsewhere")
            check(not pa.evaluate("VT.app.editor.isEditing()"), "no edit state is left open")

            step("rapid double-clicks: 3 more, no waiting in between")
            for x, y in [(1100, 150), (1200, 300), (1100, 450)]:
                pa.mouse.dblclick(x, y)
            pa.mouse.click(1000, 700)
            time.sleep(0.2)
            check(texts(pa) == ["no name"] * 7, f"7 boxes after 3 quick double-clicks: {len(texts(pa))}")

            step("rename one by double-click + typing: the selected default text is replaced")
            first = ids(pa)[0]
            b = box(pa, first)
            pa.mouse.dblclick(b["cx"], b["cy"])
            wait_editor(pa)
            time.sleep(0.1)
            pa.keyboard.type("Renamed")
            pa.keyboard.press("Enter")
            check("Renamed" in texts(pa) and texts(pa).count("no name") == 6, f"one box renamed: {texts(pa)}")
            wait_js(pb, "() => Array.from(Object.keys(VT.app.model.doc.nodes)).some(i => VT.app.model.textOf(i) === 'Renamed')")

            step("a brand-new box: typing right away replaces 'no name' (selected)")
            pa.mouse.dblclick(500, 650)
            wait_editor(pa)
            time.sleep(0.1)
            pa.keyboard.type("Typed")
            pa.keyboard.press("Enter")
            check("Typed" in texts(pa) and len(texts(pa)) == 8, f"typed replaced the default: {texts(pa)}")

            step("emptying a box's text and committing restores 'no name' (never deletes)")
            tid = [i for i in ids(pa) if pa.evaluate("i => VT.app.model.textOf(i)", i) == "Typed"][0]
            tb = box(pa, tid)
            pa.mouse.dblclick(tb["cx"], tb["cy"])
            wait_editor(pa)
            pa.keyboard.press("Control+a")
            pa.keyboard.press("Delete")
            pa.keyboard.press("Enter")
            check(len(texts(pa)) == 8 and texts(pa).count("no name") == 7, f"emptied box is 'no name' again: {texts(pa)}")

            step("a line pulled to empty space makes a 'no name' box; the menu item does too")
            n_before = len(texts(pa))
            nb = box(pa, ids(pa)[1])
            pa.mouse.move(nb["cx"], nb["cy"], steps=3)
            hh = pa.evaluate("""id => { const r = document.querySelector(`.handle[data-node-id="${id}"][data-anchor="s"]`).getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", ids(pa)[1])
            drag(pa, hh["x"], hh["y"], 700, 720, steps=10)
            wait_editor(pa)
            pa.mouse.click(1250, 700)  # commit by clicking away
            time.sleep(0.2)
            check(len(texts(pa)) == n_before + 1 and texts(pa).count("no name") == 8, f"the dragged-out box is 'no name': {texts(pa)}")
            pa.mouse.click(1250, 700, button="right")
            pa.locator('.ctx-menu .ctx-item[data-key="create"]').click()
            wait_editor(pa)
            pa.mouse.click(1300, 100)
            time.sleep(0.2)
            check(len(texts(pa)) == n_before + 2 and texts(pa).count("no name") == 9, "menu 'ここにボックスを作る' made another 'no name' box")

            step("a new group is titled 'no name'")
            pa.mouse.click(1300, 760)
            first = ids(pa)[0]
            fb = box(pa, first)
            pa.mouse.click(fb["cx"], fb["cy"])
            pa.keyboard.press("Control+g")
            g = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).filter(i => VT.app.model.doc.nodes[i].type === 'group')[0]")
            check(pa.evaluate("g => VT.app.model.textOf(g)", g) == "no name", "group title is 'no name'")
            wait_js(pb, "() => Object.keys(VT.app.model.doc.nodes).length >= 10")

            errs = list(errors)  # the server is never stopped here: a WebSocket error is a real one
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
