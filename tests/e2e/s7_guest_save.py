"""E2E: an invited GUEST saves the sheet as JSON from the GUI, and the attachments come along (all of them, also one over 10 MB);
the file opens on ANOTHER host in a fresh sheet with every attachment intact. Also the host's side of it (B-06).

  1. Alice (host) puts on her sheet: a picture (dropped), an 11 MB file (toolbar 添付 button), an imported SVG icon
  2. she shares; Bob joins through the link. His [ファイル ▾] shows 保存（JSON）enabled; Ctrl+S downloads the sheet:
     every attachment is embedded (base64), the 11 MB one too
  3. Carol on ANOTHER host opens a new sheet, [ファイル ▾] > ファイルから開く… Bob's file: every blob is in her sheet byte for
     byte, the picture and the icon are drawn, the 11 MB file is a file card
  4. Bob: 名前を付けて保存… (JSON, the download path of a guest without the browser's save dialog) and 選択部分を名前を付けて保存…
     with the 11 MB file selected: both carry their attachments
  5. Alice's own Ctrl+S embeds the 11 MB file too; an OLDER file that only refers to it (not embedded) opens in another sheet of the
     same host and the blob is fetched from the file's own sheet (B-06)

Run: .venv\\Scripts\\python tests/e2e/s7_guest_save.py
"""
import hashlib
import json
import os
import shutil
import sys
import tempfile
import urllib.error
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
from stage3_groups import box, click_empty, wait_js, watch_errors, errors, tiny_png
from stage3_attachments import drop_files, wait_att
from s6_icons import svg_file_to_icon
from s6_invite import start_via_ui
from ux_menu_groups import item

VIEW = {"width": 1400, "height": 900}
SVG = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#3080e0"/></svg>').encode()
BIG = os.urandom(11 * 1024 * 1024 + 123)


def shot(page, name):
    p = OUT / f"s7gs_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def file_menu(page, key):
    page.click("#btn-file")
    page.wait_for_selector(".ctx-root", state="visible")
    return item(page, key)


def get_blob(base, sheet, h):
    try:
        with urllib.request.urlopen(f"{base}/blob/{h}?sheet={sheet}", timeout=60) as r:
            return r.read()
    except urllib.error.HTTPError:
        return None


def hashes_of(page):
    """{hash: what} of every attachment the sheet refers to (content hash, imported icon)."""
    return page.evaluate("""() => { const o = {}; Object.values(VT.app.model.doc.nodes).forEach(n => { const c = VT.app.model.doc.contents[n.contentId] || {};
        if (c.hash) o[c.hash] = n.type; if (typeof c.icon === 'string' && c.icon.startsWith('b:')) o[c.icon.slice(2)] = 'icon'; }); return o; }""")


def all_embedded(data, want, what):
    att = data.get("attachments") or {}
    for h in want:
        a = att.get(h)
        check(a is not None and a.get("embedded") is True and a.get("data"), f"{what}: {want[h]} {h[:10]}… embedded ({a and a.get('size')} bytes)")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7gs-")
    work = Path(tmp) / "files"
    work.mkdir()
    big_path = work / "big data.bin"
    big_path.write_bytes(BIG)
    big_hash = hashlib.sha256(BIG).hexdigest()
    host = Host(tmp + "/data", extra_args=["--no-office", "--share-bind", "127.0.0.1"]).start()
    host2 = Host(tmp + "/data2", extra_args=["--no-office"]).start()  # "another PC": a host that has never seen these blobs
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport=VIEW, accept_downloads=True)
            ca.add_init_script("delete window.showSaveFilePicker;")
            pa = ca.new_page()
            watch_errors(pa, "Alice")
            join(pa, host.sheet_url("gsave"), "Alice")

            # ------------------------------------------------------------ 1. the host's sheet
            step("1. Alice: a dropped picture, an 11 MB file through the 添付 button, an imported icon")
            drop_files(pa, 300, 300, [("pic.png", "image/png", tiny_png())])
            wait_att(pa, "image", 1)
            pa.mouse.move(700, 300)
            with pa.expect_file_chooser() as fc:
                pa.click("#btn-attach")
            fc.value.set_files(str(big_path))
            wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'file')", timeout=60000)
            svg_file_to_icon(pa, 500, 550, "dot.svg", SVG)
            want = hashes_of(pa)
            check(len(want) == 3 and big_hash in want, f"3 attachments on the sheet {want}")
            shot(pa, "01_host")

            # ------------------------------------------------------------ 2. the guest saves
            step("2. Bob joins as a guest; ファイル ▾ > 保存（JSON）is there; Ctrl+S downloads the sheet with every attachment")
            share_url = start_via_ui(pa)
            pa.click("#share-close-on")
            cb = browser.new_context(viewport=VIEW, accept_downloads=True)
            cb.add_init_script("delete window.showSaveFilePicker;")  # a guest on http://<LAN IP> has no save dialog
            pb = cb.new_page()
            watch_errors(pb, "Bob")
            join(pb, share_url, "Bob")
            pb.wait_for_function("() => VT.share && VT.share.role === 'guest'")
            wait_js(pb, "n => Object.keys(VT.app.model.doc.nodes).length === n", len(pa.evaluate("() => Object.keys(VT.app.model.doc.nodes)")))
            it = file_menu(pb, "file-save")
            check(it.is_visible() and it.get_attribute("aria-disabled") != "true", "the guest's ファイル ▾ has 保存（JSON）enabled")
            shot(pb, "02_guest_menu")
            pb.keyboard.press("Escape")
            click_empty(pb)
            with pb.expect_download(timeout=120000) as d:
                pb.keyboard.press("Control+s")
            f_bob = work / "bob.vthink.json"
            d.value.save_as(str(f_bob))
            data = json.loads(f_bob.read_text(encoding="utf-8"))
            check(d.value.suggested_filename.startswith("gsave-") and len(data["nodes"]) == 3, f"Bob's Ctrl+S saved {d.value.suggested_filename}")
            all_embedded(data, want, "Bob's file")
            pb.wait_for_function("() => document.getElementById('toast').textContent.includes('同梱')", timeout=30000)
            print("  toast:", pb.evaluate("() => document.getElementById('toast').textContent"), flush=True)

            # ------------------------------------------------------------ 3. another host, a fresh sheet
            step("3. Carol on ANOTHER host: a new sheet, ファイルから開く… Bob's file -> every attachment is there")
            cc = browser.new_context(viewport=VIEW)
            pc = cc.new_page()
            watch_errors(pc, "Carol")
            join(pc, host2.sheet_url("fresh"), "Carol")
            for h in want:
                check(get_blob(host2.base, "fresh", h) is None, f"host 2 has no {want[h]} blob yet")
            with pc.expect_file_chooser() as fc:
                file_menu(pc, "file-open").click()
            fc.value.set_files(str(f_bob))
            pc.wait_for_function("() => document.getElementById('toast').textContent.includes('を開きました')", timeout=120000)
            toast = pc.evaluate("() => document.getElementById('toast').textContent")
            check("送れませんでした" not in toast, f"open: {toast}")
            for h in want:
                b = get_blob(host2.base, "fresh", h)
                check(b is not None and hashlib.sha256(b).hexdigest() == h, f"{want[h]}: the blob is in Carol's sheet, byte for byte ({b and len(b)} bytes)")
            wait_att(pc, "image", 1, timeout=30000)
            pc.wait_for_function("() => !!document.querySelector('.node[data-kind=icon] .icon-art')", timeout=30000)
            check(pc.locator(".node[data-kind=icon] .icon-missing").count() == 0, "the icon is drawn")
            check(pc.locator("#layer-nodes .att-face.att-file").count() == 1, "the 11 MB file is a file card")
            shot(pc, "03_other_host")

            # ------------------------------------------------------------ 4. the guest's save-as and selection save
            step("4. Bob: 名前を付けて保存… (JSON) and 選択部分を名前を付けて保存… with the 11 MB file selected")
            file_menu(pb, "file-saveas").click()
            pb.wait_for_selector("#dlg-save-as", state="visible")
            check(pb.locator("#dlg-save-as input[data-mode=json]").is_checked(), "a guest's dialog: JSON")
            pb.locator("#dlg-save-as input[data-field=name]").fill("bob-all")
            with pb.expect_download(timeout=120000) as d:
                pb.keyboard.press("Enter")
            f_all = work / "bob-all.vthink.json"
            d.value.save_as(str(f_all))
            all_embedded(json.loads(f_all.read_text(encoding="utf-8")), want, "Bob's save-as")
            fid = pb.evaluate("h => Object.values(VT.app.model.doc.nodes).find(n => (VT.app.model.doc.contents[n.contentId] || {}).hash === h).id", big_hash)
            b = box(pb, fid)
            pb.mouse.click(b["cx"], b["cy"])
            wait_js(pb, "id => VT.app.sel.nodeIds().length === 1 && VT.app.sel.nodeIds()[0] === id", fid)
            file_menu(pb, "file-savepart").click()
            pb.wait_for_selector("#dlg-save-part", state="visible")
            pb.locator("#dlg-save-part input[data-field=name]").fill("bob-big")
            with pb.expect_download(timeout=120000) as d:
                pb.keyboard.press("Enter")
            f_part = work / "bob-big.vthink.json"
            d.value.save_as(str(f_part))
            part = json.loads(f_part.read_text(encoding="utf-8"))
            check(list((part.get("attachments") or {}).keys()) == [big_hash], "the part holds only the selected file's attachment")
            all_embedded(part, {big_hash: "file"}, "Bob's selection")

            # ------------------------------------------------------------ 5. the host (B-06)
            step("5. Alice's Ctrl+S embeds the 11 MB file; an older reference-only file opens in another sheet of the same host")
            click_empty(pa)
            with pa.expect_download(timeout=120000) as d:
                pa.keyboard.press("Control+s")
            f_host = work / "alice.vthink.json"
            d.value.save_as(str(f_host))
            hd = json.loads(f_host.read_text(encoding="utf-8"))
            all_embedded(hd, want, "Alice's file")
            old = dict(hd)
            old["attachments"] = dict(hd["attachments"])
            a = dict(old["attachments"][big_hash])
            a.pop("data")
            a.pop("encoding")
            a["embedded"] = False
            old["attachments"][big_hash] = a  # what the 10 MB limit used to write
            f_old = work / "old.vthink.json"
            f_old.write_text(json.dumps(old, ensure_ascii=False), encoding="utf-8")
            pd = ca.new_page()
            watch_errors(pd, "Alice-2")
            join(pd, host.sheet_url("gsave2"), "Alice")
            with pd.expect_file_chooser() as fc:
                file_menu(pd, "file-open").click()
            fc.value.set_files(str(f_old))
            pd.wait_for_function("() => document.getElementById('toast').textContent.includes('を開きました')", timeout=120000)
            check("送れませんでした" not in pd.evaluate("() => document.getElementById('toast').textContent"), "no attachment is missing")
            b = get_blob(host.base, "gsave2", big_hash)
            check(b is not None and len(b) == len(BIG), "the reference-only 11 MB file was fetched from its own sheet (gsave) into gsave2")
            pd.close()

            if errors:
                raise AssertionError("page errors: " + "; ".join(errors))
            print("S7 GUEST SAVE OK", flush=True)
        finally:
            if browser:
                browser.close()
            host.stop()
            host2.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except Exception as e:
        print("FAIL:", repr(e), file=sys.stderr, flush=True)
        sys.exit(1)
