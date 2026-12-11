"""E2E for C-01 / B-02: a malformed %-sequence in a URL never stops the host's server, and an attachment whose hash a guest
wrote as garbage is drawn as a broken-file card that is never requested.

  1. raw GETs with broken %-sequences on the HOST listener (/%zz, /blob/%E0%A4%A, /s/%zz, /thumb/%E0..., /linkthumb/%zz) -> 400,
     the server still answers /api/ping
  2. the same on the SHARE listener, with a real guest session cookie (past the session gate) -> 400, server alive
  3. Bob (guest) writes an image node and a file node whose hash is "%E0%A4%A" into the shared drawing (what a hostile guest can do;
     the GUI never makes one): Alice (host) sees both as 「壊れたファイル」 cards, her page never asks for a URL with that hash,
     the server keeps running; double-clicking the card says it is broken
  4. the host is restarted and Alice opens the sheet again: the broken cards are still there and the server keeps running

Run: .venv\\Scripts\\python tests/e2e/s8_bad_url.py     Screenshots: tests/e2e/out/s8bu_*.png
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
from lib import quiet
from s6_invite import http_get, raw_get, start_via_ui, url_port
from stage1_smoke import OUT, check, step
from stage3_groups import errors, watch_errors

SHEET = "s8bad"
BAD = "%E0%A4%A"
BAD_PATHS = ["/%zz", "/blob/%E0%A4%A?sheet=" + SHEET, "/s/%zz", "/thumb/%E0%A4%A?sheet=" + SHEET + "&ext=docx", "/linkthumb/%zz.png?sheet=" + SHEET, "/api/sheets/%zz"]


def shot(page, name):
    p = OUT / f"s8bu_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def alive(host):
    return host.proc.poll() is None and http_get(f"http://127.0.0.1:{host.port}/api/ping")[0] == 200


def add_bad_nodes(page):
    page.evaluate("""bad => {
      VT.app.model.apply({type: 'addNode', content: {id: 'c_badimg', hash: bad, kind: 'image', name: 'x.png', mime: 'image/png', size: 1, w: 10, h: 10},
                          node: {id: 'n_badimg', type: 'image', contentId: 'c_badimg', x: 200, y: 200, w: 120, h: 90}});
      VT.app.model.apply({type: 'addNode', content: {id: 'c_badfile', hash: bad, kind: 'file', name: 'plan.docx', mime: 'application/octet-stream', size: 1},
                          node: {id: 'n_badfile', type: 'file', contentId: 'c_badfile', x: 400, y: 200, w: 220, h: 180}});
    }""", BAD)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s8bu-")
    host = Host(tmp, extra_args=["--share-bind", "127.0.0.1", "--no-office"]).start()
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ctx = lambda: browser.new_context(viewport={"width": 1280, "height": 800})

            step("broken %-sequences on the host listener -> 400, the server keeps running")
            for p in BAD_PATHS:
                st, _ = raw_get(host.port, p, {"Host": f"127.0.0.1:{host.port}"})
                check(st == 400, f"host GET {p} -> {st} (400)")
                check(alive(host), f"host alive after GET {p}")

            step("Alice opens the sheet and shares it; Bob joins as a guest")
            ca = ctx(); pa = ca.new_page(); watch_errors(pa, "Alice")
            asked = []
            pa.on("request", lambda r: asked.append(r.url) if ("%E0" in r.url or "/blob/invalid" in r.url) else None)
            join(pa, host.sheet_url(SHEET), "Alice")
            url = start_via_ui(pa)
            pa.click("#share-close-on")
            sport = url_port(url)
            cb = ctx(); pb = cb.new_page()
            join(pb, url, "Bob")
            cookie = "; ".join(f"{c['name']}={c['value']}" for c in cb.cookies())
            check("vts" in cookie, "Bob has a guest session cookie")

            step("broken %-sequences on the share listener (with Bob's session) -> 400, the server keeps running")
            for p in ["/%zz", "/blob/%E0%A4%A?sheet=" + SHEET, "/s/%zz", "/thumb/%zz?sheet=" + SHEET]:
                st, _ = raw_get(sport, p, {"Host": f"127.0.0.1:{sport}", "Cookie": cookie})
                check(st == 400, f"share GET {p} -> {st} (400)")
                check(alive(host), f"host alive after share GET {p}")

            step("Bob writes an image and a file node with a garbage hash; Alice sees broken-file cards, no request, server alive")
            add_bad_nodes(pb)
            pa.wait_for_function("() => document.querySelectorAll('.att-broken').length === 2", timeout=30000)
            pb.wait_for_function("() => document.querySelectorAll('.att-broken').length === 2", timeout=30000)
            txt = pa.evaluate("() => Array.from(document.querySelectorAll('.att-broken .att-name')).map(t => t.textContent)")
            check(all("壊れたファイル" in t for t in txt), f"cards say 壊れたファイル: {txt}")
            quiet(pa, 1500)  # give any (wrong) image / thumbnail request time to go out (time.sleep would deliver no request event)
            check(not asked, f"Alice's page never asked for the bad hash: {asked}")
            check(alive(host), "host alive after the guest's edit")
            shot(pa, "broken_cards")

            step("double-clicking a broken card says it is broken (no download, no new tab)")
            bb = pa.evaluate("() => { const r = document.querySelector('g.node[data-node-id=\"n_badimg\"]'); return r ? (b => [b.x + b.width / 2, b.y + b.height / 2])(r.getBoundingClientRect()) : null; }")
            if bb is None:
                bb = pa.evaluate("() => (b => [b.x + b.width / 2, b.y + b.height / 2])(document.querySelector('.att-broken').getBoundingClientRect())")
            pa.mouse.dblclick(bb[0], bb[1])
            pa.wait_for_function("() => document.getElementById('toast').textContent.includes('壊れています')", timeout=10000)
            check(True, "toast: このファイルは壊れています")
            check(len(ca.pages) == 1, "no new tab opened")

            step("restart the host: the sheet opens again with the broken cards, the server keeps running")
            ca.close(); cb.close()
            host.stop()
            time.sleep(0.5)
            host.start()
            cc = ctx(); pc = cc.new_page(); watch_errors(pc, "Alice2")
            asked2 = []
            pc.on("request", lambda r: asked2.append(r.url) if ("%E0" in r.url or "/blob/invalid" in r.url) else None)
            join(pc, host.sheet_url(SHEET), "Alice")
            pc.wait_for_function("() => document.querySelectorAll('.att-broken').length === 2", timeout=30000)
            quiet(pc, 1500)
            check(not asked2, f"no request for the bad hash after the restart: {asked2}")
            check(alive(host), "host alive after reopening the sheet")
            log = host.log.read_text(errors="replace")
            check("URIError" not in log, "no URIError in the server log")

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
