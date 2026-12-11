"""Stage 4 E2E: layout rules per group (マインドマップ / ツリー / グリッド / 自由), two people.

Alice draws a 連関図 (7 boxes, 8 lines) and a second small cluster, groups both (Ctrl+G), then
switches the first group to マインドマップ with a chosen center (radial, no overlaps), ツリー→,
グリッド and back to 自由 (the boxes' own positions come back exactly). Bob sees every switch
live and gets the very same positions. A new box pulled out of the center is placed by the
layout for both. The second group uses a different layout (ツリー↓) next to the first.
自由 keeps the picture (it replaces the old 整列して自由に button); Ctrl+Z undoes a switch; the host restarts and the layouts
are still there. A pure check calls VT.Layout.compute twice (and with shuffled input).

Run: .venv\\Scripts\\python tests/e2e/stage4_layouts.py
Screenshots go to tests/e2e/out/s4_*.png.
"""
import json
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join, restart_noise
from lib import page_state, wait_page_saved
from stage1_smoke import OUT, check, step, wait_editor
from stage3_groups import box, click_empty, drag, errors, groups, make_box, node_id, parent, title_center, wait_js, watch_errors

SHEET = "layouts"
VIEW = {"width": 1600, "height": 900}


def shot(page, name):
    p = OUT / f"s4_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def settle(page, gid, active=None, timeout=30000):
    """Wait until the group shows the layout `active` (if given) and the 200 ms slide is over."""
    if active:
        page.wait_for_function("([g, a]) => VT.app.model.doc.nodes[g] && VT.app.model.doc.nodes[g].layoutActive === a", arg=[gid, active], timeout=timeout)
    page.wait_for_function("() => !VT.app.model.anim", timeout=timeout)
    time.sleep(0.05)


def world(page, ids):
    return page.evaluate("ids => { const N = VT.app.model.doc.nodes; const r = {}; ids.forEach(i => { r[i] = {x: N[i].x, y: N[i].y, w: N[i].w, h: N[i].h}; }); return r; }", ids)


def stored(page, ids):
    return page.evaluate("ids => { const N = VT.app.model.doc.nodes; const r = {}; ids.forEach(i => { r[i] = {x: N[i].sx, y: N[i].sy}; }); return r; }", ids)


def kids_of(page, gid):
    return page.evaluate("g => { const N = VT.app.model.doc.nodes; return Object.keys(N).filter(i => N[i].parent === g).sort(); }", gid)


def overlaps(rects, pad=0.5):
    """Pairs of rect ids that overlap (touching is fine)."""
    ids = sorted(rects)
    bad = []
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            ra, rb = rects[a], rects[b]
            if ra["x"] < rb["x"] + rb["w"] - pad and rb["x"] < ra["x"] + ra["w"] - pad and ra["y"] < rb["y"] + rb["h"] - pad and rb["y"] < ra["y"] + ra["h"] - pad:
                bad.append((a, b))
    return bad


def same_rects(a, b, tol=1.0):
    return all(abs(a[k][f] - b[k][f]) <= tol for k in a for f in ("x", "y", "w", "h"))


def wait_same(page, ids, expected, tol=1.0, timeout=15.0):
    """Poll until `page`'s boxes match `expected` (True), or give up after `timeout` s (False).
    A second client's mirror trails the first by a network hop (and the 200 ms slide), more so under load: a one-shot read races it."""
    end = time.time() + timeout
    while True:
        try:
            if same_rects(world(page, ids), expected, tol):
                return True
        except Exception:  # a node of `ids` not there yet
            pass
        if time.time() > end:
            return False
        time.sleep(0.1)


def dom_rects(page, ids):
    return {i: box(page, i) for i in ids}


def same_dom(a, b, tol=1.0):
    return all(abs(a[k][f] - b[k][f]) <= tol for k in a for f in ("x", "y", "w", "h"))


def connect(page, a, b):
    ba, bb = box(page, a), box(page, b)
    page.mouse.move(ba["cx"], ba["cy"], steps=3)
    h = page.evaluate("""id => { const r = document.querySelector(`.handle[data-node-id="${id}"][data-anchor="s"]`).getBoundingClientRect();
                              return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", a)
    drag(page, h["x"], h["y"], bb["cx"], bb["cy"], steps=12)


def click_node(page, nid):
    b = box(page, nid)
    page.mouse.click(b["cx"], b["cy"])


def press_layout(page, kind, direction=None):
    sel = f'#layout-bar button[data-layout="{kind}"]' + (f'[data-dir="{direction}"]' if direction else "")
    page.wait_for_selector("#layout-bar", state="visible")
    page.click(sel)


def center_ids(page, gid):
    return page.evaluate("g => Object.keys(VT.app.model.doc.nodes).filter(i => VT.app.model.doc.nodes[i].layoutRole && VT.app.model.doc.nodes[i].parent === g).sort()", gid)


def marquee(page, x1, y1, x2, y2):
    click_empty(page)
    drag(page, x1, y1, x2, y2, steps=12)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s4-")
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

            step("Alice draws a 連関図: 7 boxes and 8 lines, then groups them with Ctrl+G")
            spots = {"Hub": (260, 330), "A": (470, 190), "B": (250, 560), "C": (520, 440), "D": (700, 250), "E": (690, 520), "F": (400, 640)}
            ids = {}
            for name, (x, y) in spots.items():
                ids[name] = make_box(pa, x, y, name)
            links = [("Hub", "A"), ("Hub", "B"), ("Hub", "C"), ("A", "D"), ("A", "C"), ("C", "E"), ("D", "E"), ("B", "F")]
            for a, b in links:
                connect(pa, ids[a], ids[b])
            check(pa.evaluate("Object.keys(VT.app.model.doc.edges).length") == len(links), "8 lines")
            free0 = world(pa, list(ids.values()))
            marquee(pa, 120, 110, 830, 720)
            check(len(pa.evaluate("VT.app.selectedNodeIds()")) == 7, "the marquee selected all 7 boxes")
            pa.keyboard.press("Control+g")
            g1 = groups(pa)[0]
            check(all(parent(pa, i) == g1 for i in ids.values()), "all 7 boxes are in the group")
            check(same_rects(world(pa, list(ids.values())), free0, 0.01), "grouping did not move any box")
            wait_js(pb, "id => !!document.querySelector(`.group[data-node-id=\"${id}\"]`)", g1)
            tag = pa.evaluate(f"""document.querySelector('.group[data-node-id="{g1}"] .group-layout-tag').textContent""")
            check(tag == "〔自由〕", f"the group title shows the layout name {tag}")
            shot(pa, "01_free_group")

            step("Alice draws a second small cluster on the right and groups it")
            spots2 = {"P": (1050, 220), "Q": (1250, 160), "R": (1250, 300), "S": (1450, 230)}
            for name, (x, y) in spots2.items():
                ids[name] = make_box(pa, x, y, name)
            for a, b in [("P", "Q"), ("P", "R"), ("R", "S")]:
                connect(pa, ids[a], ids[b])
            marquee(pa, 960, 100, 1560, 400)
            check(sorted(pa.evaluate("VT.app.selectedNodeIds()")) == sorted(ids[n] for n in "PQRS"), "the marquee selected P Q R S")
            pa.keyboard.press("Control+g")
            g2 = [g for g in groups(pa) if g != g1][0]
            free2 = world(pa, [ids[n] for n in "PQRS"])
            wait_js(pb, "id => !!document.querySelector(`.group[data-node-id=\"${id}\"]`)", g2)

            step("Alice clicks the box 'Hub' (the toolbar appears over the group) and presses マインドマップ")
            click_empty(pa)
            check(pa.evaluate("getComputedStyle(document.getElementById('layout-bar')).display") == "none", "no layout bar with nothing selected")
            click_node(pa, ids["Hub"])
            pa.wait_for_selector("#layout-bar", state="visible")
            labels = pa.evaluate("Array.from(document.querySelectorAll('#layout-bar button')).map(b => b.textContent)")
            check(labels == ["自由", "マインドマップ", "ツリー→", "ツリー↓", "グリッド"], f"toolbar buttons {labels}")
            bar = pa.evaluate("""() => { const r = document.getElementById('layout-bar').getBoundingClientRect(); const t = document.querySelector('.group[data-node-id="%s"] .group-title-bg').getBoundingClientRect();
                                      return {bx: r.x, by: r.bottom, tx: t.x, ty: t.y}; }""" % g1)
            check(abs(bar["bx"] - bar["tx"]) < 8 and bar["by"] <= bar["ty"] + 2, f"the bar sits above the group title {bar}")
            shot(pa, "02_toolbar")
            press_layout(pa, "radial")
            settle(pa, g1, "radial")
            kids = [ids[n] for n in "Hub A B C D E F".split()]
            ra = world(pa, kids)
            check(not overlaps(ra), f"マインドマップ: no two boxes overlap {overlaps(ra)}")
            check(center_ids(pa, g1) == [ids["Hub"]], "the center is Hub (the selected box)")
            check(pa.evaluate(f"document.querySelector('.node[data-node-id=\"{ids['Hub']}\"]').classList.contains('layout-center')"), "Hub is drawn as the center (thicker border)")
            sw = pa.evaluate(f"""() => [getComputedStyle(document.querySelector('.node[data-node-id="{ids['Hub']}"] .box')).strokeWidth, getComputedStyle(document.querySelector('.node[data-node-id="{ids['A']}"] .box')).strokeWidth]""")
            check(float(sw[0].replace("px", "")) > float(sw[1].replace("px", "")) + 1, f"center border is thicker {sw}")
            # radial: every non-center box is farther from the center than the center's own size
            hub = ra[ids["Hub"]]
            hc = (hub["x"] + hub["w"] / 2, hub["y"] + hub["h"] / 2)
            d = {n: ((ra[ids[n]]["x"] + ra[ids[n]]["w"] / 2 - hc[0]) ** 2 + (ra[ids[n]]["y"] + ra[ids[n]]["h"] / 2 - hc[1]) ** 2) ** 0.5 for n in "ABC"}
            check(all(v > 60 for v in d.values()), f"Hub's neighbours sit on a ring around it {d}")
            tag = pa.evaluate(f"""document.querySelector('.group[data-node-id="{g1}"] .group-layout-tag').textContent""")
            check(tag == "〔マインドマップ〕", f"the group title shows {tag}")
            dr = dom_rects(pa, kids)
            check(not overlaps(dr), "DOM boxes do not overlap either")
            go = box(pa, g1)
            check(all(go["x"] < r["x"] and go["y"] < r["y"] and go["x"] + go["w"] > r["x"] + r["w"] and go["y"] + go["h"] > r["y"] + r["h"] for r in dr.values()), "the outline encloses the result")
            shot(pa, "03_mindmap")
            wait_js(pb, "([g, a]) => VT.app.model.doc.nodes[g] && VT.app.model.doc.nodes[g].layoutActive === a", [g1, "radial"])
            settle(pb, g1, "radial")
            check(same_dom(dom_rects(pb, kids), dr), "Bob sees exactly the same positions (within 1 px)")
            check(wait_same(pb, kids, ra, 0.01), "...and the same world coordinates")
            check(pb.evaluate(f"document.querySelector('.group[data-node-id=\"{g1}\"]').getAttribute('data-layout')") == "radial", "Bob sees the layout name on the group")
            shot(pb, "03b_bob_mindmap")
            st = stored(pa, kids)
            check(all(abs(st[k]["x"] - free0[k]["x"]) < 0.01 and abs(st[k]["y"] - free0[k]["y"]) < 0.01 for k in kids), "the boxes' own (free) positions are untouched")

            step("Alice tries to drag a box inside the mind map -> it does not move; hint toast")
            cbox = box(pa, ids["D"])
            drag(pa, cbox["cx"], cbox["cy"], cbox["cx"] + 25, cbox["cy"] + 25, steps=8, release=False)
            check("レイアウトです" in pa.inner_text("#toast"), "toast: this group has a layout, back to free to move")
            pa.mouse.up()
            settle(pa, g1)
            check(same_rects(world(pa, kids), ra, 0.01), "after the drop every box is where the layout put it")
            st = stored(pa, kids)
            check(all(abs(st[k]["x"] - free0[k]["x"]) < 0.01 and abs(st[k]["y"] - free0[k]["y"]) < 0.01 for k in kids), "the free positions are still untouched")
            check(parent(pa, ids["D"]) == g1, "D is still in the group")

            step("ツリー→, グリッド, then 自由: the arrangement stays as it was (decision 2026-12-09: free keeps the previous layout)")
            click_node(pa, ids["Hub"])
            press_layout(pa, "tree", "right")
            settle(pa, g1, "tree")
            rt = world(pa, kids)
            check(not overlaps(rt), "ツリー→: no overlaps")
            check(center_ids(pa, g1) == [ids["Hub"]], "root is Hub")
            check(all(rt[ids["Hub"]]["x"] < rt[ids[n]]["x"] for n in "ABCDEF"), "ツリー→: the root is at the left, everything else to its right")
            check(rt[ids["D"]]["x"] > rt[ids["A"]]["x"] and rt[ids["F"]]["x"] > rt[ids["B"]]["x"], "ツリー→: deeper boxes are further right")
            check(pa.evaluate(f"document.querySelector('.group[data-node-id=\"{g1}\"] .group-layout-tag').textContent") == "〔ツリー→〕", "title shows ツリー→")
            shot(pa, "04_tree_right")
            settle(pb, g1, "tree")
            check(wait_same(pb, kids, rt, 0.01), "Bob sees the same tree")
            press_layout(pa, "tree", "down")
            settle(pa, g1, "tree")
            rd = world(pa, kids)
            check(not overlaps(rd) and all(rd[ids["Hub"]]["y"] < rd[ids[n]]["y"] for n in "ABCDEF"), "ツリー↓: no overlaps, root on top")
            shot(pa, "05_tree_down")
            press_layout(pa, "grid")
            settle(pa, g1, "grid")
            rg = world(pa, kids)
            check(not overlaps(rg), "グリッド: no overlaps")
            ys = sorted(set(round(r["y"]) for r in rg.values()))
            xs = sorted(set(round(r["x"] + r["w"] / 2) for r in rg.values()))
            check(len(ys) == 3 and len(xs) <= 3 * 2, f"グリッド: 7 boxes in 3 rows {ys}")
            check(center_ids(pa, g1) == [], "no center style in a grid")
            shot(pa, "06_grid")
            settle(pb, g1, "grid")
            check(wait_same(pb, kids, rg, 0.01), "Bob sees the same grid")
            press_layout(pa, "free")
            settle(pa, g1, "free")
            back = world(pa, kids)
            check(same_rects(back, rg, 1.0), "自由 keeps the arrangement it was switched from (the grid), it does not jump back to the old free positions")
            check(not same_rects(back, free0, 1.0), "...so these are no longer the original free positions (decision 2026-12-09)")
            settle(pb, g1, "free")
            check(wait_same(pb, kids, back, 1.0), "Bob sees the same kept arrangement")
            shot(pa, "07_back_to_free")

            step("マインドマップ again with another center (C selected); Alice pulls a new box from the center: the layout places it, for both")
            click_node(pa, ids["C"])
            press_layout(pa, "radial")
            settle(pa, g1, "radial")
            check(center_ids(pa, g1) == [ids["C"]], "C is the center now")
            check(not overlaps(world(pa, kids)), "no overlaps with the new center")
            cb_ = box(pa, ids["C"])
            h = pa.evaluate("""id => { const r = document.querySelector(`.handle[data-node-id="${id}"][data-anchor="e"]`).getBoundingClientRect();
                                      return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", ids["C"])
            pa.mouse.move(cb_["cx"], cb_["cy"], steps=3)
            drag(pa, h["x"], h["y"], 900, 700, steps=12)
            wait_editor(pa)
            pa.keyboard.type("NEW")
            pa.keyboard.press("Enter")
            nid = node_id(pa, "NEW")
            check(nid is not None, "the new box exists")
            check(parent(pa, nid) == g1, "the new box joined the group")
            settle(pa, g1)
            kids2 = kids + [nid]
            rn = world(pa, kids2)
            check(not overlaps(rn), f"the new box overlaps nothing {overlaps(rn)}")
            check(abs(rn[nid]["x"] - 900) > 1 or abs(rn[nid]["y"] - 700) > 1, "the box was placed by the layout, not where the pointer was released")
            wait_js(pb, "id => !!VT.app.model.doc.nodes[id]", nid)
            settle(pb, g1)
            check(wait_same(pb, kids2, rn, 0.01), "Bob sees the same positions including the new box")
            shot(pa, "08_new_box_placed")

            step("Two groups side by side: the second one becomes ツリー↓ while the first stays マインドマップ")
            ka = kids_of(pa, g2)
            click_node(pa, ids["P"])
            press_layout(pa, "tree", "down")
            settle(pa, g2, "tree")
            r2 = world(pa, ka)
            check(not overlaps(r2) and r2[ids["P"]]["y"] < r2[ids["Q"]]["y"] and r2[ids["R"]]["y"] < r2[ids["S"]]["y"], "second group is a tree going down")
            check(pa.evaluate(f"document.querySelector('.group[data-node-id=\"{g1}\"]').getAttribute('data-layout')") == "radial", "first group still マインドマップ")
            check(pa.evaluate(f"document.querySelector('.group[data-node-id=\"{g2}\"]').getAttribute('data-layout')") == "tree", "second group is ツリー")
            allr = world(pa, kids2 + ka)
            check(not overlaps(allr), "no box of either group overlaps another")
            o1, o2 = box(pa, g1), box(pa, g2)
            check(o1["x"] + o1["w"] <= o2["x"] or o2["x"] + o2["w"] <= o1["x"], f"the two outlines sit side by side {o1['x'] + o1['w']:.0f} <= {o2['x']:.0f}")
            shot(pa, "09_two_groups")
            settle(pb, g2, "tree")
            shot(pb, "09b_bob_two_groups")
            check(wait_same(pb, kids2 + ka, allr, 0.01), "Bob sees the same arrangement of both groups")

            step("Dragging a box of the ツリー group out of its outline still takes it out of the group")
            sb = box(pa, ids["S"])
            drag(pa, sb["cx"], sb["cy"], 1300, 780, steps=15)
            check(parent(pa, ids["S"]) == "root", "S left the group")
            settle(pa, g2)
            check(not overlaps(world(pa, [ids[n] for n in "PQR"])), "the other three are re-laid out")
            wait_js(pb, "id => VT.app.model.doc.nodes[id].parent === 'root'", ids["S"])

            step("Alice drags the whole マインドマップ group: everything moves together")
            before = world(pa, kids2)
            tbg = pa.evaluate(f"""() => {{ const r = document.querySelector('.group[data-node-id="{g1}"] .group-title-bg').getBoundingClientRect(); return {{x: r.x + 20, y: r.y + r.height / 2}}; }}""")
            drag(pa, tbg["x"], tbg["y"], tbg["x"] + 50, tbg["y"] + 30, steps=12)
            settle(pa, g1)
            after = world(pa, kids2)
            dx0, dy0 = after[kids2[0]]["x"] - before[kids2[0]]["x"], after[kids2[0]]["y"] - before[kids2[0]]["y"]  # snapping may shift it a few px
            check(abs(dx0 - 50) < 6 and abs(dy0 - 30) < 6 and all(abs(after[k]["x"] - before[k]["x"] - dx0) < 0.01 and abs(after[k]["y"] - before[k]["y"] - dy0) < 0.01 for k in kids2), f"the group moved as a whole by ({dx0:.0f}, {dy0:.0f})")
            check(not overlaps(after), "still no overlaps")

            step("自由 from マインドマップ: the mind map's picture becomes the boxes' own positions (no 整列して自由に button needed); then a box can be dragged freely")
            click_node(pa, ids["Hub"])
            check(pa.evaluate("document.querySelector('#layout-bar button[data-layout=\"bake\"]')") is None, "the 整列して自由に button is gone")
            press_layout(pa, "free")
            settle(pa, g1, "free")
            baked = world(pa, kids2)
            check(same_rects(baked, after, 0.5), "positions did not change when switching to 自由")
            st = stored(pa, kids2)
            check(all(abs(st[k]["x"] - after[k]["x"]) < 0.01 and abs(st[k]["y"] - after[k]["y"]) < 0.01 for k in kids2), "the boxes' own x/y are now the arrangement")
            check(center_ids(pa, g1) == [], "no center style in a free group")
            fb = box(pa, ids["D"])
            drag(pa, fb["cx"], fb["cy"], fb["cx"] + 40, fb["cy"] + 30, steps=10)
            moved = world(pa, [ids["D"]])[ids["D"]]
            check(abs(moved["x"] - baked[ids["D"]]["x"] - 40) < 8 and abs(moved["y"] - baked[ids["D"]]["y"] - 30) < 8, f"D moved freely by (40, 30): {baked[ids['D']]} -> {moved}")
            check(parent(pa, ids["D"]) == g1, "D is still in the group")
            wait_js(pb, "([i, x]) => Math.abs(VT.app.model.doc.nodes[i].x - x) < 0.5", [ids["D"], moved["x"]])
            shot(pa, "10_baked_free")

            step("Ctrl+Z undoes a layout switch (own operation)")
            click_node(pa, ids["Hub"])
            press_layout(pa, "grid")
            settle(pa, g1, "grid")
            check(not same_rects(world(pa, kids2), baked, 1.0), "the grid moved the boxes")
            pa.keyboard.press("Control+z")
            settle(pa, g1, "free")
            check(same_rects(world(pa, [ids["Hub"]]), {ids["Hub"]: baked[ids["Hub"]]}, 0.01), "after Ctrl+Z the group is free again (Hub is back)")
            check(pa.evaluate(f"VT.app.model.doc.nodes['{g1}'].layoutActive") == "free", "layout is 自由 again")
            settle(pb, g1, "free")
            check(pb.evaluate(f"VT.app.model.doc.nodes['{g1}'].layoutActive") == "free", "Bob sees 自由 again")
            pa.keyboard.press("Control+y")
            settle(pa, g1, "grid")
            check(True, "Ctrl+Y brings the grid back")

            step("Final state: first group マインドマップ (center Hub), second ツリー↓, both in an outer グリッド. Restart the host -> the layouts persist")
            click_node(pa, ids["Hub"])
            press_layout(pa, "radial")
            settle(pa, g1, "radial")
            final_w = world(pa, kids2 + ka)
            final_dom = dom_rects(pa, kids2)

            step("Nesting: both groups go into an outer group (Ctrl+G), which becomes グリッド -> each keeps its own inside layout")
            rel = lambda gid, ks: {k: (round(world(pa, [k])[k]["x"] - box(pa, gid)["x"], 1), round(world(pa, [k])[k]["y"] - box(pa, gid)["y"], 1)) for k in ks}
            kin2 = [k for k in ka if k != ids["S"]]  # S was dragged out earlier
            rel1, rel2 = rel(g1, kids2), rel(g2, kin2)
            click_empty(pa)
            t1 = title_center(pa, g1)
            pa.mouse.click(t1["x"], t1["y"])
            pa.keyboard.down("Shift")
            t2 = title_center(pa, g2)
            pa.mouse.click(t2["x"], t2["y"])
            pa.keyboard.up("Shift")
            check(sorted(pa.evaluate("VT.app.selectedNodeIds()")) == sorted([g1, g2]), "both groups selected")
            pa.keyboard.press("Control+g")
            g0 = [g for g in groups(pa) if g not in (g1, g2)][0]
            check(parent(pa, g1) == g0 and parent(pa, g2) == g0, "both groups are inside the outer group")
            check(same_rects(world(pa, kids2 + ka), final_w, 0.01), "a free outer group changes nothing inside")
            t0 = title_center(pa, g0)
            pa.mouse.click(t0["x"], t0["y"])
            check(pa.evaluate("VT.app.selectedNodeIds()") == [g0], "the outer group is selected")
            press_layout(pa, "grid")
            settle(pa, g0, "grid")
            o1, o2 = box(pa, g1), box(pa, g2)
            check(not (o1["x"] < o2["x"] + o2["w"] and o2["x"] < o1["x"] + o1["w"] and o1["y"] < o2["y"] + o2["h"] and o2["y"] < o1["y"] + o1["h"]), "grid: the two inner groups are two boxes that do not overlap")
            check(rel(g1, kids2) == rel1 and rel(g2, kin2) == rel2, "each inner group keeps its own layout (positions relative to its outline) " + str((rel1, rel2)))
            check(not overlaps(world(pa, kids2 + ka)), "no box overlaps another")
            check(pa.evaluate(f"document.querySelector('.group[data-node-id=\"{g1}\"]').getAttribute('data-layout')") == "radial", "the inner group is still マインドマップ")
            shot(pa, "11b_nested_grid")
            settle(pb, g0, "grid")
            check(wait_same(pb, kids2 + ka, world(pa, kids2 + ka), 0.01), "Bob sees the same nested arrangement")
            final_w = world(pa, kids2 + ka)
            final_dom = dom_rects(pa, kids2)
            final_layout = pa.evaluate("""() => { const r = {}; for (const id in VT.app.model.doc.nodes) { const n = VT.app.model.doc.nodes[id]; if (n.type === 'group') r[id] = n.layout; } return r; }""")
            shot(pa, "11_before_restart")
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
            wait_js(pc, "() => document.querySelectorAll('#layer-groups .group').length === 3")
            settle(pc, g1, "radial")
            again = pc.evaluate("""() => { const r = {}; for (const id in VT.app.model.doc.nodes) { const n = VT.app.model.doc.nodes[id]; if (n.type === 'group') r[id] = n.layout; } return r; }""")
            check(again == final_layout, f"layouts after restart are the same {json.dumps(again)[:120]}")
            check(same_rects(world(pc, kids2 + ka), final_w, 0.01), "positions after restart are the same")
            check(same_dom(dom_rects(pc, kids2), final_dom), "drawn boxes are the same")
            shot(pc, "12_after_restart")

            step("VT.Layout.compute is deterministic: same input twice, and shuffled input, give identical output")
            res = pc.evaluate("""() => {
                const items = [], edges = [];
                for (let i = 0; i < 12; i++) items.push({id: 'n' + String(i).padStart(2, '0'), w: 80 + (i * 7) % 40, h: 36 + (i * 5) % 20, x: (i * 97) % 500, y: (i * 61) % 400});
                for (let i = 1; i < 12; i++) edges.push(['n' + String(i).padStart(2, '0'), 'n' + String(Math.floor(i / 2)).padStart(2, '0')]);
                edges.push(['n03', 'n09']); edges.push(['n11', 'n05']);
                const shuffled = items.slice().reverse(), sedges = edges.slice().reverse().map(e => [e[1], e[0]]);
                const out = {};
                for (const spec of [{kind: 'radial', centerNodeId: 'n00'}, {kind: 'radial'}, {kind: 'tree', rootNodeId: 'n02', direction: 'right'}, {kind: 'tree', direction: 'down'}, {kind: 'grid', cols: 4}, {kind: 'grid'}]) {
                    const a = JSON.stringify(VT.Layout.compute(spec, items, edges));
                    const b = JSON.stringify(VT.Layout.compute(spec, items, edges));
                    const c = JSON.stringify(VT.Layout.compute(spec, shuffled, sedges));
                    out[JSON.stringify(spec)] = [a === b, a === c, a.length > 20];
                }
                // an isolated box goes to the leftover row below, and nothing overlaps
                const iso = VT.Layout.compute({kind: 'radial', centerNodeId: 'n00'}, items.concat([{id: 'zz', w: 80, h: 36, x: 0, y: 0}]), edges);
                out.leftover = [iso.pos.zz.y >= Math.max(...Object.keys(iso.pos).filter(k => k !== 'zz').map(k => iso.pos[k].y + 36))];
                return out;
            }""")
            for spec, flags in res.items():
                check(all(flags), f"deterministic {spec}")

            errs = [e for e in errors if not restart_noise(e)]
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
