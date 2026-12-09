"""S7 E2E: (1) every frame can be resized by its four corners - an AUTO-size group too (the first move of the drag turns it into a
manual-size frame at the rectangle it was drawn with; its children stay where they are); (2) the third line shape, 曲線 (route 'curve'):
a smooth Bezier through EdgeKinds.route, chosen in 線の形 or as the sheet's "new lines start ..." setting. Alice and Bob, real mouse.

Frames: Alice groups two boxes (auto-size group), selects it (corner handles appear), drags the bottom-right handle: the group becomes
manual (fixed) and bigger, the boxes did not move, Bob sees it, ONE Ctrl+Z puts the auto-size group back (Ctrl+Y again). Dragging the
top-left handle of a group nested in a manual frame keeps the opposite corner (no offset). An auto-size group inside a mind-map / grid
group offers no handles (the layout draws it away from any rectangle of its own).
Curves: A -> B is drawn straight; right-click -> 線の形 -> 曲線: for both users the line is a many-point smooth path (not straight, no corners),
leaving A and arriving at B on their borders, the arrowhead follows its end, the label sits in the middle. Selected, a round handle sits in
the middle; dragging it pulls the curve through the pointer (waypoint stored; Bob sees it), Ctrl+Z undoes, 経路を自動に戻す drops it.
The end handle dragged onto C reconnects the curved line (still a curve). Hit test: clicking the curve selects it, clicking the chord
where the curve is far away does not. 表示 -> 新しい線は最初から曲線にする: the next line is route 'curve' (shared, a reload keeps it).

Run: .venv\\Scripts\\python tests/e2e/s7_frame_resize_curve.py   (free port + temp data dir)
Screenshots go to tests/e2e/out/s7_*.png.
"""
import math
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join, reload
from stage1_smoke import OUT, check, edges, handle_center, node_by_text, step, wait_editor
from stage3_groups import box, drag, make_box, parent, title_center, wait_js
from ux_menu_groups import choose, item, rclick

SHEET = "frame_resize_curve"
VIEW = {"width": 1500, "height": 950}
errors = []


def shot(page, name):
    p = OUT / f"s7_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def st(page, nid):
    return page.evaluate(
        """id => { const n = VT.app.model.doc.nodes[id]; if (!n) return null;
            return {x: n.x, y: n.y, w: n.w, h: n.h, fixed: !!n.fixed, sx: n.sx, sy: n.sy}; }""", nid)


def handle(page, gid, c):
    return page.evaluate(
        """([id, c]) => { const e = document.querySelector(`.group[data-node-id="${id}"] .rz-handle.rz-${c}`);
            if (!e || e.parentNode.style.display === 'none') return null;
            const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", [gid, c])


def select_group(page, gid):
    t = title_center(page, gid)
    page.mouse.click(t["x"], t["y"])
    check(page.evaluate("VT.app.selectedNodeIds()") == [gid], "the group is selected")


def marquee(page, x1, y1, x2, y2):
    page.mouse.move(x1, y1, steps=3)
    page.mouse.down()
    page.mouse.move(x2, y2, steps=10)
    page.mouse.up()


def group_boxes(page, a, b):
    """Marquee-select the boxes `a` and `b` (a rectangle around both), right-click one -> グループにする. Returns the group id."""
    before = set(page.evaluate("Object.keys(VT.app.model.doc.nodes)"))
    ra, rb = box(page, a), box(page, b)
    marquee(page, min(ra["x"], rb["x"]) - 25, min(ra["y"], rb["y"]) - 25, max(ra["x"] + ra["w"], rb["x"] + rb["w"]) + 25, max(ra["y"] + ra["h"], rb["y"] + rb["h"]) + 25)
    check(sorted(page.evaluate("VT.app.selectedNodeIds()")) == sorted([a, b]), "both boxes are selected by the marquee")
    rclick(page, ra["cx"], ra["cy"])
    choose(page, "group")
    gs = [i for i in page.evaluate("Object.keys(VT.app.model.doc.nodes)") if i not in before]
    check(len(gs) == 1, f"one group appeared ({gs})")
    return gs[0]


def world_path(page, eid):
    return page.evaluate("id => VT.Geo.edgePoints(VT.app.model, VT.app.model.edge(id)).pts", eid)


def path_info(page, eid):
    return page.evaluate("id => { const p = VT.Geo.edgePoints(VT.app.model, VT.app.model.edge(id)); return {curve: !!p.curve, ortho: !!p.ortho, mx: p.mx, my: p.my, n: p.pts.length}; }", eid)


def dom_pts(page, eid):
    return page.evaluate(
        """id => Array.from(document.querySelector(`#layer-edges .edge[data-edge-id="${id}"] .line`).points).map(p => ({x: p.x, y: p.y}))""", eid)


def dist_to_chord(p, a, b):
    dx, dy = b["x"] - a["x"], b["y"] - a["y"]
    return abs(dy * (p["x"] - a["x"]) - dx * (p["y"] - a["y"])) / math.hypot(dx, dy)


def seg_handles(page):
    return page.evaluate(
        """() => Array.from(document.querySelectorAll('#layer-edge-ends .edge-seg')).map(r => { const b = r.getBoundingClientRect();
            return {x: b.x + b.width / 2, y: b.y + b.height / 2, axis: r.getAttribute('data-axis'), seg: +r.getAttribute('data-seg')}; })""")


def end_handle(page, eid, end):
    return page.evaluate(
        """([id, end]) => { const c = document.querySelector(`#layer-edge-ends .edge-end[data-edge-id="${id}"][data-end="${end}"]`);
            if (!c) return null; const r = c.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", [eid, end])


def to_screen(page, p):
    cam = page.evaluate("({x: VT.app.camera.x, y: VT.app.camera.y, k: VT.app.camera.k})")
    r = page.evaluate("(() => { const r = document.getElementById('sheet') ? document.getElementById('sheet').getBoundingClientRect() : VT.app.svg.getBoundingClientRect(); return {x: r.x, y: r.y}; })()")
    return {"x": r["x"] + cam["x"] + p["x"] * cam["k"], "y": r["y"] + cam["y"] + p["y"] * cam["k"]}


def wait_edge(page, eid, js, arg=None, timeout=5000):
    page.wait_for_function(f"""([id, arg]) => {{ const e = VT.app.model.edge(id); return !!e && ({js}); }}""", arg=[eid, arg], timeout=timeout)


def draw_line(page, src_id, dst_text, anchor="e"):
    before = set(page.evaluate("Object.keys(VT.app.model.doc.edges)"))
    s = box(page, src_id)
    page.mouse.move(s["cx"], s["cy"], steps=3)
    h = handle_center(page, src_id, anchor)
    page.mouse.move(h["x"], h["y"], steps=2)
    page.mouse.down()
    d = node_by_text(page, dst_text)
    page.mouse.move(d["cx"] - 8, d["cy"] + 3, steps=14)
    page.mouse.up()
    page.wait_for_function("n => Object.keys(VT.app.model.doc.edges).length === n", arg=len(before) + 1)
    return [k for k in page.evaluate("Object.keys(VT.app.model.doc.edges)") if k not in before][0]


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7-")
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

            # ================= frames =================
            step("Alice makes two boxes and groups them (an auto-size group); selected, it shows four corner handles")
            k1 = make_box(pa, 300, 250, "K1")
            k2 = make_box(pa, 520, 330, "K2")
            pa.mouse.click(1300, 800)
            G = group_boxes(pa, k1, k2)
            wait_js(pb, "id => !!document.querySelector(`.group[data-node-id=\"${id}\"]`)", G)
            g0 = st(pa, G)
            check(not g0["fixed"], "the group is auto-size (not fixed)")
            select_group(pa, G)
            check(all(handle(pa, G, c) for c in ("nw", "ne", "se", "sw")), "an auto-size group shows the four corner handles too")
            k1_0, k2_0 = st(pa, k1), st(pa, k2)
            shot(pa, "01_auto_group_handles")

            step("dragging the bottom-right handle: the group becomes manual (fixed) and bigger; the boxes stay; the opposite corner stays")
            h = handle(pa, G, "se")
            drag(pa, h["x"], h["y"], h["x"] + 160, h["y"] + 110, steps=10)
            g1 = st(pa, G)
            check(g1["fixed"], "now a manual-size frame (fixed)")
            check(abs(g1["w"] - g0["w"] - 160) <= 2 and abs(g1["h"] - g0["h"] - 110) <= 2, f"bigger by (160, 110): {g0['w']}x{g0['h']} -> {g1['w']}x{g1['h']}")
            check(abs(g1["x"] - g0["x"]) < 1 and abs(g1["y"] - g0["y"]) < 1, "the top-left corner stayed")
            check(st(pa, k1) == k1_0 or (st(pa, k1)["x"] == k1_0["x"] and st(pa, k1)["y"] == k1_0["y"]), "K1 did not move")
            check(st(pa, k2)["x"] == k2_0["x"] and st(pa, k2)["y"] == k2_0["y"], "K2 did not move")
            check(parent(pa, k1) == G and parent(pa, k2) == G, "both boxes are still in the group")
            wait_js(pb, "([id, w]) => { const n = VT.app.model.doc.nodes[id]; return n.fixed && Math.abs(n.w - w) < 2; }", [G, g1["w"]])
            check(abs(st(pb, G)["h"] - g1["h"]) < 2, "Bob sees the bigger frame")
            shot(pa, "02_auto_group_resized")
            shot(pb, "03_bob_sees_resized")

            step("shrinking back with the same handle works; the boxes still stay (no clamping to the children)")
            h = handle(pa, G, "se")
            drag(pa, h["x"], h["y"], h["x"] - 60, h["y"] - 30, steps=8)
            g2 = st(pa, G)
            check(abs(g2["w"] - g1["w"] + 60) <= 2 and abs(g2["h"] - g1["h"] + 30) <= 2, f"smaller by (60, 30): {g2['w']}x{g2['h']}")

            step("Ctrl+Z (twice) undoes the shrink and the first resize: the auto-size group is back; Ctrl+Y redoes")
            pa.keyboard.press("Control+z")
            pa.keyboard.press("Control+z")
            wait_js(pa, "id => !VT.app.model.doc.nodes[id].fixed", G)
            check(abs(st(pa, G)["w"] - g0["w"]) < 1.5 and abs(st(pa, G)["h"] - g0["h"]) < 1.5, "auto-size again, fitted to the boxes as before")
            wait_js(pb, "id => !VT.app.model.doc.nodes[id].fixed", G)
            pa.keyboard.press("Control+y")
            wait_js(pa, "id => VT.app.model.doc.nodes[id].fixed", G)
            check(abs(st(pa, G)["w"] - g1["w"]) < 1.5, "redo: the manual size again")

            step("a group nested in a manual frame: the top-left handle moves the top-left, the bottom-right corner stays (no offset)")
            pa.mouse.click(1300, 800)
            k3 = make_box(pa, 330, 600, "K3")
            F = None
            rclick(pa, 150, 520)
            before = set(pa.evaluate("Object.keys(VT.app.model.doc.nodes)"))
            choose(pa, "frame")  # a 320x200 manual frame whose top-left is at the click
            F = [i for i in pa.evaluate("Object.keys(VT.app.model.doc.nodes)") if i not in before][0]
            # the frame was created at the right-click: (150, 520) -> contains K3 (centre inside)? make sure by checking
            if parent(pa, k3) != F:
                rk3 = box(pa, k3)
                fr = box(pa, F)
                drag(pa, rk3["cx"], rk3["cy"], fr["x"] + 150, fr["y"] + 100, steps=10)
            check(parent(pa, k3) == F, "K3 is inside the manual frame")
            k4 = make_box(pa, 380, 640, "K4")
            if parent(pa, k4) != F:
                rk4 = box(pa, k4)
                fr = box(pa, F)
                drag(pa, rk4["cx"], rk4["cy"], fr["x"] + 230, fr["y"] + 130, steps=10)
            pa.mouse.click(1300, 800)
            H = group_boxes(pa, k3, k4)
            check(parent(pa, H) == F, "the new auto-size group sits inside the manual frame")
            select_group(pa, H)
            h0 = st(pa, H)
            nw = handle(pa, H, "nw")
            check(nw is not None, "the nested group shows its handles")
            drag(pa, nw["x"], nw["y"], nw["x"] - 40, nw["y"] - 20, steps=8)
            h1 = st(pa, H)
            check(h1["fixed"] and abs(h1["x"] - (h0["x"] - 40)) <= 2 and abs(h1["y"] - (h0["y"] - 20)) <= 2, f"top-left moved by (-40, -20): {h0} -> {h1}")
            check(abs((h1["x"] + h1["w"]) - (h0["x"] + h0["w"])) <= 2 and abs((h1["y"] + h1["h"]) - (h0["y"] + h0["h"])) <= 2, "bottom-right corner stayed")
            shot(pa, "04_nested_group_resized")

            step("an auto-size group inside a mind-map / grid group offers no handles (the layout draws it elsewhere)")
            pa.mouse.click(1300, 800)
            m1 = make_box(pa, 800, 150, "M1")
            m2 = make_box(pa, 950, 220, "M2")
            m3 = make_box(pa, 1100, 150, "M3")
            m4 = make_box(pa, 1250, 220, "M4")
            pa.mouse.click(1000, 800)
            inner = group_boxes(pa, m3, m4)
            pa.mouse.click(1000, 800)
            outer = group_boxes(pa, m1, m2)
            pa.mouse.click(1000, 800)
            ti, ro = title_center(pa, inner), box(pa, outer)
            drag(pa, ti["x"], ti["y"], ro["cx"], ro["cy"], steps=12)  # drop the inner group into the outer one
            check(parent(pa, inner) == outer, "the inner group was dropped into the outer group")
            pa.mouse.click(1000, 800)
            t = title_center(pa, outer)
            rclick(pa, t["x"], t["y"])
            choose(pa, "layout", "layout-grid")
            wait_js(pa, "f => VT.app.model.doc.nodes[f].layoutActive === 'grid' && !VT.app.model.anim", outer)
            check(parent(pa, inner) == outer, "the inner group is a child of the grid group")
            select_group(pa, inner)
            check(all(handle(pa, inner, c) is None for c in ("nw", "ne", "se", "sw")), "no handles for an auto-size group under a live layout")
            shot(pa, "05_no_handles_in_layout")

            # ================= curves =================
            step("Alice makes A, B and C and draws the straight line A -> B")
            # a clean second sheet is simpler than clearing this one: open it
            url2 = host.sheet_url(SHEET + "_curves")
            join(pa, url2, "Alice")
            join(pb, url2, "Bob")
            ia = make_box(pa, 250, 250, "A")
            ib = make_box(pa, 800, 480, "B")
            ic = make_box(pa, 800, 750, "C")
            wait_js(pb, "n => Object.keys(VT.app.model.doc.nodes).length === n", 3)
            pa.mouse.click(1350, 150)
            eid = draw_line(pa, ia, "B", "e")
            wait_js(pb, "id => !!VT.app.model.edge(id)", eid)
            check(pa.evaluate("id => VT.app.model.edge(id).route", eid) is None, "a plain new line has no route attribute")
            check(len(world_path(pa, eid)) <= 4, "straight: a short polyline")
            ps = world_path(pa, eid)
            mid = {"x": (ps[0]["x"] + ps[-1]["x"]) / 2, "y": (ps[0]["y"] + ps[-1]["y"]) / 2}
            sp = to_screen(pa, mid)
            pa.mouse.click(sp["x"], sp["y"])
            check(pa.evaluate("VT.app.sel.edgeIds()") == [eid], "clicking the straight line selects it")

            step("right-click the line -> 線の形 -> 曲線: a smooth curve for Alice AND Bob")
            rclick(pa, sp["x"], sp["y"])
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-menu .ctx-item')).map(i => i.dataset.key)")
            item(pa, "route").hover()
            keys = pa.evaluate("Array.from(document.querySelectorAll('.ctx-menu .ctx-item')).map(i => i.dataset.key)")
            check("route-straight" in keys and "route-ortho" in keys and "route-curve" in keys, f"線の形 offers 直線 / 直交 / 曲線: {keys}")
            choose(pa, "route", "route-curve")
            wait_edge(pb, eid, "e.route === 'curve'")
            check(pa.evaluate("id => VT.app.model.edge(id).route", eid) == "curve", "route = curve")
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                pi = path_info(p, eid)
                wp = world_path(p, eid)
                check(pi["curve"] and not pi["ortho"] and pi["n"] >= 12, f"{who}: a sampled curve ({pi['n']} points)")
                a, b = wp[0], wp[-1]
                bulge = max(dist_to_chord(q, a, b) for q in wp)
                check(bulge > 8, f"{who}: it really bends away from the straight chord (max {bulge:.1f})")
                # smooth: the turning angle between consecutive pieces is small everywhere
                ang = []
                for q0, q1, q2 in zip(wp, wp[1:], wp[2:]):
                    v1, v2 = (q1["x"] - q0["x"], q1["y"] - q0["y"]), (q2["x"] - q1["x"], q2["y"] - q1["y"])
                    n1, n2 = math.hypot(*v1), math.hypot(*v2)
                    if n1 > 1e-6 and n2 > 1e-6:
                        ang.append(math.acos(max(-1, min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2)))))
                check(max(ang) < 0.35, f"{who}: no corners (largest turn {math.degrees(max(ang)):.1f} deg)")
                check(wp[0]["x"] > 0 and abs(dom_pts(p, eid)[0]["x"] - wp[0]["x"]) < 0.01 and len(dom_pts(p, eid)) == len(wp), f"{who}: the drawn polyline is that path")
            rA = pa.evaluate("id => { const n = VT.app.model.node(id); return {x: n.x, y: n.y, w: n.w, h: n.h}; }", ia)
            rB = pa.evaluate("id => { const n = VT.app.model.node(id); return {x: n.x, y: n.y, w: n.w, h: n.h}; }", ib)
            wp = world_path(pa, eid)
            check(abs(wp[0]["x"] - (rA["x"] + rA["w"])) < 1.5 and rA["y"] - 1 <= wp[0]["y"] <= rA["y"] + rA["h"] + 1, f"it leaves A on A's border at {wp[0]}")
            ex = wp[-1]
            on_b = (abs(ex["x"] - rB["x"]) < 1.5 or abs(ex["y"] - rB["y"]) < 1.5 or abs(ex["x"] - rB["x"] - rB["w"]) < 1.5 or abs(ex["y"] - rB["y"] - rB["h"]) < 1.5)
            check(on_b, f"it arrives on B's border at {ex}")
            shot(pa, "06_curve")
            shot(pb, "07_bob_sees_curve")

            step("hit test: the curve is clickable on the curve, not on the straight chord where they are far apart")
            pa.mouse.click(1350, 150)
            check(pa.evaluate("VT.app.sel.edgeIds()") == [], "deselected")
            q = wp[len(wp) // 4]
            sq = to_screen(pa, q)
            pa.mouse.click(sq["x"], sq["y"])
            check(pa.evaluate("VT.app.sel.edgeIds()") == [eid], "clicking on the curve selects the line")

            step("selected: one round handle in the middle; dragging it pulls the curve through the pointer (waypoint), Bob sees it")
            pa.mouse.click(sq["x"], sq["y"])
            hs = seg_handles(pa)
            check(len(hs) == 1 and hs[0]["axis"] == "c" and hs[0]["seg"] == -1, f"a round handle in the middle: {hs}")
            before_path = world_path(pa, eid)
            target = {"x": hs[0]["x"] + 10, "y": hs[0]["y"] + 120}
            drag(pa, hs[0]["x"], hs[0]["y"], target["x"], target["y"], steps=10)
            e = pa.evaluate("id => VT.app.model.edge(id)", eid)
            check(isinstance(e.get("waypoints"), list) and len(e["waypoints"]) == 1, f"one waypoint stored: {e.get('waypoints')}")
            wpx = e["waypoints"][0]
            wp2 = world_path(pa, eid)
            check(min(math.hypot(q_["x"] - wpx["x"], q_["y"] - wpx["y"]) for q_ in wp2) < 3, "the curve passes through the waypoint")
            check(max(dist_to_chord(q_, wp2[0], wp2[-1]) for q_ in wp2) > max(dist_to_chord(q_, before_path[0], before_path[-1]) for q_ in before_path), "the curve bends further")
            wait_edge(pb, eid, "Array.isArray(e.waypoints) && e.waypoints.length === 1")
            check(len(world_path(pb, eid)) == len(wp2), "Bob sees the same path")
            shot(pa, "08_curve_bent")
            hs2 = seg_handles(pa)
            check(len(hs2) == 1 and hs2[0]["seg"] == 0, f"the handle now sits on the waypoint: {hs2}")
            pa.keyboard.press("Control+z")
            wait_edge(pa, eid, "!e.waypoints")
            check(len(world_path(pa, eid)) == len(before_path) and abs(world_path(pa, eid)[5]["x"] - before_path[5]["x"]) < 0.01, "Ctrl+Z: the automatic curve is back")
            pa.keyboard.press("Control+y")
            wait_edge(pa, eid, "Array.isArray(e.waypoints) && e.waypoints.length === 1")

            step("a label sits on the middle of the curve")
            pi = path_info(pa, eid)
            wpb = world_path(pa, eid)
            a, b = wpb[0], wpb[-1]
            far = max(wpb, key=lambda p_: dist_to_chord(p_, a, b))
            far_d = dist_to_chord(far, a, b)
            check(far_d > 60, f"the bent curve is {far_d:.0f} away from its chord")
            dx, dy = b["x"] - a["x"], b["y"] - a["y"]
            L = math.hypot(dx, dy)
            nx, ny = -dy / L, dx / L
            sgn = 1 if (far["x"] - a["x"]) * nx + (far["y"] - a["y"]) * ny > 0 else -1
            ch = to_screen(pa, {"x": far["x"] - sgn * nx * far_d, "y": far["y"] - sgn * ny * far_d})
            pa.mouse.click(1350, 150)
            pa.mouse.click(ch["x"], ch["y"])
            check(pa.evaluate("VT.app.sel.edgeIds()") == [], "hit test: the chord point far from the curve does not select the line")
            sf = to_screen(pa, far)
            pa.mouse.click(sf["x"], sf["y"])
            check(pa.evaluate("VT.app.sel.edgeIds()") == [eid], "hit test: the curve itself does")
            pa.keyboard.press("Enter")
            wait_editor(pa)
            pa.keyboard.type("lbl")
            pa.keyboard.press("Enter")
            time.sleep(0.2)
            lab = pa.evaluate(
                """id => { const g = document.querySelector(`#layer-edges .edge[data-edge-id="${id}"]`); const t = g.querySelector('.edge-label');
                    if (!t) return null; const r = t.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", eid)
            exp = to_screen(pa, {"x": pi["mx"], "y": pi["my"]})
            check(lab is not None and math.hypot(lab["x"] - exp["x"], lab["y"] - exp["y"]) < 25, f"label at the path middle {lab} ~ {exp}")

            step("経路を自動に戻す drops the waypoint")
            sq2 = to_screen(pa, world_path(pa, eid)[len(world_path(pa, eid)) // 4])
            rclick(pa, sq2["x"], sq2["y"])
            choose(pa, "route", "route-auto")
            wait_edge(pa, eid, "!e.waypoints")
            check(path_info(pa, eid)["curve"], "still a curve")

            step("drag the end handle onto C: the curved line is reconnected (still route curve)")
            pa.mouse.click(1350, 150)
            sq3 = to_screen(pa, world_path(pa, eid)[len(world_path(pa, eid)) // 4])
            pa.mouse.click(sq3["x"], sq3["y"])
            check(pa.evaluate("VT.app.sel.edgeIds()") == [eid], "selected again")
            eh = end_handle(pa, eid, "to")
            check(eh is not None, "the 'to' end handle is there")
            c = box(pa, ic)
            drag(pa, eh["x"], eh["y"], c["cx"], c["cy"], steps=14)
            wait_edge(pa, eid, f"e.to.nodeId === '{ic}'")
            e = pa.evaluate("id => VT.app.model.edge(id)", eid)
            check(e["route"] == "curve" and path_info(pa, eid)["curve"], "reconnected, still a curve")
            rC = pa.evaluate("id => { const n = VT.app.model.node(id); return {x: n.x, y: n.y, w: n.w, h: n.h}; }", ic)
            wp3 = world_path(pa, eid)
            ex = wp3[-1]
            check(rC["x"] - 1.5 <= ex["x"] <= rC["x"] + rC["w"] + 1.5 and rC["y"] - 1.5 <= ex["y"] <= rC["y"] + rC["h"] + 1.5, f"it now arrives at C {ex}")
            wait_edge(pb, eid, f"e.to.nodeId === '{ic}'")
            shot(pa, "09_curve_reconnected")

            step("the arrowhead follows the end of the curve")
            ar = pa.evaluate(
                """id => { const g = document.querySelector(`#layer-edges .edge[data-edge-id="${id}"]`); const a = g.querySelector('.arrow');
                    const b = a.getBBox(); return {x: b.x + b.width / 2, y: b.y + b.height / 2, d: a.getAttribute('d')}; }""", eid)
            wp3 = world_path(pa, eid)
            check(ar["d"] and math.hypot(ar["x"] - wp3[-1]["x"], ar["y"] - wp3[-1]["y"]) < 14, f"the arrowhead is at the line's end: {ar}")

            step("switching 線の形 -> 直線 gives the straight line again; -> 曲線 once more")
            sq4 = to_screen(pa, world_path(pa, eid)[len(world_path(pa, eid)) // 4])
            rclick(pa, sq4["x"], sq4["y"])
            choose(pa, "route", "route-straight")
            wait_edge(pa, eid, "e.route === 'straight'")
            check(len(world_path(pa, eid)) <= 4, "straight again")

            step("sheet setting: 表示 -> 新しい線は最初から曲線にする; the next line (Bob draws it) is route 'curve'")
            pa.mouse.click(1350, 150)
            rclick(pa, 1350, 150)
            item(pa, "view").hover()
            keys = pa.evaluate("Array.from(document.querySelectorAll('.ctx-menu .ctx-item')).map(i => i.dataset.key)")
            check("newstraight" in keys and "neworth" in keys and "newcurve" in keys, f"the setting has three choices: {keys}")
            choose(pa, "view", "newcurve")
            wait_js(pb, "() => VT.app.newEdgeRoute() === 'curve'")
            wait_js(pb, "id => !!VT.app.model.edge(id)", eid)
            e2 = draw_line(pb, ib, "C", "s")
            check(pb.evaluate("id => VT.app.model.edge(id).route", e2) == "curve", "Bob's new line has route 'curve'")
            wait_edge(pa, e2, "e.route === 'curve'")
            check(path_info(pa, e2)["curve"], "and is drawn as a curve")
            rclick(pa, 1350, 150)
            item(pa, "view").hover()
            on = pa.evaluate("""() => { const m = {}; document.querySelectorAll('.ctx-menu .ctx-item').forEach(i => { const c = i.querySelector('.ctx-check'); if (c) m[i.dataset.key] = c.textContent.includes('✓'); }); return m; }""")
            check(on.get("newcurve") and not on.get("neworth") and not on.get("newstraight"), f"only 曲線 is checked: {on}")
            pa.keyboard.press("Escape")
            reload(pa)
            wait_js(pa, "() => VT.app.synced && VT.app.newEdgeRoute() === 'curve'")
            check(path_info(pa, e2)["curve"], "after a reload the curve is still drawn and the setting kept")
            shot(pa, "10_after_reload")
            # back to straight, so the setting does not leak (it is per sheet anyway)
            rclick(pa, 1350, 150)
            choose(pa, "view", "newcurve")
            wait_js(pa, "() => VT.app.newEdgeRoute() === 'straight'")

            check(not errors, f"no console/page errors: {errors}")
            print("S7 frame-resize + curve E2E: PASS", flush=True)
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
