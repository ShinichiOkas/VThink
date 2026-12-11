"""E2E milestone K2 / K1 / H0: rich text, attached badges and diagram parts (pill / chevron / junction), with a real
mouse and keyboard.

Alice and Bob share a sheet.
  K2  Alice types a box, selects words with the keyboard and uses the inline FORMAT BAR (bold, small + gray, red) so one
      node mixes bold / small gray note / coloured text; Bob sees the same runs; Ctrl+Z undoes one format at a time; text
      with HTML / bad style values is shown as plain text (XSS-safe); plain texts with * and {x} look exactly as before.
  BADGE  right-click -> バッジ: a preset, then the dialog (any label / colour / position incl. in-line 文頭); it follows
      the node when moved, is shared by an avatar, undoes, syncs, and the label is escaped.
  K1  ピル / シェブロン帯 / 分岐点 from the canvas right-click menu: pill = capsule, chevron = notched band with direction
      and 3 colour levels, junction = a dot that lines attach to; the inherited style menu, resize and lines work.
  H0  the new kind registry hooks (text renderer, edge route, badge, decorator) work for a kind defined at run time.
  Everything survives a reload and a host restart; no page errors.

Run: .venv\\Scripts\\python tests/e2e/s6_richtext.py     (free port + temp data dir)
Screenshots: tests/e2e/out/k2_*.png
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join, reload, restart_noise
from lib import wait_page_saved
from stage1_smoke import OUT, check, handle_center, step, wait_editor
from stage3_groups import box, drag, wait_js, watch_errors, errors

SHEET = "richtext"


def shot(page, name):
    p = OUT / f"k2_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def node_ids(page, kind=None):
    return page.evaluate(
        "k => Object.keys(VT.app.model.doc.nodes).filter(i => !k || VT.app.model.doc.nodes[i].type === k).sort()", kind)


def make(page, key, x, y):
    """Right-click the empty canvas at (x, y), choose the menu item `key`; returns the new node id."""
    before = set(node_ids(page))
    page.mouse.click(x, y, button="right")
    page.locator(f'.ctx-menu .ctx-item[data-key="{key}"]').click()
    new = [i for i in node_ids(page) if i not in before]
    check(len(new) == 1, f"menu item {key} made exactly one node")
    try:  # the new box opens its editor: type only once it has the focus (else the first character can be lost under load)
        page.wait_for_function("document.activeElement && document.activeElement.id === 'editor'", timeout=2000)
    except Exception:  # noqa: BLE001 - not every kind opens an editor
        pass
    return new[0]


def text_of(page, nid):
    return page.evaluate("id => VT.app.model.textOf(id)", nid)


def content(page, nid):
    return page.evaluate("id => Object.assign({}, VT.app.model.doc.contents[VT.app.model.doc.nodes[id].contentId])", nid)


def attr(page, nid, key):
    return page.evaluate("([id, k]) => VT.app.model.doc.nodes[id][k]", [nid, key])


def rect(page, nid):
    return page.evaluate("id => { const n = VT.app.model.doc.nodes[id]; return {x: n.x, y: n.y, w: n.w, h: n.h}; }", nid)


def right_click_node(page, nid, dy=0):
    b = box(page, nid)
    page.mouse.click(b["cx"], b["cy"] + dy, button="right")
    page.wait_for_selector(".ctx-menu")


def menu_click(page, *keys):
    for k in keys:
        page.locator(f'.ctx-menu .ctx-item[data-key="{k}"]').click()


def runs(page, nid):
    """[{t, weight, size, fill, style}] of the rich runs drawn in the node's label."""
    return page.evaluate(
        """id => Array.from(document.querySelectorAll(`.node[data-node-id="${id}"] .label tspan[data-rt]`)).map(t => {
            const c = getComputedStyle(t);
            return {t: t.textContent, weight: c.fontWeight, size: c.fontSize, fill: c.fill, style: c.fontStyle, x: t.getBoundingClientRect().x};
        })""", nid)


def run_of(page, nid, t):
    for r in runs(page, nid):
        if r["t"] == t:
            return r
    raise AssertionError(f"no run {t!r} in {runs(page, nid)}")


def badge_info(page, nid):
    return page.evaluate(
        """id => { const g = document.querySelector(`.node[data-node-id="${id}"] .badge`); if (!g || g.style.display === 'none') return null;
            const b = g.querySelector('rect').getBoundingClientRect(), n = document.querySelector(`.node[data-node-id="${id}"] .box`).getBoundingClientRect();
            const c = getComputedStyle(g.querySelector('rect'));
            return {text: g.querySelector('text').textContent, x: b.x, y: b.y, w: b.width, h: b.height, fill: c.fill, nx: n.x, ny: n.y, nw: n.width, nh: n.height}; }""", nid)


def type_lines(page, lines):
    for i, ln in enumerate(lines):
        if i:
            page.keyboard.press("Shift+Enter")
        page.keyboard.type(ln)


def set_sel(page, start, end=None):
    """Place the caret / selection in the editor's textarea (the node is narrow, so the textarea wraps visually and
    ArrowUp/Down would walk wrapped rows; a user would drag-select the words instead)."""
    page.evaluate("([s, e]) => { const t = document.getElementById('editor'); t.focus(); t.setSelectionRange(s, e); }", [start, start if end is None else end])


def line_span(page, idx):
    return page.evaluate("""i => { const v = document.getElementById('editor').value.split('\\n'); let s = 0;
        for (let k = 0; k < i; k++) s += v[k].length + 1; return [s, s + v[i].length]; }""", idx)


def fmt(page, name):
    page.locator(f'#fmt-bar [data-fmt="{name}"]').click()


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-k2-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport={"width": 1400, "height": 850})
            cb = browser.new_context(viewport={"width": 1400, "height": 850})
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, url, "Alice")
            join(pb, url, "Bob")

            # ================================================================== K2: rich text through the format bar
            step("a box is typed; the inline format bar shows above its editor")
            card = make(pa, "create", 260, 170)
            wait_editor(pa)
            type_lines(pa, ["状態 作成中", "注釈の行", "通常 赤い"])
            check(pa.locator("#fmt-bar").is_visible(), "the format bar is visible while a box is edited")

            step("select 状態 with the keyboard and press B: **状態**")
            pa.keyboard.press("Control+Home")
            pa.keyboard.press("Shift+ArrowRight")
            pa.keyboard.press("Shift+ArrowRight")
            fmt(pa, "bold")
            ta = pa.evaluate("document.getElementById('editor').value")
            check(ta == "**状態** 作成中\n注釈の行\n通常 赤い", f"bold markup written: {ta!r}")
            check(pa.evaluate("document.activeElement.id") == "editor", "the editor kept the focus (the bar does not steal it)")

            step("caret on line 2 (no selection): 小 then gray = the whole line becomes a small gray note")
            pa.keyboard.press("ArrowDown")
            pa.keyboard.press("End")
            fmt(pa, "small")
            fmt(pa, "color:gray")
            ta = pa.evaluate("document.getElementById('editor').value")
            check(ta == "**状態** 作成中\n{small}{gray}注釈の行{/}{/}\n通常 赤い", f"small + gray markup: {ta!r}")

            step("select the last word 赤い (Shift+Left x2) and press the red swatch")
            pa.keyboard.press("ArrowDown")
            pa.keyboard.press("End")
            pa.keyboard.press("Shift+ArrowLeft")
            pa.keyboard.press("Shift+ArrowLeft")
            fmt(pa, "color:red")
            shot(pa, "0_format_bar")
            pa.keyboard.press("Escape")  # commit
            want = "**状態** 作成中\n{small}{gray}注釈の行{/}{/}\n通常 {red}赤い{/}"
            check(text_of(pa, card) == want, f"stored text: {text_of(pa, card)!r}")
            check(not pa.locator("#fmt-bar").is_visible(), "the format bar is gone after the commit")
            r1 = run_of(pa, card, "状態")
            check(r1["weight"] == "700", f"状態 is bold: {r1}")
            r2 = run_of(pa, card, "注釈の行")
            check(r2["size"] == "11px" and r2["fill"] == "rgb(107, 114, 128)", f"注釈の行 is small gray: {r2}")
            r3 = run_of(pa, card, "赤い")
            check(r3["fill"] == "rgb(229, 72, 77)" and r3["weight"] != "700", f"赤い is red, not bold: {r3}")
            r4 = run_of(pa, card, " 作成中")
            check(r4["weight"] != "700" and r4["size"] == "14px", f"the rest is plain: {r4}")
            nr = rect(pa, card)
            check(nr["h"] == 18 + 14 + 18 + 18, f"the node height follows the mixed line heights (18 + 14 + 18 + 2*9): {nr}")
            check(content(pa, card).get("text") == want, "the markup lives in content.text (one string, synced like any text)")
            shot(pa, "1_mixed_text")

            step("Bob sees the same runs")
            wait_js(pb, "([id, t]) => VT.app.model.textOf(id) === t", [card, want])
            check(run_of(pb, card, "注釈の行")["fill"] == "rgb(107, 114, 128)", "Bob: the small gray note")
            check(run_of(pb, card, "状態")["weight"] == "700", "Bob: bold")
            check(rect(pb, card) == nr, "Bob: same node size")

            step("Ctrl+Z undoes ONE format (the red); Ctrl+Y brings it back; Bob follows")
            pa.mouse.click(1250, 760)
            pa.keyboard.press("Control+z")
            check(text_of(pa, card) == "**状態** 作成中\n{small}{gray}注釈の行{/}{/}\n通常 赤い", f"red undone, the rest stays: {text_of(pa, card)!r}")
            wait_js(pb, "([id, t]) => VT.app.model.textOf(id) === t", [card, "**状態** 作成中\n{small}{gray}注釈の行{/}{/}\n通常 赤い"])
            pa.keyboard.press("Control+y")
            check(text_of(pa, card) == want, "Ctrl+Y restored the red")
            wait_js(pb, "([id, t]) => VT.app.model.textOf(id) === t", [card, want])

            step("typing the markup by hand works too, Ctrl+B / Ctrl+I in the editor, 解除 clears the line")
            b = box(pa, card)
            pa.mouse.dblclick(b["cx"], b["cy"])
            wait_editor(pa)
            pa.keyboard.press("Control+End")
            pa.keyboard.press("Shift+Home")
            pa.keyboard.press("Control+b")
            check(pa.evaluate("document.getElementById('editor').value").endswith("**通常 {red}赤い{/}**"), "Ctrl+B wrapped the line")
            fmt(pa, "clear")
            check(pa.evaluate("document.getElementById('editor').value").endswith("\n通常 赤い"), f"解除 stripped the line: {pa.evaluate('document.getElementById(`editor`).value')!r}")
            pa.keyboard.press("Escape")
            pa.keyboard.press("Control+z")  # the 解除
            pa.keyboard.press("Control+z")  # the Ctrl+B
            check(text_of(pa, card) == want, f"two Ctrl+Z restored the node's text: {text_of(pa, card)!r}")
            pa.mouse.click(1250, 760)

            step("plain text is unchanged: * and {x} stay literal, \\* escapes, and a box without markup keeps the original DOM")
            plain = make(pa, "create", 560, 170)
            pa.keyboard.type("plain A*B*C {x} 2*3 ok")
            pa.keyboard.press("Enter")
            check(runs(pa, plain) == [], "no rich runs for text without markup (the original one-tspan-per-line DOM)")
            shown = pa.evaluate("id => document.querySelector(`.node[data-node-id=\"${id}\"] .label`).textContent", plain)
            check(shown == "plain A*B*C {x} 2*3 ok", f"literal text is shown as typed: {shown!r}")
            esc = make(pa, "create", 560, 270)
            pa.keyboard.type("a \\*x\\* \\{red} b")
            pa.keyboard.press("Enter")
            shown = pa.evaluate("id => document.querySelector(`.node[data-node-id=\"${id}\"] .label`).textContent", esc)
            check(shown == "a *x* {red} b", f"escapes give literal * and {{: {shown!r}")

            step("XSS: HTML, script and bad style values are only ever text")
            x = make(pa, "create", 860, 170)
            pa.keyboard.type('{red}<img src=x onerror="window.__xss=1">{/} <script>window.__xss=1</script> {color=url(javascript:1)} {size=9999}')
            pa.keyboard.press("Enter")
            check(pa.locator(f'.node[data-node-id="{x}"] img, .node[data-node-id="{x}"] script').count() == 0, "no <img> / <script> element exists")
            check(pa.evaluate("window.__xss") is None, "nothing was executed")
            shown = pa.evaluate("id => document.querySelector(`.node[data-node-id=\"${id}\"] .label`).textContent", x)
            check('<img src=x onerror="window.__xss=1">' in shown and "{color=url(javascript:1)}" in shown and "{size=9999}" in shown, f"all of it is visible text: {shown!r}")
            check(pb.evaluate("window.__xss") is None, "Bob: nothing executed")
            pa.evaluate("id => VT.app.model.apply({type: 'removeNode', id})", x)

            # ================================================================== BADGE
            step("バッジ: right-click -> バッジを付ける -> 作成済み (a preset). It straddles the top edge at the right")
            right_click_node(pa, card)
            menu_click(pa, "badge", "badge-preset-0")
            c = content(pa, card)
            check(c.get("badge") == "作成済み" and c.get("badgeColor") == "#30a46c" and c.get("badgePos") == "tr", f"badge keys in the content: {c}")
            bi = badge_info(pa, card)
            check(bi and bi["text"] == "作成済み" and bi["fill"] == "rgb(48, 164, 108)", f"badge drawn in green: {bi}")
            check(bi["y"] < bi["ny"] < bi["y"] + bi["h"], f"the pill straddles the top edge: {bi}")
            check(bi["x"] + bi["w"] <= bi["nx"] + bi["nw"] and bi["x"] + bi["w"] > bi["nx"] + bi["nw"] - 30, f"it sits at the right: {bi}")
            shot(pa, "2_badge")
            wait_js(pb, "id => !!document.querySelector(`.node[data-node-id=\"${id}\"] .badge`) && VT.app.model.doc.contents[VT.app.model.doc.nodes[id].contentId].badge === '作成済み'", card)
            check(badge_info(pb, card)["fill"] == "rgb(48, 164, 108)", "Bob sees the green badge")

            step("the badge belongs to the node: moving the node moves it; Ctrl+Z removes it; Ctrl+Y brings it back")
            b0 = badge_info(pa, card)
            nb = box(pa, card)
            drag(pa, nb["cx"], nb["cy"] + 8, nb["cx"] + 60, nb["cy"] + 90, steps=10)
            b1 = badge_info(pa, card)
            check(abs((b1["x"] - b1["nx"]) - (b0["x"] - b0["nx"])) < 1 and abs((b1["y"] - b1["ny"]) - (b0["y"] - b0["ny"])) < 1 and b1["nx"] > b0["nx"] + 50, "the badge kept its place relative to the moved node")
            pa.mouse.click(1250, 760)
            pa.keyboard.press("Control+z")  # the move
            pa.keyboard.press("Control+z")  # the badge
            check(content(pa, card).get("badge") is None and badge_info(pa, card) is None, "Ctrl+Z removed the badge (key gone, pill hidden)")
            wait_js(pb, "id => !VT.app.model.doc.contents[VT.app.model.doc.nodes[id].contentId].badge", card)
            pa.keyboard.press("Control+y")
            pa.keyboard.press("Control+y")
            check(content(pa, card).get("badge") == "作成済み", "Ctrl+Y brought the badge back")

            step("the dialog: any label, colour and position (文頭 = in front of the text, inside)")
            right_click_node(pa, card)
            menu_click(pa, "badge", "badge-edit")
            pa.wait_for_selector("#badge-dialog", state="visible")
            check(pa.locator("#badge-text").input_value() == "作成済み", "the dialog starts with the current badge")
            pa.fill("#badge-text", "要レビュー")
            pa.locator('#badge-swatches .sw[data-color="#f76b15"]').click()
            pa.select_option("#badge-pos", "lead")
            pa.click("#badge-ok")
            c = content(pa, card)
            check((c["badge"], c["badgeColor"], c["badgePos"]) == ("要レビュー", "#f76b15", "lead"), f"dialog result: {c}")
            bi = badge_info(pa, card)
            first = [r for r in runs(pa, card) if r["t"] == "状態"][0]
            check(bi["fill"] == "rgb(247, 107, 21)" and bi["ny"] < bi["y"] and bi["y"] + bi["h"] < bi["ny"] + bi["nh"], f"the pill is inside the node: {bi}")
            check(bi["x"] + bi["w"] <= first["x"] + 1, f"the pill sits before the first word (the text made room): pill right {bi['x'] + bi['w']:.1f} <= text {first['x']:.1f}")
            check(rect(pa, card)["w"] > nr["w"], f"the node grew to make room: {nr['w']} -> {rect(pa, card)['w']}")
            shot(pa, "3_badge_lead")
            wait_js(pb, "id => VT.app.model.doc.contents[VT.app.model.doc.nodes[id].contentId].badgePos === 'lead'", card)

            step("an avatar (Ctrl+D) shares the content, so it shows the same badge")
            nb = box(pa, card)
            pa.mouse.click(nb["cx"], nb["cy"] + 10)
            pa.keyboard.press("Control+d")
            cards = [i for i in node_ids(pa) if attr(pa, i, "contentId") == attr(pa, card, "contentId")]
            check(len(cards) == 2, f"2 avatars: {cards}")
            check(all(badge_info(pa, i) and badge_info(pa, i)["text"] == "要レビュー" for i in cards), "both avatars show the badge")
            pa.keyboard.press("Control+z")
            check(len([i for i in node_ids(pa) if attr(pa, i, "contentId") == attr(pa, card, "contentId")]) == 1, "Ctrl+Z removed the avatar")
            pa.mouse.click(1250, 760)

            step("badge label with HTML is text; 位置 → 左上; 外す")
            right_click_node(pa, card)
            menu_click(pa, "badge", "badge-edit")
            pa.fill("#badge-text", '<img src=x onerror="window.__xss=1">')
            pa.select_option("#badge-pos", "tl")
            pa.click("#badge-ok")
            check(pa.locator(f'.node[data-node-id="{card}"] .badge img').count() == 0 and pa.evaluate("window.__xss") is None, "no element from the badge label")
            bi = badge_info(pa, card)
            check(bi["text"].startswith("<img src=x") and bi["x"] < bi["nx"] + 14, f"label shown as text at the left: {bi['text'][:30]}")
            right_click_node(pa, card)
            menu_click(pa, "badge", "badge-preset-1")  # a preset keeps the position
            check(content(pa, card)["badgePos"] == "tl" and content(pa, card)["badge"] == "作成中", "preset 作成中 keeps the chosen position")
            right_click_node(pa, card)
            menu_click(pa, "badge", "badge-clear")
            check(content(pa, card).get("badge") is None and badge_info(pa, card) is None, "バッジを外す removed it")
            # leave a badge on the first card for the persistence checks
            right_click_node(pa, card)
            menu_click(pa, "badge", "badge-preset-0")
            pa.mouse.click(1250, 760)

            # ================================================================== K1: parts
            step("the canvas menu offers ピル / シェブロン帯 / 分岐点 next to メモ / 文章 / クラス")
            pa.mouse.click(160, 480, button="right")
            pa.wait_for_selector(".ctx-menu")
            keys = pa.evaluate("() => Array.from(document.querySelectorAll('.ctx-menu .ctx-item')).map(e => e.dataset.key)")
            check(all(k in keys for k in ["create", "create-memo", "create-doc", "create-class", "create-pill", "create-chevron", "create-junction"]), f"menu items: {keys[:10]}")
            labels = pa.evaluate("() => Array.from(document.querySelectorAll('.ctx-menu .ctx-item')).map(e => e.querySelector('.ctx-label').textContent)")
            check("ピル（タグ）を作る" in labels and "シェブロン帯を作る" in labels and "分岐点を作る" in labels, f"labels: {labels[:9]}")
            pa.keyboard.press("Escape")

            step("ピル: a capsule sized by its text; the preset colours; inherited style menu; resize")
            pill = make(pa, "create-pill", 160, 480)
            wait_editor(pa)
            check(pa.evaluate("document.getElementById('editor').value") == "タグ", "a new pill starts as タグ")
            pa.keyboard.type("作成済み")
            pa.keyboard.press("Enter")
            pr = rect(pa, pill)
            check(19 <= pr["h"] <= 24 and 40 <= pr["w"] <= 110, f"the pill is small and fits its text: {pr}")
            rx = pa.evaluate("id => document.querySelector(`.node[data-node-id=\"${id}\"] .box`).getAttribute('rx')", pill)
            check(float(rx) == pr["h"] / 2, f"a capsule: rx = half the height ({rx})")
            right_click_node(pa, pill)
            menu_click(pa, "pill-presets", "pill-preset-0")
            check(attr(pa, pill, "bg") == "#dcfce7" and content(pa, pill).get("tcolor") == "#166534", "preset 作成済み: green tint + dark text")
            right_click_node(pa, pill)
            keys = pa.evaluate("() => Array.from(document.querySelectorAll('.ctx-menu .ctx-item')).map(e => e.dataset.key)")
            check(all(k in keys for k in ["font", "tcolor", "bg", "border", "badge", "avatar", "group", "link", "delete"]), f"the pill inherits the box menu: {keys}")
            pa.keyboard.press("Escape")
            pb_ = box(pa, pill)
            pa.mouse.click(pb_["cx"], pb_["cy"])
            pa.wait_for_selector(f'.node[data-node-id="{pill}"] .rz-handle.rz-se', state="attached")
            gp = pa.evaluate("id => { const r = document.querySelector(`.node[data-node-id=\"${id}\"] .rz-handle.rz-se`).getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }", pill)
            drag(pa, gp["x"], gp["y"], gp["x"] + 40, gp["y"] + 10, steps=8)
            pr2 = rect(pa, pill)
            check(pr2["w"] > pr["w"] + 30, f"the pill resizes with its corner handle: {pr} -> {pr2}")
            pa.mouse.click(1250, 760)
            pa.keyboard.press("Control+z")
            check(rect(pa, pill) == pr, "Ctrl+Z undid the resize")
            # a pill can also carry rich text
            pa.mouse.click(1250, 760)

            step("シェブロン帯: a notched polygon, 4 directions, 3 colour levels, text inside; resize; Bob sees it")
            chev = make(pa, "create-chevron", 520, 480)
            wait_editor(pa)
            check(pa.evaluate("document.getElementById('editor').value") == "ステップ", "a new chevron starts as ステップ")
            pa.keyboard.type("**計画** と設計")
            pa.keyboard.press("Enter")
            pts0 = pa.evaluate("id => document.querySelector(`.node[data-node-id=\"${id}\"] .chev-shape`).getAttribute('points')", chev)
            check(pts0.count(" ") == 5, f"6-point step polygon: {pts0}")
            check(any(r["t"] == "計画" and r["weight"] == "700" for r in runs(pa, chev)), "rich text works inside the band")
            fillc = pa.evaluate("id => getComputedStyle(document.querySelector(`.node[data-node-id=\"${id}\"] .chev-shape`)).fill", chev)
            check(fillc == "rgb(59, 130, 246)", f"default level 中: {fillc}")
            right_click_node(pa, chev)
            menu_click(pa, "chev-level", "chev-level-0")
            check(attr(pa, chev, "bg") == "#1e3a8a" and content(pa, chev).get("tcolor") == "#ffffff", "level 濃い: dark blue + white text")
            right_click_node(pa, chev)
            menu_click(pa, "chev-dir", "chev-dir-down")
            check(attr(pa, chev, "chev") == "down", "direction ↓ stored on the node")
            pts1 = pa.evaluate("id => document.querySelector(`.node[data-node-id=\"${id}\"] .chev-shape`).getAttribute('points')", chev)
            check(pts1 != pts0, "the polygon changed with the direction")
            right_click_node(pa, chev)
            menu_click(pa, "chev-dir", "chev-dir-right")
            check(attr(pa, chev, "chev") is None, "right = the default (attribute removed)")
            cb_ = box(pa, chev)
            pa.mouse.click(cb_["cx"], cb_["cy"])
            pa.wait_for_selector(f'.node[data-node-id="{chev}"] .rz-handle.rz-se', state="attached")
            gp = pa.evaluate("id => { const r = document.querySelector(`.node[data-node-id=\"${id}\"] .rz-handle.rz-se`).getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }", chev)
            cr0 = rect(pa, chev)
            drag(pa, gp["x"], gp["y"], gp["x"] + 80, gp["y"] + 20, steps=8)
            cr1 = rect(pa, chev)
            check(cr1["w"] > cr0["w"] + 60, f"the chevron resizes: {cr0} -> {cr1}")
            wait_js(pb, "([id, w]) => VT.app.model.doc.nodes[id].w === w", [chev, cr1["w"]])
            check(pb.locator(f'.node[data-node-id="{chev}"] .chev-shape').count() == 1, "Bob sees the chevron")
            pa.mouse.click(1250, 760)
            # a badge on a part
            right_click_node(pa, chev)
            menu_click(pa, "badge", "badge-preset-2")
            check(badge_info(pa, chev)["text"] == "計画中", "a chevron can carry a badge too")
            pa.mouse.click(1250, 760)

            step("分岐点: a dot, no text editor, lines attach to it, it resizes")
            pa.mouse.click(900, 480, button="right")
            pa.locator('.ctx-menu .ctx-item[data-key="create-junction"]').click()
            jn = [i for i in node_ids(pa, "junction")][0]
            check(not pa.evaluate("VT.app.editor.isEditing()"), "no editor opens for a junction")
            jr = rect(pa, jn)
            check(jr["w"] == 14 and jr["h"] == 14, f"a small dot: {jr}")
            jrx = pa.evaluate("id => document.querySelector(`.node[data-node-id=\"${id}\"] .box`).getAttribute('rx')", jn)
            check(float(jrx) == 7, f"round: rx 7 ({jrx})")
            # lines: pill -> junction -> chevron (the dot joins/splits lines)
            pbx = box(pa, pill)
            pa.mouse.move(pbx["cx"], pbx["cy"], steps=3)
            hp = handle_center(pa, pill, "e")
            jb = box(pa, jn)
            drag(pa, hp["x"], hp["y"], jb["cx"], jb["cy"], steps=12)
            jb = box(pa, jn)
            pa.mouse.move(jb["cx"], jb["cy"], steps=3)
            hp = handle_center(pa, jn, "e")
            cbx = box(pa, chev)
            drag(pa, hp["x"], hp["y"], cbx["cx"], cbx["cy"], steps=12)
            time.sleep(0.2)
            es = pa.evaluate("() => Object.values(VT.app.model.doc.edges).map(e => [VT.app.model.doc.nodes[e.from.nodeId].type, VT.app.model.doc.nodes[e.to.nodeId].type])")
            check(sorted(es) == [["junction", "chevron"], ["pill", "junction"]], f"lines through the dot: {es}")
            pa.mouse.click(1250, 760)
            # the dot grows
            jb = box(pa, jn)
            pa.mouse.click(jb["cx"], jb["cy"])
            pa.wait_for_selector(f'.node[data-node-id="{jn}"] .rz-handle.rz-se', state="attached")
            gp = pa.evaluate("id => { const r = document.querySelector(`.node[data-node-id=\"${id}\"] .rz-handle.rz-se`).getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }", jn)
            drag(pa, gp["x"], gp["y"], gp["x"] + 12, gp["y"] + 12, steps=6)
            check(rect(pa, jn)["w"] > 14 and rect(pa, jn)["w"] == rect(pa, jn)["h"], f"the dot resized, still round: {rect(pa, jn)}")
            pa.mouse.click(1250, 760)
            # background colour via the inherited style menu
            right_click_node(pa, jn)
            keys = pa.evaluate("() => Array.from(document.querySelectorAll('.ctx-menu .ctx-item')).map(e => e.dataset.key)")
            check("bg" in keys and "edit" not in keys and "font" not in keys, f"junction menu: colour yes, no text editing: {keys}")
            menu_click(pa, "bg", "bg-4")
            check(attr(pa, jn, "bg") == "#e5484d", "junction background red")
            pa.mouse.click(1250, 760)
            wait_js(pb, "n => Object.keys(VT.app.model.doc.nodes).length === n", len(node_ids(pa)))
            check(pb.locator(f'.node[data-node-id="{jn}"]').count() == 1, "Bob sees the dot")
            shot(pa, "4_parts")

            step("a reference-like card: bold title + small gray note + badge + pill + chevrons, all from the menu")
            for i, (lvl, txt) in enumerate([(2, "設計"), (1, "実装"), (0, "検証")]):
                cx = make(pa, "create-chevron", 200 + i * 170, 570)
                wait_editor(pa)
                pa.keyboard.type(txt)
                pa.keyboard.press("Enter")
                right_click_node(pa, cx)
                menu_click(pa, "chev-level", f"chev-level-{lvl}")
            shot(pa, "5_reference_like")

            step("kinds that draw their own text keep their text: a Markdown doc and a class get NO format bar and no markup rendering")
            dk = make(pa, "create-doc", 1000, 150)
            wait_editor(pa)
            check(not pa.locator("#fmt-bar").is_visible(), "no format bar while editing a Markdown doc")
            pa.keyboard.type("# T\n{red}x{/} **b**")
            pa.keyboard.press("Control+Enter")
            check(pa.locator(f'.node[data-node-id="{dk}"] .md-doc strong').count() == 1 and "{red}x{/}" in pa.locator(f'.node[data-node-id="{dk}"] .md-doc').inner_text(), "the doc stays Markdown ({red} is literal text there)")
            right_click_node(pa, dk)
            menu_click(pa, "badge", "badge-preset-0")
            bd = badge_info(pa, dk)
            check(bd and bd["y"] < bd["ny"] < bd["y"] + bd["h"], f"a doc can carry a badge at its top edge: {bd}")
            ck = make(pa, "create-class", 1000, 420)
            wait_editor(pa)
            check(not pa.locator("#fmt-bar").is_visible(), "no format bar while editing a class name")
            pa.keyboard.type("Order")
            pa.keyboard.press("Enter")
            pa.evaluate("ids => ids.forEach(id => VT.app.model.apply({type: 'removeNode', id}))", [dk, ck])

            # ================================================================== H0 hooks
            step("H0: a kind defined at run time can own its text renderer, its badge and an edge kind can re-route")
            pa.evaluate("""() => {
                VT.TextRenderers.define('h0r', {
                    measure: (t, st) => ({w: 150, h: 50, lines: [t]}),
                    layout: (view, label, text, n) => { while (label.firstChild) label.removeChild(label.firstChild);
                        const ts = view.el('tspan', {x: n.w / 2, y: n.h / 2, 'data-h0': '1'}, label); ts.textContent = 'H0:' + text; }
                });
                VT.Kinds.define('h0kind', {parent: 'text', label: 'h0', textRenderer: 'h0r', badge: (n, c) => ({text: 'H0 badge', color: '#8e4ec6', pos: 'tl'})});
                VT.EdgeKinds.define('h0zig', {defaults: {dir: 'forward'}, route: (model, e, pts) => {
                    const a = pts[0], b = pts[pts.length - 1];
                    return [a, {x: a.x, y: b.y}, b]; }});
            }""")
            hk = pa.evaluate("""() => { const m = VT.Kinds.newNode('h0kind', 1100, 300); m.content.text = 'hello';
                VT.app.model.apply({type: 'addNode', content: m.content, node: m.node}); return m.node.id; }""")
            check(rect(pa, hk)["w"] == 150 and rect(pa, hk)["h"] == 50, f"the kind's own measure sized the node: {rect(pa, hk)}")
            check(pa.evaluate("id => document.querySelector(`.node[data-node-id=\"${id}\"] .label tspan[data-h0]`).textContent", hk) == "H0:hello", "the kind's own text renderer drew the body")
            check(badge_info(pa, hk)["text"] == "H0 badge", "the kind's own badge() hook is drawn")
            ze = pa.evaluate("([a, b]) => VT.app.connect(a, b, null, 'h0zig')", [hk, card])
            pts = pa.evaluate("id => document.querySelector(`.edge[data-edge-id=\"${id}\"] .line`).getAttribute('points').split(' ').length", ze)
            check(pts == 3, f"the edge kind's route() turned the line into a 3-point path: {pts}")
            mid = pa.evaluate("id => { const p = VT.Geo.edgePoints(VT.app.model, VT.app.model.doc.edges[id]); return [p.pts.length, p.mx === VT.Geo.pathMidpoint(p.pts).x]; }", ze)
            check(mid == [3, True], "the label midpoint follows the routed path")
            plain_pts = pa.evaluate("() => Object.values(VT.app.model.doc.edges).filter(e => !e.type).map(e => VT.Geo.edgePoints(VT.app.model, e).pts.length)")
            check(all(n in (2, 3, 4) for n in plain_pts), "plain lines are untouched (2 points, or 4 with fixed anchors)")
            pa.evaluate("id => VT.app.model.apply({type: 'removeNode', id})", hk)

            # ================================================================== persistence
            step("reload both pages: text, badges and parts are still there; Alice == Bob")
            time.sleep(0.8)
            reload(pa)
            reload(pb)
            for page, who in [(pa, "Alice"), (pb, "Bob")]:
                check(text_of(page, card) == want, f"{who}: the mixed text after reload")
                check(run_of(page, card, "注釈の行")["fill"] == "rgb(107, 114, 128)", f"{who}: the small gray note is drawn after reload")
                check(badge_info(page, card)["text"] == "作成済み", f"{who}: the badge after reload")
                check(page.locator(f'.node[data-node-id="{chev}"] .chev-shape').count() == 1 and badge_info(page, chev)["text"] == "計画中", f"{who}: chevron + its badge")
                check(len(node_ids(page, "pill")) == 1 and len(node_ids(page, "junction")) == 1 and len(node_ids(page, "chevron")) == 4, f"{who}: the parts")
            shot(pa, "6_after_reload")

            step("restart the host: everything is read back from disk")
            wait_page_saved(host, page=pa)  # the host has written it (a kill does not save)
            host.stop()
            host.start()
            pc = browser.new_context(viewport={"width": 1400, "height": 850}).new_page()
            watch_errors(pc, "Carol")
            join(pc, url, "Carol")
            check(text_of(pc, card) == want and badge_info(pc, card)["text"] == "作成済み", "after restart: text + badge")
            check(run_of(pc, card, "状態")["weight"] == "700", "after restart: bold run")
            check(len(node_ids(pc, "chevron")) == 4 and pc.locator(".chev-shape").count() == 4, "after restart: the chevrons are drawn")
            shot(pc, "7_after_restart")

            errs = [e for e in errors if not restart_noise(e)]  # reconnect noise around the host restart (pages stay open)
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
