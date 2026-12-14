"""E2E S7: the 「感情」 category of the icon palette: faces, hands and marks (web/icons/svg/emotion_*.svg, tools/iconlib/emotions.py).

The way a user does it, real mouse and keyboard:
  1. toolbar 「アイコン…」 -> tab 「感情」: 20 icons, 笑っている・怒っている・いいね・ダメだね first, thumbnails loaded.
  2. search by Japanese words, also the ones that are not in the name (怒 / 怒り / 笑 / いいね / ダメ / だめ ...), from the tab すべて.
  3. click every icon: 20 icon nodes, no label, each drawn inside its 96 x 96 square; all the pictures differ.
  4. drag 怒っている from the palette onto the sheet: it lands where dropped; right-click > アイコン色 > 赤.
  5. saved on the host, and after a reload everything is still there; Ctrl+Z is one step per icon (checked before the reload).

Run: .venv\\Scripts\\python tests/e2e/s7_icon_emotions.py   (free port + temp data dir)
Screenshots: tests/e2e/out/s7emotion_*.png
"""
import sys

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import join, reload
from lib import check, session, shot, step, wait_page_saved
from stage3_groups import box, wait_js
from ux_menu_groups import choose, rclick

NAMES = ["laugh", "angry", "thumbs-up", "thumbs-down", "smile", "sad", "cry", "surprised", "troubled", "thinking",
         "wink", "love", "cool", "sleepy", "dizzy", "neutral", "heart", "broken-heart", "clap", "anger-mark"]
JA = ["笑っている", "怒っている", "いいね", "ダメだね", "にこにこ", "悲しい", "泣いている", "驚き", "困った", "考え中",
      "ウインク", "大好き", "得意げ", "眠い", "お手上げ", "無表情", "ハート", "ハートブレイク", "拍手", "怒りマーク"]
# typed word -> an icon that must be among the results
WORDS = {"怒": "angry", "怒り": "angry", "笑": "laugh", "笑顔": "laugh", "いいね": "thumbs-up", "OK": "thumbs-up", "ダメ": "thumbs-down",
         "だめ": "thumbs-down", "悲": "sad", "びっくり": "surprised", "困": "troubled", "考え": "thinking", "ハート": "heart", "拍手": "clap"}
COUNT = "n => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'icon').length === n"


def click_blank(page):
    """an empty spot of the sheet, left of the open palette and below the icons"""
    page.mouse.click(150, 880)


def icons(page):
    return page.evaluate("""() => Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'icon').map(n => ({id: n.id,
        icon: VT.app.model.doc.contents[n.contentId].icon, text: VT.app.model.doc.contents[n.contentId].text, x: n.x, y: n.y, w: n.w, h: n.h, icolor: n.icolor || null}))""")


def listed(page):
    return page.evaluate("Array.from(document.querySelectorAll('#icon-panel .ip-item')).map(i => i.dataset.icon)")


def run():
    with session("s7emotion") as s:
        pa = s.page(1500, 950)
        join(pa, s.host.sheet_url("emotions"), "Alice")

        # ------------------------------------------------------------ 1
        step("1. アイコン… > tab 感情: 20 icons, the four the user named first, thumbnails loaded")
        pa.click("#btn-icons")
        pa.wait_for_selector('#icon-panel .ip-tab[data-cat="emotion"]')
        check(pa.inner_text('#icon-panel .ip-tab[data-cat="emotion"]') == "感情", "the tab reads 感情")
        pa.click('#icon-panel .ip-tab[data-cat="emotion"]')
        pa.wait_for_function("Array.from(document.querySelectorAll('#icon-panel .ip-item img')).every(i => i.complete && i.naturalWidth > 0)")
        check(listed(pa) == ["emotion_" + n for n in NAMES], f"the icons in order {listed(pa)}")
        got = pa.evaluate("Array.from(document.querySelectorAll('#icon-panel .ip-item .ip-name')).map(e => e.textContent)")
        check(got == JA, f"their Japanese names {got}")
        check(pa.inner_text("#icon-panel .ip-count") == "20 件", "count 20 件")
        shot(pa, "s7emotion_01_palette")

        # ------------------------------------------------------------ 2
        step("2. search from すべて by Japanese words")
        pa.click('#icon-panel .ip-tab[data-cat="all"]')
        for word, want in WORDS.items():
            pa.fill("#icon-panel .ip-search", word)
            ids = listed(pa)
            check("emotion_" + want in ids and len(ids) < 30, f"{word} -> {ids}")
            if word == "怒":
                shot(pa, "s7emotion_02_search")
        pa.fill("#icon-panel .ip-search", "")
        pa.click('#icon-panel .ip-tab[data-cat="emotion"]')

        # ------------------------------------------------------------ 3
        step("3. click every icon: 20 icon nodes, no label, each drawn inside its square")
        for n in NAMES:
            pa.click(f'#icon-panel .ip-item[data-icon="emotion_{n}"]')
        wait_js(pa, COUNT, len(NAMES))
        nodes = icons(pa)
        check(sorted(n["icon"] for n in nodes) == sorted("emotion_" + n for n in NAMES), "each icon placed once")
        check(all(n["text"] == "" and n["w"] == 64 and n["h"] == 64 for n in nodes), "64 x 64, without a label")
        click_blank(pa)
        pa.wait_for_function("n => document.querySelectorAll('.node[data-kind=icon] .icon-art path').length === n", arg=len(NAMES))
        check(pa.locator(".node[data-kind=icon] .icon-missing").count() == 0, "none is drawn as '?'")
        arts = pa.evaluate("""() => Array.from(document.querySelectorAll('.node[data-kind=icon] .icon-art')).map(a => {
            const p = a.querySelector('path'), b = p.getBBox(); return [b.x, b.y, b.x + b.width, b.y + b.height, p.getAttribute('d')]; })""")
        check(all(a[0] >= 0 and a[1] >= 0 and a[2] <= 96 and a[3] <= 96 for a in arts), "every picture lies inside the viewBox (not clipped)")
        check(all(max(a[2] - a[0], a[3] - a[1]) >= 70 for a in arts), "every picture spans most of its square (not a dot)")
        check(len({a[4] for a in arts}) == len(NAMES), "20 different pictures")
        shot(pa, "s7emotion_03_all")

        step("Ctrl+Z takes away the last icon only; Ctrl+Y brings it back")
        pa.keyboard.press("Control+z")
        wait_js(pa, COUNT, len(NAMES) - 1)
        pa.keyboard.press("Control+y")
        wait_js(pa, COUNT, len(NAMES))

        # ------------------------------------------------------------ 4
        step("4. drag 怒っている from the palette onto the sheet at (900, 790), then アイコン色 > 赤")
        before = {n["id"] for n in icons(pa)}
        pa.locator('#icon-panel .ip-item[data-icon="emotion_angry"]').drag_to(pa.locator("#canvas"), target_position={"x": 900, "y": 790})
        wait_js(pa, COUNT, len(NAMES) + 1)
        dropped = [n for n in icons(pa) if n["id"] not in before][0]
        cpos = pa.evaluate("() => { const r = document.getElementById('canvas').getBoundingClientRect(); return [r.x, r.y]; }")
        w = pa.evaluate("p => VT.Attach.clientToWorld({x: p[0], y: p[1]})", [cpos[0] + 900, cpos[1] + 790])
        check(dropped["icon"] == "emotion_angry" and dropped["text"] == "", "the dropped one is 怒っている, no label")
        check(abs(dropped["x"] + 32 - w["x"]) < 4 and abs(dropped["y"] + 32 - w["y"]) < 4, "it landed where it was dropped")
        target = dropped["id"]
        click_blank(pa)
        b = box(pa, target)
        rclick(pa, b["cx"], b["cy"])
        red_idx = pa.evaluate("VT.PALETTE.findIndex(c => c[1] === '赤')")
        choose(pa, "icolor", f"icolor-{red_idx}")
        red_drawn = "id => { const p = document.querySelector(`.node[data-node-id=\"${id}\"] .icon-art path`); return p && getComputedStyle(p).fill === 'rgb(229, 72, 77)'; }"
        pa.wait_for_function(red_drawn, arg=target)
        check(True, "the angry face is red")
        click_blank(pa)

        # ------------------------------------------------------------ 5
        step("5. saved on the host; reload: all of them, and the colour, are still there")
        was = sorted(icons(pa), key=lambda n: n["id"])
        wait_page_saved(s.host, page=pa)
        reload(pa)
        wait_js(pa, COUNT, len(NAMES) + 1)
        pa.wait_for_function("n => document.querySelectorAll('.node[data-kind=icon] .icon-art path').length === n", arg=len(NAMES) + 1, timeout=30000)
        check(sorted(icons(pa), key=lambda n: n["id"]) == was, "the same icons at the same places after the reload")
        pa.wait_for_function(red_drawn, arg=target)
        shot(pa, "s7emotion_04_after_reload")
        s.check_errors()
        print("S7 ICON EMOTIONS OK", flush=True)


if __name__ == "__main__":
    try:
        run()
    except Exception as e:
        print("FAIL:", repr(e), file=sys.stderr, flush=True)
        sys.exit(1)
