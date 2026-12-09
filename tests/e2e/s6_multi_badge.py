"""S6 E2E: one state badge for SEVERAL selected boxes (multi-selection right-click menu -> バッジを付ける（N 個）-> a preset).

Alice selects three boxes (click + Shift+clicks), right-clicks one of them: the menu has 'バッジを付ける（3 個）'; 作成中 gives all
three the same badge (one undo step: one Ctrl+Z removes all three), Bob sees them. バッジを外す clears all three at once.

Run: .venv\\Scripts\\python tests/e2e/s6_multi_badge.py
"""
import shutil
import sys
import tempfile

from playwright.sync_api import sync_playwright

from host import Host, join
from stage1_smoke import check, node_by_text, step
from stage3_groups import click_empty, make_box, wait_js, watch_errors, errors
from ux_menu_groups import choose, rclick

SHEET = "multibadge"
VIEW = {"width": 1300, "height": 800}


def badges(page, ids):
    return page.evaluate("ids => ids.map(i => { const n = VT.app.model.doc.nodes[i], c = VT.app.model.doc.contents[n.contentId]; return c.badge || null; })", ids)


def select3(page):
    click_empty(page)
    for i in range(3):
        b = node_by_text(page, f"B{i}")
        if i:
            page.keyboard.down("Shift")
        page.mouse.click(b["cx"], b["cy"])
        if i:
            page.keyboard.up("Shift")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-mbadge-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            pa, pb = browser.new_context(viewport=VIEW).new_page(), browser.new_context(viewport=VIEW).new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, url, "Alice")
            join(pb, url, "Bob")
            for i, x in enumerate((250, 500, 750)):
                make_box(pa, x, 300, f"B{i}")
            ids = [node_by_text(pa, f"B{i}")["id"] for i in range(3)]
            make_box(pa, 500, 550, "Lone")
            lone = node_by_text(pa, "Lone")["id"]
            click_empty(pa)

            step("select three boxes, right-click one: バッジを付ける（3 個）")
            select3(pa)
            check(len(pa.evaluate("VT.app.selectedNodeIds()")) == 3, "3 boxes selected")
            b1 = node_by_text(pa, "B1")
            rclick(pa, b1["cx"], b1["cy"])
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item .ctx-label')).map(e => e.textContent)")
            check("バッジを付ける（3 個）" in labels, f"multi menu has the badge item {labels}")
            choose(pa, "badge", "badge-preset-1")
            check(badges(pa, ids) == ["作成中"] * 3 and badges(pa, [lone]) == [None], f"all three have 作成中, the unselected one has none {badges(pa, ids)}")
            wait_js(pb, "ids => ids.every(i => { const n = VT.app.model.doc.nodes[i], c = VT.app.model.doc.contents[n.contentId]; return c.badge === '作成中'; })", ids)
            check(all(pb.locator(f'.node[data-node-id="{i}"] .badge').count() == 1 for i in ids), "Bob draws three pills")

            step("one Ctrl+Z removes all three; Ctrl+Y brings them back")
            pa.keyboard.press("Control+z")
            check(badges(pa, ids) == [None] * 3, f"one undo step cleared all three {badges(pa, ids)}")
            pa.keyboard.press("Control+y")
            check(badges(pa, ids) == ["作成中"] * 3, "redo restored all three")

            step("バッジを外す clears all three at once")
            select3(pa)
            b1 = node_by_text(pa, "B1")
            rclick(pa, b1["cx"], b1["cy"])
            choose(pa, "badge", "badge-clear")
            check(badges(pa, ids) == [None] * 3, "cleared")
            check(not errors, f"no console/page errors: {errors}")
            print("S6 multi badge E2E: PASS", flush=True)
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except Exception as ex:  # noqa: BLE001
        print("FAIL:", repr(ex), flush=True)
        sys.exit(1)
