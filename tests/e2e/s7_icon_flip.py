"""E2E S7: icons can be mirrored (node attrs `flipX` / `flipY`, kinds.js VT.Rotate.flipTransform / flipPatch, icons.js 左右反転 / 上下反転).

The mirror is applied in the picture's own frame inside the turn (PowerPoint), and the menu mirrors the picture AS SEEN ON SCREEN
(a turned icon gets rot -> 360 - rot). "Mirrored" is checked on the drawn outline: every point of the path through its screen matrix
is the mirror (about the box's centre line) of the same point before.

Alice and Bob on one sheet, real mouse / keys:
  1. Alice places 環状矢印; right-click has 左右反転 / 上下反転; 左右反転: flipX, the ring is the mirror image (turns the other way),
     Bob draws it mirrored too.
  2. undo: Ctrl+Z un-flips in one step, Ctrl+Y flips again; 左右反転 again un-flips (flipX gone); Ctrl+Z: flipped again.
  3. flip + turn: she turns the flipped ring 90° with the handle (the handle follows the mouse: right of the box); 左右反転 on the
     turned ring is the on-screen mirror (rot 270, flipX gone); Ctrl+Z: rot 90 + flipX again.
  4. 右矢印 stretched to a long arrow, 左右反転: the tip is on the left; turned 90°: a long arrow pointing UP in a tall box;
     上下反転: points down; 元の大きさに戻す keeps the flip; アイコン色 keeps the flip.
  5. 環状矢印 stretched (an ellipse), 左右反転: the mirror image.
  6. a bundled (non-arrow) icon with a label, 上下反転: drawn upside down, the label is not mirrored.
  7. several selected (two icons + a box): 左右反転 flips each icon, the box is untouched, one Ctrl+Z puts both back.
  8. Ctrl+C on the flipped long arrow: the PNG shows it pointing left. Ctrl+V: the copy is flipped too.
  9. ファイル > 保存（JSON） -> a new sheet > ファイルから開く…: flips come back; reload: still flipped.

Run: .venv\\Scripts\\python tests/e2e/s7_icon_flip.py   (free port + temp data dir, downloads into the temp dir)
Screenshots: tests/e2e/out/s7flip_*.png
"""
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
from s7_arrow_stretch import screen_points, drag_corner

VIEW = {"width": 1400, "height": 900}
SHEET = "flip"


def shot(page, name):
    p = OUT / f"s7flip_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def blank(page):
    page.mouse.click(150, 860)


def node(page, nid):
    return page.evaluate("""id => { const n = VT.app.model.node(id); if (!n) return null;
        return {x: n.x, y: n.y, w: n.w, h: n.h, rot: n.rot == null ? null : n.rot, flipX: n.flipX == null ? null : n.flipX,
                flipY: n.flipY == null ? null : n.flipY, icolor: n.icolor || null}; }""", nid)


def flip_t(page, nid):
    return page.evaluate("id => { const g = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-flip`); return g ? g.getAttribute('transform') : null; }", nid)


def labels(page):
    return page.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")


def place(page, icon):
    page.click("#btn-icons")
    page.click('#icon-panel .ip-tab[data-cat="arrow"]')
    before = page.evaluate("Object.keys(VT.app.model.doc.nodes)")
    page.click(f'#icon-panel .ip-item[data-icon="{icon}"]')
    page.click("#icon-panel .ip-close")
    nid = page.evaluate("b => Object.keys(VT.app.model.doc.nodes).find(k => !b.includes(k))", before)
    wait_js(page, "id => document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`)", nid)
    return nid


def menu_flip(page, nid, key):
    b = box(page, nid)
    rclick(page, b["cx"], b["cy"])
    choose(page, key)
    blank(page)


def mirrored(before, after, b, axis="x", tol=0.6):
    """after[i] is the mirror of before[i] about the box centre line (vertical for 'x', horizontal for 'y')."""
    if len(before) != len(after) or not before:
        return False
    for (x0, y0), (x1, y1) in zip(before, after):
        mx, my = (2 * b["cx"] - x0, y0) if axis == "x" else (x0, 2 * b["cy"] - y0)
        if abs(mx - x1) > tol or abs(my - y1) > tol:
            return False
    return True


def moved(before, after):
    return max(abs(a[0] - c[0]) + abs(a[1] - c[1]) for a, c in zip(before, after)) > 5


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7flip-")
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

            # ------------------------------------------------------------ 1
            step("1. 環状矢印, right-click 左右反転: the mirror image; Bob sees it")
            ring = place(pa, "arrow_circular")
            wait_js(pb, "id => document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`)", ring)
            blank(pa)
            b = box(pa, ring)
            p0 = screen_points(pa, ring)
            rclick(pa, b["cx"], b["cy"])
            lb = labels(pa)
            check("左右反転" in lb and "上下反転" in lb, f"the menu has 左右反転 and 上下反転 {lb}")
            choose(pa, "icon-flip-h")
            blank(pa)
            n = node(pa, ring)
            check(n["flipX"] is True and n["flipY"] is None and n["rot"] is None, f"flipX = true ({n})")
            p1 = screen_points(pa, ring)
            check(mirrored(p0, p1, b) and moved(p0, p1), "the ring is drawn as its left-right mirror (it turns the other way)")
            check(flip_t(pa, ring) == "matrix(-1 0 0 1 64 0)", f"drawn mirrored in its frame {flip_t(pa, ring)}")
            pb.wait_for_function("id => { const g = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-flip`); return g && g.getAttribute('transform') === 'matrix(-1 0 0 1 64 0)'; }", arg=ring)
            check(True, "Bob draws it mirrored: matrix(-1 0 0 1 64 0)")
            shot(pa, "01_ring_flipped")
            shot(pb, "01_bob_ring_flipped")

            # ------------------------------------------------------------ 2
            step("2. undo / redo / flip again")
            pa.keyboard.press("Control+z")
            wait_js(pb, "id => VT.app.model.node(id).flipX == null", ring)
            check(flip_t(pa, ring) is None and screen_points(pa, ring) == p0, "Ctrl+Z: not flipped, in one step")
            pa.keyboard.press("Control+y")
            wait_js(pb, "id => VT.app.model.node(id).flipX === true", ring)
            check(node(pa, ring)["flipX"] is True, "Ctrl+Y: flipped again")
            menu_flip(pa, ring, "icon-flip-h")
            wait_js(pb, "id => VT.app.model.node(id).flipX == null", ring)
            check(node(pa, ring)["flipX"] is None and flip_t(pa, ring) is None, "左右反転 again: un-flipped (no flipX)")
            pa.keyboard.press("Control+z")
            wait_js(pb, "id => VT.app.model.node(id).flipX === true", ring)
            check(node(pa, ring)["flipX"] is True, "Ctrl+Z: one step back to flipped")

            # ------------------------------------------------------------ 3
            step("3. turn the flipped ring 90°; 左右反転 on the turned ring is the on-screen mirror")
            pa.mouse.click(b["cx"], b["cy"])
            turn_to(pa, ring, 90)
            n = node(pa, ring)
            check(n["rot"] == 90 and n["flipX"] is True, f"rot 90, still flipped ({n})")
            h = handle_at(pa, ring, ".rot-handle")
            check(h["x"] > b["x"] + b["w"] + 10 and abs(h["y"] - b["cy"]) < 3, f"the handle followed the mouse round (right of the box) {h}")
            shot(pa, "02_ring_flipped_rot90")
            blank(pa)
            q0 = screen_points(pa, ring)
            menu_flip(pa, ring, "icon-flip-h")
            n = node(pa, ring)
            check(n["rot"] == 270 and n["flipX"] is None, f"rot 270, no flipX ({n})")
            check(mirrored(q0, screen_points(pa, ring), b), "the turned ring is mirrored as seen on screen")
            wait_js(pb, "id => VT.app.model.node(id).rot === 270", ring)
            pa.keyboard.press("Control+z")
            wait_js(pb, "id => VT.app.model.node(id).rot === 90 && VT.app.model.node(id).flipX === true", ring)
            check(screen_points(pa, ring) == q0, "Ctrl+Z: rot 90 + flipX again (the turn is intact)")

            # ------------------------------------------------------------ 4
            step("4. a long 右矢印, flipped: points left; turned 90°: points up; 上下反転: down; size reset / colour keep it")
            ra = place(pa, "arrow_right")
            blank(pa)
            rb = box(pa, ra)
            pa.mouse.click(rb["cx"], rb["cy"])
            drag_corner(pa, ra, "se", 100, 0)
            blank(pa)
            n = node(pa, ra)
            check(n["w"] > 140 and n["h"] == 64, f"stretched long ({n})")
            rb = box(pa, ra)
            r0 = screen_points(pa, ra)
            menu_flip(pa, ra, "icon-flip-h")
            r1 = screen_points(pa, ra)
            check(node(pa, ra)["flipX"] is True and mirrored(r0, r1, rb), "the long arrow is mirrored")
            tip = r1[3]
            check(abs(tip[0] - rb["x"]) < 8, f"its tip is at the left end of the box {tip} vs x={rb['x']}")
            check(flip_t(pa, ra) == f"matrix(-1 0 0 1 {n['w']} 0)", f"mirrored in its own frame {flip_t(pa, ra)}")
            pa.mouse.click(rb["cx"], rb["cy"])
            turn_to(pa, ra, 90)
            blank(pa)
            n = node(pa, ra)
            check(n["rot"] == 90 and n["flipX"] is True and n["w"] == 64 and n["h"] > 140, f"turned 90: a tall box, still flipped ({n})")
            rb = box(pa, ra)
            r2 = screen_points(pa, ra)
            tip = r2[3]
            check(abs(tip[1] - rb["y"]) < 8 and abs(tip[0] - rb["cx"]) < 3, f"a flipped right arrow turned 90° points UP {tip} vs {rb}")
            shot(pa, "03_long_flipped_rot90")
            menu_flip(pa, ra, "icon-flip-v")
            n = node(pa, ra)
            check(n["flipY"] is True and n["rot"] == 270, f"上下反転: flipY, rot 270 ({n})")
            r3 = screen_points(pa, ra)
            check(mirrored(r2, r3, rb, "y") and abs(r3[3][1] - (rb["y"] + rb["h"])) < 8, "上下反転: points down (the on-screen mirror)")
            check(n["w"] == 64 and n["h"] > 140, "the box did not change")
            pa.keyboard.press("Control+z")
            wait_js(pa, "id => VT.app.model.node(id).flipY == null && VT.app.model.node(id).rot === 90", ra)
            red_idx = pa.evaluate("VT.PALETTE.findIndex(c => c[1] === '赤')")
            red = pa.evaluate("VT.PALETTE[%d][0]" % red_idx)
            rclick(pa, rb["cx"], rb["cy"])
            choose(pa, "icolor", f"icolor-{red_idx}")
            blank(pa)
            n = node(pa, ra)
            check(n["icolor"] == red and n["flipX"] is True and screen_points(pa, ra) == r2, "アイコン色: red, still flipped and drawn the same")
            rclick(pa, rb["cx"], rb["cy"])
            choose(pa, "icon-size-reset")
            blank(pa)
            n = node(pa, ra)
            check(n["w"] == 64 and n["h"] == 64 and n["flipX"] is True and n["rot"] == 90, f"元の大きさに戻す: square, flip + turn kept ({n})")
            pa.keyboard.press("Control+z")
            wait_js(pa, "id => VT.app.model.node(id).h > 140", ra)

            # ------------------------------------------------------------ 5
            step("5. a stretched 環状矢印 (an ellipse), 左右反転: the mirror image")
            ring2 = place(pa, "arrow_circular")
            blank(pa)
            b2 = box(pa, ring2)
            pa.mouse.click(b2["cx"], b2["cy"])
            drag_corner(pa, ring2, "se", 90, 0)
            blank(pa)
            n = node(pa, ring2)
            check(n["w"] > 120 and n["h"] == 64, f"the ring is stretched ({n})")
            b2 = box(pa, ring2)
            e0 = screen_points(pa, ring2)
            menu_flip(pa, ring2, "icon-flip-h")
            e1 = screen_points(pa, ring2)
            check(node(pa, ring2)["flipX"] is True and mirrored(e0, e1, b2) and moved(e0, e1), "the stretched ring is mirrored")
            shot(pa, "04_stretched_ring_flipped")

            # ------------------------------------------------------------ 6
            step("6. a bundled icon with a label, 上下反転: upside down, the label is not mirrored")
            ic = pa.evaluate("() => VT.Icons.loadCatalog().then(c => { const i = c.icons.find(x => !x.id.startsWith('arrow_')); return VT.Icons.place(i.id, 'ラベル', 700, 600); })")
            wait_js(pa, "id => document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art`) && document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art`).childNodes.length", ic)
            blank(pa)
            menu_flip(pa, ic, "icon-flip-v")
            check(node(pa, ic)["flipY"] is True and flip_t(pa, ic) == "matrix(1 0 0 -1 0 64)", f"flipY, drawn mirrored {flip_t(pa, ic)}")
            m = pa.evaluate("""id => { const g = document.querySelector(`.node[data-node-id="${id}"]`), a = g.querySelector('.icon-art').getScreenCTM(),
                                  t = g.querySelector('.icon-label'); return {art: a.d, label: t.getScreenCTM().d, inside: !!t.closest('.icon-flip')}; }""", ic)
            check(m["art"] < 0 and m["label"] > 0 and not m["inside"], f"the picture is upside down, the label is not ({m})")
            wait_js(pb, "id => VT.app.model.node(id) && VT.app.model.node(id).flipY === true", ic)
            shot(pa, "05_bundled_flipped_v")

            # ------------------------------------------------------------ 7
            step("7. several selected: 左右反転 flips each icon, a box is untouched; one Ctrl+Z")
            bx = make_box(pa, 300, 700, "box")
            before = {i: node(pa, i) for i in (ring2, ic, bx)}
            pa.evaluate("ids => { VT.app.sel.clear(); ids.forEach(i => VT.app.sel.add('node', i)); VT.app.requestRender(); }", [ring2, ic, bx])
            bb = box(pa, ic)
            rclick(pa, bb["cx"], bb["cy"])
            lb = labels(pa)
            check("左右反転" in lb and "上下反転" in lb, f"the several-selected menu has 左右反転 / 上下反転 {lb}")
            choose(pa, "icon-flip-h")
            check(node(pa, ring2)["flipX"] is None and node(pa, ic)["flipX"] is True, "each icon toggled its own flipX")
            check(pa.evaluate("id => VT.app.model.node(id).flipX", bx) is None, "the box got no flip")
            wait_js(pb, "id => VT.app.model.node(id).flipX === true", ic)
            blank(pa)
            pa.keyboard.press("Control+z")
            wait_js(pa, "([a, b]) => VT.app.model.node(a).flipX === true && VT.app.model.node(b).flipX == null", [ring2, ic])
            check(True, "one Ctrl+Z puts both back")

            # ------------------------------------------------------------ 8
            step("8. Ctrl+C on the flipped long arrow (turned back to 0): the PNG points left; Ctrl+V: the copy is flipped")
            pa.evaluate("id => { VT.app.sel.only('node', id); VT.app.requestRender(); }", ra)
            rb = box(pa, ra)
            rclick(pa, rb["cx"], rb["cy"])
            choose(pa, "icon-unrotate")
            blank(pa)
            n = node(pa, ra)
            check(n["rot"] is None and n["flipX"] is True and n["w"] > 140, f"回転を戻す: straight, still flipped, long ({n})")
            pa.evaluate("id => { VT.app.sel.only('node', id); VT.app.clipboard.lastImage = null; VT.app.requestRender(); }", ra)
            pa.mouse.move(1300, 850)
            pa.keyboard.press("Control+c")
            li = wait_image(pa)
            read_clip(pa)
            # a point inside the drawn head, above the shaft: near the head's top corner, halfway down to the shaft's edge (world coords)
            pts = screen_points(pa, ra)
            hx = pts[2][0] + 0.1 * (pts[3][0] - pts[2][0])
            hy = (pts[2][1] + pts[1][1]) / 2
            w = pa.evaluate("([x, y]) => VT.Attach.clientToWorld({x: x, y: y})", [hx, hy])
            check(w["x"] < n["x"] + n["w"] / 2, f"the drawn head is in the left half {w}")

            def at(wx, wy):
                return px(pa, (wx - li["x"]) * li["scale"], (wy - li["y"]) * li["scale"])
            head_left, head_right = at(w["x"], w["y"]), at(2 * n["x"] + n["w"] - w["x"], w["y"])
            check(head_left[1] < 150 and head_left[0] > 150, f"the PNG is red there (the head points left) {head_left}")
            check(min(head_right[:3]) > 200, f"the PNG is white at the mirrored spot on the right (no head there) {head_right}")
            before_ids = pa.evaluate("Object.keys(VT.app.model.doc.nodes)")
            pa.mouse.move(900, 300)
            pa.keyboard.press("Control+v")
            wait_js(pa, "b => Object.keys(VT.app.model.doc.nodes).some(k => !b.includes(k) && VT.app.model.node(k).type === 'icon')", before_ids)
            cp = pa.evaluate("b => Object.keys(VT.app.model.doc.nodes).find(k => !b.includes(k) && VT.app.model.node(k).type === 'icon')", before_ids)
            wait_js(pa, "id => document.querySelector(`.node[data-node-id=\"${id}\"] .icon-flip`)", cp)
            check(node(pa, cp)["flipX"] is True and flip_t(pa, cp) == flip_t(pa, ra), "the pasted copy is flipped and drawn the same")
            shot(pa, "06_pasted")

            # ------------------------------------------------------------ 9
            step("9. JSON save -> a new sheet -> open: flips come back; reload: still flipped")
            f1 = Path(tmp) / "flip.json"
            _, data, _ = save_via_menu(pa, f1)
            nodes = data["nodes"] if isinstance(data["nodes"], list) else list(data["nodes"].values())
            saved = {x["id"]: x for x in nodes}
            check(saved[ring].get("flipX") is True and saved[ring].get("rot") == 90 and saved[ic].get("flipY") is True, "the file has flipX / flipY / rot")
            join(pa, host.sheet_url("flip2"), "Alice")
            pick(pa, "file-open", f1)
            wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'icon').length >= 5")
            got = pa.evaluate("() => Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'icon').map(n => [!!n.flipX, !!n.flipY, n.rot || 0]).sort()")
            want = sorted([[bool(x.get("flipX")), bool(x.get("flipY")), x.get("rot") or 0] for x in nodes if x.get("type") == "icon"])
            check(got == want, f"opened: the same flips and turns {got}")
            pa.wait_for_function("() => document.querySelectorAll('.node[data-kind=icon] .icon-flip').length >= 3")
            check(True, "opened: drawn mirrored")
            shot(pa, "07_opened")
            join(pa, host.sheet_url(SHEET), "Alice")
            reload(pa)
            wait_js(pa, "id => document.querySelector(`.node[data-node-id=\"${id}\"] .icon-flip`)", ring)
            n = node(pa, ring)
            check(n["flipX"] is True and n["rot"] == 90 and flip_t(pa, ring) == "matrix(-1 0 0 1 64 0)", f"after a reload: flipped, turned, drawn mirrored ({n})")
            shot(pa, "08_after_reload")

            if errors:
                raise AssertionError("page errors: " + "; ".join(errors))
            print("S7 ICON FLIP OK", flush=True)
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
