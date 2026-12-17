"""Presence after a reconnect, and how a peer's name / colour reach the toolbar (web/js/presence.js, web/js/main.js; C-3, C-10, C-13).

Alice and Bob on the host's page.
  1. Bob is editing a box (his lock). The host server restarts; both pages reconnect by themselves -> Alice sees Bob's chip again
     within a few seconds, and his lock when he edits again (they used to stay hidden until Bob's next presence renewal, 15 s or
     more). The cut closed his editor (view only, s8_view_only.py): the lock from before does not come back.
  2. A peer's name and colour are shown in the shape the page uses: at most 24 characters, a #rrggbb colour (else the default grey).
  3. Bob only moves his pointer -> Alice's toolbar chips are not rebuilt (same elements); a new name -> they are.

Run: .venv\\Scripts\\python tests/e2e/s8_presence_rejoin.py     Screenshots: tests/e2e/out/s8p_*.png
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join, restart_noise
from stage1_smoke import OUT, check, step, wait_editor
from stage2_sync import lock_labels, wait_text

errors = []
SHEET = "rejoin"


def shot(page, name):
    p = OUT / f"s8p_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def chips(page):
    return page.evaluate("() => Array.from(document.querySelectorAll('#people .chip')).map(c => ({text: c.textContent, bg: c.style.background, mark: c.dataset.mark || ''}))")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s8p-")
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
            pa.mouse.dblclick(400, 300)
            wait_editor(pa)
            pa.keyboard.type("idea")
            pa.keyboard.press("Enter")
            wait_text(pb, "idea")

            step("Bob edits the box; the host restarts; Alice sees Bob's chip and his next lock within a few seconds")
            pb.mouse.dblclick(400, 300)
            wait_editor(pb)
            pa.wait_for_function("Array.from(document.querySelectorAll('#layer-locks .lock-label')).some(t => t.textContent.indexOf('Bob') === 0)", timeout=10000)
            check(True, f"before the restart Alice sees {lock_labels(pa)}")
            time.sleep(0.5)
            host.stop()
            pa.wait_for_function("VT.app.status !== 'connected'", timeout=30000)
            pb.wait_for_function("VT.app.status !== 'connected'", timeout=30000)
            host.start()
            pa.wait_for_function("VT.app.status === 'connected'", timeout=60000)
            pb.wait_for_function("VT.app.status === 'connected'", timeout=60000)
            t0 = time.time()
            pa.wait_for_function("document.querySelectorAll('#people .chip').length === 2", timeout=6000)
            check(True, "Alice's toolbar has Bob's chip again")
            check(not pb.locator("#editor").is_visible() and not any("Bob" in x for x in lock_labels(pa)), "the cut closed Bob's editor; no lock is left over")
            pb.wait_for_function("VT.app.canEdit()", timeout=10000)
            pb.mouse.dblclick(400, 300)
            wait_editor(pb)
            try:
                pa.wait_for_function("Array.from(document.querySelectorAll('#layer-locks .lock-label')).some(t => t.textContent.indexOf('Bob') === 0)", timeout=6000)
                seen = True
            except Exception:
                seen = False
            check(seen, f"Alice sees Bob's lock {time.time() - t0:.1f} s after both reconnected (labels: {lock_labels(pa)})")
            shot(pa, "01_after_restart")
            pb.keyboard.press("Escape")

            step("a peer's name and colour are shown in the page's own shape")
            pb.evaluate("() => VT.app.presence.aw.setLocalStateField('user', {name: 'B'.repeat(40), color: 'rgb(1, 2, 3)'})")
            pa.wait_for_function("Array.from(document.querySelectorAll('#people .chip')).some(c => c.textContent.indexOf('BBBB') === 0)", timeout=10000)
            bob = [c for c in chips(pa) if c["text"].startswith("BBBB")][0]
            check(len(bob["text"]) <= 24, f"the name is at most 24 characters ({len(bob['text'])})")
            check(bob["bg"] in ("rgb(136, 136, 136)", "#888"), f"a colour that is not #rrggbb is shown as the default grey ({bob['bg']})")
            pb.evaluate("() => VT.app.presence.setUser({name: 'Bob', color: '#2b7de9'})")
            pa.wait_for_function("Array.from(document.querySelectorAll('#people .chip')).some(c => c.textContent === 'Bob')", timeout=10000)
            bob = [c for c in chips(pa) if c["text"] == "Bob"][0]
            check(bob["bg"] == "rgb(43, 125, 233)", f"a #rrggbb colour is shown as it is ({bob['bg']})")

            step("Bob only moves his pointer: Alice's chips stay the same elements; a new name rebuilds them")
            pa.evaluate("() => document.querySelectorAll('#people .chip').forEach(c => { c.dataset.mark = 'kept'; })")
            for i in range(10):
                pb.mouse.move(300 + i * 30, 500 + i * 5)
                time.sleep(0.05)
            pa.wait_for_function("Array.from(document.querySelectorAll('#layer-cursors .cursor-label')).some(t => t.textContent === 'Bob')", timeout=10000)
            time.sleep(0.5)
            check(all(c["mark"] == "kept" for c in chips(pa)), f"cursor moves do not rebuild the chips {chips(pa)}")
            pb.evaluate("() => VT.app.presence.setUser({name: 'Bobby', color: '#2b7de9'})")
            pa.wait_for_function("Array.from(document.querySelectorAll('#people .chip')).some(c => c.textContent === 'Bobby')", timeout=10000)
            check(True, "a new name shows at once")
            check(pa.evaluate("() => Array.from(document.querySelectorAll('#people .chip.me')).length") == 1, "Alice's own chip is still there (and clickable)")
            pa.click("#people .chip.me")
            pa.wait_for_selector("#name-dialog", state="visible", timeout=5000)
            check(True, "clicking her own chip opens the name dialog")
            pa.keyboard.press("Escape")

            errs = [e for e in errors if not restart_noise(e)]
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
