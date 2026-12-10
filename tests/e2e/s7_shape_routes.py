"""S7 E2E: STRAIGHT, ORTHOGONAL and CURVED lines attached to marks (a diagonal line, a polygon) end ON the mark. Two people,
real mouse (review A R1: an orthogonal / curved line ended at the middle of the mark's bounding-box side, 106 px off a
diagonal line).

On the sheet: Alice draws a diagonal line and a triangle with the tool palette and two boxes. She draws lines with the mouse:
box -> diagonal line (from the box's handle onto the stroke), triangle -> box (from the mark's link handle), line -> triangle
(mark to mark). Each is switched by right-click -> 線の形 to 直交 and to 曲線: the ends stay on the outline (straight, orthogonal,
curved), an orthogonal line keeps every segment horizontal / vertical, Bob computes the same path. With the sheet setting
「新しい線は最初から直交にする」 a new line to the triangle is orthogonal from the start and ends on it.
Inside an image group: a memo and the marks over a picture, the same three shapes of line.
From a mark's OWN link handle (the one handle a mark shows, like the 4 handles of a box): dragging it draws a new line exactly
like on a box (the mark stays where it is), for a diagonal line and a filled polygon, on the sheet and inside an image group,
straight / 直交 / 曲線 (review: the mark's hit area was drawn over its link handle, the drag moved the mark instead).
From an inner node (a range of a memo's text, anchorId) to a diagonal line mark: the range end stays at its text row, the
mark end on the line, for all three shapes.

Run: .venv\\Scripts\\python tests/e2e/s7_shape_routes.py   (free port + temp data dir)
Screenshots go to tests/e2e/out/s7_shape_routes_*.png.
"""
import shutil
import sys
import tempfile

from playwright.sync_api import sync_playwright

from host import Host, join
from stage1_smoke import OUT, check, step
from stage3_attachments import PNG1
from stage3_groups import make_box
import s7_inner_node as inner

SHEET = "shaperoutes"
TOL = 1.5  # world units: an end this close to the outline is ON it
errors = []


def shot(page, name):
    p = OUT / f"s7_shape_routes_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def settle(page, ms=150):
    page.wait_for_timeout(ms)


def tool(page, key):
    page.locator(f'#tool-palette .tp-btn[data-tool="{key}"]').click()


def all_ids(page):
    return page.evaluate("() => Object.keys(VT.app.model.doc.nodes)")


def edge_ids(page):
    return page.evaluate("() => Object.keys(VT.app.model.doc.edges)")


def N(page, nid):
    return page.evaluate("id => { const n = VT.app.model.doc.nodes[id]; return n && {type: n.type, x: n.x, y: n.y, w: n.w, h: n.h, parent: n.parent}; }", nid)


def w2s(page, x, y):
    c = page.evaluate("() => VT.app.camera")
    return x * c["k"] + c["x"], y * c["k"] + c["y"]


def path(page, eid):
    return page.evaluate("id => { const p = VT.Geo.edgePoints(VT.app.model, VT.app.model.doc.edges[id]); return p && p.pts.map(q => [q.x, q.y]); }", eid)


def on_outline(page, nid, x, y):
    """Distance from world point (x, y) to the outline of mark nid."""
    return page.evaluate(
        "([id, x, y]) => { const n = VT.app.model.doc.nodes[id]; return VT.Shapes.nearestOnPath(VT.Shapes.world(n), VT.Shapes.isClosed(n), {x, y}).d; }", [nid, x, y])


def on_box(page, nid, x, y):
    """Distance from (x, y) to the border of box nid."""
    n = N(page, nid)
    dx = max(n["x"] - x, 0, x - n["x"] - n["w"])
    dy = max(n["y"] - y, 0, y - n["y"] - n["h"])
    if dx > 0 or dy > 0:
        return (dx * dx + dy * dy) ** 0.5
    return min(x - n["x"], n["x"] + n["w"] - x, y - n["y"], n["y"] + n["h"] - y)


def orthogonal(pts):
    return all(abs(a[0] - b[0]) < 1e-6 or abs(a[1] - b[1]) < 1e-6 for a, b in zip(pts, pts[1:]))


def same(p, q):
    return p is not None and q is not None and len(p) == len(q) and all(abs(a[0] - b[0]) < 0.01 and abs(a[1] - b[1]) < 0.01 for a, b in zip(p, q))


def handle(page, nid, anchor=None):
    """Screen centre of a node's handle: the given anchor, or (a mark) its one visible link handle."""
    return page.evaluate(
        """([id, a]) => { const hs = Array.from(document.querySelectorAll(`.handle[data-node-id="${id}"]`));
            const h = a ? hs.find(e => e.getAttribute('data-anchor') === a) : hs.find(e => e.style.display !== 'none');
            if (!h) return null; const r = h.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", [nid, anchor])


def draw_edge(page, nid, hover, anchor, to):
    """Hover the node, press its handle and drag onto the screen point `to`: a new line (its id)."""
    before = set(edge_ids(page))
    page.mouse.move(hover[0], hover[1], steps=3)
    h = handle(page, nid, anchor)
    check(h is not None, f"the handle of {nid} is there")
    page.mouse.move(h["x"], h["y"], steps=2)
    page.mouse.down()
    page.mouse.move((h["x"] + to[0]) / 2, (h["y"] + to[1]) / 2, steps=6)
    page.mouse.move(to[0], to[1], steps=8)
    page.mouse.up()
    page.wait_for_function("n => Object.keys(VT.app.model.doc.edges).length === n", arg=len(before) + 1)
    return [e for e in edge_ids(page) if e not in before][0]


def from_mark_handle(pa, pb, mark, hover, to, what):
    """Hover the mark, press its own link handle and drag onto the screen point `to`: a new line FROM the mark (its id).
    The mark does not move; Bob sees the line."""
    before = N(pa, mark)
    pa.mouse.move(hover[0], hover[1], steps=3)
    h = handle(pa, mark)
    check(h is not None, f"{what}: the mark shows a link handle")
    top = pa.evaluate("([x, y]) => { const e = document.elementFromPoint(x, y); return e && e.getAttribute('class'); }", [h["x"], h["y"]])
    check(top is not None and "handle" in top.split(), f"{what}: the topmost element at the mark's link handle is the handle: {top}")
    eid = draw_edge(pa, mark, hover, None, to)
    ed = pa.evaluate("id => VT.app.model.doc.edges[id]", eid)
    check(ed["from"]["nodeId"] == mark, f"{what}: the new line starts at the mark: {ed['from']} -> {ed['to']}")
    after = N(pa, mark)
    check(abs(after["x"] - before["x"]) < 0.01 and abs(after["y"] - before["y"]) < 0.01, f"{what}: the mark did not move: {before} -> {after}")
    pb.wait_for_function("id => !!VT.app.model.doc.edges[id]", arg=eid)
    return eid


def link_tool(page, src, to):
    """The palette's 線 tool: click the source (a mark's stroke / inside), then the target. A new line (its id).
    (The other way to start a line FROM a mark is its own link handle, like a box: steps 10-11, from_mark_handle.)"""
    before = set(edge_ids(page))
    tool(page, "link")
    page.mouse.move(src[0], src[1], steps=3)
    page.mouse.down()
    page.mouse.up()
    page.mouse.move((src[0] + to[0]) / 2, (src[1] + to[1]) / 2, steps=6)
    page.mouse.move(to[0], to[1], steps=6)
    page.mouse.down()
    page.mouse.up()
    page.wait_for_function("n => Object.keys(VT.app.model.doc.edges).length === n", arg=len(before) + 1)
    settle(page)
    return [e for e in edge_ids(page) if e not in before][0]


def mid_of(pts):
    """The point halfway along a polyline."""
    segs = [((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5 for a, b in zip(pts, pts[1:])]
    want, acc = sum(segs) / 2, 0
    for (a, b), d in zip(zip(pts, pts[1:]), segs):
        if acc + d >= want and d > 0:
            f = (want - acc) / d
            return a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f
        acc += d
    return pts[-1]


def set_route(pa, pb, eid, route, at=None):
    """Right-click the line (at its middle, or world point `at`) -> 線の形 -> route."""
    x, y = w2s(pa, *(at or mid_of(path(pa, eid))))
    pa.mouse.click(x, y, button="right")
    pa.wait_for_selector(".ctx-menu", state="visible", timeout=4000)
    check(pa.locator('.ctx-item[data-key="route"]').count() > 0, f"right-click on the line at ({x:.0f},{y:.0f}) opens the LINE menu")
    pa.locator('.ctx-item[data-key="route"]').first.hover()
    pa.locator(f'.ctx-item[data-key="route-{route}"]').first.click()
    want = None if route == "straight" else route
    pa.wait_for_function("([id, r]) => (VT.app.model.doc.edges[id].route || null) === r || (r === null && VT.app.model.doc.edges[id].route === 'straight')", arg=[eid, want])
    pb.wait_for_function("([id, r]) => (VT.app.model.doc.edges[id].route || null) === r || (r === null && VT.app.model.doc.edges[id].route === 'straight')", arg=[eid, want])
    pa.keyboard.press("Escape")
    settle(pa, 120)


def check_ends(pa, pb, eid, ends, route, what):
    """ends = (from_kind, from_id, to_kind, to_id), kind 'mark' / 'box'. Every end on its outline; ortho = orthogonal; Bob same."""
    pts = path(pa, eid)
    check(pts is not None and len(pts) >= 2, f"{what} [{route}]: the line has a path")
    fk, fid, tk, tid = ends
    for k, nid, p, which in ((fk, fid, pts[0], "start"), (tk, tid, pts[-1], "end")):
        d = on_outline(pa, nid, p[0], p[1]) if k == "mark" else on_box(pa, nid, p[0], p[1])
        check(d < TOL, f"{what} [{route}]: the {which} ({p[0]:.1f},{p[1]:.1f}) is ON the {k} (d={d:.2f})")
    if route == "ortho":
        check(orthogonal(pts), f"{what} [ortho]: every segment is horizontal / vertical: {[(round(a), round(b)) for a, b in pts]}")
    if route == "curve":
        check(len(pts) > 10, f"{what} [curve]: drawn as a curve ({len(pts)} points)")
    pb.wait_for_function("([id, n]) => { const p = VT.Geo.edgePoints(VT.app.model, VT.app.model.doc.edges[id]); return p && p.pts.length === n; }", arg=[eid, len(pts)])
    check(same(path(pb, eid), pts), f"{what} [{route}]: Bob computes the same path")


def three_routes(pa, pb, eid, ends, what):
    p0 = path(pa, eid)
    check_ends(pa, pb, eid, ends, "straight", what)
    for rt in ("ortho", "curve"):
        set_route(pa, pb, eid, rt)
        check_ends(pa, pb, eid, ends, rt, what)
    set_route(pa, pb, eid, "straight")
    check(same(path(pa, eid), p0), f"{what}: back to 直線, the straight path is the same as before")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7sr-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    pa = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport={"width": 1280, "height": 800})
            cb = browser.new_context(viewport={"width": 1280, "height": 800})
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, url, "Alice")
            join(pb, url, "Bob")
            pb.wait_for_function("document.querySelectorAll('#people .chip').length === 2")

            # ------------------------------------------------------------------ on the sheet
            step("1. Alice draws a DIAGONAL line, a TRIANGLE and two boxes")
            before = set(all_ids(pa))
            tool(pa, "draw-line")
            pa.mouse.move(500, 150)
            pa.mouse.down()
            pa.mouse.move(620, 270, steps=6)
            pa.mouse.move(750, 400, steps=6)
            pa.mouse.up()
            settle(pa)
            L = [i for i in all_ids(pa) if i not in before][0]
            check(N(pa, L)["type"] == "line", "a line mark")
            before = set(all_ids(pa))
            tool(pa, "draw-polygon")
            for x, y in [(850, 640), (1100, 430), (1130, 650)]:
                pa.mouse.click(x, y)
            pa.keyboard.press("Enter")
            settle(pa)
            P = [i for i in all_ids(pa) if i not in before][0]
            check(N(pa, P)["type"] == "polygon", "a polygon mark")
            pa.keyboard.press("Escape")
            pa.mouse.click(1220, 760)
            settle(pa, 500)  # a double-click right after a shape is finished is swallowed (shapetools.js quietUntil, 450 ms)
            A = make_box(pa, 440, 370, "A")  # its centre is beside the MIDDLE of the diagonal line (the review repro)
            pa.mouse.click(1220, 760)
            B = make_box(pa, 1000, 230, "B")
            pa.mouse.click(1220, 760)
            pb.wait_for_function("ids => ids.every(i => !!VT.app.model.doc.nodes[i])", arg=[L, P, A, B])

            step("2. box A -> the diagonal line (drag from A's handle onto the stroke): straight / 直交 / 曲線 all end ON the line")
            a = N(pa, A)
            e1 = draw_edge(pa, A, w2s(pa, a["x"] + a["w"] / 2, a["y"] + a["h"] / 2), "e", w2s(pa, 625, 275))
            ed = pa.evaluate("id => VT.app.model.doc.edges[id]", e1)
            check(ed["from"]["nodeId"] == A and ed["to"]["nodeId"] == L, f"the line goes A -> diagonal line: {ed['from']} -> {ed['to']}")
            three_routes(pa, pb, e1, ("box", A, "mark", L), "A -> line")
            shot(pa, "01_box_to_line")

            step("3. triangle -> box B (the 線 tool: click the triangle, then B): all three shapes end ON the triangle")
            b = N(pa, B)
            e2 = link_tool(pa, w2s(pa, 1030, 600), w2s(pa, b["x"] + b["w"] / 2, b["y"] + b["h"] / 2))
            ed = pa.evaluate("id => VT.app.model.doc.edges[id]", e2)
            check(ed["from"]["nodeId"] == P and ed["to"]["nodeId"] == B, f"the line goes triangle -> B: {ed['from']} -> {ed['to']}")
            three_routes(pa, pb, e2, ("mark", P, "box", B), "triangle -> B")

            step("4. diagonal line -> triangle (mark to mark): all three shapes end ON both marks")
            e3 = link_tool(pa, w2s(pa, 625, 275), w2s(pa, 1030, 600))
            ed = pa.evaluate("id => VT.app.model.doc.edges[id]", e3)
            check(ed["from"]["nodeId"] == L and ed["to"]["nodeId"] == P, f"the line goes line -> triangle: {ed['from']} -> {ed['to']}")
            three_routes(pa, pb, e3, ("mark", L, "mark", P), "line -> triangle")

            step("5. the ends follow a moved mark (orthogonal and curved)")
            set_route(pa, pb, e1, "ortho")
            set_route(pa, pb, e2, "curve")
            pa.mouse.click(*w2s(pa, 680, 330))  # on the stroke of the diagonal line
            check(page_sel(pa) == [L], f"the diagonal line is selected: {page_sel(pa)}")
            sx, sy = w2s(pa, 680, 330)
            pa.mouse.move(sx, sy)
            pa.mouse.down()
            pa.mouse.move(sx - 20, sy + 30, steps=5)
            pa.mouse.move(sx - 40, sy + 60, steps=5)
            pa.mouse.up()
            settle(pa)
            check(N(pa, L)["y"] > 150 + 30, "the line moved")
            check_ends(pa, pb, e1, ("box", A, "mark", L), "ortho", "A -> moved line")
            check_ends(pa, pb, e2, ("mark", P, "box", B), "curve", "triangle -> B")
            shot(pa, "02_moved")
            pa.keyboard.press("Control+z")
            settle(pa, 250)

            step("6. 新しい線は最初から直交にする: a new line A -> triangle is orthogonal and ends ON the triangle")
            pa.mouse.click(1220, 760, button="right")
            pa.wait_for_selector(".ctx-menu", state="visible", timeout=4000)
            pa.locator('.ctx-item[data-key="view"]').first.hover()
            pa.locator('.ctx-item[data-key="neworth"]').first.click()
            pa.wait_for_function("() => VT.app.newEdgeRoute() === 'ortho'")
            pa.keyboard.press("Escape")
            pa.mouse.click(1220, 760)
            a = N(pa, A)
            e4 = draw_edge(pa, A, w2s(pa, a["x"] + a["w"] / 2, a["y"] + a["h"] / 2), "s", w2s(pa, 1030, 600))
            check(pa.evaluate("id => VT.app.model.doc.edges[id].route", e4) == "ortho", "the new line is orthogonal from the start")
            check_ends(pa, pb, e4, ("box", A, "mark", P), "ortho", "A -> triangle (new, 直交)")
            shot(pa, "03_sheet_routes")

            # ------------------------------------------------------------------ inside an image group
            step("7. a picture as an image group: a memo, a diagonal line and a triangle over it")
            pa.mouse.click(1220, 760)
            pa.set_input_files("#attach-input", {"name": "figure.png", "mimeType": "image/png", "buffer": PNG1})
            pa.wait_for_function("() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'image')", timeout=8000)
            G = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.doc.nodes[i].type === 'image')")
            pa.wait_for_selector("#imgg-btn", state="visible", timeout=4000)
            # move the picture to an empty place (bottom left) by dragging it
            g = N(pa, G)
            gx, gy = w2s(pa, g["x"] + g["w"] / 2, g["y"] + g["h"] / 2)
            tx, ty = 260, 580
            pa.mouse.move(gx, gy)
            pa.mouse.down()
            pa.mouse.move((gx + tx) / 2, (gy + ty) / 2, steps=6)
            pa.mouse.move(tx, ty, steps=6)
            pa.mouse.up()
            settle(pa)
            pa.click("#imgg-btn")
            pa.wait_for_function("id => { const n = VT.app.model.doc.nodes[id]; return n.type === 'group' && n.imgg; }", arg=G)
            g = N(pa, G)
            sx, sy = w2s(pa, g["x"], g["y"])
            before = set(all_ids(pa))
            tool(pa, "draw-line")
            pa.mouse.move(sx + 120, sy + 20)
            pa.mouse.down()
            pa.mouse.move(sx + 170, sy + 100, steps=5)
            pa.mouse.move(sx + 220, sy + 180, steps=5)
            pa.mouse.up()
            settle(pa)
            GL = [i for i in all_ids(pa) if i not in before][0]
            before = set(all_ids(pa))
            tool(pa, "draw-polygon")
            for dx, dy in [(250, 150), (300, 30), (310, 170)]:
                pa.mouse.click(sx + dx, sy + dy)
            pa.keyboard.press("Enter")
            settle(pa)
            GP = [i for i in all_ids(pa) if i not in before][0]
            before = set(all_ids(pa))
            tool(pa, "kind-memo")
            pa.mouse.click(sx + 50, sy + 100)
            pa.keyboard.type("ここ")
            settle(pa, 250)
            pa.mouse.click(1220, 760)
            GM = [i for i in all_ids(pa) if i not in before][0]
            for nid, kind in ((GL, "line"), (GP, "polygon"), (GM, None)):
                n = N(pa, nid)
                check(n["parent"] == G and (kind is None or n["type"] == kind), f"{kind or 'memo'} is a child of the image group: {n}")

            step("8. memo -> diagonal line, line -> triangle inside the picture: straight / 直交 / 曲線 end ON the marks")
            pa.mouse.click(1220, 760, button="right")  # the sheet setting back to straight
            pa.wait_for_selector(".ctx-menu", state="visible", timeout=4000)
            pa.locator('.ctx-item[data-key="view"]').first.hover()
            pa.locator('.ctx-item[data-key="neworth"]').first.click()
            pa.wait_for_function("() => VT.app.newEdgeRoute() !== 'ortho'")
            pa.keyboard.press("Escape")
            pa.mouse.click(1220, 760)
            m = N(pa, GM)
            e5 = draw_edge(pa, GM, w2s(pa, m["x"] + m["w"] / 2, m["y"] + m["h"] / 2), "e", (sx + 170, sy + 100))
            ed = pa.evaluate("id => VT.app.model.doc.edges[id]", e5)
            check(ed["from"]["nodeId"] == GM and ed["to"]["nodeId"] == GL, f"memo -> line: {ed['from']} -> {ed['to']}")
            three_routes(pa, pb, e5, ("box", GM, "mark", GL), "memo -> line (image group)")
            e6 = link_tool(pa, (sx + 170, sy + 100), (sx + 288, sy + 120))
            ed = pa.evaluate("id => VT.app.model.doc.edges[id]", e6)
            check(ed["from"]["nodeId"] == GL and ed["to"]["nodeId"] == GP, f"line -> triangle: {ed['from']} -> {ed['to']}")
            three_routes(pa, pb, e6, ("mark", GL, "mark", GP), "line -> triangle (image group)")
            # the picture (the group) -> its own line mark: the group's end leaves toward the inside, the mark end is on the line
            e8 = link_tool(pa, (sx + 300, sy + 190), (sx + 170, sy + 100))
            ed = pa.evaluate("id => VT.app.model.doc.edges[id]", e8)
            check(ed["from"]["nodeId"] == G and ed["to"]["nodeId"] == GL, f"picture -> its line mark: {ed['from']} -> {ed['to']}")
            three_routes(pa, pb, e8, ("box", G, "mark", GL), "picture -> its own line mark")
            set_route(pa, pb, e5, "ortho")
            set_route(pa, pb, e6, "curve")
            shot(pa, "04_image_group")

            # ------------------------------------------------------------------ from an inner node (a range of a memo's text)
            step("9. (another sheet) a memo with an inner node BETA; a line from the range to a diagonal line mark")
            url2 = host.sheet_url(SHEET + "2")
            join(pa, url2, "Alice")
            join(pb, url2, "Bob")
            memo = inner.make(pa, "create-memo", 330, 200)
            text = "first line here\nsecond BETA line"
            pa.keyboard.type(text.split("\n")[0])
            pa.keyboard.press("Shift+Enter")
            pa.keyboard.type(text.split("\n")[1])
            inner.commit(pa)
            pa.mouse.dblclick(*inner.center_of(pa, memo))
            inner.wait_editor(pa)
            inner.select_keys(pa, text.index("BETA"), 4)
            inner.make_inner(pa)
            inner.commit(pa)
            iid = pa.evaluate("id => (VT.app.model.doc.contents[VT.app.model.doc.nodes[id].contentId].text.match(/\\{@([a-z0-9]+)\\}/) || [])[1]", memo)
            check(bool(iid), f"the memo has an inner node: {iid}")
            before = set(all_ids(pa))
            tool(pa, "draw-line")
            pa.mouse.move(700, 150)
            pa.mouse.down()
            pa.mouse.move(800, 275, steps=5)
            pa.mouse.move(900, 400, steps=5)
            pa.mouse.up()
            settle(pa)
            IL = [i for i in all_ids(pa) if i not in before][0]
            pa.keyboard.press("Escape")
            pa.mouse.click(1100, 700)
            settle(pa, 500)
            pa.mouse.click(*inner.center_of(pa, memo))
            hh = pa.evaluate("""id => { const r = document.querySelector(`.node[data-node-id="${id}"] .inner-handle[data-end="r"]`).getBoundingClientRect();
                return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", memo)
            before_e = set(edge_ids(pa))
            pa.mouse.move(hh["x"], hh["y"], steps=3)
            pa.mouse.down()
            pa.mouse.move(760, 240, steps=10)
            pa.mouse.move(800, 275, steps=10)
            pa.mouse.up()
            pa.wait_for_function("n => Object.keys(VT.app.model.doc.edges).length === n", arg=len(before_e) + 1)
            e7 = [e for e in edge_ids(pa) if e not in before_e][0]
            ed = pa.evaluate("id => VT.app.model.doc.edges[id]", e7)
            check(ed["from"]["nodeId"] == memo and ed["from"].get("anchorId") == iid and ed["to"]["nodeId"] == IL, f"range -> line mark: {ed['from']} -> {ed['to']}")
            hl = inner.hls(pa, memo, iid)[0]
            row = hl["ly"] - 1 + (hl["lh"] + 2) / 2
            for rt in ("straight", "ortho", "curve"):
                if rt != "straight":
                    set_route(pa, pb, e7, rt)
                check_ends(pa, pb, e7, ("box", memo, "mark", IL), rt, "inner node BETA -> line")
                ok, info = inner.end_on_text_row(pa, e7, "from", memo, row)
                check(ok, f"inner node BETA -> line [{rt}]: the range end stays on the memo border at the BETA row: {info}")
            shot(pa, "05_inner_node")

            # ------------------------------------------------------------------ from a mark's own link handle
            step("10. (another sheet) drag from the LINK HANDLE of a diagonal line and of a filled polygon: a new line, like a box")
            url3 = host.sheet_url(SHEET + "3")
            join(pa, url3, "Alice")
            join(pb, url3, "Bob")
            before = set(all_ids(pa))
            tool(pa, "draw-line")
            pa.mouse.move(200, 120)
            pa.mouse.down()
            pa.mouse.move(290, 210, steps=5)
            pa.mouse.move(380, 300, steps=5)
            pa.mouse.up()
            settle(pa)
            HL = [i for i in all_ids(pa) if i not in before][0]
            before = set(all_ids(pa))
            tool(pa, "draw-polygon")
            for x, y in [(560, 120), (760, 140), (650, 330)]:
                pa.mouse.click(x, y)
            pa.keyboard.press("Enter")
            settle(pa)
            HP = [i for i in all_ids(pa) if i not in before][0]
            check(N(pa, HL)["type"] == "line" and N(pa, HP)["type"] == "polygon", "a line mark and a polygon mark")
            check(pa.evaluate("id => !!document.querySelector(`.node[data-node-id='${id}'] .shape-fillhit`)", HP), "the polygon is filled (hit anywhere inside)")
            pa.keyboard.press("Escape")
            pa.mouse.click(1220, 760)
            settle(pa, 500)
            C = make_box(pa, 420, 560, "C")
            pa.mouse.click(1220, 760)
            pb.wait_for_function("ids => ids.every(i => !!VT.app.model.doc.nodes[i])", arg=[HL, HP, C])
            c = N(pa, C)
            to_c = w2s(pa, c["x"] + c["w"] / 2, c["y"] + c["h"] / 2)
            e9 = from_mark_handle(pa, pb, HL, (250, 170), to_c, "line's link handle -> C")
            check(pa.evaluate("id => VT.app.model.doc.edges[id].to.nodeId", e9) == C, "line -> C")
            three_routes(pa, pb, e9, ("mark", HL, "box", C), "line's link handle -> C")
            pa.mouse.click(1220, 760)
            e10 = from_mark_handle(pa, pb, HP, (680, 200), to_c, "polygon's link handle -> C")
            check(pa.evaluate("id => VT.app.model.doc.edges[id].to.nodeId", e10) == C, "polygon -> C")
            three_routes(pa, pb, e10, ("mark", HP, "box", C), "polygon's link handle -> C")
            shot(pa, "06_from_handle_sheet")

            step("11. inside an image group: drag from the link handle of its line mark and of its polygon mark onto box C")
            pa.mouse.click(1220, 760)
            pa.set_input_files("#attach-input", {"name": "figure.png", "mimeType": "image/png", "buffer": PNG1})
            pa.wait_for_function("() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'image')", timeout=8000)
            G3 = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.doc.nodes[i].type === 'image')")
            pa.wait_for_selector("#imgg-btn", state="visible", timeout=4000)
            g = N(pa, G3)
            gx, gy = w2s(pa, g["x"] + g["w"] / 2, g["y"] + g["h"] / 2)
            tx, ty = 960, 560
            pa.mouse.move(gx, gy)
            pa.mouse.down()
            pa.mouse.move((gx + tx) / 2, (gy + ty) / 2, steps=6)
            pa.mouse.move(tx, ty, steps=6)
            pa.mouse.up()
            settle(pa)
            pa.click("#imgg-btn")
            pa.wait_for_function("id => { const n = VT.app.model.doc.nodes[id]; return n.type === 'group' && n.imgg; }", arg=G3)
            g = N(pa, G3)
            sx, sy = w2s(pa, g["x"], g["y"])
            before = set(all_ids(pa))
            tool(pa, "draw-line")
            pa.mouse.move(sx + 60, sy + 40)
            pa.mouse.down()
            pa.mouse.move(sx + 130, sy + 130, steps=5)
            pa.mouse.move(sx + 200, sy + 220, steps=5)
            pa.mouse.up()
            settle(pa)
            IGL = [i for i in all_ids(pa) if i not in before][0]
            before = set(all_ids(pa))
            tool(pa, "draw-polygon")
            for dx, dy in [(280, 40), (440, 60), (360, 250)]:
                pa.mouse.click(sx + dx, sy + dy)
            pa.keyboard.press("Enter")
            settle(pa)
            IGP = [i for i in all_ids(pa) if i not in before][0]
            pa.keyboard.press("Escape")
            pa.mouse.click(1220, 760)
            settle(pa, 500)
            for nid, kind in ((IGL, "line"), (IGP, "polygon")):
                n = N(pa, nid)
                check(n["parent"] == G3 and n["type"] == kind, f"{kind} is a child of the image group: {n}")
            e11 = from_mark_handle(pa, pb, IGL, (sx + 100, sy + 80), to_c, "image group: line's link handle -> C")
            check(pa.evaluate("id => VT.app.model.doc.edges[id].to.nodeId", e11) == C, "image group line -> C")
            three_routes(pa, pb, e11, ("mark", IGL, "box", C), "image group: line's link handle -> C")
            pa.mouse.click(1220, 760)
            e12 = from_mark_handle(pa, pb, IGP, (sx + 360, sy + 100), to_c, "image group: polygon's link handle -> C")
            check(pa.evaluate("id => VT.app.model.doc.edges[id].to.nodeId", e12) == C, "image group polygon -> C")
            three_routes(pa, pb, e12, ("mark", IGP, "box", C), "image group: polygon's link handle -> C")
            shot(pa, "07_from_handle_image_group")

            check(not errors, f"no page errors: {errors[:3]}")
            print("S7 SHAPE ROUTES: OK", flush=True)
        except Exception as e:  # noqa: BLE001
            print("FAILED:", e, flush=True)
            try:
                if pa:
                    shot(pa, "failure")
            except Exception:  # noqa: BLE001
                pass
            raise SystemExit(1)
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


def page_sel(page):
    return page.evaluate("() => Object.keys(VT.app.ui.selection.nodes)")


if __name__ == "__main__":
    run()
    sys.exit(0)
