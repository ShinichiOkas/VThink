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

            print("PART 1 OK", flush=True)
            if errors:
                raise AssertionError("page errors: " + "; ".join(errors))
            print("S7 CLIPBOARD (part 1) OK", flush=True)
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
