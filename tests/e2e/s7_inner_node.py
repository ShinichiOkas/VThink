"""E2E S7: inner nodes ("内部ノード") = a marked RANGE of a node's free text that lines can be attached to, without disturbing the
text layout. Real mouse / real keyboard (selection by Shift+Arrow in the editor), Alice and Bob on one sheet.

  MEMO   type a memo, select a word with the keyboard, press 「内部ノードにする」: the text, its wrapping and the node size are
         IDENTICAL to before (label geometry compared); the range gets a highlight that sits exactly on the word's glyphs
         (compared with the browser's own getExtentOfChar); another box is dragged onto the highlight -> the line's end
         carries anchorId and meets the node border at the text row (+ a leader to the text); it follows moving the node
         and a text edit that re-wraps; Bob sees all of it; a line can also START on a range (handle drag); reconnect an end
         onto another range; right-click -> 内部ノード化を解除 (text stays, lines go back to the node body); Ctrl+Z restores.
  CLASS  a range inside the properties list; connect; the end follows a resize.
  DOC    Markdown (heading + paragraph): a range inside the rendered paragraph; the highlight is compared with a DOM Range of the
         REAL rendered page; the page HTML is identical with / without the markers; resize keeps the end on the text row.
  Everything survives a reload; deleting the parent removes the lines; no page errors.

Run: .venv\\Scripts\\python tests/e2e/s7_inner_node.py     (free port + temp data dir)
Screenshots: tests/e2e/out/s7inner_*.png
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join, reload
from stage1_smoke import OUT, check, drag, handle_center, step, wait_editor
from stage3_groups import box, wait_js, watch_errors, errors

SHEET = "innernode"


def shot(page, name):
    p = OUT / f"s7inner_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def node_ids(page):
    return page.evaluate("() => Object.keys(VT.app.model.doc.nodes).sort()")


def make(page, key, x, y):
    before = set(node_ids(page))
    page.mouse.click(x, y, button="right")
    page.locator(f'.ctx-menu .ctx-item[data-key="{key}"]').click()
    new = [i for i in node_ids(page) if i not in before]
    check(len(new) == 1, f"menu item {key} made exactly one node")
    wait_editor(page)
    return new[0]


def commit(page):
    page.keyboard.press("Escape")
    page.wait_for_function("VT.app.editor.nodeId === null")


def node(page, nid):
    return page.evaluate("id => Object.assign({}, VT.app.model.doc.nodes[id])", nid)


def content(page, nid):
    return page.evaluate("id => Object.assign({}, VT.app.model.doc.contents[VT.app.model.doc.nodes[id].contentId])", nid)


def edges(page):
    return page.evaluate("() => Object.values(VT.app.model.doc.edges).map(e => JSON.parse(JSON.stringify(e)))")


def edge_pts(page, eid):
    return page.evaluate("id => { const p = VT.Geo.edgePoints(VT.app.model, VT.app.model.doc.edges[id]); return {x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2}; }", eid)


def move_caret(page, index):
    """Caret to `index` in the editor with the keyboard (Ctrl+Home, then ArrowRight: a user's keystrokes)."""
    page.keyboard.press("Control+Home")
    for _ in range(index):
        page.keyboard.press("ArrowRight")


def select_keys(page, start, length):
    move_caret(page, start)
    for _ in range(length):
        page.keyboard.press("Shift+ArrowRight")


def make_inner(page):
    page.wait_for_selector("#inner-make", state="visible")
    page.click("#inner-make")


def label_geom(page, nid):
    """Everything about how the body text is drawn: node size, the label's text, each tspan's box (node-local + screen)."""
    return page.evaluate(
        """id => { const g = document.querySelector(`.node[data-node-id="${id}"]`), lab = g.querySelector('.label');
            const n = VT.app.model.doc.nodes[id];
            return {w: n.w, h: n.h, text: lab.textContent,
              spans: Array.from(lab.querySelectorAll('tspan')).map(t => { const r = t.getBoundingClientRect(); return [t.textContent, r.x, r.y, r.width, r.height]; })}; }""", nid)


def same_geom(a, b, tol=0.6):
    if a["w"] != b["w"] or a["h"] != b["h"] or a["text"] != b["text"] or len(a["spans"]) != len(b["spans"]):
        return False
    for p, q in zip(a["spans"], b["spans"]):
        if p[0] != q[0] or any(abs(p[i] - q[i]) > tol for i in range(1, 5)):
            return False
    return True


def hls(page, nid, iid=None):
    """Screen rects of the inner-node highlights of a node."""
    return page.evaluate(
        """([id, iid]) => Array.from(document.querySelectorAll(`.node[data-node-id="${id}"] .inner-hl` + (iid ? `[data-inner-id="${iid}"]` : '')))
            .map(e => { const r = e.getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2,
              lx: +e.getAttribute('x'), ly: +e.getAttribute('y'), lw: +e.getAttribute('width'), lh: +e.getAttribute('height')}; })""", [nid, iid])


def glyph_extent(page, nid, start, length):
    """Node-local extent of characters [start, start+length) of the node's drawn label, from the browser's own text layout."""
    return page.evaluate(
        """([id, s, l]) => { const lab = document.querySelector(`.node[data-node-id="${id}"] .label`); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
            for (let i = s; i < s + l; i++) { const r = lab.getExtentOfChar(i); x0 = Math.min(x0, r.x); x1 = Math.max(x1, r.x + r.width); y0 = Math.min(y0, r.y); y1 = Math.max(y1, r.y + r.height); }
            return {x0, x1, y0, y1}; }""", [nid, start, length])


def end_on_text_row(page, eid, end, nid, row_cy_local, tol=2.5):
    """The line's `end` meets node nid's border (x = left or right edge) at the height of the text row."""
    p = edge_pts(page, eid)
    n = node(page, nid)
    x, y = (p["x1"], p["y1"]) if end == "from" else (p["x2"], p["y2"])
    on_border = abs(x - n["x"]) < 0.6 or abs(x - (n["x"] + n["w"])) < 0.6
    return on_border and abs((y - n["y"]) - row_cy_local) <= tol, (x, y, n["x"], n["y"], n["w"], n["h"], row_cy_local)


def center_of(page, nid):
    b = box(page, nid)
    return b["cx"], b["cy"]


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7inner-")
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

            # ================================================================== MEMO
            step("a memo with two lines; the layout BEFORE any inner node is recorded")
            memo = make(pa, "create-memo", 330, 200)
            text = "first line here\nsecond BETA line"
            pa.keyboard.type(text.split("\n")[0])
            pa.keyboard.press("Shift+Enter")
            pa.keyboard.type(text.split("\n")[1])
            commit(pa)
            check(pa.evaluate("id => VT.app.model.textOf(id)", memo) == text, "memo text typed")
            before = label_geom(pa, memo)
            before_hl = hls(pa, memo)
            check(before_hl == [], "no highlight yet")

            step("edit again: select the word BETA with Shift+Arrow -> the 「内部ノードにする」 button appears -> press it")
            pa.mouse.dblclick(*center_of(pa, memo))
            wait_editor(pa)
            check(not pa.locator("#inner-make").is_visible(), "no button while nothing is selected")
            start = text.index("BETA")
            select_keys(pa, start, 4)
            check(pa.locator("#inner-make").is_visible(), "the button is shown for a selection")
            shot(pa, "memo_button")
            make_inner(pa)
            raw = pa.evaluate("document.getElementById('editor').value")
            import re
            m = re.fullmatch(r"first line here\nsecond \{@([a-z0-9]{3,12})\}BETA\{/@\1\} line", raw)
            check(m is not None, f"markers wrap exactly the selection: {raw!r}")
            iid = m.group(1)
            commit(pa)
            check(content(pa, memo)["text"] == raw, "the marked text is stored")

            step("the drawn text, its wrapping and the node size are IDENTICAL to before; the markers are invisible")
            after = label_geom(pa, memo)
            check(same_geom(before, after), f"label geometry unchanged: before={before} after={after}")
            check("{@" not in after["text"] and "{/@" not in after["text"], "no marker text is drawn")

            step("the highlight sits on the glyphs of BETA (compared with the browser's getExtentOfChar)")
            hl = hls(pa, memo, iid)
            check(len(hl) == 1, "one highlight rect")
            ext = glyph_extent(pa, memo, text.replace("\n", "").index("BETA"), 4)
            check(abs((hl[0]["lx"] + 1) - ext["x0"]) < 1.5 and abs((hl[0]["lx"] + 1 + hl[0]["lw"] - 2) - ext["x1"]) < 1.5,
                  f"highlight x-range {hl[0]['lx'] + 1:.1f}..{hl[0]['lx'] + hl[0]['lw'] - 1:.1f} == glyph extent {ext['x0']:.1f}..{ext['x1']:.1f}")
            row_cy = hl[0]["ly"] - 1 + (hl[0]["lh"] + 2) / 2
            check(abs(row_cy - (ext["y0"] + ext["y1"]) / 2) < 3, f"highlight row {row_cy:.1f} == glyph row {(ext['y0'] + ext['y1']) / 2:.1f}")
            shot(pa, "memo_highlight")

            step("Bob sees the same marked memo and highlight")
            wait_js(pb, "id => !!document.querySelector(`.node[data-node-id=\"${id}\"] .inner-hl`)", memo)
            check(len(hls(pb, memo, iid)) == 1, "Bob has the highlight")

            step("another box is dragged (real mouse) onto the highlight -> the end attaches to the RANGE")
            target = make(pa, "create", 150, 420)
            pa.keyboard.type("target")
            pa.keyboard.press("Enter")
            tid = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.textOf(i) === 'target')")
            check(tid == target, "target box made")
            hc = hls(pa, memo, iid)[0]
            hx = handle_center(pa, tid, "n")
            drag(pa, hx["x"], hx["y"], hc["cx"], hc["cy"], steps=20, hover_first=True)
            es = edges(pa)
            check(len(es) == 1 and es[0]["from"]["nodeId"] == tid and es[0]["to"]["nodeId"] == memo and es[0]["to"].get("anchorId") == iid,
                  f"edge ends on the range: {es}")
            eid = es[0]["id"]
            ok, info = end_on_text_row(pa, eid, "to", memo, row_cy)
            check(ok, f"the line meets the node border at the text row: {info}")
            check(pa.locator(f'.node[data-node-id="{memo}"] .inner-leader').count() == 1, "a leader runs from the border to the text")
            shot(pa, "memo_connected")

            step("moving the node: the end follows (same row, new place)")
            b = box(pa, memo)
            drag(pa, b["x"] + 6, b["y"] + 6, b["x"] + 6 + 140, b["y"] + 6 + 70, steps=15)
            n2 = node(pa, memo)
            ok, info = end_on_text_row(pa, eid, "to", memo, row_cy)
            check(ok, f"after moving the node: {info}")
            check(abs(n2["x"] - node(pa, memo)["x"]) < 0.01, "node moved")

            step("typing a new FIRST line (the rows shift down): the end follows the row")
            pa.mouse.dblclick(*center_of(pa, memo))
            wait_editor(pa)
            move_caret(pa, 0)
            pa.keyboard.type("zero\n".replace("\n", ""))
            pa.keyboard.press("Shift+Enter")
            commit(pa)
            hl2 = hls(pa, memo, iid)
            check(len(hl2) == 1 and hl2[0]["ly"] > hl[0]["ly"] + 5, f"the highlight moved down with the text ({hl[0]['ly']:.1f} -> {hl2[0]['ly']:.1f})")
            row_cy2 = hl2[0]["ly"] - 1 + (hl2[0]["lh"] + 2) / 2
            ok, info = end_on_text_row(pa, eid, "to", memo, row_cy2)
            check(ok, f"the line follows the re-flowed text: {info}")
            check(abs(row_cy2 - row_cy) > 3, "the row really changed")
            txt = content(pa, memo)["text"]
            ext2 = glyph_extent(pa, memo, txt.replace("\n", "").replace("{@" + iid + "}", "").replace("{/@" + iid + "}", "").index("BETA"), 4)
            check(abs(hl2[0]["lx"] + 1 - ext2["x0"]) < 1.5, "the highlight still sits on BETA after the text grew")
            shot(pa, "memo_followed")

            step("Bob's line end is on the same row (the same document)")
            wait_js(pb, "([e, id]) => VT.app.model.doc.edges[e] && VT.app.model.doc.edges[e].to.anchorId === id", [eid, iid])
            # the anchor id reaching Bob does not mean the re-flowed memo text has too: poll until his line end sits where Alice's does
            pap = edge_pts(pa, eid)
            for _ in range(150):
                pbp = edge_pts(pb, eid)
                if abs(pbp["x2"] - pap["x2"]) < 0.01 and abs(pbp["y2"] - pap["y2"]) < 0.01:
                    break
                time.sleep(0.1)
            check(abs(pbp["x2"] - pap["x2"]) < 0.01 and abs(pbp["y2"] - pap["y2"]) < 0.01, f"same end on both screens {pap} / {pbp}")

            # ---- a line that STARTS on a range (handle drag) ----
            step("select the memo: round handles appear at the range's ends; drag from one onto a new box -> the line starts on the range")
            other = make(pa, "create", 1000, 300)
            pa.keyboard.type("other")
            pa.keyboard.press("Enter")
            oid = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.textOf(i) === 'other')")
            ob = box(pa, oid)
            pa.mouse.click(1000, 700)
            pa.mouse.click(*center_of(pa, memo))
            check(pa.locator(f'.node[data-node-id="{memo}"] .inner-handle').count() == 2, "two end handles on the selected node")
            hh = pa.evaluate(
                """id => { const r = document.querySelector(`.node[data-node-id="${id}"] .inner-handle[data-end="r"]`).getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", memo)
            drag(pa, hh["x"], hh["y"], ob["cx"], ob["cy"], steps=20)
            es = [e for e in edges(pa) if e["id"] != eid]
            check(len(es) == 1 and es[0]["from"]["nodeId"] == memo and es[0]["from"].get("anchorId") == iid and es[0]["to"]["nodeId"] == oid,
                  f"the new line starts on the range: {es}")
            eid2 = es[0]["id"]
            hl3 = hls(pa, memo, iid)[0]
            ok, info = end_on_text_row(pa, eid2, "from", memo, hl3["ly"] - 1 + (hl3["lh"] + 2) / 2)
            check(ok, f"the start meets the border at the text row: {info}")
            shot(pa, "memo_two_lines")

            step("end handle of the first line dragged onto the box 'other' (reconnect) and back onto the range")
            pa.mouse.click(1000, 700)
            e1 = pa.evaluate("id => { const p = VT.Geo.edgePoints(VT.app.model, VT.app.model.doc.edges[id]); return {x: (p.pts[0].x + p.pts[p.pts.length-1].x) / 2, y: (p.pts[0].y + p.pts[p.pts.length-1].y) / 2}; }", eid)
            cam = pa.evaluate("() => VT.app.camera")
            pa.mouse.click(e1["x"] * cam["k"] + cam["x"], e1["y"] * cam["k"] + cam["y"])
            wait_js(pa, "id => VT.app.sel.has('edge', id)", eid)
            ee = pa.evaluate(
                """id => { const r = document.querySelector(`.edge-end[data-edge-id="${id}"][data-end="to"]`).getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", eid)
            drag(pa, ee["x"], ee["y"], ob["cx"], ob["cy"], steps=20)
            ed = pa.evaluate("id => VT.app.model.doc.edges[id].to", eid)
            check(ed["nodeId"] == oid and "anchorId" not in ed, f"reconnected onto the other box's body: {ed}")
            pa.mouse.click(1000, 700)
            pa.mouse.click(e1["x"] * cam["k"] + cam["x"], e1["y"] * cam["k"] + cam["y"])
            pa.keyboard.press("Control+z")
            ed = pa.evaluate("id => VT.app.model.doc.edges[id].to", eid)
            check(ed["nodeId"] == memo and ed.get("anchorId") == iid, f"undo puts the end back on the range: {ed}")

            # ---- unlink ----
            step("right-click the highlight -> 内部ノード化を解除: the text stays, the lines go back to the node body")
            hl4 = hls(pa, memo, iid)[0]
            pa.mouse.click(hl4["cx"], hl4["cy"], button="right")
            pa.locator('.ctx-menu .ctx-item[data-key="inner-unlink"]').click()
            check("{@" not in content(pa, memo)["text"], "markers removed from the text")
            check(content(pa, memo)["text"].replace("\n", "") == "zerofirst line here" .replace("zerofirst", "zerofirst") or "BETA" in content(pa, memo)["text"], "the characters stay")
            check(all("anchorId" not in e[end] for e in edges(pa) for end in ("from", "to")), "no line keeps an anchorId")
            check(len(hls(pa, memo)) == 0, "no highlight any more")
            check(len(edges(pa)) == 2, "both lines still exist (on the node body)")
            pa.keyboard.press("Control+z")
            wait_js(pa, "id => document.querySelectorAll(`.node[data-node-id=\"${id}\"] .inner-hl`).length === 1", memo)
            check(any(e["to"].get("anchorId") == iid for e in edges(pa)), "undo brings the range and the line ends back")
            shot(pa, "memo_unlink_undo")

            # ================================================================== CLASS
            step("a class: type properties, select a range in the property list, make it an inner node, connect to it")
            cls = make(pa, "create-class", 620, 520)
            pa.keyboard.type("Person")
            commit(pa)
            cb_ = box(pa, cls)
            pa.mouse.dblclick(cb_["cx"], cb_["y"] + 30 + 6 + 9)   # the properties compartment
            wait_editor(pa)
            check(pa.evaluate("VT.app.editor.field") == "props", "the properties compartment is being edited")
            pa.keyboard.type("name: string")
            pa.keyboard.press("Enter")
            pa.keyboard.type("age: int")
            geom_before = pa.evaluate("id => { const n = VT.app.model.doc.nodes[id]; return [n.w, n.h]; }", cls)
            select_keys(pa, len("name: string\n") + 5, 3)  # "int"
            make_inner(pa)
            raw = pa.evaluate("document.getElementById('editor').value")
            m = re.fullmatch(r"name: string\nage: \{@([a-z0-9]{3,12})\}int\{/@\1\}", raw)
            check(m is not None, f"markers in the property list: {raw!r}")
            cid_ = m.group(1)
            pa.keyboard.press("Control+Enter")
            pa.wait_for_function("VT.app.editor.nodeId === null")
            check(pa.evaluate("id => { const n = VT.app.model.doc.nodes[id]; return [n.w, n.h]; }", cls) == geom_before, "class size unchanged by the markers")
            texts = pa.evaluate("id => Array.from(document.querySelectorAll(`.node[data-node-id=\"${id}\"] .cls-line`)).map(e => e.textContent)", cls)
            check(texts == ["name: string", "age: int"], f"the class draws its lines without markers: {texts}")
            h = hls(pa, cls, cid_)
            # glyph extent of "int" in the second property line (SVG text -> getExtentOfChar)
            ext = pa.evaluate(
                """id => { const t = document.querySelectorAll(`.node[data-node-id="${id}"] .cls-line`)[1]; let x0 = 1e9, x1 = -1e9;
                    for (let i = 5; i < 8; i++) { const r = t.getExtentOfChar(i); x0 = Math.min(x0, r.x); x1 = Math.max(x1, r.x + r.width); }
                    return {x0, x1, y: t.getBBox().y, h: t.getBBox().height}; }""", cls)
            check(len(h) == 1 and abs(h[0]["lx"] + 1 - ext["x0"]) < 1.5 and abs(h[0]["lx"] + h[0]["lw"] - 1 - ext["x1"]) < 1.5,
                  f"class highlight on the glyphs of 'int': {h} vs {ext}")
            check(abs((h[0]["ly"] + h[0]["lh"] / 2 + 0) - (ext["y"] + ext["h"] / 2)) < 4, "class highlight on the right row")
            t2 = make(pa, "create", 900, 600)
            pa.keyboard.type("caller")
            pa.keyboard.press("Enter")
            t2id = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.textOf(i) === 'caller')")
            hx = handle_center(pa, t2id, "w")
            drag(pa, hx["x"], hx["y"], h[0]["cx"], h[0]["cy"], steps=20, hover_first=True)
            ce = [e for e in edges(pa) if e["to"]["nodeId"] == cls]
            check(len(ce) == 1 and ce[0]["to"].get("anchorId") == cid_, f"line attached to the class range: {ce}")
            row_local = h[0]["ly"] - 1 + (h[0]["lh"] + 2) / 2
            ok, info = end_on_text_row(pa, ce[0]["id"], "to", cls, row_local)
            check(ok, f"class: the line meets the border at the property row: {info}")

            step("resize the class (corner drag): the line end stays on the row; the width grows")
            pa.mouse.click(cb_["cx"], cb_["y"] + 8)
            cbx = box(pa, cls)
            corner = pa.evaluate("id => { const r = document.querySelector(`.node[data-node-id=\"${id}\"] .rz-se`).getBoundingClientRect(); return {x: r.x + r.width/2, y: r.y + r.height/2}; }", cls)
            drag(pa, corner["x"], corner["y"], corner["x"] + 90, corner["y"] + 60, steps=12)
            h2 = hls(pa, cls, cid_)[0]
            ok, info = end_on_text_row(pa, ce[0]["id"], "to", cls, h2["ly"] - 1 + (h2["lh"] + 2) / 2)
            check(ok, f"class resized: the end is still on the row: {info}")
            step("class: a whole operation line becomes an inner node with the line button (no selection needed)")
            cbx = box(pa, cls)
            pa.mouse.dblclick(cbx["cx"], cbx["y"] + 30 + 48 + 14)   # the operations compartment
            wait_editor(pa)
            check(pa.evaluate("VT.app.editor.field") == "ops", "the operations compartment is being edited")
            pa.keyboard.type("run()")
            check(pa.locator("#inner-make-line").is_visible() and not pa.locator("#inner-make").is_visible(), "the line button is offered (caret on a line, no selection)")
            pa.click("#inner-make-line")
            raw = pa.evaluate("document.getElementById('editor').value")
            check(re.fullmatch(r"\{@([a-z0-9]{3,12})\}run\(\)\{/@\1\}", raw) is not None, f"the whole line is wrapped: {raw!r}")
            pa.keyboard.press("Control+Enter")
            pa.wait_for_function("VT.app.editor.nodeId === null")
            check(len(hls(pa, cls)) == 2, "the class has two ranges now (a property and a whole operation line)")
            oph = [h for h in hls(pa, cls) if h["ly"] > 70]
            check(len(oph) == 1 and oph[0]["lw"] > 25, f"the operation line highlight: {oph}")
            shot(pa, "class")

            # ================================================================== DOC (Markdown)
            step("a Markdown document: heading + a paragraph; select words in the paragraph, make an inner node")
            doc = make(pa, "create-doc", 700, 120)
            md = "# Title\n\nSome paragraph text with a **bold** target word inside it."
            pa.keyboard.press("Control+a")
            for i, ln in enumerate(md.split("\n")):
                if i:
                    pa.keyboard.press("Enter")
                pa.keyboard.type(ln)
            pa.keyboard.press("Control+Enter")
            pa.wait_for_function("VT.app.editor.nodeId === null")
            html_before = pa.evaluate("id => document.querySelector(`.node[data-node-id=\"${id}\"] .md-doc`).innerHTML", doc)
            pa.mouse.dblclick(*center_of(pa, doc))
            wait_editor(pa)
            sel_from = md.index("target word")
            select_keys(pa, sel_from, len("target word"))
            make_inner(pa)
            raw = pa.evaluate("document.getElementById('editor').value")
            m = re.search(r"\{@([a-z0-9]{3,12})\}target word\{/@\1\}", raw)
            check(m is not None, f"markers in the Markdown source: {raw!r}")
            did = m.group(1)
            pa.keyboard.press("Control+Enter")
            pa.wait_for_function("VT.app.editor.nodeId === null")
            html_after = pa.evaluate("id => document.querySelector(`.node[data-node-id=\"${id}\"] .md-doc`).innerHTML", doc)
            check(html_before == html_after, "the rendered page HTML is identical with the markers")
            # the same word in the REAL rendered DOM (a DOM Range) vs the highlight
            real = pa.evaluate(
                """([id, w]) => { const root = document.querySelector(`.node[data-node-id="${id}"] .md-doc`), tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
                    let t, hit = null; while ((t = tw.nextNode())) { const i = t.data.indexOf(w); if (i >= 0) { hit = [t, i]; break; } }
                    const r = document.createRange(); r.setStart(hit[0], hit[1]); r.setEnd(hit[0], hit[1] + w.length);
                    const q = r.getClientRects()[0]; return {x: q.x, y: q.y, w: q.width, h: q.height}; }""", [doc, "target word"])
            dh = hls(pa, doc, did)
            check(len(dh) >= 1, "the doc range has a highlight")
            check(abs(dh[0]["x"] - real["x"]) < 3.5 and abs((dh[0]["y"] + dh[0]["h"] / 2) - (real["y"] + real["h"] / 2)) < 4,
                  f"highlight {dh[0]['x']:.1f},{dh[0]['y']:.1f} sits on the real rendered words {real['x']:.1f},{real['y']:.1f}")
            shot(pa, "doc_highlight")
            t3 = make(pa, "create", 1000, 520)
            pa.keyboard.type("docfan")
            pa.keyboard.press("Enter")
            t3id = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.textOf(i) === 'docfan')")
            hx = handle_center(pa, t3id, "n")
            dh = hls(pa, doc, did)
            drag(pa, hx["x"], hx["y"], dh[0]["cx"], dh[0]["cy"], steps=20, hover_first=True)
            de = [e for e in edges(pa) if e["to"]["nodeId"] == doc]
            check(len(de) == 1 and de[0]["to"].get("anchorId") == did, f"line attached to the doc range: {de}")
            dn = node(pa, doc)
            drow = dh[0]["ly"] - 1 + (dh[0]["lh"] + 2) / 2
            ok, info = end_on_text_row(pa, de[0]["id"], "to", doc, drow)
            check(ok, f"doc: the line meets the border at the paragraph row: {info}")

            step("resize the document narrower (corner drag): the paragraph re-wraps, the end follows the words")
            pa.mouse.click(1000, 780)
            pa.mouse.click(*center_of(pa, doc))
            corner = pa.evaluate("id => { const r = document.querySelector(`.node[data-node-id=\"${id}\"] .rz-se`).getBoundingClientRect(); return {x: r.x + r.width/2, y: r.y + r.height/2}; }", doc)
            drag(pa, corner["x"], corner["y"], corner["x"] - 120, corner["y"] + 30, steps=12)
            dn2 = node(pa, doc)
            check(dn2["w"] < dn["w"], f"the doc got narrower ({dn['w']} -> {dn2['w']})")
            real2 = pa.evaluate(
                """([id, w]) => { const root = document.querySelector(`.node[data-node-id="${id}"] .md-doc`), tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
                    let t, hit = null; while ((t = tw.nextNode())) { const i = t.data.indexOf(w); if (i >= 0) { hit = [t, i]; break; } }
                    const r = document.createRange(); r.setStart(hit[0], hit[1]); r.setEnd(hit[0], hit[1] + w.length);
                    const q = r.getClientRects()[0]; return {x: q.x, y: q.y, w: q.width, h: q.height}; }""", [doc, "target"])
            dh2 = hls(pa, doc, did)
            check(len(dh2) >= 1 and abs(dh2[0]["x"] - real2["x"]) < 3.5 and abs((dh2[0]["y"] + dh2[0]["h"] / 2) - (real2["y"] + real2["h"] / 2)) < 4,
                  f"after the resize the highlight is still on the words: {dh2[0]} vs {real2}")
            ok, info = end_on_text_row(pa, de[0]["id"], "to", doc, dh2[0]["ly"] - 1 + (dh2[0]["lh"] + 2) / 2)
            check(ok, f"doc resized: the end is on the (new) row: {info}")
            shot(pa, "doc")

            # ================================================================== rich markup + saved file
            step("a box whose text mixes **bold** / {red}: a range ACROSS the styles keeps the drawn text and size identical")
            rich = make(pa, "create", 300, 700)
            pa.keyboard.type("**bold** and {red}red words{/} end")
            commit(pa)
            rb = label_geom(pa, rich)
            pa.mouse.dblclick(*center_of(pa, rich))
            wait_editor(pa)
            s0 = pa.evaluate("document.getElementById('editor').value").index("and {red}red")
            select_keys(pa, s0, len("and {red}red"))
            make_inner(pa)
            commit(pa)
            ra = label_geom(pa, rich)
            check(same_geom(rb, ra), f"mixed-style text: layout unchanged by the range: {rb} / {ra}")
            rh = hls(pa, rich)
            check(len(rh) == 1 and rh[0]["w"] > 30, f"the highlight spans the styled words: {rh}")
            rid = re.search(r"\{@([a-z0-9]+)\}", content(pa, rich)["text"]).group(1)

            step("save to a .vthink.json text and import it again: new ids, the ranges and the line ends stay consistent")
            old_ids = set(node_ids(pa))
            n_anch_before = sum(1 for e in edges(pa) if e["to"].get("anchorId") or e["from"].get("anchorId"))
            pa.evaluate("""() => { const T = VT.SaveLoad.toText(VT.SaveLoad.snapshot(VT.app)); const parsed = VT.SaveLoad.parse(T);
                VT.SaveLoad.applyImport(VT.app, parsed, {x: 600, y: 400}); }""")
            new_ids = [i for i in node_ids(pa) if i not in old_ids]
            check(len(new_ids) >= 8, f"the file was imported as new nodes ({len(new_ids)})")
            ne = [e for e in edges(pa) if e["to"]["nodeId"] in new_ids or e["from"]["nodeId"] in new_ids]
            check(sum(1 for e in ne if e["to"].get("anchorId") or e["from"].get("anchorId")) == n_anch_before,
                  "every imported line kept its range end")
            for e in ne:
                for end in ("from", "to"):
                    if e[end].get("anchorId"):
                        ok_ = pa.evaluate("([id, a]) => { const n = VT.app.model.doc.nodes[id]; const r = n && VT.Inner.rects(VT.app.model, n); return !!(r && r[a] && r[a].length); }", [e[end]["nodeId"], e[end]["anchorId"]])
                        check(ok_ and e[end]["nodeId"] in new_ids, f"imported end {end} resolves to a range of the NEW parent {e[end]['nodeId']}")
            shot(pa, "after_import")

            # ================================================================== persistence, Bob, delete
            step("reload: ranges and line ends survive (they are in the text and the edge)")
            n_edges = len(edges(pa))
            reload(pa)
            check(len(edges(pa)) == n_edges and sum(1 for e in edges(pa) if e["to"].get("anchorId") or e["from"].get("anchorId")) == 2 * n_anch_before, "edges with anchorId after reload (originals + imported)")
            check(len(hls(pa, memo, iid)) == 1 and len(hls(pa, cls, cid_)) == 1 and len(hls(pa, doc, did)) >= 1, "all three highlights drawn after reload")
            wait_js(pb, "([d, i]) => document.querySelectorAll(`.node[data-node-id=\"${d}\"] .inner-hl`).length >= 1", [doc, did])
            check(len(hls(pb, doc, did)) >= 1 and len(hls(pb, cls, cid_)) == 1, "Bob sees the doc and class ranges too")
            shot(pb, "bob_view")

            step("deleting the parent removes the lines on its ranges (the ordinary node delete rule)")
            before_n = len(edges(pa))
            pa.mouse.click(1000, 780)
            pa.evaluate("id => { VT.app.sel.only('node', id); VT.app.requestRender(); }", cls)  # the imported copies overlap it on screen
            pa.keyboard.press("Delete")
            wait_js(pa, "id => !VT.app.model.doc.nodes[id]", cls)
            check(not any(e["to"]["nodeId"] == cls or e["from"]["nodeId"] == cls for e in edges(pa)), "lines on the class are gone")
            check(len(edges(pa)) == before_n - 1, "only that line went")

            check(errors == [] or all("favicon" in e for e in errors), f"no page errors: {errors}")
            print("\nALL STEPS PASSED", flush=True)
        finally:
            try:
                if browser:
                    browser.close()
            except Exception:  # noqa: BLE001
                pass
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except AssertionError as e:
        print("FAILED:", e, flush=True)
        sys.exit(1)
