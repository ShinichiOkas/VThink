"""E2E for review L3 (A-6): the box / line someone is editing disappears -> the editor closes and says so.

Two people (two browser contexts) on one sheet:
  1. Alice makes boxes 'left' and 'right' and a line between them.
  2. Bob double-clicks the line and types a label (still editing). Alice selects 'left' and presses Delete (the box
     is not locked, its line goes with it) -> Bob's editor closes, his toast says the line he was editing is gone.
  3. Bob double-clicks 'right' and types (still editing). Alice presses 「クリア」 and accepts -> Bob's editor closes,
     the toast says the box is gone, the text he typed is on his clipboard.
  4. Control: Bob edits a box and closes it with Enter himself -> no such toast.
  5. No page errors.

Run: .venv\\Scripts\\python tests/e2e/s8_editor_gone.py     Screenshots: tests/e2e/out/s8eg_*.png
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
from stage1_smoke import OUT, check, edges, handle_center, node_by_text, step, wait_editor
from stage3_groups import make_box

errors = []
SHEET = "editorgone"


def shot(page, name):
    p = OUT / f"s8eg_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def wait_toast(page, part, timeout=8000):
    page.wait_for_function(
        """p => { const t = document.getElementById('toast'); return t && t.style.display !== 'none' && t.textContent.indexOf(p) >= 0; }""",
        arg=part, timeout=timeout)
    return page.inner_text("#toast")


def editor_open(page):
    return page.evaluate("document.getElementById('editor').style.display !== 'none' && VT.app.editor.isEditing()")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s8eg-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport={"width": 1280, "height": 800})
            cb = browser.new_context(viewport={"width": 1280, "height": 800})
            cb.grant_permissions(["clipboard-read", "clipboard-write"])
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            pa.on("dialog", lambda d: d.accept())
            join(pa, url, "Alice")
            join(pb, url, "Bob")
            pb.wait_for_function("document.querySelectorAll('#people .chip').length === 2")

            step("1. Alice makes 'left' and 'right' and a line between them")
            make_box(pa, 300, 300, "left")
            make_box(pa, 700, 300, "right")
            lf, rt = node_by_text(pa, "left"), node_by_text(pa, "right")
            pa.mouse.move(lf["cx"], lf["cy"], steps=3)
            h = handle_center(pa, lf["id"], "e")
            pa.mouse.move(h["x"], h["y"], steps=3)
            pa.mouse.down()
            pa.mouse.move(rt["cx"], rt["cy"], steps=12)
            pa.mouse.up()
            check(len(edges(pa)) == 1, "one line")
            pb.wait_for_function("document.querySelectorAll('#layer-edges .edge').length === 1")

            step("2. Bob edits the line's label; Alice deletes 'left' -> Bob's editor closes with a toast")
            e = edges(pb)[0]
            pb.mouse.dblclick(e["mx"], e["my"])
            wait_editor(pb)
            pb.keyboard.type("label by Bob")
            pa.wait_for_function("Array.from(document.querySelectorAll('#layer-edges text')).some(t => t.textContent.indexOf('label by Bob') >= 0)")
            pa.mouse.click(1200, 760)
            lf = node_by_text(pa, "left")
            pa.mouse.click(lf["cx"], lf["cy"])
            pa.keyboard.press("Delete")
            pb.wait_for_function("document.querySelectorAll('#layer-edges .edge').length === 0")
            msg = wait_toast(pb, "編集中の線が消えました")
            check(True, f"Bob's toast: {msg!r}")
            check(not editor_open(pb), "Bob's editor is closed")
            shot(pb, "01_line_gone")
            pb.wait_for_function("document.getElementById('toast').style.display === 'none'", timeout=5000)

            step("3. Bob edits 'right'; Alice presses Clear -> Bob's editor closes, his text is on his clipboard")
            rt = node_by_text(pb, "right")
            pb.mouse.dblclick(rt["cx"], rt["cy"])
            wait_editor(pb)
            pb.keyboard.press("End")
            pb.keyboard.type(" plus Bob's words")
            pa.wait_for_function("Array.from(document.querySelectorAll('#layer-nodes .node .label')).some(l => l.textContent.indexOf(\"Bob's words\") >= 0)")
            pa.click("#btn-clear")
            pb.wait_for_function("document.querySelectorAll('#layer-nodes .node').length === 0")
            msg = wait_toast(pb, "編集中の箱が消えました")
            check("クリップボード" in msg, f"Bob's toast mentions the clipboard: {msg!r}")
            check(not editor_open(pb), "Bob's editor is closed")
            clip = pb.evaluate("navigator.clipboard.readText()")
            check(clip == "right plus Bob's words", f"Bob's typed text is on his clipboard {clip!r}")
            shot(pb, "02_box_gone")
            pb.wait_for_function("document.getElementById('toast').style.display === 'none'", timeout=5000)

            step("4. Control: Bob edits a box and closes it himself -> no toast")
            make_box(pb, 500, 500, "bob box")
            time.sleep(0.4)
            check(pb.evaluate("document.getElementById('toast').style.display") == "none", "no toast on his own commit")
            check(not editor_open(pb), "editor closed by Enter")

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
