"""UX E2E: line style / width / arrow direction from the right-click menu. Alice and Bob.

Alice draws lines, right-clicks one -> 線種▶破線 (dashed for Bob too), 太さ▶極太 (stroke-width 6 for
both), 矢印▶始点へ (one arrowhead at the 'from' end), 両方向 (two), なし (none); the menu shows a
check mark on the current values. Two selected lines change with ONE menu choice and ONE Ctrl+Z.
A cycles none -> forward -> backward -> both -> none. A line with a label and a fixed anchor is
thick + dashed + both ends and still centered / pointing at the anchor. A line the other person
is editing has its items greyed. After a server restart the styles are still there.
Screenshots: tests/e2e/out/ux_edge_*.png.

Run: .venv\\Scripts\\python tests/e2e/ux_edge_style.py
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join, reload, restart_noise
from lib import wait_page_saved
from stage1_smoke import OUT, check, edges, handle_center, step, wait_editor
from stage3_edges import check_label_at_midpoint, edge_on_screen, label_info, model_edge, wait_label
from stage3_groups import click_empty, make_box, wait_js, watch_errors, errors
from lib import quiet
from ux_menu_groups import choose, has_core, item, rclick, shot as _shot

SHEET = "uxedge"
VIEW = {"width": 1600, "height": 1000}


def shot(page, name):
    _shot(page, "edge_" + name)


def point_on(page, eid, t=0.3):
    e = edge_on_screen(page, eid)
    return e["x1"] + (e["x2"] - e["x1"]) * t, e["y1"] + (e["y2"] - e["y1"]) * t


def style_of(page, eid):
    """What is really drawn: computed dash pattern / width of the visible stroke + the arrowheads."""
    return page.evaluate(
        """id => { const g = document.querySelector(`#layer-edges .edge[data-edge-id="${id}"]`);
                  const s = getComputedStyle(g.querySelector('.stroke')), a = g.querySelector('.arrow');
                  const d = a.getAttribute('d') || '';
                  return {dash: s.strokeDasharray, width: parseFloat(s.strokeWidth), cap: s.strokeLinecap,
                          heads: a.style.display === 'none' ? 0 : (d.match(/M/g) || []).length,
                          hit: parseFloat(getComputedStyle(g.querySelector('.hit')).strokeWidth)}; }""", eid)


def heads(page, eid):
    """Screen positions of the arrowhead tips (the M point of each head)."""
    return page.evaluate(
        """id => { const a = document.querySelector(`#layer-edges .edge[data-edge-id="${id}"] .arrow`);
                  if (a.style.display === 'none') return [];
                  const m = a.getCTM();
                  return (a.getAttribute('d').match(/M[-\\d.e]+,[-\\d.e]+/g) || []).map(s => {
                      const [x, y] = s.slice(1).split(',').map(Number); const q = new DOMPoint(x, y).matrixTransform(m); return {x: q.x, y: q.y}; }); }""", eid)


def near(p, x, y, tol=1.5):
    return abs(p["x"] - x) < tol and abs(p["y"] - y) < tol


def checked(page, *keys):
    """Keys (of those given) whose menu item shows a check mark."""
    return [k for k in keys if item(page, k).locator(".ctx-check").inner_text().strip() == "✓"]


def wait_style(page, eid, **kw):
    page.wait_for_function(
        """([id, kw]) => { const e = VT.app.model.edge(id); return e && Object.keys(kw).every(k => (e[k] == null ? null : e[k]) === kw[k]); }""",
        arg=[eid, kw], timeout=5000)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-uxedge-")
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

            step("Alice draws A -> B and C -> D (default look: solid, width 2, arrow at the end)")
            from stage1_smoke import node_by_text
            make_box(pa, 300, 250, "A")
            make_box(pa, 760, 250, "B")
            make_box(pa, 300, 520, "C")
            make_box(pa, 760, 520, "D")
            ids = {n: node_by_text(pa, n)["id"] for n in "ABCD"}
            for a, b in (("A", "B"), ("C", "D")):
                ba, bb = node_by_text(pa, a), node_by_text(pa, b)
                pa.mouse.move(ba["cx"], ba["cy"], steps=3)
                h = handle_center(pa, ids[a], "s")
                pa.mouse.move(h["x"], h["y"], steps=2)
                pa.mouse.down()
                pa.mouse.move(bb["cx"], bb["cy"], steps=12)
                pa.mouse.up()
            e1, e2 = [model_id for model_id in sorted(pa.evaluate("Object.keys(VT.app.model.doc.edges)"))]
            if pa.evaluate("id => VT.app.model.edge(id).from.nodeId", e1) != ids["A"]:
                e1, e2 = e2, e1
            wait_js(pb, "n => Object.keys(VT.app.model.doc.edges).length === n", 2)
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                s = style_of(p, e1)
                check(s["dash"] == "none" and s["width"] == 2 and s["heads"] == 1, f"{who}: default look {s}")
            click_empty(pa)

            step("right-click the line -> menu 線種 / 太さ / 矢印 with the current values checked")
            x, y = point_on(pa, e1)
            rclick(pa, x, y)
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check(has_core(labels, ["ラベルを編集", "線種", "太さ", "矢印", "色", "線の形", "削除"]), f"line menu {labels}")
            item(pa, "style").hover()
            check(checked(pa, "style-solid", "style-dashed", "style-dotted") == ["style-solid"], "線種: 実線 is checked")
            item(pa, "width").hover()
            check(checked(pa, "width-1", "width-2", "width-4", "width-6") == ["width-2"], "太さ: 標準 is checked")
            item(pa, "arrow").hover()
            check(checked(pa, "arrow-none", "arrow-forward", "arrow-backward", "arrow-both") == ["arrow-forward"], "矢印: 終点へ is checked")
            shot(pa, "menu")

            step("線種 > 破線 -> dashed for Alice and Bob")
            choose(pa, "style", "style-dashed")
            wait_style(pb, e1, style="dashed")
            click_empty(pa)
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                s = style_of(p, e1)
                check(s["dash"] not in ("none", "") and s["cap"] == "butt", f"{who}: stroke-dasharray is {s['dash']}")
            shot(pa, "dashed_alice")
            shot(pb, "dashed_bob")
            x, y = point_on(pa, e1)
            rclick(pa, x, y)
            item(pa, "style").hover()
            check(checked(pa, "style-solid", "style-dashed", "style-dotted") == ["style-dashed"], "the menu now checks 破線")
            choose(pa, "style", "style-dotted")
            wait_style(pb, e1, style="dotted")
            s = style_of(pb, e1)
            check(s["dash"].startswith("0.01") and s["cap"] == "round", f"点線 draws round dots {s}")
            shot(pb, "dotted_bob")
            x, y = point_on(pa, e1)
            rclick(pa, x, y)
            choose(pa, "style", "style-dashed")
            wait_style(pb, e1, style="dashed")

            step("太さ > 極太 -> stroke-width 6 for both; the click area stays wide; thin = 1")
            x, y = point_on(pa, e1)
            rclick(pa, x, y)
            choose(pa, "width", "width-6")
            wait_style(pb, e1, width=6)
            click_empty(pa)
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                s = style_of(p, e1)
                check(s["width"] == 6 and s["hit"] >= 14, f"{who}: stroke-width {s['width']} (hit {s['hit']})")
            shot(pa, "thick_alice")
            shot(pb, "thick_bob")
            x, y = point_on(pa, e1)
            pa.mouse.click(x, y)
            check(pa.evaluate("VT.app.sel.edgeIds()") == [e1], "a thick line is selectable by clicking it")
            sw = style_of(pa, e1)["width"]
            check(sw > 6, f"the selected thick line is drawn a little thicker still ({sw}) and blue")
            shot(pa, "thick_selected")
            click_empty(pa)
            x, y = point_on(pa, e1)
            rclick(pa, x, y)
            item(pa, "width").hover()
            check(checked(pa, "width-1", "width-2", "width-4", "width-6") == ["width-6"], "太さ: 極太 is checked")
            choose(pa, "width", "width-1")
            wait_style(pb, e1, width=1)
            check(style_of(pb, e1)["width"] == 1 and style_of(pb, e1)["hit"] >= 10, f"thin line keeps a wide hit area {style_of(pb, e1)}")
            pa.mouse.click(*point_on(pa, e1, 0.6))
            check(pa.evaluate("VT.app.sel.edgeIds()") == [e1], "a width-1 line is easy to click")
            click_empty(pa)
            x, y = point_on(pa, e1)
            rclick(pa, x, y)
            choose(pa, "width", "width-4")
            wait_style(pb, e1, width=4)

            step("矢印 > 始点へ / 両方向 / なし -> heads at the right ends, for Bob too")
            e = edge_on_screen(pa, e1)
            for key, dval, expect in (("arrow-backward", "backward", "from"), ("arrow-both", "both", "both"), ("arrow-none", "none", "none"), ("arrow-forward", "forward", "to")):
                x, y = point_on(pa, e1)
                rclick(pa, x, y)
                choose(pa, "arrow", key)
                wait_style(pb, e1, dir=dval)
                click_empty(pa)
                for p, who in ((pa, "Alice"), (pb, "Bob")):
                    e = edge_on_screen(p, e1)
                    hs = heads(p, e1)
                    if expect == "from":
                        check(len(hs) == 1 and near(hs[0], e["x1"], e["y1"]), f"{who}: one head, tip at the 'from' end {hs}")
                    elif expect == "to":
                        check(len(hs) == 1 and near(hs[0], e["x2"], e["y2"]), f"{who}: one head, tip at the 'to' end {hs}")
                    elif expect == "both":
                        check(len(hs) == 2 and any(near(h, e["x1"], e["y1"]) for h in hs) and any(near(h, e["x2"], e["y2"]) for h in hs), f"{who}: two heads {hs}")
                    else:
                        check(len(hs) == 0, f"{who}: no head")
                if dval == "backward":
                    shot(pa, "arrow_backward")
                if dval == "both":
                    shot(pb, "arrow_both_bob")
            x, y = point_on(pa, e1)
            rclick(pa, x, y)
            item(pa, "arrow").hover()
            check(checked(pa, "arrow-none", "arrow-forward", "arrow-backward", "arrow-both") == ["arrow-forward"], "矢印 check follows the value")
            pa.keyboard.press("Escape")
            click_empty(pa)

            step("two lines selected -> ONE choice changes both, ONE Ctrl+Z undoes both")
            # e1 is dashed width 4 forward; e2 is the default (solid width 2)
            pa.mouse.click(*point_on(pa, e1))
            pa.keyboard.down("Shift")
            pa.mouse.click(*point_on(pa, e2))
            pa.keyboard.up("Shift")
            check(sorted(pa.evaluate("VT.app.sel.edgeIds()")) == sorted([e1, e2]), "both lines selected (shift-click)")
            x, y = point_on(pa, e2)
            rclick(pa, x, y)
            check(sorted(pa.evaluate("VT.app.sel.edgeIds()")) == sorted([e1, e2]), "right-click on a selected line keeps the selection")
            item(pa, "style").hover()
            check(checked(pa, "style-solid", "style-dashed", "style-dotted") == [], "different values -> no check mark")
            shot(pa, "menu_multi")
            choose(pa, "style", "style-dotted")
            wait_style(pb, e1, style="dotted")
            wait_style(pb, e2, style="dotted")
            check(style_of(pb, e1)["dash"].startswith("0.01") and style_of(pb, e2)["dash"].startswith("0.01"), "Bob sees both lines dotted")
            shot(pb, "multi_dotted_bob")
            pa.keyboard.press("Control+z")
            wait_style(pb, e1, style="dashed")
            wait_style(pb, e2, style=None)
            check(model_edge(pa, e1)["style"] == "dashed" and model_edge(pa, e2).get("style") in (None, "solid"), "one Ctrl+Z reverted both lines")
            check(model_edge(pa, e1)["width"] == 4, "and nothing more (the earlier width change is still there)")
            pa.keyboard.press("Control+y")
            wait_style(pb, e2, style="dotted")
            click_empty(pa)
            # multi: width on both
            pa.mouse.click(*point_on(pa, e1))
            pa.keyboard.down("Shift")
            pa.mouse.click(*point_on(pa, e2))
            pa.keyboard.up("Shift")
            rclick(pa, *point_on(pa, e1))
            choose(pa, "width", "width-6")
            wait_style(pb, e1, width=6)
            wait_style(pb, e2, width=6)
            click_empty(pa)

            step("A key: none -> forward -> backward -> both -> none")
            pa.mouse.click(*point_on(pa, e2))
            seq = []
            for _ in range(4):
                pa.keyboard.press("a")
                seq.append(model_edge(pa, e2)["dir"])
            check(seq == ["backward", "both", "none", "forward"], f"A cycles {seq} (from forward)")
            pa.keyboard.press("a")
            wait_style(pb, e2, dir="backward")
            click_empty(pa)

            step("a labelled line with a fixed anchor: thick, dashed, both ends -> label centered, tips on the anchor")
            make_box(pa, 1150, 380, "E")
            ids["E"] = node_by_text(pa, "E")["id"]
            bb = node_by_text(pa, "B")
            pa.mouse.move(bb["cx"], bb["cy"], steps=3)
            h = handle_center(pa, ids["B"], "s")
            pa.mouse.move(h["x"], h["y"], steps=2)
            pa.mouse.down()
            ew = handle_center(pa, ids["E"], "w")
            pa.mouse.move(ew["x"] - 30, ew["y"] - 30, steps=8)
            pa.mouse.move(ew["x"] + 3, ew["y"] + 2, steps=6)
            pa.mouse.up()
            e3 = [i for i in pa.evaluate("Object.keys(VT.app.model.doc.edges)") if i not in (e1, e2)][0]
            check(model_edge(pa, e3)["to"]["anchor"] == "w", "line B -> E fixed on E's west anchor")
            e = edge_on_screen(pa, e3)
            pa.mouse.dblclick(e["mx"], e["my"])
            wait_editor(pa)
            pa.keyboard.type("理由")
            pa.keyboard.press("Enter")
            wait_label(pb, e3, "理由")
            click_empty(pa)
            rclick(pa, *point_on(pa, e3, 0.15))
            choose(pa, "width", "width-6")
            rclick(pa, *point_on(pa, e3, 0.15))
            choose(pa, "style", "style-dashed")
            rclick(pa, *point_on(pa, e3, 0.15))
            choose(pa, "arrow", "arrow-both")
            wait_style(pb, e3, width=6, style="dashed", dir="both")
            click_empty(pa)
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                check_label_at_midpoint(p, e3, who)
                e = edge_on_screen(p, e3)
                hs = heads(p, e3)
                ew_ = p.evaluate("id => { const n = VT.app.model.node(id); return {x: n.x, y: n.y + n.h / 2}; }", ids["E"])
                s = style_of(p, e3)
                check(s["heads"] == 2 and s["width"] == 6 and s["dash"] not in ("none", ""), f"{who}: thick dashed with 2 heads {s}")
                check(any(near(h_, e["pts"][-1]["x"], e["pts"][-1]["y"]) for h_ in hs) and any(near(h_, e["pts"][0]["x"], e["pts"][0]["y"]) for h_ in hs),
                      f"{who}: tips on both ends of the path (the fixed end is the stub's end) {hs}")
                check(len(e["pts"]) == 3, f"{who}: the fixed-anchor route (stub) is kept {len(e['pts'])} points")
            shot(pa, "fixed_label_alice")
            shot(pb, "fixed_label_bob")

            step("somebody else edits the label -> the style items are greyed with the reason")
            lab = label_info(pb, e3)
            pb.mouse.dblclick(lab["cx"], lab["cy"])
            wait_editor(pb)
            pa.wait_for_function(f"!!VT.app.presence.lockedByOther('{e3}')")
            rclick(pa, *point_on(pa, e3, 0.15))
            check(item(pa, "style").get_attribute("aria-disabled") == "true" and item(pa, "arrow").get_attribute("aria-disabled") == "true", "線種 and 矢印 are disabled")
            check("Bob" in (item(pa, "style").get_attribute("title") or ""), "the reason names Bob")
            pa.keyboard.press("Escape")
            pb.keyboard.press("Enter")
            pa.wait_for_function(f"!VT.app.presence.lockedByOther('{e3}')")
            click_empty(pa)

            step("restart the server -> the styles are still there")
            want = {i: {k: model_edge(pa, i).get(k) for k in ("style", "width", "dir")} for i in (e1, e2, e3)}
            wait_page_saved(host, page=pa)  # the host has written it (a kill does not save)
            port = host.port
            host.stop()
            # while the server is down the page must not poll it (a refused fetch = a browser console.error)
            for p in (pa, pb):
                p.wait_for_function("!VT.app.provider.wsconnected", timeout=10000)
            # count the ping requests themselves (a console line could also be the WebSocket's own reconnect)
            pings, down = [], [True]
            for p in (pa, pb):
                p.on("request", lambda r: pings.append(r.url) if down[0] and "/api/ping" in r.url else None)
            for p in (pa, pb):
                p.evaluate("VT.app.checkBuild()")  # what the 15 s version poll does
            quiet(pa, 500)  # a time.sleep would deliver no request event to the listener
            down[0] = False
            check(not pings, f"no ping while the server is down {pings}")
            host = Host(tmp, port).start()
            reload(pa)
            for i in (e1, e2, e3):
                got = {k: model_edge(pa, i).get(k) for k in ("style", "width", "dir")}
                check(got == want[i], f"{i} persists {got}")
            s = style_of(pa, e3)
            check(s["width"] == 6 and s["heads"] == 2 and s["dash"] not in ("none", ""), f"and is drawn so after the restart {s}")
            shot(pa, "after_restart")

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
