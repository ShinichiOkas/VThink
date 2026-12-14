"""S9 E2E: a line can end on another line (依頼 2026-12-14「エッジにもエッジをつなげられるようにして下さい。基本的には中点か、
エッジにテキストがある場合はそのボックスにつながるとよいです」). Real mouse, real keys.

  1. DRAW      for each shape of the line A -> B (straight, orthogonal, curve): drag from C's handle and let go on the line, away from
               its middle -> C's line ends on the MIDDLE of the drawn path (no new box); while dragging, the line under the pointer is
               marked and the preview goes to its middle. B moved -> the end follows. The line gets a text -> the end sits on the
               border of the text's box; the text is removed -> the middle again. Reload: the same.
  2. FILE      保存（JSON）-> ファイルから開く on an empty sheet: the same lines, drawn at the same places.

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


SECTIONS = {"draw": sc_draw, "file": sc_file}


def run(words):
    with session("s9edge") as s:
        for name, fn in SECTIONS.items():
            if not words or name in words:
                fn(s)
        s.check_errors()
    print("PASS")
    return 0


if __name__ == "__main__":
    sys.exit(run(sys.argv[1:]))
