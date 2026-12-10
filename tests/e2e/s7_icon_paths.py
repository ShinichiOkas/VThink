"""E2E (B-01): an IMPORTED SVG icon ("b:<hash>" in its content's `icon`) survives every way a drawing leaves its sheet.

Alice drops an SVG, makes it an icon (right-click > アイコンにする), then, the way a user does it:
  1. [ファイル ▾] > 保存（JSON）, and in a NEW sheet [ファイル ▾] > ファイルから開く…   -> the icon is drawn there
  2. 名前を付けて保存… > VThink のシートとして保存                              -> the icon is drawn in the copy
  3. select the icon, 選択部分を名前を付けて保存… > VThink のシートとして保存      -> the icon is drawn in the part's sheet
  4. Ctrl+C on the icon, Ctrl+V in ANOTHER sheet (another person's page)        -> the icon is drawn there
Each check is made on a page that has just loaded the destination sheet (the icon cache is per page and keyed by the icon id
only, so the source page would draw it even when the blob never travelled): the drawing has .icon-art and no .icon-missing,
and GET /blob/<hash>?sheet=<destination> answers 200.

Run: .venv\\Scripts\\python tests/e2e/s7_icon_paths.py
"""
import json
import re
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

from host import Host, join, wait_synced
from stage1_smoke import OUT, check, step
from stage3_groups import box, click_empty, wait_js, watch_errors, errors
from s6_icons import svg_file_to_icon
from ux_menu_groups import item

VIEW = {"width": 1400, "height": 900}
SVG = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'
       '<path d="M12 2l3 7h7l-5.5 4.5L18.5 21 12 16.5 5.5 21l2-7.5L2 9h7z" fill="#e0a020"/></svg>').encode()


def shot(page, name):
    p = OUT / f"s7ic_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def file_menu(page, key):
    page.click("#btn-file")
    page.wait_for_selector(".ctx-root", state="visible")
    return item(page, key)


def icon_hash(page):
    return page.evaluate("""() => { const n = Object.values(VT.app.model.doc.nodes).find(x => x.type === 'icon');
        const ic = n && VT.app.model.doc.contents[n.contentId].icon; return ic && ic.startsWith('b:') ? ic.slice(2) : null; }""")


def icon_ok(page, h, what):
    """The page has just loaded its sheet: the imported icon is drawn and its blob is in THIS sheet's store."""
    sheet = page.evaluate("() => VT.app.sheet")
    page.wait_for_function("() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'icon')", timeout=30000)
    page.wait_for_function("() => document.querySelector('.node[data-kind=icon] .icon-art') || document.querySelector('.node[data-kind=icon] .icon-missing-mark')", timeout=30000)
    check(icon_hash(page) == h, f"{what}: the icon still refers to b:{h[:12]}…")
    st = page.evaluate("([h, s]) => fetch('/blob/' + h + '?sheet=' + encodeURIComponent(s)).then(r => r.status)", [h, sheet])
    check(st == 200, f"{what}: the icon's blob is in sheet {sheet} (GET /blob -> {st})")
    check(page.locator(".node[data-kind=icon] .icon-art").count() >= 1 and page.locator(".node[data-kind=icon] .icon-missing").count() == 0,
          f"{what}: the icon is drawn (no '?')")


def blob_status(host, sheet, h):
    try:
        with urllib.request.urlopen(f"{host.base}/blob/{h}?sheet={sheet}", timeout=30) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


def save_as_sheet(page, dlg, name):
    page.wait_for_selector(dlg, state="visible", timeout=10000)
    page.locator(f"{dlg} input[data-mode=sheet]").check()
    page.locator(f"{dlg} input[data-field=name]").fill(name)
    src = page.evaluate("() => VT.app.sheet")
    page.keyboard.press("Enter")
    page.wait_for_url(re.compile(r".*/s/(?!" + re.escape(src) + r"$).+"), timeout=30000)
    wait_synced(page)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7ic-")
    work = Path(tmp) / "files"
    work.mkdir()
    host = Host(tmp + "/data", extra_args=["--no-office"]).start()
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            perms = ["clipboard-read", "clipboard-write"]
            ca = browser.new_context(viewport=VIEW, accept_downloads=True, permissions=perms)
            ca.add_init_script("delete window.showSaveFilePicker;")  # headless Chromium on localhost has it; take the download path
            pa = ca.new_page()
            watch_errors(pa, "Alice")
            join(pa, host.sheet_url("icsrc"), "Alice")

            step("Alice drops an SVG and makes it an icon (right-click > アイコンにする)")
            svg_file_to_icon(pa, 500, 350, "star.svg", SVG)
            h = icon_hash(pa)
            check(h is not None, f"an imported icon b:{h}")
            wait_js(pa, "() => !!document.querySelector('.node[data-kind=icon] .icon-art')")
            shot(pa, "01_source")

            # ------------------------------------------------------------ 1. JSON save -> open in a new sheet
            step("1. 保存（JSON）, then ファイルから開く… in a new sheet")
            with pa.expect_download() as d:
                file_menu(pa, "file-save").click()
            f1 = work / "icon.vthink.json"
            d.value.save_as(str(f1))
            data = json.loads(f1.read_text(encoding="utf-8"))
            att = data.get("attachments") or {}
            check(h in att and att[h].get("embedded") is True, f"the file embeds the icon's SVG ({list(att)})")
            p1 = ca.new_page()
            watch_errors(p1, "Alice-json")
            join(p1, host.sheet_url("icjson"), "Alice")
            with p1.expect_file_chooser() as fc:
                file_menu(p1, "file-open").click()
            fc.value.set_files(str(f1))
            icon_ok(p1, h, "JSON open")
            p1.reload()
            wait_synced(p1)
            icon_ok(p1, h, "JSON open, after a reload")
            shot(p1, "02_json")
            p1.close()

            # ------------------------------------------------------------ 2. save as a VThink sheet
            step("2. 名前を付けて保存… > VThink のシートとして保存")
            click_empty(pa)
            file_menu(pa, "file-saveas").click()
            save_as_sheet(pa, "#dlg-save-as", "アイコンの複製")
            icon_ok(pa, h, "save as sheet")
            shot(pa, "03_saveas")
            join(pa, host.sheet_url("icsrc"), "Alice")

            # ------------------------------------------------------------ 3. selection -> a VThink sheet
            step("3. select the icon, 選択部分を名前を付けて保存… > VThink のシートとして保存")
            nid = pa.evaluate("() => Object.values(VT.app.model.doc.nodes).find(x => x.type === 'icon').id")
            b = box(pa, nid)
            pa.mouse.click(b["cx"], b["cy"])
            wait_js(pa, "id => VT.app.sel.nodeIds().includes(id)", nid)
            file_menu(pa, "file-savepart").click()
            save_as_sheet(pa, "#dlg-save-part", "アイコンの部分")
            icon_ok(pa, h, "selection saved as sheet")
            shot(pa, "04_part")
            join(pa, host.sheet_url("icsrc"), "Alice")

            # ------------------------------------------------------------ 4. copy -> paste into another sheet
            step("4. Ctrl+C on the icon, Ctrl+V in another sheet (Bob's page)")
            b = box(pa, nid)
            pa.mouse.click(b["cx"], b["cy"])
            pa.keyboard.press("Control+c")
            pa.wait_for_function("() => VT.app.clipboard.lastCopy && VT.app.clipboard.lastCopy.nodes === 1")
            cb = browser.new_context(viewport=VIEW, permissions=perms)
            pb = cb.new_page()
            watch_errors(pb, "Bob")
            join(pb, host.sheet_url("icpaste"), "Bob")
            check(blob_status(host, "icpaste", h) == 404, "Bob's sheet has no such blob yet")
            pb.mouse.move(600, 400, steps=3)
            pb.keyboard.press("Control+v")
            icon_ok(pb, h, "paste into another sheet")
            pb.reload()
            wait_synced(pb)
            icon_ok(pb, h, "paste into another sheet, after a reload")
            shot(pb, "05_paste")

            if errors:
                raise AssertionError("page errors: " + "; ".join(errors))
            print("S7 ICON PATHS OK", flush=True)
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except Exception as e:
        print("FAIL:", repr(e), file=sys.stderr, flush=True)
        sys.exit(1)
