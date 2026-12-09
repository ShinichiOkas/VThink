"""S6 E2E (slice E1): orthogonal lines. Alice and Bob.

A -> B is drawn straight, straight through the box X that sits between them. Alice right-clicks the line ->
線の形 -> 直交（折れ線）: for both users the line is a polyline of horizontal / vertical segments only and
goes AROUND X (no segment passes through any box). Selected, it shows square segment handles; Alice drags the
long middle segment sideways: on release the new corners are the line's waypoints (Bob sees the same path),
Ctrl+Z puts the automatic route back (both), Ctrl+Y bends it again. 経路を自動に戻す drops the waypoints. A
label stays on the middle of the (bent) path. Then Alice drags the line's end handle onto the top edge of C
(not onto a midpoint handle): the end sits at that position (anchor 'n', t about 0.233), the line is still
orthogonal, Bob sees it, and a reload keeps everything. A plain line (never switched) is still the straight
two-point line with no segment handles. Switching back to 直線 gives the straight line again.

Run: .venv\\Scripts\\python tests/e2e/s6_routing.py
Screenshots go to tests/e2e/out/s6o_*.png. Uses a free port and a temp data dir.
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join, reload
from stage1_smoke import OUT, check, edges, handle_center, node_by_text, step, wait_editor
from ux_menu_groups import choose, rclick

errors = []
SHEET = "routing"
VIEW = {"width": 1400, "height": 900}


def shot(page, name):
    p = OUT / f"s6o_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def make_box(page, x, y, text):
    page.mouse.dblclick(x, y)
    wait_editor(page)
    page.keyboard.type(text)
    page.keyboard.press("Enter")
    page.wait_for_function("document.getElementById('editor').style.display === 'none'")


def model_edge(page, eid):
    return page.evaluate("id => VT.app.model.edge(id)", eid)


def world_path(page, eid):
    """The line's points in world coordinates, as VT.Geo lays them out."""
    return page.evaluate("id => VT.Geo.edgePoints(VT.app.model, VT.app.model.edge(id)).pts", eid)


def rects(page, ids):
    return {k: page.evaluate("id => { const n = VT.app.model.node(id); return {x: n.x, y: n.y, w: n.w, h: n.h}; }", v) for k, v in ids.items()}


def dom_pts(page, eid):
    """The drawn polyline (the .line geometry carrier) in world coordinates."""
    return page.evaluate(
        """id => Array.from(document.querySelector(`#layer-edges .edge[data-edge-id="${id}"] .line`).points).map(p => ({x: p.x, y: p.y}))""", eid)


def orthogonal(pts):
    return all(abs(a["x"] - b["x"]) < 1e-6 or abs(a["y"] - b["y"]) < 1e-6 for a, b in zip(pts, pts[1:]))


def hits(a, b, r, shrink=0.5):
    """Does the (axis-aligned) segment a-b pass through the inside of rect r?"""
    x1, x2 = sorted((a["x"], b["x"]))
    y1, y2 = sorted((a["y"], b["y"]))
    return x1 < r["x"] + r["w"] - shrink and x2 > r["x"] + shrink and y1 < r["y"] + r["h"] - shrink and y2 > r["y"] + shrink


def crosses(pts, r):
    return any(hits(a, b, r) for a, b in zip(pts, pts[1:]))


def same_path(p, q):
    return len(p) == len(q) and all(abs(a["x"] - b["x"]) < 0.01 and abs(a["y"] - b["y"]) < 0.01 for a, b in zip(p, q))


def seg_handles(page, eid=None):
    """[{x, y, axis, seg}] of the visible segment handles (screen coordinates)."""
    return page.evaluate(
        """() => Array.from(document.querySelectorAll('#layer-edge-ends .edge-seg')).map(r => { const b = r.getBoundingClientRect();
            return {x: b.x + b.width / 2, y: b.y + b.height / 2, axis: r.getAttribute('data-axis'), seg: +r.getAttribute('data-seg'), id: r.getAttribute('data-edge-id')}; })""")


def end_handle(page, eid, end):
    return page.evaluate(
        """([id, end]) => { const c = document.querySelector(`#layer-edge-ends .edge-end[data-edge-id="${id}"][data-end="${end}"]`);
            if (!c) return null; const r = c.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", [eid, end])


def select_line(page, eid, at=0.35):
    e = [x for x in edges(page) if x["id"] == eid][0]
    pts = e["pts"]
    total = sum(abs(a["x"] - b["x"]) + abs(a["y"] - b["y"]) for a, b in zip(pts, pts[1:]))
    want, acc = total * at, 0
    for a, b in zip(pts, pts[1:]):
        d = abs(a["x"] - b["x"]) + abs(a["y"] - b["y"])
        if acc + d >= want and d > 0:
            f = (want - acc) / d
            x, y = a["x"] + (b["x"] - a["x"]) * f, a["y"] + (b["y"] - a["y"]) * f
            page.mouse.click(x, y)
            check(page.evaluate("VT.app.sel.edgeIds()") == [eid], f"clicking the line at ({x:.0f},{y:.0f}) selects it")
            return x, y
        acc += d
    raise AssertionError("line not found")


def wait_edge(page, eid, js, arg=None, timeout=5000):
    page.wait_for_function(f"""([id, arg]) => {{ const e = VT.app.model.edge(id); return !!e && ({js}); }}""", arg=[eid, arg], timeout=timeout)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s6o-")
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

            step("Alice makes A, X (in the way), B, C, D and draws the straight line A -> B right through X")
            make_box(pa, 250, 300, "A")
            make_box(pa, 550, 300, "X")
            make_box(pa, 850, 300, "B")
            make_box(pa, 250, 600, "C")
            make_box(pa, 850, 600, "D")
            ids = {t: node_by_text(pa, t)["id"] for t in "AXBCD"}
            a = node_by_text(pa, "A")
            pa.mouse.move(a["cx"], a["cy"], steps=3)
            h = handle_center(pa, ids["A"], "e")
            pa.mouse.move(h["x"], h["y"], steps=2)
            pa.mouse.down()
            b = node_by_text(pa, "B")
            pa.mouse.move(b["cx"] - 10, b["cy"] + 3, steps=14)
            pa.mouse.up()
            es = edges(pa)
            check(len(es) == 1, "1 line A -> B")
            eid = es[0]["id"]
            pb.wait_for_function(f"!!VT.app.model.edge('{eid}')")
            R = rects(pa, ids)
            check(model_edge(pa, eid).get("route") is None, "a new line has no route attribute (= straight)")
            check(len(world_path(pa, eid)) == 2, "straight: a two-point line (nothing else changed for existing lines)")
            check(crosses(world_path(pa, eid), R["X"]), "the straight line really goes through X (precondition)")
            pa.mouse.click(1250, 800)
            select_line_pt = pa.evaluate("(() => { const p = VT.Geo.edgePoints(VT.app.model, VT.app.model.edge('%s')); return {x: p.pts[0].x + 40, y: p.pts[0].y}; })()" % eid)
            # a spot on the line between A and X (screen == world at the default camera)
            cam = pa.evaluate("({x: VT.app.camera.x, y: VT.app.camera.y, k: VT.app.camera.k})")
            sx, sy = cam["x"] + select_line_pt["x"] * cam["k"], cam["y"] + select_line_pt["y"] * cam["k"]
            pa.mouse.click(sx, sy)
            check(pa.evaluate("VT.app.sel.edgeIds()") == [eid], "clicking the straight line selects it")
            check(len(seg_handles(pa)) == 0, "a straight line shows no segment handles")
            shot(pa, "01_straight_through_X")

            step("right-click -> 線の形 -> 直交（折れ線）: the line goes around X, every segment horizontal / vertical")
            rclick(pa, sx, sy)
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check("線の形" in labels, f"the line menu has 線の形: {labels}")
            choose(pa, "route", "route-ortho")
            wait_edge(pb, eid, "e.route === 'ortho'")
            check(model_edge(pa, eid)["route"] == "ortho", "route = ortho (Alice)")
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                wp = world_path(p, eid)
                check(len(wp) >= 4 and orthogonal(wp), f"{who}: orthogonal path with bends: {[(round(q['x']), round(q['y'])) for q in wp]}")
                check(same_path(dom_pts(p, eid), wp), f"{who}: the drawn polyline is that path")
                for t in "AXBCD":
                    inner = [q for q in wp[1:-1]]  # the meeting points p1 / p2 sit on the end boxes' borders; the rest stays clear
                    if t in "AB":
                        check(not crosses(wp[1:-1], R[t]), f"{who}: the line stays out of {t} apart from its own ends")
                    else:
                        check(not crosses(inner, R[t]) and not crosses(wp, R[t]), f"{who}: the line does not touch {t}")
                check(not crosses(wp, R["X"]), f"{who}: the line goes AROUND X (no segment inside X)")
            auto_path = world_path(pa, eid)
            shot(pa, "02_ortho_around_X")
            shot(pb, "03_bob_sees_ortho")

            step("selected, the ortho line shows square segment handles (a straight one did not)")
            click_x, click_y = select_line(pa, eid, 0.5)
            hs = seg_handles(pa)
            check(len(hs) >= 1, f"segment handles on the selected ortho line: {hs}")
            check(len(seg_handles(pb)) == 0, "Bob (line not selected on his side) sees none")
            hz = sorted([x for x in hs if x["axis"] == "h"], key=lambda x: abs(x["y"] - R["A"]["y"] - R["A"]["h"] / 2), reverse=True)
            check(len(hz) >= 1, "there is a long horizontal segment (above or below X)")
            top = hz[0]

            step("Alice drags that segment sideways by 90px: waypoints appear, Bob sees the same path; ONE Ctrl+Z restores the automatic route")
            dy = -90 if top["y"] < 300 else 90
            pa.mouse.move(top["x"], top["y"], steps=3)
            pa.mouse.down()
            pa.mouse.move(top["x"] + 25, top["y"] + dy / 2, steps=6)  # x drift must not matter: it only moves sideways
            pa.mouse.move(top["x"] + 25, top["y"] + dy, steps=6)
            check(model_edge(pa, eid).get("waypoints") is None, "nothing is written to the document while dragging")
            during = [q for q in dom_pts(pa, eid)]
            check(orthogonal(during), "while dragging the line stays orthogonal")
            pb.wait_for_function(f"Array.from(document.querySelectorAll('#layer-locks .lock-tag[data-edge-id=\"{eid}\"] .lock-label')).some(t => t.textContent.startsWith('Alice'))")
            check(True, "Bob sees Alice's tag on the line while she bends it")
            shot(pb, "04_bob_sees_alice_bending")
            pa.mouse.up()
            wait_edge(pb, eid, "Array.isArray(e.waypoints) && e.waypoints.length >= 2")
            wpts = model_edge(pa, eid)["waypoints"]
            check(len(wpts) >= 2, f"waypoints stored: {wpts}")
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                wp = world_path(p, eid)
                check(orthogonal(wp) and same_path(dom_pts(p, eid), wp), f"{who}: bent path is orthogonal")
                check(not crosses(wp, R["X"]), f"{who}: still clear of X")
            bent = world_path(pa, eid)
            check(same_path(bent, world_path(pb, eid)), "Alice and Bob draw the identical bent path")
            far = max(abs(q["y"] - 300) for q in bent)
            check(far > max(abs(q["y"] - 300) for q in auto_path) + 40, f"the segment moved out by ~{abs(dy)}px (farthest y {far:.0f})")
            shot(pa, "05_bent")
            pa.keyboard.press("Control+z")
            wait_edge(pb, eid, "e.waypoints == null")
            check(model_edge(pa, eid).get("waypoints") is None and same_path(world_path(pa, eid), auto_path), "Ctrl+Z (one press): the automatic route is back (Alice and Bob)")
            check(same_path(world_path(pb, eid), auto_path), "Bob: automatic route back")
            pa.keyboard.press("Control+y")
            wait_edge(pb, eid, "Array.isArray(e.waypoints)")
            check(same_path(world_path(pa, eid), bent), "Ctrl+Y: bent again")

            step("a moved box: the hand-bent line follows (still orthogonal)")
            xb = node_by_text(pa, "B")
            pa.mouse.click(1250, 850)
            pa.mouse.move(xb["cx"], xb["cy"] - 5, steps=2)
            pa.mouse.down()
            pa.mouse.move(xb["cx"] + 60, xb["cy"] + 50, steps=8)
            pa.mouse.up()
            wp = world_path(pa, eid)
            check(orthogonal(wp), f"after moving B the line is still orthogonal ({len(wp)} points)")
            pa.keyboard.press("Control+z")  # box back
            check(same_path(world_path(pa, eid), bent), "Ctrl+Z puts B and the line back")

            step("a label stays on the middle of the bent path")
            lx, ly = select_line(pa, eid, 0.5)
            pa.mouse.dblclick(lx, ly)
            wait_editor(pa)
            pa.keyboard.type("calls")
            pa.keyboard.press("Enter")
            pa.wait_for_function("document.getElementById('editor').style.display === 'none'")
            pb.wait_for_function(f"VT.app.model.edge('{eid}').label === 'calls'")
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                mid = p.evaluate("id => { const q = VT.Geo.edgePoints(VT.app.model, VT.app.model.edge(id)); return {x: q.mx, y: q.my}; }", eid)
                lab = p.evaluate(
                    """id => { const g = document.querySelector(`#layer-edges .edge[data-edge-id="${id}"] .edge-label`), r = g.querySelector('.label-bg');
                        const m = r.getCTM(), bb = r.getBBox(); const q = new DOMPoint(bb.x + bb.width / 2, bb.y + bb.height / 2).matrixTransform(m);
                        const w = VT.app; return {x: (q.x - w.camera.x) / w.camera.k, y: (q.y - w.camera.y) / w.camera.k}; }""", eid)
                check(abs(lab["x"] - mid["x"]) < 1.5 and abs(lab["y"] - mid["y"]) < 1.5, f"{who}: label sits on the path midpoint ({lab['x']:.1f},{lab['y']:.1f}) vs ({mid['x']:.1f},{mid['y']:.1f})")

            step("経路を自動に戻す drops the waypoints; the line stays ortho")
            x, y = select_line(pa, eid, 0.15)
            rclick(pa, x, y)
            choose(pa, "route", "route-auto")
            wait_edge(pb, eid, "e.waypoints == null")
            check(model_edge(pa, eid)["route"] == "ortho" and same_path(world_path(pa, eid), auto_path), "waypoints gone, route still ortho, automatic path again")

            step("Alice drags the line's end handle onto the TOP EDGE of C (not a midpoint handle): the end sits at t ~ 0.233")
            select_line(pa, eid, 0.2)
            ht = end_handle(pa, eid, "to")
            c = node_by_text(pa, "C")
            tx, ty = c["x"] + 0.233 * c["w"], c["y"] + 2
            pa.mouse.move(ht["x"], ht["y"], steps=3)
            pa.mouse.down()
            pa.mouse.move(tx + 60, ty - 70, steps=10)
            pa.mouse.move(tx, ty, steps=8)
            check(pa.evaluate(f"!!document.querySelector('.node.drop-target[data-node-id=\"{ids['C']}\"]')"), "C is highlighted as the drop target")
            pa.mouse.up()
            wait_edge(pb, eid, f"e.to.nodeId === '{ids['C']}' && e.to.anchor === 'n'")
            to = model_edge(pa, eid)["to"]
            check(to["nodeId"] == ids["C"] and to["anchor"] == "n" and abs(to["t"] - 0.233) < 0.05, f"to = C / n / t={to.get('t')}")
            Rc = rects(pa, {"C": ids["C"]})["C"]
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                wp = world_path(p, eid)
                end = wp[-1]
                check(orthogonal(wp), f"{who}: still orthogonal with the end moved")
                check(abs(end["y"] - Rc["y"]) < 0.5 and abs(end["x"] - (Rc["x"] + to["t"] * Rc["w"])) < 0.5, f"{who}: the line ends on C's top edge at t ({end['x']:.1f},{end['y']:.1f})")
            shot(pa, "06_end_on_edge_t")
            pa.keyboard.press("Control+z")
            wait_edge(pb, eid, f"e.to.nodeId === '{ids['D']}' || e.to.nodeId === '{ids['B']}'")
            check(model_edge(pa, eid)["to"]["nodeId"] == ids["B"] and model_edge(pa, eid)["to"].get("t") is None, "Ctrl+Z: the end is back on B (no t)")
            pa.keyboard.press("Control+y")
            wait_edge(pb, eid, f"e.to.nodeId === '{ids['C']}'")

            step("bend the new Z-shaped path by hand again (waypoints), then drag its end onto D: a hand-bent route starts again automatically, ONE Ctrl+Z gives back end AND bends")
            select_line(pa, eid, 0.5)
            hz2 = [x for x in seg_handles(pa)]
            check(len(hz2) >= 1, f"a segment handle on the Z path: {hz2}")
            mx_, my_ = (50, 0) if hz2[0]["axis"] == "v" else (0, 50)  # a segment only moves sideways
            pa.mouse.move(hz2[0]["x"], hz2[0]["y"], steps=3)
            pa.mouse.down()
            pa.mouse.move(hz2[0]["x"] + mx_ / 2, hz2[0]["y"] + my_ / 2, steps=5)
            pa.mouse.move(hz2[0]["x"] + mx_, hz2[0]["y"] + my_, steps=5)
            pa.mouse.up()
            wait_edge(pb, eid, "Array.isArray(e.waypoints) && e.waypoints.length >= 2")
            wps2 = model_edge(pa, eid)["waypoints"]
            bent2 = world_path(pa, eid)
            check(orthogonal(bent2) and same_path(world_path(pb, eid), bent2), f"hand-bent again, same for Bob: waypoints {wps2}")
            select_line(pa, eid, 0.5)
            ht = end_handle(pa, eid, "to")
            dn = node_by_text(pa, "D")
            pa.mouse.move(ht["x"], ht["y"], steps=3)
            pa.mouse.down()
            pa.mouse.move(dn["cx"] - 40, dn["cy"] - 60, steps=10)
            pa.mouse.move(dn["cx"], dn["cy"], steps=8)
            pa.mouse.up()
            wait_edge(pb, eid, f"e.to.nodeId === '{ids['D']}'")
            check(model_edge(pa, eid).get("waypoints") is None, "end moved to another box: the old hand-bent route is dropped")
            check(orthogonal(world_path(pa, eid)), "still orthogonal (automatic route to D)")
            pa.keyboard.press("Control+z")
            wait_edge(pb, eid, f"e.to.nodeId === '{ids['C']}' && Array.isArray(e.waypoints)")
            check(model_edge(pa, eid)["waypoints"] == wps2 and same_path(world_path(pa, eid), bent2), "one Ctrl+Z: the end is back on C AND the bends are back")

            step("reload: route, t, waypoints and the label are still there; drawn path identical")
            before = world_path(pa, eid)
            reload(pa)
            pa.wait_for_function(f"!!VT.app.model.edge('{eid}')")
            e2 = model_edge(pa, eid)
            check(e2["route"] == "ortho" and e2["to"]["anchor"] == "n" and abs(e2["to"]["t"] - to["t"]) < 1e-9 and e2["label"] == "calls", f"persisted: {e2}")
            check(e2["waypoints"] == wps2, f"waypoints persisted: {e2.get('waypoints')}")
            check(same_path(world_path(pa, eid), before), "same path after the reload")
            shot(pa, "07_after_reload")

            step("a second, untouched line C -> D stays a straight two-point line")
            c2, d2 = node_by_text(pa, "C"), node_by_text(pa, "D")
            pa.mouse.click(1250, 850)
            pa.mouse.move(c2["cx"], c2["cy"], steps=3)
            h2 = handle_center(pa, ids["C"], "e")
            pa.mouse.move(h2["x"], h2["y"], steps=2)
            pa.mouse.down()
            pa.mouse.move(d2["cx"] - 10, d2["cy"] + 3, steps=12)
            pa.mouse.up()
            others = [k for k in pa.evaluate("Object.keys(VT.app.model.doc.edges)") if k != eid]
            check(len(others) == 1, "a second line exists")
            e3 = others[0]
            check(model_edge(pa, e3).get("route") is None and len(world_path(pa, e3)) == 2, "C -> D: no route attribute, straight two points")

            step("switching the first line back to 直線 gives the straight line again (and drops nothing else)")
            x, y = select_line(pa, eid, 0.2)
            rclick(pa, x, y)
            choose(pa, "route", "route-straight")
            wait_edge(pb, eid, "e.route === 'straight'")
            wp = world_path(pb, eid)
            check(len(wp) == 3 or len(wp) == 4, f"straight again (stub + line, {len(wp)} points)")
            check(model_edge(pa, eid)["to"]["anchor"] == "n" and model_edge(pa, eid)["label"] == "calls", "anchor and label kept")

            step("ortho also works for a group <-> its inner box and for a table row (no crash, orthogonal, a plain short line to the inner box)")
            pa.evaluate("ids => { VT.app.sel.clear(); VT.app.sel.add('node', ids.C); VT.app.sel.add('node', ids.D); VT.app.groupSelection(); }", ids)
            gid = pa.evaluate("Object.keys(VT.app.model.doc.nodes).filter(k => VT.app.model.doc.nodes[k].type === 'group')[0]")
            tb = pa.evaluate("() => { const id = VT.app.createTable(2, 2, {x: 1050, y: 250}); const P = VT.app.model.doc.parts; return Object.keys(P).filter(k => P[k].type === 'row')[0]; }")
            pa.evaluate("""([ids, gid, row]) => {
                VT.app.model.apply({type: 'addEdge', edge: {id: 'eg', from: {nodeId: gid, anchor: 'auto'}, to: {nodeId: ids.C, anchor: 'auto'}, label: '', dir: 'forward', route: 'ortho'}});
                VT.app.model.apply({type: 'addEdge', edge: {id: 'et', from: {nodeId: ids.B, anchor: 'auto'}, to: {nodeId: row, anchor: 'auto'}, label: '', dir: 'forward', route: 'ortho'}});
            }""", [ids, gid, tb])
            for k in ("eg", "et"):
                wp = world_path(pa, k)
                check(len(wp) >= 2 and orthogonal(wp), f"{k}: orthogonal ({len(wp)} points)")
            check(len(world_path(pa, "eg")) == 2, "group -> inner box: one short straight piece (no loop)")
            shot(pa, "08_group_and_table")

            step("no page errors")
            check(not errors, f"no console/page errors: {errors}")
            print("S6 routing E2E: PASS", flush=True)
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
