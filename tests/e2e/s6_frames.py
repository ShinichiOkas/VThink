"""G1 E2E: manual-size frames ("枠" = a group whose outline the user sizes), two people, the real mouse.

Alice right-clicks the sheet -> ここに枠を作る (an EMPTY frame that stays), drags its corner handle to make it big,
drags a box into it (it joins), nests frames 5 deep (menu 枠を描く… = drag a rectangle), drags the outer one by its
title (everything inside follows) and an inner one (only that one + its insides), styles the outer frame
(title position / frame colour, dash, width / fill density / colour / corner radius) -> Bob sees it all; Ctrl+Z / Ctrl+Y;
reload keeps everything. An empty manual frame survives emptying (an auto-size group does not); a frame with a grid layout keeps
its manual size; 枠を自動サイズに戻す / 枠のサイズを固定 / 内容に合わせる.

Run: .venv\\Scripts\\python tests/e2e/s6_frames.py   (free port + temp data dir)
Screenshots go to tests/e2e/out/s6_frames_*.png.
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join, reload
from lib import quiet
from stage1_smoke import OUT, check, step, wait_editor
from stage3_groups import box, drag, make_box, parent, title_center, wait_js

SHEET = "frames"
VIEW = {"width": 1600, "height": 1000}
errors = []


def shot(page, name):
    p = OUT / f"s6_frames_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def rclick(page, x, y):
    page.mouse.click(x, y, button="right")
    page.wait_for_selector(".ctx-menu", state="visible", timeout=4000)


def choose(page, *keys):
    for k in keys[:-1]:
        page.locator(f'.ctx-item[data-key="{k}"]').first.hover()
    page.locator(f'.ctx-item[data-key="{keys[-1]}"]').first.click()
    time.sleep(0.08)


def item_disabled(page, key):
    return page.locator(f'.ctx-item[data-key="{key}"]').first.evaluate("e => e.classList.contains('disabled')")


def close_menu(page):
    page.keyboard.press("Escape")
    time.sleep(0.05)


def st(page, nid):
    """The node as drawn (mirror) + a few attributes."""
    return page.evaluate(
        """id => { const n = VT.app.model.doc.nodes[id]; if (!n) return null;
            return {x: n.x, y: n.y, w: n.w, h: n.h, parent: n.parent, depth: n.depth, fixed: !!n.fixed, type: n.type,
                    tpos: n.tpos, fillop: n.fillop, rx: n.rx, color: n.color, bcolor: n.bcolor, bstyle: n.bstyle, bwidth: n.bwidth}; }""", nid)


def frames_dom(page):
    return page.evaluate("() => Array.from(document.querySelectorAll('#layer-groups > .group')).map(g => g.dataset.nodeId)")


def handle(page, gid, c):
    return page.evaluate(
        """([id, c]) => { const e = document.querySelector(`.group[data-node-id="${id}"] .rz-handle.rz-${c}`);
            if (!e || e.parentNode.style.display === 'none') return null;
            const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", [gid, c])


def new_ids(page, before):
    return page.evaluate("b => Object.keys(VT.app.model.doc.nodes).filter(i => !b.includes(i) && VT.app.model.doc.nodes[i].type === 'group')", before)


def all_ids(page):
    return page.evaluate("() => Object.keys(VT.app.model.doc.nodes)")


def draw_frame(page, menu_at, a, b):
    """Right-click an empty spot -> 枠を描く… -> drag a rectangle from a to b. Returns the new frame's id."""
    before = all_ids(page)
    rclick(page, *menu_at)
    choose(page, "frame-draw")
    drag(page, a[0], a[1], b[0], b[1], steps=10)
    time.sleep(0.1)
    ids = new_ids(page, before)
    check(len(ids) == 1, f"one new frame ({ids})")
    return ids[0]


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-g1-")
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

            step("Alice right-clicks the empty sheet -> ここに枠を作る: an EMPTY manual frame 320x200 appears, selected, with corner handles")
            before = all_ids(pa)
            rclick(pa, 200, 150)
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check("ここに枠を作る" in labels and "枠を描く…" in labels, f"canvas menu offers both: {labels}")
            choose(pa, "frame")
            A = new_ids(pa, before)[0]
            a0 = st(pa, A)
            check(a0["fixed"] and a0["type"] == "group" and abs(a0["w"] - 320) < 1 and abs(a0["h"] - 200) < 1, f"manual frame 320x200 ({a0})")
            check(pa.evaluate("a => VT.app.model.doc.nodes && Object.keys(VT.app.model.doc.nodes).filter(i => VT.app.model.doc.nodes[i].parent === a).length", A) == 0, "it has no children")
            time.sleep(0.3)
            check(st(pa, A) is not None, "an empty manual frame is not removed")
            check(all(handle(pa, A, c) for c in ("nw", "ne", "se", "sw")), "4 corner handles are shown")
            wait_js(pb, "id => { const g = document.querySelector(`.group[data-node-id=\"${id}\"]`); return g && g.dataset.fixed === '1'; }", A)
            check(handle(pb, A, "se") is None, "Bob (not selected) sees no handles")

            step("Alice drags the bottom-right handle: 320x200 -> 820x560 (Bob sees the new size)")
            h = handle(pa, A, "se")
            drag(pa, h["x"], h["y"], h["x"] + 500, h["y"] + 360, steps=10)
            a1 = st(pa, A)
            check(abs(a1["w"] - 820) <= 2 and abs(a1["h"] - 560) <= 2 and a1["x"] == a0["x"] and a1["y"] == a0["y"], f"resized about the opposite corner ({a1})")
            wait_js(pb, "([id, w]) => Math.abs(VT.app.model.doc.nodes[id].w - w) < 2", [A, a1["w"]])
            check(st(pa, A) is not None and abs(st(pb, A)["h"] - a1["h"]) < 2, "Bob sees 820x560")

            step("a box made outside is dragged into the frame: it joins (the frame keeps its size)")
            inbox = make_box(pa, 1300, 250, "inbox")
            b = box(pa, inbox)
            drag(pa, b["cx"], b["cy"], 380, 280, steps=10)
            check(parent(pa, inbox) == A, "the box is now a child of the frame")
            check(abs(st(pa, A)["w"] - a1["w"]) < 1 and abs(st(pa, A)["h"] - a1["h"]) < 1, "the manual frame did not shrink or grow around its child")

            step("nest 5 deep with 枠を描く… (drag a rectangle): B in A, C in B, D in C, E in D")
            B = draw_frame(pa, (700, 620), (250, 400), (700, 680))
            C = draw_frame(pa, (600, 650), (280, 470), (520, 640))
            D = draw_frame(pa, (500, 620), (300, 520), (420, 600))
            E = draw_frame(pa, (400, 585), (320, 545), (390, 590))
            chain = [A, B, C, D, E]
            check([parent(pa, x) for x in chain] == ["root", A, B, C, D], f"nesting A > B > C > D > E: {[parent(pa, x) for x in chain]}")
            check([st(pa, x)["depth"] for x in chain] == [0, 1, 2, 3, 4], "5 levels (depth 0..4)")
            check(all(st(pa, x)["fixed"] for x in chain), "all are manual-size")
            order = [i for i in frames_dom(pa) if i in chain]
            check(order == chain, f"outer frames are drawn first (behind), inner ones on top: {order}")
            check(parent(pa, inbox) == A, "the earlier box stayed in A")
            wait_js(pb, "ids => ids.every(i => !!document.querySelector(`.group[data-node-id=\"${i}\"]`))", chain)
            shot(pa, "01_five_levels")

            step("a click that hits the INNER frame's title selects and moves only it (and what it holds), not the outer ones")
            snap = {x: st(pa, x) for x in chain + [inbox]}
            t = title_center(pa, E)
            drag(pa, t["x"], t["y"], t["x"] + 10, t["y"] + 6, steps=6)
            now = {x: st(pa, x) for x in chain + [inbox]}
            check(abs(now[E]["x"] - snap[E]["x"] - 10) < 1.5 and abs(now[E]["y"] - snap[E]["y"] - 6) < 1.5, "E moved by (10, 6)")
            check(all(now[x]["x"] == snap[x]["x"] and now[x]["y"] == snap[x]["y"] and now[x]["w"] == snap[x]["w"] for x in (A, B, C, D, inbox)), "A, B, C, D and the box did not move")
            check(parent(pa, E) == D, "E is still inside D")
            # C moves with D and E, A and B stay
            snap = {x: st(pa, x) for x in chain + [inbox]}
            t = title_center(pa, C)
            drag(pa, t["x"], t["y"], t["x"] + 25, t["y"] + 15, steps=8)
            now = {x: st(pa, x) for x in chain + [inbox]}
            moved = {x: (round(now[x]["x"] - snap[x]["x"]), round(now[x]["y"] - snap[x]["y"])) for x in chain + [inbox]}
            check(moved[C] == moved[D] == moved[E] and abs(moved[C][0] - 25) <= 7 and abs(moved[C][1] - 15) <= 7 and moved[A] == moved[B] == moved[inbox] == (0, 0), f"C carries D and E (snapping may shift a few px); A, B stay: {moved}")
            check([parent(pa, x) for x in chain] == ["root", A, B, C, D], "nesting unchanged")

            step("dragging the OUTER frame's title moves everything inside it (4 frames and the box)")
            snap = {x: st(pa, x) for x in chain + [inbox]}
            t = title_center(pa, A)
            drag(pa, t["x"], t["y"], t["x"] + 40, t["y"] + 30, steps=10)
            now = {x: st(pa, x) for x in chain + [inbox]}
            moved = {x: (round(now[x]["x"] - snap[x]["x"]), round(now[x]["y"] - snap[x]["y"])) for x in chain + [inbox]}
            check(len(set(moved.values())) == 1 and abs(moved[A][0] - 40) <= 7 and abs(moved[A][1] - 30) <= 7, f"all moved by the same (about 40, 30; snapping may shift a few px): {moved}")
            check([parent(pa, x) for x in chain] == ["root", A, B, C, D] and parent(pa, inbox) == A, "memberships unchanged")
            check(all(now[x]["w"] == snap[x]["w"] and now[x]["h"] == snap[x]["h"] for x in chain), "sizes unchanged")
            wait_js(pb, "([id, x]) => Math.abs(VT.app.model.doc.nodes[id].x - x) < 1.5", [E, now[E]["x"]])

            step("style A (right-click its title): title position, fill, corner radius, frame colour / dash / width, colour")
            t = title_center(pa, A)
            rclick(pa, t["x"], t["y"])
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check("枠を自動サイズに戻す" in labels and "内容に合わせる" in labels and "題の位置" in labels and "塗りの濃さ" in labels and "角丸" in labels and "枠線" in labels, f"frame menu: {labels}")
            choose(pa, "tpos", "tpos-center")
            t = title_center(pa, A)
            rclick(pa, t["x"], t["y"])
            choose(pa, "fill", "fillop-70")
            t = title_center(pa, A)
            rclick(pa, t["x"], t["y"])
            choose(pa, "color", "color-7")  # 緑
            t = title_center(pa, A)
            rclick(pa, t["x"], t["y"])
            choose(pa, "radius", "rx-20")
            t = title_center(pa, A)
            rclick(pa, t["x"], t["y"])
            choose(pa, "border", "border-color", "bcolor-4")  # 赤
            t = title_center(pa, A)
            rclick(pa, t["x"], t["y"])
            choose(pa, "border", "border-style", "bstyle-dashed")
            t = title_center(pa, A)
            rclick(pa, t["x"], t["y"])
            choose(pa, "border", "border-width", "bwidth-4")
            pa.mouse.click(1500, 900)  # deselect: the selected look (2.2 px) would hide the width
            a2 = st(pa, A)
            check(a2["tpos"] == "center" and a2["fillop"] == 0.7 and a2["rx"] == 20 and a2["color"] == "#30a46c" and a2["bcolor"] == "#e5484d" and a2["bstyle"] == "dashed" and a2["bwidth"] == 4, f"attributes stored: {a2}")
            ren = pa.evaluate(
                """id => { const g = document.querySelector(`.group[data-node-id="${id}"]`), o = g.querySelector('.group-outline'), tb = g.querySelector('.group-title-bg');
                    const cs = getComputedStyle(o), n = VT.app.model.doc.nodes[id];
                    return {tpos: g.dataset.tpos, rx: o.getAttribute('rx'), fillOpacity: cs.fillOpacity, fill: cs.fill, stroke: cs.stroke, dash: cs.strokeDasharray,
                            sw: o.getAttribute('stroke-width'), tbx: +tb.getAttribute('x'), tbw: +tb.getAttribute('width'), nx: n.x, nw: n.w}; }""", A)
            check(ren["tpos"] == "center" and ren["rx"] == "20" and abs(float(ren["fillOpacity"]) - 0.7) < 0.01, f"drawn: centre title, radius 20, fill 70%: {ren}")
            check(ren["stroke"] == "rgb(229, 72, 77)" and ren["dash"] not in ("none", "") and ren["sw"] == "4" and ren["fill"] == "rgb(48, 164, 108)", f"drawn: red dashed 4px frame, green fill: {ren}")
            check(abs((ren["tbx"] + ren["tbw"] / 2) - (ren["nx"] + ren["nw"] / 2)) < 1.5, "the title strip is in the middle of the top edge")
            wait_js(pb, "id => { const n = VT.app.model.doc.nodes[id]; return n.tpos === 'center' && n.bwidth === 4 && n.rx === 20; }", A)
            rb = pb.evaluate(
                """id => { const g = document.querySelector(`.group[data-node-id="${id}"]`), o = g.querySelector('.group-outline'), cs = getComputedStyle(o);
                    return {tpos: g.dataset.tpos, rx: o.getAttribute('rx'), fillOpacity: cs.fillOpacity, stroke: cs.stroke}; }""", A)
            check(rb["tpos"] == "center" and rb["rx"] == "20" and rb["stroke"] == "rgb(229, 72, 77)", f"Bob sees the same style: {rb}")
            shot(pa, "02_alice_styled")
            shot(pb, "02_bob_styled")

            step("Ctrl+Z undoes the last style step (frame width), Ctrl+Y brings it back")
            pa.keyboard.press("Control+z")
            check(st(pa, A)["bwidth"] is None, "width undone")
            check(st(pa, A)["bstyle"] == "dashed" and st(pa, A)["rx"] == 20, "only that one step")
            pa.keyboard.press("Control+y")
            check(st(pa, A)["bwidth"] == 4, "width redone")
            wait_js(pb, "id => VT.app.model.doc.nodes[id].bwidth === 4", A)

            step("reload: frames, nesting, sizes and styles are all still there")
            snap = {x: st(pa, x) for x in chain + [inbox]}
            reload(pa)
            now = {x: st(pa, x) for x in chain + [inbox]}
            check(now == snap, "identical after a reload")
            check([parent(pa, x) for x in chain] == ["root", A, B, C, D], "nesting after reload")

            step("an EMPTY manual frame stays; an auto-size group is removed when it becomes empty")
            before = all_ids(pa)
            rclick(pa, 1150, 150)
            choose(pa, "frame")
            F = new_ids(pa, before)[0]
            fb = box(pa, F)
            b1 = make_box(pa, 1250, 300, "b1")  # a double-click inside the frame: the new box joins it
            check(parent(pa, b1) == F, "a box made inside the frame belongs to it")
            b = box(pa, b1)
            drag(pa, b["cx"], b["cy"], 1300, 700, steps=10)
            check(parent(pa, b1) == "root", "dragged out of the frame -> leaves it")
            check(st(pa, F) is not None and not pa.evaluate("f => Object.keys(VT.app.model.doc.nodes).some(i => VT.app.model.doc.nodes[i].parent === f)", F), "the frame is empty now ...")
            fa = st(pa, F)
            check(fa["fixed"] and abs(fa["w"] - 320) < 1 and abs(fa["x"] - fb["x"]) < 1.5, "... and still there with its own size")
            # contrast: a Ctrl+G group (auto-size) disappears when emptied
            b2 = make_box(pa, 1100, 800, "b2")
            pa.mouse.click(box(pa, b1)["cx"], box(pa, b1)["cy"])
            pa.keyboard.down("Shift")
            pa.mouse.click(box(pa, b2)["cx"], box(pa, b2)["cy"])
            pa.keyboard.up("Shift")
            pa.keyboard.press("Control+g")
            G2 = pa.evaluate("() => VT.app.selectedNodeIds()[0]")
            check(st(pa, G2)["type"] == "group" and not st(pa, G2)["fixed"], "Ctrl+G makes an auto-size group")
            bb = box(pa, b1)
            drag(pa, bb["cx"], bb["cy"], 1500, 900, steps=8)
            check(parent(pa, b1) == "root" and st(pa, G2) is not None, "one box dragged out: the auto-size group is still there")
            bb = box(pa, b2)
            drag(pa, bb["cx"], bb["cy"], bb["cx"], 960, steps=8)
            check(parent(pa, b2) == "root", "the last box dragged out")
            check(st(pa, G2) is None, "the emptied auto-size group is gone")
            check(st(pa, F) is not None, "the emptied manual frame is still there")

            step("a frame with a grid layout keeps its manual size; the boxes are placed by the layout inside")
            ids3 = [b1, b2, make_box(pa, 1250, 880, "b3")]
            for nid_, (x, y) in zip(ids3, [(1200, 250), (1330, 250), (1260, 300)]):
                bb = box(pa, nid_)
                drag(pa, bb["cx"], bb["cy"], x, y, steps=8)
            check(all(parent(pa, i) == F for i in ids3), "3 boxes dragged into the frame")
            f_before = st(pa, F)
            t = title_center(pa, F)
            rclick(pa, t["x"], t["y"])
            choose(pa, "layout", "layout-grid")
            wait_js(pa, "f => VT.app.model.doc.nodes[f].layoutActive === 'grid' && !VT.app.model.anim", F)
            f_grid = st(pa, F)
            check(all(abs(f_grid[k] - f_before[k]) < 0.5 for k in ("x", "y", "w", "h")), f"manual outline unchanged by the layout: {f_grid}")
            rects = pa.evaluate("ids => ids.map(i => { const n = VT.app.model.doc.nodes[i]; return [n.x, n.y, n.w, n.h]; })", ids3)
            inside = all(r[0] >= f_grid["x"] and r[1] >= f_grid["y"] and r[0] + r[2] <= f_grid["x"] + f_grid["w"] and r[1] + r[3] <= f_grid["y"] + f_grid["h"] for r in rects)
            check(inside, f"the grid is laid out inside the frame {rects}")
            shot(pa, "03_grid_in_frame")
            t = title_center(pa, F)
            rclick(pa, t["x"], t["y"])
            choose(pa, "layout", "layout-free")
            wait_js(pa, "f => VT.app.model.doc.nodes[f].layoutActive === 'free' && !VT.app.model.anim", F)

            step("枠を自動サイズに戻す fits the outline to the boxes; 枠のサイズを固定 freezes it; 内容に合わせる re-fits a manual frame")
            t = title_center(pa, F)
            rclick(pa, t["x"], t["y"])
            choose(pa, "frame-auto")
            fa = st(pa, F)
            check(not fa["fixed"] and fa["w"] < f_before["w"], f"auto size: shrunk to its boxes ({fa['w']:.0f} < {f_before['w']:.0f})")
            t = title_center(pa, F)
            rclick(pa, t["x"], t["y"])
            choose(pa, "frame-fix")
            ff = st(pa, F)
            check(ff["fixed"] and abs(ff["w"] - fa["w"]) < 1 and abs(ff["h"] - fa["h"]) < 1, "固定: keeps the size it had")
            h = handle(pa, F, "se")
            drag(pa, h["x"], h["y"], h["x"] + 120, h["y"] + 90, steps=8)
            check(st(pa, F)["w"] > ff["w"] + 100, "grown by its handle")
            t = title_center(pa, F)
            rclick(pa, t["x"], t["y"])
            choose(pa, "frame-fit")
            fi = st(pa, F)
            check(fi["fixed"] and abs(fi["w"] - ff["w"]) < 2 and abs(fi["h"] - ff["h"]) < 2, "内容に合わせる: back to the boxes' bounds, still manual")
            # an empty frame cannot be made auto-size (it would vanish): the item is greyed
            t = title_center(pa, E)
            rclick(pa, t["x"], t["y"])
            check(item_disabled(pa, "frame-auto") and item_disabled(pa, "frame-fit"), "an empty frame: 自動サイズ / 内容に合わせる are greyed")
            close_menu(pa)

            step("dragging a frame into a BIGGER frame joins it, back out leaves it (and stays); a big frame dropped over a small one does NOT go inside it")
            S = draw_frame(pa, (1500, 450), (1250, 420), (1350, 500))   # small, empty
            Bg = draw_frame(pa, (1500, 850), (1150, 560), (1550, 780))  # big
            check(parent(pa, S) == "root" and parent(pa, Bg) == "root", "both start on the sheet")
            s0, bg0 = st(pa, S), st(pa, Bg)
            t = title_center(pa, S)
            drag(pa, t["x"], t["y"], t["x"] + (bg0["x"] + bg0["w"] / 2 - (s0["x"] + s0["w"] / 2)), t["y"] + (bg0["y"] + bg0["h"] / 2 - (s0["y"] + s0["h"] / 2)), steps=10)
            check(parent(pa, S) == Bg, "the small frame dragged onto the big one is now inside it")
            t = title_center(pa, S)
            drag(pa, t["x"], t["y"], t["x"], t["y"] - 210, steps=10)
            check(parent(pa, S) == "root" and st(pa, S) is not None and st(pa, S)["fixed"], "dragged back out: it is on the sheet again and still exists (empty frames stay)")
            s1, bg1 = st(pa, S), st(pa, Bg)
            t = title_center(pa, Bg)
            drag(pa, t["x"], t["y"], t["x"] + (s1["x"] + s1["w"] / 2 - (bg1["x"] + bg1["w"] / 2)), t["y"] + (s1["y"] + s1["h"] / 2 - (bg1["y"] + bg1["h"] / 2)), steps=10)
            bg2 = st(pa, Bg)
            check(abs(bg2["y"] - bg1["y"]) > 150, f"the big frame was moved over the small one ({bg1['y']:.0f} -> {bg2['y']:.0f})")
            check(parent(pa, Bg) == "root" and parent(pa, S) == "root", "the big frame did not turn into a child of the small one")

            step("resizing a frame that a mind map / tree / grid layout above draws elsewhere does not slide its boxes")
            K = draw_frame(pa, (1500, 500), (1180, 430), (1290, 545))   # inside the big frame
            check(parent(pa, K) == Bg, "K is a child of the big frame")
            kb = make_box(pa, 1220, 500, "kb")
            check(parent(pa, kb) == K, "kb is a child of K")
            t = title_center(pa, Bg)
            rclick(pa, t["x"], t["y"])
            choose(pa, "layout", "layout-grid")
            wait_js(pa, "f => VT.app.model.doc.nodes[f].layoutActive === 'grid' && !VT.app.model.anim", Bg)
            k0, kb0 = st(pa, K), st(pa, kb)
            moved_by_layout = pa.evaluate("k => { const n = VT.app.model.doc.nodes[k]; return [n.x - n.sx, n.y - n.sy]; }", K)
            check(abs(moved_by_layout[0]) > 20 or abs(moved_by_layout[1]) > 20, f"the grid drew K away from its stored position by {moved_by_layout}")
            t = title_center(pa, K)
            pa.mouse.click(t["x"], t["y"])
            h = handle(pa, K, "se")
            drag(pa, h["x"], h["y"], h["x"] + 40, h["y"] + 30, steps=8)
            k1, kb1 = st(pa, K), st(pa, kb)
            check(abs(k1["w"] - k0["w"] - 40) <= 2 and abs(k1["h"] - k0["h"] - 30) <= 2, f"K grew by (40, 30): {k0['w']:.0f}x{k0['h']:.0f} -> {k1['w']:.0f}x{k1['h']:.0f}")
            check(abs(k1["x"] - k0["x"]) < 0.6 and abs(k1["y"] - k0["y"]) < 0.6, "K's top-left stayed put")
            check(abs((kb1["x"] - k1["x"]) - (kb0["x"] - k0["x"])) < 0.6 and abs((kb1["y"] - k1["y"]) - (kb0["y"] - k0["y"])) < 0.6, "kb kept its place inside K")
            pa.mouse.click(1500, 950)  # deselect K: its layout toolbar would cover the big frame's title
            t = title_center(pa, Bg)
            rclick(pa, t["x"], t["y"])
            choose(pa, "layout", "layout-free")
            wait_js(pa, "f => VT.app.model.doc.nodes[f].layoutActive === 'free' && !VT.app.model.anim", Bg)
            shot(pa, "05_big_and_small")

            step("deleting the outer frame takes everything inside with it; Ctrl+Z brings it all back")
            n0 = len(all_ids(pa))
            t = title_center(pa, A)
            pa.mouse.click(t["x"], t["y"])
            pa.keyboard.press("Delete")
            check(all(st(pa, x) is None for x in chain + [inbox]), "frames and the box are gone")
            pa.keyboard.press("Control+z")
            check(len(all_ids(pa)) == n0 and [parent(pa, x) for x in chain] == ["root", A, B, C, D], "Ctrl+Z restored them all with their nesting")
            wait_js(pb, "id => !!document.querySelector(`.group[data-node-id=\"${id}\"]`)", E)
            pa.mouse.click(1500, 950)
            shot(pa, "04_final")

            quiet(pa, 400)  # a time.sleep would deliver no page event to the listeners
            errs = list(errors)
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
        if errors:
            print("page errors:", errors)
        sys.exit(1)
