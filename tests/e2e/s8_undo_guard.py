"""E2E for review L4 (A-1 = C-2): Ctrl+Z / Ctrl+Y keep what someone else holds or wrote.

Two people (two browser contexts = separate localStorage) on one sheet:
  1. Alice double-clicks, types 'alice box', Enter (create + text = one undo step). Bob sees it.
  2. Bob double-clicks that box and types ' and Bob' (still editing: he holds the edit lock). Alice sees the text.
  3. Alice presses Ctrl+Z -> nothing is removed; Alice's toast names Bob (the step is kept for later).
  4. Bob presses Enter (done). Alice presses Ctrl+Z again -> still nothing removed (Bob wrote in it), toast says so;
     the step is dropped, so one more Ctrl+Z does nothing either. Box and Bob's text stay on both screens.
  5. Control: Alice makes 'alice solo' nobody touches -> Ctrl+Z removes it for both, Ctrl+Y brings it back.
  6. No page errors.

Run: .venv\\Scripts\\python tests/e2e/s8_undo_guard.py     Screenshots: tests/e2e/out/s8ug_*.png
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
from stage1_smoke import OUT, check, node_by_text, nodes, step, wait_editor

errors = []
SHEET = "undoguard"


def shot(page, name):
    p = OUT / f"s8ug_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def wait_text(page, text, timeout=8000):
    page.wait_for_function(
        """t => Array.from(document.querySelectorAll('#layer-nodes .node .label'))
                 .some(l => l.textContent.replace(/\\u200b/g, '') === t)""",
        arg=text, timeout=timeout)


def wait_no_text(page, text, timeout=8000):
    page.wait_for_function(
        """t => !Array.from(document.querySelectorAll('#layer-nodes .node .label'))
                 .some(l => l.textContent.replace(/\\u200b/g, '') === t)""",
        arg=text, timeout=timeout)


def wait_toast(page, part, timeout=5000):
    """The toast hides after 1.8 s: wait for it to show a text containing `part`, return the text."""
    page.wait_for_function(
        """p => { const t = document.getElementById('toast'); return t && t.style.display !== 'none' && t.textContent.indexOf(p) >= 0; }""",
        arg=part, timeout=timeout)
    return page.inner_text("#toast")


def model_text(page, text_start):
    """Text of the box whose text starts with text_start (from the model, not the screen), or None."""
    return page.evaluate(
        """s => { const m = VT.app.model; const n = Object.values(m.doc.nodes).find(n => (m.textOf(n.id) || '').startsWith(s));
                  return n ? m.textOf(n.id) : null; }""", text_start)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s8ug-")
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

            step("Alice makes a box and types 'alice box' -> Bob sees it")
            pa.mouse.dblclick(400, 300)
            wait_editor(pa)
            pa.keyboard.type("alice box")
            pa.keyboard.press("Enter")
            wait_text(pb, "alice box")
            check(pa.evaluate("VT.app.history.canUndo()"), "Alice has one step to undo")

            step("Bob opens the same box and types ' and Bob' (still editing) -> Alice sees the text and Bob's lock")
            # Alice's edit lock goes away by presence, which can reach Bob after the text: wait for it, else Bob's
            # double-click is refused ("Alice is working on it") and no editor opens
            pb.wait_for_function("() => Object.keys(VT.app.ui.locks || {}).length === 0", timeout=10000)
            b = node_by_text(pb, "alice box")
            pb.mouse.dblclick(b["cx"], b["cy"])
            wait_editor(pb)
            pb.keyboard.type(" and Bob")
            wait_text(pa, "alice box and Bob")
            pa.wait_for_function("Array.from(document.querySelectorAll('#layer-locks .lock-label')).some(t => t.textContent.startsWith('Bob'))")
            check(True, "Alice sees Bob's text and his lock")

            step("Alice presses Ctrl+Z while Bob is editing -> the box stays, the toast names Bob")
            pa.mouse.click(1200, 760)  # empty spot
            pa.keyboard.press("Control+z")
            msg = wait_toast(pa, "Bob")
            check("戻せません" in msg, f"Alice's toast: {msg!r}")
            shot(pa, "01_refused_lock")
            time.sleep(0.3)
            check(model_text(pa, "alice box") == "alice box and Bob", "the box and Bob's text stay on Alice's side")
            check(model_text(pb, "alice box") == "alice box and Bob", "and on Bob's side")
            check(pb.evaluate("document.getElementById('editor').style.display") != "none", "Bob is still editing")

            step("Bob presses Enter; Alice presses Ctrl+Z again -> still refused (Bob wrote in it), the step is dropped")
            pb.keyboard.press("Enter")
            pa.wait_for_function("document.querySelectorAll('#layer-locks .lock-outline').length === 0")
            pa.wait_for_function("document.getElementById('toast').style.display === 'none'", timeout=5000)
            pa.mouse.click(1200, 760)
            pa.keyboard.press("Control+z")
            msg = wait_toast(pa, "ほかの人")
            check("戻せません" in msg, f"Alice's toast: {msg!r}")
            shot(pa, "02_refused_written")
            time.sleep(0.3)
            check(model_text(pa, "alice box") == "alice box and Bob" and model_text(pb, "alice box") == "alice box and Bob",
                  "the box and Bob's text stay on both sides")
            check(not pa.evaluate("VT.app.history.canUndo()"), "the refused step left Alice's undo stack")
            pa.keyboard.press("Control+z")
            time.sleep(0.4)
            check(len(nodes(pb)) == 1 and model_text(pb, "alice box") == "alice box and Bob", "one more Ctrl+Z changes nothing")
            shot(pb, "03_bob_keeps_text")

            step("Control: a box nobody else touched -> Ctrl+Z removes it for both, Ctrl+Y brings it back")
            pa.mouse.dblclick(700, 500)
            wait_editor(pa)
            pa.keyboard.type("alice solo")
            pa.keyboard.press("Enter")
            wait_text(pb, "alice solo")
            pa.mouse.click(1200, 760)
            pa.keyboard.press("Control+z")
            wait_no_text(pb, "alice solo")
            check(len(nodes(pb)) == 1, "only Alice's untouched box went away")
            pa.keyboard.press("Control+y")
            wait_text(pb, "alice solo")
            check(len(nodes(pb)) == 2, "Ctrl+Y brought it back")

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
