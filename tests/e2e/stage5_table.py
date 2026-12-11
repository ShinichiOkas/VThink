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
from lib import page_state, wait_page_saved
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
    page.wait_for_selector(f'[data-tb="{axis}ins"][data-idx="{idx}"]', state="attached", timeout=30000)  # the + is drawn on hover (next frame)
    plus = sel_rect(page, f'[data-tb="{axis}ins"][data-idx="{idx}"]')
    page.mouse.move(plus["cx"], plus["cy"], steps=4)
    # its opacity is a CSS transition: wait for it to finish rather than read it once
    try:
        page.wait_for_function("([a, i]) => parseFloat(getComputedStyle(document.querySelector(`[data-tb=\"${a}ins\"][data-idx=\"${i}\"]`)).opacity) > 0.9", arg=[axis, idx], timeout=15000)
    except Exception:
        pass  # the check below reports the value
    op = page.evaluate("([a, i]) => getComputedStyle(document.querySelector(`[data-tb=\"${a}ins\"][data-idx=\"${i}\"]`)).opacity", [axis, idx])
    check(float(op) > 0.9, f"the + at {axis} boundary {idx} is visible while hovering ({op})")
    page.mouse.click(plus["cx"], plus["cy"])


def prect(page, pid):
    """Screen rect of any node / part by the model (a row's whole band, a cell, a table...)."""
    return page.evaluate(
        """id => { const n = VT.app.model.node(id), c = VT.app.camera; if (!n) return null;
                   return {x: n.x * c.k + c.x, y: n.y * c.k + c.y, w: n.w * c.k, h: n.h * c.k}; }""", pid)


def handle_pt(page, pid, anchor):
    return page.evaluate(
        """([id, a]) => { const e = document.querySelector(`.handle[data-node-id="${id}"][data-anchor="${a}"]`); if (!e) return null;
                          const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", [pid, anchor])


def menu_labels(page):
    return page.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")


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
            ca.grant_permissions(["clipboard-read", "clipboard-write"])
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

            step("lines: a box -> a cell, and a table row header -> another box")
            b1 = make_box(pa, 950, 260, "Box1")
            b2 = make_box(pa, 950, 460, "Box2")
            click_empty(pa)
            cellA = cell_id(pa, tid, 1, 3)  # "9"
            rowA = row_id(pa, tid, 1)
            bb = box(pa, b1)
            pa.mouse.move(bb["cx"], bb["cy"], steps=3)
            h = handle_pt(pa, b1, "w")
            cr = part_rect(pa, cellA)
            drag(pa, h["x"], h["y"], cr["cx"], cr["cy"], steps=14)
            es = edge_list(pa)
            check(len(es) == 1 and es[0]["a"] == b1 and es[0]["b"] == cellA, f"a line Box1 -> cell {es}")
            e1 = es[0]["id"]
            # row header -> Box2 : hovering the header shows its 2 end handles (w, e); a click on the header selects
            # the row and keeps them, so the far one (e) stays reachable; drag the east one onto Box2
            rh = part_rect(pa, rowA)
            pa.mouse.move(rh["cx"], rh["cy"], steps=4)
            time.sleep(0.1)
            check(handle_pt(pa, rowA, "w") is not None and handle_pt(pa, rowA, "e") is not None, "hovering a row header shows its handles")
            check(handle_pt(pa, rowA, "n") is None, "a row offers only its two end handles (w, e)")
            pa.mouse.click(rh["cx"], rh["cy"])
            check(pa.evaluate("VT.app.selectedParts()") == [rowA], "clicking a row header selects the row")
            hh = handle_pt(pa, rowA, "e")
            b2b = box(pa, b2)
            drag(pa, hh["x"], hh["y"], b2b["cx"], b2b["cy"], steps=14)
            es = edge_list(pa)
            check(len(es) == 2, f"2 lines now {es}")
            e2d = [e for e in es if e["id"] != e1][0]
            e2 = e2d["id"]
            check(e2d["a"] == rowA and e2d["b"] == b2 and e2d["aa"] == "auto", "the second line goes from the row header's band to Box2")

            def on_borders():
                p1, p2 = edge_dom(pa, e1), edge_dom(pa, e2)
                return (on_rect_border(prect(pa, cellA), p1[-1]) and on_rect_border(box(pa, b1), p1[0]) and
                        on_rect_border(prect(pa, rowA), p2[0]) and on_rect_border(box(pa, b2), p2[-1]))
            check(on_borders(), "line ends sit on the cell's outline and on the row's band outline")
            shot(pa, "05_lines")

            step("moving the table (drag the grip) -> the lines follow")
            grip = part_rect(pa, tid)  # first [data-pid=tid] = the grip bar
            before = prect(pa, cellA)
            drag(pa, grip["x"] + 120, grip["cy"], grip["x"] + 120 + 80, grip["cy"] + 60)
            after = prect(pa, cellA)
            check(abs(after["x"] - before["x"] - 80) < 3 and abs(after["y"] - before["y"] - 60) < 3, f"the table moved by (80,60): {before} -> {after}")
            check(on_borders(), "the lines still end on the same cell / row after the move")
            wait_js(pb, "([t, x]) => Math.abs(VT.app.model.node(t).x - x) < 1", [tid, tnode(pa, tid)["x"]])
            check(abs(tnode(pb, tid)["x"] - tnode(pa, tid)["x"]) < 1, "Bob sees the table at the new place")
            shot(pa, "06_moved")

            step("insert a row above the first row (+ on the row boundary): the lines stay on their cell / row")
            click_plus(pa, "r", 0)
            rows2, _ = grid(pa, tid)
            check(len(rows2) == 4 and row_id(pa, tid, 2) == rowA, "4 rows; the old row 1 is now row 2 (same id)")
            check(cell_id(pa, tid, 2, 3) == cellA, "the cell is the same cell, one row lower")
            check(on_borders(), "both lines follow their cell / row to the new place")
            es = {e["id"]: e for e in edge_list(pa)}
            check(es[e1]["b"] == cellA and es[e2]["a"] == rowA, "the lines still point at the same ids")
            shot(pa, "07_row_inserted")

            step("delete that row (right-click its header -> 行を削除): its lines go; Ctrl+Z brings row and lines back")
            rh = part_rect(pa, rowA)
            rclick(pa, rh["cx"], rh["cy"])
            labels = menu_labels(pa)
            check(labels[:4] == ["上に挿入", "下に挿入", "行を削除", "高さを揃える"] and "線を引く…" in labels, f"row menu {labels}")
            shot(pa, "08_row_menu")
            texts_before = texts(pa, tid)
            choose(pa, "delete")
            check(len(grid(pa, tid)[0]) == 3, "3 rows left")
            check(edge_list(pa) == [], "both lines are gone (the cell's and the row's)")
            wait_js(pb, "() => Object.keys(VT.app.model.doc.edges).length === 0")
            pa.keyboard.press("Control+z")
            check(len(grid(pa, tid)[0]) == 4 and row_id(pa, tid, 2) == rowA, "Ctrl+Z restores the row at its place")
            check(texts(pa, tid) == texts_before, "with its texts")
            check({e["id"] for e in edge_list(pa)} == {e1, e2}, "and both lines")
            check(on_borders(), "the restored lines end on the restored cell / row")
            wait_js(pb, "() => Object.keys(VT.app.model.doc.edges).length === 2")

            step("table menu: 名前を変更 / 見出し行; a column header click selects the column; cell color; cell menu")
            grip = part_rect(pa, tid)
            rclick(pa, grip["x"] + 200, grip["cy"])
            labels = menu_labels(pa)
            check(labels == ["名前を変更", "見出し行", "行を追加", "列を追加", "化身を作る", "グループにする", "線を引く…", "コピー", "画像としてコピー（PNG）", "切り取り", "貼り付け", "表を削除"], f"table menu {labels}")
            shot(pa, "09_table_menu")
            choose(pa, "rename")
            wait_editor(pa)
            pa.keyboard.type("Fruit")
            pa.keyboard.press("Enter")
            check(text(pa, tid) == "Fruit", "the table is named Fruit")
            check(pa.evaluate("t => document.querySelector(`.tb[data-table-id=\"${t}\"] .tb-name`).textContent", tid) == "Fruit", "the name shows in the grip bar")
            grip = part_rect(pa, tid)
            rclick(pa, grip["x"] + 200, grip["cy"])
            choose(pa, "header")
            check(tnode(pa, tid)["header"] is True and len(pa.query_selector_all(".tb-cell.tb-head")) == 4, "見出し行 on: the first row is styled as a heading")
            wait_js(pb, "t => VT.app.model.node(t).header === true", tid)
            ch = part_rect(pa, col_id(pa, tid, 2))
            pa.mouse.click(ch["cx"], ch["cy"])
            check(pa.evaluate("VT.app.selectedParts()") == [col_id(pa, tid, 2)], "a click on a column header selects the column")
            check(len(pa.query_selector_all(".tb-over .tb-sel")) == 1, "and highlights it")
            c11 = cell_id(pa, tid, 2, 0)
            cr = part_rect(pa, c11)
            pa.mouse.click(cr["cx"], cr["cy"])
            check(pa.evaluate("VT.app.selectedParts()") == [c11], "a click on a cell selects the cell")
            rclick(pa, cr["cx"], cr["cy"])
            labels = menu_labels(pa)
            check(labels == ["編集", "セルの色", "内容をクリア", "線を引く…"], f"cell menu {labels}")
            choose(pa, "color", "color-1")
            check(pa.evaluate("id => VT.app.model.node(id).color", c11) == "#fff3b0", "the cell got the yellow color")
            wait_js(pb, "id => VT.app.model.node(id).color === '#fff3b0'", c11)
            rclick(pa, cr["cx"], cr["cy"])
            choose(pa, "clear")
            check(text(pa, c11) == "", "内容をクリア empties the cell")
            pa.keyboard.press("Control+z")
            check(text(pa, c11) == "apple", "Ctrl+Z puts the text back (one step)")
            ch = part_rect(pa, col_id(pa, tid, 2))
            rclick(pa, ch["cx"], ch["cy"])
            labels = menu_labels(pa)
            check(labels == ["左に挿入", "右に挿入", "列を削除", "幅を揃える", "線を引く…"], f"column menu {labels}")
            choose(pa, "equalize")
            w3 = widths(pa, tid)
            check(len(set(w3)) == 1 and w3[0] == 180, f"幅を揃える: all columns {w3}")
            pa.keyboard.press("Control+z")
            check(widths(pa, tid) == [110, 180, 110, 110], "Ctrl+Z undoes it in one step")
            shot(pa, "10_menus")

            step("a table in a group with the マインドマップ layout behaves as a box")
            bx = make_box(pa, 330, 700, "X")
            by = make_box(pa, 700, 720, "Y")
            for b in (bx, by):
                bb = box(pa, b)
                pa.mouse.move(bb["cx"], bb["cy"], steps=3)
                h = handle_pt(pa, b, "n")
                tr = part_rect(pa, tid)
                drag(pa, h["x"], h["y"], tr["x"] + 150, tr["y"] + 4, steps=14)  # onto the table's grip bar = the table itself
            es = [e for e in edge_list(pa) if e["b"] == tid]
            check(len(es) == 2, f"X and Y are linked to the table itself {es}")
            size0 = (tnode(pa, tid)["w"], tnode(pa, tid)["h"])
            marquee(pa, 150, 150, 880, 800)
            check(set(pa.evaluate("VT.app.selectedNodeIds()")) == {tid, bx, by}, "the marquee selects the table together with the two boxes")
            c = box(pa, bx)
            rclick(pa, c["cx"], c["cy"])
            choose(pa, "group")
            gs = groups(pa)
            check(len(gs) == 1 and parent(pa, tid) == gs[0] and parent(pa, bx) == gs[0], "the table and the boxes are in one group")
            g = gs[0]
            t = pa.evaluate("id => { const r = document.querySelector(`.group[data-node-id=\"${id}\"] .group-title-bg`).getBoundingClientRect(); return {x: r.x + 20, y: r.y + r.height / 2}; }", g)
            rclick(pa, t["x"], t["y"])
            choose(pa, "layout", "layout-radial")
            settle(pa, g, "radial")
            R = world(pa, [tid, bx, by])
            check(not overlaps(R), f"mind map: no overlaps with the table as a box {R}")
            check(pa.evaluate("t => VT.app.model.doc.nodes[t].layoutRole", tid) == "center", "the table (most lines) is the center")
            check((R[tid]["w"], R[tid]["h"]) == size0, f"the table keeps its size {size0}")
            wait_js(pb, "g => VT.app.model.doc.nodes[g] && VT.app.model.doc.nodes[g].layoutActive === 'radial'", g)
            settle(pb, g, "radial")
            check(world(pb, [tid, bx, by]) == R, "Bob gets the very same positions")
            p1 = edge_dom(pa, e1)
            check(on_rect_border(prect(pa, cellA), p1[-1]), "the line from Box1 still ends on its cell (moved with the table)")
            shot(pa, "11_group_mindmap")
            click_plus(pa, "c", 3)  # a new column: the group layout takes the new size
            check(tnode(pa, tid)["w"] > size0[0] and not overlaps(world(pa, [tid, bx, by])), "a bigger table re-lays out without overlaps")
            pa.keyboard.press("Control+z")
            check(tnode(pa, tid)["w"] == size0[0], "Ctrl+Z removes the column again")
            # whole-table resize (stage 7, s7_table_resize.py) inside a mind map: the layout takes the new size
            tr = part_rect(pa, tid)
            pa.mouse.click(tr["x"] + 150, tr["y"] + 12)
            hse = sel_rect(pa, '.tb-rzh[data-handle="se"]')
            check(hse is not None, "the table in the mind map shows its size handles")
            drag(pa, hse["cx"], hse["cy"], hse["cx"] + 60, hse["cy"] + 40)
            check(tnode(pa, tid)["w"] > size0[0] + 40 and not overlaps(world(pa, [tid, bx, by])), "resized inside the mind map: bigger, no overlaps")
            pa.keyboard.press("Control+z")
            check(tnode(pa, tid)["w"] == size0[0] and tnode(pa, tid)["h"] == size0[1], "Ctrl+Z restores the size")

            step("pasting tab-separated text (Excel / clipboard) makes a table; it wins over an accompanying picture")
            before_t = set(tables(pa))
            pa.mouse.move(300, 820, steps=3)
            pa.evaluate("""() => { const dt = new DataTransfer(); dt.setData('text/plain', 'a\\tb\\nc\\td');
                                    document.dispatchEvent(new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true})); }""")
            wait_js(pa, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'table').length === n", len(before_t) + 1)
            t2 = [t for t in tables(pa) if t not in before_t][0]
            check(texts(pa, t2) == [["a", "b"], ["c", "d"]], f"2x2 table with those cells {texts(pa, t2)}")
            r2 = tnode(pa, t2)
            check(abs(r2["x"] - 300) < 3 and abs(r2["y"] - 820) < 3, "placed at the mouse position")
            pa.evaluate("""() => { const dt = new DataTransfer(); dt.setData('text/plain', 'h1\\th2\\t"q\\t1"\\r\\nx\\t\\t3\\r\\n');
                                    dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'cells.png', {type: 'image/png'}));
                                    document.dispatchEvent(new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true})); }""")
            wait_js(pa, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'table').length === n", len(before_t) + 2)
            t3 = [t for t in tables(pa) if t not in before_t and t != t2][0]
            check(texts(pa, t3) == [["h1", "h2", "q\t1"], ["x", "", "3"]], f"quoted field and empty cell handled {texts(pa, t3)}")
            check(not pa.evaluate("Object.values(VT.app.model.doc.nodes).some(n => n.type === 'image')"), "the picture next to it was not pasted")
            wait_js(pb, "t => !!VT.app.model.node(t)", t2)
            check(texts(pb, t2) == [["a", "b"], ["c", "d"]], "Bob sees the pasted table")
            shot(pa, "12_pasted")
            pa.evaluate(r"navigator.clipboard.writeText('m1\tm2\nm3\tm4')")
            rclick(pa, 1000, 700)
            choose(pa, "paste")
            wait_js(pa, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'table').length === n", len(before_t) + 3)
            t4 = [t for t in tables(pa) if t not in before_t and t not in (t2, t3)][0]
            check(texts(pa, t4) == [["m1", "m2"], ["m3", "m4"]], f"the menu item 貼り付け also makes a table from tab-separated text {texts(pa, t4)}")
            pa.keyboard.press("Control+z")
            check(t4 not in tables(pa), "Ctrl+Z removes it")

            step("a table is a node: Shift+click it with a box and drag -> both move; Delete takes the table and its lines, Ctrl+Z brings them back")
            g3 = part_rect(pa, t3)
            drag(pa, g3["cx"], g3["cy"], g3["cx"] + 480, g3["cy"] - 10)
            check(abs(tnode(pa, t3)["x"] - r2["x"] - 480) < 4, "the pasted table was dragged away by its grip")
            click_empty(pa)
            g2 = part_rect(pa, t2)
            pa.mouse.click(g2["cx"], g2["cy"])
            bx2 = box(pa, b2)
            pa.keyboard.down("Shift")
            pa.mouse.click(bx2["cx"], bx2["cy"])
            pa.keyboard.up("Shift")
            check(set(pa.evaluate("VT.app.selectedNodeIds()")) == {t2, b2}, "Shift+click adds the box to the selected table")
            p_t2, p_b2 = tnode(pa, t2), world(pa, [b2])[b2]
            g2 = part_rect(pa, t2)
            drag(pa, g2["cx"], g2["cy"], g2["cx"] + 30, g2["cy"] + 40)
            n_t2, n_b2 = tnode(pa, t2), world(pa, [b2])[b2]
            dt = (n_t2["x"] - p_t2["x"], n_t2["y"] - p_t2["y"])
            db = (n_b2["x"] - p_b2["x"], n_b2["y"] - p_b2["y"])
            check(abs(dt[0] - db[0]) < 1.5 and abs(dt[1] - db[1]) < 1.5 and abs(dt[0] - 30) < 8 and abs(dt[1] - 40) < 8,
                  f"the table and the box moved together by the same amount (table {dt}, box {db})")
            click_empty(pa)
            c30 = cell_id(pa, t3, 0, 0)
            bb = box(pa, b1)
            pa.mouse.move(bb["cx"], bb["cy"], steps=3)
            h = handle_pt(pa, b1, "e")
            cr = part_rect(pa, c30)
            n_edges = len(edge_list(pa))
            drag(pa, h["x"], h["y"], cr["cx"], cr["cy"], steps=14)
            check(len(edge_list(pa)) == n_edges + 1 and any(e["b"] == c30 for e in edge_list(pa)), "a line from Box1 to a cell of the pasted table")
            # cell <-> node sync (cellsync.js): both have a value, so the node's wins and the cell "h1" becomes "Box1"
            check(texts(pa, t3)[0][0] == "Box1", f"the connected cell took the box's value ({texts(pa, t3)[0][0]!r})")
            g3 = part_rect(pa, t3)
            pa.mouse.click(g3["cx"], g3["cy"])
            pa.keyboard.press("Delete")
            check(t3 not in tables(pa) and len(edge_list(pa)) == n_edges, "Delete removed the table and the line that ended on its cell")
            pa.keyboard.press("Control+z")
            check(t3 in tables(pa) and len(edge_list(pa)) == n_edges + 1 and texts(pa, t3)[0][0] == "Box1", "Ctrl+Z brought back the table, its texts and the line")
            colD = col_id(pa, tid, 3)
            chd = part_rect(pa, colD)
            pa.mouse.click(chd["cx"], chd["cy"])
            pa.keyboard.press("Delete")
            check(len(grid(pa, tid)[1]) == 3, "Delete on a selected column removes the column")
            pa.keyboard.press("Control+z")
            check(len(grid(pa, tid)[1]) == 4 and texts(pa, tid)[3][3] == "typing more", "Ctrl+Z restores the column with its texts")
            click_empty(pa)

            step("Bob sees the lock while Alice edits a cell; he cannot edit it, and cannot delete its row")
            cL = cell_id(pa, tid, 3, 3)  # "typing more"
            rl = part_rect(pa, cL)
            pa.mouse.dblclick(rl["cx"], rl["cy"])
            wait_editor(pa)
            wait_js(pb, "id => !!VT.app.ui.locks[id]", cL)
            # ui.locks is set on the awareness event but the name tag is drawn on the next render frame: wait for the tag itself
            wait_js(pb, "() => Array.from(document.querySelectorAll('.lock-tag .lock-label')).some(e => e.textContent.includes('Alice') && e.textContent.includes('編集中'))", timeout=15000)
            tag = pb.evaluate("() => Array.from(document.querySelectorAll('.lock-tag .lock-label')).map(e => e.textContent)")
            check(any("Alice" in t and "編集中" in t for t in tag), f"Bob sees the holder's name tag {tag}")
            lo = pb.evaluate("id => { const r = VT.app.model.node(id); const c = VT.app.camera; return {x: r.x * c.k + c.x, y: r.y * c.k + c.y, w: r.w * c.k, h: r.h * c.k}; }", cL)
            lr = pb.evaluate("() => { const r = document.querySelector('.lock-outline').getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height}; }")
            check(abs(lr["x"] - lo["x"]) < 6 and abs(lr["y"] - lo["y"]) < 6 and abs(lr["w"] - lo["w"]) < 8, "the colored outline sits exactly on that cell")
            shot(pb, "13_lock_bob")
            br = part_rect(pb, cL)
            pb.evaluate("() => { document.getElementById('toast').textContent = ''; }")
            pb.mouse.dblclick(br["cx"], br["cy"])
            wait_js(pb, "() => document.getElementById('toast').textContent.includes('Alice')", timeout=30000)
            check(pb.evaluate("VT.app.editor.nodeId") is None, "Bob cannot start editing the cell Alice holds")
            check("Alice" in pb.evaluate("document.getElementById('toast').textContent"), "he gets a toast naming Alice")
            rowL = row_id(pb, tid, 3)
            rh = part_rect(pb, rowL)
            pb.mouse.click(rh["cx"], rh["cy"])
            pb.evaluate("() => { document.getElementById('toast').textContent = ''; }")
            pb.keyboard.press("Delete")
            wait_js(pb, "() => document.getElementById('toast').textContent.includes('編集中')", timeout=30000)
            check(len(grid(pb, tid)[0]) == 4, "the row with the cell being edited is NOT deleted")
            check("編集中" in pb.evaluate("document.getElementById('toast').textContent"), "Bob is told why (toast)")
            rclick(pb, rh["cx"], rh["cy"])
            check(pb.evaluate("document.querySelector('.ctx-item[data-key=\"delete\"]').classList.contains('disabled')"), "the menu item 行を削除 is greyed")
            pb.keyboard.press("Escape")
            pa.keyboard.press("Escape")
            wait_js(pb, "id => !VT.app.ui.locks[id]", cL)

            step("restart the host: tables, texts, lines, group layout and colors are still there")
            snap = pa.evaluate("""() => { const N = VT.app.model.doc.nodes, r = {};
                for (const id in N) if (N[id].type === 'table') r[id] = {x: N[id].sx, y: N[id].sy, w: N[id].w, h: N[id].h, header: !!N[id].header, g: N[id]._g, parent: N[id].parent};
                return r; }""")
            snap_texts = {t: texts(pa, t) for t in snap}
            snap_edges = sorted(edge_list(pa), key=lambda e: e["id"])
            snap_color = pa.evaluate("id => VT.app.model.node(id).color", c11)
            layout = pa.evaluate("g => VT.app.model.doc.nodes[g].layout", g)
            want = page_state(pa)
            ca.close()
            cb.close()
            wait_page_saved(host, want)  # the host has written it (a kill does not save)
            host.stop()
            host.start()
            cc = browser.new_context(viewport=VIEW)
            pc = cc.new_page()
            watch_errors(pc, "Carol")
            join(pc, url, "Carol")
            wait_js(pc, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'table').length === n", len(snap))
            settle(pc, g, "radial")
            again = pc.evaluate("""() => { const N = VT.app.model.doc.nodes, r = {};
                for (const id in N) if (N[id].type === 'table') r[id] = {x: N[id].sx, y: N[id].sy, w: N[id].w, h: N[id].h, header: !!N[id].header, g: N[id]._g, parent: N[id].parent};
                return r; }""")
            check(again == snap, "the tables (structure, size, header, parent) are the same after the restart")
            check({t: texts(pc, t) for t in again} == snap_texts, "all cell texts are the same")
            check(sorted(edge_list(pc), key=lambda e: e["id"]) == snap_edges, "all lines (incl. the ones on cells / rows / the table) are the same")
            check(pc.evaluate("id => VT.app.model.node(id).color", c11) == snap_color == "#fff3b0", "cell color kept")
            check(pc.evaluate("g => VT.app.model.doc.nodes[g].layout", g) == layout, "group layout kept")
            check(pc.evaluate("document.querySelectorAll('.tb-cell').length") == sum(len(v["g"]["rows"]) * len(v["g"]["cols"]) for v in again.values()), "every cell is drawn")
            shot(pc, "14_after_restart")

            print("ALL OK")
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
