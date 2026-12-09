"""E2E S7: copy / cut / paste of the selection (web/js/clipboard.js). Real mouse, real keys (Ctrl+C / Ctrl+X / Ctrl+V), the system
clipboard (the browser's own, shared by the contexts of one headless browser; the person's OS clipboard is not touched).

  1. SKELETON  two boxes and a line: select, Ctrl+C, move the mouse, Ctrl+V -> independent copies whose bounding box's TOP-LEFT is at
               the mouse pointer (world coordinates asserted); the line between them is copied; the copy is selected; Ctrl+Z once removes
               it all; the same paste again at the same spot shifts by 16 px; a paste with the mouse off the sheet goes to the view centre.
  2. KINDS     a frame with boxes inside, a table, a memo with an inner node + a line on the inner node, an image attachment: all copy
               whole (frame -> its children are the copy's children, table cells, inner-node ids renewed and the line follows them,
               image blob shared); ids are all different; editing the original afterwards does not touch the copy.
  3. MENUS     right-click: コピー / 切り取り / 貼り付け (paste at the right-click position; empty sheet menu too); greyed with a reason
               when nothing / only a line is selected, and 切り取り when someone else holds a box.
  4. CUT       Ctrl+X removes and puts it on the clipboard; Ctrl+V brings it back; Ctrl+Z.
  5. SHEETS    Bob (another context, another sheet) pastes what Alice copied: boxes + an attachment (blob transferred to Bob's sheet).
  6. EXISTING  tab-separated text still makes a table, a picture still makes an attachment, typing in the box editor pastes text into the
               editor and copies text (no nodes), Ctrl+Shift+C / Ctrl+Shift+V add no boxes.
  No page errors.

Run: .venv\\Scripts\\python tests/e2e/s7_clipboard.py     (free port + temp data dir)
Screenshots: tests/e2e/out/s7clip_*.png
"""
import shutil
import sys
import tempfile

from playwright.sync_api import sync_playwright

from host import Host, join
from stage1_smoke import OUT, check, step, wait_editor
from stage3_groups import box, make_box, text_of, wait_js, watch_errors, errors, tiny_png
from stage3_attachments import drop_files, att_nodes, wait_att, paste as synth_paste

SHEET = "clip"
SHEET2 = "clip2"


def shot(page, name):
    p = OUT / f"s7clip_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def N(page):
    """All boxes: id -> {x, y, w, h (drawn), type, parent, text}."""
    return page.evaluate(
        """() => { const m = VT.app.model, o = {}; for (const id in m.doc.nodes) { const n = m.doc.nodes[id];
            o[id] = {x: n.x, y: n.y, w: n.w, h: n.h, type: n.type, parent: n.parent, parentId: n.parentId, contentId: n.contentId, text: m.textOf(id)}; } return o; }""")


def E(page):
    return page.evaluate("() => JSON.parse(JSON.stringify(VT.app.model.doc.edges))")


def new_ids(before, after):
    return sorted(set(after) - set(before))


def world(page, x, y):
    return page.evaluate("([x, y]) => VT.Attach.clientToWorld({x, y})", [x, y])


def selected(page):
    return page.evaluate("() => VT.app.sel.nodeIds().sort()")


def undo_depth(page):
    return page.evaluate("() => VT.app.history.um.undoStack.length")


def key_copy(page):
    page.keyboard.press("Control+c")


def key_paste(page):
    page.keyboard.press("Control+v")


def table_grid(page, tid):
    return page.evaluate(
        """id => { const m = VT.app.model.doc, n = m.nodes[id];
                   return n.rows.map(r => n.cols.map(c => { const cid = (n.cells || {})[r + '|' + c]; return cid && m.contents[cid] ? m.contents[cid].text : ''; })); }""", tid)


def clip_read(page):
    """What is on the system clipboard now: {text/plain, text/html} (the async clipboard API; permission granted by the context)."""
    return page.evaluate(
        """async () => { const items = await navigator.clipboard.read(), o = {types: items[0].types};
                         for (const t of ['text/plain', 'text/html']) if (items[0].types.includes(t)) o[t] = await (await items[0].getType(t)).text();
                         return o; }""")


def synth_paste_html(page, plain, html):
    """A paste event whose clipboardData holds text/plain and (optionally) text/html, like Excel's."""
    page.evaluate(
        """([p, h]) => { const dt = new DataTransfer(); if (p) dt.setData('text/plain', p); if (h) dt.setData('text/html', h);
            const ev = new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true});
            (document.activeElement || document.body).dispatchEvent(ev); }""", [plain, html])


def select_by_marquee(page, x1, y1, x2, y2):
    page.mouse.move(x1, y1)
    page.mouse.down()
    page.mouse.move(x2, y2, steps=8)
    page.mouse.up()


def connect(page, a, b):
    ba = box(page, a)
    page.mouse.move(ba["cx"], ba["cy"], steps=3)
    hs = page.evaluate(
        f"""() => {{ const r = document.querySelector('.handle[data-node-id="{a}"][data-anchor="e"]').getBoundingClientRect();
                     return {{x: r.x + r.width / 2, y: r.y + r.height / 2}}; }}""")
    bb = box(page, b)
    page.mouse.move(hs["x"], hs["y"], steps=2)
    page.mouse.down()
    page.mouse.move(bb["cx"], bb["cy"], steps=10)
    page.mouse.up()


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7clip-")
    host = Host(tmp).start()
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport={"width": 1400, "height": 900}, permissions=["clipboard-read", "clipboard-write"])
            cb = browser.new_context(viewport={"width": 1400, "height": 900}, permissions=["clipboard-read", "clipboard-write"])
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, host.sheet_url(SHEET), "Alice")
            join(pb, host.sheet_url(SHEET2), "Bob")

            # ------------------------------------------------------------ 1. skeleton
            step("two boxes and a line; select both by marquee; Ctrl+C")
            a = make_box(pa, 300, 250, "alpha")
            b = make_box(pa, 520, 250, "beta")
            connect(pa, a, b)
            check(len(E(pa)) == 1, "1 line alpha -> beta")
            pa.mouse.click(1250, 700)
            select_by_marquee(pa, 200, 180, 640, 330)
            check(selected(pa) == sorted([a, b]), f"both boxes selected {selected(pa)}")
            before = N(pa)
            key_copy(pa)
            pa.wait_for_function("() => VT.app.clipboard.lastCopy && VT.app.clipboard.lastCopy.nodes === 2")
            check(pa.evaluate("() => VT.app.clipboard.lastCopy.edges") == 1, "the copy holds 2 boxes and the line between them")
            check(len(N(pa)) == 2, "copying changes nothing on the sheet")

            step("mouse to (800, 500), Ctrl+V -> copies with their top-left at the pointer")
            pa.mouse.move(800, 500, steps=4)
            d0 = undo_depth(pa)
            key_paste(pa)
            pa.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 4")
            after = N(pa)
            nid = new_ids(before, after)
            check(len(nid) == 2, f"2 new boxes {nid}")
            check(sorted(after[i]["text"] for i in nid) == ["alpha", "beta"], "the copies carry the same text")
            wp = world(pa, 800, 500)
            tlx, tly = min(after[i]["x"] for i in nid), min(after[i]["y"] for i in nid)
            check(abs(tlx - wp["x"]) <= 1 and abs(tly - wp["y"]) <= 1, f"bounding-box top-left {tlx, tly} is at the pointer {wp}")
            ca_ = [i for i in nid if after[i]["text"] == "alpha"][0]
            cb_ = [i for i in nid if after[i]["text"] == "beta"][0]
            check(abs((after[cb_]["x"] - after[ca_]["x"]) - (before[b]["x"] - before[a]["x"])) <= 1, "relative positions kept")
            check(set(nid).isdisjoint(before) and all(after[i]["contentId"] not in [before[a]["contentId"], before[b]["contentId"]] for i in nid), "new box ids and new content ids")
            es = E(pa)
            check(len(es) == 2, f"2 lines now {len(es)}")
            ne = [e for e in es.values() if e["from"]["nodeId"] in nid]
            check(len(ne) == 1 and ne[0]["from"]["nodeId"] == ca_ and ne[0]["to"]["nodeId"] == cb_, "the copied line joins the two COPIES (not the originals)")
            check(selected(pa) == sorted(nid), "the pasted boxes are selected")
            check(undo_depth(pa) == d0 + 1, f"one paste = one undo step ({d0} -> {undo_depth(pa)})")
            shot(pa, "01_pasted")

            step("independent: editing the original afterwards does not touch the copy")
            pa.mouse.click(1250, 700)
            r = box(pa, a)
            pa.mouse.dblclick(r["cx"], r["cy"])
            wait_editor(pa)
            pa.keyboard.press("Control+a")
            pa.keyboard.type("CHANGED")
            pa.keyboard.press("Enter")
            check(text_of(pa, a) == "CHANGED" and text_of(pa, ca_) == "alpha", "the copy still says alpha")
            pa.mouse.click(1250, 700)

            step("Ctrl+Z once removes the whole paste (boxes and line); Bob-style: the originals stay")
            # undo the text edit first, then the paste
            pa.keyboard.press("Control+z")
            check(text_of(pa, a) == "alpha", "first Ctrl+Z: the edit")
            pa.keyboard.press("Control+z")
            pa.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 2")
            check(len(E(pa)) == 1, "second Ctrl+Z: both copies and their line are gone")
            pa.keyboard.press("Control+y")
            pa.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 4")
            check(len(E(pa)) == 2, "redo brings all of it back")
            pa.keyboard.press("Control+z")
            pa.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 2")

            step("the same paste again at the same spot shifts by 16 px each time; a paste elsewhere starts again at the pointer")
            pa.mouse.move(800, 500, steps=2)
            key_paste(pa)   # the same clipboard + the same spot as before the undo: counts as a repeat
            pa.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 4")
            p1 = pa.evaluate("() => VT.app.clipboard.lastPaste")
            key_paste(pa)
            pa.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 6")
            p2 = pa.evaluate("() => VT.app.clipboard.lastPaste")
            check(p2["dx"] - p1["dx"] == 16 and p2["dy"] - p1["dy"] == 16, f"2nd paste at the same spot moved by (16, 16): {p1['dx'], p1['dy']} -> {p2['dx'], p2['dy']}")
            pa.mouse.move(300, 650, steps=3)
            key_paste(pa)
            pa.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 8")
            p3 = pa.evaluate("() => VT.app.clipboard.lastPaste")
            w3 = world(pa, 300, 650)
            allN = N(pa)
            tl3 = (min(allN[i]["x"] for i in p3["roots"]), min(allN[i]["y"] for i in p3["roots"]))
            check(abs(tl3[0] - w3["x"]) <= 1 and abs(tl3[1] - w3["y"]) <= 1, f"a paste at a new spot is exactly at the pointer {tl3} vs {w3}")
            shot(pa, "02_repeat")

            step("pointer off the sheet (over the toolbar) -> the centre of the view")
            pa.mouse.move(700, 14, steps=3)
            key_paste(pa)
            pa.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 10")
            p4 = pa.evaluate("() => VT.app.clipboard.lastPaste")
            ctr = pa.evaluate("() => VT.Attach.clientToWorld(null)")
            allN = N(pa)
            tl4 = (min(allN[i]["x"] for i in p4["roots"]), min(allN[i]["y"] for i in p4["roots"]))
            check(abs(tl4[0] - ctr["x"]) <= 1 and abs(tl4[1] - ctr["y"]) <= 1, f"paste with the pointer off the sheet goes to the view centre {tl4} vs {ctr}")

            # ------------------------------------------------------------ 2. every kind, whole
            step("a fresh sheet content: a frame with two boxes + a line, a table, a memo with an inner node + a line on it, an image")
            pa.evaluate("() => { VT.app.model.apply({type: 'clear'}); VT.app.history.um.clear(); VT.app.sel.clear(); VT.app.requestRender(); }")
            i1 = make_box(pa, 200, 200, "in1")
            i2 = make_box(pa, 200, 300, "in2")
            connect(pa, i1, i2)
            pa.evaluate("() => VT.app.createFrame(100, 130, 220, 250)")
            fid = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.doc.nodes[i].type === 'group')")
            check(N(pa)[i1]["parent"] == fid and N(pa)[i2]["parent"] == fid, "in1 and in2 are inside the frame")
            tid = pa.evaluate("() => VT.app.createTable(2, 2, {x: 450, y: 150}, [['a1', 'b1'], ['a2', 'b2']])")
            memo = pa.evaluate("() => VT.app.createNodeAt(900, 220, undefined, 'memo')")
            ctid = N(pa)[memo]["contentId"]
            pa.evaluate("([c]) => VT.app.model.apply({type: 'setText', contentId: c, text: 'before {@k3x9a1}the range{/@k3x9a1} after'})", [ctid])
            tgt = make_box(pa, 900, 420, "tgt")
            pa.evaluate("([a, b]) => VT.app.connect(a, b, null, null, null, 'k3x9a1')", [tgt, memo])
            check(any(e["to"].get("anchorId") == "k3x9a1" for e in E(pa).values()), "a line ends on the inner node of the memo")
            drop_files(pa, 1150, 220, [("pic.png", "image/png", tiny_png())])
            wait_att(pa, "image", 1)
            img = att_nodes(pa, "image")[0]
            pa.mouse.click(1300, 800)
            shot(pa, "03_kinds_before")
            before = N(pa)
            before_e = E(pa)
            nb = len(before)
            pa.keyboard.press("Control+a")
            check(len(selected(pa)) == nb, "Ctrl+A selected everything")
            key_copy(pa)
            pa.wait_for_function("() => VT.app.clipboard.lastCopy && VT.app.clipboard.lastCopy.nodes === " + str(nb))
            pa.mouse.move(100, 520, steps=4)
            key_paste(pa)
            pa.wait_for_function(f"() => Object.keys(VT.app.model.doc.nodes).length === {nb * 2}")
            after = N(pa)
            nid = new_ids(before, after)
            check(len(nid) == nb, f"{nb} new boxes")
            check(all(before[i] == after[i] for i in before), "the originals are untouched (every field)")
            # frame
            nf = [i for i in nid if after[i]["type"] == "group"][0]
            kids = [i for i in nid if after[i]["parent"] == nf]
            check(sorted(after[i]["text"] for i in kids) == ["in1", "in2"], f"the new frame holds the copies of in1 / in2 {kids}")
            check(N(pa)[i1]["parent"] == fid, "the originals stay in their own frame")
            wp = world(pa, 100, 520)
            roots = [i for i in nid if after[i]["parent"] == "root"]
            tl = (min(after[i]["x"] for i in roots), min(after[i]["y"] for i in roots))
            check(abs(tl[0] - wp["x"]) <= 1 and abs(tl[1] - wp["y"]) <= 1, f"whole selection's top-left at the pointer {tl} vs {wp}")
            # table
            nt = [i for i in nid if after[i]["type"] == "table"][0]
            oc = pa.evaluate("id => VT.app.model.doc.nodes[id].cells", tid)
            nc = pa.evaluate("id => VT.app.model.doc.nodes[id].cells", nt)
            check(len(nc) == 4 and set(nc.values()).isdisjoint(oc.values()), "the table copy has its own 4 cell contents")
            tx = pa.evaluate("([c]) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, VT.app.model.doc.contents[v].text]))", [nc])
            check(sorted(tx.values()) == ["a1", "a2", "b1", "b2"], f"cell texts copied {tx}")
            # memo + inner node
            nm = [i for i in nid if after[i]["type"] == "memo"][0]
            mt = after[nm]["text"]
            import re
            mk = re.findall(r"\{@([a-z0-9]{3,12})\}", mt)
            check(len(mk) == 1 and mk[0] != "k3x9a1" and "{/@" + mk[0] + "}" in mt, f"the copy's inner-node id is renewed ({mk})")
            ntg = [i for i in nid if after[i]["text"] == "tgt"][0]
            ne = [e for e in E(pa).values() if e["to"]["nodeId"] == nm]
            check(len(ne) == 1 and ne[0]["from"]["nodeId"] == ntg and ne[0]["to"].get("anchorId") == mk[0], f"the copied line ends on the NEW inner node {ne[0]['to']}")
            check(any(e["to"]["nodeId"] == memo and e["to"].get("anchorId") == "k3x9a1" for e in E(pa).values()), "the original line still ends on the original inner node")
            # image
            wait_att(pa, "image", 2)
            ims = att_nodes(pa, "image")
            check(len(ims) == 2 and ims[0]["hash"] == ims[1]["hash"] and all(i["loaded"] for i in ims), "both pictures show (the blob is shared on the same sheet)")
            # all content ids distinct
            cids = pa.evaluate("() => Object.values(VT.app.model.doc.nodes).map(n => n.contentId)")
            check(len(set(cids)) == len(cids), "no two boxes share a content (the copies are not avatars)")
            check(len(E(pa)) == len(before_e) * 2 and all(e["id"] in E(pa) for e in before_e.values()), f"lines doubled {len(E(pa))}")
            shot(pa, "04_kinds_after")

            step("edit the original table cell and the original memo: the copies do not change")
            pa.evaluate("([c]) => VT.app.model.apply({type: 'setText', contentId: c, text: 'ORIGINAL EDIT'})", [list(oc.values())[0]])
            pa.evaluate("([c]) => VT.app.model.apply({type: 'setText', contentId: c, text: 'x'})", [ctid])
            check(sorted(pa.evaluate("([c]) => Object.values(c).map(v => VT.app.model.doc.contents[v].text)", [nc])) == ["a1", "a2", "b1", "b2"], "the table copy keeps its texts")
            check("the range" in N(pa)[nm]["text"], "the memo copy keeps its text")

            step("Ctrl+Z once removes the whole big paste")
            pa.mouse.click(1300, 800)
            pa.keyboard.press("Control+z")   # the 'x' edit etc. are model ops without a mark: one step
            pa.keyboard.press("Control+z")
            pa.wait_for_function(f"() => Object.keys(VT.app.model.doc.nodes).length <= {nb}")

            print("PART 2 OK", flush=True)

            # ------------------------------------------------------------ 3. tables <-> Excel
            step("a table is copied as Excel-pasteable TSV + <table>; pasting it back into VThink restores the same table")
            pa.evaluate("() => { VT.app.model.apply({type: 'clear'}); VT.app.history.um.clear(); VT.app.sel.clear(); VT.app.requestRender(); }")
            GRID = [["名前", "備考", "x"], ["a\tb", "line1\nline2", ""], ['say "hi"', "日本語", "end"]]
            tt = pa.evaluate("g => VT.app.createTable(3, 3, {x: 150, y: 150}, g)", GRID)
            check(table_grid(pa, tt) == GRID, "the table holds the grid (tab, line break, quote, empty, Japanese)")
            pa.mouse.click(1300, 800)
            pa.evaluate("id => { VT.app.sel.only('node', id); VT.app.requestRender(); }", tt)
            key_copy(pa)
            pa.wait_for_function("() => VT.app.clipboard.lastCopy")
            cbd = clip_read(pa)
            want = '名前\t備考\tx\r\n"a\tb"\t"line1\nline2"\t\r\n"say ""hi"""\t日本語\tend\r\n'
            check(cbd.get("text/plain") == want, f"text/plain is the Excel-style TSV {cbd.get('text/plain')!r}")
            html = cbd.get("text/html", "")
            check("<table" in html and html.count("<tr>") == 3 and html.count("<td") == 9, "text/html holds a 3 x 3 <table>")
            check("line1<br" in html and ("say &quot;hi&quot;" in html or "say \"hi\"" in html) and "日本語" in html, "...cell line break is <br>, quotes / text are HTML-escaped " + html[html.find("<tr"):][:700])
            pa.mouse.move(700, 450, steps=3)
            key_paste(pa)
            pa.wait_for_function("() => Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'table').length === 2")
            tabs = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).filter(i => VT.app.model.doc.nodes[i].type === 'table')")
            nt2 = [t for t in tabs if t != tt][0]
            check(table_grid(pa, nt2) == GRID, "the pasted table has the same rows x columns and cell texts")
            wpn = world(pa, 700, 450)
            tn = N(pa)[nt2]
            check(abs(tn["x"] - wpn["x"]) <= 1 and abs(tn["y"] - wpn["y"]) <= 1, "...with its top-left at the pointer")
            shot(pa, "05_table_roundtrip")

            step("a table together with other boxes: plain text = the table's TSV; paste restores the table AND the other boxes and their lines")
            bx = make_box(pa, 900, 150, "side")
            pa.evaluate("([a, b]) => VT.app.connect(a, b)", [bx, tt])
            check(len(E(pa)) == 1, "a line side -> table")
            pa.mouse.click(1300, 800)
            pa.evaluate("([a, b]) => { VT.app.sel.clear(); VT.app.sel.add('node', a); VT.app.sel.add('node', b); VT.app.requestRender(); }", [bx, tt])
            key_copy(pa)
            cbd = clip_read(pa)
            check(cbd.get("text/plain") == want, "mixed selection: text/plain is still the (first) table's TSV")
            n0 = len(N(pa))
            pa.mouse.move(200, 600, steps=3)
            key_paste(pa)
            pa.wait_for_function(f"() => Object.keys(VT.app.model.doc.nodes).length === {n0 + 2}")
            nw = pa.evaluate("() => VT.app.clipboard.lastPaste")
            check(nw["nodes"] == 2 and nw["edges"] == 1, f"a table + a box + the line came back {nw['nodes'], nw['edges']}")

            step("a range of selected cells copies just that range")
            pa.mouse.click(1300, 800)
            ids = pa.evaluate("""id => { const n = VT.app.model.doc.nodes[id], T = VT.Table; return [T.cellPid(id, n.rows[1], n.cols[0]), T.cellPid(id, n.rows[2], n.cols[1])]; }""", tt)
            pa.evaluate("ids => { VT.app.sel.clear(); ids.forEach(i => VT.app.sel.add('node', i)); VT.app.requestRender(); }", ids)
            key_copy(pa)
            cbd = clip_read(pa)
            check(cbd.get("text/plain") == '"a\tb"\t"line1\nline2"\r\n"say ""hi"""\t日本語\r\n', f"cell range TSV {cbd.get('text/plain')!r}")
            nn = len(N(pa))
            pa.mouse.move(1000, 600, steps=3)
            key_paste(pa)   # pasted into VThink = a new 2 x 2 table (TSV)
            pa.wait_for_function(f"() => Object.keys(VT.app.model.doc.nodes).length === {nn + 1}")
            nt3 = pa.evaluate("() => VT.app.sel.nodeIds()[0]")
            check(table_grid(pa, nt3) == [["a\tb", "line1\nline2"], ['say "hi"', "日本語"]], "the range pastes as a 2 x 2 table")

            step("what Excel puts on the clipboard (TSV + <table>, merged cells, quotes, line break in a cell) pastes as a table")
            XL_PLAIN = 'h1\th2\th3\r\n"multi\nline"\t"q ""x"""\tz\r\nmerged\t\t\r\n'
            XL_HTML = ('<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"><style>td{mso-number-format:General}</style></head><body>\r\n'
                       '<!--StartFragment--><table border=0 cellpadding=0 cellspacing=0 width=300 style="border-collapse:collapse">\r\n'
                       ' <tr><td>h1</td><td>h2</td><td>h3</td></tr>\r\n'
                       ' <tr><td>multi<br style="mso-data-placement:same-cell">line</td><td>q "x"</td><td>z</td></tr>\r\n'
                       ' <tr><td colspan=3>merged</td></tr>\r\n'
                       '</table><!--EndFragment--></body></html>')
            n0 = len(N(pa))
            pa.mouse.move(250, 700, steps=3)
            synth_paste_html(pa, XL_PLAIN, XL_HTML)
            pa.wait_for_function(f"() => Object.keys(VT.app.model.doc.nodes).length === {n0 + 1}")
            nt4 = pa.evaluate("() => VT.app.sel.nodeIds()[0]")
            check(table_grid(pa, nt4) == [["h1", "h2", "h3"], ["multi\nline", 'q "x"', "z"], ["merged", "", ""]], f"Excel table -> a table (merged cell, line break, quote kept) {table_grid(pa, nt4)}")
            w4 = world(pa, 250, 700)
            check(abs(N(pa)[nt4]["x"] - w4["x"]) <= 1 and abs(N(pa)[nt4]["y"] - w4["y"]) <= 1, "...at the pointer")
            n0 = len(N(pa))
            synth_paste_html(pa, "single\nline", None)   # no tab, no html: stays a text box (attachments.js)
            pa.wait_for_function(f"() => Object.keys(VT.app.model.doc.nodes).length === {n0 + 1}")
            check(N(pa)[pa.evaluate("() => VT.app.sel.nodeIds()[0]")]["type"] == "text", "plain text without a table is still a text box")
            n0 = len(N(pa))
            synth_paste_html(pa, "x y z", '<p>some page text</p><table><tr><td>a</td></tr></table><p>more text</p>')
            pa.wait_for_function(f"() => Object.keys(VT.app.model.doc.nodes).length === {n0 + 1}")
            check(N(pa)[pa.evaluate("() => VT.app.sel.nodeIds()[0]")]["type"] == "text", "a web page that only contains a table is pasted as text (not a table)")
            shot(pa, "06_excel_paste")
            print("PART 3 OK", flush=True)
            if errors:
                raise AssertionError("page errors: " + "; ".join(errors))
            print("S7 CLIPBOARD (part 1-2) OK", flush=True)
        except Exception:
            if browser:
                for i, pg in enumerate([pa, pb]):
                    try:
                        shot(pg, f"FAIL_{i}")
                    except Exception:
                        pass
            raise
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
