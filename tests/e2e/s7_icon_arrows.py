"""E2E S7: the 「矢印」 category of the icon palette: PowerPoint-style block arrows (web/icons/svg/arrow_*.svg, tools/iconlib/arrows.py).

The way a user does it, real mouse:
  1. toolbar 「アイコン…」 -> tab 「矢印」: 14 arrows (右矢印 … 山形), thumbnails loaded; search 「左右」 finds 左右矢印.
  2. click every arrow: 14 icon nodes, placed WITHOUT a label under them (category "bare"), each drawn (.icon-art path, no '?');
     every drawn path lies inside the 96 x 96 viewBox (not clipped) and fills a good part of it (not a dot).
  3. drag 右矢印 from the palette onto the sheet: it lands where dropped.
  4. right-click > アイコン色 > 赤: the arrow is red; drag its corner: bigger, still square, still drawn.
  5. reload: the arrows, the colour and the size are still there.

Run: .venv\\Scripts\\python tests/e2e/s7_icon_arrows.py   (free port + temp data dir)
Screenshots: tests/e2e/out/s7arrow_*.png
"""
import shutil
import sys
import tempfile

from playwright.sync_api import sync_playwright

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import Host, join, reload
from stage1_smoke import OUT, check, step
from stage3_groups import box, click_empty, wait_js, watch_errors, errors
from ux_menu_groups import choose, rclick

VIEW = {"width": 1500, "height": 950}
ARROWS = ["right", "left", "up", "down", "left-right", "up-down", "quad", "u-turn", "bent", "circular",
          "striped-right", "notched-right", "pentagon", "chevron"]
JA = ["右矢印", "左矢印", "上矢印", "下矢印", "左右矢印", "上下矢印", "四方向矢印", "Uターン矢印", "屈折矢印", "環状矢印",
      "ストライプ矢印", "V字形矢印", "ホームベース", "山形"]


def shot(page, name):
    p = OUT / f"s7arrow_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def click_blank(page):
    """an empty spot of the sheet left of the open palette (stage3 click_empty clicks at (1200, 120): inside the palette)"""
    page.mouse.click(150, 880)


def icons(page):
    return page.evaluate("""() => Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'icon').map(n => ({id: n.id,
        icon: VT.app.model.doc.contents[n.contentId].icon, text: VT.app.model.doc.contents[n.contentId].text, x: n.x, y: n.y, w: n.w, h: n.h, icolor: n.icolor || null}))""")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7arrow-")
    host = Host(tmp).start()
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            pa = browser.new_context(viewport=VIEW).new_page()
            watch_errors(pa, "Alice")
            join(pa, host.sheet_url("arrows"), "Alice")

            # ------------------------------------------------------------ 1
            step("1. アイコン… > tab 矢印: the 14 block arrows in PowerPoint's order, thumbnails loaded")
            pa.click("#btn-icons")
            pa.wait_for_selector('#icon-panel .ip-tab[data-cat="arrow"]')
            tabs = pa.evaluate("Array.from(document.querySelectorAll('#icon-panel .ip-tab')).map(t => t.textContent)")
            check("矢印" in tabs, f"a 矢印 tab {tabs}")
            pa.click('#icon-panel .ip-tab[data-cat="arrow"]')
            pa.wait_for_function("Array.from(document.querySelectorAll('#icon-panel .ip-item img')).every(i => i.complete && i.naturalWidth > 0)")
            got = pa.evaluate("Array.from(document.querySelectorAll('#icon-panel .ip-item')).map(i => [i.dataset.icon, i.querySelector('.ip-name').textContent])")
            check([g[0] for g in got] == ["arrow_" + a for a in ARROWS], f"the arrows in order {[g[0] for g in got]}")
            check([g[1] for g in got] == JA, f"their Japanese names {[g[1] for g in got]}")
            check(pa.inner_text("#icon-panel .ip-count") == "14 件", "count 14 件")
            shot(pa, "01_palette")
            pa.fill("#icon-panel .ip-search", "左右")
            check(pa.evaluate("Array.from(document.querySelectorAll('#icon-panel .ip-item')).map(i => i.dataset.icon)") == ["arrow_left-right"], "search 左右 -> 左右矢印")
            pa.fill("#icon-panel .ip-search", "")

            # ------------------------------------------------------------ 2
            step("2. click every arrow: 14 icon nodes, no label, drawn inside the 96 x 96 square")
            for a in ARROWS:
                pa.click(f'#icon-panel .ip-item[data-icon="arrow_{a}"]')
            wait_js(pa, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'icon').length === n", len(ARROWS))
            nodes = icons(pa)
            check(sorted(n["icon"] for n in nodes) == sorted("arrow_" + a for a in ARROWS), "each arrow placed once")
            check(all(n["text"] == "" for n in nodes), "placed without a label (a block arrow has no caption)")
            check(all(n["w"] == 64 and n["h"] == 64 for n in nodes), "default size 64 x 64")
            click_blank(pa)
            for n in nodes:
                wait_js(pa, "id => document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`)", n["id"])
            check(pa.locator(".node[data-kind=icon] .icon-missing").count() == 0, "none is drawn as '?'")
            bbs = pa.evaluate("""() => Array.from(document.querySelectorAll('.node[data-kind=icon] .icon-art')).map(a => {
                const b = a.querySelector('path').getBBox(); return [b.x, b.y, b.x + b.width, b.y + b.height]; })""")
            check(all(b[0] >= 0 and b[1] >= 0 and b[2] <= 96 and b[3] <= 96 for b in bbs), f"every arrow lies inside the viewBox (not clipped) {bbs}")
            check(all(max(b[2] - b[0], b[3] - b[1]) >= 70 for b in bbs), "every arrow spans most of its square (not a dot)")
            check(pa.evaluate("document.querySelectorAll('.node[data-kind=icon] .icon-label').length") == 0, "no label is drawn")
            shot(pa, "02_all_arrows")

            # ------------------------------------------------------------ 3
            step("3. drag 右矢印 from the palette onto the sheet at (1000, 760)")
            src = pa.locator('#icon-panel .ip-item[data-icon="arrow_right"]')
            src.drag_to(pa.locator("#canvas"), target_position={"x": 1000, "y": 760})
            wait_js(pa, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'icon').length === n", len(ARROWS) + 1)
            ids0 = {n["id"] for n in nodes}
            dropped = [n for n in icons(pa) if n["id"] not in ids0][0]
            cpos = pa.evaluate("() => { const r = document.getElementById('canvas').getBoundingClientRect(); return [r.x, r.y]; }")
            wx = pa.evaluate("p => VT.Attach.clientToWorld({x: p[0], y: p[1]})", [cpos[0] + 1000, cpos[1] + 760])
            check(dropped["icon"] == "arrow_right" and dropped["text"] == "", "the dropped one is 右矢印, no label")
            check(abs(dropped["x"] + 32 - wx["x"]) < 4 and abs(dropped["y"] + 32 - wx["y"]) < 4, "it landed where it was dropped")
            pa.click("#icon-panel .ip-close")

            # ------------------------------------------------------------ 4
            step("4. right-click > アイコン色 > 赤, then drag its corner: a big red arrow")
            target = dropped["id"]
            click_empty(pa)
            b = box(pa, target)
            rclick(pa, b["cx"], b["cy"])
            red_idx = pa.evaluate("VT.PALETTE.findIndex(c => c[1] === '赤')")
            red = pa.evaluate("VT.PALETTE[%d][0]" % red_idx)
            choose(pa, "icolor", f"icolor-{red_idx}")
            pa.wait_for_function("id => { const s = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`); return s && getComputedStyle(s).fill === 'rgb(229, 72, 77)'; }", arg=target)
            pa.mouse.click(b["cx"], b["cy"])
            pa.wait_for_selector(f'.node[data-node-id="{target}"] .rz-handle.rz-nw')
            h = pa.evaluate("id => { const r = document.querySelector(`.node[data-node-id=\"${id}\"] .rz-handle.rz-nw`).getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }", target)
            pa.mouse.move(h["x"], h["y"], steps=2)
            pa.mouse.down()
            pa.mouse.move(h["x"] - 100, h["y"] - 100, steps=8)
            pa.mouse.up()
            n = [x for x in icons(pa) if x["id"] == target][0]
            check(n["w"] == n["h"] and 150 <= n["w"] <= 175, f"bigger and still square {n['w']}x{n['h']}")
            check(n["icolor"] == red, "still red")
            click_empty(pa)
            shot(pa, "03_big_red")

            # ------------------------------------------------------------ 5
            step("5. reload: arrows, colour and size are still there")
            reload(pa)
            wait_js(pa, "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'icon').length === n", len(ARROWS) + 1)
            pa.wait_for_function("n => document.querySelectorAll('.node[data-kind=icon] .icon-art path').length === n", arg=len(ARROWS) + 1, timeout=30000)
            m = [x for x in icons(pa) if x["id"] == target][0]
            check(m["w"] == n["w"] and m["icolor"] == red, f"size and colour survived {m}")
            check(pa.evaluate("id => getComputedStyle(document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`)).fill", target) == "rgb(229, 72, 77)", "drawn red after the reload")
            shot(pa, "04_after_reload")

            if errors:
                raise AssertionError("page errors: " + "; ".join(errors))
            print("S7 ICON ARROWS OK", flush=True)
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
