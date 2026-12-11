"""E2E for S-11 (review): one host server per data folder.

  1. host A runs on a data folder. A second server started on the SAME data folder (another port) does not start a second
     server: it says VThink is already running with this data folder (and would open A's page; --no-open here) and exits 0.
     A keeps serving; nothing listens on the second port.
  2. A is stopped hard (like closing the window): its lock stays behind. A new server on the folder starts (the lock is taken over)
     and the sheet drawn on A is there.
  3. a lock naming a live process that is not VThink (a reused process id): a new server takes it over and starts.

Never opens a browser (--no-open). Run: .venv\\Scripts\\python tests/e2e/s8_data_lock.py
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

from playwright.sync_api import sync_playwright

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import NODE, ROOT, Host, free_port, join, restart_noise, wait_saved
from stage1_smoke import check, step
from stage3_groups import errors, make_box, watch_errors

SHEET = "locked"


def listening(port):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/ping", timeout=1) as r:
            return b"vthink" in r.read()
    except OSError:
        return False


def texts(page):
    return sorted(page.evaluate("() => Object.values(VT.app.model.doc.contents).map(c => c.text).filter(Boolean)"))


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s8dl-")
    lock = os.path.join(tmp, "vthink.lock")
    host = Host(tmp, extra_args=["--no-office"]).start()
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ctx = browser.new_context(viewport={"width": 1280, "height": 860})

            step("host A runs; the lock names it")
            pa = ctx.new_page(); watch_errors(pa, "Alice")
            join(pa, host.sheet_url(SHEET), "Alice")
            since = host.changes()
            make_box(pa, 300, 300, "on A")
            held = json.load(open(lock, encoding="utf-8"))
            check(held["pid"] == host.proc.pid and held["port"] == host.port and held.get("boot"), f"lock: {held}")

            step("a second server on the same data folder does not start; A keeps serving")
            port2 = free_port()
            r = subprocess.run([str(NODE), str(ROOT / "server" / "main.js"), "--port", str(port2), "--data-dir", tmp, "--no-open", "--no-office"],
                               cwd=str(ROOT), stdin=subprocess.DEVNULL, capture_output=True, timeout=120)
            out = (r.stdout + r.stderr).decode("utf-8", "replace")
            check(r.returncode == 0 and "already running with this data folder" in out and str(host.port) in out, f"second server: {r.returncode} {out.strip()!r}")
            check(not listening(port2), "nothing listens on the second port")
            check(listening(host.port), "A still answers")
            check(json.load(open(lock, encoding="utf-8"))["pid"] == host.proc.pid, "the lock still names A")
            wait_saved(host, since)  # the box is on disk before A is stopped hard
            pa.close()

            step("A is stopped hard: its lock stays; a new server takes it over and has the sheet")
            host.stop()
            check(os.path.exists(lock), "the lock of the stopped server is still there")
            host.start()
            check(json.load(open(lock, encoding="utf-8"))["pid"] == host.proc.pid, "the new server holds the lock")
            pb = ctx.new_page(); watch_errors(pb, "Alice2")
            join(pb, host.sheet_url(SHEET), "Alice")
            check(texts(pb) == ["on A"], f"the sheet: {texts(pb)}")
            pb.close()

            step("a lock naming a live process that is not VThink is taken over")
            host.stop()
            with open(lock, "w", encoding="utf-8") as f:
                json.dump({"pid": os.getpid(), "port": free_port(), "boot": "not-a-server", "at": 0}, f)
            host.start()
            check(json.load(open(lock, encoding="utf-8"))["pid"] == host.proc.pid, "the new server holds the lock")
            log = host.log.read_text(encoding="utf-8", errors="replace")
            check("taking it over" in log, "the log says it took the lock over")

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
