"""E2E for review C-4 (decided: tell it when the editing starts): editing while the connection is down.

  1. Alice makes a box 'idea' (connected: no warning when she edits).
  2. The host server stops: Alice's status shows the connection is down.
  3. Alice double-clicks the box -> the editor opens (editing still works) and a toast says the connection is down and
     that only one side stays if someone else changes the same text.
  4. No page errors (the browser's own reconnect noise aside).

Run: .venv\\Scripts\\python tests/e2e/s8_offline_edit.py     Screenshots: tests/e2e/out/s8oe_*.png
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

from host import Host, join, restart_noise
from stage1_smoke import OUT, check, node_by_text, step, wait_editor
from stage3_groups import click_empty, make_box

errors = []
SHEET = "offlineedit"


def shot(page, name):
    p = OUT / f"s8oe_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def toast_text(page):
    return page.evaluate("() => { const t = document.getElementById('toast'); return t && t.style.display !== 'none' ? t.textContent : ''; }")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s8oe-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ctx = browser.new_context(viewport={"width": 1280, "height": 800})
            pa = ctx.new_page()
            pa.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
            pa.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
            join(pa, url, "Alice")

            step("1. Connected: editing gives no warning")
            make_box(pa, 400, 300, "idea")
            click_empty(pa)
            pa.wait_for_function("document.getElementById('toast').style.display === 'none'", timeout=5000)
            b = node_by_text(pa, "idea")
            pa.mouse.dblclick(b["cx"], b["cy"])
            wait_editor(pa)
            time.sleep(0.3)
            check("接続が切れています" not in toast_text(pa), "no warning while connected")
            pa.keyboard.press("Escape")

            step("2. The host stops: Alice's page sees the connection down")
            host.stop()
            pa.wait_for_function("VT.app.status !== 'connected'", timeout=30000)
            check(True, f"status: {pa.evaluate('VT.app.status')}")

            step("3. Alice double-clicks the box: the editor opens and the toast warns")
            click_empty(pa)
            b = node_by_text(pa, "idea")
            pa.mouse.dblclick(b["cx"], b["cy"])
            wait_editor(pa)
            pa.wait_for_function("() => document.getElementById('toast').textContent.indexOf('接続が切れています') >= 0 && document.getElementById('toast').style.display !== 'none'", timeout=5000)
            msg = toast_text(pa)
            check("片方だけ" in msg, f"the toast says what can happen: {msg!r}")
            pa.keyboard.press("End")
            pa.keyboard.type(" offline")
            check(pa.evaluate("VT.app.model.textOf(VT.app.editor.nodeId)") == "idea offline", "typing still works")
            shot(pa, "01_offline_warning")
            pa.keyboard.press("Enter")

            step("4. No page errors")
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
