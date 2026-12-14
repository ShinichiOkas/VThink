"""S9 E2E: a line can end on another line (依頼 2026-12-14「エッジにもエッジをつなげられるようにして下さい。基本的には中点か、
エッジにテキストがある場合はそのボックスにつながるとよいです」). Real mouse, real keys.

  1. DRAW      for each shape of the line A -> B (straight, orthogonal, curve): drag from C's handle and let go on the line, away from
               its middle -> C's line ends on the MIDDLE of the drawn path (no new box); while dragging, the line under the pointer is
               marked and the preview goes to its middle. B moved -> the end follows. The line gets a text -> the end sits on the
               border of the text's box; the text is removed -> the middle again. Reload: the same.
  2. FILE      保存（JSON）-> ファイルから開く on an empty sheet: the same lines, drawn at the same places.
  3. RECONNECT the end handle of a line dragged onto another line / its text box and back onto a box; the line itself and a line that
               hangs on it are no target (no loop); Esc puts it back; Ctrl+Z once.
  4. FROM      a line drawn FROM a line: right click「線を引く…」, and the palette's 線 tool.
  5. DELETE    the line with lines on it: they go too, one Ctrl+Z brings all back; the same for a box at its end.
  6. COPY      Ctrl+C / Ctrl+V, 複製, the selection rectangle and 「選択部分を保存」 take lines on lines along, the copy hanging on the
               copy; a part without the target leaves the line out.
  7. TOGETHER  Bob sees it live; a curve bent by Alice: the line on it follows while she drags.
  8. PLACES    inside a group, and on an image group (the line is in front of the picture).
  9. GUEST     Bob joins through the shared link: he sees the line on the line, draws one himself, and the host sees it.
 10. UML       UML heads (triangle, diamond, open) at an end on a line's middle / text box; a line end on a cell of a table is unchanged.

Run: .venv\\Scripts\\python tests/e2e/s9_edge_to_edge.py [section ...]     (free port + temp data dir)
Screenshots: tests/e2e/out/s9edge_*.png
"""
import json
import math
import sys
from pathlib import Path

for _s in (sys.stdout, sys.stderr):  # Japanese messages on a cp932 console
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import join, reload
from lib import check, session, shot, step, wait_page_saved
from s6_invite import start_via_ui
from stage1_smoke import drag, edges, handle_center, node_by_text, nodes, on_border, wait_editor
from ux_menu_groups import choose, rclick

VIEW = (1280, 860)


# ---------- helpers ----------
def make_box(page, x, y, text):
    page.mouse.dblclick(x, y)
    wait_editor(page)
    page.keyboard.type(text)
    page.keyboard.press("Enter")
    page.wait_for_function("document.getElementById('editor').style.display === 'none'")
    page.mouse.click(1240, 840)  # empty: nothing selected
    return node_by_text(page, text)["id"]


def by_id(page, nid):
    return [n for n in nodes(page) if n["id"] == nid][0]


def edge(page, eid):
    r = [e for e in edges(page) if e["id"] == eid]
    return r[0] if r else None


def edge_ids(page):
    return page.evaluate("() => Object.keys(VT.app.model.doc.edges)")


def raw(page, eid):
    return page.evaluate("id => JSON.parse(JSON.stringify(VT.app.model.edge(id) || null))", eid)


def link(page, src, x, y, anchor="n", hold=None):
    """Drag from a midpoint handle of box `src` to (x, y); returns the new line's id. hold(): called before letting go."""
    before = set(edge_ids(page))
    b = by_id(page, src)
    page.mouse.move(b["cx"], b["cy"], steps=3)
    h = handle_center(page, src, anchor)
    page.mouse.move(h["x"], h["y"], steps=2)
    page.mouse.down()
    page.mouse.move(x, y, steps=10)
    if hold:
        hold()
    page.mouse.up()
    new = set(edge_ids(page)) - before
    check(len(new) == 1, f"one new line (got {len(new)})")
    return new.pop()


def along(e, f):
    """The point at fraction f of the length of line e (an entry of edges())."""
    p = e["pts"]
    seg = [math.hypot(p[i + 1]["x"] - p[i]["x"], p[i + 1]["y"] - p[i]["y"]) for i in range(len(p) - 1)]
    want = sum(seg) * f
    for i, d in enumerate(seg):
        if want <= d and d > 0:
            t = want / d
            return p[i]["x"] + (p[i + 1]["x"] - p[i]["x"]) * t, p[i]["y"] + (p[i + 1]["y"] - p[i]["y"]) * t
        want -= d
    return p[-1]["x"], p[-1]["y"]


def label_rect(page, eid):
    """The drawn box of a line's text (screen), or None."""
    return page.evaluate("""id => { const g = document.querySelector(`.edge[data-edge-id="${id}"] .edge-label`);
        if (!g || g.style.display === 'none') return null; const r = g.querySelector('.label-bg').getBoundingClientRect();
        return {x: r.x, y: r.y, w: r.width, h: r.height}; }""", eid)


def end_at(page, eid, end):
    e = edge(page, eid)
    return (e["x1"], e["y1"]) if end == "from" else (e["x2"], e["y2"])


def check_on_mid(page, eid, end, target, why, tol=1.0):
    x, y = end_at(page, eid, end)
    t = edge(page, target)
    check(label_rect(page, target) is None, f"{why}: the target line shows no text")
    check(math.hypot(x - t["mx"], y - t["my"]) <= tol, f"{why}: the end is on the middle of the line ({x:.1f},{y:.1f}) = ({t['mx']:.1f},{t['my']:.1f})")


def check_on_label(page, eid, end, target, why):
    x, y = end_at(page, eid, end)
    r = label_rect(page, target)
    check(r is not None and on_border(r, x, y, 1.6), f"{why}: the end is on the border of the text box ({x:.1f},{y:.1f}) {r}")


def set_label(page, eid, text):
    e = edge(page, eid)
    page.mouse.dblclick(e["mx"], e["my"])
    wait_editor(page)
    page.keyboard.press("Control+a")
    if text:
        for i, line in enumerate(text.split("\n")):
            if i:
                page.keyboard.press("Shift+Enter")
            page.keyboard.type(line)
    else:
        page.keyboard.press("Delete")
    page.keyboard.press("Escape")
    page.wait_for_function("document.getElementById('editor').style.display === 'none'")
    check(raw(page, eid)["label"] == text, f"the line's text is now {text!r}")
    page.mouse.click(1240, 840)


def set_route(page, eid, key):
    x, y = along(edge(page, eid), 0.3)
    rclick(page, x, y)
    choose(page, "route", key)
    page.mouse.click(1240, 840)


def move_box(page, nid, dx, dy):
    b = by_id(page, nid)
    drag(page, b["cx"], b["cy"], b["cx"] + dx, b["cy"] + dy)
    page.mouse.click(1240, 840)


def drawn(page):
    """Every line as drawn, in world units, without ids: comparable between sheets."""
    return page.evaluate("""() => { const m = VT.app.model, o = [];
        for (const id in m.doc.edges) { const e = m.doc.edges[id], p = VT.Geo.edgePoints(m, e);
            o.push([e.label || '', e.route || 'straight'].concat([p.x1, p.y1, p.x2, p.y2].map(v => Math.round(v)))); }
        return o.map(x => JSON.stringify(x)).sort(); }""")


# ---------- 1. draw, follow, text, reload ----------
ROUTES = [("straight", "route-straight"), ("ortho", "route-ortho"), ("curve", "route-curve")]


def sc_draw(s):
    for name, key in ROUTES:
        page = s.page(*VIEW)
        join(page, s.host.sheet_url("draw-" + name), "Alice")
        step(f"1. {name}: C's line is dropped on the line A -> B")
        a, b, c = make_box(page, 220, 260, "A"), make_box(page, 820, 420, "B"), make_box(page, 420, 660, "C")
        bb = by_id(page, b)
        ab = link(page, a, bb["cx"], bb["cy"] + (bb["h"] / 2 if key != "route-straight" else 0), "e")  # not straight: B's bottom side, so the middle is off the straight line
        page.mouse.click(1240, 840)
        set_route(page, ab, key)
        n0 = len(nodes(page))
        if key != "route-straight":
            e0 = edge(page, ab)
            off = math.hypot(e0["mx"] - (e0["x1"] + e0["x2"]) / 2, e0["my"] - (e0["y1"] + e0["y2"]) / 2)
            check(off > 15, f"{name}: the middle of the drawn path is not the middle between the ends ({off:.0f} px off)")
        x, y = along(edge(page, ab), 0.28)  # on the line, well away from its middle

        def mid_drag():
            cls = page.evaluate("id => document.querySelector(`.edge[data-edge-id=\"${id}\"]`).getAttribute('class')", ab)
            check("drop-target" in cls.split(), f"{name}: the line under the pointer is marked ({cls})")
            t, e = page.evaluate("() => { const r = VT.app.ui.tempLine, c = VT.app.camera; return {x: r.x2 * c.k + c.x, y: r.y2 * c.k + c.y}; }"), edge(page, ab)
            top = page.evaluate("() => document.getElementById('canvas').getBoundingClientRect().top")
            check(math.hypot(t["x"] - e["mx"], t["y"] + top - e["my"]) < 1.5, f"{name}: the preview goes to the middle of the line")
            shot(page, f"s9edge_1_{name}_drag")

        cx = link(page, c, x, y, "n", hold=mid_drag)
        check(len(nodes(page)) == n0, f"{name}: no new box")
        check(raw(page, cx)["to"]["nodeId"] == ab and raw(page, cx)["to"]["anchor"] == "auto", f"{name}: the end names the line")
        check_on_mid(page, cx, "to", ab, name)
        page.mouse.click(1240, 840)
        shot(page, f"s9edge_1_{name}_mid")

        before = end_at(page, cx, "to")
        move_box(page, b, 60, -130)
        check(math.dist(before, end_at(page, cx, "to")) > 20, f"{name}: the end moved with B")
        check_on_mid(page, cx, "to", ab, f"{name}, B moved")

        set_label(page, ab, "承認の流れ")
        check_on_label(page, cx, "to", ab, f"{name}, with a text")
        shot(page, f"s9edge_1_{name}_label")
        set_label(page, ab, "承認の流れ\n（二段）とても長い説明")
        check_on_label(page, cx, "to", ab, f"{name}, a longer text")
        move_box(page, a, -40, 90)
        check_on_label(page, cx, "to", ab, f"{name}, A moved, with a text")
        if key != "route-straight":  # the line that hangs on the other one is orthogonal / curved too
            set_route(page, cx, key)
            check_on_label(page, cx, "to", ab, f"both {name}, with a text")
            shot(page, f"s9edge_1_{name}_both_label")
        want = drawn(page)
        reload(page)
        check(drawn(page) == want, f"{name}: the same after a reload")
        check_on_label(page, cx, "to", ab, f"{name}, reloaded")
        set_label(page, ab, "")
        check_on_mid(page, cx, "to", ab, f"{name}, the text removed")
        shot(page, f"s9edge_1_{name}_both_mid")
        page.context.close()


# ---------- 2. the file ----------
def file_menu(page, key):
    page.click("#btn-file")
    page.wait_for_selector(".ctx-root", state="visible")
    return page.locator(f'.ctx-item[data-key="{key}"]').first


def save_file(page, dest):
    with page.expect_download() as d:
        file_menu(page, "file-save").click()
    d.value.save_as(str(dest))
    return json.loads(Path(dest).read_text(encoding="utf-8"))


def open_file(page, key, path):
    with page.expect_file_chooser() as fc:
        file_menu(page, key).click()
    fc.value.set_files(str(path))


def sc_file(s):
    page = s.page(*VIEW, accept_downloads=True)
    page.on("dialog", lambda d: d.accept())
    join(page, s.host.sheet_url("file1"), "Alice")
    step("2. a sheet with lines on lines is saved as a file and opened on an empty sheet")
    a, b, c, d = make_box(page, 220, 260, "A"), make_box(page, 820, 420, "B"), make_box(page, 420, 660, "C"), make_box(page, 860, 700, "D")
    bb = by_id(page, b)
    ab = link(page, a, bb["cx"], bb["cy"], "e")
    page.mouse.click(1240, 840)
    c_ab = link(page, c, *along(edge(page, ab), 0.3), "n")
    page.mouse.click(1240, 840)
    d_c = link(page, d, *along(edge(page, c_ab), 0.4), "n")  # a line on a line on a line
    page.mouse.click(1240, 840)
    check_on_mid(page, d_c, "to", c_ab, "a line on a line on a line")
    set_label(page, ab, "ラベル")
    f = Path(s.tmp) / "lines.vthink.json"
    saved = save_file(page, f)
    check(len(saved["edges"]) == 3, "the file holds all 3 lines")
    want = drawn(page)
    wait_page_saved(s.host, page=page)
    p2 = s.page(*VIEW)
    join(p2, s.host.sheet_url("file2"), "Alice")
    open_file(p2, "file-open", f)
    p2.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 4")
    check(drawn(p2) == want, f"opened: the same lines at the same places {drawn(p2)}")
    shot(p2, "s9edge_2_opened")
    # the same file added to a sheet that already has it: new ids, each copy hangs on its own copy
    open_file(p2, "file-import", f)
    p2.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 8")
    E = p2.evaluate("() => JSON.parse(JSON.stringify(VT.app.model.doc.edges))")
    check(len(E) == 6, f"added: 6 lines ({len(E)})")
    new = [e for k, e in E.items() if k not in (ab, c_ab, d_c)]
    newids = {e["id"] for e in new}
    check(all(e["to"]["nodeId"] not in (ab, c_ab) for e in new) and sum(e["to"]["nodeId"] in newids for e in new) == 2, "the added lines hang on the added lines")
    page.context.close()
    p2.context.close()


# ---------- 3. an end of an existing line ----------
def scene(s, sheet, name="Alice", **kw):
    """A -> B, and two boxes below: (page, a, b, c, d, ab)"""
    page = s.page(*VIEW, **kw)
    join(page, s.host.sheet_url(sheet), name)
    a, b, c, d = make_box(page, 220, 260, "A"), make_box(page, 820, 260, "B"), make_box(page, 420, 660, "C"), make_box(page, 860, 660, "D")
    bb = by_id(page, b)
    ab = link(page, a, bb["cx"], bb["cy"], "e")
    page.mouse.click(1240, 840)
    return page, a, b, c, d, ab


def grab_end(page, eid, end, x, y, release=True):
    """Select the line (a click off its middle) and drag its end handle to (x, y)."""
    page.mouse.click(1240, 840)
    page.mouse.click(*along(edge(page, eid), 0.4))
    h = page.evaluate("""([id, end]) => { const c = document.querySelector(`#layer-edge-ends .edge-end[data-edge-id="${id}"][data-end="${end}"]`);
        if (!c) return null; const r = c.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", [eid, end])
    check(h is not None, "the line's end handle is there")
    page.mouse.move(h["x"], h["y"], steps=3)
    page.mouse.down()
    page.mouse.move((h["x"] + x) / 2, (h["y"] + y) / 2 + 20, steps=5)
    page.mouse.move(x, y, steps=8)
    if release:
        page.mouse.up()


def marked(page):
    return page.evaluate("() => Array.from(document.querySelectorAll('.edge.drop-target')).map(g => g.getAttribute('data-edge-id'))")


def sc_reconnect(s):
    page, a, b, c, d, ab = scene(s, "reconnect")
    step("3. the end of C -> D is dragged onto the line A -> B")
    dd = by_id(page, d)
    cd = link(page, c, dd["cx"], dd["cy"], "e")
    grab_end(page, cd, "to", *along(edge(page, ab), 0.75), release=False)
    check(marked(page) == [ab], "A -> B is marked as the target")
    shot(page, "s9edge_3_reconnect")
    page.keyboard.press("Escape")
    page.mouse.up()
    check(raw(page, cd)["to"]["nodeId"] == d, "Esc: the end stays on D")
    grab_end(page, cd, "to", *along(edge(page, ab), 0.75))
    check_on_mid(page, cd, "to", ab, "reconnected")
    page.keyboard.press("Control+z")
    check(raw(page, cd)["to"]["nodeId"] == d, "one Ctrl+Z: back on D")
    page.keyboard.press("Control+y")
    check(raw(page, cd)["to"]["nodeId"] == ab, "Ctrl+Y: on the line again")
    step("3. never a loop: A -> B cannot end on itself nor on the line that hangs on it")
    before = raw(page, ab)
    for target, f in ((cd, 0.5), (ab, 0.4)):
        grab_end(page, ab, "to", *along(edge(page, target), f), release=False)
        check(marked(page) == [], "it is not marked as a target")
        page.mouse.up()
        check(raw(page, ab) == before, "A -> B is unchanged")
    step("3. onto a text box, and back onto a box")
    set_label(page, ab, "テキスト")
    check_on_label(page, cd, "to", ab, "the line got a text")
    grab_end(page, cd, "to", dd["cx"], dd["cy"])
    check(raw(page, cd)["to"]["nodeId"] == d, "back on D")
    r = label_rect(page, ab)
    grab_end(page, cd, "to", r["x"] + 8, r["y"] + 8, release=False)
    check(marked(page) == [ab], "the text box is a target")
    shot(page, "s9edge_3_text_target")
    page.mouse.up()
    check_on_label(page, cd, "to", ab, "dropped on the text box")
    page.context.close()


# ---------- 4. a line from a line ----------
def sc_from(s):
    page, a, b, c, d, ab = scene(s, "from")
    step("4. right click on the line: 線を引く…, then a click on D")
    before = set(edge_ids(page))
    rclick(page, *along(edge(page, ab), 0.7))
    choose(page, "link")
    dd = by_id(page, d)
    page.mouse.move(dd["cx"], dd["cy"], steps=8)
    shot(page, "s9edge_4_from_line")
    page.mouse.click(dd["cx"], dd["cy"])
    new = (set(edge_ids(page)) - before).pop()
    check(raw(page, new)["from"]["nodeId"] == ab and raw(page, new)["to"]["nodeId"] == d, "the line goes from the line to D")
    check_on_mid(page, new, "from", ab, "from a line")
    step("4. the 線 tool: the line is the source, the next click on empty space makes a box")
    before, n0 = set(edge_ids(page)), len(nodes(page))
    page.click('[data-tool="link"]')
    page.mouse.click(*along(edge(page, ab), 0.2))
    page.mouse.move(700, 480, steps=6)
    page.mouse.click(620, 480)
    wait_editor(page)
    page.keyboard.type("E")
    page.keyboard.press("Enter")
    e2 = (set(edge_ids(page)) - before).pop()
    check(len(nodes(page)) == n0 + 1 and raw(page, e2)["from"]["nodeId"] == ab, "a new box on a line from the line")
    check_on_mid(page, e2, "from", ab, "from a line, with the tool")
    page.context.close()


# ---------- 5. delete and undo ----------
def sc_delete(s):
    page, a, b, c, d, ab = scene(s, "delete")
    cx = link(page, c, *along(edge(page, ab), 0.3), "n")
    page.mouse.click(1240, 840)
    dx = link(page, d, *along(edge(page, cx), 0.3), "w")
    page.mouse.click(1240, 840)
    all3 = {k: raw(page, k) for k in (ab, cx, dx)}
    step("5. Delete on the line A -> B takes the lines on it along; one Ctrl+Z brings all back")
    page.mouse.click(*along(edge(page, ab), 0.2))
    check(page.evaluate("VT.app.sel.edgeIds()") == [ab], "the line is selected")
    page.keyboard.press("Delete")
    check(edge_ids(page) == [] and len(nodes(page)) == 4, "all three lines are gone, the boxes stay")
    page.keyboard.press("Control+z")
    check({k: raw(page, k) for k in edge_ids(page)} == all3, "one Ctrl+Z: all three lines are back as they were")
    check_on_mid(page, cx, "to", ab, "after the undo")
    step("5. the same for a box at the end of the line")
    bb = by_id(page, b)
    page.mouse.click(bb["cx"], bb["cy"])
    page.keyboard.press("Delete")
    check(edge_ids(page) == [] and len(nodes(page)) == 3, "B and all three lines are gone")
    page.keyboard.press("Control+z")
    check({k: raw(page, k) for k in edge_ids(page)} == all3 and len(nodes(page)) == 4, "one Ctrl+Z: B and the lines are back")
    page.context.close()


# ---------- 6. copy, duplicate, a part ----------
def sc_copy(s):
    page, a, b, c, d, ab = scene(s, "copy", accept_downloads=True)
    cx = link(page, c, *along(edge(page, ab), 0.3), "n")
    page.mouse.click(1240, 840)
    page.evaluate("() => { VT.app.camera.k = 0.5; VT.app.camera.x = 90; VT.app.camera.y = 0; VT.app.requestRender(); }")

    def rect(x1, y1, x2, y2):
        page.mouse.click(1240, 840)
        drag(page, x1, y1, x2, y2)

    def new_pair(old):
        E = page.evaluate("() => JSON.parse(JSON.stringify(VT.app.model.doc.edges))")
        new = {k: v for k, v in E.items() if k not in old}
        check(len(new) == 2, f"two new lines ({len(new)})")
        onto = [v for v in new.values() if v["to"]["nodeId"] in new]
        check(len(onto) == 1 and onto[0]["from"]["nodeId"] not in (a, b, c, d), "the copied line hangs on the copied line")

    step("6. the selection rectangle takes the line on a line; Ctrl+C / Ctrl+V")
    rect(110, 70, 620, 380)
    check(sorted(page.evaluate("VT.app.sel.edgeIds()")) == sorted([ab, cx]), "both lines are in the selection")
    want = drawn(page)
    page.keyboard.press("Control+c")
    page.mouse.move(700, 450)
    old = edge_ids(page)
    page.keyboard.press("Control+v")
    page.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 8")
    new_pair(old)
    shot(page, "s9edge_6_pasted")
    page.keyboard.press("Control+z")
    check(drawn(page) == want, "one Ctrl+Z: the copy is gone")
    step("6. 複製")
    rect(110, 70, 620, 380)
    page.keyboard.press("Control+Shift+Enter")
    page.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 8")
    new_pair(old)
    page.keyboard.press("Control+z")
    step("6. a part: without B the line A -> B is not copied, and so not the one on it")
    cc, aa = by_id(page, c), by_id(page, a)
    page.mouse.click(1240, 840)
    page.mouse.click(cc["cx"], cc["cy"])
    page.keyboard.down("Shift")
    page.mouse.click(aa["cx"], aa["cy"])
    page.keyboard.up("Shift")
    part = page.evaluate("() => VT.SaveLoad.snapshotPart(VT.app)")
    check(len(part["nodes"]) == 2 and part["edges"] == [], "a part without the target line has no loose line")
    rect(110, 70, 620, 380)
    part = page.evaluate("() => { const p = VT.SaveLoad.snapshotPart(VT.app); delete p._hashes; return p; }")
    check(len(part["edges"]) == 2, "the part with everything has both lines")
    check(page.evaluate("p => VT.SaveLoad.parse(JSON.stringify(p)).dropped", part) == 0, "and is read back whole")
    page.context.close()


# ---------- 7. two people, a route being bent ----------
def sc_together(s):
    page, a, b, c, d, ab = scene(s, "together")
    bob = s.page(*VIEW)
    join(bob, s.host.sheet_url("together"), "Bob")
    step("7. Bob sees the line on the line, moves B, and it follows on both pages")
    cx = link(page, c, *along(edge(page, ab), 0.3), "n")
    page.mouse.click(1240, 840)
    bob.wait_for_function("id => !!VT.app.model.edge(id)", arg=cx)
    check_on_mid(bob, cx, "to", ab, "Bob's page")
    move_box(bob, b, 0, 120)
    page.wait_for_function("([id, y]) => VT.app.model.node(id).y > y", arg=[b, 320])
    check_on_mid(page, cx, "to", ab, "Alice's page after Bob's move")
    check(drawn(page) == drawn(bob), "both pages draw the same")
    step("7. Alice bends the curve: the line on it follows while she drags")
    set_route(page, ab, "route-curve")
    page.mouse.click(*along(edge(page, ab), 0.2))
    e = edge(page, ab)
    page.mouse.move(e["mx"], e["my"], steps=3)
    page.mouse.down()
    page.mouse.move(e["mx"] + 20, e["my"] - 130, steps=8)
    check(raw(page, ab).get("waypoints") is None, "nothing is written while dragging")
    check_on_mid(page, cx, "to", ab, "while the curve is bent", tol=1.5)
    check(edge(page, cx)["y2"] < e["my"] - 60, "the end went along")
    shot(page, "s9edge_7_bending")
    page.mouse.up()
    check_on_mid(page, cx, "to", ab, "after the bend", tol=1.5)
    page.context.close()
    bob.context.close()


# ---------- 8. in a group, on a picture ----------
def sc_places(s):
    page, a, b, c, d, ab = scene(s, "places")
    step("8. a group around A and B: its own line to the line inside, and C's line from outside")
    aa, bb = by_id(page, a), by_id(page, b)
    page.mouse.click(aa["cx"], aa["cy"])
    page.keyboard.down("Shift")
    page.mouse.click(bb["cx"], bb["cy"])
    page.keyboard.up("Shift")
    page.keyboard.press("Control+g")
    page.mouse.click(1240, 840)
    cx = link(page, c, *along(edge(page, ab), 0.3), "n")
    page.mouse.click(1240, 840)
    check_on_mid(page, cx, "to", ab, "a line inside a group")
    shot(page, "s9edge_8_group")
    step("8. an image group: a line between two boxes on the picture takes a line end (it is in front of the picture)")
    page.evaluate("""() => { const m = VT.app.model;
        m.apply({type: 'addNode', node: {id: 'pic', type: 'group', fixed: true, imgg: true, igo: true, parentId: 'root', contentId: 'cpic', x: 520, y: 380, w: 260, h: 220}, content: {id: 'cpic', text: 'pic', kind: 'image'}});
        for (const [id, x] of [['p1', 530], ['p2', 690]]) m.apply({type: 'addNode', node: {id, parentId: 'pic', contentId: 'c' + id, x, y: 440, w: 80, h: 36}, content: {id: 'c' + id, text: id}});
        m.apply({type: 'addEdge', edge: {id: 'pp', from: {nodeId: 'p1', anchor: 'auto'}, to: {nodeId: 'p2', anchor: 'auto'}}}); }""")
    px = link(page, d, *along(edge(page, "pp"), 0.4), "w")
    check(raw(page, px)["to"]["nodeId"] == "pp", f"the line on the picture took the end ({raw(page, px)['to']})")
    page.context.close()


# ---------- 9. a guest through the shared link ----------
def sc_guest(s):
    page, a, b, c, d, ab = scene(s, "guest")
    cx = link(page, c, *along(edge(page, ab), 0.3), "n")
    page.mouse.click(1240, 840)
    step("9. Alice shares; Bob, a guest, sees the line on the line and draws one himself")
    url = start_via_ui(page)
    page.click("#share-close-on")
    bob = s.page(*VIEW)
    join(bob, url, "Bob")
    check(bob.locator("#guest-badge").is_visible(), "Bob is a guest")
    bob.wait_for_function("id => !!VT.app.model.edge(id)", arg=cx)
    bob.evaluate("() => { VT.app.camera.k = 1; VT.app.camera.x = 0; VT.app.camera.y = 0; VT.app.requestRender(); }")
    check_on_mid(bob, cx, "to", ab, "the guest's page")
    dx = link(bob, d, *along(edge(bob, ab), 0.7), "n")
    check_on_mid(bob, dx, "to", ab, "the guest's own line")
    page.wait_for_function("id => !!VT.app.model.edge(id)", arg=dx)
    check_on_mid(page, dx, "to", ab, "the guest's line on the host's page")
    page.context.close()
    bob.context.close()


# ---------- 10. UML heads, a table cell ----------
def sc_uml(s):
    page, a, b, c, d, ab = scene(s, "uml")
    step("10. UML heads at an end on a line: on its middle, then on its text box")
    cx = link(page, c, *along(edge(page, ab), 0.3), "n")
    page.mouse.click(1240, 840)
    dx = link(page, d, *along(edge(page, cx), 0.3), "w")
    page.mouse.click(1240, 840)
    page.evaluate("([c, d]) => { VT.app.setEdgeAttr([c], {style: 'dashed', dir: 'forward', toHead: 'triangle'}); VT.app.setEdgeAttr([d], {dir: 'forward', toHead: 'diamondfill', width: 4}); }", [cx, dx])
    check_on_mid(page, cx, "to", ab, "a triangle on the middle")
    check_on_mid(page, dx, "to", cx, "a diamond on the middle")
    check(page.evaluate("id => document.querySelector(`.edge[data-edge-id=\"${id}\"]`).getAttribute('data-to-head')", cx) == "triangle", "the triangle is drawn")
    shot(page, "s9edge_10_uml_mid")
    set_label(page, ab, "関連クラス")
    check_on_label(page, cx, "to", ab, "a triangle on the text box")
    shot(page, "s9edge_10_uml_label")
    step("10. a line from a cell of a table ends on the line too")
    page.evaluate("""() => VT.app.model.apply({type: 'addTable', node: {id: 'tb', contentId: 'ctb', x: 120, y: 420}, content: {id: 'ctb', text: 'T'}, rows: ['r1', 'r2'], cols: ['k1', 'k2']})""")
    page.evaluate("ab => VT.app.model.apply({type: 'addEdge', edge: {id: 'tx', from: {nodeId: 'tb#x:r1|k2', anchor: 'auto'}, to: {nodeId: ab, anchor: 'auto'}}})", ab)
    check_on_label(page, "tx", "to", ab, "from a cell")
    r = page.evaluate("() => { const g = document.querySelector('.edge[data-edge-id=\"tx\"]'); return [g._hit.getAttribute('points').split(' ')[0], g._line.getAttribute('points').split(' ')[0]]; }")
    check(r[0] == r[1], "the cell's end stays clickable up to the cell")
    page.context.close()


SECTIONS = {"draw": sc_draw, "file": sc_file, "reconnect": sc_reconnect, "from": sc_from, "delete": sc_delete, "copy": sc_copy,
            "together": sc_together, "places": sc_places, "guest": sc_guest, "uml": sc_uml}


def run(words):
    with session("s9edge", host_args=["--share-bind", "127.0.0.1", "--share-grace-ms", "1500", "--share-watch-ms", "300", "--share-live-ms", "800", "--share-test"]) as s:
        for name, fn in SECTIONS.items():
            if not words or name in words:
                fn(s)
        s.check_errors()
    print("PASS")
    return 0


if __name__ == "__main__":
    sys.exit(run(sys.argv[1:]))
