"""E2E S7: resizing a MEMO node by dragging a corner handle, two people, real mouse and keyboard.

Alice makes a memo with a long one-line text (auto size: as wide as the text). Selecting it shows 4 corner handles
(the same VT.Resize machinery as pictures / documents). She drags the bottom-right one narrower: the text WRAPS at the new
width, every row stays inside the node, the node never gets lower than the wrapped text needs (extra height = margin, the text
stays centred), Bob sees it, one Ctrl+Z undoes one drag, the node becomes "manual size" (n.fixed) and a right-click item
"自動サイズに戻す" brings the auto size back. Rich text ({red}..{/}, **bold**) wraps too; editing a manual-size memo keeps its width;
an inner node (a marked range of the text) keeps its line end on the right text row after the re-wrap. A box / pill are
untouched, a locked (being resized) memo cannot be grabbed by Bob; everything survives a reload.

Run: .venv\\Scripts\\python tests/e2e/s7_memo_resize.py     (free port + temp data dir)
Screenshots: tests/e2e/out/s7memo_*.png
"""
import re
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join, reload
from lib import quiet
from s7_inner_node import commit, content, edge_pts, edges, end_on_text_row, hls, make, make_inner, select_keys
from stage1_smoke import OUT, check, drag as raw_drag, handle_center, step, wait_editor
from stage3_groups import box, errors, wait_js, watch_errors

SHEET = "memoresize"
LONG = "これは少し長いメモの文章です。四隅の角をドラッグすると幅が変わって、文字が折り返されます。"


def shot(page, name):
    p = OUT / f"s7memo_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def doc_node(page, nid):
    return page.evaluate("id => { const n = VT.app.model.doc.nodes[id]; return n && {x: n.x, y: n.y, w: n.w, h: n.h, fixed: n.fixed == null ? null : n.fixed}; }", nid)


def corner(page, nid, c):
    return page.evaluate(
        """([id, c]) => { const e = document.querySelector(`.node[data-node-id="${id}"] .rz-handle.rz-${c}`);
            if (!e || e.parentNode.style.display === 'none') return null;
            const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width}; }""", [nid, c])


def drag(page, p, to, release=True, steps=10):
    page.mouse.move(p["x"], p["y"], steps=2)
    page.mouse.down()
    page.mouse.move(to[0], to[1], steps=steps)
    if release:
        page.mouse.up()


def rows(page, nid):
    """The drawn rows of the memo's text: [{text, x0, x1, y}] in screen px + the node's screen box."""
    return page.evaluate(
        """id => { const g = document.querySelector(`.node[data-node-id="${id}"]`), nb = g.querySelector('.box').getBoundingClientRect();
            const by = {};
            Array.from(g.querySelector('.label').querySelectorAll('tspan')).forEach(t => {
              const r = t.getBoundingClientRect(), k = Math.round(+t.getAttribute('y') * 10);
              if (!t.textContent.replace(/\\u200b/g, '')) return;
              const o = by[k] || (by[k] = {y: r.y, h: r.height, x0: 1e9, x1: -1e9, text: ''});
              o.x0 = Math.min(o.x0, r.x); o.x1 = Math.max(o.x1, r.x + r.width); o.text += t.textContent;
            });
            return {rows: Object.keys(by).map(Number).sort((a, b) => a - b).map(k => by[k]), box: {x: nb.x, y: nb.y, w: nb.width, h: nb.height}}; }""", nid)


def min_h(page, nid):
    return page.evaluate("id => { const n = VT.app.model.doc.nodes[id]; return VT.Kinds.get(n).minHeightAt(n, VT.app.model.doc.contents[n.contentId], n.w); }", nid)


def inside(rw, tol=1.5):
    b = rw["box"]
    return all(r["x0"] >= b["x"] - tol and r["x1"] <= b["x"] + b["w"] + tol for r in rw["rows"])


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7memo-")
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
            pb.wait_for_function("document.querySelectorAll('#people .chip').length === 2")

            step("Alice makes a memo with a long one-line text: auto size, one row, no manual-size flag")
            memo = make(pa, "create-memo", 600, 200)
            pa.keyboard.type(LONG)
            pa.keyboard.press("Enter")
            n0 = doc_node(pa, memo)
            r0 = rows(pa, memo)
            check(n0["fixed"] is None and n0["w"] > 400, f"auto size: as wide as the text {n0}")
            check(len(r0["rows"]) == 1, "one row")

            step("selecting the memo shows 4 corner handles (Bob, not selecting, sees none)")
            pa.mouse.click(r0["box"]["x"] + r0["box"]["w"] / 2, r0["box"]["y"] + r0["box"]["h"] / 2)
            check(all(corner(pa, memo, c) for c in ("nw", "ne", "se", "sw")), "all 4 handles are there")
            check(corner(pb, memo, "se") is None, "Bob sees no handles")
            shot(pa, "01_handles")

            step("Alice drags the bottom-right handle left by 300 and down by 30: the text wraps, rows stay inside, height >= wrapped text")
            h = corner(pa, memo, "se")
            drag(pa, h, (h["x"] - 300, h["y"] + 30), release=False)
            tip = pa.text_content(".rz-tip text")
            check("×" in tip, f"size read-out shown: {tip!r}")
            check(pa.evaluate("document.querySelector('#temp-line').style.display !== 'none'") is False, "no line is being drawn")
            n1 = doc_node(pa, memo)
            rw = rows(pa, memo)
            check(n1["fixed"] is True, "the memo became manual size (fixed)")
            check(abs(n1["w"] - (n0["w"] - 300)) <= 1 and n1["x"] == n0["x"] and n1["y"] == n0["y"], f"width -300, top-left stays: {n0} -> {n1}")
            check(len(rw["rows"]) >= 2, f"the text wrapped into {len(rw['rows'])} rows")
            check(inside(rw), f"every row is inside the node: {[(round(r['x0']), round(r['x1'])) for r in rw['rows']]} in {rw['box']}")
            check(n1["h"] >= min_h(pa, memo), f"height {n1['h']} >= wrapped text {min_h(pa, memo)}")
            step("... meanwhile Bob sees the new size, the wrap, and the tag 'サイズ変更中'; he cannot grab the memo")
            wait_js(pb, "([id, w]) => Math.abs(VT.app.model.doc.nodes[id].w - w) <= 1", [memo, n1["w"]])
            pb.wait_for_selector("#layer-locks .lock-outline")
            tag = pb.text_content("#layer-locks .lock-label")
            check("Alice" in tag and "サイズ変更中" in tag, f"Bob's tag: {tag!r}")
            check(len(rows(pb, memo)["rows"]) == len(rw["rows"]), "Bob sees the same number of rows")
            bb = box(pb, memo)
            before = doc_node(pb, memo)
            pb.mouse.move(bb["cx"], bb["cy"], steps=2)
            pb.mouse.down()
            pb.mouse.move(bb["cx"] + 60, bb["cy"] + 40, steps=5)
            pb.mouse.up()
            check(doc_node(pb, memo) == before, "Bob's drag did not move or resize it")
            pa.mouse.up()
            n1 = doc_node(pa, memo)
            shot(pa, "02_wrapped")
            wait_js(pb, "([id, h]) => Math.abs(VT.app.model.doc.nodes[id].h - h) <= 1", [memo, n1["h"]])

            step("dragging much narrower / lower than possible: the width stops at 72, the height at the wrapped text")
            h = corner(pa, memo, "se")
            b = rows(pa, memo)["box"]
            drag(pa, h, (b["x"] - 100, b["y"] - 100))
            n2 = doc_node(pa, memo)
            rw = rows(pa, memo)
            check(n2["w"] == 72, f"min width 72: {n2}")
            check(abs(n2["h"] - min_h(pa, memo)) <= 1, f"height = least the wrapped text needs ({n2['h']} vs {min_h(pa, memo)})")
            check(inside(rw), "rows inside the node")
            check(n2["x"] == n1["x"] and n2["y"] == n1["y"], "top-left corner did not move")
            b = rw["box"]
            check(rw["rows"][0]["y"] >= b["y"] - 1 and rw["rows"][-1]["y"] + rw["rows"][-1]["h"] <= b["y"] + b["h"] + 2, "text within the node vertically")
            shot(pa, "03_minimum")
            pa.keyboard.press("Control+z")
            wait_js(pb, "([id, w]) => Math.abs(VT.app.model.doc.nodes[id].w - w) <= 1", [memo, n1["w"]])
            check(doc_node(pa, memo) == n1, "one Ctrl+Z undid the whole drag (Bob too)")

            step("a taller memo: the extra height is margin; the text stays vertically centred; top-left handle keeps the opposite corner")
            bq = box(pa, memo)
            pa.mouse.click(bq["cx"], bq["cy"])
            h = corner(pa, memo, "nw")
            n3a = doc_node(pa, memo)
            drag(pa, h, (h["x"] - 40, h["y"] - 120))
            n3 = doc_node(pa, memo)
            check(abs((n3["x"] + n3["w"]) - (n3a["x"] + n3a["w"])) < 0.5 and abs((n3["y"] + n3["h"]) - (n3a["y"] + n3a["h"])) < 0.5, f"bottom-right stayed: {n3a} -> {n3}")
            check(n3["h"] > min_h(pa, memo) + 60 and n3["w"] == n3a["w"] + 40, f"taller than the text needs: {n3}")
            rw = rows(pa, memo)
            top_gap = rw["rows"][0]["y"] - rw["box"]["y"]
            bot_gap = rw["box"]["y"] + rw["box"]["h"] - (rw["rows"][-1]["y"] + rw["rows"][-1]["h"])
            check(abs(top_gap - bot_gap) < 6 and top_gap > 30, f"text centred, margin {top_gap:.0f} / {bot_gap:.0f}")
            shot(pa, "04_tall")

            step("rich text wraps too: {red}..{/} and **bold** inside a narrow memo; rows inside; colours kept")
            pa.mouse.dblclick(rw["box"]["x"] + rw["box"]["w"] / 2, rw["box"]["y"] + rw["box"]["h"] / 2)
            wait_editor(pa)
            pa.keyboard.press("Control+a")
            pa.keyboard.type("{red}赤い文字{/}と**太字の部分**を含む、ずっと長い文章を折り返して表示するテスト。Alpha beta gamma delta epsilon zeta.")
            commit(pa)
            n4 = doc_node(pa, memo)
            check(n4["w"] == n3["w"] and n4["fixed"] is True, f"editing the text keeps the manual width: {n3} -> {n4}")
            rw = rows(pa, memo)
            check(inside(rw) and len(rw["rows"]) >= 3, f"{len(rw['rows'])} rows inside the node")
            check(n4["h"] >= min_h(pa, memo), "the node grew to hold the rows (or already did)")
            joined = "".join(r["text"] for r in rw["rows"])
            check("{red}" not in joined and "**" not in joined and "赤い文字と太字の部分を含む" in joined.replace(" ", ""), f"markup not drawn, no characters lost: {joined!r}")
            red = pa.evaluate("id => Array.from(document.querySelectorAll(`.node[data-node-id=\"${id}\"] .label tspan`)).filter(t => t.style.fill).map(t => t.textContent)", memo)
            check("".join(red).startswith("赤い"), f"the red run is kept: {red}")
            shot(pa, "05_rich")

            step("an inner node (a marked word) on the wrapped memo: its line end sits on the word's row, and follows a resize")
            pa.mouse.dblclick(rw["box"]["x"] + rw["box"]["w"] / 2, rw["box"]["y"] + rw["box"]["h"] / 2)
            wait_editor(pa)
            raw = pa.evaluate("document.getElementById('editor').value")
            start = raw.index("Alpha")
            select_keys(pa, start, 5)
            make_inner(pa)
            iid = re.search(r"\{@([a-z0-9]{3,12})\}Alpha", pa.evaluate("document.getElementById('editor').value")).group(1)
            commit(pa)
            target = make(pa, "create", 200, 650)
            pa.keyboard.type("target")
            pa.keyboard.press("Enter")
            hc = hls(pa, memo, iid)[0]
            hx = handle_center(pa, target, "n")
            raw_drag(pa, hx["x"], hx["y"], hc["cx"], hc["cy"], steps=20, hover_first=True)
            es = edges(pa)
            check(len(es) == 1 and es[0]["to"].get("anchorId") == iid, f"edge ends on the range: {es}")
            eid = es[0]["id"]

            def row_cy():
                hl = hls(pa, memo, iid)[0]
                return hl["ly"] - 1 + (hl["lh"] + 2) / 2

            ok, info = end_on_text_row(pa, eid, "to", memo, row_cy())
            check(ok, f"line meets the border at the word's row: {info}")
            pa.mouse.click(rw["box"]["x"] + rw["box"]["w"] / 2, rw["box"]["y"] + rw["box"]["h"] / 2)
            h = corner(pa, memo, "se")
            ry = row_cy()
            drag(pa, h, (h["x"] + 110, h["y"] + 10))
            check(doc_node(pa, memo)["w"] > n4["w"], "resized wider")
            ok, info = end_on_text_row(pa, eid, "to", memo, row_cy())
            check(ok, f"after the resize (new wrap) the line end follows the word's row: {info}")
            ext_ok = pa.evaluate(
                """([id, iid]) => { const hl = document.querySelector(`.node[data-node-id="${id}"] .inner-hl[data-inner-id="${iid}"]`).getBoundingClientRect();
                    const b = document.querySelector(`.node[data-node-id="${id}"] .box`).getBoundingClientRect();
                    return hl.x >= b.x - 1 && hl.x + hl.width <= b.x + b.width + 1 && hl.y >= b.y - 1 && hl.y + hl.height <= b.y + b.height + 1; }""", [memo, iid])
            check(ext_ok, "the highlight is inside the node")
            shot(pa, "06_inner_after_resize")
            wait_js(pb, "([e, id]) => VT.app.model.doc.edges[e] && VT.app.model.doc.edges[e].to.anchorId === id", [eid, iid])
            pap, pbp = edge_pts(pa, eid), edge_pts(pb, eid)
            check(abs(pap["x2"] - pbp["x2"]) < 0.01 and abs(pap["y2"] - pbp["y2"]) < 0.01, "Bob's line end is at the same place")

            step("right-click the manual-size memo -> 自動サイズに戻す: the flag goes, the memo is as wide as its text again")
            b = box(pa, memo)
            pa.mouse.click(b["cx"], b["cy"], button="right")
            pa.wait_for_selector(".ctx-menu")
            keys = pa.evaluate("() => Array.from(document.querySelectorAll('.ctx-menu .ctx-item')).map(e => e.dataset.key)")
            check("memo-auto" in keys, f"the menu offers the item: {keys[:12]}")
            pa.locator('.ctx-menu .ctx-item[data-key="memo-auto"]').click()
            n5 = doc_node(pa, memo)
            check(n5["fixed"] is None, f"fixed removed: {n5}")
            exp = pa.evaluate("id => { const n = VT.app.model.doc.nodes[id]; const c = VT.app.model.doc.contents[n.contentId]; return VT.Kinds.get(n).measure(c.text, VT.Text.styleOf(c), n, c).w; }", memo)
            check(abs(n5["w"] - exp) <= 1, f"width = the text's own width {n5['w']} vs {exp}")
            check(len(rows(pa, memo)["rows"]) == 1, "a single row again (auto size)")
            wait_js(pb, "([id, w]) => Math.abs(VT.app.model.doc.nodes[id].w - w) <= 1", [memo, n5["w"]])
            pa.mouse.click(b["cx"], b["cy"], button="right")
            keys = pa.evaluate("() => Array.from(document.querySelectorAll('.ctx-menu .ctx-item')).map(e => e.dataset.key)")
            check("memo-auto" not in keys, "no 自動サイズに戻す for an auto-size memo")
            pa.keyboard.press("Escape")
            pa.keyboard.press("Control+z")
            wait_js(pa, "id => VT.app.model.doc.nodes[id].fixed === true", memo)
            check(doc_node(pa, memo)["fixed"] is True, "Ctrl+Z puts the manual size back")
            n6 = doc_node(pa, memo)

            step("the manual size survives a reload (both clients)")
            reload(pa)
            reload(pb)
            for pg in (pa, pb):
                check(doc_node(pg, memo) == n6, f"after the reload: {doc_node(pg, memo)}")
            check(inside(rows(pa, memo)), "rows inside after the reload")
            shot(pa, "07_after_reload")

            step("a plain box: it has handles now (its width can be set: s12_text_wrap), but a click alone sets no fixed flag")
            bx = make(pa, "create", 300, 560)
            pa.keyboard.type("plain box")
            pa.keyboard.press("Enter")
            pa.mouse.click(*[box(pa, bx)[k] for k in ("cx", "cy")])
            check(corner(pa, bx, "se") is not None, "a box has corner handles (manual width, s12_text_wrap)")
            check(doc_node(pa, bx)["fixed"] is None, "no fixed flag on a box")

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
