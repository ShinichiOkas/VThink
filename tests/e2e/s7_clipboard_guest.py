"""E2E S7: a GUEST (invited through the share URL) copies, cuts and pastes boxes too (web/js/clipboard.js), and the copy reaches the
host (the sync goes through the share listener). Real keys, real mouse. Same share-listener setup as s6_invite.py.

Run: .venv\\Scripts\\python tests/e2e/s7_clipboard_guest.py
"""
import shutil
import sys
import tempfile

from playwright.sync_api import sync_playwright

from host import Host, join
from stage1_smoke import check, step
from stage3_groups import box, make_box, wait_js, watch_errors, errors
from s6_invite import start_via_ui

SHEET = "gteam"


def count(page):
    return page.evaluate("() => Object.keys(VT.app.model.doc.nodes).length")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7cg-")
    host = Host(tmp, extra_args=["--share-bind", "127.0.0.1", "--share-grace-ms", "1500", "--share-watch-ms", "300", "--share-live-ms", "800", "--share-test"]).start()
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            perms = ["clipboard-read", "clipboard-write"]
            pa = browser.new_context(viewport={"width": 1300, "height": 800}, permissions=perms).new_page()
            pb = browser.new_context(viewport={"width": 1300, "height": 800}, permissions=perms).new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, host.sheet_url(SHEET), "Alice")
            make_box(pa, 400, 300, "idea")
            step("Alice shares; Bob joins as a guest")
            share_url = start_via_ui(pa)
            pa.click("#share-close-on")
            join(pb, share_url, "Bob")
            check(pb.locator("#guest-badge").is_visible(), "Bob is a guest")
            wait_js(pb, "() => Object.keys(VT.app.model.doc.nodes).length === 1")
            step("the guest selects the box, Ctrl+C, moves the mouse, Ctrl+V: a copy at the pointer, which the host sees")
            r = box(pb, pb.evaluate("() => Object.keys(VT.app.model.doc.nodes)[0]"))
            pb.mouse.click(r["cx"], r["cy"])
            pb.keyboard.press("Control+c")
            pb.wait_for_function("() => VT.app.clipboard.lastCopy")
            pb.wait_for_function("() => VT.app.clipboard.lastImage", timeout=30000)
            li = pb.evaluate("() => VT.app.clipboard.lastImage")
            check(not li.get("error") and li.get("pw", 0) > 100, f"the guest's copy has its PNG too ({li})")
            pb.mouse.move(700, 500, steps=3)
            pb.keyboard.press("Control+v")
            pb.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 2")
            wp = pb.evaluate("() => VT.Attach.clientToWorld({x: 700, y: 500})")
            p = pb.evaluate("() => { const id = VT.app.clipboard.lastPaste.roots[0], n = VT.app.model.doc.nodes[id]; return {x: n.x, y: n.y}; }")
            check(abs(p["x"] - wp["x"]) <= 1 and abs(p["y"] - wp["y"]) <= 1, f"the guest's paste is at the pointer {p} vs {wp}")
            wait_js(pa, "() => Object.keys(VT.app.model.doc.nodes).length === 2")
            check(True, "the host sees the guest's copy")
            step("the guest cuts it and brings it back")
            pb.keyboard.press("Control+x")
            wait_js(pb, "() => Object.keys(VT.app.model.doc.nodes).length === 1")
            pb.keyboard.press("Control+v")
            wait_js(pb, "() => Object.keys(VT.app.model.doc.nodes).length === 2")
            wait_js(pa, "() => Object.keys(VT.app.model.doc.nodes).length === 2")
            check(True, "Ctrl+X then Ctrl+V as a guest works and syncs")
            if errors:
                raise AssertionError("page errors: " + "; ".join(errors))
            print("S7 CLIPBOARD GUEST OK", flush=True)
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except Exception as e:
        print("FAIL:", repr(e), file=sys.stderr, flush=True)
        sys.exit(1)
