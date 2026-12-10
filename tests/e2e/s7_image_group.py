"""S7 E2E: an image as a GROUP, to write annotations on it (marks), and lines to the marks. Two people, real mouse.

A PNG is attached through the file chooser. Alice presses 「注釈を書き込む」 over the selected picture: it becomes a group
(type 'group', fixed, imgg) that is still drawn as the picture, Bob too. A line / polygon drawn over it, and a memo placed on
it, become its CHILDREN. Moving the picture moves them. Lines (edges) attach to the marks: box -> mark, mark -> box,
mark -> mark; a polygon end sits on the nearest point of its OUTLINE, a line end on the nearest point of the segment.
Resizing the picture keeps the marks at the same relative place (default: follow; right-click toggles it off). Ctrl+Z
undoes a resize in ONE step. Turning the annotation off gives the picture back and releases the marks onto the sheet.

Run: .venv\\Scripts\\python tests/e2e/s7_image_group.py   (free port + temp data dir)
Screenshots go to tests/e2e/out/s7_image_group_*.png.
"""
import math
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join
from stage1_smoke import OUT, check, step
from stage3_attachments import PNG1

SHEET = "imggroup"
errors = []


def shot(page, name):
    p = OUT / f"s7_image_group_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def tool(page, key):
    page.locator(f'#tool-palette .tp-btn[data-tool="{key}"]').click()


def until(pred, secs=15):
    """Poll pred() until it holds (Bob gets a change a moment later, longer on a loaded machine); its last value."""
    end = time.time() + secs
    while not pred() and time.time() < end:
        time.sleep(0.1)
    return pred()


def near(a, b, tol=1.0):
    return abs(a - b) <= tol


def settle(page, ms=150):
    page.wait_for_timeout(ms)


def rclick(page, x, y):
    page.mouse.click(x, y, button="right")
    page.wait_for_selector(".ctx-menu", state="visible", timeout=4000)


def choose(page, key):
    page.locator(f'.ctx-item[data-key="{key}"]').first.click()
    settle(page, 120)


def menu_has(page, key):
    return page.locator(f'.ctx-item[data-key="{key}"]').count() > 0


def N(page, nid):
    return page.evaluate(
        """id => { const n = VT.app.model.doc.nodes[id]; if (!n) return null;
            return {type: n.type, x: n.x, y: n.y, w: n.w, h: n.h, parent: n.parent, imgg: !!n.imgg, fixed: !!n.fixed, nofollow: !!n.nofollow,
                world: (n.type === 'line' || n.type === 'polygon') ? VT.Shapes.world(n).map(p => [p.x, p.y]) : null}; }""", nid)


def all_ids(page):
    return page.evaluate("() => Object.keys(VT.app.model.doc.nodes)")


def new_ids(page, before):
    return [i for i in all_ids(page) if i not in before]


def selected(page):
    return page.evaluate("() => Object.keys(VT.app.ui.selection.nodes)")


def w2s(page, x, y):
    c = page.evaluate("() => VT.app.camera")
    return x * c["k"] + c["x"], y * c["k"] + c["y"]


def edge_pts(page, eid):
    return page.evaluate("id => { const p = VT.Geo.edgePoints(VT.app.model, VT.app.model.doc.edges[id]); return p && {x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2}; }", eid)


def on_outline(page, nid, x, y):
    """Distance from (x, y) to the outline of mark nid."""
    return page.evaluate(
        "([id, x, y]) => { const n = VT.app.model.doc.nodes[id]; const r = VT.Shapes.nearestOnPath(VT.Shapes.world(n), VT.Shapes.isClosed(n), {x, y}); return r.d; }", [nid, x, y])


def corner(page, gid, c):
    return page.evaluate(
        """([id, c]) => { const e = document.querySelector(`.group[data-node-id="${id}"] .rz-handle.rz-${c}`);
            if (!e) return null; const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", [gid, c])


def drag(page, p, to, shift=False, steps=8):
    page.mouse.move(p["x"], p["y"], steps=2)
    page.mouse.down()
    if shift:
        page.keyboard.down("Shift")
    page.mouse.move(to[0], to[1], steps=steps)
    if shift:
        page.keyboard.up("Shift")
    page.mouse.up()


def img_loaded(page, gid):
    return page.evaluate("id => { const i = document.querySelector(`#layer-imggroups image[data-node-id='${id}']`); return !!i && i.dataset.loaded === '1' && !i.dataset.error; }", gid)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7g-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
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

            step("1. a PNG attached through the file chooser is a picture node; a selected picture offers 「注釈を書き込む」")
            pa.set_input_files("#attach-input", {"name": "figure.png", "mimeType": "image/png", "buffer": PNG1})
            pa.wait_for_function("() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'image')", timeout=8000)
            G = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.doc.nodes[i].type === 'image')")
            pb.wait_for_function("id => !!VT.app.model.doc.nodes[id]", arg=G)
            n0 = N(pa, G)
            check(n0["type"] == "image" and not n0["imgg"], f"an ordinary picture: {n0}")
            pa.wait_for_selector("#imgg-btn", state="visible", timeout=4000)
            check(selected(pa) == [G], "the new picture is selected and the button is there")
            shot(pa, "01_picture_button")

            step("2. 注釈を書き込む: the picture becomes a group, still drawn as the picture, for Bob too")
            pa.click("#imgg-btn")
            settle(pa, 300)
            n1 = N(pa, G)
            check(n1["type"] == "group" and n1["imgg"] and n1["fixed"], f"now an image group: {n1}")
            check(near(n1["w"], n0["w"], 0.1) and near(n1["h"], n0["h"], 0.1) and n1["x"] == n0["x"], "same place and size")
            pa.wait_for_function("id => !!document.querySelector(`#layer-imggroups image[data-node-id='${id}']`)", arg=G)
            pb.wait_for_function("id => !!document.querySelector(`#layer-imggroups image[data-node-id='${id}']`)", arg=G)
            pa.wait_for_function("id => document.querySelector(`#layer-imggroups image[data-node-id='${id}']`).dataset.loaded === '1'", arg=G)
            pb.wait_for_function("id => document.querySelector(`#layer-imggroups image[data-node-id='${id}']`).dataset.loaded === '1'", arg=G)
            check(img_loaded(pa, G) and img_loaded(pb, G), "the picture is drawn (loaded) for both")
            check(pa.evaluate("id => getComputedStyle(document.querySelector(`.group[data-node-id='${id}'] .group-title`)).display", G) == "none", "no group title strip over the picture")
            shot(pa, "02_image_group")
            pa.keyboard.press("Control+z")
            settle(pa, 250)
            check(N(pa, G)["type"] == "image", "Ctrl+Z: a picture again (one step)")
            pa.keyboard.press("Control+y")
            settle(pa, 250)
            check(N(pa, G)["imgg"], "Ctrl+Y: an image group again")

            g = N(pa, G)
            sx, sy = w2s(pa, g["x"], g["y"])
            k = pa.evaluate("() => VT.app.camera.k")
            gw, gh = g["w"] * k, g["h"] * k

            step("3. a LINE and a POLYGON drawn over the picture become its children")
            before = set(all_ids(pa))
            tool(pa, "draw-line")
            pa.mouse.move(sx + 30, sy + 30)
            pa.mouse.down()
            pa.mouse.move(sx + 130, sy + 60, steps=6)
            pa.mouse.up()
            made = new_ids(pa, before)
            check(len(made) == 1 and N(pa, made[0])["type"] == "line", f"one line made: {made}")
            L = made[0]
            check(N(pa, L)["parent"] == G, f"the line's parent is the image group: {N(pa, L)['parent']}")
            before = set(all_ids(pa))
            tool(pa, "draw-polygon")
            for dx, dy in [(180, 80), (260, 70), (290, 130), (230, 170), (170, 140)]:
                pa.mouse.click(sx + dx, sy + dy)
            pa.keyboard.press("Enter")
            made = new_ids(pa, before)
            check(len(made) == 1 and N(pa, made[0])["type"] == "polygon", f"one polygon made: {made}")
            P = made[0]
            check(N(pa, P)["parent"] == G, "the polygon's parent is the image group")
            pb.wait_for_function("id => !!VT.app.model.doc.nodes[id]", arg=P)
            check(N(pb, P)["parent"] == G, "Bob sees it as a child too")

            step("4. a memo placed on the picture is a child as well")
            before = set(all_ids(pa))
            tool(pa, "kind-memo")
            pa.mouse.click(sx + 60, sy + 140)
            pa.keyboard.type("ここ")
            pa.mouse.click(sx + gw + 150, sy + gh + 100)
            made = new_ids(pa, before)
            check(len(made) == 1, f"one memo made: {made}")
            M = made[0]
            check(N(pa, M)["parent"] == G, f"the memo's parent is the image group: {N(pa, M)['parent']}")
            shot(pa, "03_marks_on_image")

            step("5. moving the picture moves the marks (and Bob sees it); Ctrl+Z puts all back")
            l0, p0, m0, g0 = N(pa, L), N(pa, P), N(pa, M), N(pa, G)
            pa.mouse.click(sx + 150, sy + 180)  # an empty spot of the picture
            check(selected(pa) == [G], f"a click on the picture selects the image group: {selected(pa)}")
            pa.mouse.move(sx + 150, sy + 180)
            pa.mouse.down()
            pa.mouse.move(sx + 190, sy + 200, steps=5)
            pa.mouse.move(sx + 230, sy + 220, steps=5)
            pa.mouse.up()
            settle(pa)
            g1, l1, p1, m1 = N(pa, G), N(pa, L), N(pa, P), N(pa, M)
            dx, dy = g1["x"] - g0["x"], g1["y"] - g0["y"]
            check(near(dx, 80 / k, 1) and near(dy, 40 / k, 1), f"the picture moved by ~({dx:.0f},{dy:.0f})")
            check(near(l1["x"] - l0["x"], dx) and near(p1["y"] - p0["y"], dy) and near(m1["x"] - m0["x"], dx), "line, polygon and memo moved with it")
            check(until(lambda: N(pb, L)["x"] == l1["x"] and N(pb, M)["y"] == m1["y"]), "Bob sees the same")
            pa.keyboard.press("Control+z")
            settle(pa, 250)
            check(N(pa, G)["x"] == g0["x"] and N(pa, L)["x"] == l0["x"] and N(pa, M)["y"] == m0["y"], "Ctrl+Z: everything is back (one step)")
            sx, sy = w2s(pa, g0["x"], g0["y"])

            step("6. LINES to the marks: memo -> polygon, line -> memo, polygon -> line; ends sit on the outline")
            e1 = pa.evaluate("([a, b]) => VT.app.connect(a, b)", [M, P])
            e2 = pa.evaluate("([a, b]) => VT.app.connect(a, b)", [L, M])
            e3 = pa.evaluate("([a, b]) => VT.app.connect(a, b)", [P, L])
            settle(pa)
            p = N(pa, P)
            m = N(pa, M)
            pts = edge_pts(pa, e1)
            check(on_outline(pa, P, pts["x2"], pts["y2"]) < 0.8, f"memo -> polygon: the end is ON the polygon outline (d={on_outline(pa, P, pts['x2'], pts['y2']):.2f})")
            expect = pa.evaluate("([id, x, y]) => { const n = VT.app.model.doc.nodes[id]; const r = VT.Shapes.nearestOnPath(VT.Shapes.world(n), true, {x, y}); return [r.x, r.y]; }",
                                 [P, m["x"] + m["w"] / 2, m["y"] + m["h"] / 2])
            check(near(pts["x2"], expect[0], 1.0) and near(pts["y2"], expect[1], 1.0), f"... at the nearest outline point toward the memo: ({pts['x2']:.1f},{pts['y2']:.1f}) vs {expect}")
            pts2 = edge_pts(pa, e2)
            check(on_outline(pa, L, pts2["x1"], pts2["y1"]) < 0.8, "line -> memo: the end is ON the segment")
            pts3 = edge_pts(pa, e3)
            check(on_outline(pa, P, pts3["x1"], pts3["y1"]) < 0.8 and on_outline(pa, L, pts3["x2"], pts3["y2"]) < 0.8, "polygon -> line (mark to mark): both ends on their marks")
            pb.wait_for_function("id => !!VT.app.model.doc.edges[id]", arg=e3)
            check(edge_pts(pb, e3) == pts3, "Bob computes the same line ends")
            shot(pa, "04_edges")

            step("7. the end follows the mark when it is reshaped (drag a vertex of the polygon)")
            pa.mouse.click(*w2s(pa, p["x"] + p["w"] / 2, p["y"] + p["h"] / 2))
            h = pa.evaluate("() => { const e = document.querySelector('#layer-shape-pts .shape-pt[data-idx=\"1\"]'); const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }")
            drag(pa, h, (h["x"] + 40, h["y"] - 40))
            settle(pa)
            pts_n = edge_pts(pa, e1)
            check(on_outline(pa, P, pts_n["x2"], pts_n["y2"]) < 0.8, "after the reshape the end is still on the new outline")
            pa.keyboard.press("Control+z")
            settle(pa, 250)

            step("8. resizing the picture: the marks FOLLOW (shapes scale, memo keeps its size, centre keeps its relative place)")
            g0, l0, p0, m0 = N(pa, G), N(pa, L), N(pa, P), N(pa, M)
            pa.mouse.click(*w2s(pa, g0["x"] + 6, g0["y"] + g0["h"] - 6))
            check(selected(pa) == [G], "the image group is selected")
            se = corner(pa, G, "se")
            check(se is not None, "the corner handles are shown")
            drag(pa, se, (se["x"] + 100, se["y"] + 20))  # the ratio is kept: follows the larger move
            settle(pa)
            g1, l1, p1, m1 = N(pa, G), N(pa, L), N(pa, P), N(pa, M)
            kx, ky = g1["w"] / g0["w"], g1["h"] / g0["h"]
            check(kx > 1.2 and near(kx, ky, 0.01), f"the picture grew with its ratio kept ({g0['w']:.0f}x{g0['h']:.0f} -> {g1['w']:.0f}x{g1['h']:.0f})")
            check(near(l1["w"], l0["w"] * kx, 0.6) and near(l1["x"] - g1["x"], (l0["x"] - g0["x"]) * kx, 0.6), "the line scaled and kept its relative place")
            check(all(near(a[0] - g1["x"], (b[0] - g0["x"]) * kx, 0.6) and near(a[1] - g1["y"], (b[1] - g0["y"]) * ky, 0.6) for a, b in zip(p1["world"], p0["world"])), "every polygon vertex is at the same RELATIVE place of the picture")
            check(near(m1["w"], m0["w"]) and near(m1["h"], m0["h"]), "the memo kept its size")
            c0 = ((m0["x"] + m0["w"] / 2 - g0["x"]) / g0["w"], (m0["y"] + m0["h"] / 2 - g0["y"]) / g0["h"])
            c1 = ((m1["x"] + m1["w"] / 2 - g1["x"]) / g1["w"], (m1["y"] + m1["h"] / 2 - g1["y"]) / g1["h"])
            check(near(c0[0], c1[0], 0.003) and near(c0[1], c1[1], 0.003), f"the memo's centre keeps its relative place {c0} -> {c1}")
            pts = edge_pts(pa, e1)
            check(on_outline(pa, P, pts["x2"], pts["y2"]) < 0.8, "the line to the polygon follows too")
            check(until(lambda: N(pb, P)["world"] == p1["world"] and N(pb, G)["w"] == g1["w"]), "Bob sees the same")
            shot(pa, "05_resized_follow")
            pa.keyboard.press("Control+z")
            settle(pa, 250)
            check(N(pa, G) == g0 and N(pa, L) == l0 and N(pa, P)["world"] == p0["world"] and N(pa, M) == m0, "ONE Ctrl+Z restores the picture and every mark exactly")
            pa.keyboard.press("Control+y")
            settle(pa, 250)
            check(N(pa, G)["w"] == g1["w"] and N(pa, M)["x"] == m1["x"], "Ctrl+Y redoes the whole resize")
            pa.keyboard.press("Control+z")
            settle(pa, 250)

            step("9. 注釈をリサイズに追従させる off: the marks stay where they are")
            gx, gy = w2s(pa, g0["x"] + 6, g0["y"] + g0["h"] - 6)
            rclick(pa, gx, gy)
            check(menu_has(pa, "imgg-follow") and menu_has(pa, "imgg-off") and menu_has(pa, "imgg-draw-line"), "the image group's menu has 追従 / 画像に戻す / 描く")
            choose(pa, "imgg-follow")
            check(N(pa, G)["nofollow"], "nofollow set")
            pa.mouse.click(*w2s(pa, g0["x"] + 6, g0["y"] + g0["h"] - 6))
            se = corner(pa, G, "se")
            drag(pa, se, (se["x"] + 60, se["y"] + 12))
            settle(pa)
            check(N(pa, G)["w"] > g0["w"] + 20 and N(pa, L)["x"] == l0["x"] and N(pa, M)["x"] == m0["x"] and N(pa, P)["world"] == p0["world"], "the picture grew; the marks did not move")
            pa.keyboard.press("Control+z")
            settle(pa, 250)
            rclick(pa, gx, gy)
            choose(pa, "imgg-follow")
            check(not N(pa, G)["nofollow"], "follow is back on")

            step("10. the picture itself: Shift = free ratio; a plain click on a mark selects the mark, not the picture")
            pa.mouse.click(*w2s(pa, g0["x"] + 6, g0["y"] + g0["h"] - 6))
            se = corner(pa, G, "se")
            drag(pa, se, (se["x"] + 80, se["y"] - 10), shift=True)
            settle(pa)
            gg = N(pa, G)
            check(not near(gg["w"] / gg["h"], g0["w"] / g0["h"], 0.02), "with Shift the ratio is free")
            pa.keyboard.press("Control+z")
            settle(pa, 250)
            lx, ly = w2s(pa, (N(pa, L)["world"][0][0] + N(pa, L)["world"][1][0]) / 2, (N(pa, L)["world"][0][1] + N(pa, L)["world"][1][1]) / 2)
            pa.mouse.click(lx, ly)
            check(selected(pa) == [L], f"a click on the line selects the line: {selected(pa)}")

            step("11. 注釈の書き込みをやめる: back to a picture; marks and lines stay on the sheet")
            pa.mouse.click(*w2s(pa, g0["x"] + 6, g0["y"] + g0["h"] - 6))
            gx, gy = w2s(pa, g0["x"] + 6, g0["y"] + g0["h"] - 6)
            rclick(pa, gx, gy)
            choose(pa, "imgg-off")
            settle(pa, 250)
            gp = N(pa, G)
            check(gp["type"] == "image" and not gp["imgg"] and not gp["fixed"], f"a picture again: {gp}")
            check(N(pa, L)["parent"] == "root" and N(pa, P)["parent"] == "root" and N(pa, M)["parent"] == "root", "the marks were released onto the sheet")
            check(N(pa, L)["x"] == l0["x"] and N(pa, M)["x"] == m0["x"], "... and stayed where they are")
            check(len(pa.evaluate("() => Object.keys(VT.app.model.doc.edges)")) == 3, "the lines are kept")
            ok = pa.evaluate("id => !!document.querySelector(`#layer-nodes .node[data-node-id='${id}'] .att-face`)", G)
            check(ok, "drawn as a picture node again")
            shot(pa, "06_back_to_picture")
            pa.keyboard.press("Control+z")
            settle(pa, 250)
            check(N(pa, G)["imgg"] and N(pa, L)["parent"] == G, "Ctrl+Z: an image group with its children again (one step)")

            step("12. drawing a line over a plain picture makes it an image group by itself")
            gx, gy = w2s(pa, g0["x"] + 6, g0["y"] + g0["h"] - 6)
            pa.mouse.click(gx, gy)
            rclick(pa, gx, gy)
            choose(pa, "imgg-off")
            settle(pa, 250)
            check(N(pa, G)["type"] == "image", "a plain picture again")
            before = set(all_ids(pa))
            sx, sy = w2s(pa, g0["x"], g0["y"])
            tool(pa, "draw-polygon")
            for dx, dy in [(20, 150), (90, 120), (110, 175)]:
                pa.mouse.click(sx + dx, sy + dy)
            pa.keyboard.press("Enter")
            settle(pa, 250)
            made = new_ids(pa, before)
            check(len(made) == 1, f"one polygon made: {made}")
            check(N(pa, G)["type"] == "group" and N(pa, G)["imgg"], "the picture became an image group by itself")
            check(N(pa, made[0])["parent"] == G, "and the polygon is its child (one undo step)")
            pa.keyboard.press("Control+z")
            settle(pa, 250)
            check(N(pa, G)["type"] == "image" and N(pa, made[0]) is None, "Ctrl+Z: no polygon and a plain picture (one step)")
            shot(pa, "07_autowrap_undone")
            check(not errors, f"no page errors: {errors[:3]}")
            print("S7 IMAGE GROUP: OK", flush=True)
        except Exception as e:  # noqa: BLE001
            print("FAILED:", e, flush=True)
            try:
                shot(pa, "failure")
            except Exception:  # noqa: BLE001
                pass
            raise SystemExit(1)
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    run()
    sys.exit(0)
