"""E2E for milestone slice S1 + C1 (web/js/styleops.js, contextmenu.js): Alice and Bob on one sheet, real mouse and keys.

  1. style bar: select a box -> the bar appears (top right); background / line / text colour = 2 clicks (bar button + colour cell)
  2. 書式コピー / 貼り付け (Ctrl+Shift+C / V): the whole look of a box onto several boxes in ONE Ctrl+Z step; box <-> line shares
     colour / kind of line only
  3. named styles: save (name dialog), shared with Bob through the sheet, apply to one / several boxes and to a line, built-in looks,
     delete; one apply = one Ctrl+Z
  4. colour book: recent / sheet / standard cells in every colour menu; "その他の色…" is still there
  5. 複製: Ctrl+Shift+Enter and the right-click item; a frame with everything inside + the line between, offset, independent contents,
     selected after, ONE Ctrl+Z; several boxes keep their relative positions
  6. submenu position regression: near the bottom / right of a narrow window 枠線▶線種▶破線 is reachable with a real click and the
     submenus do not lie over their parent menu
  7. everything survives a reload; operation counts of the old and the new way (lib_ops.Ops)

Run: .venv\\Scripts\\python tests/e2e/s6_style.py
"""
import json
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join, reload
from lib_ops import Ops
from stage1_smoke import OUT, check, edges, step, wait_editor
from stage3_groups import box, click_empty, errors, node_id, wait_js, watch_errors
from stage4_layouts import connect
from ux_menu_groups import choose, item, rclick

SHEET = "s6style"
VIEW = {"width": 1600, "height": 1000}


def nattr(p, nid, k):
    return p.evaluate("([id, k]) => { const n = VT.app.model.node(id); return n[k] === undefined ? null : n[k]; }", [nid, k])


def cattr(p, nid, k):
    return p.evaluate("([id, k]) => { const c = VT.app.model.doc.contents[VT.app.model.node(id).contentId]; return c[k] === undefined ? null : c[k]; }", [nid, k])


def eattr(p, eid, k):
    return p.evaluate("([id, k]) => { const e = VT.app.model.edge(id); return e[k] === undefined ? null : e[k]; }", [eid, k])


def counts(p):
    return p.evaluate("() => [Object.keys(VT.app.model.doc.nodes).length, Object.keys(VT.app.model.doc.edges).length]")


def sel_ids(p):
    return sorted(p.evaluate("() => VT.app.selectedNodeIds()"))


def styles(p):
    return p.evaluate("() => VT.app.ydoc.getMap('styles').toJSON()")


def bar_visible(p):
    return p.evaluate("() => { const b = document.getElementById('style-bar'); return !!b && b.style.display !== 'none'; }")


def bar_click(o, key):
    """Click a bar button (one counted operation)."""
    r = o.page.evaluate("k => { const r = document.querySelector(`#style-bar [data-key=\"${k}\"]`).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }", key)
    o.click(r[0], r[1])


def cell_click(o, key):
    """Click a cell / item of the open menu (one counted operation)."""
    r = o.page.evaluate("k => { const r = document.querySelector(`.ctx-root .ctx-item[data-key=\"${k}\"]`).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }", key)
    o.click(r[0], r[1])


def select(p, *ids):
    for i, nid in enumerate(ids):
        b = box(p, nid)
        if i:
            p.keyboard.down("Shift")
        p.mouse.click(b["cx"], b["cy"])
        if i:
            p.keyboard.up("Shift")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s6style-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca, cb = browser.new_context(viewport=VIEW), browser.new_context(viewport=VIEW)
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, url, "Alice")
            join(pb, url, "Bob")

            step("setup: four boxes A B C D, a line A -> B")
            from stage3_groups import make_box
            A = make_box(pa, 300, 250, "A")
            click_empty(pa)
            B = make_box(pa, 300, 450, "B")
            click_empty(pa)
            C = make_box(pa, 700, 250, "C")
            click_empty(pa)
            D = make_box(pa, 700, 450, "D")
            click_empty(pa)
            connect(pa, A, B)
            wait_js(pb, "() => Object.keys(VT.app.model.doc.edges).length === 1 && Object.keys(VT.app.model.doc.nodes).length === 4")
            E = pa.evaluate("() => Object.keys(VT.app.model.doc.edges)[0]")
            click_empty(pa)
            check(not bar_visible(pa), "nothing selected: no style bar")

            # ---------------------------------------------------------------- 1. style bar
            step("1. style bar: select A -> bar; 背景 = 2 clicks (bar button + colour cell)")
            o = Ops(pa)
            b = box(pa, A)
            o.click(b["cx"], b["cy"])
            check(bar_visible(pa), "selecting a box shows the style bar")
            bar_click(o, "sb-bg")
            pa.wait_for_selector(".ctx-menu", state="visible")
            check(pa.locator('.ctx-item[data-key="sbbg-7"]').count() == 1, "the colour menu opens with the standard palette cells")
            cell_click(o, "sbbg-7")
            wait_js(pb, "id => VT.app.model.node(id).bg === '#30a46c'", A)
            check(o.n == 3, f"select + bar button + colour cell = {o.n} operations for a background colour (old way: 5 after the select)")
            check(nattr(pa, A, "bg") == "#30a46c", "A's background is the green of the cell (Bob sees it too)")
            bar_click(o, "sb-line"); cell_click(o, "sbline-9")
            bar_click(o, "sb-dashed")
            bar_click(o, "sb-text"); cell_click(o, "sbtext-4")
            rclick(pa, b["cx"], b["cy"]); choose(pa, "font", "deco-bold")
            wait_js(pb, "id => VT.app.model.doc.contents[VT.app.model.node(id).contentId].bold === true", A)
            check(nattr(pa, A, "bcolor") == "#2b7de9" and nattr(pa, A, "bstyle") == "dashed", "line colour blue + dashed from the bar")
            check(cattr(pa, A, "tcolor") == "#e5484d" and cattr(pa, A, "bold") is True, "text colour red from the bar, bold from the menu")
            pa.screenshot(path=str(OUT / "s6style_bar.png"))
            # a multi-selection: the bar changes all of them in one go
            select(pa, C, D)
            bar_click(o, "sb-bg"); cell_click(o, "sbbg-10")
            wait_js(pb, "ids => ids.every(i => VT.app.model.node(i).bg === '#8e4ec6')", [C, D])
            pa.keyboard.press("Control+z")
            wait_js(pb, "ids => ids.every(i => VT.app.model.node(i).bg === undefined)", [C, D])
            check(nattr(pa, C, "bg") is None and nattr(pa, D, "bg") is None, "the bar's change of two boxes is ONE Ctrl+Z")
            click_empty(pa)

            # ---------------------------------------------------------------- 2. format copy / paste
            step("2. 書式コピー / 貼り付け: A -> B and C in one step")
            select(pa, A)
            pa.keyboard.press("Control+Shift+C")
            select(pa, B, C)
            pa.keyboard.press("Control+Shift+V")
            wait_js(pb, "ids => ids.every(i => VT.app.model.node(i).bg === '#30a46c')", [B, C])
            for nid in (B, C):
                check(nattr(pa, nid, "bg") == "#30a46c" and nattr(pa, nid, "bcolor") == "#2b7de9" and nattr(pa, nid, "bstyle") == "dashed", f"{nid}: background, frame colour and dash copied")
                check(cattr(pa, nid, "tcolor") == "#e5484d" and cattr(pa, nid, "bold") is True, f"{nid}: text colour and bold copied")
            check(nattr(pa, D, "bg") is None, "D (not selected) is untouched")
            pa.keyboard.press("Control+z")
            wait_js(pb, "ids => ids.every(i => VT.app.model.node(i).bg === undefined)", [B, C])
            check(all(nattr(pa, i, k) is None for i in (B, C) for k in ("bg", "bcolor", "bstyle")) and all(cattr(pa, i, "tcolor") is None for i in (B, C)),
                  "ONE Ctrl+Z undoes the paste on both boxes (frame and text)")
            pa.keyboard.press("Control+y")
            wait_js(pb, "ids => ids.every(i => VT.app.model.node(i).bg === '#30a46c')", [B, C])
            check(True, "Ctrl+Y redoes it")
            # right-click menu items
            rclick(pa, box(pa, D)["cx"], box(pa, D)["cy"])
            check(item(pa, "copyfmt").count() == 1 and item(pa, "pastefmt").count() == 1, "the box menu has 書式をコピー / 書式を貼り付け")
            choose(pa, "pastefmt")
            wait_js(pb, "id => VT.app.model.node(id).bg === '#30a46c'", D)
            check(nattr(pa, D, "bcolor") == "#2b7de9", "right-click 書式を貼り付け on D works too")
            pa.keyboard.press("Control+z")
            click_empty(pa)
            # box -> line: only what both have
            ex = edges(pa)[0]
            pa.mouse.click(ex["mx"], ex["my"])
            check(pa.evaluate("() => VT.app.sel.edgeIds().length") == 1, "the line is selected")
            pa.keyboard.press("Control+Shift+V")
            wait_js(pb, "id => VT.app.model.edge(id).color === '#2b7de9'", E)
            check(eattr(pa, E, "color") == "#2b7de9" and eattr(pa, E, "style") == "dashed", "box -> line: colour and dash only")
            # line -> box
            pa.keyboard.press("Control+Shift+C")
            select(pa, D)
            pa.keyboard.press("Control+Shift+V")
            time.sleep(0.2)
            check(nattr(pa, D, "bcolor") == "#2b7de9" and nattr(pa, D, "bstyle") == "dashed", "line -> box: frame colour and dash")
            check(nattr(pa, D, "bg") is None and cattr(pa, D, "tcolor") is None, "... nothing else changed (no background, no text colour)")
            pa.keyboard.press("Control+z")
            click_empty(pa)

            # ---------------------------------------------------------------- 3. named styles
            step("3. named styles: save, share, apply")
            select(pa, A)
            rclick(pa, box(pa, A)["cx"], box(pa, A)["cy"])
            choose(pa, "savestyle")
            pa.wait_for_selector("#style-name-input", state="visible")
            pa.fill("#style-name-input", "レビュー中")
            pa.keyboard.press("Enter")
            wait_js(pb, "() => Object.values(VT.app.ydoc.getMap('styles').toJSON()).some(s => s.name === 'レビュー中')")
            st = [s for s in styles(pb).values() if s["name"] == "レビュー中"][0]
            check(st["kind"] == "node" and st["a"]["bg"] == "#30a46c" and st["a"]["bcolor"] == "#2b7de9" and st["a"]["bold"] is True, f"Bob has the style {st['id']} with A's look")
            sid = st["id"]
            # Bob applies it to D
            bd = box(pb, D)
            rclick(pb, bd["cx"], bd["cy"])
            pb.locator('.ctx-item[data-key="applystyle"]').first.hover()
            check(item(pb, f"preset-{sid}").count() == 1 and item(pb, "preset-std-done").count() == 1, "スタイルを適用▶ lists the sheet's style and the built-in ones")
            item(pb, f"preset-{sid}").click()
            wait_js(pa, "id => VT.app.model.node(id).bg === '#30a46c'", D)
            check(nattr(pa, D, "bcolor") == "#2b7de9" and cattr(pa, D, "bold") is True, "Alice sees D with the style Bob applied")
            click_empty(pb)
            # a built-in to two boxes at once
            click_empty(pa)
            select(pa, C, D)
            rclick(pa, box(pa, D)["cx"], box(pa, D)["cy"])
            choose(pa, "applystyle", "preset-std-done")
            wait_js(pb, "ids => ids.every(i => VT.app.model.node(i).bg === '#e3f2e1')", [C, D])
            check(nattr(pa, C, "bcolor") == "#2e7d32" and nattr(pa, D, "bcolor") == "#2e7d32" and nattr(pa, D, "bstyle") is None, "built-in 完了（緑）on two boxes in one operation (resets the dash)")
            pa.keyboard.press("Control+z")
            wait_js(pb, "id => VT.app.model.node(id).bg === '#30a46c'", D)
            check(nattr(pa, C, "bg") == "#30a46c" and nattr(pa, D, "bg") == "#30a46c", "ONE Ctrl+Z undoes the style on both boxes (back to the pasted green)")
            click_empty(pa)
            # a style for the line
            ex = edges(pa)[0]
            pa.mouse.click(ex["mx"], ex["my"])
            rclick(pa, ex["mx"], ex["my"])
            choose(pa, "applystyle", "preset-std-e-warn")
            wait_js(pb, "id => VT.app.model.edge(id).color === '#c62828'", E)
            check(eattr(pa, E, "width") == 4 and eattr(pa, E, "style") is None, "a line style: red, width 4, dash reset")
            click_empty(pa)
            n_styles = len(styles(pa))

            # ---------------------------------------------------------------- 4. colour book
            step("4. colour book: recent / sheet / standard cells; その他の色… is kept")
            rec = pa.evaluate("() => JSON.parse(localStorage.getItem('vthink.recentColors.v1') || '[]')")
            check(len(rec) >= 2, f"colours used so far are remembered as recent: {rec[:3]}")
            pa.evaluate("() => localStorage.removeItem('vthink.recentColors.v1')")
            rclick(pa, box(pa, B)["cx"], box(pa, B)["cy"])
            item(pa, "bg").hover()
            check(pa.locator('.ctx-item[data-key^="bg-r"]').count() == 0, "no recent colours: no recent row")
            sheet = pa.evaluate("() => VT.app.styleops.sheetColors()")
            check(len(sheet) >= 3 and pa.locator('.ctx-item[data-key^="bg-s"]').count() == min(14, len(sheet)), f"sheet colours row: {len(sheet)} colours already used in this sheet {sheet[:3]}")
            check(pa.locator('.ctx-item[data-key^="bg-"]:not([data-key="bg-custom"]):not([data-key="bg-0"]):not([data-key="bg-transparent"]):not([data-key^="bg-r"]):not([data-key^="bg-s"])').count() == 11, "11 standard palette cells")
            check(item(pa, "bg-custom").inner_text().strip().endswith("その他の色…"), "その他の色… (the OS dialog) is still there")
            pa.screenshot(path=str(OUT / "s6style_colorbook.png"))
            pa.locator('.ctx-item[data-key="bg-s0"]').first.click()
            wait_js(pb, "([id, c]) => VT.app.model.node(id).bg === c", [B, sheet[0]])
            check(nattr(pa, B, "bg") == sheet[0], f"one click on the first sheet colour {sheet[0]} sets it (no OS dialog)")
            click_empty(pa)
            rclick(pa, box(pa, B)["cx"], box(pa, B)["cy"])
            item(pa, "bg").hover()
            check(pa.locator('.ctx-item[data-key^="bg-r"]').count() == 1 and pa.locator('.ctx-item[data-key="bg-r0"]').first.get_attribute("title") == sheet[0], "the colour just used is now the first recent colour")
            pa.keyboard.press("Escape")
            click_empty(pa)

            # ---------------------------------------------------------------- 5. duplicate
            step("5. 複製: a frame with its boxes and the line between them")
            # B is below A: marquee both into a frame
            from stage3_groups import drag
            click_empty(pa)
            drag(pa, 200, 190, 450, 520, steps=10)
            pa.keyboard.press("Control+g")
            gid = pa.evaluate("() => VT.app.selectedNodeIds()[0]")
            check(pa.evaluate("id => VT.app.model.node(id).type", gid) == "group", "Ctrl+G made a frame around A and B")
            n0, e0 = counts(pa)
            ids0 = set(pa.evaluate("() => Object.keys(VT.app.model.doc.nodes)"))
            posA = pa.evaluate("id => { const n = VT.app.model.node(id); return [n.x, n.y]; }", A)
            pa.keyboard.press("Control+Shift+Enter")
            wait_js(pb, "n => Object.keys(VT.app.model.doc.nodes).length === n", n0 + 3)
            n1, e1 = counts(pa)
            check((n1 - n0, e1 - e0) == (3, 1), f"frame + 2 boxes + 1 line copied: nodes {n0}->{n1}, lines {e0}->{e1}")
            new = [i for i in pa.evaluate("() => Object.keys(VT.app.model.doc.nodes)") if i not in ids0]
            newg = [i for i in new if pa.evaluate("id => VT.app.model.node(id).type", i) == "group"][0]
            check(sel_ids(pa) == [newg], "the copy of the frame is the selection (pressing again cascades)")
            newA = [i for i in new if pa.evaluate("id => VT.app.model.textOf(id)", i) == "A"][0]
            posA2 = pa.evaluate("id => { const n = VT.app.model.node(id); return [n.x, n.y]; }", newA)
            check(abs(posA2[0] - posA[0] - 24) < 0.5 and abs(posA2[1] - posA[1] - 24) < 0.5, f"the copy is shifted by (24, 24): {posA} -> {posA2}")
            check(pa.evaluate("([a, b]) => VT.app.model.node(a).contentId !== VT.app.model.node(b).contentId", [A, newA]), "contents are independent (a copy, not an avatar)")
            check(nattr(pa, newA, "bg") == nattr(pa, A, "bg") and cattr(pa, newA, "bold") is True, "the look is copied too")
            pa.screenshot(path=str(OUT / "s6style_duplicate.png"))
            pa.keyboard.press("Control+z")
            wait_js(pb, "n => Object.keys(VT.app.model.doc.nodes).length === n", n0)
            check(counts(pa) == [n0, e0], "ONE Ctrl+Z removes the whole copy")
            pa.keyboard.press("Control+y")
            wait_js(pb, "n => Object.keys(VT.app.model.doc.nodes).length === n", n0 + 3)
            pa.keyboard.press("Control+z")
            click_empty(pa)
            # several boxes through the right-click item keep their relative positions
            select(pa, C, D)
            before = pa.evaluate("([c, d]) => { const N = VT.app.model.doc.nodes; return [N[d].x - N[c].x, N[d].y - N[c].y]; }", [C, D])
            ids1 = set(pa.evaluate("() => Object.keys(VT.app.model.doc.nodes)"))
            rclick(pa, box(pa, D)["cx"], box(pa, D)["cy"])
            choose(pa, "duplicate")
            wait_js(pb, "n => Object.keys(VT.app.model.doc.nodes).length === n", len(ids1) + 2)
            cd = sel_ids(pa)
            check(len(cd) == 2 and not set(cd) & ids1, "the two copies are selected")
            after = pa.evaluate("([a, b]) => { const N = VT.app.model.doc.nodes; return [N[b].x - N[a].x, N[b].y - N[a].y]; }", [c for c in cd if pa.evaluate("id => VT.app.model.textOf(id)", c) == "C"] + [c for c in cd if pa.evaluate("id => VT.app.model.textOf(id)", c) == "D"])
            check(abs(after[0] - before[0]) < 0.5 and abs(after[1] - before[1]) < 0.5, "relative position of the copies is kept")
            pa.keyboard.press("Control+z")
            click_empty(pa)
            # a frame with a live layout: the copy's layout names the COPIED centre box, not the original's
            P1 = make_box(pa, 1100, 200, "P1"); click_empty(pa)
            P2 = make_box(pa, 1100, 330, "P2"); click_empty(pa)
            drag(pa, 1000, 150, 1250, 400, steps=10)
            pa.keyboard.press("Control+g")
            pg = pa.evaluate("() => VT.app.selectedNodeIds()[0]")
            pa.click('#layout-bar button[data-layout="radial"]')
            wait_js(pa, "g => VT.app.model.node(g).layout && VT.app.model.node(g).layout.active === 'radial'", pg)
            idsp = set(pa.evaluate("() => Object.keys(VT.app.model.doc.nodes)"))
            click_empty(pa)
            pa.mouse.click(box(pa, pg)["x"] + 2, box(pa, pg)["y"] + 2)  # the frame's outline corner = select the frame
            if pa.evaluate("() => VT.app.selectedNodeIds().join()") != pg:
                tp = pa.evaluate("id => { const r = document.querySelector(`.group[data-node-id=\"${id}\"] .group-title-bg`).getBoundingClientRect(); return [r.x + 8, r.y + r.height / 2]; }", pg)
                pa.mouse.click(tp[0], tp[1])
            pa.keyboard.press("Control+Shift+Enter")
            newp = [i for i in pa.evaluate("() => Object.keys(VT.app.model.doc.nodes)") if i not in idsp]
            ng = [i for i in newp if pa.evaluate("id => VT.app.model.node(id).type", i) == "group"][0]
            cen = pa.evaluate("g => VT.app.model.node(g).layout.radial.centerNodeId", ng)
            check(cen in newp and cen not in (P1, P2), f"the copied mind-map frame's centre {cen} is one of the copied boxes")
            pa.keyboard.press("Control+z")
            click_empty(pa)

            # ---------------------------------------------------------------- 6. submenu position
            step("6. submenu position near the bottom / right edge of the window")
            for vw, vh, px, py in ((1200, 700, 1100, 660), (1600, 1000, 800, 975), (1000, 600, 960, 570)):
                cc = browser.new_context(viewport={"width": vw, "height": vh})
                pc = cc.new_page()
                watch_errors(pc, "Carol")
                join(pc, host.sheet_url(f"sub{vw}"), "Carol")
                pc.mouse.dblclick(px, py)
                wait_editor(pc)
                pc.keyboard.type("X")
                pc.keyboard.press("Enter")
                click_empty(pc)
                nid = pc.evaluate("() => Object.keys(VT.app.model.doc.nodes)[0]")
                bx = box(pc, nid)
                pc.mouse.click(bx["cx"], bx["cy"], button="right")
                pc.wait_for_selector(".ctx-menu", state="visible")
                pc.locator('.ctx-item[data-key="border"]').first.hover()
                pc.locator('.ctx-item[data-key="border-style"]').first.hover()
                rects = pc.evaluate("() => Array.from(document.querySelectorAll('.ctx-menu')).filter(m => m.style.display !== 'none').map(m => { const r = m.getBoundingClientRect(); return {d: +m.dataset.depth, x: r.x, y: r.y, r: r.right, b: r.bottom}; })")
                inside = all(q["x"] >= 0 and q["y"] >= 0 and q["r"] <= vw and q["b"] <= vh for q in rects)
                lap = [(p["d"], q["d"]) for p in rects for q in rects if p["d"] < q["d"] and p["x"] < q["r"] - 3 and q["x"] < p["r"] - 3 and p["y"] < q["b"] and q["y"] < p["b"]]
                check(len(rects) == 3 and inside, f"{vw}x{vh} at ({px},{py}): three panels, all inside the window")
                check(not lap, f"{vw}x{vh}: no submenu lies over its parent / grandparent panel {lap}")
                pc.locator('.ctx-item[data-key="bstyle-dashed"]').first.click(timeout=2500)  # a real click must hit it (was: 削除 intercepted, 30 s timeout)
                wait_js(pc, "id => VT.app.model.node(id).bstyle === 'dashed'", nid)
                check(True, f"{vw}x{vh}: 枠線▶線種▶破線 clicked and applied")
                cc.close()

            # ---------------------------------------------------------------- 7. counts of operations, old way vs new way
            step("7. operation counts (real mouse, lib_ops.Ops): the same look on a fresh box, old way vs new way")
            Z = make_box(pa, 1000, 650, "Z")
            click_empty(pa)
            zb = box(pa, Z)
            o1 = Ops(pa)
            o1.click(zb["cx"], zb["cy"])
            o1.rclick(zb["cx"], zb["cy"]); o1.menu("bg", "bg-custom"); o1.pick_color("#12a594")
            o1.rclick(zb["cx"], zb["cy"]); o1.menu("border", "border-color", "bcolor-custom"); o1.pick_color("#8e4ec6")
            o1.rclick(zb["cx"], zb["cy"]); o1.menu("border", "border-style", "bstyle-dashed")
            old = o1.n
            click_empty(pa)
            Y = make_box(pa, 1000, 780, "Y")
            click_empty(pa)
            yb = box(pa, Y)
            o2 = Ops(pa)
            o2.click(yb["cx"], yb["cy"])
            bar_click(o2, "sb-style")
            pa.wait_for_selector(".ctx-menu", state="visible")
            cell_click(o2, "preset-std-done")
            new_n = o2.n
            check(pa.evaluate("id => VT.app.model.node(id).bg", Y) == "#e3f2e1", "the preset set the look")
            click_empty(pa)
            o3 = Ops(pa)
            o3.click(yb["cx"], yb["cy"])
            bar_click(o3, "sb-bg"); cell_click(o3, "sbbg-7")
            bar_click(o3, "sb-line"); cell_click(o3, "sbline-10")
            bar_click(o3, "sb-dashed")
            bar_n = o3.n
            check(new_n < bar_n < old, f"background + frame colour + dash on one box: old way {old} operations, style bar {bar_n}, a named style {new_n} (each includes the select)")
            print(f"  OPS old={old} bar={bar_n} preset={new_n}", flush=True)
            click_empty(pa)

            # ---------------------------------------------------------------- 8. delete a style, reload
            step("8. delete a style; everything survives a reload")
            rclick(pa, box(pa, A)["cx"], box(pa, A)["cy"])
            choose(pa, "applystyle", "preset-delete", f"preset-del-{sid}")
            wait_js(pb, "id => !VT.app.ydoc.getMap('styles').toJSON()[id]", sid)
            check(len(styles(pa)) == n_styles - 1, "the style is deleted for everybody")
            click_empty(pa)
            # keep one user style across the reload
            select(pa, A)
            rclick(pa, box(pa, A)["cx"], box(pa, A)["cy"])
            choose(pa, "savestyle")
            pa.wait_for_selector("#style-name-input", state="visible")
            pa.fill("#style-name-input", "残す")
            pa.keyboard.press("Enter")
            wait_js(pb, "() => Object.values(VT.app.ydoc.getMap('styles').toJSON()).some(s => s.name === '残す')")
            snap = {i: (nattr(pa, i, "bg"), nattr(pa, i, "bcolor"), nattr(pa, i, "bstyle"), cattr(pa, i, "tcolor"), cattr(pa, i, "bold")) for i in (A, B, C, D)}
            reload(pa)
            reload(pb)
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                now = {i: (nattr(p, i, "bg"), nattr(p, i, "bcolor"), nattr(p, i, "bstyle"), cattr(p, i, "tcolor"), cattr(p, i, "bold")) for i in (A, B, C, D)}
                check(now == snap, f"{who}: the looks survive the reload")
                check(any(s["name"] == "残す" for s in styles(p).values()), f"{who}: the saved style survives the reload")
            check(not errors, f"no page errors {errors[:3]}")
            print("\nALL STEPS PASSED")
            return 0
        except Exception:
            try:
                pa.screenshot(path=str(OUT / "s6style_fail.png"))
            except Exception:
                pass
            print("page errors:", json.dumps(errors[:8], ensure_ascii=False))
            raise
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(run())
