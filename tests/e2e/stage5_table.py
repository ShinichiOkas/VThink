"""Stage 5 E2E: tables (structured composite nodes). Alice and Bob, mouse-first like a user.

Alice right-clicks empty space -> 表を作る -> 3行×3列: a table appears (screenshot). She edits cells by
double-click + typing (Tab / Enter navigation); Bob sees them. Bob inserts a column with the "+" while
Alice edits a cell in another column: both results merge and Alice's text is intact. Alice drags a
column boundary to resize it; Bob sees it. A line is drawn from a box to a cell and from a table row
header to another box; moving the table makes the lines follow; inserting a row above keeps the cell
line on the same cell; deleting the row removes its lines; Ctrl+Z restores the row and the lines.
A table in a group with the マインドマップ layout behaves as a box. Pasted tab-separated text makes a
table. Bob sees the cell lock while Alice edits it. Restarting the server keeps everything.

Run: .venv\\Scripts\\python tests/e2e/stage5_table.py     (screenshots: tests/e2e/out/s5_*.png)
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join, reload
from stage1_smoke import OUT, check, step, wait_editor
from stage3_groups import box, click_empty, errors, groups, make_box, parent, wait_js, watch_errors
from stage4_layouts import connect, marquee, overlaps, settle, world
from ux_menu_groups import choose, item, rclick

SHEET = "tables"
VIEW = {"width": 1600, "height": 1000}


def shot(page, name):
    p = OUT / f"s5_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


# ---------- helpers on the model (what the sheet holds) ----------
def tables(page):
    return page.evaluate("() => Object.keys(VT.app.model.doc.nodes).filter(i => VT.app.model.doc.nodes[i].type === 'table').sort()")


def tnode(page, tid):
    return page.evaluate("id => { const n = VT.app.model.doc.nodes[id]; return n && JSON.parse(JSON.stringify({x: n.x, y: n.y, w: n.w, h: n.h, parent: n.parent, header: n.header, g: n._g})); }", tid)


def grid(page, tid):
    """(row ids, col ids) in order."""
    g = tnode(page, tid)["g"]
    return g["rows"], g["cols"]


def cell_id(page, tid, r, c):
    rows, cols = grid(page, tid)
    return page.evaluate("([t, a, b]) => VT.Table.cellPid(t, a, b)", [tid, rows[r], cols[c]])


def row_id(page, tid, r):
    return page.evaluate("([t, a]) => VT.Table.rowPid(t, a)", [tid, grid(page, tid)[0][r]])


def col_id(page, tid, c):
    return page.evaluate("([t, a]) => VT.Table.colPid(t, a)", [tid, grid(page, tid)[1][c]])


def text(page, pid):
    return page.evaluate("id => VT.app.model.textOf(id)", pid)


def texts(page, tid):
    """2D list of the cells' texts in grid order."""
    rows, cols = grid(page, tid)
    return [[text(page, cell_id(page, tid, r, c)) for c in range(len(cols))] for r in range(len(rows))]


def part_rect(page, pid):
    """Screen rect of a part / table by its hit element in the DOM."""
    return page.evaluate(
        """id => { const e = document.querySelector(`[data-pid="${id}"]`); if (!e) return null;
                   const r = e.getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2}; }""", pid)


def dom_cell_text(page, pid):
    return page.evaluate(
        """id => { const e = document.querySelector(`.tb-cell[data-pid="${id}"]`); if (!e) return null;
                   const t = e.nextElementSibling; return t && t.classList.contains('tb-text') ? t.textContent.replace(/\\u200b/g, '') : ''; }""", pid)


def widths(page, tid):
    return tnode(page, tid)["g"]["cw"]


def heights(page, tid):
    return tnode(page, tid)["g"]["rh"]


def edge_list(page):
    return page.evaluate("() => Object.values(VT.app.model.doc.edges).map(e => ({id: e.id, a: e.from.nodeId, b: e.to.nodeId, aa: e.from.anchor, ba: e.to.anchor}))")


def edge_dom(page, eid):
    """screen points of an edge's polyline"""
    return page.evaluate(
        """id => { const l = document.querySelector(`.edge[data-edge-id="${id}"] .line`); if (!l) return null; const m = l.getCTM();
                   return Array.from(l.points).map(pt => { const q = new DOMPoint(pt.x, pt.y).matrixTransform(m); return {x: q.x, y: q.y}; }); }""", eid)


def on_rect_border(r, p, tol=2.0):
    inx = r["x"] - tol <= p["x"] <= r["x"] + r["w"] + tol
    iny = r["y"] - tol <= p["y"] <= r["y"] + r["h"] + tol
    near = min(abs(p["x"] - r["x"]), abs(p["x"] - r["x"] - r["w"]), abs(p["y"] - r["y"]), abs(p["y"] - r["y"] - r["h"]))
    return inx and iny and near <= tol


def drag(page, x1, y1, x2, y2, steps=15):
    page.mouse.move(x1, y1, steps=3)
    page.mouse.down()
    page.mouse.move(x2, y2, steps=steps)
    page.mouse.up()


def sel_rect(page, css):
    return page.evaluate(
        """c => { const e = document.querySelector(c); if (!e) return null; const r = e.getBoundingClientRect();
                   return {x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2}; }""", css)


def click_plus(page, axis, idx):
    """Hover the boundary like a user (the + shows on hover), then click the +. axis 'c' (column) or 'r' (row)."""
    strip = sel_rect(page, f'[data-tb="{axis}res"][data-idx="{idx}"]')
    page.mouse.move(strip["cx"], strip["cy"], steps=4)
    time.sleep(0.1)
    plus = sel_rect(page, f'[data-tb="{axis}ins"][data-idx="{idx}"]')
    page.mouse.move(plus["cx"], plus["cy"], steps=4)
    op = page.evaluate("([a, i]) => getComputedStyle(document.querySelector(`[data-tb=\"${a}ins\"][data-idx=\"${i}\"]`)).opacity", [axis, idx])
    check(float(op) > 0.9, f"the + at {axis} boundary {idx} is visible while hovering ({op})")
    page.mouse.click(plus["cx"], plus["cy"])


def create_table(page, x, y, key="table-3x3"):
    rclick(page, x, y)
    item(page, "table").hover()
    choose(page, "table", key)
    wait_js(page, "() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'table')")
    return tables(page)[-1]


def edit_cell(page, pid, value, commit="Escape"):
    r = part_rect(page, pid)
    page.mouse.dblclick(r["cx"], r["cy"])
    wait_editor(page)
    page.keyboard.type(value)
    if commit:
        page.keyboard.press(commit)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s5-")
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

            step("Alice right-clicks empty space -> 表を作る -> 3行×3列")
            rclick(pa, 200, 200)
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check("表を作る" in labels, f"the canvas menu has 表を作る {labels}")
            item(pa, "table").hover()
            shot(pa, "00_menu")
            choose(pa, "table", "table-3x3")
            T = tables(pa)
            check(len(T) == 1, f"one table exists {T}")
            tid = T[0]
            rows, cols = grid(pa, tid)
            check(len(rows) == 3 and len(cols) == 3, "3 rows x 3 columns")
            check(all(c == "" for r in texts(pa, tid) for c in r), "all cells start empty (no 'no name')")
            wait_js(pb, "id => !!document.querySelector(`[data-pid=\"${id}\"]`)", tid)
            check(len(pa.query_selector_all(".tb-cell")) == 9 and len(pa.query_selector_all(".tb-ph")) == 9, "9 cells drawn, each with the empty-slot look")
            n = tnode(pa, tid)
            check(abs(n["x"] - 200) < 2 and abs(n["y"] - 200) < 2, f"top-left at the click ({n['x']},{n['y']})")
            shot(pa, "01_created")
            shot(pb, "01_created_bob")

            step("Alice types into cells: double-click, type, Tab / Enter move on")
            c00 = cell_id(pa, tid, 0, 0)
            r = part_rect(pa, c00)
            pa.mouse.dblclick(r["cx"], r["cy"])
            wait_editor(pa)
            check(pa.evaluate("VT.app.ui.editingId") == c00, "double-click on a cell starts editing it")
            pa.keyboard.type("Name")
            pa.keyboard.press("Tab")
            pa.keyboard.type("Qty")
            pa.keyboard.press("Tab")
            pa.keyboard.type("Price")
            pa.keyboard.press("Enter")  # down: (1, 2)
            check(pa.evaluate("VT.app.ui.editingId") == cell_id(pa, tid, 1, 2), "Enter moves the editor down")
            pa.keyboard.type("9")
            pa.keyboard.press("Escape")
            edit_cell(pa, cell_id(pa, tid, 1, 0), "apple", "Enter")
            pa.keyboard.type("pear")
            pa.keyboard.press("Escape")
            exp = [["Name", "Qty", "Price"], ["apple", "", "9"], ["pear", "", ""]]
            check(texts(pa, tid) == exp, f"cells hold {texts(pa, tid)}")
            check(pa.evaluate("document.getElementById('editor').style.display") == "none", "editor closed on Esc")
            check(dom_cell_text(pa, cell_id(pa, tid, 0, 0)) == "Name", "the cell shows its text")
            wait_js(pb, "([t]) => VT.app.model.textOf(VT.Table.cellPid(t, VT.app.model.node(t)._g.rows[2], VT.app.model.node(t)._g.cols[0])) === 'pear'", [tid])
            check(texts(pb, tid) == exp, "Bob sees all the cells")
            shot(pa, "02_filled")

            step("Bob inserts a column with the + while Alice is typing in another column")
            c22 = cell_id(pa, tid, 2, 2)
            edit_cell(pa, c22, "typing", None)
            lock_seen = pb.evaluate("id => !!(VT.app.ui.locks[id])", c22)
            wait_js(pb, "id => !!VT.app.ui.locks[id]", c22)
            check(True, "Bob's page holds a lock entry for the cell Alice is editing")
            click_plus(pb, "c", 1)  # between column A and B
            wait_js(pa, "t => VT.app.model.node(t)._g.cols.length === 4", tid)
            rows, cols = grid(pb, tid)
            check(len(cols) == 4, "Bob's table now has 4 columns")
            pa.keyboard.type(" more")
            pa.keyboard.press("Escape")
            exp2 = [["Name", "", "Qty", "Price"], ["apple", "", "", "9"], ["pear", "", "", "typing more"]]
            check(texts(pa, tid) == exp2, f"merged: Alice's text intact, the new column is empty {texts(pa, tid)}")
            wait_js(pb, "t => VT.app.model.node(t)._g.cols.length === 4", tid)
            check(texts(pb, tid) == exp2, "Bob sees the same")
            shot(pa, "03_merged")

            step("Alice drags the boundary of column B to resize it; Bob sees it")
            w0 = widths(pa, tid)
            strip = sel_rect(pa, '[data-tb="cres"][data-idx="2"]')
            drag(pa, strip["cx"], strip["cy"], strip["cx"] + 70, strip["cy"])
            w1 = widths(pa, tid)
            check(abs((w1[1] - w0[1]) - 70) < 3 and w1[0] == w0[0] and w1[2] == w0[2], f"column B is wider by ~70 ({w0} -> {w1})")
            wait_js(pb, "([t, w]) => Math.abs(VT.app.model.node(t)._g.cw[1] - w) < 1", [tid, w1[1]])
            check(widths(pb, tid) == w1, "Bob sees the new width")
            pa.keyboard.press("Control+z")
            check(widths(pa, tid) == w0, "Ctrl+Z reverts the whole resize in one step")
            pa.keyboard.press("Control+y")
            check(widths(pa, tid) == w1, "and Ctrl+Y puts it back")
            shot(pa, "04_resized")

            print("OK (partial)")
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)
    if errors:
        print("JS errors:", errors[:10])
        sys.exit(1)


if __name__ == "__main__":
    run()
