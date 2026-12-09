"""S6 E2E: the sheet setting 'new lines start orthogonal' (right-click the canvas -> 表示 -> 新しい線は最初から直交にする).

Default: a new line has no route attribute (straight). Alice switches the setting on: the item is checked for Alice AND Bob
(shared in the Y.Doc), a line drawn afterwards has route 'ortho' (horizontal / vertical segments only); the line drawn
before is unchanged. Setting changes are not Ctrl+Z steps. A reload keeps the setting; switched off again, the next line
is straight.

Run: .venv\\Scripts\\python tests/e2e/s6_neworth.py
"""
import shutil
import sys
import tempfile

from playwright.sync_api import sync_playwright

from host import Host, join, reload
from stage1_smoke import check, handle_center, node_by_text, step
from stage3_groups import click_empty, make_box, wait_js, watch_errors, errors
from ux_menu_groups import choose, item, rclick

SHEET = "neworth"
VIEW = {"width": 1400, "height": 900}


def draw(page, ids, a, b):
    before = set(page.evaluate("Object.keys(VT.app.model.doc.edges)"))
    ba, bb = node_by_text(page, a), node_by_text(page, b)
    page.mouse.move(ba["cx"], ba["cy"], steps=3)
    h = handle_center(page, ids[a], "s")
    page.mouse.move(h["x"], h["y"], steps=2)
    page.mouse.down()
    page.mouse.move(bb["cx"], bb["cy"], steps=12)
    page.mouse.up()
    page.wait_for_function("n => Object.keys(VT.app.model.doc.edges).length === n", arg=len(before) + 1)
    return [k for k in page.evaluate("Object.keys(VT.app.model.doc.edges)") if k not in before][0]


def orthogonal(pts):
    return all(abs(p["x"] - q["x"]) < 1e-6 or abs(p["y"] - q["y"]) < 1e-6 for p, q in zip(pts, pts[1:]))


def view_item_checked(page, x, y):
    rclick(page, x, y)
    item(page, "view").hover()
    on = "✓" in item(page, "neworth").locator(".ctx-check").inner_text()
    page.keyboard.press("Escape")
    return on


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-neworth-")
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
            make_box(pa, 300, 250, "A")
            make_box(pa, 700, 450, "B")
            make_box(pa, 300, 600, "C")
            ids = {n: node_by_text(pa, n)["id"] for n in "ABC"}
            wait_js(pb, "n => Object.keys(VT.app.model.doc.nodes).length === n", 3)
            click_empty(pa)

            step("default: a new line is straight (no route attribute)")
            e1 = draw(pa, ids, "A", "B")
            check(pa.evaluate("id => VT.app.model.edge(id).route", e1) is None, "first line: no route attribute")
            check(not view_item_checked(pa, 1100, 150), "the setting is off by default")

            step("Alice switches it on: checked for Alice and Bob")
            rclick(pa, 1100, 150)
            choose(pa, "view", "neworth")
            wait_js(pb, "() => VT.app.newEdgeRoute() === 'ortho'")
            check(view_item_checked(pa, 1100, 150) and view_item_checked(pb, 1100, 150), "checked on both sides")
            check(pa.evaluate("id => VT.app.model.edge(id).route", e1) is None, "the earlier line is unchanged")

            step("a new line (drawn by Bob this time) is orthogonal")
            wait_js(pb, "id => !!VT.app.model.edge(id)", e1)
            e2 = draw(pb, ids, "B", "C")
            check(pb.evaluate("id => VT.app.model.edge(id).route", e2) == "ortho", "second line: route 'ortho'")
            wp = pb.evaluate("id => VT.Geo.edgePoints(VT.app.model, VT.app.model.edge(id)).pts", e2)
            check(len(wp) > 2 and orthogonal(wp), f"drawn with horizontal / vertical segments only ({len(wp)} points)")

            step("not an undo step: Ctrl+Z (Bob) undoes the line, not the setting")
            pb.keyboard.press("Control+z")
            wait_js(pb, "id => !VT.app.model.edge(id)", e2)
            check(pb.evaluate("VT.app.newEdgeRoute()") == "ortho", "setting still on after undo")

            step("reload keeps the setting; switching off: the next line is straight")
            reload(pa)
            wait_js(pa, "() => VT.app.synced && VT.app.newEdgeRoute() === 'ortho'")
            rclick(pa, 1100, 150)
            choose(pa, "view", "neworth")
            wait_js(pa, "() => VT.app.newEdgeRoute() === 'straight'")
            ids = {n: node_by_text(pa, n)["id"] for n in "ABC"}
            e3 = draw(pa, ids, "A", "C")
            check(pa.evaluate("id => VT.app.model.edge(id).route", e3) is None, "third line: straight again")

            check(not errors, f"no console/page errors: {errors}")
            print("S6 new-ortho E2E: PASS", flush=True)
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
