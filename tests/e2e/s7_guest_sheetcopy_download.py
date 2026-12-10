"""E2E S7: when the HOST copies a sheet that holds a GUEST's files into a new VThink sheet, the guest's files are saved to the
host's Downloads for the new sheet too (§1.13: a guest file is treated like an internet download, per sheet).

「名前を付けて保存… > VThink のシートとして保存」 (the whole sheet) and 「選択部分を名前を付けて保存… > VThink のシートとして保存」
(the selection) copy the attachments INSIDE the server (POST /api/sheets/copy-blobs): nothing is uploaded again. The copy must
still end as <Downloads>\\<new sheet>\\<name> with the Mark-of-the-Web (Zone.Identifier, ZoneId=3):
  - a guest's file  -> under its content's name
  - a guest's SVG icon (content `icon: 'b:<hash>'`) -> icon-<hash8>.svg (an icon has no file name of its own)
  - one copy per sheet; a host-origin blob (the host uploaded it first) is never copied, whichever sheet it is in

SAFETY: never starts Office (--no-office), never opens Explorer (VTHINK_NO_REVEAL=1); Downloads is a temp folder
(VTHINK_GUEST_DOWNLOADS_DIR), checked before anything is added.

Run: .venv\\Scripts\\python tests/e2e/s7_guest_sheetcopy_download.py
"""
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import Host, join, wait_synced
from stage1_smoke import OUT, check, step
from stage3_attachments import drop_files
from stage3_groups import box, click_empty, wait_js
from s6_icons import svg_file_to_icon
from s6_invite import start_via_ui
from ux_menu_groups import item

SHEET, SHEET_B, SHEET_C = "gcopy", "gcopyB", "gcopyC"   # ASCII titles: the new sheet's id (= its Downloads folder) is the title itself
VIEW = {"width": 1300, "height": 800}
errors, failures = [], []
HOST_TXT = b"HOST memo: never copied to Downloads\r\n"
GUEST_TXT = "ゲスト資料.txt"
GUEST_BYTES = "ゲストのメモ（シートの複製でもダウンロードへ）\r\n".encode("utf-8")


def svg(colour):
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2l3 7h7l-5.5 4.5L18.5 21 12 16.5 5.5 21l2-7.5L2 9h7z" '
            f'fill="{colour}"/></svg>').encode()


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" and "404" not in m.text else None)


def shot(page, name):
    p = OUT / f"s7_guestcopy_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def get(url):
    with urllib.request.urlopen(url, timeout=30) as r:
        return r.read()


def status(url):
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


def origin(host, h):
    return json.loads(get(f"{host.base}/api/blob-origin/{h}"))["origin"]


def soft(cond, msg):
    if cond:
        print("  ok:", msg, flush=True)
    else:
        print("  FAILED:", msg, flush=True)
        failures.append(msg)
    return cond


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


def expect_copy(folder, data, what, name=None, timeout=15):
    """exactly one marked copy of data in folder (waits for it), named `name` when given; misses are recorded, the run goes on"""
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
    if name:
        soft(p.name == name, f"{what}: saved as {name} ({p.name})")
    return p


def file_menu(page, key):
    page.click("#btn-file")
    page.wait_for_selector(".ctx-root", state="visible")
    return item(page, key)


def save_as_sheet(page, dlg, name):
    page.wait_for_selector(dlg, state="visible", timeout=10000)
    page.locator(f"{dlg} input[data-mode=sheet]").check()
    page.locator(f"{dlg} input[data-field=name]").fill(name)
    src = page.evaluate("() => VT.app.sheet")
    page.keyboard.press("Enter")
    page.wait_for_url(re.compile(r".*/s/(?!" + re.escape(src) + r"$).+"), timeout=30000)
    wait_synced(page)
    return page.evaluate("() => VT.app.sheet")


def file_hash(page, name):
    return page.evaluate("n => { const c = Object.values(VT.app.model.doc.contents).find(c => c.name === n); return c ? c.hash : null; }", name)


def node_of_file(page, name):
    return page.evaluate("n => { const d = VT.app.model.doc; const x = Object.values(d.nodes).find(x => (d.contents[x.contentId] || {}).name === n); return x ? x.id : null; }", name)


def icon_hash_of(page, nid):
    return page.evaluate("id => { const d = VT.app.model.doc, ic = (d.contents[d.nodes[id].contentId] || {}).icon; return ic && ic.startsWith('b:') ? ic.slice(2) : null; }", nid)


def run():
    tmp = Path(tempfile.mkdtemp(prefix="vthink-s7gc-"))
    dl = tmp / "downloads"
    os.environ["VTHINK_NO_REVEAL"] = "1"
    os.environ["VTHINK_GUEST_DOWNLOADS_DIR"] = str(dl)   # the host's Downloads: the temp folder (never the real Downloads)
    host = Host(tmp / "h1", extra_args=["--no-office", "--share-bind", "127.0.0.1", "--share-grace-ms", "1500",
                                        "--share-watch-ms", "300", "--share-live-ms", "800", "--share-test"]).start()
    browser = None
    with sync_playwright() as pw:
        try:
            step("the host's Downloads target is the temp folder")
            target = json.loads(get(f"{host.base}/api/blob-origin/{'0' * 64}"))["downloads"]
            if Path(target).resolve() != dl.resolve():
                raise SystemExit(f"ABORT: downloads target is {target}, not the temp folder")
            check(True, f"downloads target = {target}")

            browser = pw.chromium.launch()
            pa = browser.new_context(viewport=VIEW).new_page()
            pb = browser.new_context(viewport=VIEW).new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, host.sheet_url(SHEET), "Alice")

            step("the HOST adds her own file and icon first (host origin: never copied)")
            drop_files(pa, 250, 200, [("host-memo.txt", "text/plain", HOST_TXT)])
            wait_js(pa, "() => Object.values(VT.app.model.doc.contents).some(c => c.name === 'host-memo.txt')")
            h_host_txt = file_hash(pa, "host-memo.txt")
            n_host_txt = node_of_file(pa, "host-memo.txt")
            n_host_icon = svg_file_to_icon(pa, 250, 450, "host-star.svg", svg("#2060c0"))
            h_host_icon = icon_hash_of(pa, n_host_icon)
            check(origin(host, h_host_txt) == "host" and origin(host, h_host_icon) == "host", "the host's file and icon are recorded as host")

            step("Alice shares; Bob joins as a guest, drops a file and makes an SVG icon")
            share_url = start_via_ui(pa)
            pa.click("#share-close-on")
            join(pb, share_url, "Bob")
            check(pb.locator("#guest-badge").is_visible(), "Bob is a guest")
            drop_files(pb, 650, 200, [(GUEST_TXT, "text/plain", GUEST_BYTES)])
            wait_js(pa, "n => Object.values(VT.app.model.doc.contents).some(c => c.name === n)", GUEST_TXT)
            h_guest_txt = file_hash(pa, GUEST_TXT)
            n_guest_txt = node_of_file(pa, GUEST_TXT)
            n_guest_icon = svg_file_to_icon(pb, 650, 450, "guest-star.svg", svg("#c02020"))
            wait_js(pa, "id => VT.app.model.node(id) && VT.app.model.node(id).type === 'icon'", n_guest_icon)
            h_guest_icon = icon_hash_of(pa, n_guest_icon)
            check(origin(host, h_guest_txt) == "guest" and origin(host, h_guest_icon) == "guest", "the guest's file and icon are recorded as guest")
            guest_data = get(f"{host.base}/blob/{h_guest_txt}?sheet={SHEET}")
            icon_data = get(f"{host.base}/blob/{h_guest_icon}?sheet={SHEET}")
            check(guest_data == GUEST_BYTES, "the guest's file is in the sheet")
            expect_copy(dl / SHEET, guest_data, f"{SHEET}: the guest's file", GUEST_TXT)
            expect_copy(dl / SHEET, icon_data, f"{SHEET}: the guest's icon")
            if failures:
                raise AssertionError("the precondition (copies for the source sheet) failed: " + " | ".join(failures))
            shot(pa, "01_source")

            host_blobs = [get(f"{host.base}/blob/{h}?sheet={SHEET}") for h in (h_host_txt, h_host_icon)]
            guest_blobs = [guest_data, icon_data]

            def only_guest_files(folder, what):
                if not folder.exists():
                    return
                files = [p for p in folder.iterdir() if p.is_file()]
                soft(not any(p.read_bytes() in host_blobs for p in files), f"{what}: no host-origin file in {folder.name}\\")
                stray = [p.name for p in files if p.read_bytes() not in guest_blobs and origin_of_bytes(p) != "guest"]
                soft(not stray, f"{what}: every file in {folder.name}\\ is a guest file ({stray})")

            def origin_of_bytes(p):
                return origin(host, hashlib.sha256(p.read_bytes()).hexdigest())

            # ------------------------------------------------------------ B: the whole sheet
            step(f"B. Alice: 名前を付けて保存… > VThink のシートとして保存 「{SHEET_B}」 (the whole sheet)")
            pa.bring_to_front()
            click_empty(pa)
            file_menu(pa, "file-saveas").click()
            got = save_as_sheet(pa, "#dlg-save-as", SHEET_B)
            check(got == SHEET_B, f"Alice is on the new sheet {got}")
            for h in (h_guest_txt, h_guest_icon, h_host_txt, h_host_icon):
                check(status(f"{host.base}/blob/{h}?sheet={SHEET_B}") == 200, f"the blob {h[:12]}… was copied into {SHEET_B}'s store")
            check(origin(host, h_guest_txt) == "guest" and origin(host, h_host_txt) == "host", "origins unchanged by the copy")
            expect_copy(dl / SHEET_B, guest_data, f"{SHEET_B}: the guest's file", GUEST_TXT)
            expect_copy(dl / SHEET_B, icon_data, f"{SHEET_B}: the guest's icon", f"icon-{h_guest_icon[:8]}.svg")
            only_guest_files(dl / SHEET_B, SHEET_B)
            shot(pa, "02_sheet_b")

            # ------------------------------------------------------------ C: a selection
            step(f"C. back on {SHEET}: select the guest's file, the guest's icon and the host's file; 選択部分を名前を付けて保存… 「{SHEET_C}」")
            join(pa, host.sheet_url(SHEET), "Alice")
            click_empty(pa)
            for i, nid in enumerate((n_guest_txt, n_guest_icon, n_host_txt)):
                b = box(pa, nid)
                if i:
                    pa.keyboard.down("Shift")
                pa.mouse.click(b["cx"], b["cy"])
                if i:
                    pa.keyboard.up("Shift")
            wait_js(pa, "ids => ids.every(id => VT.app.sel.nodeIds().includes(id)) && VT.app.sel.nodeIds().length === 3", [n_guest_txt, n_guest_icon, n_host_txt])
            file_menu(pa, "file-savepart").click()
            got = save_as_sheet(pa, "#dlg-save-part", SHEET_C)
            check(got == SHEET_C, f"Alice is on the new sheet {got}")
            for h in (h_guest_txt, h_guest_icon, h_host_txt):
                check(status(f"{host.base}/blob/{h}?sheet={SHEET_C}") == 200, f"the blob {h[:12]}… was copied into {SHEET_C}'s store")
            expect_copy(dl / SHEET_C, guest_data, f"{SHEET_C}: the guest's file", GUEST_TXT)
            expect_copy(dl / SHEET_C, icon_data, f"{SHEET_C}: the guest's icon", f"icon-{h_guest_icon[:8]}.svg")
            only_guest_files(dl / SHEET_C, SHEET_C)
            shot(pa, "03_sheet_c")

            step("one copy per sheet: editing the copies (doc updates) does not add a second copy; the host's blobs are nowhere")
            pa.evaluate("() => { const id = Object.keys(VT.app.model.doc.nodes)[0]; const n = VT.app.model.node(id); VT.app.model.apply({type: 'updateNode', id, patch: {x: n.x + 30}}); }")
            time.sleep(1.5)
            for sh in (SHEET, SHEET_B, SHEET_C):
                soft(len(copies(dl / sh, guest_data)) <= 1 and len(copies(dl / sh, icon_data)) <= 1, f"{sh}: still at most one copy of each guest blob")
            soft(all(not copies(dl / sh, d) for sh in (SHEET, SHEET_B, SHEET_C) for d in host_blobs), "no copy of a host blob in any folder")
            print("  Downloads:", sorted(str(p.relative_to(dl)) for p in dl.rglob("*")) if dl.exists() else [], flush=True)

            if failures:
                raise AssertionError(f"{len(failures)} check(s) failed: " + " | ".join(failures))
            check(not errors, f"no page errors: {errors[:5]}")
            print("PASS s7_guest_sheetcopy_download", flush=True)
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
