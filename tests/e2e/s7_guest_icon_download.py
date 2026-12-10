"""E2E S7: an imported SVG ICON a GUEST brings into a host's sheet is saved to the host's Downloads too (§1.13, like any guest file).

The icon's blob is "b:<hash>" in its content's `icon` (icons.js), not a `hash`. It reaches the host's sheet by three paths:
  1. plain: Bob (guest) drops an SVG on the shared sheet and right-clicks アイコンにする  (named upload "<name>.svg")
  2. paste: Bob copies an icon box on HIS OWN VThink (another host) and Ctrl+V's it into the shared sheet
            (VThink's own clip payload: the bytes are embedded and sent WITHOUT a name, clipboard.js transferBlobs)
  3. JSON:  Bob saves a sheet of his own VThink as JSON and [ファイル ▾] > ファイルを取り込む… it into the shared sheet
            (sent WITHOUT a name, saveload.js uploadAttachments)
Each must end as a file in <Downloads>\\<sheet>\\ whose bytes are the icon's blob, with the Mark-of-the-Web (Zone.Identifier,
ZoneId=3). Nameless icon blobs are named icon-<hash8>.svg. Also:
  - the same icon pasted twice -> still ONE copy
  - the host's own icon (host uploaded first) -> never copied
  - the host carries the guest's icon into ANOTHER of its sheets (Ctrl+C / Ctrl+V on the host page) -> a copy for that sheet too

SAFETY: never starts Office (--no-office), never opens Explorer (VTHINK_NO_REVEAL=1); Downloads is a temp folder
(VTHINK_GUEST_DOWNLOADS_DIR), checked before anything is added. Uses the system clipboard: do not run in parallel with another
clipboard test.

Run: .venv\\Scripts\\python tests/e2e/s7_guest_icon_download.py
"""
import json
import os
import shutil
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import Host, join
from stage1_smoke import OUT, check, step
from stage3_groups import box, click_empty, wait_js
from s6_icons import svg_file_to_icon
from s6_invite import start_via_ui
from ux_menu_groups import item

SHEET, SHEET2 = "gicon", "gicon2"
VIEW = {"width": 1300, "height": 800}
PERMS = ["clipboard-read", "clipboard-write"]
errors, failures = [], []


def svg(colour):
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2l3 7h7l-5.5 4.5L18.5 21 12 16.5 5.5 21l2-7.5L2 9h7z" '
            f'fill="{colour}"/></svg>').encode()


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" and "404" not in m.text else None)


def shot(page, name):
    p = OUT / f"s7_guesticon_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def get(url):
    with urllib.request.urlopen(url, timeout=30) as r:
        return r.read()


def origin(host, h):
    return json.loads(get(f"{host.base}/api/blob-origin/{h}"))["origin"]


def icon_hashes(page):
    return set(page.evaluate("""() => Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'icon')
        .map(n => (VT.app.model.doc.contents[n.contentId] || {}).icon).filter(i => typeof i === 'string' && i.startsWith('b:')).map(i => i.slice(2))"""))


def new_icon(page, before, timeout=30):
    deadline = time.time() + timeout
    while time.time() < deadline:
        d = icon_hashes(page) - before
        if d:
            return d.pop()
        time.sleep(0.2)
    raise AssertionError("no new imported icon appeared")


def copies(folder, data):
    """files in folder whose bytes are data, with their Zone.Identifier text (None when the stream is missing)"""
    out = []
    if not folder.exists():
        return out
    for p in folder.iterdir():
        try:
            if p.is_file() and p.read_bytes() == data:
                try:
                    z = Path(str(p) + ":Zone.Identifier").read_text(encoding="utf-8")
                except OSError:
                    z = None
                out.append((p, z))
        except OSError:
            pass
    return out


def soft(cond, msg):
    if cond:
        print("  ok:", msg, flush=True)
    else:
        print("  FAILED:", msg, flush=True)
        failures.append(msg)
    return cond


def expect_copy(folder, data, what, timeout=15):
    """one marked copy of data in folder (waits for it); a missing copy is recorded, the run goes on (the other paths still tell)"""
    deadline, got = time.time() + timeout, []
    while time.time() < deadline:
        got = copies(folder, data)
        if got and all(z for _, z in got):
            break
        time.sleep(0.25)
    if not soft(len(got) == 1, f"{what}: one copy in {folder.name}\\ ({[p.name for p, _ in got]})"):
        return None
    p, z = got[0]
    soft(z is not None and "ZoneId=3" in z, f"{what}: {p.name} has the Mark-of-the-Web ({z!r})")
    return p


def run():
    tmp = Path(tempfile.mkdtemp(prefix="vthink-s7gi-"))
    dl = tmp / "downloads"
    os.environ["VTHINK_NO_REVEAL"] = "1"
    os.environ["VTHINK_GUEST_DOWNLOADS_DIR"] = str(dl)                    # Alice's host: the temp folder (never the real Downloads)
    h1 = Host(tmp / "h1", extra_args=["--no-office", "--share-bind", "127.0.0.1", "--share-grace-ms", "1500",
                                      "--share-watch-ms", "300", "--share-live-ms", "800", "--share-test"]).start()
    os.environ["VTHINK_GUEST_DOWNLOADS_DIR"] = str(tmp / "downloads-h2")  # Bob's own host
    h2 = Host(tmp / "h2", extra_args=["--no-office"]).start()
    browser = None
    with sync_playwright() as pw:
        try:
            step("Alice's Downloads target is the temp folder")
            target = json.loads(get(f"{h1.base}/api/blob-origin/{'0' * 64}"))["downloads"]
            if Path(target).resolve() != dl.resolve():
                raise SystemExit(f"ABORT: downloads target is {target}, not the temp folder")
            check(True, f"downloads target = {target}")

            browser = pw.chromium.launch()
            ca = browser.new_context(viewport=VIEW, permissions=PERMS)
            cb = browser.new_context(viewport=VIEW, permissions=PERMS, accept_downloads=True)
            cb.add_init_script("delete window.showSaveFilePicker;")  # the download path of 保存（JSON）
            pa = ca.new_page()
            watch_errors(pa, "Alice")
            join(pa, h1.sheet_url(SHEET), "Alice")

            step("the HOST imports her own icon first: host origin, never copied")
            before = icon_hashes(pa)
            svg_file_to_icon(pa, 250, 250, "host-star.svg", svg("#2060c0"))
            hh = new_icon(pa, before)
            check(origin(h1, hh) == "host", "the host's icon is recorded as host")

            step("Alice shares; Bob joins as a guest")
            share_url = start_via_ui(pa)
            pa.click("#share-close-on")
            pb = cb.new_page()
            watch_errors(pb, "Bob")
            join(pb, share_url, "Bob")
            check(pb.locator("#guest-badge").is_visible(), "Bob is a guest")

            # ------------------------------------------------------------ 1. plain
            step("1. plain: Bob drops an SVG on the shared sheet and makes it an icon (アイコンにする)")
            before = icon_hashes(pa)
            svg_file_to_icon(pb, 500, 250, "plain.svg", svg("#c02020"))
            hp = new_icon(pa, before)
            soft(origin(h1, hp) == "guest", "plain: the icon's blob is recorded as guest")
            p_plain = expect_copy(dl / SHEET, get(f"{h1.base}/blob/{hp}?sheet={SHEET}"), "plain")

            # ------------------------------------------------------------ 2. paste from Bob's own VThink
            step("2. paste: Bob makes an icon on HIS OWN VThink, Ctrl+C there, Ctrl+V in the shared sheet")
            pb2 = cb.new_page()
            watch_errors(pb2, "Bob-own")
            join(pb2, h2.sheet_url("bobown"), "Bob")
            before2 = icon_hashes(pb2)
            svg_file_to_icon(pb2, 400, 300, "pasted.svg", svg("#20a040"))
            hx = new_icon(pb2, before2)
            pb2.bring_to_front()
            nid = pb2.evaluate("h => Object.values(VT.app.model.doc.nodes).find(n => n.type === 'icon' && VT.app.model.doc.contents[n.contentId].icon === 'b:' + h).id", hx)
            click_empty(pb2)
            b = box(pb2, nid)
            pb2.mouse.click(b["cx"], b["cy"])
            wait_js(pb2, "id => VT.app.sel.nodeIds().includes(id)", nid)
            pb2.keyboard.press("Control+c")
            # the icon's bytes are embedded into the clipboard a moment later (clipboard.js embedLater): another host needs them
            wait_js(pb2, """h => navigator.clipboard.readText().then(t => t.includes('"embedded":true') && t.includes(h))""", hx)
            check(True, "the clipboard carries the icon's bytes")
            pb.bring_to_front()
            before = icon_hashes(pa)
            pb.mouse.move(700, 450, steps=3)
            pb.keyboard.press("Control+v")
            got = new_icon(pa, before)
            check(got == hx, "the pasted icon reached the host's sheet")
            soft(origin(h1, hx) == "guest", "paste: the icon's blob is recorded as guest")
            xdata = get(f"{h1.base}/blob/{hx}?sheet={SHEET}")
            p_paste = expect_copy(dl / SHEET, xdata, "paste")
            if p_paste:
                soft(p_paste.name == f"icon-{hx[:8]}.svg", f"paste: a nameless icon is saved as icon-<hash8>.svg ({p_paste.name})")

            step("2b. the same icon pasted again -> still one copy")
            n0 = pa.evaluate("() => Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'icon').length")
            pb.mouse.move(800, 550, steps=3)
            pb.keyboard.press("Control+v")
            wait_js(pa, "n => Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'icon').length === n + 1", n0)
            time.sleep(1.5)
            soft(len(copies(dl / SHEET, xdata)) <= 1, f"paste twice: no second copy ({[p.name for p, _ in copies(dl / SHEET, xdata)]})")

            # ------------------------------------------------------------ 3. JSON import
            step("3. JSON: Bob saves a sheet of his own VThink as JSON and imports it into the shared sheet (ファイルを取り込む…)")
            join(pb2, h2.sheet_url("bobjson"), "Bob")
            before2 = icon_hashes(pb2)
            svg_file_to_icon(pb2, 400, 300, "fromjson.svg", svg("#a020c0"))
            hj = new_icon(pb2, before2)
            pb2.bring_to_front()
            with pb2.expect_download() as d:
                pb2.click("#btn-file")
                pb2.wait_for_selector(".ctx-root", state="visible")
                item(pb2, "file-save").click()
            jf = tmp / "bob.vthink.json"
            d.value.save_as(str(jf))
            check(hj in (json.loads(jf.read_text(encoding="utf-8")).get("attachments") or {}), "the JSON embeds the icon")
            pb.bring_to_front()
            before = icon_hashes(pa)
            with pb.expect_file_chooser() as fc:
                pb.click("#btn-file")
                pb.wait_for_selector(".ctx-root", state="visible")
                item(pb, "file-import").click()
            fc.value.set_files(str(jf))
            got = new_icon(pa, before)
            check(got == hj, "the imported icon reached the host's sheet")
            soft(origin(h1, hj) == "guest", "JSON: the icon's blob is recorded as guest")
            p_json = expect_copy(dl / SHEET, get(f"{h1.base}/blob/{hj}?sheet={SHEET}"), "JSON import")
            if p_json:
                soft(p_json.name == f"icon-{hj[:8]}.svg", f"JSON: a nameless icon is saved as icon-<hash8>.svg ({p_json.name})")
            shot(pa, "host_view")

            # ------------------------------------------------------------ 4. the host carries the guest's icon to another sheet
            step("4. Alice copies Bob's plain icon (Ctrl+C) and pastes it into another of her sheets: a copy for that sheet")
            pa.bring_to_front()
            nid = pa.evaluate("h => Object.values(VT.app.model.doc.nodes).find(n => n.type === 'icon' && VT.app.model.doc.contents[n.contentId].icon === 'b:' + h).id", hp)
            click_empty(pa)
            b = box(pa, nid)
            pa.mouse.click(b["cx"], b["cy"])
            wait_js(pa, "id => VT.app.sel.nodeIds().includes(id)", nid)
            pa.keyboard.press("Control+c")
            pa.wait_for_function("() => VT.app.clipboard.lastCopy && VT.app.clipboard.lastCopy.nodes === 1")
            pa2 = ca.new_page()
            watch_errors(pa2, "Alice-2")
            join(pa2, h1.sheet_url(SHEET2), "Alice")
            pa2.mouse.move(600, 400, steps=3)
            pa2.keyboard.press("Control+v")
            check(new_icon(pa2, set()) == hp, "the guest's icon is in Alice's other sheet")
            soft(origin(h1, hp) == "guest", "the first uploader (guest) still wins")
            expect_copy(dl / SHEET2, get(f"{h1.base}/blob/{hp}?sheet={SHEET2}"), "host carries a guest icon")

            step("the host's own icon was never copied")
            hdata = get(f"{h1.base}/blob/{hh}?sheet={SHEET}")
            soft(all(not copies(f, hdata) for f in [dl / SHEET, dl / SHEET2]), "no copy of the host's icon in Downloads")
            print("  Downloads:", sorted(str(p.relative_to(dl)) for p in dl.rglob("*")) if dl.exists() else [], flush=True)

            if failures:
                raise AssertionError(f"{len(failures)} check(s) failed: " + " | ".join(failures))
            check(not errors, f"no page errors: {errors[:5]}")
            print("PASS s7_guest_icon_download", flush=True)
        finally:
            if browser:
                browser.close()
            h1.stop()
            h2.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except AssertionError as e:
        print("FAIL:", e, flush=True)
        sys.exit(1)
