"""E2E S7: block arrows stretch like PowerPoint's (web/js/arrowshapes.js, icons.js keepAspect 'shift' / turnsFrame, kinds.js VT.Rotate.frame / patch).

The user's words: 「矢印は横長に伸ばせるようにしてください」. Alice and Bob on one sheet, real mouse / keys:
  0. the drawing of every arrow at a square box is exactly its bundled SVG (arrowshapes.js and tools/iconlib/arrows.py agree);
     at 300 x 64 every arrow stays inside its frame.
  1. Alice places 右矢印 and drags its right-bottom corner far to the right (no Shift): 64 high, long. On screen the head keeps its
     length and width; only the shaft got longer. Bob draws the same. Ctrl+Z puts it back square in ONE step, Ctrl+Y long again.
     A non-arrow icon dragged the same way stays square (its ratio is kept).
  2. she turns it 90°: a long DOWN arrow, its box now tall (w and h swapped about the same centre), the picture fills the box. A line
     from a box ends on the arrow's box. Ctrl+Z: back to the long right arrow in ONE step.
  3. アイコン色 > 赤, Ctrl+C: the PNG shows the head only at the bottom (white beside the shaft halfway down, red beside it near the tip).
  4. Ctrl+V: the copy is the same tall down arrow.
  5. ファイル > 保存（JSON） -> a new sheet > ファイルから開く…: the same arrow (same box, turn and outline). Reload: the same.
  6. 「回転を戻す」: the long right arrow again (box back the long way); 「元の大きさに戻す」: the 64 x 64 square; Ctrl+Z each.

Run: .venv\\Scripts\\python tests/e2e/s7_arrow_stretch.py   (free port + temp data dir, downloads into the temp dir)
Screenshots: tests/e2e/out/s7stretch_*.png
"""
import re
import shutil
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import Host, join, reload
from stage1_smoke import OUT, check, step
from stage3_groups import box, make_box, wait_js, watch_errors, errors
from ux_menu_groups import choose, rclick
from s7_clip_png import read_clip, px, wait_image
from s7_saveload import save_via_menu, pick
from s7_icon_rotate import turn_to, handle_at

VIEW = {"width": 1400, "height": 900}
SHEET = "stretch"
ARROWS = ["right", "left", "up", "down", "left-right", "up-down", "quad", "u-turn", "bent", "circular",
          "striped-right", "notched-right", "pentagon", "chevron"]


def shot(page, name):
    p = OUT / f"s7stretch_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def blank(page):
    page.mouse.click(150, 860)


def node(page, nid):
    return page.evaluate("id => { const n = VT.app.model.node(id); return n ? {x: n.x, y: n.y, w: n.w, h: n.h, rot: n.rot == null ? null : n.rot} : null; }", nid)


def path_d(page, nid):
    return page.evaluate("id => { const p = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`); return p ? p.getAttribute('d') : null; }", nid)


def screen_points(page, nid):
    """The outline's points on the screen (the drawn path's d through its own screen matrix: the turn included)."""
    return page.evaluate("""id => { const p = document.querySelector(`.node[data-node-id="${id}"] .icon-art path`), m = p.getScreenCTM();
        const v = p.getAttribute('d').match(/-?[\\d.]+/g).map(Number), out = [];
        for (let i = 0; i < v.length; i += 2) out.push([m.a * v[i] + m.c * v[i + 1] + m.e, m.b * v[i] + m.d * v[i + 1] + m.f]);
        return out; }""", nid)


def right_arrow_parts(pts):
    """右矢印 points (tail-top, head-base-top, head-top, tip, head-bottom, head-base-bottom, tail-bottom) -> on-screen measures."""
    tail, base, head_top, tip, head_bot = pts[0], pts[1], pts[2], pts[3], pts[4]
    return {"head_len": tip[0] - base[0], "head_w": abs(head_bot[1] - head_top[1]), "shaft_len": base[0] - tail[0], "shaft_w": abs(pts[6][1] - pts[0][1])}


def drag_corner(page, nid, corner, dx, dy):
    h = handle_at(page, nid, f".rz-handle.rz-{corner}")
    check(h is not None, f"the {corner} handle is shown")
    page.mouse.move(h["x"], h["y"], steps=2)
    page.mouse.down()
    page.mouse.move(h["x"] + dx, h["y"] + dy, steps=10)
    page.mouse.up()


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7stretch-")
    host = Host(tmp).start()
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            perms = ["clipboard-read", "clipboard-write"]
            pa = browser.new_context(viewport=VIEW, permissions=perms, accept_downloads=True).new_page()
            pb = browser.new_context(viewport=VIEW).new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, host.sheet_url(SHEET), "Alice")
            join(pb, host.sheet_url(SHEET), "Bob")

            # ------------------------------------------------------------ 0
            step("0. at a square box every arrow is its bundled SVG; at 300 x 64 every arrow stays in its frame")
            res = pa.evaluate("""async names => { const out = {};
                for (const n of names) {
                  const t = await (await fetch('/icons/svg/arrow_' + n + '.svg')).text(), d0 = / d="([^"]+)"/.exec(t)[1];
                  const d1 = VT.ArrowShapes.draw('arrow_' + n, 64, 64).d, a = d0.match(/-?[\\d.]+/g).map(Number), b = d1.match(/-?[\\d.]+/g).map(Number);
                  const same = a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 0.011) && d0.replace(/[\\d.\\s-]/g, '') === d1.replace(/[\\d.\\s-]/g, '');
                  const L = VT.ArrowShapes.draw('arrow_' + n, 300, 64), c = L.d.match(/-?[\\d.]+/g).map(Number);
                  let inside = true; for (let i = 0; i < c.length; i += 2) if (c[i] < 0 || c[i] > L.vb[2] || c[i + 1] < 0 || c[i + 1] > L.vb[3]) inside = false;
                  out[n] = [same, inside, L.vb[2] / L.vb[3]];
                } return out; }""", ARROWS)
            bad = [n for n, r in res.items() if not r[0]]
            check(not bad, f"square = bundled SVG for all 14 ({bad or 'all equal'})")
            check(all(r[1] and abs(r[2] - 300 / 64) < 0.01 for r in res.values()), "every arrow fits a 300 x 64 frame")

            # ------------------------------------------------------------ 1
            step("1. Alice places 右矢印 and drags its corner far to the right: long, the head unchanged")
            pa.click("#btn-icons")
            pa.click('#icon-panel .ip-tab[data-cat="arrow"]')
            pa.click('#icon-panel .ip-item[data-icon="arrow_right"]')
            pa.click("#icon-panel .ip-close")
            nid = pa.evaluate("Object.values(VT.app.model.doc.nodes).find(n => n.type === 'icon').id")
            wait_js(pa, "id => document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`)", nid)
            blank(pa)
            sq = right_arrow_parts(screen_points(pa, nid))
            b = box(pa, nid)
            pa.mouse.click(b["cx"], b["cy"])
            title = pa.evaluate("id => document.querySelector(`.node[data-node-id=\"${id}\"] .rz-handle title`).textContent", nid)
            check("Shift で縦横比を保つ" in title, f"the corner handle says it stretches freely ({title})")
            drag_corner(pa, nid, "se", 260, 0)
            n1 = node(pa, nid)
            check(n1["h"] == 64 and n1["w"] >= 300, f"long and still 64 high ({n1['w']}x{n1['h']})")
            blank(pa)
            lg = right_arrow_parts(screen_points(pa, nid))
            print(f"  square: {sq}\n  long:   {lg}", flush=True)
            check(abs(lg["head_len"] - sq["head_len"]) < 1 and abs(lg["head_w"] - sq["head_w"]) < 1, "the head keeps its length and width (not squashed or smeared)")
            check(abs(lg["shaft_w"] - sq["shaft_w"]) < 1, "the shaft keeps its thickness")
            check(lg["shaft_len"] > sq["shaft_len"] + 250, "only the shaft got longer")
            ab = box(pa, nid)
            check(abs(lg["shaft_len"] + lg["head_len"] - (ab["w"] - 2 * 6 * 64 / 96)) < 2, "tail to tip spans the box (6/96 margins)")
            d_long = path_d(pa, nid)
            wait_js(pb, "([id, w]) => VT.app.model.node(id).w === w", [nid, n1["w"]])
            pb.wait_for_function("([id, d]) => { const p = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`); return p && p.getAttribute('d') === d; }", arg=[nid, d_long])
            check(True, "Bob draws the same long arrow")
            shot(pa, "01_long")
            shot(pb, "01_bob_long")
            pa.keyboard.press("Control+z")
            wait_js(pb, "id => VT.app.model.node(id).w === 64", nid)
            check(node(pa, nid)["w"] == 64 and node(pa, nid)["h"] == 64, "Ctrl+Z: square again in one step")
            pa.keyboard.press("Control+y")
            wait_js(pb, "([id, w]) => VT.app.model.node(id).w === w", [nid, n1["w"]])
            check(path_d(pa, nid) == d_long, "Ctrl+Y: long again")

            other = pa.evaluate("""() => { const ic = VT.Icons.catalog.icons.find(i => i.category !== 'arrow');
                return VT.Icons.place(ic.id, ic.name, 900, 300); }""")
            wait_js(pa, "id => document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art`)", other)
            ob = box(pa, other)
            pa.mouse.click(ob["cx"], ob["cy"])
            drag_corner(pa, other, "se", 120, 0)
            on = node(pa, other)
            check(on["w"] == on["h"] and on["w"] > 64, f"a non-arrow icon still keeps its ratio ({on['w']}x{on['h']})")
            pa.evaluate("id => { VT.app.sel.only('node', id); }", other)
            pa.keyboard.press("Delete")
            wait_js(pa, "id => !VT.app.model.node(id)", other)

            # ------------------------------------------------------------ 2
            step("2. turn it 90°: a long down arrow in a tall box; Ctrl+Z in one step")
            blank(pa)
            b = box(pa, nid)
            pa.mouse.click(b["cx"], b["cy"])
            turn_to(pa, nid, 90)
            n2 = node(pa, nid)
            check(n2["rot"] == 90 and n2["w"] == n1["h"] and n2["h"] == n1["w"], f"rot 90, w and h swapped ({n2})")
            check(abs((n2["x"] + n2["w"] / 2) - (n1["x"] + n1["w"] / 2)) <= 1 and abs((n2["y"] + n2["h"] / 2) - (n1["y"] + n1["h"] / 2)) <= 1, "about the same centre")
            blank(pa)
            pts, tb = screen_points(pa, nid), box(pa, nid)
            xs, ys = [p[0] for p in pts], [p[1] for p in pts]
            check(min(xs) >= tb["x"] - 1 and max(xs) <= tb["x"] + tb["w"] + 1 and min(ys) >= tb["y"] - 1 and max(ys) <= tb["y"] + tb["h"] + 1,
                  f"the turned picture lies inside its (tall) box {min(xs):.0f}..{max(xs):.0f} x {min(ys):.0f}..{max(ys):.0f} vs {tb}")
            tip = pts[3]
            check(abs(tip[0] - tb["cx"]) < 1 and tip[1] > tb["y"] + tb["h"] - 6, f"it points down (tip {tip})")
            dn = right_arrow_parts([[p[1], p[0]] for p in pts])  # measured along y
            check(abs(dn["head_len"] - sq["head_len"]) < 1 and abs(dn["head_w"] - sq["head_w"]) < 1, "the head is the same head")
            wait_js(pb, "id => VT.app.model.node(id).rot === 90", nid)
            pb.wait_for_function("([id, d]) => { const p = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`); return p && p.getAttribute('d') === d; }", arg=[nid, path_d(pa, nid)])
            check(node(pb, nid) == n2, "Bob has the same box and turn")
            shot(pa, "02_rot90")
            shot(pb, "02_bob_rot90")
            pa.keyboard.press("Control+z")
            wait_js(pb, "id => VT.app.model.node(id).rot == null", nid)
            check(node(pa, nid) == n1, f"Ctrl+Z: the long right arrow again, in one step ({node(pa, nid)})")
            pa.keyboard.press("Control+y")
            wait_js(pb, "id => VT.app.model.node(id).rot === 90", nid)
            check(node(pa, nid) == n2, "Ctrl+Y: the tall down arrow again")
            src = make_box(pa, 200, 700, "source")
            pa.evaluate("([a, b]) => VT.app.connect(a, b)", [src, nid])
            end = pa.evaluate("""() => { const e = Object.values(VT.app.model.doc.edges)[0], p = document.querySelector(`.edge[data-edge-id="${e.id}"] path`);
                                         const q = p.getPointAtLength(p.getTotalLength()); return [q.x, q.y]; }""")
            n2w = node(pa, nid)
            on_edge = (abs(end[0] - n2w["x"]) < 3 or abs(end[1] - n2w["y"] - n2w["h"]) < 3) and n2w["x"] - 3 <= end[0] <= n2w["x"] + n2w["w"] + 3 and n2w["y"] - 3 <= end[1] <= n2w["y"] + n2w["h"] + 3
            check(on_edge, f"the line ends on the tall box of the down arrow {end} vs {n2w}")

            # ------------------------------------------------------------ 3
            step("3. red, then Ctrl+C: the PNG has the head only at the bottom")
            b = box(pa, nid)
            rclick(pa, b["cx"], b["cy"])
            red_idx = pa.evaluate("VT.PALETTE.findIndex(c => c[1] === '赤')")
            choose(pa, "icolor", f"icolor-{red_idx}")
            pa.wait_for_function("id => getComputedStyle(document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`)).fill === 'rgb(229, 72, 77)'", arg=nid)
            pb.wait_for_function("id => { const p = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`); return p && getComputedStyle(p).fill === 'rgb(229, 72, 77)'; }", arg=nid)
            pa.evaluate("id => { VT.app.sel.only('node', id); VT.app.clipboard.lastImage = null; VT.app.requestRender(); }", nid)
            pa.mouse.move(1300, 850)
            pa.keyboard.press("Control+c")
            li = wait_image(pa)
            read_clip(pa)
            n = node(pa, nid)

            def at(wx, wy):
                return px(pa, (wx - li["x"]) * li["scale"], (wy - li["y"]) * li["scale"])
            cx, u = n["x"] + n["w"] / 2, n["w"] / 96
            shaft_mid = at(cx, n["y"] + n["h"] * 0.5)
            beside_mid = at(cx + 15 * u, n["y"] + n["h"] * 0.6)          # 15/96 off the axis: outside the shaft (12), inside the head (30)
            beside_tip = at(cx + 15 * u, n["y"] + n["h"] - 30 * u)      # the same offset, in the head near the tip
            print(f"  shaft {shaft_mid} beside-mid {beside_mid} beside-tip {beside_tip}", flush=True)
            check(shaft_mid[0] > 180 and shaft_mid[1] < 120, f"red on the shaft halfway down {shaft_mid}")
            check(min(beside_mid[:3]) > 200, f"white beside the shaft halfway down (a stretched picture would have its head there) {beside_mid}")
            check(beside_tip[0] > 180 and beside_tip[1] < 120, f"red beside the axis near the tip (the head) {beside_tip}")

            # ------------------------------------------------------------ 4
            step("4. Ctrl+V: the copy is the same tall down arrow")
            d_rot = path_d(pa, nid)
            ids0 = set(pa.evaluate("Object.keys(VT.app.model.doc.nodes)"))
            pa.mouse.move(900, 450)
            pa.keyboard.press("Control+v")
            wait_js(pa, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'icon').length === n", 2)
            cp = [i for i in pa.evaluate("Object.keys(VT.app.model.doc.nodes)") if i not in ids0 and pa.evaluate("id => VT.app.model.node(id).type", i) == "icon"][0]
            nc = node(pa, cp)
            check(nc["w"] == n["w"] and nc["h"] == n["h"] and nc["rot"] == 90, f"the copy: same box and turn ({nc})")
            wait_js(pa, "id => document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`)", cp)
            check(path_d(pa, cp) == d_rot, "the copy draws the same outline")
            shot(pa, "03_pasted")
            pa.keyboard.press("Control+z")
            wait_js(pa, "id => !VT.app.model.node(id)", cp)

            # ------------------------------------------------------------ 5
            step("5. save (JSON) -> a new sheet -> open: the same arrow; reload: the same")
            f1 = Path(tmp) / "stretch.json"
            _, data, _ = save_via_menu(pa, f1)
            saved = [x for x in (data["nodes"] if isinstance(data["nodes"], list) else data["nodes"].values()) if x.get("type") == "icon"]
            check(len(saved) == 1 and saved[0]["w"] == n["w"] and saved[0]["h"] == n["h"] and saved[0].get("rot") == 90, "the file has the box and the turn")
            join(pa, host.sheet_url("stretch2"), "Alice")
            pick(pa, "file-open", f1)
            wait_js(pa, "() => document.querySelector('.node[data-kind=icon] .icon-art path')")
            n5 = pa.evaluate("() => { const n = Object.values(VT.app.model.doc.nodes).find(n => n.type === 'icon'); return {w: n.w, h: n.h, rot: n.rot}; }")
            d5 = pa.evaluate("() => document.querySelector('.node[data-kind=icon] .icon-art path').getAttribute('d')")
            check(n5 == {"w": n["w"], "h": n["h"], "rot": 90} and d5 == d_rot, f"opened: the same box, turn and outline ({n5})")
            shot(pa, "04_opened")
            join(pa, host.sheet_url(SHEET), "Alice")
            reload(pa)
            wait_js(pa, "id => document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`)", nid)
            check(node(pa, nid) == n and path_d(pa, nid) == d_rot, "after a reload: the same")
            shot(pa, "05_after_reload")

            # ------------------------------------------------------------ 6
            step("6. 「回転を戻す」: the long right arrow; 「元の大きさに戻す」: the square; Ctrl+Z each")
            b = box(pa, nid)
            rclick(pa, b["cx"], b["cy"])
            choose(pa, "icon-unrotate")
            wait_js(pb, "id => VT.app.model.node(id).rot == null", nid)
            n6 = node(pa, nid)
            check(n6["rot"] is None and n6["w"] == n["h"] and n6["h"] == n["w"], f"回転を戻す: straight, the box back the long way ({n6})")
            check(path_d(pa, nid) == d_long, "drawn as the long right arrow again")
            blank(pa)
            shot(pa, "06_unrotated")
            pa.keyboard.press("Control+z")
            wait_js(pb, "id => VT.app.model.node(id).rot === 90", nid)
            check(node(pa, nid) == n, "Ctrl+Z: turned and tall again")
            b = box(pa, nid)
            rclick(pa, b["cx"], b["cy"])
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check("元の大きさに戻す" in labels, f"the menu has 元の大きさに戻す {labels}")
            choose(pa, "icon-size-reset")
            wait_js(pb, "id => VT.app.model.node(id).w === 64", nid)
            n7 = node(pa, nid)
            check(n7["w"] == 64 and n7["h"] == 64 and n7["rot"] == 90, f"元の大きさに戻す: 64 x 64 (still turned) ({n7})")
            blank(pa)
            shot(pa, "07_reset")
            pa.keyboard.press("Control+z")
            wait_js(pb, "([id, h]) => VT.app.model.node(id).h === h", [nid, n["h"]])
            check(node(pa, nid) == n, "Ctrl+Z: long again")

            if errors:
                raise AssertionError("page errors: " + "; ".join(errors))
            print("S7 ARROW STRETCH OK", flush=True)
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except Exception as e:
        print("FAIL:", repr(e), file=sys.stderr, flush=True)
        sys.exit(1)
