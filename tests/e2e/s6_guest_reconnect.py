"""Stage 6 E2E: a guest who cannot reach the host for a while is NOT told the share is over; only a certain end is (C-5, C-12).

Alice = host, Bob = guest through the share URL (--share-bind 127.0.0.1, like s6_invite). Bob reaches the share listener through a
small TCP relay in this test, so the test can cut Bob off (every connection dropped, new ones closed at once) and let him back in.
  1. Bob is cut off for a while (the state checks fail, the sync is down) -> no "over" overlay;
     the status says it is reconnecting. Back online -> Bob draws and Alice sees it.
  2. Bob is cut off while Alice removes him -> when Bob is back, he is told he was removed (the reason, not "cannot connect").
  3. Once the overlay is up, the page stops asking the host for the state.

Run: .venv\\Scripts\\python tests/e2e/s6_guest_reconnect.py     Screenshots: tests/e2e/out/s6r_*.png
"""
import re
import shutil
import socket
import sys
import tempfile
import threading
import time

from playwright.sync_api import sync_playwright

from host import Host, join
from s6_invite import open_dialog, overlay_text, share_state, start_via_ui
from stage1_smoke import OUT, check, step
from stage2_sync import wait_text

errors = []
SHEET = "team"


def shot(page, name):
    p = OUT / f"s6r_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


class Relay:
    """127.0.0.1:<port> -> 127.0.0.1:<target>. cut(): drop every connection and close new ones at once; mend(): relay again."""

    def __init__(self, target):
        self.target = target
        self.open = True
        self.pairs = []
        self.lock = threading.Lock()
        self.srv = socket.socket()
        self.srv.bind(("127.0.0.1", 0))
        self.srv.listen(64)
        self.port = self.srv.getsockname()[1]
        threading.Thread(target=self._accept, daemon=True).start()

    def _accept(self):
        while True:
            try:
                c, _ = self.srv.accept()
            except OSError:
                return
            if not self.open:
                c.close()
                continue
            try:
                u = socket.create_connection(("127.0.0.1", self.target), timeout=5)
                u.settimeout(None)
            except OSError:
                c.close()
                continue
            with self.lock:
                self.pairs.append((c, u))
            threading.Thread(target=self._pump, args=(c, u), daemon=True).start()
            threading.Thread(target=self._pump, args=(u, c), daemon=True).start()

    def _pump(self, a, b):
        try:
            while True:
                d = a.recv(65536)
                if not d:
                    break
                b.sendall(d)
        except OSError:
            pass
        for s in (a, b):
            try:
                s.close()
            except OSError:
                pass

    def cut(self):
        self.open = False
        with self.lock:
            pairs, self.pairs = self.pairs, []
        for c, u in pairs:
            for s in (c, u):
                try:
                    s.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                try:
                    s.close()
                except OSError:
                    pass

    def mend(self):
        self.open = True

    def close(self):
        self.cut()
        self.srv.close()


def add_box(page, x, y, text):
    page.mouse.dblclick(x, y)
    page.wait_for_selector("#editor", state="visible")
    page.wait_for_function("document.activeElement && document.activeElement.id === 'editor'")
    page.keyboard.type(text)
    page.keyboard.press("Enter")


def wait_status(page, status, timeout=30000):
    page.wait_for_function(f"VT.app.status === '{status}'", timeout=timeout)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s6r-")
    host = Host(tmp, extra_args=["--share-bind", "127.0.0.1", "--share-grace-ms", "600000", "--share-live-ms", "800"]).start()
    browser = None
    relays = []
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ctx = lambda: browser.new_context(viewport={"width": 1280, "height": 800})
            ca = ctx()
            pa = ca.new_page()
            watch_errors(pa, "Alice")
            join(pa, host.sheet_url(SHEET), "Alice")
            add_box(pa, 400, 300, "idea")
            wait_text(pa, "idea")
            share_url = start_via_ui(pa)
            pa.click("#share-close-on")

            step("Bob is cut off for a while: no 'over' overlay, the status says reconnecting; back again he keeps working")
            sp = int(re.match(r"http://[^:/]+:(\d+)/", share_url).group(1))
            relay = Relay(sp)
            relays.append(relay)
            bob_url = share_url.replace(f":{sp}/", f":{relay.port}/")
            cb = ctx()
            pb = cb.new_page()
            watch_errors(pb, "Bob")
            join(pb, bob_url, "Bob")
            wait_text(pb, "idea")
            relay.cut()
            pb.wait_for_function("VT.app.status !== 'connected'", timeout=30000)
            time.sleep(12)  # four state checks (every 3 s) fail in a row while the sync is down
            check(not pb.locator("#guest-overlay").is_visible(), "no 'over' overlay while the host is only out of reach")
            st_text = pb.inner_text("#status")
            check(pb.evaluate("VT.app.status") != "connected" and ("再接続" in st_text or "接続しています" in st_text), f"the status says it is (re)connecting: {st_text}")
            check("届きません" in pb.inner_text("#guest-badge"), f"the guest tag says the host is out of reach: {pb.inner_text('#guest-badge')}")
            shot(pb, "01_cut_off")
            relay.mend()
            wait_status(pb, "connected", timeout=60000)
            add_box(pb, 800, 500, "back again")
            wait_text(pa, "back again", timeout=30000)
            check(True, "Bob's box drawn after coming back reaches Alice")
            check(not pb.locator("#guest-overlay").is_visible(), "still no overlay")
            pb.wait_for_function("document.getElementById('guest-badge').textContent.indexOf('届きません') < 0", timeout=30000)
            check(True, "the guest tag is back to normal")

            step("Bob is cut off while Alice removes him: back again, he is told he was removed")
            relay.cut()
            pb.wait_for_function("VT.app.status !== 'connected'", timeout=30000)
            open_dialog(pa)
            pa.wait_for_selector("#share-people li[data-sid] .kick")
            pa.click("#share-people li[data-sid] .kick")
            pa.click("#share-close-on")
            relay.mend()
            t = overlay_text(pb, timeout=30000)
            check("外されました" in t, f"Bob sees the reason: {t}")
            shot(pb, "02_kicked_while_away")

            step("after the overlay, the page no longer asks for the state")
            asks = []
            pb.on("request", lambda r: asks.append(r.url) if "/api/share/state" in r.url else None)
            time.sleep(7)
            check(not asks, f"no state requests after the end: {len(asks)}")
            check(share_state(host)["open"] is True, "the share itself is still open")
            cb.close()

            errs = [e for e in errors if "WebSocket" not in e and "Failed to load resource" not in e and "ERR_CONNECTION" not in e and "ERR_EMPTY_RESPONSE" not in e]
            check(not errs, f"no page errors: {errs}")
            print("\nALL STEPS PASSED")
            return 0
        finally:
            for r in relays:
                r.close()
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
