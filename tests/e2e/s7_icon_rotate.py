"""E2E S7: icons can be turned (node attr `rot`, kinds.js VT.Rotate, interaction.js mode 'rotate', icons.js 「回転を戻す」).

Alice and Bob on one sheet, real mouse / keys:
  1. Alice places 右矢印 from the palette and selects it: a round rotation handle above it.
  2. she drags the handle round to the right: rot = 90, the arrow points down; Bob sees it turned. Ctrl+Z puts it back in ONE step,
     Ctrl+Y turns it again.
  3. Ctrl+C on it: the PNG on the clipboard shows the turned arrow (dark where a down arrow is, white where the right arrow's tail was).
  4. with Shift she drags the handle to about 47°: it snaps to 45.
  5. she drags a corner handle of the turned arrow: bigger, still square, still turned 45, still drawn. A line from a box to it
     ends on its (axis-aligned) box.
  6. ファイル > 保存（JSON） -> a NEW sheet > ファイルから開く…: the arrow comes back turned 45.
  7. reload: still 45. Right-click 「回転を戻す」: 0 (no `rot`); Ctrl+Z: 45 again.

Run: .venv\\Scripts\\python tests/e2e/s7_icon_rotate.py   (free port + temp data dir, downloads into the temp dir)
Screenshots: tests/e2e/out/s7rot_*.png
"""
import math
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

from host import Host, join, reload, wait_synced
from stage1_smoke import OUT, check, step
from stage3_groups import box, make_box, wait_js, watch_errors, errors
from ux_menu_groups import choose, rclick
from s7_clip_png import read_clip, px, wait_image
from s7_saveload import save_via_menu, pick

VIEW = {"width": 1400, "height": 900}
SHEET = "rot"


def shot(page, name):
    p = OUT / f"s7rot_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def blank(page):
    page.mouse.click(150, 860)


def rot(page, nid):
    return page.evaluate("id => { const n = VT.app.model.node(id); return n ? (n.rot == null ? null : n.rot) : 'gone'; }", nid)


def drawn_transform(page, nid):
    return page.evaluate("id => { const g = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-rot`); return g ? g.getAttribute('transform') : null; }", nid)


def handle_at(page, nid, cls):
    return page.evaluate("([id, c]) => { const e = document.querySelector(`.node[data-node-id=\"${id}\"] ${c}`); if (!e) return null; const r = e.getBoundingClientRect(); if (!r.width) return null; return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }", [nid, cls])


def turn_to(page, nid, deg, shift=False):
    """Grab the rotation handle and move the pointer round the box centre to `deg` (0 = up, clockwise)."""
    b = box(page, nid)
    h = handle_at(page, nid, ".rot-handle")
    check(h is not None, "the rotation handle is shown")
    tx, ty = b["cx"] + 140 * math.sin(math.radians(deg)), b["cy"] - 140 * math.cos(math.radians(deg))
    page.mouse.move(h["x"], h["y"], steps=2)
    page.mouse.down()
    if shift:
        page.keyboard.down("Shift")
    for i in range(1, 15):  # an arc, not a straight cut through the centre
        a0 = math.atan2(h["x"] - b["cx"], -(h["y"] - b["cy"]))
        a = a0 + (math.radians(deg) - a0) * i / 14
        rr = 140 if i < 14 else math.hypot(tx - b["cx"], ty - b["cy"])
        page.mouse.move(b["cx"] + rr * math.sin(a), b["cy"] - rr * math.cos(a))
    page.mouse.up()
    if shift:
        page.keyboard.up("Shift")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7rot-")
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
            step("1. Alice places 右矢印 and selects it: a rotation handle above it")
            pa.click("#btn-icons")
            pa.click('#icon-panel .ip-tab[data-cat="arrow"]')
            pa.click('#icon-panel .ip-item[data-icon="arrow_right"]')
            pa.click("#icon-panel .ip-close")
            nid = pa.evaluate("Object.values(VT.app.model.doc.nodes).find(n => n.type === 'icon').id")
            wait_js(pa, "id => document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`)", nid)
            wait_js(pb, "id => document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`)", nid)
            blank(pa)
            check(handle_at(pa, nid, ".rot-handle") is None, "no handle while not selected")
            b = box(pa, nid)
            pa.mouse.click(b["cx"], b["cy"])
            h = handle_at(pa, nid, ".rot-handle")
            check(h is not None and abs(h["x"] - b["cx"]) < 2 and h["y"] < b["y"] - 10, f"the handle is above the middle of the box {h} {b}")
            shot(pa, "01_handle")

            # ------------------------------------------------------------ 2
            step("2. drag the handle round to the right: 90°, Bob sees it; Ctrl+Z undoes it in one step")
            turn_to(pa, nid, 90)
            check(rot(pa, nid) == 90, f"rot = 90 ({rot(pa, nid)})")
            wait_js(pb, "id => VT.app.model.node(id).rot === 90", nid)
            pb.wait_for_function("id => { const g = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-rot`); return g && g.getAttribute('transform') === 'rotate(90 32 32)'; }", arg=nid)
            check(True, "Bob draws it turned: rotate(90 32 32)")
            nb = pa.evaluate("id => { const n = VT.app.model.node(id); return [n.w, n.h]; }", nid)
            check(nb == [64, 64], "the box keeps its size")
            h = handle_at(pa, nid, ".rot-handle")
            check(h["x"] > b["x"] + b["w"] + 10 and abs(h["y"] - b["cy"]) < 2, "the handle went round with the picture (now right of the box)")
            shot(pa, "02_rot90")
            shot(pb, "02_bob_rot90")
            pa.keyboard.press("Control+z")
            wait_js(pb, "id => VT.app.model.node(id).rot == null", nid)
            check(drawn_transform(pa, nid) is None, "Ctrl+Z: back to 0 in one step (not drawn turned)")
            pa.keyboard.press("Control+y")
            wait_js(pb, "id => VT.app.model.node(id).rot === 90", nid)
            check(rot(pa, nid) == 90, "Ctrl+Y: 90 again")

            # ------------------------------------------------------------ 3
            step("3. Ctrl+C: the PNG on the clipboard shows the arrow pointing down")
            pa.evaluate("id => { VT.app.sel.only('node', id); VT.app.clipboard.lastImage = null; VT.app.requestRender(); }", nid)
            pa.mouse.move(1300, 850)
            pa.keyboard.press("Control+c")
            li = wait_image(pa)
            read_clip(pa)
            n = pa.evaluate("id => VT.app.model.node(id)", nid)

            def at(vx, vy):
                wx, wy = n["x"] + vx * n["w"] / 96, n["y"] + vy * n["h"] / 96
                return px(pa, (wx - li["x"]) * li["scale"], (wy - li["y"]) * li["scale"])
            down_shaft, right_tail = at(48, 12), at(12, 48)
            check(max(down_shaft[:3]) < 90, f"dark at the top middle (a down arrow's shaft) {down_shaft}")
            check(min(right_tail[:3]) > 200, f"white at the left middle (where the right arrow's tail was) {right_tail}")

            # ------------------------------------------------------------ 4
            step("4. Shift + drag to about 47°: snaps to 45")
            pa.mouse.click(b["cx"], b["cy"])
            turn_to(pa, nid, 47, shift=True)
            check(rot(pa, nid) == 45, f"rot = 45 ({rot(pa, nid)})")
            wait_js(pb, "id => VT.app.model.node(id).rot === 45", nid)

            # ------------------------------------------------------------ 5
            step("5. resize the turned arrow by its corner; a line from a box ends on its box")
            pa.mouse.click(b["cx"], b["cy"])
            hz = handle_at(pa, nid, ".rz-handle.rz-se")
            check(hz is not None, "corner handles are there on a turned icon")
            pa.mouse.move(hz["x"], hz["y"], steps=2)
            pa.mouse.down()
            pa.mouse.move(hz["x"] + 90, hz["y"] + 90, steps=8)
            pa.mouse.up()
            n = pa.evaluate("id => VT.app.model.node(id)", nid)
            check(n["w"] == n["h"] and 140 <= n["w"] <= 165 and n["rot"] == 45, f"bigger, square, still 45° ({n['w']}x{n['h']}, {n.get('rot')})")
            check(drawn_transform(pa, nid) == f"rotate(45 {n['w'] / 2:g} {n['h'] / 2:g})", f"drawn turned about the new centre {drawn_transform(pa, nid)}")
            check(pa.locator(f'.node[data-node-id="{nid}"] .icon-art path').count() == 1, "still drawn")
            wait_js(pb, "([id, w]) => VT.app.model.node(id).w === w", [nid, n["w"]])
            hr, hc = handle_at(pa, nid, ".rot-handle"), [handle_at(pa, nid, f".rz-handle.rz-{c}") for c in ("nw", "ne", "se", "sw")]
            check(min(math.hypot(hr["x"] - c["x"], hr["y"] - c["y"]) for c in hc) > 15, "at 45° the rotation handle stays clear of the corner handles")
            shot(pa, "03a_rot45_selected")
            bx =make_box(pa, 200, 700, "source")
            pa.evaluate("([a, b]) => VT.app.connect(a, b)", [bx, nid])
            ends = pa.evaluate("""id => { const e = Object.values(VT.app.model.doc.edges)[0], p = document.querySelector(`.edge[data-edge-id="${e.id}"] path`);
                                      const L = p.getTotalLength(), q = p.getPointAtLength(L); return [q.x, q.y]; }""", nid)
            on_box = (abs(ends[0] - n["x"]) < 3 or abs(ends[0] - n["x"] - n["w"]) < 3 or abs(ends[1] - n["y"]) < 3 or abs(ends[1] - n["y"] - n["h"]) < 3)
            inside = n["x"] - 3 <= ends[0] <= n["x"] + n["w"] + 3 and n["y"] - 3 <= ends[1] <= n["y"] + n["h"] + 3
            check(on_box and inside, f"the line ends on the icon's box {ends} vs {n['x']},{n['y']} {n['w']}x{n['h']}")
            blank(pa)
            shot(pa, "03_rot45_resized")

            # ------------------------------------------------------------ 6
            step("6. ファイル > 保存（JSON） -> a new sheet > ファイルから開く…: still turned 45")
            f1 = Path(tmp) / "rot.json"
            _, data, _ = save_via_menu(pa, f1)
            saved = [x for x in data["nodes"] if x.get("type") == "icon"] if isinstance(data["nodes"], list) else [x for x in data["nodes"].values() if x.get("type") == "icon"]
            check(len(saved) == 1 and saved[0].get("rot") == 45, f"the file has rot 45 on the icon {saved and saved[0].get('rot')}")
            join(pa, host.sheet_url("rot2"), "Alice")
            pick(pa, "file-open", f1)
            wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'icon')")
            n2 = pa.evaluate("Object.values(VT.app.model.doc.nodes).find(n => n.type === 'icon')")
            check(n2.get("rot") == 45, "opened: rot 45")
            pa.wait_for_function("() => { const g = document.querySelector('.node[data-kind=icon] .icon-rot'); return g && g.getAttribute('transform').startsWith('rotate(45 '); }")
            check(True, "opened: drawn turned 45")
            shot(pa, "04_opened")

            # ------------------------------------------------------------ 7
            step("7. back on the first sheet, reload: still 45; 「回転を戻す」 -> 0; Ctrl+Z -> 45")
            join(pa, host.sheet_url(SHEET), "Alice")
            reload(pa)
            wait_js(pa, "id => document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`)", nid)
            check(rot(pa, nid) == 45 and drawn_transform(pa, nid).startswith("rotate(45 "), "after a reload: 45, drawn turned")
            shot(pa, "05_after_reload")
            bb = box(pa, nid)
            rclick(pa, bb["cx"], bb["cy"])
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check("回転を戻す" in labels, f"the menu has 回転を戻す {labels}")
            choose(pa, "icon-unrotate")
            wait_js(pb, "id => VT.app.model.node(id).rot == null", nid)
            check(rot(pa, nid) is None and drawn_transform(pa, nid) is None, "回転を戻す: 0, drawn straight (Bob too)")
            blank(pa)
            pa.keyboard.press("Control+z")
            wait_js(pb, "id => VT.app.model.node(id).rot === 45", nid)
            check(True, "Ctrl+Z: 45 again")
            rclick(pa, 700, 300)  # an empty spot: the sheet's menu, no 回転を戻す
            labels = pa.evaluate("Array.from(document.querySelectorAll('.ctx-root > .ctx-menu > .ctx-item')).map(i => i.querySelector('.ctx-label').textContent)")
            check("回転を戻す" not in labels, "the sheet's own menu has no 回転を戻す")
            pa.keyboard.press("Escape")

            if errors:
                raise AssertionError("page errors: " + "; ".join(errors))
            print("S7 ICON ROTATE OK", flush=True)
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
