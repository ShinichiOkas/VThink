"""Stage 6a E2E: invite = share only while needed, with a temporary URL (docs/stage6-invite-notes.md, section 8).

Alice = host (http://localhost:<port>/s/team), Bob/Carol = guests who come in through the share URL.
The server runs with --share-bind 127.0.0.1: the share listener is a SECOND listener on another port
(on this PC a self-connection to the LAN IP is blocked by the firewall policy, so the real LAN reach is
NOT tested here; see "未確認" in the notes). Everything else (separate listener, token, cookie exchange,
public surface, kick, expiry, re-issue, host leaving, IP change, CSRF/Host/Origin checks) is real.

Run: .venv\\Scripts\\python tests/e2e/s6_invite.py     Screenshots: tests/e2e/out/s6_*.png
"""
import http.client
import json
import re
import shutil
import socket
import sys
import tempfile
import time
import urllib.error
import urllib.request

from playwright.sync_api import sync_playwright

from host import Host, console_text, join, restart_noise
from stage1_smoke import OUT, check, step
from stage2_sync import wait_text

errors = []
SHEET = "team"


def shot(page, name):
    p = OUT / f"s6_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {console_text(m)}") if m.type == "error" else None)


def http_get(url, headers=None, method="GET", data=None):
    """(status, body) without following redirects or raising."""
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a, **k):
            return None
    op = urllib.request.build_opener(NoRedirect)
    req = urllib.request.Request(url, headers=headers or {}, method=method, data=data)
    for attempt in range(3):
        try:
            with op.open(req, timeout=5) as r:
                return r.status, r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode("utf-8", "replace")
        except (ConnectionError, urllib.error.URLError):
            # a 403 sent while the POST body is still unread can come back as a Windows connection reset (WinError 10053) under load;
            # the request is idempotent here (every call is refused), so retry the transport, never the verdict
            if attempt == 2:
                raise
            time.sleep(0.3)


def raw_get(port, path, headers):
    for attempt in range(3):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            c.putrequest("GET", path, skip_host=True, skip_accept_encoding=True)
            for k, v in headers.items():
                c.putheader(k, v)
            c.endheaders()
            r = c.getresponse()
            return r.status, r.read().decode("utf-8", "replace")
        except (ConnectionError, TimeoutError):  # same transport reset as http_get (WinError 10053 under load); the verdict is never retried
            if attempt == 2:
                raise
            time.sleep(0.3)
        finally:
            c.close()


def ws_handshake_status(port, path, headers):
    """Raw WebSocket upgrade; returns the HTTP status line number, or None when the socket was just closed."""
    s = socket.create_connection(("127.0.0.1", port), timeout=5)
    lines = [f"GET {path} HTTP/1.1", "Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==", "Sec-WebSocket-Version: 13"]
    lines += [f"{k}: {v}" for k, v in headers.items()]
    s.sendall(("\r\n".join(lines) + "\r\n\r\n").encode())
    try:
        data = s.recv(200)
    except OSError:
        data = b""
    s.close()
    m = re.match(rb"HTTP/1\.1 (\d+)", data)
    return int(m.group(1)) if m else None


def port_closed(port):
    s = socket.socket()
    s.settimeout(2)
    try:
        s.connect(("127.0.0.1", port))
        return False
    except OSError:
        return True
    finally:
        s.close()


def wait_port_closed(port, timeout=20):
    end = time.time() + timeout
    while time.time() < end:
        if port_closed(port):
            return True
        time.sleep(0.2)
    return False


def share_state(host):
    return json.loads(http_get(f"http://127.0.0.1:{host.port}/api/share/state")[1])


def url_port(url):
    return int(re.match(r"http://[^:/]+:(\d+)/", url).group(1))


def overlay_text(page, timeout=30000):
    page.wait_for_selector("#guest-overlay", state="visible", timeout=timeout)
    return page.inner_text("#guest-overlay-text")


def open_dialog(page):
    page.click("#btn-share")
    page.wait_for_selector("#share-dialog", state="visible")


def start_via_ui(page):
    open_dialog(page)
    page.click("#share-start")
    page.wait_for_selector("#share-pane-on", state="visible")
    url = page.input_value("#share-url")
    return url


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s6-")
    host = Host(tmp, extra_args=["--share-bind", "127.0.0.1", "--share-grace-ms", "1500", "--share-watch-ms", "300", "--share-live-ms", "800", "--share-test"]).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ctx = lambda: browser.new_context(viewport={"width": 1280, "height": 800})
            ca = ctx()
            pa = ca.new_page()
            watch_errors(pa, "Alice")

            step("Alice draws a box; nothing is shared yet (no share listener, no badge)")
            join(pa, url, "Alice")
            pa.mouse.dblclick(400, 300)
            pa.wait_for_selector("#editor", state="visible")
            pa.wait_for_function("document.activeElement && document.activeElement.id === 'editor'")  # focus comes in a setTimeout(0)
            pa.keyboard.type("idea")
            pa.keyboard.press("Enter")
            wait_text(pa, "idea")
            st = share_state(host)
            check(st["role"] == "host" and st["open"] is False, f"share is closed at first {st['open']}")
            check(not pa.locator("#share-badge").is_visible(), "no share badge while not sharing")
            check(pa.locator("#btn-share").is_visible(), "the host sees a [共有…] button")
            shot(pa, "00_host_before")

            step("Alice opens the share dialog and starts sharing -> URL, QR, badge")
            open_dialog(pa)
            check(pa.locator("#share-pane-off").is_visible(), "dialog shows the start form")
            check(pa.input_value("#share-ttl") == "14400", "default expiry is 4 hours")
            check(pa.locator("#share-approve").is_disabled(), "approval option is shown as unimplemented (disabled)")
            shot(pa, "01_dialog_off")
            pa.click("#share-start")
            pa.wait_for_selector("#share-pane-on", state="visible")
            share_url = pa.input_value("#share-url")
            sp = url_port(share_url)
            check(share_url.startswith("http://127.0.0.1:") and "/j/" in share_url, f"share URL has IP, port and /j/<token>: {share_url}")
            check(sp != host.port, f"the share listener is a different port ({sp} vs {host.port})")
            token = share_url.rsplit("/", 1)[1]
            check(len(token) >= 22, f"token is long (128 bit): {len(token)} chars")
            check(pa.locator("#share-qr svg").count() == 1, "a QR code is shown")
            pa.wait_for_function("document.getElementById('share-badge-text').textContent.includes('共有中')")
            badge = pa.inner_text("#share-badge-text")
            check("残り 3:5" in badge or "残り 4:00" in badge, f"badge shows the remaining time: {badge}")
            check("0 人" in badge, f"badge shows 0 people: {badge}")
            pa.wait_for_function("document.getElementById('diag-self').textContent.includes('OK')", timeout=30000)
            check("まだ誰も入っていません" in pa.inner_text("#share-people"), "people list says nobody yet")
            shot(pa, "02_dialog_on")
            pa.click("#share-close-on")

            step("the share listener only has a minimal public surface")
            base = f"http://127.0.0.1:{sp}"
            check(http_get(base + "/s/" + SHEET)[0] == 403, "/s/<sheet> without the cookie: 403")
            check(http_get(base + "/api/ping")[0] == 403, "/api/ping without the cookie: 403")
            check(http_get(base + "/j/not-the-token")[0] == 404, "a wrong token: 404 info page")
            check(http_get(base + "/api/share/stop", method="POST", data=b"{}")[0] == 403, "admin API on the share listener does nothing")
            check(share_state(host)["open"] is True, "...and sharing is still open")
            check(http_get(base + "/__reach")[0] == 200, "/__reach (diagnostics) answers")

            step("Bob opens the share URL -> name -> the drawing; the token leaves the URL")
            cb = ctx()
            pb = cb.new_page()
            watch_errors(pb, "Bob")
            join(pb, share_url, "Bob")
            check(pb.url == f"{base}/s/{SHEET}", f"Bob's URL no longer has the token: {pb.url}")
            wait_text(pb, "idea")
            ck = [c for c in cb.cookies() if c["name"] == f"vts{sp}"]
            check(len(ck) == 1 and ck[0]["httpOnly"] and ck[0]["sameSite"] == "Strict", f"session cookie is HttpOnly + SameSite=Strict: {ck}")
            check(pb.locator("#guest-badge").is_visible() and not pb.locator("#btn-share").count(), "Bob is a guest: tag shown, no [共有…] button")
            pa.wait_for_function("document.getElementById('share-badge-text').textContent.includes('1 人')", timeout=30000)
            open_dialog(pa)
            pa.wait_for_selector("#share-people li[data-sid]")
            check("Bob" in pa.inner_text("#share-people"), "Alice's participant list shows Bob")
            shot(pa, "03_people")
            pa.click("#share-close-on")
            check(len(share_state(host)["people"]) == 1, "state: 1 participant")

            step("Bob draws; Alice sees it (sync works through the share listener)")
            pb.mouse.dblclick(800, 520)
            pb.wait_for_selector("#editor", state="visible")
            pb.wait_for_function("document.activeElement && document.activeElement.id === 'editor'")  # focus comes in a setTimeout(0)
            pb.keyboard.type("bob idea")
            pb.keyboard.press("Enter")
            wait_text(pa, "bob idea")
            check(True, "Alice sees 'bob idea'")
            pa.wait_for_function("document.querySelectorAll('#people .chip').length === 2")
            shot(pb, "04_bob")

            step("Bob cannot reach admin things or other sheets")
            r = pb.evaluate("""async () => { const a = await fetch('/api/share/stop', {method:'POST', headers:{'X-VT-Control':'x'}, body:'{}'}); const s = await fetch('/api/share/state').then(r => r.json()); return [a.status, s.role]; }""")
            check(r[0] == 404 and r[1] == "guest", f"Bob: the admin path does not exist (404), state role is guest {r}")
            status, body = http_get(base + "/s/other", headers={"Cookie": f"vts{sp}={ck[0]['value']}"})
            check(status == 403, f"another sheet via Bob's cookie: 403 ({status})")
            check(share_state(host)["open"] is True, "sharing still open after Bob's attempts")

            step("CSRF / DNS rebinding / cross-site checks on the host's loopback listener")
            hp = host.port
            check(raw_get(hp, "/api/share/state", {"Host": "evil.example"})[0] == 403, "foreign Host header: 403")
            check(raw_get(hp, "/api/share/state", {"Host": f"127.0.0.1:{hp}", "Origin": "http://evil.example"})[0] == 403, "foreign Origin: 403")
            check(http_get(f"http://127.0.0.1:{hp}/api/share/stop", method="POST", data=b"{}")[0] == 403, "POST without the control token: 403")
            check(http_get(f"http://127.0.0.1:{hp}/api/share/stop", method="POST", data=b"{}", headers={"X-VT-Control": "wrong"})[0] == 403, "POST with a wrong token: 403")
            check(ws_handshake_status(hp, f"/ws/{SHEET}", {"Host": f"127.0.0.1:{hp}", "Origin": "http://evil.example"}) is None, "cross-site WebSocket to the host: refused")
            check(ws_handshake_status(sp, f"/ws/{SHEET}", {"Host": f"127.0.0.1:{sp}"}) is None, "share WebSocket without the cookie: refused")
            check(ws_handshake_status(sp, f"/ws/{SHEET}", {"Host": f"127.0.0.1:{sp}", "Cookie": f"vts{sp}={ck[0]['value']}", "Origin": "http://evil.example"}) is None, "share WebSocket with a foreign Origin: refused")
            check(share_state(host)["open"] is True, "sharing survived all of that")

            step("Alice kicks Bob -> Bob's screen says so; reloading does not get back in")
            open_dialog(pa)
            pa.click("#share-people li[data-sid] .kick")
            t = overlay_text(pb)
            check("外されました" in t, f"Bob sees: {t}")
            shot(pb, "05_kicked")
            pb.reload()
            check("外されました" in pb.inner_text("body"), "after reload Bob still gets the 'removed' page, not the drawing")
            pa.click("#share-close-on")
            cb.close()

            step("Alice re-issues the link: old link dead, old guests out, new link works")
            cc = ctx()
            pc = cc.new_page()
            watch_errors(pc, "Carol")
            join(pc, share_url, "Carol")
            wait_text(pc, "idea")
            open_dialog(pa)
            pa.click("#share-regen")
            t = overlay_text(pc)
            check("無効" in t, f"Carol sees: {t}")
            pa.wait_for_function(f"document.getElementById('share-url').value && !document.getElementById('share-url').value.endsWith('{token}')")
            new_url = pa.input_value("#share-url")
            pa.click("#share-close-on")
            status, body = http_get(share_url)
            check(status == 410 and "無効" in body, f"old link: 410 and 'invalid' ({status})")
            cc.close()
            cd = ctx()
            pd = cd.new_page()
            watch_errors(pd, "Dave")
            join(pd, new_url, "Dave")
            wait_text(pd, "idea")
            check(True, "Dave gets in with the new link")

            step("Alice stops sharing -> Dave is told; the port is closed")
            open_dialog(pa)
            pa.click("#share-stop")
            t = overlay_text(pd)
            check("終了" in t, f"Dave sees: {t}")
            check(wait_port_closed(sp), "share port no longer accepts connections")
            check(not pa.locator("#share-badge").is_visible(), "badge is gone")
            check(share_state(host)["open"] is False, "state is closed")
            shot(pd, "06_ended")
            pa.click("#share-close-off")
            cd.close()

            step("expiry: a 10 second share closes by itself (long enough that a loaded machine still joins in time)")
            r = pa.evaluate("() => VT.share.start({sheet: 'team', ttlSec: 10}).then(s => s.urls.primary)")
            exp_url = r
            ep = url_port(exp_url)
            ce = ctx()
            pe = ce.new_page()
            join(pe, exp_url, "Erin")
            wait_text(pe, "idea")
            t = overlay_text(pe, timeout=40000)
            check("期限" in t, f"Erin sees: {t}")
            check(wait_port_closed(ep, timeout=20), "expired share port is closed")
            pa.wait_for_function("!document.getElementById('share-badge') || document.getElementById('share-badge').style.display === 'none'", timeout=30000)
            check(share_state(host)["open"] is False, "state closed after expiry")
            ce.close()

            step("max people = 1: the second person is turned away")
            pa.evaluate("() => VT.share.start({sheet: 'team', ttlSec: 0, maxPeople: 1})")
            mu = pa.input_value("#share-url") if pa.locator("#share-url").is_visible() else share_state(host)["urls"]["primary"]
            mu = share_state(host)["urls"]["primary"]
            cf = ctx(); pf = cf.new_page()
            join(pf, mu, "Fay")
            wait_text(pf, "idea")
            status, body = http_get(mu)
            check(status == 403 and "上限" in body, f"a second person: 403 'full' ({status})")
            cf.close()
            time.sleep(1.2)  # Fay is no longer live (--share-live-ms 800)

            step("IP change (simulated 127.0.0.1 -> 127.0.0.2): host is told, link re-issued, old guests told")
            cg = ctx(); pg = cg.new_page()
            join(pg, mu, "Gus")  # Fay left, so there is room again
            wait_text(pg, "idea")
            old_port = url_port(mu)
            pa.evaluate("() => fetch('/api/share/_sim', {method:'POST', headers:{'X-VT-Control': VT.share.state.controlToken}, body: JSON.stringify({address:'127.0.0.2'})})")
            pa.wait_for_function("VT.share.state.address === '127.0.0.2'", timeout=30000)
            t = overlay_text(pg)
            check("接続先が変わりました" in t, f"Gus sees: {t}")
            new_primary = share_state(host)["urls"]["primary"]
            check(new_primary.startswith("http://127.0.0.2:") and new_primary.endswith(mu.rsplit("/", 1)[1]), f"new URL has the new IP and the SAME token: {new_primary}")
            check(wait_port_closed(old_port), "old port closed")
            open_dialog(pa)
            check("IP が変わった" in pa.inner_text("#share-ipnotice"), "Alice's dialog explains the change")
            shot(pa, "07_ip_changed")
            pa.click("#share-close-on")
            ch = ctx(); ph = ch.new_page()
            join(ph, new_primary, "Hana")
            wait_text(ph, "idea")
            check(True, "Hana gets in through the new URL")
            ch.close(); cg.close()

            step("host leaving: closing Alice's window ends the share after the grace period")
            ep2 = url_port(share_state(host)["urls"]["primary"])
            ca.close()
            end = time.time() + 30
            while time.time() < end and share_state(host)["open"]:
                time.sleep(0.2)
            check(share_state(host)["open"] is False, "share ended after the host left")
            check(wait_port_closed(ep2), "share port closed after the host left")

            # allowed: a guest put out / a share that ended (403 / 410, the lost connection) and the admin call Bob's page
            # makes on purpose above (404 on the share listener); nothing else
            errs = [e for e in errors if not restart_noise(e) and not re.search(r"status of (403|410)\b", e)
                    and not re.search(r"status of 404 .*\[[^\]]*/api/share/stop\]$", e)]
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
