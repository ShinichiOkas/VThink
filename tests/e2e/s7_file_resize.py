"""E2E S7: every attachment (file) node can be resized by its corners, like the md / HTML document node.

The user's request: 「添付ファイルのノードをmdファイルのノードと同様にサイズ変更できるようにしてください」.
  - Alice drops a generic file (a one-line row), an SVG (a thumbnail card of the original) and a .docx (a thumbnail card made by the
    host's Office: here the STUB runner, VTHINK_THUMB_STUB=1, no Office is ever started), selects each and drags its bottom-right
    corner handle with the real mouse.
  - the new size is in the shared drawing (Bob sees it), the picture fits inside the new box keeping its ratio (the same <image>,
    not reloaded), the row grows into a card, the minimum (120 x 44) keeps the name readable, Ctrl+Z restores the size in one step
  - right-click 「元の大きさに戻す」 gives back the size of a new node of that file (one Ctrl+Z step back)
  - the size survives JSON save -> open, 選択部分を保存 -> 取り込む and copy -> paste

Run: .venv\\Scripts\\python tests/e2e/s7_file_resize.py   (free port + temp data dir; screenshots tests/e2e/out/s7_fileresize_*.png)
"""
import json
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

from host import Host, join
from office_fixtures import docx_bytes
from stage1_smoke import OUT, check, step
from stage3_attachments import TXT, drop_files
from stage3_groups import wait_js
from s7_saveload import file_menu, pick, save_via_menu
from ux_menu_groups import choose, rclick

SHEET = "fileresize"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
SVG = (b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><rect width="400" height="100" fill="rgb(220,40,40)"/>'
       b'<circle cx="350" cy="50" r="40" fill="rgb(40,180,60)"/></svg>')
BIN = bytes(range(256)) * 40
errors = []


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" and "404" not in m.text else None)


def shot(page, name):
    p = OUT / f"s7_fileresize_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def node_of(page, name):
    """{id, x, y, w, h} of the (first) node whose content has this file name."""
    return page.evaluate("""nm => { const d = VT.app.model.doc; const n = Object.values(d.nodes).find(n => (d.contents[n.contentId] || {}).name === nm);
                                     return n ? {id: n.id, x: n.x, y: n.y, w: n.w, h: n.h} : null; }""", name)


def nodes_named(page, name):
    return page.evaluate("""nm => { const d = VT.app.model.doc; return Object.values(d.nodes).filter(n => (d.contents[n.contentId] || {}).name === nm)
                                     .map(n => ({id: n.id, x: n.x, y: n.y, w: n.w, h: n.h})); }""", name)


def box(page, nid):
    return page.evaluate("""id => { const r = document.querySelector(`.node[data-node-id="${id}"] .box`).getBoundingClientRect();
                                    return {x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2}; }""", nid)


def face(page, nid):
    return page.evaluate("""id => { const g = document.querySelector(`.node[data-node-id="${id}"]`), f = g && g.querySelector('.att-face'); if (!f) return null;
        const im = f.querySelector('.att-thumb-img'), b = g.querySelector('.box').getBoundingClientRect(), ir = im && im.getBoundingClientRect();
        const nm = f.querySelector('.att-name'), nr = nm && nm.getBoundingClientRect();
        return {thumb: f.dataset.thumb || null, kind: f.dataset.thumbKind || null, card: !!f.querySelector('.att-thumb-bg'),
                img: im ? {x: ir.x, y: ir.y, w: ir.width, h: ir.height, loaded: im.dataset.loaded === '1', same: im._probe === 1} : null,
                box: {x: b.x, y: b.y, w: b.width, h: b.height}, name: nm ? nm.textContent : null,
                nameIn: nr ? (nr.x >= b.x - 0.5 && nr.x + nr.width <= b.x + b.width + 0.5 && nr.y >= b.y - 0.5 && nr.y + nr.height <= b.y + b.height + 0.5) : null}; }""", nid)


def select(page, nid):
    b = box(page, nid)
    page.mouse.click(b["cx"], b["y"] + 8)
    wait_js(page, "id => VT.app.sel.nodeIds().length === 1 && VT.app.sel.nodeIds()[0] === id", nid)
    page.wait_for_selector(f'.node[data-node-id="{nid}"] .rz-handle.rz-se', state="attached")


def corner(page, nid, c="se"):
    return page.evaluate("""([id, c]) => { const e = document.querySelector(`.node[data-node-id="${id}"] .rz-handle.rz-${c}`);
                                          if (!e || e.parentNode.style.display === 'none') return null;
                                          const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", [nid, c])


def drag_corner(page, nid, dx, dy, c="se"):
    p = corner(page, nid, c)
    check(p is not None, f"{nid}: the {c} corner handle is shown on the selected file node")
    page.mouse.move(p["x"], p["y"], steps=2)
    page.mouse.down()
    page.mouse.move(p["x"] + dx, p["y"] + dy, steps=10)
    page.mouse.up()


def probe_img(page, nid):
    """Mark the card's <image> element: after a resize it must be the SAME element (not reloaded)."""
    return page.evaluate("id => { const im = document.querySelector(`.node[data-node-id=\"${id}\"] .att-thumb-img`); if (!im) return false; im._probe = 1; return true; }", nid)


def fits(img, b, tol=1.0):
    return img["x"] >= b["x"] - tol and img["y"] >= b["y"] - tol and img["x"] + img["w"] <= b["x"] + b["w"] + tol and img["y"] + img["h"] <= b["y"] + b["h"] + tol


def run():
    tmp = Path(tempfile.mkdtemp(prefix="vthink-s7fr-"))
    work = tmp / "files"
    work.mkdir()
    os.environ["VTHINK_THUMB_STUB"] = "1"   # Office counts as present, no program is ever started (server/thumbs.js)
    host = Host(tmp / "h").start()
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport={"width": 1400, "height": 900}, permissions=["clipboard-read", "clipboard-write"], accept_downloads=True)
            ca.add_init_script("delete window.showSaveFilePicker;")  # headless Chromium on localhost has it; take the download path
            cb = browser.new_context(viewport={"width": 1400, "height": 900})
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, host.sheet_url(SHEET), "Alice")
            join(pb, host.sheet_url(SHEET), "Bob")
            wait_js(pa, "() => VT.Thumbs.hostPage === true && VT.Thumbs.caps.detected && VT.Thumbs.caps.enabled")

            # ------------------------------------------------------------ 1. three kinds of attachment
            step("1. Alice drops a generic file (row), an SVG (card of the original) and a .docx (stub Office thumbnail)")
            drop_files(pa, 200, 200, [("data.bin", "application/octet-stream", BIN)])
            wait_js(pa, "() => Object.values(VT.app.model.doc.contents).some(c => c.name === 'data.bin')")
            drop_files(pa, 600, 220, [("pic.svg", "image/svg+xml", SVG)])
            wait_js(pa, "() => Object.values(VT.app.model.doc.contents).some(c => c.name === 'pic.svg')")
            drop_files(pa, 1000, 220, [("deck.docx", DOCX, docx_bytes("resize me"))])
            wait_js(pa, "() => Object.values(VT.app.model.doc.contents).some(c => c.name === 'deck.docx')")
            drop_files(pa, 250, 700, [("notes.txt", "text/plain", TXT)])
            wait_js(pa, "() => Object.values(VT.app.model.doc.contents).some(c => c.name === 'notes.txt')")
            gen, svg, doc = node_of(pa, "data.bin"), node_of(pa, "pic.svg"), node_of(pa, "deck.docx")
            check(gen["h"] == 52 and svg["w"] == 220 and svg["h"] == 170 and doc["w"] == 220 and doc["h"] == 170,
                  f"new sizes: row {gen['w']}x{gen['h']}, svg card {svg['w']}x{svg['h']}, docx card {doc['w']}x{doc['h']}")
            for nid in (svg["id"], doc["id"]):
                wait_js(pa, "id => { const im = document.querySelector(`.node[data-node-id=\"${id}\"] .att-thumb-img`); return im && im.dataset.loaded === '1'; }", nid, timeout=30000)
            wait_js(pb, "id => { const im = document.querySelector(`.node[data-node-id=\"${id}\"] .att-thumb-img`); return im && im.dataset.loaded === '1'; }", doc["id"], timeout=30000)
            check(face(pa, svg["id"])["kind"] == "svg" and face(pa, doc["id"])["kind"] == "office", "the svg and the docx show their thumbnails")
            shot(pa, "01_dropped")

            # ------------------------------------------------------------ 2. the SVG card
            step("2. SVG card: select, drag the bottom-right corner +180 / +130 -> 400 x 300 for Alice and Bob; the picture fits, same <image>")
            select(pa, svg["id"])
            check(pa.locator(f'.node[data-node-id="{svg["id"]}"] .rz-handle').count() == 4, "four corner handles")
            probe_img(pa, svg["id"])
            d0 = pa.evaluate("() => VT.app.history.um.undoStack.length")
            drag_corner(pa, svg["id"], 180, 130)
            s2 = node_of(pa, "pic.svg")
            check(s2["x"] == svg["x"] and s2["y"] == svg["y"] and s2["w"] == 400 and s2["h"] == 300, f"Alice: 220x170 -> {s2['w']}x{s2['h']}, top-left kept")
            wait_js(pb, "id => { const n = VT.app.model.doc.nodes[id]; return n && n.w === 400 && n.h === 300; }", svg["id"])
            check(True, "Bob sees 400 x 300")
            fa = face(pa, svg["id"])
            check(fa["img"] and fa["img"]["same"] and fa["img"]["loaded"], "the same <image> element, still loaded (not recreated while dragging)")
            check(fits(fa["img"], fa["box"]) and abs(fa["img"]["w"] - (400 - 12)) < 1.5 and abs(fa["img"]["h"] - (300 - 4 - 36 - 4)) < 1.5,
                  f"the picture area fills the new box (inside it): img {fa['img']} box {fa['box']}")
            fb = face(pb, svg["id"])
            check(fb["img"] and fits(fb["img"], fb["box"]) and abs(fb["box"]["w"] - 400) < 1.5, f"Bob: the card is drawn 400 wide and its picture fits: {fb['box']}")
            check(fa["nameIn"], "the name line is inside the box")
            check(pa.evaluate("() => VT.app.history.um.undoStack.length") == d0 + 1, "one drag = one undo step")
            shot(pa, "02_svg_400x300")

            step("2b. Ctrl+Z restores 220 x 170 in one step (for Bob too); Ctrl+Y gives 400 x 300 back")
            pa.keyboard.press("Control+z")
            wait_js(pa, "id => { const n = VT.app.model.doc.nodes[id]; return n && n.w === 220 && n.h === 170; }", svg["id"])
            wait_js(pb, "id => { const n = VT.app.model.doc.nodes[id]; return n && n.w === 220 && n.h === 170; }", svg["id"])
            check(node_of(pa, "pic.svg") is not None and node_of(pa, "deck.docx") is not None, "one Ctrl+Z: the size, not the dropped files")
            pa.keyboard.press("Control+y")
            wait_js(pa, "id => { const n = VT.app.model.doc.nodes[id]; return n && n.w === 400 && n.h === 300; }", svg["id"])
            check(True, "Ctrl+Y: 400 x 300 again")

            # ------------------------------------------------------------ 3. the docx card (wide and low: the picture keeps its ratio)
            step("3. docx card: drag +260 / -40 -> 480 x 130; the Office thumbnail fits inside keeping its ratio")
            select(pa, doc["id"])
            probe_img(pa, doc["id"])
            drag_corner(pa, doc["id"], 260, -40)
            d2 = node_of(pa, "deck.docx")
            check(d2["w"] == 480 and d2["h"] == 130, f"Alice: 220x170 -> {d2['w']}x{d2['h']}")
            wait_js(pb, "id => { const n = VT.app.model.doc.nodes[id]; return n && n.w === 480 && n.h === 130; }", doc["id"])
            fa = face(pa, doc["id"])
            check(fa["card"] and fa["img"] and fa["img"]["same"] and fits(fa["img"], fa["box"]), f"still a card, same <image>, inside the box: {fa['img']}")
            ratio = pa.evaluate("""id => { const im = document.querySelector(`.node[data-node-id="${id}"] .att-thumb-img`);
                                           return im.getAttribute('preserveAspectRatio'); }""", doc["id"])
            check(ratio == "xMidYMid meet", f"the thumbnail is fitted with its ratio kept ({ratio})")
            check(fa["nameIn"], "the name line is inside the box")
            pb.mouse.move(5, 5)
            shot(pb, "03_bob_sees_docx_480x130")

            step("3b. text card (first lines): drag +180 / +130 -> 400 x 300; the lines are drawn bigger and stay inside the box")
            txt = node_of(pa, "notes.txt")
            wait_js(pa, "id => document.querySelector(`.node[data-node-id=\"${id}\"] .att-thumb-line`) !== null", txt["id"])

            def line_h(nid):
                return pa.evaluate("""id => { const g = document.querySelector(`.node[data-node-id="${id}"]`), t = g.querySelector('.att-thumb-line').getBoundingClientRect(),
                                               a = g.querySelector('.att-thumb-text').getBoundingClientRect(), b = g.querySelector('.box').getBoundingClientRect();
                                               return {h: t.height, inside: a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height}; }""", nid)
            h0 = line_h(txt["id"])
            select(pa, txt["id"])
            drag_corner(pa, txt["id"], 180, 130)
            t2 = node_of(pa, "notes.txt")
            check((t2["w"], t2["h"]) == (400, 300), f"text card 220x170 -> {t2['w']}x{t2['h']}")
            h1 = line_h(txt["id"])
            check(h1["h"] > h0["h"] * 1.4 and h1["inside"], f"the first lines grow with the card ({h0['h']:.1f} -> {h1['h']:.1f} px) and their area stays inside it")
            check(face(pa, txt["id"])["nameIn"], "the name line is inside the box")
            pa.mouse.click(1300, 860)
            pa.mouse.move(1300, 860)
            shot(pa, "03b_text_400x300")
            pa.keyboard.press("Control+z")
            wait_js(pa, "id => { const n = VT.app.model.doc.nodes[id]; return n && n.w === 220 && n.h === 170; }", txt["id"])
            b = box(pa, txt["id"])
            rclick(pa, b["cx"], b["cy"])
            check(pa.locator('.ctx-item[data-key="file-size-reset"]').count() == 0, "an untouched card (default size) offers no 「元の大きさに戻す」")
            pa.keyboard.press("Escape")
            select(pa, txt["id"])
            pa.keyboard.press("Delete")   # (the rest of the test works on the three other files)
            wait_js(pa, "() => !Object.values(VT.app.model.doc.contents).some(c => c.name === 'notes.txt') || !Object.values(VT.app.model.doc.nodes).some(n => (VT.app.model.doc.contents[n.contentId] || {}).name === 'notes.txt')")

            # ------------------------------------------------------------ 4. the generic file: row -> card, and the minimum
            step("4. generic file row (52 tall): drag +100 / +120 -> a card with the big icon; then far inward -> stops at 120 x 44, a row")
            select(pa, gen["id"])
            drag_corner(pa, gen["id"], 100, 120)
            g2 = node_of(pa, "data.bin")
            check(g2["w"] == gen["w"] + 100 and g2["h"] == 172, f"row {gen['w']}x52 -> {g2['w']}x{g2['h']}")
            fa = face(pa, gen["id"])
            check(fa["card"] and fa["nameIn"], f"taller than 90 = a card (big icon + name): {fa}")
            wait_js(pb, "([id, w]) => { const n = VT.app.model.doc.nodes[id]; return n && n.w === w && n.h === 172; }", [gen["id"], g2["w"]])
            shot(pa, "04_generic_card")
            drag_corner(pa, gen["id"], -600, -600)
            g3 = node_of(pa, "data.bin")
            check(g3["w"] == 120 and g3["h"] == 44 and g3["x"] == gen["x"] and g3["y"] == gen["y"], f"minimum 120 x 44 (top-left kept): {g3}")
            fa = face(pa, gen["id"])
            check(not fa["card"] and fa["nameIn"] and fa["name"], f"a low node is the one-line row; its name is inside: {fa['name']!r}")
            shot(pa, "05_generic_min")

            step("4b. right-click 「元の大きさに戻す」 -> the size of a new node of the file (row); one Ctrl+Z back to 120 x 44")
            b = box(pa, gen["id"])
            rclick(pa, b["cx"], b["cy"])
            choose(pa, "file-size-reset")
            wait_js(pa, "([id, w]) => { const n = VT.app.model.doc.nodes[id]; return n && n.w === w && n.h === 52; }", [gen["id"], gen["w"]])
            wait_js(pb, "([id, w]) => { const n = VT.app.model.doc.nodes[id]; return n && n.w === w && n.h === 52; }", [gen["id"], gen["w"]])
            check(True, f"back to {gen['w']} x 52 (Bob too)")
            pa.keyboard.press("Control+z")
            wait_js(pa, "id => { const n = VT.app.model.doc.nodes[id]; return n && n.w === 120 && n.h === 44; }", gen["id"])
            check(True, "Ctrl+Z: 120 x 44 again")
            b = box(pa, svg["id"])
            rclick(pa, b["cx"], b["cy"])
            check(pa.locator('.ctx-item[data-key="file-size-reset"]').count() == 1, "the resized svg card offers it too")
            pa.keyboard.press("Escape")
            pa.mouse.click(1300, 860)
            pa.mouse.move(1300, 860)
            shot(pa, "06_all_resized")

            # ------------------------------------------------------------ 5. save -> open
            step("5. 保存（JSON） -> ファイルから開く on a new sheet: the three sizes come back")
            want = {nm: (node_of(pa, nm)["w"], node_of(pa, nm)["h"]) for nm in ("data.bin", "pic.svg", "deck.docx")}
            check(want == {"data.bin": (120, 44), "pic.svg": (400, 300), "deck.docx": (480, 130)}, f"sizes before saving: {want}")
            f1 = work / "all.vthink.json"
            _, data, _ = save_via_menu(pa, f1)
            saved = {next(c["name"] for c in data["contents"] if c["id"] == n["contentId"]): (n["w"], n["h"]) for n in data["nodes"]}
            check(saved == want, f"the file holds the sizes: {saved}")
            join(pa, host.sheet_url(SHEET + "-open"), "Alice")
            pick(pa, "file-open", f1)
            wait_js(pa, "() => Object.keys(VT.app.model.doc.nodes).length === 3")
            got = {nm: (node_of(pa, nm)["w"], node_of(pa, nm)["h"]) for nm in want}
            check(got == want, f"opened: {got}")
            wait_js(pa, "() => Array.from(document.querySelectorAll('.att-thumb-img')).filter(i => i.dataset.loaded === '1').length === 2", timeout=30000)
            fo = face(pa, node_of(pa, "deck.docx")["id"])
            check(fo["img"] and fits(fo["img"], fo["box"]) and abs(fo["box"]["w"] / fo["box"]["h"] - 480 / 130) < 0.05,
                  f"the opened docx card is drawn 480 x 130 (screen {fo['box']}, the view may be zoomed) with its thumbnail inside")
            pa.mouse.move(1300, 860)
            shot(pa, "07_opened")

            # ------------------------------------------------------------ 6. selection save -> import
            step("6. select the svg card, 選択部分を名前を付けて保存 -> 取り込む on another sheet: 400 x 300")
            sid = node_of(pa, "pic.svg")["id"]
            b = box(pa, sid)
            pa.mouse.click(b["cx"], b["y"] + 8)
            wait_js(pa, "id => VT.app.sel.nodeIds().length === 1 && VT.app.sel.nodeIds()[0] === id", sid)
            file_menu(pa, "file-savepart").click()
            pa.wait_for_selector("#dlg-save-part", state="visible")
            pa.locator("#dlg-save-part input[data-mode=json]").check()   # (the host's default is 「VThink のシートとして保存」)
            pa.locator("#dlg-save-part input[data-field=name]").fill("svg-part")
            with pa.expect_download(timeout=60000) as d:
                pa.keyboard.press("Enter")
            f2 = work / "svg-part.vthink.json"
            d.value.save_as(str(f2))
            part = json.loads(f2.read_text(encoding="utf-8"))
            check(len(part["nodes"]) == 1 and (part["nodes"][0]["w"], part["nodes"][0]["h"]) == (400, 300), f"the part holds the svg at 400 x 300: {[(n['w'], n['h']) for n in part['nodes']]}")
            join(pa, host.sheet_url(SHEET + "-part"), "Alice")
            pick(pa, "file-import", f2)
            wait_js(pa, "() => Object.keys(VT.app.model.doc.nodes).length === 1")
            check((node_of(pa, "pic.svg")["w"], node_of(pa, "pic.svg")["h"]) == (400, 300), "imported at 400 x 300")

            # ------------------------------------------------------------ 7. copy -> paste
            step("7. back on the first sheet: copy the docx card (Ctrl+C), paste (Ctrl+V) -> a copy at 480 x 130")
            join(pa, host.sheet_url(SHEET), "Alice")
            did = node_of(pa, "deck.docx")["id"]
            b = box(pa, did)
            pa.mouse.click(b["cx"], b["y"] + 8)
            wait_js(pa, "id => VT.app.sel.nodeIds().length === 1 && VT.app.sel.nodeIds()[0] === id", did)
            pa.keyboard.press("Control+c")
            pa.mouse.move(300, 600, steps=4)
            pa.keyboard.press("Control+v")
            wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).filter(n => (VT.app.model.doc.contents[n.contentId] || {}).name === 'deck.docx').length === 2")
            copies = nodes_named(pa, "deck.docx")
            check(all((n["w"], n["h"]) == (480, 130) for n in copies), f"original and copy are 480 x 130: {copies}")
            wait_js(pb, "() => Object.values(VT.app.model.doc.nodes).filter(n => (VT.app.model.doc.contents[n.contentId] || {}).name === 'deck.docx' && n.w === 480 && n.h === 130).length === 2")
            check(True, "Bob sees the pasted copy at 480 x 130")
            pa.mouse.move(1300, 860)
            shot(pa, "08_pasted")

            check(not errors, f"no page errors: {errors[:5]}")
            print("\nALL CHECKS PASSED")
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except AssertionError as e:
        print("\nFAILED:", e)
        sys.exit(1)
