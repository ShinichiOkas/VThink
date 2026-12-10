"""E2E S7: a file a GUEST adds is treated like an internet download on the host (review C-03 / B-10).

The user's decision: 「招待した側が挙げたファイルは、ホスト側にダウンロード保存してください」.
  - the host's server saves a copy in the host's Downloads (<dir>\\<sheet>\\<name>) with the Mark-of-the-Web
    (NTFS stream Zone.Identifier, ZoneId=3)
  - who added it is decided by the listener that received the upload (not by anything the client writes)
  - the host's Office is NOT used for a guest's file on its own (the thumbnail runner is never reached), until the host
    chooses 「Office でサムネイルを作る（ゲストのファイル）」 on the card's right-click menu
  - the host sees a 「ゲストから」 mark and 「ダウンロードフォルダで開く」; the guest sees neither
  - a file the host adds behaves as before (its thumbnail is made)

SAFETY: never starts Office and never opens Explorer. The server runs with VTHINK_THUMB_STUB=1 (Office counts as present but
no program is started: the "runner" writes a fixed PNG and lists the hash) and VTHINK_NO_REVEAL=1; the Downloads target is a
temp folder (data/settings.json guestDownloadsDir), checked before anything is dropped. Office files are hand-written OOXML zips.

Run: .venv\\Scripts\\python tests/e2e/s7_guest_files.py
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

from host import Host, join, reload
from office_fixtures import docx_bytes
from stage1_smoke import OUT, check, step
from stage3_attachments import drop_files, png
from stage3_groups import wait_js
from s6_invite import start_via_ui
from ux_menu_groups import choose, item, rclick

SHEET = "guestfiles"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
errors = []


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" and "404" not in m.text else None)


def shot(page, name):
    p = OUT / f"s7_guestfiles_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def get_json(url):
    with urllib.request.urlopen(url, timeout=30) as r:
        return json.loads(r.read())


def stub_runs(host):
    return get_json(f"{host.base}/api/thumbs").get("stubRuns")


def face(page, hash_):
    return page.evaluate("""h => { const f = document.querySelector('#layer-nodes .att-face[data-hash="' + h + '"]'); if (!f) return null;
        const r = f.closest('.node').querySelector('.box').getBoundingClientRect();
        return {thumb: f.dataset.thumb || null, guest: f.dataset.guest === '1', mark: !!f.querySelector('.att-guest-mark'),
                cx: r.x + r.width / 2, cy: r.y + r.height / 2}; }""", hash_)


def hash_of(page, name):
    return page.evaluate("n => { const c = Object.values(VT.app.model.doc.contents).find(c => c.name === n); return c ? c.hash : null; }", name)


def zone_of(path):
    with open(str(path) + ":Zone.Identifier", "r", encoding="utf-8") as f:  # the NTFS alternate data stream
        return f.read()


def wait_saved(path, timeout=30):
    """(bytes, Zone.Identifier text) of a saved copy, once it is there and readable (a virus scanner may hold a new file briefly)."""
    deadline, last = time.time() + timeout, None
    while time.time() < deadline:
        try:
            return Path(path).read_bytes(), zone_of(path)
        except OSError as e:
            last = e
            time.sleep(0.2)
    raise AssertionError(f"{path} not saved / not readable: {last!r}")


def ps_stream(path):
    """The same check as a person would do: PowerShell Get-Item -Stream (read only)."""
    r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command",
                        "(Get-Item -LiteralPath $env:VT_P -Stream Zone.Identifier).Stream"],
                       capture_output=True, text=True, timeout=60, stdin=subprocess.DEVNULL, env=dict(os.environ, VT_P=str(path)))
    return r.stdout.strip()


def run():
    tmp = Path(tempfile.mkdtemp(prefix="vthink-s7gf-"))
    data, dl = tmp / "h1", tmp / "downloads"
    data.mkdir()
    (data / "settings.json").write_text(json.dumps({"guestDownloadsDir": str(dl)}), encoding="utf-8")
    os.environ["VTHINK_THUMB_STUB"] = "1"   # no Office is ever started (see server/thumbs.js)
    os.environ["VTHINK_NO_REVEAL"] = "1"    # no Explorer window
    host = Host(data, extra_args=["--share-bind", "127.0.0.1", "--share-grace-ms", "1500", "--share-watch-ms", "300", "--share-live-ms", "800", "--share-test"]).start()
    browser = None
    host_docx, guest_docx = docx_bytes("HOST file"), docx_bytes("GUEST file")
    with sync_playwright() as pw:
        try:
            step("the server's Downloads target is the temp folder (never the user's real Downloads), the runner is the stub")
            target = get_json(f"{host.base}/api/blob-origin/{'0' * 64}")["downloads"]
            if Path(target).resolve() != dl.resolve():
                raise SystemExit(f"ABORT: downloads target is {target}, not the temp folder")
            check(True, f"downloads target = {target}")
            check(stub_runs(host) == [], "thumbnail runner is the stub (no Office), nothing ran yet")

            browser = pw.chromium.launch()
            pa = browser.new_context(viewport={"width": 1300, "height": 800}).new_page()
            pb = browser.new_context(viewport={"width": 1300, "height": 800}).new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, host.sheet_url(SHEET), "Alice")
            wait_js(pa, "() => VT.Thumbs.hostPage === true && VT.Thumbs.caps.detected")

            step("the HOST drops a .docx: as before, its thumbnail is made (the runner is reached), no mark, nothing in Downloads")
            drop_files(pa, 300, 300, [("host.docx", DOCX, host_docx)])
            wait_js(pa, "() => Object.values(VT.app.model.doc.contents).some(c => c.name === 'host.docx')")
            hh = hash_of(pa, "host.docx")
            wait_js(pa, "h => { const f = document.querySelector('.att-face[data-hash=\"' + h + '\"]'); return f && f.dataset.thumb === 'ok'; }", hh)
            check(hh in stub_runs(host), "the host's file reached the thumbnail runner")
            f = face(pa, hh)
            check(not f["guest"] and not f["mark"], "no ゲストから mark on the host's own file")
            check(get_json(f"{host.base}/api/blob-origin/{hh}")["origin"] == "host", "origin recorded as host")
            check(not dl.exists() or not any(dl.rglob("*")), "the host's file is not copied to Downloads")

            step("Alice shares; Bob joins as a guest and drops a .docx and a picture")
            share_url = start_via_ui(pa)
            pa.click("#share-close-on")
            join(pb, share_url, "Bob")
            check(pb.locator("#guest-badge").is_visible(), "Bob is a guest")
            drop_files(pb, 700, 300, [("ゲスト資料.docx", DOCX, guest_docx)])
            wait_js(pa, "() => Object.values(VT.app.model.doc.contents).some(c => c.name === 'ゲスト資料.docx')")
            gh = hash_of(pa, "ゲスト資料.docx")
            pic = png(30, 20, lambda x, y: (200, 30, 30))
            drop_files(pb, 700, 600, [("guest-pic.png", "image/png", pic)])
            wait_js(pa, "() => Object.values(VT.app.model.doc.contents).some(c => c.name === 'guest-pic.png')")
            ph = hash_of(pa, "guest-pic.png")

            step("the guest's files are saved in the host's Downloads\\<sheet>, with the Mark-of-the-Web")
            saved = dl / SHEET / "ゲスト資料.docx"
            data_, zone = wait_saved(saved)
            check(data_ == guest_docx, f"saved: {saved}")
            check("ZoneId=3" in zone, f"Zone.Identifier stream: {zone!r}")
            check(ps_stream(saved) == "Zone.Identifier", "PowerShell Get-Item -Stream Zone.Identifier finds the stream")
            savedp = dl / SHEET / "guest-pic.png"
            check(wait_saved(savedp) == (pic, zone_of(savedp)) and "ZoneId=3" in zone_of(savedp), "the guest's picture is saved and marked too")
            check(get_json(f"{host.base}/api/blob-origin/{gh}")["origin"] == "guest", "origin recorded as guest (by the listener)")

            step("the host's Office is not used for the guest's file: card stays the file icon, the runner is never reached")
            wait_js(pa, "h => { const f = document.querySelector('.att-face[data-hash=\"' + h + '\"]'); return f && f.dataset.thumb === 'none' && f.dataset.guest === '1'; }", gh)
            st = pb.evaluate("async ([h, s]) => (await fetch('/thumb/' + h + '?sheet=' + s + '&ext=docx')).status", [gh, SHEET])
            check(st == 404, f"the guest asking /thumb directly gets 404 ({st})")
            time.sleep(2)
            check(gh not in stub_runs(host), f"the guest's file never reached the runner: {stub_runs(host)}")
            f = face(pa, gh)
            check(f["mark"], "the host sees the ゲストから mark on the guest's card")
            check(face(pa, ph)["mark"], "... and on the guest's picture")
            fb = face(pb, gh)
            check(fb and not fb["mark"], "the guest does not see the mark")
            shot(pa, "host_view")

            step("guest page: no host-only items; the host-only API is not reachable through the invitation")
            rclick(pb, fb["cx"], fb["cy"])
            check(item(pb, "download").count() == 1 and item(pb, "guest-reveal").count() == 0 and item(pb, "guest-office-thumb").count() == 0,
                  "Bob's menu has no ダウンロードフォルダで開く / Office でサムネイル")
            pb.keyboard.press("Escape")
            st = pb.evaluate("async h => (await fetch('/api/blob-origin/office', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-VThink': '1'}, body: JSON.stringify({hash: h})})).status", gh)
            check(st == 404, f"POST /api/blob-origin/office from the guest listener: {st}")

            step("host: the host's own card has no guest items")
            f = face(pa, hh)
            rclick(pa, f["cx"], f["cy"])
            check(item(pa, "guest-reveal").count() == 0, "no ダウンロードフォルダで開く on the host's own file")
            pa.keyboard.press("Escape")

            step("host: right-click the guest's card -> ダウンロードフォルダで開く (shows the saved copy; Explorer is stubbed in the test)")
            f = face(pa, gh)
            rclick(pa, f["cx"], f["cy"])
            check(item(pa, "guest-reveal").is_visible() and item(pa, "guest-office-thumb").is_visible(), "both host-only items are on the menu")
            shot(pa, "host_menu")
            choose(pa, "guest-reveal")
            wait_js(pa, "() => !!VT.app.lastGuestReveal")
            rv = pa.evaluate("() => VT.app.lastGuestReveal")
            check(Path(rv["path"]).resolve() == saved.resolve() and rv["revealed"] is False, f"reveal answers the saved file: {rv}")

            step("host: 「Office でサムネイルを作る（ゲストのファイル）」 -> now the runner is reached and the card gets its thumbnail")
            rclick(pa, f["cx"], f["cy"])
            choose(pa, "guest-office-thumb")
            wait_js(pa, "h => { const f = document.querySelector('.att-face[data-hash=\"' + h + '\"]'); return f && f.dataset.thumb === 'ok'; }", gh)
            check(gh in stub_runs(host), "the guest's file reached the runner only after the host chose it")
            check(face(pa, gh)["mark"], "the mark stays")

            step("a guest upload without a name (clipboard / file load path) is saved under the node's name; same name -> (2)")
            pb.evaluate("""async s => {
                const r = await fetch('/blob?sheet=' + s, {method: 'POST', headers: {'Content-Type': 'application/octet-stream'}, body: new TextEncoder().encode('pasted by the guest')});
                const info = await r.json(); const cid = VT.newId('c'), nid = VT.newId('n');
                VT.app.model.apply({type: 'addNode', content: {id: cid, kind: 'file', hash: info.hash, name: 'ゲスト資料.docx', mime: 'text/plain', size: info.size, w: 0, h: 0},
                    node: {id: nid, type: 'file', parentId: 'root', contentId: cid, x: 100, y: 600, w: 180, h: 52}}); }""", SHEET)
            second = dl / SHEET / "ゲスト資料 (2).docx"
            data_, zone = wait_saved(second)
            check(data_ == b"pasted by the guest" and "ZoneId=3" in zone, f"saved as {second.name}, marked")

            step("a hostile name cannot leave the folder")
            pb.evaluate("""async s => { await fetch('/blob?sheet=' + s + '&name=' + encodeURIComponent('..\\\\..\\\\evil:ads.txt'), {method: 'POST', body: new TextEncoder().encode('evil')}); }""", SHEET)
            deadline = time.time() + 30
            while time.time() < deadline and not any(p.name.endswith("evil_ads.txt") for p in (dl / SHEET).iterdir()):
                time.sleep(0.2)
            time.sleep(0.5)
            outside = [p for p in tmp.rglob("*") if p.is_file() and p.read_bytes() == b"evil" and dl / SHEET not in p.parents and "sheets" not in p.parts]
            check(outside == [], f"nothing written outside Downloads\\{SHEET}: {outside}")
            inside = [p.name for p in (dl / SHEET).iterdir() if p.read_bytes() == b"evil"]
            check(len(inside) == 1 and ":" not in inside[0] and "\\" not in inside[0], f"saved inside as {inside}")

            step("after a reload the host still sees the mark")
            reload(pa)
            wait_js(pa, "h => { const f = document.querySelector('.att-face[data-hash=\"' + h + '\"]'); return f && f.dataset.guest === '1'; }", gh)
            check(True, "mark after reload")
            check(not errors, f"no page errors: {errors[:5]}")
            print("PASS s7_guest_files", flush=True)
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except AssertionError as e:
        print("FAIL:", e, flush=True)
        sys.exit(1)
