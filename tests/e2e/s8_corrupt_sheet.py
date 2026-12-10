"""E2E for C-04: a sheet file that cannot be read is never opened as an empty sheet that the first edit saves over.

  1. Alice draws 3 boxes on /s/broken (an automatic snapshot is taken, --snapshot-ms 1000); the host stops
  2. the file is cut in half (a disk failure / a bad copy); the host starts; Alice opens /s/broken:
     - a red notice says the file could not be read and where the original was kept (broken.corrupt-<time>.yjs, bytes unchanged)
     - she draws a box: the sheet is saved to a NEW broken.yjs, the kept original is still byte-for-byte the cut file
  3. the notice's 「控えから戻す…」 opens the snapshot list; 「戻す」 brings the 3 boxes back; 「閉じる」 hides the notice and it does not
     come back on reload
  4. a file of plain garbage (not Yjs at all) is treated the same way
  5. a broken file that cannot even be moved aside (another program holds it open): the notice says the changes will NOT be saved,
     and after an edit the file is still untouched

Run: .venv\\Scripts\\python tests/e2e/s8_corrupt_sheet.py     Screenshots: tests/e2e/out/s8cs_*.png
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

from host import Host, join, reload
from stage1_smoke import OUT, check, step
from stage3_groups import errors, make_box, watch_errors

WORDS = ["one", "two", "three"]


def shot(page, name):
    p = OUT / f"s8cs_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def texts(page):
    return sorted(page.evaluate("() => Object.values(VT.app.model.doc.contents).map(c => c.text).filter(Boolean)"))


def notice(page, timeout=30000):
    page.wait_for_selector("#sheet-notice", state="visible", timeout=timeout)
    return page.inner_text("#sheet-notice")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s8cs-")
    host = Host(tmp, extra_args=["--no-office", "--snapshot-ms", "1000"]).start()
    sd = host.data_dir / "sheets"
    browser = None
    held = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ctx = browser.new_context(viewport={"width": 1400, "height": 900})

            step("Alice draws 3 boxes on /s/broken; an automatic snapshot is taken")
            pa = ctx.new_page(); watch_errors(pa, "Alice")
            join(pa, host.sheet_url("broken"), "Alice")
            for i, w in enumerate(WORDS):
                make_box(pa, 300 + i * 220, 300, w)
                time.sleep(0.6)
            time.sleep(1.3)
            make_box(pa, 300, 550, "four")
            time.sleep(1.0)
            snaps = sorted(p.name for p in (sd / "broken.history").glob("*.yjs"))
            check(any("_n3.yjs" in n or "_n4.yjs" in n for n in snaps), f"snapshots: {snaps}")
            pa.close()
            host.stop()

            step("the file is cut in half; Alice opens /s/broken: a notice says where the original was kept")
            data = (sd / "broken.yjs").read_bytes()
            cut = data[: len(data) // 2]
            (sd / "broken.yjs").write_bytes(cut)
            host.start()
            pa = ctx.new_page(); watch_errors(pa, "Alice")
            join(pa, host.sheet_url("broken"), "Alice")
            t = notice(pa)
            kept = sorted(sd.glob("broken.corrupt-*.yjs"))
            check(len(kept) == 1, f"the original was moved aside: {[p.name for p in kept]}")
            check("読めませんでした" in t and kept[0].name in t, f"notice names the kept file: {t!r}")
            check(kept[0].read_bytes() == cut, "the kept file is the original, byte for byte")
            check(texts(pa) == [], "the sheet opened empty")
            shot(pa, "notice")

            step("an edit saves to a NEW broken.yjs; the kept original is untouched")
            make_box(pa, 300, 300, "new")
            time.sleep(1.0)
            check((sd / "broken.yjs").exists(), "a new broken.yjs was written")
            check(kept[0].read_bytes() == cut, "the kept original is still unchanged")
            check(len(list(sd.glob("broken.corrupt-*.yjs"))) == 1, "nothing else moved aside")
            log = host.log.read_text(errors="replace")
            check("failed to load" in log and "kept as" in log, "the server log says what happened")

            step("the notice's 控えから戻す… restores the snapshot; 閉じる hides the notice for good")
            pa.click('#sheet-notice [data-act="restore"]')
            pa.wait_for_selector("#dlg-restore .snap-row", state="visible", timeout=10000)
            rows = pa.evaluate("() => Array.from(document.querySelectorAll('#dlg-restore .snap-row')).map(r => r.innerText)")
            check(any("箱 4 個" in r for r in rows), f"the 4-box snapshot is listed: {rows}")
            idx = next(i for i, r in enumerate(rows) if "箱 4 個" in r)
            pa.locator("#dlg-restore .snap-row input").nth(idx).check()
            pa.click('#dlg-restore [data-act="ok"]')
            pa.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 4", timeout=30000)
            check(texts(pa) == sorted(WORDS + ["four"]), f"restored: {texts(pa)}")
            pa.click('#sheet-notice [data-act="close"]')
            pa.wait_for_selector("#sheet-notice", state="detached", timeout=5000)
            time.sleep(0.5)
            reload(pa)
            time.sleep(1.5)
            check(pa.locator("#sheet-notice").count() == 0, "no notice after closing it and reloading")
            check(texts(pa) == sorted(WORDS + ["four"]), "the restored drawing stays")
            pa.close()

            step("a garbage file is kept aside the same way")
            (sd / "junk.yjs").write_bytes(b"this is not a VThink sheet at all \x00\x01\x02" * 10)
            pj = ctx.new_page(); watch_errors(pj, "junk")
            join(pj, host.sheet_url("junk"), "Alice")
            t = notice(pj)
            kj = list(sd.glob("junk.corrupt-*.yjs"))
            check(len(kj) == 1 and kj[0].name in t, f"junk kept as {[p.name for p in kj]}")
            pj.close()

            step("a broken file another program holds open: not moved, and NOT saved over")
            garbage = b"\xff\xfe broken and locked " * 20
            (sd / "locked.yjs").write_bytes(garbage)
            held = open(sd / "locked.yjs", "rb")  # Python opens without FILE_SHARE_DELETE: rename fails, reading works
            pl = ctx.new_page(); watch_errors(pl, "locked")
            join(pl, host.sheet_url("locked"), "Alice")
            t = notice(pl)
            check("保存しません" in t, f"notice says the changes are not saved: {t!r}")
            make_box(pl, 300, 300, "will not be saved")
            time.sleep(1.0)
            held.close(); held = None
            check((sd / "locked.yjs").read_bytes() == garbage, "the locked file is untouched")
            check(not list(sd.glob("locked.corrupt-*")), "nothing was moved aside")
            shot(pl, "nosave")
            pl.close()

            errs = [e for e in errors if "WebSocket" not in e and "Failed to load resource" not in e]
            check(not errs, f"no page errors: {errs}")
            print("\nALL STEPS PASSED")
            return 0
        finally:
            if held:
                held.close()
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
