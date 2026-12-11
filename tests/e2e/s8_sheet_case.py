"""E2E for C-05: sheet ids are case-insensitive. /s/default and /s/Default are ONE sheet (Windows file names are case-insensitive, so
two Y.Docs used to fight over default.yjs and one side's edits were lost).

  1. Alice opens /s/casey and draws 「lower」; in another tab she types /s/CaseY: the address becomes /s/casey and 「lower」 is there;
     she draws 「upper」 there and the first tab shows it too
  2. a provider connected straight to /ws/CASEY (no page redirect) edits the same document
  3. the sheet list has ONE entry for it; after a restart /s/CASEY opens the whole drawing (both boxes + the raw edit), and only
     casey.yjs is on disk
  4. a sheet first made with capitals (/s/MixedCase) keeps its spelling: /s/mixedcase goes to /s/MixedCase
  5. shared: a guest asking the share listener for /s/CASEY is sent to /s/casey (same sheet), the guest's sync works

Run: .venv\\Scripts\\python tests/e2e/s8_sheet_case.py     Screenshots: tests/e2e/out/s8sc_*.png
"""
import json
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
from lib import wait_page_saved
from s6_invite import http_get, raw_get, start_via_ui, url_port
from stage1_smoke import OUT, check, step
from stage2_sync import wait_text
from stage3_groups import errors, make_box, watch_errors

SHEET = "casey"


def shot(page, name):
    p = OUT / f"s8sc_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def labels(page):
    return sorted(page.evaluate("() => Object.values(VT.app.model.doc.contents).map(c => c.text).filter(Boolean)"))


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s8sc-")
    host = Host(tmp, extra_args=["--share-bind", "127.0.0.1", "--no-office"]).start()
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ctx = browser.new_context(viewport={"width": 1280, "height": 800})

            step("Alice draws 「lower」 on /s/casey; a second tab on /s/CaseY lands on /s/casey and sees it")
            pa = ctx.new_page(); watch_errors(pa, "tab1")
            join(pa, host.sheet_url(SHEET), "Alice")
            make_box(pa, 300, 300, "lower")
            pb = ctx.new_page(); watch_errors(pb, "tab2")
            join(pb, host.sheet_url("CaseY"), "Alice")
            check(pb.url.endswith("/s/casey"), f"address became /s/casey: {pb.url}")
            check(pb.evaluate("() => VT.app.sheet") == SHEET, "the page's sheet is 'casey'")
            wait_text(pb, "lower", timeout=30000)
            make_box(pb, 600, 300, "upper")
            wait_text(pa, "upper", timeout=30000)
            check(labels(pa) == ["lower", "upper"], f"both tabs hold both boxes: {labels(pa)}")

            step("a provider straight on /ws/CASEY (no redirect) edits the same document")
            pa.evaluate("""() => new Promise((ok, no) => {
              const d = new Y.Doc(), url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
              const p = new YWebsocketProvider(url, 'CASEY', d, { disableBc: true });
              p.on('sync', s => { if (!s) return;
                if (d.getMap('nodes').size !== VT.app.model.ynodes.size) { no('other doc: ' + d.getMap('nodes').size); return; }
                d.getMap('settings').set('rawEdit', 'via-CASEY'); setTimeout(() => { p.destroy(); ok(); }, 500); });
              setTimeout(() => no('no sync'), 20000);
            })""")
            pb.wait_for_function("() => VT.app.ydoc.getMap('settings').get('rawEdit') === 'via-CASEY'", timeout=30000)
            check(True, "the raw /ws/CASEY edit reached the /s/casey pages")

            step("one sheet in the list; after a restart /s/CASEY opens everything, only casey.yjs on disk")
            st, body = http_get(f"http://127.0.0.1:{host.port}/api/sheets")
            ids = [s["id"] for s in json.loads(body)["sheets"]]
            check([i for i in ids if i.lower() == SHEET] == [SHEET], f"one entry: {ids}")
            wait_page_saved(host, page=pb)  # the host has written it (a kill does not save)
            pa.close(); pb.close()
            host.stop(); host.start()
            pc = ctx.new_page(); watch_errors(pc, "tab3")
            join(pc, host.sheet_url("CASEY"), "Alice")
            check(pc.url.endswith("/s/casey"), f"/s/CASEY -> /s/casey: {pc.url}")
            check(labels(pc) == ["lower", "upper"], f"both boxes after the restart: {labels(pc)}")
            check(pc.evaluate("() => VT.app.ydoc.getMap('settings').get('rawEdit')") == "via-CASEY", "the raw edit after the restart")
            files = sorted(p.name for p in (host.data_dir / "sheets").glob("*.yjs") if p.name.lower().startswith("casey"))
            check(files == ["casey.yjs"], f"only casey.yjs: {files}")
            shot(pc, "after_restart")

            step("a sheet made with capitals keeps them: /s/mixedcase -> /s/MixedCase")
            pm = ctx.new_page(); watch_errors(pm, "mixed")
            join(pm, host.sheet_url("MixedCase"), "Alice")
            make_box(pm, 300, 300, "mixed")
            time.sleep(0.8)
            pm2 = ctx.new_page(); watch_errors(pm2, "mixed2")
            join(pm2, host.sheet_url("mixedcase"), "Alice")
            check(pm2.url.endswith("/s/MixedCase"), f"/s/mixedcase -> /s/MixedCase: {pm2.url}")
            wait_text(pm2, "mixed", timeout=30000)
            pm.close(); pm2.close()

            step("shared: the guest's /s/CASEY on the share listener goes to /s/casey; the guest syncs")
            url = start_via_ui(pc)
            pc.click("#share-close-on")
            sport = url_port(url)
            cg = browser.new_context(viewport={"width": 1280, "height": 800})
            pg = cg.new_page(); watch_errors(pg, "guest")
            join(pg, url, "Bob")
            cookie = "; ".join(f"{c['name']}={c['value']}" for c in cg.cookies())
            st, _ = raw_get(sport, "/s/CASEY", {"Host": f"127.0.0.1:{sport}", "Cookie": cookie})
            check(st == 302, f"share /s/CASEY -> {st} (302 to the canonical sheet)")
            st, _ = raw_get(sport, "/s/other", {"Host": f"127.0.0.1:{sport}", "Cookie": cookie})
            check(st == 403, f"share /s/other -> {st} (403)")
            make_box(pg, 300, 500, "guest")
            wait_text(pc, "guest", timeout=30000)
            check(True, "the guest's box reached the host")
            cg.close()

            errs = [e for e in errors if "WebSocket" not in e and "Failed to load resource" not in e]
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
