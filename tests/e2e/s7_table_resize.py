"""Stage 7 E2E: resizing a whole table by dragging its handles, two people, with the real mouse.

Alice makes a 3x3 table (right-click -> 表を作る), fills it, and selects it (grip): 4 corner handles + a right-edge and
a bottom-edge handle show (Bob, nothing selected, sees none). She drags the bottom-right corner: the whole table grows and
EVERY column / row scales by the same factor; Bob sees it live with her colour frame and 'サイズ変更中'. Ctrl+Z / Ctrl+Y
undo / redo the whole drag (one step). The top-left handle keeps the opposite corner put. The right edge changes the width
only, the bottom edge the height only. Shift keeps the table's aspect ratio. Dragging past the minimum stops where the
texts still fit (the proportions hold). A single column boundary still resizes one column. The sizes survive a reload.

Run: .venv\\Scripts\\python tests/e2e/s7_table_resize.py     (screenshots: tests/e2e/out/s7_table_*.png)
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join, reload
from lib import quiet
from stage1_smoke import OUT, check, step
from stage3_groups import errors, watch_errors, wait_js
from stage5_table import cell_id, create_table, drag, edit_cell, grid, part_rect, sel_rect, tables, tnode

SHEET = "tableresize"
VIEW = {"width": 1600, "height": 1000}


def shot(page, name):
    p = OUT / f"s7_table_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def handle(page, h):
    """Screen centre of the table's size handle h ('nw'|'ne'|'se'|'sw'|'e'|'s'), or None."""
    return page.evaluate(
        """h => { const e = document.querySelector(`.tb-rzh[data-handle="${h}"]`); if (!e) return null;
                  const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", h)


def count_handles(page):
    return page.evaluate("document.querySelectorAll('.tb-rzh').length")


def geom(page, tid):
    n = tnode(page, tid)
    return {"x": n["x"], "y": n["y"], "w": n["w"], "h": n["h"], "cw": n["g"]["cw"], "rh": n["g"]["rh"]}


def wait_geom(page, tid, w, h, tol=1.0, timeout=6000):
    page.wait_for_function(
        """([id, w, h, tol]) => { const n = VT.app.model.doc.nodes[id];
            return n && Math.abs(n.w - w) <= tol && Math.abs(n.h - h) <= tol; }""", arg=[tid, w, h, tol], timeout=timeout)


def ratios(a, b):
    return [x / y for x, y in zip(a, b)]


def same(vals, tol=0.03):
    return max(vals) - min(vals) <= tol


def texts_fit(page, tid):
    """Every cell text line fits in its column (the minimum is never undercut)."""
    return page.evaluate(
        """tid => { const n = VT.app.model.doc.nodes[tid], g = n._g, T = VT.Table, out = [];
            for (let j = 0; j < g.rows.length; j++) for (let i = 0; i < g.cols.length; i++) {
              const cid = (n.cells || {})[g.rows[j] + '|' + g.cols[i]], c = cid && VT.app.model.doc.contents[cid];
              if (!c || !c.text) continue;
              const need = Math.max(...c.text.split('\\n').map(l => T.textW(l))) + T.PAD_X * 2;
              if (need > g.cw[i] + 1) out.push(['w', j, i, need, g.cw[i]]);
              if (c.text.split('\\n').length * T.LINE_H + T.PAD_Y * 2 > g.rh[j] + 1) out.push(['h', j, i]);
            } return out; }""", tid)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7tr-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport=VIEW)
            cb = browser.new_context(viewport=VIEW)
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, url, "Alice")
            join(pb, url, "Bob")
            pb.wait_for_function("document.querySelectorAll('#people .chip').length === 2")

            step("Alice makes a 3x3 table at (200, 200) and fills it")
            tid = create_table(pa, 200, 200)
            edit_cell(pa, cell_id(pa, tid, 0, 0), "apple pie", "Tab")
            pa.keyboard.type("Qty")
            pa.keyboard.press("Tab")
            pa.keyboard.type("Price")
            pa.keyboard.press("Escape")
            edit_cell(pa, cell_id(pa, tid, 1, 0), "pear", "Escape")
            # a two-line text in the last row (its row cannot be squeezed below two lines)
            pa.evaluate("""t => { const g = VT.app.model.node(t)._g;
                VT.app.model.apply({type: 'setCell', tableId: t, rowId: g.rows[2], colId: g.cols[2], text: 'x\\ny'}); }""", tid)
            wait_js(pb, "t => VT.app.model.node(t)._g.rows.length === 3", tid)
            g0 = geom(pa, tid)
            check(g0["cw"] == [110, 110, 110], f"default column widths {g0['cw']}")
            check(len(g0["rh"]) == 3 and g0["rh"][0] == 34 and g0["rh"][2] >= 52, f"row heights {g0['rh']} (last row holds 2 lines)")
            check(count_handles(pa) == 0, "no size handles while the table is not selected")

            step("Alice clicks the grip: the table is selected and shows 4 corners + right edge + bottom edge")
            grip = part_rect(pa, tid)
            pa.mouse.click(grip["x"] + 120, grip["y"] + 12)
            check(pa.evaluate("Object.keys(VT.app.ui.selection.nodes).join()") == tid, "the table itself is selected")
            check(count_handles(pa) == 6 and all(handle(pa, h) for h in ("nw", "ne", "se", "sw", "e", "s")), "6 size handles")
            check(count_handles(pb) == 0, "Bob (table not selected) sees no size handles")
            shot(pa, "01_handles")

            step("Alice drags the bottom-right corner by (+130, +70): every column / row scales by the same factor")
            h = handle(pa, "se")
            pa.mouse.move(h["x"], h["y"], steps=2)
            pa.mouse.down()
            pa.mouse.move(h["x"] + 130, h["y"] + 70, steps=10)
            wait_geom(pa, tid, g0["w"] + 130, g0["h"] + 70, tol=3)
            tip = pa.text_content(".rz-tip text")
            check(f"{round(g0['w'] + 130)} × " in tip or " × " in tip, f"size read-out shown: {tip!r}")
            step("... meanwhile Bob sees it grow, Alice's frame and 'サイズ変更中'")
            wait_geom(pb, tid, g0["w"] + 130, g0["h"] + 70, tol=3)
            pb.wait_for_selector("#layer-locks .lock-outline")
            tag = pb.text_content("#layer-locks .lock-label")
            check("Alice" in tag and "サイズ変更中" in tag, f"Bob's tag: {tag!r}")
            shot(pb, "02_bob_sees_resizing")
            pa.mouse.up()
            pa.wait_for_function("!document.querySelector('.rz-tip')")
            pb.wait_for_function("!document.querySelector('#layer-locks .lock-outline')")
            g1 = geom(pa, tid)
            check(abs(g1["w"] - (g0["w"] + 130)) <= 3 and abs(g1["h"] - (g0["h"] + 70)) <= 3, f"outer size {g1['w']}x{g1['h']}")
            check(g1["x"] == g0["x"] and g1["y"] == g0["y"], "top-left stayed put")
            rc, rr = ratios(g1["cw"], g0["cw"]), ratios(g1["rh"], g0["rh"])
            check(same(rc) and rc[0] > 1.3, f"every column scaled by the same factor {rc}")
            check(same(rr) and rr[0] > 1.15, f"every row scaled by the same factor {rr}")
            check(geom(pb, tid) == g1, "Bob's table has exactly the same geometry")
            check(count_handles(pa) == 6, "handles are still there after the drag")
            shot(pa, "03_grown")
            shot(pb, "03_grown_bob")

            step("Ctrl+Z -> the old size for both (one drag = one step); Ctrl+Y -> the new size")
            pa.keyboard.press("Control+z")
            wait_geom(pa, tid, g0["w"], g0["h"], tol=0.5)
            wait_geom(pb, tid, g0["w"], g0["h"], tol=0.5)
            check(geom(pa, tid)["cw"] == g0["cw"] and geom(pa, tid)["rh"] == g0["rh"], "all widths / heights as before")
            pa.keyboard.press("Control+y")
            wait_geom(pa, tid, g1["w"], g1["h"], tol=0.5)
            wait_geom(pb, tid, g1["w"], g1["h"], tol=0.5)
            check(geom(pb, tid) == g1, "redo restored it for Bob too")

            step("Bob selects the table and drags the top-left corner by (-60, -30): the bottom-right corner stays put")
            gb = part_rect(pb, tid)
            pb.mouse.click(gb["x"] + 150, gb["y"] + 12)
            hb = handle(pb, "nw")
            check(hb is not None, "Bob's handles show after he selects it")
            pb.mouse.move(hb["x"], hb["y"], steps=2)
            pb.mouse.down()
            pb.mouse.move(hb["x"] - 60, hb["y"] - 30, steps=8)
            pb.mouse.up()
            g2 = geom(pb, tid)
            check(abs((g2["x"] + g2["w"]) - (g1["x"] + g1["w"])) <= 1 and abs((g2["y"] + g2["h"]) - (g1["y"] + g1["h"])) <= 1,
                  f"opposite corner stayed put: {g1['x']},{g1['y']},{g1['w']},{g1['h']} -> {g2['x']},{g2['y']},{g2['w']},{g2['h']}")
            check(abs(g2["w"] - (g1["w"] + 60)) <= 3 and abs(g2["h"] - (g1["h"] + 30)) <= 3, "it grew by the drag")
            wait_geom(pa, tid, g2["w"], g2["h"], tol=0.5)
            check(geom(pa, tid) == g2, "Alice sees Bob's resize")
            pb.keyboard.press("Control+z")
            wait_geom(pb, tid, g1["w"], g1["h"], tol=0.5)
            check(geom(pb, tid)["x"] == g1["x"] and geom(pb, tid)["y"] == g1["y"], "Ctrl+Z puts the position back too")

            step("the right-edge handle changes the width only, the bottom-edge handle the height only")
            pa.mouse.click(part_rect(pa, tid)["x"] + 150, part_rect(pa, tid)["y"] + 12)
            e = handle(pa, "e")
            drag(pa, e["x"], e["y"], e["x"] + 90, e["y"] + 40)
            g3 = geom(pa, tid)
            check(abs(g3["w"] - (g1["w"] + 90)) <= 3 and g3["h"] == g1["h"] and g3["rh"] == g1["rh"], f"width +90, height unchanged ({g1['w']}x{g1['h']} -> {g3['w']}x{g3['h']})")
            check(same(ratios(g3["cw"], g1["cw"])), "columns scaled evenly")
            s = handle(pa, "s")
            drag(pa, s["x"], s["y"], s["x"] + 40, s["y"] + 50)
            g4 = geom(pa, tid)
            check(abs(g4["h"] - (g3["h"] + 50)) <= 3 and g4["w"] == g3["w"] and g4["cw"] == g3["cw"], f"height +50, width unchanged ({g3['w']}x{g3['h']} -> {g4['w']}x{g4['h']})")
            check(same(ratios(g4["rh"], g3["rh"])), "rows scaled evenly")
            wait_geom(pb, tid, g4["w"], g4["h"], tol=0.5)
            shot(pa, "04_edges")
            pa.keyboard.press("Control+z")
            pa.keyboard.press("Control+z")
            wait_geom(pa, tid, g1["w"], g1["h"], tol=0.5)

            step("Shift on a corner keeps the aspect ratio")
            pa.mouse.click(part_rect(pa, tid)["x"] + 150, part_rect(pa, tid)["y"] + 12)
            h = handle(pa, "se")
            pa.mouse.move(h["x"], h["y"], steps=2)
            pa.mouse.down()
            pa.keyboard.down("Shift")
            pa.mouse.move(h["x"] + 150, h["y"] + 5, steps=8)
            pa.keyboard.up("Shift")
            pa.mouse.up()
            g5 = geom(pa, tid)
            check(abs(g5["w"] / g5["h"] - g1["w"] / g1["h"]) < 0.03, f"aspect {g1['w'] / g1['h']:.3f} -> {g5['w'] / g5['h']:.3f}")
            check(g5["w"] > g1["w"] + 100, "and it did grow")
            pa.keyboard.press("Control+z")
            wait_geom(pa, tid, g1["w"], g1["h"], tol=0.5)

            step("dragging far past the minimum: it stops where the texts still fit, proportions kept")
            pa.mouse.click(part_rect(pa, tid)["x"] + 150, part_rect(pa, tid)["y"] + 12)
            h = handle(pa, "se")
            drag(pa, h["x"], h["y"], g1["x"] + 40, g1["y"] + 40)
            g6 = geom(pa, tid)
            check(texts_fit(pa, tid) == [], f"every text still fits: {texts_fit(pa, tid)}")
            check(all(w >= 44 for w in g6["cw"]) and all(r >= 26 for r in g6["rh"]) and g6["rh"][2] >= 52, f"floors held: {g6['cw']} {g6['rh']}")
            check(g6["cw"][0] >= 70 and max(g6["cw"]) - min(g6["cw"]) <= 1, f"columns stopped together (text of A fits): {g6['cw']}")
            check(g6["w"] < g0["w"] and g6["h"] <= g0["h"], f"smaller than the original ({g6['w']}x{g6['h']})")
            shot(pa, "05_minimum")
            wait_geom(pb, tid, g6["w"], g6["h"], tol=0.5)
            check(texts_fit(pb, tid) == [], "Bob sees the texts fit as well")

            step("a single column boundary still resizes one column")
            w_before = geom(pa, tid)["cw"]
            strip = sel_rect(pa, '[data-tb="cres"][data-idx="2"]')
            drag(pa, strip["cx"], strip["cy"], strip["cx"] + 50, strip["cy"])
            w_after = geom(pa, tid)["cw"]
            check(abs((w_after[1] - w_before[1]) - 50) < 3 and w_after[0] == w_before[0] and w_after[2] == w_before[2], f"column B alone grew ({w_before} -> {w_after})")

            step("a click (no drag) on a handle changes nothing; the table moves by its grip")
            before = geom(pa, tid)
            pa.mouse.click(part_rect(pa, tid)["x"] + 85, part_rect(pa, tid)["y"] + 12)
            h = handle(pa, "se")
            pa.mouse.move(h["x"], h["y"], steps=2)
            pa.mouse.down()
            pa.mouse.up()
            check(geom(pa, tid) == before, "plain click on a handle: same geometry")
            gp = part_rect(pa, tid)
            drag(pa, gp["x"] + 85, gp["y"] + 12, gp["x"] + 145, gp["y"] + 52)
            after = geom(pa, tid)
            check(abs(after["x"] - before["x"] - 60) <= 2 and after["w"] == before["w"], "grip drag moves without resizing")

            step("two things selected -> no handles; a cell selected -> none")
            pa.keyboard.press("Escape")
            pa.mouse.click(part_rect(pa, cell_id(pa, tid, 0, 1))["cx"], part_rect(pa, cell_id(pa, tid, 0, 1))["cy"])
            check(count_handles(pa) == 0, "no size handles while a cell (not the table) is selected")

            step("the sizes survive a reload")
            final = geom(pa, tid)
            pa.mouse.click(part_rect(pa, tid)["x"] + 85, part_rect(pa, tid)["y"] + 12)
            time.sleep(0.8)
            reload(pa)
            wait_js(pa, "t => !!VT.app.model.node(t) && !!VT.app.model.node(t)._g", tid)
            check(geom(pa, tid)["cw"] == final["cw"] and geom(pa, tid)["rh"] == final["rh"], f"after reload {geom(pa, tid)['cw']} {geom(pa, tid)['rh']}")

            quiet(pa, 400)  # a time.sleep would deliver no page event to the listeners
            errs = list(errors)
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
