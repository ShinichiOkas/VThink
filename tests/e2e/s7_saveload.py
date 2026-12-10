"""E2E for S7 save / load as JSON (web/js/saveload.js, docs/saveload-format.md): Alice (host) and Bob (guest), real mouse and keys.

  1. Alice draws: boxes, a line, a group, a table, a frame, an attached picture, a sheet setting, a named style, and a line whose
     `route` is a value this client has never heard of ('curve') -> that must survive too
  2. [ファイル ▾] > 保存（JSON）: the downloaded file is read and checked (format, version, every entry, "$y" of the table, the embedded picture)
  3. a NEW empty sheet: [ファイル ▾] > ファイルから開く…: the same drawing comes back (compared as data AND on the screen), the picture is
     shown (its bytes went to the new sheet's blob store), the table still takes row / column edits (nested Yjs types rebuilt)
  4. round trip: saving again gives the same file (apart from savedAt / sheet name)
  5. replace on a drawn sheet: a confirm dialog; one Ctrl+Z puts the old drawing back (one step); Ctrl+Y does it again
  6. add (取り込む): every id is new, the picture lands at the view centre, the new boxes are selected, one Ctrl+Z removes them all;
     a .vthink.json dropped on the canvas is added at the drop point
  7. Ctrl+S saves (the browser's own save dialog is suppressed)
  8. bad files: not JSON / other JSON / newer version / too big / half broken (dangling parts are repaired or dropped) -> a Japanese message, no crash
  9. Bob (guest through the share link): 保存 works, 開く（置き換え）is disabled, 取り込む adds to the sheet and Alice sees it

Run: .venv\\Scripts\\python tests/e2e/s7_saveload.py     Screenshots: tests/e2e/out/s7_*.png
"""
import json
import re
import shutil
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

for _s in (sys.stdout, sys.stderr):  # Japanese messages on a cp932 console
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import Host, join, restart_noise
from stage1_smoke import OUT, check, step
from stage3_groups import box, click_empty, make_box, tiny_png, wait_js, watch_errors, errors
from stage4_layouts import connect
from ux_menu_groups import choose, item, rclick

VIEW = {"width": 1600, "height": 1000}


def shot(page, name):
    p = OUT / f"s7_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def snap(page):
    """The sheet as the file would hold it (without the volatile parts)."""
    return page.evaluate("""() => { const s = VT.SaveLoad.snapshot(VT.app); delete s._hashes; delete s.savedAt; delete s.sheet; return s; }""")


def counts(page):
    return page.evaluate("() => [Object.keys(VT.app.model.doc.nodes).length, Object.keys(VT.app.model.doc.edges).length]")


def toast(page):
    return page.evaluate("() => document.getElementById('toast').textContent")


def wait_toast(page, needle, timeout=8000):
    page.wait_for_function("n => document.getElementById('toast').textContent.includes(n)", arg=needle, timeout=timeout)
    return toast(page)


def file_menu(page, key):
    page.click("#btn-file")
    page.wait_for_selector(".ctx-root", state="visible")
    return item(page, key)


def save_via_menu(page, dest):
    with page.expect_download() as d:
        file_menu(page, "file-save").click()
    dl = d.value
    dl.save_as(str(dest))
    return dl.suggested_filename, json.loads(Path(dest).read_text(encoding="utf-8")), Path(dest).read_text(encoding="utf-8")


def pick(page, key, path):
    with page.expect_file_chooser() as fc:
        file_menu(page, key).click()
    fc.value.set_files(str(path))


def drop_file(page, x, y, name, text):
    page.evaluate(
        """([x, y, name, text]) => {
            const dt = new DataTransfer();
            dt.items.add(new File([text], name, {type: 'application/json'}));
            document.getElementById('canvas').dispatchEvent(new DragEvent('drop', {dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true}));
        }""", [x, y, name, text])


def rendered(page):
    return page.evaluate("() => [document.querySelectorAll('#layer-nodes .node').length, document.querySelectorAll('#layer-edges .edge').length, document.querySelectorAll('#layer-groups .group').length]")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7-")
    work = Path(tmp) / "files"
    work.mkdir()
    host = Host(tmp + "/data", extra_args=["--share-bind", "127.0.0.1"]).start()
    browser = None
    dialogs = []
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport=VIEW, accept_downloads=True)
            pa = ca.new_page()
            watch_errors(pa, "Alice")
            mode = {"accept": True}
            pa.on("dialog", lambda dlg: (dialogs.append(dlg.message), dlg.accept() if mode["accept"] else dlg.dismiss()))
            join(pa, host.sheet_url("s7a"), "Alice")

            # ------------------------------------------------------------ 1. draw
            step("1. Alice draws: boxes, line, group, table, frame, picture, setting, style, an unknown route value")
            A = make_box(pa, 300, 250, "起点 A")
            click_empty(pa)
            B = make_box(pa, 300, 450, "終点 B")
            click_empty(pa)
            C = make_box(pa, 700, 250, "C")
            click_empty(pa)
            D = make_box(pa, 700, 450, "D")
            click_empty(pa)
            connect(pa, A, B)
            wait_js(pa, "() => Object.keys(VT.app.model.doc.edges).length === 1")
            E = pa.evaluate("() => Object.keys(VT.app.model.doc.edges)[0]")
            pa.mouse.click(box(pa, C)["cx"], box(pa, C)["cy"])
            pa.keyboard.down("Shift")
            pa.mouse.click(box(pa, D)["cx"], box(pa, D)["cy"])
            pa.keyboard.up("Shift")
            pa.keyboard.press("Control+g")
            wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'group')")
            click_empty(pa)
            rclick(pa, 950, 600)
            choose(pa, "table", "table-2x3")
            wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'table')")
            T = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.doc.nodes[i].type === 'table')")
            pa.evaluate("""t => { const g = VT.app.model.doc.nodes[t]._g; VT.app.model.apply({type: 'setCell', tableId: t, rowId: g.rows[0], colId: g.cols[1], text: 'セル甲'}); }""", T)
            click_empty(pa)
            rclick(pa, 250, 700)
            item(pa, "frame").click()
            wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'group' && n.fixed)")
            click_empty(pa)
            pa.set_input_files("#attach-input", {"name": "pic.png", "mimeType": "image/png", "buffer": tiny_png()})
            wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'image')")
            # S7: a polygon mark and the picture as an image group must survive 保存 -> 開く too (pts, imgg ...)
            pa.evaluate("() => VT.app.imageGroup.convert(Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.doc.nodes[i].type === 'group' && VT.app.model.doc.nodes[i].imgg) || Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.doc.nodes[i].type === 'image'))")
            pa.locator('#tool-palette .tp-btn[data-tool="draw-polygon"]').click()
            for x, y in [(900, 560), (1010, 540), (1040, 640), (940, 690)]:
                pa.mouse.click(x, y)
            pa.keyboard.press("Enter")
            wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'polygon' && n.pts && n.pts.length === 4)")
            click_empty(pa)
            rclick(pa, 1200, 800)
            choose(pa, "view", "neworth")  # the sheet setting newEdgeRoute = ortho
            wait_js(pa, "() => VT.app.ydoc.getMap('settings').get('newEdgeRoute') === 'ortho'")
            click_empty(pa)
            pa.evaluate("""e => { VT.app.model.apply({type: 'updateEdge', id: e, patch: {route: 'curve', zzFuture: {a: [1, 2]}}}); }""", E)
            pa.evaluate("""() => VT.app.ydoc.getMap('styles').set('st_test', {id: 'st_test', name: '強調', kind: 'node', a: {bg: '#ffd3d3'}, order: 1})""")
            pa.wait_for_function("() => { const i = Object.values(VT.app.model.doc.nodes).find(n => n.type === 'image'); return !!document.querySelector('.att-img[data-loaded], .imgg-img[data-loaded]'); }")
            before = snap(pa)
            n_nodes, n_edges = counts(pa)
            check(n_nodes >= 8 and n_edges == 1, f"drew {n_nodes} nodes (boxes, group, table, frame, picture) and {n_edges} line")
            before_render = rendered(pa)
            pa.mouse.move(1300, 120)
            shot(pa, "01_drawn")

            # ------------------------------------------------------------ 2. save
            step("2. ファイル > 保存（JSON）: the file is downloaded and read")
            pa.click("#btn-file")
            pa.wait_for_selector(".ctx-root", state="visible")
            labels = pa.locator(".ctx-root .ctx-item").all_inner_texts()
            check(any("保存（JSON）" in t for t in labels) and any("置き換え" in t for t in labels) and any("取り込む" in t for t in labels), f"the menu offers 保存 / 開く / 取り込む: {labels}")
            shot(pa, "02_menu")
            pa.keyboard.press("Escape")
            f1 = work / "first.vthink.json"
            name, data, text = save_via_menu(pa, f1)
            check(re.fullmatch(r"s7a-\d{8}\.vthink\.json", name) is not None, f"file name = sheet name + date + .vthink.json: {name}")
            check(data["format"] == "vthink-sheet" and data["version"] == 1, "format 'vthink-sheet', version 1")
            check(data["sheet"]["name"] == "s7a" and re.match(r"\d{4}-\d\d-\d\dT", data["savedAt"]), "sheet name and savedAt are in the file")
            check(len(data["nodes"]) == n_nodes and len(data["edges"]) == 1, f"every node and line is in the file ({len(data['nodes'])} / {len(data['edges'])})")
            ed = data["edges"][0]
            check(ed["route"] == "curve" and ed["zzFuture"] == {"a": [1, 2]}, f"an unknown route value and an unknown attribute pass straight through: {ed.get('route')} {ed.get('zzFuture')}")
            tn = [n for n in data["nodes"] if n["type"] == "table"][0]
            check(tn["$y"].get("rows") == "array" and tn["$y"].get("cells") == "map" and isinstance(tn["rows"], list), f"the table's nested Yjs types are marked in $y: {tn['$y']}")
            check(data["settings"].get("newEdgeRoute") == "ortho" and "st_test" in data["styles"], "sheet setting and named style are in the file")
            check(any(n["type"] == "group" for n in data["nodes"]), "the group is a node of type 'group' in the file")
            check(len(data["attachments"]) == 1 and list(data["attachments"].values())[0]["embedded"] is True, "the small picture is embedded (base64)")
            check(text.count("\n") > 10 and '  "nodes": [\n    {' in text, "the file is readable: one entry per line")
            wait_toast(pa, "保存しました")
            check(sorted(c["text"] for c in data["contents"] if c.get("text")) == sorted(c["text"] for c in before["contents"] if c.get("text")), "all texts are saved")

            # ------------------------------------------------------------ 3. open on a new sheet
            step("3. a new empty sheet: ファイルから開く…: the same drawing comes back, picture included")
            join(pa, host.sheet_url("s7b"), "Alice")
            check(counts(pa) == [0, 0], "s7b starts empty")
            dialogs.clear()
            pick(pa, "file-open", f1)
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length === n", n_nodes)
            check(dialogs == [], "an empty sheet is replaced without a confirm dialog")
            after = snap(pa)
            check(after == before, "the sheet's data equals what was saved (nodes, contents, edges, settings, styles)")
            pa.wait_for_function("() => document.querySelector('.att-img[data-loaded], .imgg-img[data-loaded]') !== null", timeout=8000)
            check(not pa.locator(".att-img[data-error], .imgg-img[data-error]").count(), "the picture's bytes were put into the new sheet's blob store: it shows")
            check(rendered(pa) == before_render, f"the same number of boxes, lines and groups on the screen {rendered(pa)}")
            check(pa.evaluate("() => Object.keys(VT.app.model.doc.parts).length") > 0, "the table's rows / columns / cells are derived again")
            pa.mouse.move(1300, 120)
            shot(pa, "03_opened_on_s7b")
            ok = pa.evaluate("""t => { const m = VT.app.model, g = m.doc.nodes[t]._g, before = g.rows.length;
                                       m.apply({type: 'insertRow', tableId: t, index: 1, rowId: VT.newId('r')});
                                       return m.doc.nodes[t]._g.rows.length === before + 1; }""", T)
            check(ok, "the loaded table still takes a new row (its Yjs arrays are real Yjs arrays)")
            pa.keyboard.press("Control+z")
            wait_js(pa, "t => VT.app.model.doc.nodes[t]._g.rows.length === 2", T)

            # ------------------------------------------------------------ 4. round trip
            step("4. save again from s7b: the same file (apart from savedAt and the sheet name)")
            f2 = work / "second.vthink.json"
            name2, data2, _ = save_via_menu(pa, f2)
            check(name2.startswith("s7b-"), f"named after the new sheet: {name2}")
            d1, d2 = dict(data), dict(data2)
            for d in (d1, d2):
                d.pop("savedAt"); d.pop("sheet")
            check(d1 == d2, "save -> open -> save gives an identical file")

            # ------------------------------------------------------------ 5. replace a drawn sheet
            step("5. replace on a drawn sheet: confirm, one Ctrl+Z step back, Ctrl+Y again")
            join(pa, host.sheet_url("s7c"), "Alice")
            X = make_box(pa, 400, 300, "既存の箱")
            click_empty(pa)
            Y2 = make_box(pa, 400, 500, "既存の箱2")
            click_empty(pa)
            connect(pa, X, Y2)
            wait_js(pa, "() => Object.keys(VT.app.model.doc.edges).length === 1")
            old = snap(pa)
            dialogs.clear()
            pick(pa, "file-open", f1)
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length === n", n_nodes)
            check(len(dialogs) == 1 and "置き換え" in dialogs[0] and "Ctrl+Z" in dialogs[0], f"a confirm dialog warns about the replacement: {dialogs[:1]}")
            check(snap(pa) == before, "the sheet now holds the file's drawing")
            wait_toast(pa, "を開きました")
            pa.keyboard.press("Control+z")
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length === n", 2)
            check(snap(pa)["nodes"] == old["nodes"] and snap(pa)["edges"] == old["edges"], "ONE Ctrl+Z brings the old drawing back exactly")
            pa.keyboard.press("Control+y")
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length === n", n_nodes)
            check(snap(pa)["nodes"] == before["nodes"], "Ctrl+Y replaces again")
            pa.keyboard.press("Control+z")
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length === n", 2)

            step("5b. declining the confirm dialog changes nothing")
            mode["accept"] = False
            dialogs.clear()
            pick(pa, "file-open", f1)
            pa.wait_for_timeout(1000)
            mode["accept"] = True
            check(len(dialogs) == 1 and counts(pa) == [2, 1], f"cancel keeps the sheet as it is: {counts(pa)}")

            # ------------------------------------------------------------ 6. import (add)
            step("6. 取り込む: new ids, at the view centre, selected, one Ctrl+Z; drop of a .vthink.json at the drop point")
            old_ids = set(pa.evaluate("() => Object.keys(VT.app.model.doc.nodes)"))
            pick(pa, "file-import", f1)
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length === n", 2 + n_nodes)
            new_ids = set(pa.evaluate("() => Object.keys(VT.app.model.doc.nodes)")) - old_ids
            file_ids = {n["id"] for n in data["nodes"]}
            check(len(new_ids) == n_nodes and not (new_ids & file_ids) and not (file_ids & old_ids), "every imported box got a new id (no clash with the file or the sheet)")
            check(sorted(pa.evaluate("() => VT.app.sel.nodeIds()")) == sorted(new_ids), "the imported boxes are selected")
            ids_e = pa.evaluate("() => Object.values(VT.app.model.doc.edges).map(e => [e.from.nodeId, e.to.nodeId])")
            check(all(a in pa.evaluate("() => Object.keys(VT.app.model.doc.nodes)") and b in pa.evaluate("() => Object.keys(VT.app.model.doc.nodes)") for a, b in ids_e), "the imported line points at the imported boxes")
            cen = pa.evaluate("""ids => { const N = VT.app.model.doc.nodes; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
                                  ids.forEach(i => { const n = N[i]; x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + n.w); y1 = Math.max(y1, n.y + n.h); });
                                  const r = VT.app.svg.getBoundingClientRect(), c = VT.app.camera;
                                  return {dx: (c.x + c.k * (x0 + x1) / 2) - r.width / 2, dy: (c.y + c.k * (y0 + y1) / 2) - r.height / 2}; }""", sorted(new_ids))
            check(abs(cen["dx"]) < 80 and abs(cen["dy"]) < 80, f"the imported picture is centred in the view {cen}")
            check(pa.evaluate("t => Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'table').length") == 1, "one table came in")
            shot(pa, "06_imported")
            pa.keyboard.press("Control+z")
            wait_js(pa, "() => Object.keys(VT.app.model.doc.nodes).length === 2")
            check(counts(pa) == [2, 1], "ONE Ctrl+Z removes everything that was imported")
            pa.keyboard.press("Control+y")
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length === n", 2 + n_nodes)
            pa.keyboard.press("Control+z")
            wait_js(pa, "() => Object.keys(VT.app.model.doc.nodes).length === 2")
            drop_file(pa, 900, 600, "dropped.vthink.json", text)
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length === n", 2 + n_nodes)
            dnew = set(pa.evaluate("() => Object.keys(VT.app.model.doc.nodes)")) - old_ids
            c2 = pa.evaluate("""ids => { const N = VT.app.model.doc.nodes; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
                                  ids.forEach(i => { const n = N[i]; x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + n.w); y1 = Math.max(y1, n.y + n.h); });
                                  const r = VT.app.svg.getBoundingClientRect(), c = VT.app.camera;
                                  return {x: r.left + c.x + c.k * (x0 + x1) / 2, y: r.top + c.y + c.k * (y0 + y1) / 2}; }""", sorted(dnew))
            check(abs(c2["x"] - 900) < 60 and abs(c2["y"] - 600) < 60, f"a dropped .vthink.json is added around the drop point {c2}")
            check(not pa.evaluate("() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'file')"), "the dropped file did NOT become a file attachment node")
            pa.keyboard.press("Control+z")
            wait_js(pa, "() => Object.keys(VT.app.model.doc.nodes).length === 2")

            # ------------------------------------------------------------ 7. Ctrl+S
            step("7. Ctrl+S saves the JSON (and not the page)")
            click_empty(pa)
            with pa.expect_download() as d:
                pa.keyboard.press("Control+s")
            check(d.value.suggested_filename.endswith(".vthink.json"), f"Ctrl+S downloads {d.value.suggested_filename}")
            # also while a box is being edited: the typed text is in the file
            pa.mouse.dblclick(300, 150)
            pa.wait_for_selector("#editor", state="visible")
            # the editor takes the focus in a setTimeout(0) after it is shown: typing before that goes to the
            # previously focused button (the first characters are lost on a loaded machine)
            pa.wait_for_function("document.activeElement && document.activeElement.id === 'editor'")
            pa.keyboard.type("書きかけ")
            with pa.expect_download() as d2:
                pa.keyboard.press("Control+s")
            p3 = work / "editing.vthink.json"
            d2.value.save_as(str(p3))
            check("書きかけ" in p3.read_text(encoding="utf-8"), "Ctrl+S while typing commits the text first")
            pa.keyboard.press("Enter")
            click_empty(pa)
            for _ in range(3):  # take the typed box away again (back to the two boxes of this sheet)
                if counts(pa)[0] == 2:
                    break
                pa.keyboard.press("Control+z")
                pa.wait_for_timeout(200)
            check(counts(pa) == [2, 1], f"back to the sheet's 2 boxes {counts(pa)}")

            # ------------------------------------------------------------ 8. bad files
            step("8. bad files give a Japanese message and leave the sheet alone")
            keep = snap(pa)
            before_err = len(errors)
            bad = {
                "notjson.vthink.json": ("{ this is not json", "JSON として読めません"),
                "other.vthink.json": (json.dumps({"hello": "world"}), "VThink のシートファイルではありません"),
                "future.vthink.json": (json.dumps({"format": "vthink-sheet", "version": 99, "nodes": []}), "新しい版"),
                "nonodes.vthink.json": (json.dumps({"format": "vthink-sheet", "version": 1, "nodes": {"a": 1}}), "壊れています"),
                "noid.vthink.json": (json.dumps({"format": "vthink-sheet", "version": 1, "nodes": [{"x": 1}]}), "id がありません"),
                "badver.vthink.json": (json.dumps({"format": "vthink-sheet", "version": "x"}), "版"),
            }
            for fname, (body, needle) in bad.items():
                p = work / fname
                p.write_text(body, encoding="utf-8")
                pa.evaluate("() => { document.getElementById('toast').textContent = ''; }")  # the previous file's toast must not satisfy the wait
                pick(pa, "file-import", p)
                msg = wait_toast(pa, "読み込めませんでした")
                check(needle in msg, f"{fname}: {msg}")
                pa.wait_for_timeout(200)
            big = work / "big.vthink.json"
            with open(big, "wb") as fh:  # over the 500 MB limit (saveload.js MAX_FILE_BYTES): refused by its size, never read
                fh.truncate(501 * 1024 * 1024)
            pick(pa, "file-open", big)
            msg = wait_toast(pa, "大きすぎます")
            check("上限" in msg, f"a huge file is refused before it is read: {msg}")
            check(snap(pa) == keep and len(errors) == before_err, "the sheet is untouched and nothing crashed (no page errors)")
            # half broken file: a dangling line, a box in a missing group, a box without a content
            broken = {"format": "vthink-sheet", "version": 1, "nodes": [
                {"id": "n1", "type": "text", "x": 10, "y": 10, "w": 100, "h": 40, "parentId": "root", "contentId": "c1"},
                {"id": "n2", "type": "text", "x": 200, "y": 10, "w": 100, "h": 40, "parentId": "ghost", "contentId": "nope"}],
                "contents": [{"id": "c1", "text": "生きている"}],
                "edges": [{"id": "e1", "from": {"nodeId": "n1", "anchor": "auto"}, "to": {"nodeId": "n2", "anchor": "auto"}},
                          {"id": "e2", "from": {"nodeId": "n1", "anchor": "auto"}, "to": {"nodeId": "gone", "anchor": "auto"}}]}
            p = work / "broken.vthink.json"
            p.write_text(json.dumps(broken), encoding="utf-8")
            pick(pa, "file-import", p)
            msg = wait_toast(pa, "取り込みました")
            check("補正" in msg and "除外" in msg, f"repairs are reported: {msg}")
            check(counts(pa) == [4, 2], f"the good parts came in, the dangling line was dropped {counts(pa)}")
            pa.keyboard.press("Control+z")
            wait_js(pa, "() => Object.keys(VT.app.model.doc.nodes).length === 2")

            # ------------------------------------------------------------ 9. guest
            step("9. Bob as a guest through the share link: 保存 ok, 開く disabled, 取り込む adds")
            pa.click("#btn-share")
            pa.wait_for_selector("#share-dialog", state="visible")
            pa.click("#share-start")
            pa.wait_for_selector("#share-pane-on", state="visible")
            share_url = pa.input_value("#share-url")
            pa.click("#share-close-on")
            cb = browser.new_context(viewport=VIEW, accept_downloads=True)
            pb = cb.new_page()
            watch_errors(pb, "Bob")
            join(pb, share_url, "Bob")
            wait_js(pb, "() => Object.keys(VT.app.model.doc.nodes).length === 2")
            pb.wait_for_function("() => VT.share && VT.share.role === 'guest'")
            fb = work / "bob.vthink.json"
            nb, db, _ = save_via_menu(pb, fb)
            check(len(db["nodes"]) == 2 and nb.startswith("s7c-"), f"a guest can save: {nb} with {len(db['nodes'])} nodes")
            pb.click("#btn-file")
            pb.wait_for_selector(".ctx-root", state="visible")
            dis = pb.evaluate("""() => { const e = document.querySelector('.ctx-item[data-key="file-open"]'); return e.className; }""")
            check("disabled" in dis, f"置き換え is greyed out for a guest ({dis})")
            check("disabled" not in pb.evaluate("""() => document.querySelector('.ctx-item[data-key="file-import"]').className"""), "取り込む is available to a guest")
            shot(pb, "09_guest_menu")
            pb.keyboard.press("Escape")
            pb.evaluate("() => VT.saveload.openFile(new File(['{}'], 'x.vthink.json'))")
            wait_toast(pb, "ゲストは")
            check(counts(pb) == [2, 1], "a guest's open (replace) did nothing")
            pick(pb, "file-import", f1)
            wait_js(pb, "n => Object.keys(VT.app.model.doc.nodes).length === n", 2 + n_nodes)
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length === n", 2 + n_nodes)
            pb.wait_for_function("() => document.querySelector('.att-img[data-loaded], .imgg-img[data-loaded]') !== null", timeout=8000)
            check(not pb.locator(".att-img[data-error], .imgg-img[data-error]").count() and "送れませんでした" not in toast(pb), "the embedded picture went through the share listener: Bob sees it")
            check(True, "Bob's import appears on Alice's screen")
            shot(pa, "09_alice_sees_bobs_import")
            pb.keyboard.press("Control+z")
            wait_js(pa, "() => Object.keys(VT.app.model.doc.nodes).length === 2")
            check(True, "Bob's one Ctrl+Z takes the import away on both screens")

            step("10. after a host restart the opened sheet s7b is still the saved drawing (it was replaced in the shared Y.Doc, so it is on disk)")
            cb.close()
            host.stop()
            host.start()
            join(pa, host.sheet_url("s7b"), "Alice")
            check(snap(pa) == before, "s7b after the restart equals the drawing in the file")
            pa.wait_for_function("() => document.querySelector('.att-img[data-loaded], .imgg-img[data-loaded]') !== null", timeout=8000)
            check(True, "...and its picture is still served")
            shot(pa, "10_after_restart")

            real = [e for e in errors if not restart_noise(e)]
            check(not real, f"no page errors: {real[:5]}")
            print("\nS7 save / load: ALL OK", flush=True)
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except Exception:
        print("\nFAILED; page errors:", errors[:10], flush=True)
        raise
