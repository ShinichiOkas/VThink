"""Stage 6 E2E: resizing a picture node, two people, with the real mouse.

Alice drops a PNG (shown at 320x200). Selecting it shows 4 corner handles. She drags the
bottom-right one -> the aspect ratio is kept (400x250) and Bob sees the new size at once; while she
drags, Bob sees her colour frame + name tag "サイズ変更中" and cannot grab the picture. Ctrl+Z / Ctrl+Y
bring the old / new size back for both. Shift = free aspect (and the hint says so). Dragging past the
minimum stops at 24 px. Bob resizes too (top-left handle: the opposite corner stays put). A file
node gets handles too (since S7: every attachment is resizable, s7_file_resize.py). Dragging a handle never moves the picture or draws a line.

Run: .venv\\Scripts\\python tests/e2e/s6_image_resize.py   (free port + temp data dir)
Screenshots go to tests/e2e/out/s6_*.png.
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join
from lib import quiet
from stage1_smoke import OUT, check, step, wait_editor
from stage3_attachments import PNG1, TXT, att_nodes, drop_files, wait_att

# (no fixed port: Host picks a free one, so parallel runs do not collide)
SHEET = "resize"
errors = []


def shot(page, name):
    p = OUT / f"s6_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def doc_node(page, nid):
    return page.evaluate("id => { const n = VT.app.model.doc.nodes[id]; return n && {x: n.x, y: n.y, w: n.w, h: n.h}; }", nid)


def corner(page, nid, c):
    """Screen centre of the c ('nw'|'ne'|'se'|'sw') resize handle of picture nid, or None if not shown."""
    return page.evaluate(
        """([id, c]) => { const e = document.querySelector(`.node[data-node-id="${id}"] .rz-handle.rz-${c}`);
            if (!e || e.parentNode.style.display === 'none') return null;
            const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width}; }""", [nid, c])


def drag(page, p, to, shift=False, release=True, steps=8):
    page.mouse.move(p["x"], p["y"], steps=2)
    page.mouse.down()
    if shift:
        page.keyboard.down("Shift")
    page.mouse.move(to[0], to[1], steps=steps)
    if release:
        if shift:
            page.keyboard.up("Shift")
        page.mouse.up()


def wait_size(page, nid, w, h, tol=1.0, timeout=6000):
    page.wait_for_function(
        """([id, w, h, tol]) => { const n = VT.app.model.doc.nodes[id];
            return n && Math.abs(n.w - w) <= tol && Math.abs(n.h - h) <= tol; }""", arg=[nid, w, h, tol], timeout=timeout)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s6r-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport={"width": 1280, "height": 800})
            cb = browser.new_context(viewport={"width": 1280, "height": 800})
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, url, "Alice")
            join(pb, url, "Bob")
            pb.wait_for_function("document.querySelectorAll('#people .chip').length === 2")

            step("Alice drops a PNG at (500, 330): 480x300 shown as 320x200")
            drop_files(pa, 500, 330, [("diagram.png", "image/png", PNG1)])
            wait_att(pa, "image", 1)
            wait_att(pb, "image", 1)
            ia = att_nodes(pa, "image")[0]
            nid = ia["id"]
            check(abs(ia["w"] - 320) < 1.5 and abs(ia["h"] - 200) < 1.5, f"starts at 320x200 ({ia['w']:.0f}x{ia['h']:.0f})")
            check(corner(pa, nid, "se") is not None, "a just-added picture is selected: its corner handles show")
            check(all(corner(pa, nid, c) for c in ("nw", "ne", "se", "sw")), "all 4 corner handles are there")
            check(corner(pb, nid, "se") is None, "Bob (picture not selected) sees no handles")
            shot(pa, "01_alice_handles")

            step("Alice drags the bottom-right handle by (+80, +10): aspect kept -> 400x250")
            start = doc_node(pa, nid)
            h = corner(pa, nid, "se")
            drag(pa, h, (h["x"] + 80, h["y"] + 10), release=False)
            wait_size(pa, nid, 400, 250)
            tip = pa.text_content(".rz-tip text")
            check("400 × 250" in tip and "Shift" in tip, f"size read-out with the Shift hint is shown: {tip!r}")
            check(not pa.evaluate("document.querySelector('#temp-line').style.display !== 'none'"), "no line is being drawn")
            step("... meanwhile Bob sees the new size, Alice's colour frame and tag 'サイズ変更中'")
            wait_size(pb, nid, 400, 250)
            pb.wait_for_selector("#layer-locks .lock-outline")
            tag = pb.text_content("#layer-locks .lock-label")
            check("Alice" in tag and "サイズ変更中" in tag, f"Bob's tag: {tag!r}")
            shot(pb, "02_bob_sees_resizing_lock")
            step("... and Bob cannot grab the picture while Alice holds it")
            ib = att_nodes(pb, "image")[0]
            before = doc_node(pb, nid)
            pb.mouse.move(ib["cx"], ib["cy"], steps=2)
            pb.mouse.down()
            pb.mouse.move(ib["cx"] + 60, ib["cy"] + 40, steps=5)
            pb.mouse.up()
            check(doc_node(pb, nid) == before, "Bob's drag did not move or resize it")
            check("Alice" in pb.inner_text("#toast"), f"Bob got a toast: {pb.inner_text('#toast')!r}")
            pa.mouse.up()
            pa.wait_for_function("!document.querySelector('.rz-tip')")
            pb.wait_for_function("!document.querySelector('#layer-locks .lock-outline')")
            check(True, "after the drop the tip and Bob's lock frame are gone")
            end = doc_node(pa, nid)
            check(end["x"] == start["x"] and end["y"] == start["y"] and end["w"] == 400 and end["h"] == 250, f"top-left stayed put, size 400x250: {end}")
            check(doc_node(pb, nid) == end, "Bob's document has exactly the same x/y/w/h")
            ib = att_nodes(pb, "image")[0]
            check(abs(ib["w"] - 400) < 1.5 and abs(ib["h"] - 250) < 1.5, "Bob's screen shows the picture at 400x250")
            check(pb.evaluate("""() => { const i = document.querySelector('.att-img'); return i.dataset.loaded === '1' && !i.dataset.error
                && Math.abs(i.getBoundingClientRect().width - 396) < 2; }"""), "the picture itself fills the new box (still loaded, not reloaded)")
            shot(pb, "03_bob_sees_400x250")

            step("Ctrl+Z -> back to 320x200 for both; Ctrl+Y -> 400x250 again")
            pa.keyboard.press("Control+z")
            wait_size(pa, nid, 320, 200)
            wait_size(pb, nid, 320, 200)
            check(doc_node(pa, nid) == start, "one Ctrl+Z undoes the whole drag (size and position as before)")
            pa.keyboard.press("Control+y")
            wait_size(pb, nid, 400, 250)
            check(doc_node(pa, nid) == end, "Ctrl+Y redoes it")

            step("Alice selects the picture again and drags the top-left handle with Shift held: free aspect")
            pa.mouse.click(att_nodes(pa, "image")[0]["cx"], att_nodes(pa, "image")[0]["cy"])
            n0 = doc_node(pa, nid)
            h = corner(pa, nid, "nw")
            drag(pa, h, (h["x"] + 100, h["y"] + 20), shift=True, release=False)
            tip = pa.text_content(".rz-tip text")
            check("自由" in tip, f"the hint says the aspect is free: {tip!r}")
            pa.keyboard.up("Shift")
            pa.mouse.up()
            n1 = doc_node(pa, nid)
            check(n1["w"] == 300 and n1["h"] == 230, f"free resize: width -100, height -20 -> 300x230 ({n1['w']}x{n1['h']})")
            check(n1["x"] == n0["x"] + 100 and n1["y"] == n0["y"] + 20, "bottom-right corner stayed put (x/y moved by the shrink)")
            wait_size(pb, nid, 300, 230)
            shot(pa, "04_free_aspect")

            step("a drag far past the opposite corner stops at the minimum (24 px on the short side), never flips")
            h = corner(pa, nid, "se")
            box = att_nodes(pa, "image")[0]
            drag(pa, h, (box["x"] - 200, box["y"] - 200))
            m = doc_node(pa, nid)
            check(abs(min(m["w"], m["h"]) - 24) < 1 and m["w"] > 0 and m["h"] > 0, f"smallest side is 24: {m}")
            check(abs(m["w"] / m["h"] - n1["w"] / n1["h"]) < 0.05, f"aspect kept while shrinking: {m['w']}x{m['h']}")
            check(m["x"] == n1["x"] and m["y"] == n1["y"], "the fixed (top-left) corner did not move")
            wait_size(pb, nid, m["w"], m["h"])
            pa.keyboard.press("Control+z")
            wait_size(pb, nid, 300, 230)
            check(True, "Ctrl+Z restores 300x230 (Bob too)")

            step("Bob clicks the picture and resizes with the bottom-left handle; Alice sees it")
            ib = att_nodes(pb, "image")[0]
            pb.mouse.click(ib["cx"], ib["cy"])
            nb = doc_node(pb, nid)
            h = corner(pb, nid, "sw")
            check(h is not None, "Bob's handles show after he selects it")
            drag(pb, h, (h["x"] - 40, h["y"] + 20))  # width +40 is the bigger change: k = 340/300
            wait_size(pa, nid, 300 * (340 / 300), 230 * (340 / 300), tol=1.5)
            nb2 = doc_node(pb, nid)
            check(abs(nb2["x"] + nb2["w"] - (nb["x"] + nb["w"])) < 0.5 and abs(nb2["y"] - nb["y"]) < 0.5,
                  f"top-right corner stayed put: {nb} -> {nb2}")
            check(doc_node(pa, nid) == nb2, "Alice's document equals Bob's")
            shot(pa, "05_alice_sees_bobs_resize")

            step("a plain click on a handle changes nothing; the picture still moves by dragging its body")
            pb.mouse.click(att_nodes(pb, "image")[0]["cx"], att_nodes(pb, "image")[0]["cy"])
            before = doc_node(pb, nid)
            h = corner(pb, nid, "ne")
            pb.mouse.move(h["x"], h["y"], steps=2)
            pb.mouse.down()
            pb.mouse.up()
            check(doc_node(pb, nid) == before, "click on a handle: same size and position")
            ib = att_nodes(pb, "image")[0]
            pb.mouse.move(ib["cx"], ib["cy"], steps=2)
            pb.mouse.down()
            pb.mouse.move(ib["cx"] + 50, ib["cy"] + 30, steps=6)
            pb.mouse.up()
            after = doc_node(pb, nid)
            check(abs(after["x"] - before["x"] - 50) < 1.5 and after["w"] == before["w"], f"body drag moves without resizing: {before} -> {after}")

            step("a file node gets the corner handles too (every attachment is resizable; details in s7_file_resize.py)")
            drop_files(pa, 300, 650, [("memo.txt", "text/plain", TXT)])
            wait_att(pa, "file", 1)
            wait_att(pb, "file", 1)
            fid = att_nodes(pa, "file")[0]["id"]
            check(pa.evaluate("id => document.querySelectorAll(`.node[data-node-id=\"${id}\"] .rz-handle`).length", fid) == 4, "4 handles on the selected file node")
            fb = att_nodes(pb, "file")[0]
            pb.mouse.click(fb["cx"], fb["cy"])
            check(pb.evaluate("id => document.querySelectorAll(`.node[data-node-id=\"${id}\"] .rz-handle`).length", fid) == 4, "and for Bob")

            step("two boxes selected -> no handles (only a single picture shows them)")
            pa.mouse.click(att_nodes(pa, "image")[0]["cx"], att_nodes(pa, "image")[0]["cy"])
            pa.keyboard.down("Shift")
            pa.mouse.click(att_nodes(pa, "file")[0]["cx"], att_nodes(pa, "file")[0]["cy"])
            pa.keyboard.up("Shift")
            check(corner(pa, nid, "se") is None, "handles hidden while 2 boxes are selected")
            shot(pa, "06_final")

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
