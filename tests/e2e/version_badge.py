"""E2E: version badge + stale-build banner, driven like a user.

- the toolbar badge shows version / commit / build time; clicking copies the details
- touching a file under web/ while the server runs -> within ~20 s the banner
  "サーバーが古いコードで動いています" appears (the server process runs old code)
- restarting the server on the same port while the page stays open -> the banner
  "新しい版があります" appears (page old vs server new) and its Reload button works

Run: .venv\\Scripts\\python tests/e2e/version_badge.py
"""
import os
import re
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join, ROOT, restart_noise
from stage1_smoke import OUT, check, step

TOUCHED = ROOT / "web" / "app.css"


def wait_banner(page, state, timeout_s=25):
    page.wait_for_function(
        "s => { const b = document.getElementById('stale-banner'); return b && b.style.display !== 'none' && b.getAttribute('data-state') === s; }",
        arg=state, timeout=timeout_s * 1000)


def shot(page, name):
    p = OUT / f"badge_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-badge-")
    host = Host(tmp)
    st = TOUCHED.stat()
    orig = (st.st_atime, st.st_mtime)
    browser = None
    errors = []
    try:
        host.start()
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            ctx = browser.new_context(viewport={"width": 1400, "height": 800}, permissions=["clipboard-read", "clipboard-write"])
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(str(e)))
            logs = []
            page.on("console", lambda m: logs.append(m.text))
            join(page, host.sheet_url("badge"), "Alice")

            step("the badge shows version / commit / build time")
            page.wait_for_function("() => /^v\\d/.test(document.getElementById('build-badge').textContent)")
            text = page.inner_text("#build-badge")
            print("  badge:", text, flush=True)
            check(re.match(r"^v0\.5\.0 · [0-9a-f]{4,}(\+dirty)? · \d\d/\d\d \d\d:\d\d$", text) is not None, f"badge text looks right: {text}")
            check(page.is_visible("#build-badge"), "badge is visible")
            check(not page.is_visible("#stale-banner"), "no banner on a fresh page")
            check(any(l.startswith("VThink v0.5.0") for l in logs), "build line is in the browser console")
            ping = page.evaluate("() => fetch('/api/ping').then(r => r.json())")
            check(ping["app"] == "vthink" and ping["version"] == 2 and "maxBlobBytes" in ping, "ping keeps its old fields")
            check(set(ping["build"]) >= {"version", "commit", "dirty", "branch", "codeTime", "startedAt"} and ping["bootCodeTime"], f"ping has build info: {ping['build']}")
            shot(page, "badge")

            step("clicking the badge copies the details")
            page.click("#build-badge")
            clip = page.evaluate("() => navigator.clipboard.readText()")
            print("  clipboard:\n" + clip, flush=True)
            check("VThink v0.5.0" in clip and "commit:" in clip and "code time" in clip and "server started" in clip and "page loaded" in clip and "sheet: badge" in clip, "clipboard has the full details")
            check("コピーしました" in page.inner_text("#toast"), "toast says it was copied")

            step("touching a file under web/ -> 'server runs old code' banner within ~20 s")
            future = time.time() + 120
            os.utime(TOUCHED, (future, future))
            t0 = time.time()
            wait_banner(page, "server-old", 25)
            print(f"  banner after {time.time() - t0:.1f}s", flush=True)
            check("サーバーが古いコードで動いています" in page.inner_text("#stale-text"), "banner text: " + page.inner_text("#stale-text"))
            check(page.is_visible("#build-badge"), "badge still visible and toolbar not covered")
            shot(page, "server_old")

            step("restart the server on the same port, page stays open -> 'new version' banner + Reload")
            host.stop()
            host.start()
            wait_banner(page, "page-old", 25)
            check("新しい版があります" in page.inner_text("#stale-text") and "→" in page.inner_text("#stale-text"), "banner text: " + page.inner_text("#stale-text"))
            shot(page, "page_old")
            page.click("#stale-reload")
            page.wait_for_function("() => window.VT && VT.app && VT.app.synced === true", timeout=15000)
            page.wait_for_function("() => /^v\\d/.test(document.getElementById('build-badge').textContent)")
            time.sleep(1)
            check(not page.is_visible("#stale-banner"), "after Reload the banner is gone")
            shot(page, "after_reload")

            check(not [e for e in errors if not restart_noise(e)], f"no page errors: {errors}")
            print("\nALL STEPS PASSED")
            browser.close()
            browser = None
            return 0
    finally:
        os.utime(TOUCHED, orig)
        host.stop()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        sys.exit(run())
    except AssertionError as e:
        print("\nFAILED:", e, flush=True)
        sys.exit(1)
