"""UX E2E: right-click menus, groups as real nodes, 自由 keeps the arrangement. Alice and Bob.

Alice selects boxes -> right-click -> グループにする; right-click the group -> レイアウト ->
マインドマップ, then レイアウト -> 自由: every box stays exactly where the mind map put it, and a
box can be dragged freely from there; Ctrl+Z brings the mind map back. A line is pulled from the
group's own outline handle to a box outside it (follows when the group moves, carries a label);
a line from an inner box to its own group is drawn sanely; the group is marquee-selected with a
box and they move together; Delete on the group + Ctrl+Z; align / distribute on 3 boxes; a
right-drag still pans and a right-click without movement opens the menu (screenshots in
tests/e2e/out/ux_*.png); Esc / click outside close the menu; items the other person holds are
greyed with the reason. Bob checks every result.

Run: .venv\\Scripts\\python tests/e2e/ux_menu_groups.py
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join
from stage1_smoke import OUT, check, edges, on_border, step, wait_editor
from stage1_smoke import drag as sdrag
from stage3_groups import box, click_empty, drag, errors, groups, make_box, parent, title_center, wait_js, watch_errors
from stage4_layouts import click_node, connect, kids_of, marquee, overlaps, same_rects, settle, stored, wait_same, world

SHEET = "uxmenu"
VIEW = {"width": 1600, "height": 1000}


def shot(page, name):
    p = OUT / f"ux_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def rclick(page, x, y):
    page.mouse.click(x, y, button="right")
    try:
        page.wait_for_selector(".ctx-menu", state="visible", timeout=4000)
    except Exception:
        page.keyboard.press("Escape")  # one retry: under a loaded machine the first right-click can land before the page settled
        page.wait_for_timeout(300)
        page.mouse.click(x, y, button="right")
        try:
            page.wait_for_selector(".ctx-menu", state="visible", timeout=4000)
            return
        except Exception:
            pass
        shot(page, "debug_rclick")
        raise AssertionError(f"no menu after right-click at {x:.0f},{y:.0f}; errors {errors[:5]}")


def item(page, key):
    return page.locator(f'.ctx-item[data-key="{key}"]').first


def choose(page, *keys):
    """Click a menu item; the leading keys are submenu parents that are hovered open."""
    for k in keys[:-1]:
        item(page, k).hover()
    item(page, keys[-1]).click()
    time.sleep(0.05)


def menu_open(page):
    return page.locator(".ctx-root").count() > 0


def edge_ids(page):
    return page.evaluate("() => Object.keys(VT.app.model.doc.edges).sort()")


def edge_of(page, eid):
    return page.evaluate("id => JSON.parse(JSON.stringify(VT.app.model.doc.edges[id]))", eid)


def dom_edge(page, eid):
    return [e for e in edges(page) if e["id"] == eid][0]


def nodes_exist(page, ids):
    return page.evaluate("ids => ids.every(i => !!VT.app.model.doc.nodes[i])", ids)


def has_core(labels, core):
    """The menus grow with every feature: the core items must appear in this order, extras may sit in between."""
    it = iter(labels)
    return all(c in it for c in core)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-ux-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport=VIEW)
            cb = browser.new_context(viewport=VIEW)
            ca.grant_permissions(["clipboard-read", "clipboard-write"])
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, url, "Alice")
            join(pb, url, "Bob")

            step("Alice draws 4 boxes with 4 lines, selects all four (marquee) and right-clicks -> グループにする")
            spots = {"Hub": (300, 330), "A": (520, 210), "B": (260, 560), "C": (540, 470)}
            ids = {n: make_box(pa, x, y, n) for n, (x, y) in spots.items()}
            for a, b in [("Hub", "A"), ("Hub", "B"), ("Hub", "C"), ("A", "C")]:
                connect(pa, ids[a], ids[b])
            kids = list(ids.values())
            free0 = world(pa, kids)
            marquee(pa, 160, 120, 760, 700)
            check(len(pa.evaluate("VT.app.selectedNodeIds()")) == 4, "4 boxes selected by the marquee")
            c = box(pa, ids["C"])
            rclick(pa, c["cx"], c["cy"])  # right-click part of the selection keeps the selection
            check(len(pa.evaluate("VT.app.selectedNodeIds()")) == 4, "right-click on a selected box keeps the 4-box selection")
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check(labels[:2] == ["グループにする", "化身を作る"] and "揃える" in labels and "等間隔" in labels and "削除" in labels, f"multi-selection menu {labels}")
            shot(pa, "menu_multi")
            choose(pa, "group")
            gs = groups(pa)
            check(len(gs) == 1, f"a group appeared {gs}")
            g = gs[0]
            check(all(parent(pa, i) == g for i in kids), "all 4 boxes are in it")
            check(same_rects(world(pa, kids), free0, 0.01), "grouping did not move anything")
            wait_js(pb, "id => !!document.querySelector(`.group[data-node-id=\"${id}\"]`)", g)
            check(pa.evaluate("g => VT.app.model.textOf(g)", g) == "no name", "the new group is titled 'no name'")

            step("right-click the group's title -> 名前を変更 -> 'Cluster'")
            t = title_center(pa, g)
            rclick(pa, t["x"], t["y"])
            check(pa.evaluate("VT.app.selectedNodeIds()") == [g], "right-click on an unselected group selects it first")
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check(labels[0] == "名前を変更" and "レイアウト" in labels and "グループを解く" in labels and "色" in labels and "線を引く…" in labels and "削除" in labels, f"group menu {labels}")
            choose(pa, "rename")
            wait_editor(pa)
            pa.keyboard.type("Cluster")
            pa.keyboard.press("Enter")
            check(pa.evaluate("g => VT.app.model.textOf(g)", g) == "Cluster", "renamed")

            step("right-click the group -> レイアウト -> マインドマップ")
            t = title_center(pa, g)
            rclick(pa, t["x"], t["y"])
            item(pa, "layout").hover()
            shot(pa, "menu_group_layout")
            choose(pa, "layout", "layout-radial")
            settle(pa, g, "radial")
            R = world(pa, kids)
            check(not overlaps(R), "mind map: no overlaps")
            check(pa.evaluate("Object.keys(VT.app.model.doc.nodes).filter(i => VT.app.model.doc.nodes[i].layoutRole)") == [ids["Hub"]], "the center is Hub (most lines)")
            wait_js(pb, "g => VT.app.model.doc.nodes[g].layoutActive === 'radial'", g)
            shot(pa, "radial")

            step("right-click the group -> レイアウト -> 自由: positions stay EXACTLY as the mind map (within 1 px)")
            t = title_center(pa, g)
            rclick(pa, t["x"], t["y"])
            item(pa, "layout").hover()
            checked = pa.evaluate("Array.from(document.querySelectorAll('.ctx-item .ctx-check')).filter(c => c.textContent === '✓').map(c => c.parentNode.getAttribute('data-key'))")
            checked = [c for c in checked if c.startswith("layout")]
            check(checked == ["layout-radial"], f"the menu marks the current layout {checked}")
            choose(pa, "layout", "layout-free")
            settle(pa, g, "free")
            F = world(pa, kids)
            check(same_rects(F, R, 1.0), "自由 kept the arrangement of the mind map")
            st = stored(pa, kids)
            check(all(abs(st[k]["x"] - R[k]["x"]) < 1 and abs(st[k]["y"] - R[k]["y"]) < 1 for k in kids), "the boxes' own x/y were set from the arrangement")
            check(pa.evaluate("document.querySelectorAll('#layout-bar button').length") == 5, "the toolbar has no 整列して自由に button any more")
            settle(pb, g, "free")
            check(wait_same(pb, kids, R, 1.0), "Bob sees the same positions")

            step("Ctrl+Z restores the mind map; Ctrl+Y goes to the kept arrangement again")
            pa.keyboard.press("Control+z")
            settle(pa, g, "radial")
            check(same_rects(world(pa, kids), R, 1.0), "Ctrl+Z: the radial state (and its positions)")
            check(pa.evaluate("g => VT.app.model.doc.nodes[g].layout.active", g) == "radial", "layout is マインドマップ again")
            pa.keyboard.press("Control+y")
            settle(pa, g, "free")
            check(same_rects(world(pa, kids), R, 1.0), "Ctrl+Y: free with the same arrangement")

            step("a box is now dragged freely from the mind-map arrangement")
            hb = box(pa, ids["Hub"])
            before = world(pa, [ids["Hub"]])[ids["Hub"]]
            drag(pa, hb["cx"], hb["cy"], hb["cx"] + 50, hb["cy"] + 35, steps=10)
            after = world(pa, [ids["Hub"]])[ids["Hub"]]
            check(abs(after["x"] - before["x"] - 50) < 8 and abs(after["y"] - before["y"] - 35) < 8, f"Hub moved freely {before['x']:.0f},{before['y']:.0f} -> {after['x']:.0f},{after['y']:.0f}")
            wait_js(pb, "([i, x]) => Math.abs(VT.app.model.doc.nodes[i].x - x) < 0.5", [ids["Hub"], after["x"]])
            others = [k for k in kids if k != ids["Hub"]]
            check(same_rects(world(pa, others), {k: R[k] for k in others}, 1.0), "the other boxes did not move")
            pa.keyboard.press("Control+z")  # undo the drag so the later steps start from the kept arrangement
            time.sleep(0.2)

            step("a box X outside; a line from the group's own outline handle to X")
            X = make_box(pa, 1450, 820, "X")
            gb = box(pa, g)
            t = title_center(pa, g)
            pa.mouse.move(t["x"], t["y"], steps=4)
            hover_ok = pa.evaluate("""g => getComputedStyle(document.querySelector(`.group[data-node-id="${g}"] .handle[data-anchor="e"]`)).opacity""", g)
            check(float(hover_ok) == 1.0, f"hovering the group shows its connection handles (opacity {hover_ok})")
            hpt = pa.evaluate("""g => { const r = document.querySelector(`.group[data-node-id="${g}"] .handle[data-anchor="e"]`).getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", g)
            check(abs(hpt["x"] - (gb["x"] + gb["w"])) < 2 and abs(hpt["y"] - (gb["y"] + gb["h"] / 2)) < 2, "the handle sits on the outline's east midpoint")
            pa.mouse.move(hpt["x"], hpt["y"], steps=3)
            xb = box(pa, X)
            drag(pa, hpt["x"], hpt["y"], xb["cx"], xb["cy"], steps=14)
            eids = edge_ids(pa)
            ge = [e for e in eids if edge_of(pa, e)["from"]["nodeId"] == g]
            check(len(ge) == 1 and edge_of(pa, ge[0])["to"]["nodeId"] == X, "a line from the group to X exists")
            ge = ge[0]
            de = dom_edge(pa, ge)
            check(on_border(box(pa, g), de["x1"], de["y1"]), "the line starts on the group's outline")
            check(on_border(box(pa, X), de["x2"], de["y2"]), "and ends on X's border")
            wait_js(pb, "id => !!VT.app.model.doc.edges[id]", ge)

            step("move the group: the line follows; the line gets a label and Bob sees it")
            t = title_center(pa, g)
            drag(pa, t["x"], t["y"], t["x"] + 70, t["y"] + 50, steps=12)
            de2 = dom_edge(pa, ge)
            check(abs(de2["x1"] - de["x1"]) > 40, "the line's start moved with the group")
            check(on_border(box(pa, g), de2["x1"], de2["y1"]), "and still sits on the group's outline")
            pa.mouse.dblclick(de2["mx"], de2["my"])
            wait_editor(pa)
            pa.keyboard.type("uses")
            pa.keyboard.press("Enter")
            check(edge_of(pa, ge)["label"] == "uses", "the line carries the label 'uses'")
            wait_js(pb, "id => VT.app.model.doc.edges[id] && VT.app.model.doc.edges[id].label === 'uses'", ge)
            pa.keyboard.press("a")  # arrowheads cycle: forward -> backward -> both
            pa.keyboard.press("a")
            check(edge_of(pa, ge)["dir"] == "both", "arrowheads cycle on a group's line too")
            click_empty(pa)
            shot(pa, "group_line")

            step("right-click the line -> menu with ラベルを編集 / 線種 / 太さ / 矢印 / 削除")
            de3 = dom_edge(pa, ge)
            rclick(pa, de3["x1"] + (de3["x2"] - de3["x1"]) * 0.3, de3["y1"] + (de3["y2"] - de3["y1"]) * 0.3)
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check(has_core(labels, ["ラベルを編集", "線種", "太さ", "矢印", "色", "線の形", "削除"]), f"line menu {labels}")
            item(pa, "arrow").hover()
            shot(pa, "menu_edge")
            choose(pa, "arrow", "arrow-none")
            check(edge_of(pa, ge)["dir"] == "none", "矢印 -> なし")
            wait_js(pb, "id => VT.app.model.doc.edges[id].dir === 'none'", ge)

            step("a line from an inner box to its own group (menu 線を引く…, then click the group's title)")
            ia = box(pa, ids["A"])
            rclick(pa, ia["cx"], ia["cy"])
            choose(pa, "link")
            t = title_center(pa, g)
            pa.mouse.move(t["x"] + 40, t["y"], steps=6)
            pa.mouse.click(t["x"] + 40, t["y"])
            own = [e for e in edge_ids(pa) if edge_of(pa, e)["from"]["nodeId"] == ids["A"] and edge_of(pa, e)["to"]["nodeId"] == g]
            check(len(own) == 1, "a line from A to its own group exists")
            pts = pa.evaluate("id => Array.from(document.querySelector(`.edge[data-edge-id=\"${id}\"] .line`).points).map(p => [p.x, p.y])", own[0])
            check(all(map(lambda p: p[0] == p[0] and p[1] == p[1], pts)) and len(pts) >= 2, f"the line has finite points {pts}")
            de4 = dom_edge(pa, own[0])
            check(on_border(box(pa, g), de4["x2"], de4["y2"]) and on_border(box(pa, ids["A"]), de4["x1"], de4["y1"]), "it runs from A's border straight out to the group's outline")
            wait_js(pb, "id => !!VT.app.model.doc.edges[id]", own[0])
            shot(pa, "inner_to_group_line")

            step("marquee: the group + a box Y together are selected and move as one")
            gb = box(pa, g)
            Y = make_box(pa, gb["x"] + gb["w"] + 110, gb["y"] + 80, "Y")
            click_empty(pa)
            gb = box(pa, g)
            yb = box(pa, Y)
            marquee(pa, gb["x"] - 25, max(60, gb["y"] - 25), yb["x"] + yb["w"] + 25, gb["y"] + gb["h"] + 25)
            sel = sorted(pa.evaluate("VT.app.selectedNodeIds()"))
            check(g in sel and Y in sel and X not in sel and all(k in sel for k in kids), f"the group (fully inside the marquee), its boxes and Y are selected, X is not: {len(sel)}")
            g0, y0, x0 = world(pa, [g, Y, X]), None, None
            yb = box(pa, Y)
            drag(pa, yb["cx"], yb["cy"], yb["cx"] - 30, yb["cy"] + 60, steps=12)
            g1w = world(pa, [g, Y, X])
            dgx, dgy = g1w[g]["x"] - g0[g]["x"], g1w[g]["y"] - g0[g]["y"]
            dyx, dyy = g1w[Y]["x"] - g0[Y]["x"], g1w[Y]["y"] - g0[Y]["y"]
            check(abs(dgx - dyx) < 0.5 and abs(dgy - dyy) < 0.5 and abs(dyy - 60) < 8, f"group and Y moved together by ({dyx:.0f}, {dyy:.0f})")
            check(abs(g1w[X]["x"] - g0[X]["x"]) < 0.01, "X did not move")
            check(parent(pa, Y) == "root", "Y did not fall into the group")
            wait_js(pb, "([i, x]) => Math.abs(VT.app.model.doc.nodes[i].x - x) < 0.5", [Y, g1w[Y]["x"]])
            check(wait_same(pb, [g, Y], {k: g1w[k] for k in (g, Y)}, 0.5), "Bob sees the group and Y moved together")

            step("Delete on the group removes it with its contents (toast says Ctrl+Z); Ctrl+Z brings everything back")
            click_empty(pa)
            n_nodes = pa.evaluate("Object.keys(VT.app.model.doc.nodes).length")
            n_edges = len(edge_ids(pa))
            t = title_center(pa, g)
            pa.mouse.click(t["x"], t["y"])
            check(pa.evaluate("VT.app.selectedNodeIds()") == [g], "the group is selected by clicking its title")
            pa.keyboard.press("Delete")
            check(not pa.evaluate("g => !!VT.app.model.doc.nodes[g]", g) and not nodes_exist(pa, kids[:1]), "the group and its boxes are gone")
            check("Ctrl+Z" in pa.inner_text("#toast"), "a toast (not a dialog) says it can be undone")
            check(pa.evaluate("!!VT.app.model.doc.nodes['%s'] && !!VT.app.model.doc.nodes['%s']" % (X, Y)), "X and Y stay")
            wait_js(pb, "g => !VT.app.model.doc.nodes[g]", g)
            pa.keyboard.press("Control+z")
            time.sleep(0.3)
            check(pa.evaluate("Object.keys(VT.app.model.doc.nodes).length") == n_nodes and len(edge_ids(pa)) == n_edges, "Ctrl+Z: nodes and lines are back")
            wait_js(pb, "g => !!VT.app.model.doc.nodes[g]", g)
            check(pa.evaluate("g => VT.app.model.doc.edges[Object.keys(VT.app.model.doc.edges).find(e => VT.app.model.doc.edges[e].from.nodeId === g)].label", g) == "uses", "the group's line is back with its label")

            step("align / distribute three boxes (in an empty area: the view is panned 1000 px down first)")
            for _ in range(2):
                sdrag(pa, 800, 950, 800, 450, steps=8, button="right")
            P = make_box(pa, 300, 300, "P")
            Q = make_box(pa, 700, 250, "Quite a long name")
            Rr = make_box(pa, 1100, 420, "R")
            trio = [P, Q, Rr]
            start = world(pa, trio)

            def select_trio():
                click_empty(pa)
                pa.mouse.click(box(pa, P)["cx"], box(pa, P)["cy"])
                pa.keyboard.down("Shift")
                pa.mouse.click(box(pa, Q)["cx"], box(pa, Q)["cy"])
                pa.mouse.click(box(pa, Rr)["cx"], box(pa, Rr)["cy"])
                pa.keyboard.up("Shift")
                check(len(pa.evaluate("VT.app.selectedNodeIds()")) == 3, "3 boxes selected")

            def menu_align(*keys):
                qb = box(pa, Q)
                rclick(pa, qb["cx"], qb["cy"])
                choose(pa, *keys)

            select_trio()
            menu_align("align", "align-top")
            w = world(pa, trio)
            check(len({round(w[k]["y"], 1) for k in trio}) == 1, f"上揃え: same top {[w[k]['y'] for k in trio]}")
            menu_align("align", "align-left")
            w = world(pa, trio)
            check(len({round(w[k]["x"], 1) for k in trio}) == 1, "左揃え: same left")
            menu_align("align", "align-right")
            w = world(pa, trio)
            check(len({round(w[k]["x"] + w[k]["w"], 1) for k in trio}) == 1, "右揃え: same right")
            menu_align("align", "align-bottom")
            w = world(pa, trio)
            check(len({round(w[k]["y"] + w[k]["h"], 1) for k in trio}) == 1, "下揃え: same bottom")
            menu_align("align", "align-centerH")
            w = world(pa, trio)
            check(len({round(w[k]["x"] + w[k]["w"] / 2, 1) for k in trio}) == 1, "中央揃え（横）: same horizontal center")
            menu_align("align", "align-centerV")
            w = world(pa, trio)
            check(len({round(w[k]["y"] + w[k]["h"] / 2, 1) for k in trio}) == 1, "中央揃え（縦）: same vertical center")
            wait_js(pb, "([i, x]) => Math.abs(VT.app.model.doc.nodes[i].x - x) < 0.5", [Q, w[Q]["x"]])
            check(wait_same(pb, trio, w, 0.5), "Bob sees the aligned boxes")
            for _ in range(6):  # each menu command that changed something is one Ctrl+Z step (a no-op align is none)
                if same_rects(world(pa, trio), start, 0.5):
                    break
                pa.keyboard.press("Control+z")
                time.sleep(0.15)
            check(same_rects(world(pa, trio), start, 0.5), "Ctrl+Z steps: the boxes are back where they were")
            select_trio()
            menu_align("distribute", "dist-h")
            w = world(pa, trio)
            order = sorted(trio, key=lambda k: w[k]["x"])
            gap1 = w[order[1]]["x"] - (w[order[0]]["x"] + w[order[0]]["w"])
            gap2 = w[order[2]]["x"] - (w[order[1]]["x"] + w[order[1]]["w"])
            check(abs(gap1 - gap2) < 0.5 and abs(gap1) > 1, f"等間隔（横）: gaps {gap1:.1f} == {gap2:.1f}")
            check(abs(w[order[0]]["x"] - start[order[0]]["x"]) < 0.5, "the outermost boxes stay")
            select_trio()
            menu_align("distribute", "dist-v")
            w = world(pa, trio)
            order = sorted(trio, key=lambda k: w[k]["y"])
            gap1 = w[order[1]]["y"] - (w[order[0]]["y"] + w[order[0]]["h"])
            gap2 = w[order[2]]["y"] - (w[order[1]]["y"] + w[order[1]]["h"])
            check(abs(gap1 - gap2) < 0.5, f"等間隔（縦）: gaps {gap1:.1f} == {gap2:.1f}")
            wait_js(pb, "([i, y]) => Math.abs(VT.app.model.doc.nodes[i].y - y) < 0.5", [order[1], w[order[1]]["y"]])
            check(wait_same(pb, trio, w, 0.5), "Bob sees the distributed boxes")
            shot(pa, "aligned")
            pa.keyboard.press("Control+z")
            time.sleep(0.2)
            check(not same_rects(world(pa, trio), w, 0.5), "Ctrl+Z undoes the distribute in one step")
            for _ in range(2):
                sdrag(pa, 800, 450, 800, 950, steps=8, button="right")

            step("right-drag pans (no menu); right-click without movement opens the menu; Esc / click outside close it")
            click_empty(pa)
            cam0 = pa.evaluate("() => Object.assign({}, VT.app.camera)")
            sdrag(pa, 900, 640, 760, 600, steps=10, button="right")
            cam1 = pa.evaluate("() => Object.assign({}, VT.app.camera)")
            check(abs(cam1["x"] - cam0["x"] + 140) < 2 and abs(cam1["y"] - cam0["y"] + 40) < 2, "right-drag moved the view")
            check(not menu_open(pa), "a right-drag opens no menu")
            sdrag(pa, 760, 600, 900, 640, steps=10, button="right")
            rclick(pa, 1350, 220)
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            # the canvas menu grows with every kind / feature: require the core items in this order, allow extras in between
            core = ["ここにボックスを作る", "表を作る", "貼り付け", "画像・ファイルを追加…", "すべて選択", "元に戻す", "やり直す", "表示"]
            check(has_core(labels, core) and "メモを作る" in labels and "文章を作る" in labels and "クラスを作る" in labels, f"canvas menu {labels}")
            hints = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item .ctx-hint')).map(i => i.textContent)")
            check("Ctrl+V" in hints and "Ctrl+A" in hints and "Ctrl+Z" in hints, f"shortcut hints on the right {hints}")
            item(pa, "view").hover()
            shot(pa, "menu_canvas")
            pa.keyboard.press("Escape")
            check(not menu_open(pa), "Esc closes the menu")
            rclick(pa, 1350, 220)
            pa.mouse.click(900, 700)
            check(not menu_open(pa), "a click outside closes the menu")
            rclick(pa, 1350, 220)
            choose(pa, "view", "fit")
            cam2 = pa.evaluate("() => Object.assign({}, VT.app.camera)")
            check(cam2["k"] != cam1["k"] or cam2["x"] != cam1["x"], f"全体を表示 changed the view {cam2}")
            shot(pa, "fit")
            rclick(pa, 1350, 220)
            choose(pa, "view", "zoomreset")
            check(abs(pa.evaluate("VT.app.camera.k") - 1) < 1e-9, "ズームをリセット -> 100 %")
            rclick(pa, 1350, 220)
            choose(pa, "selectall")
            check(len(pa.evaluate("VT.app.selectedNodeIds()")) == pa.evaluate("Object.keys(VT.app.model.doc.nodes).length"), "すべて選択")
            click_empty(pa)
            # a plain right-click on a box: box menu
            bx = box(pa, Y)
            rclick(pa, bx["cx"], bx["cy"])
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check(has_core(labels, ["編集", "化身を作る", "化身を解く", "フォント", "文字色", "背景色", "枠線", "グループにする", "線を引く…", "削除"]), f"box menu {labels}")
            dis = pa.evaluate("Array.from(document.querySelectorAll('.ctx-item.disabled')).map(i => i.getAttribute('data-key'))")
            check(dis == ["unlink", "pastefmt"], f"化身を解く is greyed when there are no avatars (書式を貼り付け: nothing copied yet) {dis}")
            shot(pa, "menu_box")
            choose(pa, "avatar")
            av = pa.evaluate("id => VT.app.avatarsOf(id).length", Y)
            check(av == 2, f"Y now has {av} avatars")
            rclick(pa, bx["cx"], bx["cy"])
            check(item(pa, "goto").count() == 1, "他の化身へ移動 appears when avatars exist")
            pa.keyboard.press("Escape")

            step("Bob sees the group's lock; his menu greys out what Alice holds, with the reason")
            pa.evaluate("VT.app.fitAll()")
            click_empty(pa)
            gbx = box(pa, g)
            t = title_center(pa, g)
            pa.mouse.move(t["x"], t["y"], steps=4)
            pa.mouse.down()
            pa.mouse.move(t["x"] + 30, t["y"] + 20, steps=6)
            wait_js(pb, "g => !!document.querySelector(`.lock-outline[data-node-id=\"${g}\"]`)", g)
            tag = pb.evaluate("g => document.querySelector(`.lock-tag[data-node-id=\"${g}\"] .lock-label`).textContent", g)
            check("Alice" in tag, f"Bob sees Alice's name on the group: {tag}")
            bt = title_center(pb, g)
            rclick(pb, bt["x"], bt["y"])
            for key in ("rename", "layout", "ungroup", "delete"):
                check(pb.evaluate("k => document.querySelector(`.ctx-item[data-key=\"${k}\"]`).classList.contains('disabled')", key), f"Bob: '{key}' is greyed while Alice holds the group")
            reason = pb.evaluate("document.querySelector('.ctx-item[data-key=\"rename\"]').title")
            check("Alice" in reason, f"with the reason as tooltip: {reason}")
            shot(pb, "menu_locked_bob")
            pb.keyboard.press("Escape")
            pa.mouse.up()
            wait_js(pb, "g => !document.querySelector(`.lock-outline[data-node-id=\"${g}\"]`)", g)

            step("paste from the menu (text from the clipboard)")
            pa.evaluate("navigator.clipboard.writeText('pasted via menu')")
            n_before = pa.evaluate("Object.keys(VT.app.model.doc.nodes).length")
            rclick(pa, 1300, 300)
            choose(pa, "paste")
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length === n + 1", n_before)
            check(pa.evaluate("Object.keys(VT.app.model.doc.nodes).some(i => VT.app.model.textOf(i) === 'pasted via menu')"), "the pasted text became a box")

            step("group color from the menu; the group's center from a child group in a parent mind map")
            t = title_center(pa, g)
            rclick(pa, t["x"], t["y"])
            choose(pa, "color", "color-9")
            check(pa.evaluate("g => VT.app.model.doc.nodes[g].color", g) == "#2b7de9", "group tinted blue")
            wait_js(pb, "g => VT.app.model.doc.nodes[g].color === '#2b7de9'", g)
            shot(pa, "color")
            # new group G2 = {group g, X}; make it a mind map, then pick g as its center from g's menu
            click_empty(pa)
            t = title_center(pa, g)
            pa.mouse.click(t["x"], t["y"])
            pa.keyboard.down("Shift")
            xb = box(pa, X)
            pa.mouse.click(xb["cx"], xb["cy"])
            pa.keyboard.up("Shift")
            rclick(pa, xb["cx"], xb["cy"])
            choose(pa, "group")
            outer = [i for i in groups(pa) if i != g][0]
            t = title_center(pa, outer)
            rclick(pa, t["x"], t["y"])
            choose(pa, "layout", "layout-radial")
            settle(pa, outer, "radial")
            pa.evaluate("VT.app.fitAll()")
            click_empty(pa)  # (the outer group's layout bar floats over the inner title while it is selected)
            t = title_center(pa, g)
            rclick(pa, t["x"], t["y"])
            check(item(pa, "center-parent").count() == 1, "the child group's menu offers 'make center of the parent'")
            choose(pa, "center-parent")
            settle(pa, outer)
            check(pa.evaluate("o => VT.app.model.doc.nodes[o].layout.radial.centerNodeId", outer) == g, "the child group is the center of the parent's mind map")
            check(pa.evaluate("g => VT.app.model.doc.nodes[g].layoutRole", g) == "center" and pa.evaluate("g => document.querySelector(`.group[data-node-id=\"${g}\"]`).classList.contains('layout-center')", g), "the center group is drawn as the center")
            wait_js(pb, "([o, g]) => VT.app.model.doc.nodes[o].layout && VT.app.model.doc.nodes[o].layout.radial.centerNodeId === g", [outer, g])
            shot(pa, "group_center")

            errs = list(errors)  # the server is never stopped here: a WebSocket error is a real one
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
        sys.exit(1)
