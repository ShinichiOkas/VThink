"""E2E for S-04 (review): a save that fails is tried again by itself, and the host sees it while it fails.

  1. Alice (host) draws 2 boxes on /s/keep; they are saved
  2. another program holds keep.yjs open (the server cannot replace it); Alice draws a 3rd box and then does nothing:
     - the host page shows 「このシートを保存できていません」 (with how many failures)
  3. the other program lets go: with no further edit, the sheet is saved by itself (3 boxes in the file) and the notice goes away
  4. the host is stopped hard (like closing the window) and started again: the sheet opens with the 3 boxes

Run: .venv\\Scripts\\python tests/e2e/s8_save_retry.py     Screenshots: tests/e2e/out/s8sr_*.png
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

from host import Host, join, restart_noise, wait_saved
from stage1_smoke import OUT, check, step
from stage3_groups import errors, make_box, watch_errors

SHEET = "keep"


def shot(page, name):
    p = OUT / f"s8sr_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def texts(page):
    return sorted(page.evaluate("() => Object.values(VT.app.model.doc.contents).map(c => c.text).filter(Boolean)"))


def read_now(path):
    """The file's bytes, or None while the server is replacing it (Windows refuses to open it for that moment)."""
    try:
        return path.read_bytes()
    except PermissionError:
        return None


def wait_for(fn, what, timeout=30):
    deadline = time.time() + timeout
    while time.time() < deadline:
        v = fn()
        if v:
            return v
        time.sleep(0.2)
    raise AssertionError("timed out waiting for " + what)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s8sr-")
    host = Host(tmp, extra_args=["--no-office"]).start()
    browser = None
    held = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ctx = browser.new_context(viewport={"width": 1280, "height": 860})
            pa = ctx.new_page(); watch_errors(pa, "Alice")
            sheet_file = host.data_dir / "sheets" / (SHEET + ".yjs")

            step("Alice draws 2 boxes; they are saved")
            join(pa, host.sheet_url(SHEET), "Alice")
            make_box(pa, 300, 300, "first")
            since = host.changes()
            make_box(pa, 600, 300, "second")
            saved = wait_saved(host, since)
            check(sheet_file.exists() and saved["failing"] == [], f"saved: {saved}")

            step("another program holds the file: the 3rd box cannot be saved; the host page says so")
            held = open(sheet_file, "rb")  # Python opens without FILE_SHARE_DELETE: replacing the file fails
            before = sheet_file.read_bytes()
            make_box(pa, 450, 500, "third")
            pa.wait_for_selector("#save-notice", state="visible", timeout=30000)
            f = host.ping()["save"]
            check(f["unsaved"] == 1 and [x["sheet"] for x in f["failing"]] == [SHEET], f"the host's ping lists the sheet: {f}")
            t = pa.inner_text("#save-notice")
            check("保存できていません" in t and "失敗" in t, f"the notice: {t!r}")
            check(sheet_file.read_bytes() == before, "the file is unchanged while it is held")
            shot(pa, "failing")

            step("the other program lets go: saved by itself (no further edit), the notice goes away")
            held.close(); held = None
            wait_for(lambda: read_now(sheet_file) not in (None, before), "the file to be written again", timeout=60)
            pa.wait_for_selector("#save-notice", state="detached", timeout=30000)
            check(True, "the notice is gone")
            shot(pa, "saved")
            pa.close()

            step("the host is stopped hard and started again: the 3 boxes are there")
            host.stop(); host.start()
            pb = ctx.new_page(); watch_errors(pb, "Alice2")
            join(pb, host.sheet_url(SHEET), "Alice")
            check(texts(pb) == ["first", "second", "third"], f"after the restart: {texts(pb)}")
            pb.close()

            errs = [e for e in errors if not restart_noise(e)]
            check(not errs, f"no page errors: {errs}")
            print("\nALL STEPS PASSED")
            return 0
        finally:
            if held:
                held.close()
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
