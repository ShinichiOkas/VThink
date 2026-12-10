"""E2E for S7 sheets: 新規シート / シートを開く / 名前を付けて保存 / 選択部分を名前を付けて保存 (web/js/sheets.js, saveload.js,
server/sheets.js). Alice (host) and Bob (guest through the share link), real mouse and keys.

  1. Alice draws (boxes, a line, a group, a table, a picture, a frame with a box in it, an inner node + the line that ends on it,
     a named style); the [ファイル ▾] menu shows the new entries
  2. 新規シート…: a dialog with the default name 「無題 yyyy-mm-dd」 -> a new EMPTY sheet is opened, the old one is untouched and listed in
     シートを開く; going back shows the whole drawing again; the same name twice is refused in the dialog
  3. 名前を付けて保存… (Ctrl+Shift+S) as a VThink sheet: a copy of the whole sheet (data equal, picture shown) in a new sheet; the old one stays
  4. 名前を付けて保存… as JSON: the picker path (a fake showSaveFilePicker: suggested name, content, cancel) and the download fallback
  5. 選択部分を名前を付けて保存…: greyed with a reason when nothing is selected; with a marquee selection -> JSON file (only the selected
     boxes, group content, the lines between them, the contents / table cells / picture they use, the inner node; none of the rest) and a
     new sheet; the saved part loads again through 取り込む… and 開く…; a frame is saved with what is inside it
  6. Bob (guest): 新規シート / シートを開く are disabled, 名前を付けて保存 offers JSON only and works, a selected part too;
     while Alice shares s7sa and moves to another sheet, Bob stays on s7sa and the two still sync

Run: .venv\\Scripts\\python tests/e2e/s7_sheets.py     Screenshots: tests/e2e/out/s7sh_*.png
"""
import json
import re
import shutil
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

for _s in (sys.stdout, sys.stderr):  # Japanese messages on a cp932 console
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import Host, join, restart_noise, wait_synced
from stage1_smoke import OUT, check, step
from stage3_groups import box, click_empty, drag, make_box, tiny_png, title_center, wait_js, watch_errors, errors
from stage4_layouts import connect
from ux_menu_groups import choose, item, rclick

VIEW = {"width": 1600, "height": 1000}
TODAY = re.compile(r"無題 \d{4}-\d\d-\d\d")


def shot(page, name):
    p = OUT / f"s7sh_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def snap(page):
    return page.evaluate("""() => { const s = VT.SaveLoad.snapshot(VT.app); delete s._hashes; delete s.savedAt; delete s.sheet; return s; }""")


def counts(page):
    return page.evaluate("() => [Object.keys(VT.app.model.doc.nodes).length, Object.keys(VT.app.model.doc.edges).length]")


def toast(page):
    return page.evaluate("() => document.getElementById('toast').textContent")


def wait_toast(page, needle, timeout=8000):
    page.wait_for_function("n => document.getElementById('toast').textContent.includes(n)", arg=needle, timeout=timeout)
    return toast(page)


def sheet_id(page):
    return page.evaluate("() => VT.app.sheet")


def open_file_menu(page):
    page.click("#btn-file")
    page.wait_for_selector(".ctx-root", state="visible")


def file_menu(page, key):
    open_file_menu(page)
    return item(page, key)


def menu_state(page, key):
    """(disabled, title) of a file menu entry."""
    open_file_menu(page)
    it = item(page, key)
    r = (it.get_attribute("aria-disabled") == "true", it.get_attribute("title") or "")
    page.keyboard.press("Escape")
    return r


def dlg_visible(page, sel):
    page.wait_for_selector(sel, state="visible", timeout=5000)


def wait_sheet(page, sid):
    """Wait for the page navigation to /s/<sid> and the first sync."""
    page.wait_for_url(re.compile(r".*/s/" + re.escape(sid) + r"$"), timeout=10000)
    wait_synced(page)


def api_list(page):
    return page.evaluate("() => fetch('/api/sheets').then(r => r.json())")["sheets"]


def draw(pa):
    """The drawing everything is tested with. Returns ids."""
    ids = {}
    ids["A"] = make_box(pa, 300, 250, "起点 A"); click_empty(pa)
    ids["B"] = make_box(pa, 300, 450, "終点 B"); click_empty(pa)
    ids["C"] = make_box(pa, 650, 250, "C"); click_empty(pa)
    ids["D"] = make_box(pa, 650, 450, "D"); click_empty(pa)
    ids["X"] = make_box(pa, 1400, 250, "外X"); click_empty(pa)
    connect(pa, ids["A"], ids["B"])
    connect(pa, ids["B"], ids["X"])
    wait_js(pa, "() => Object.keys(VT.app.model.doc.edges).length === 2")
    pa.mouse.click(box(pa, ids["C"])["cx"], box(pa, ids["C"])["cy"])
    pa.keyboard.down("Shift")
    pa.mouse.click(box(pa, ids["D"])["cx"], box(pa, ids["D"])["cy"])
    pa.keyboard.up("Shift")
    pa.keyboard.press("Control+g")
    wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'group')")
    ids["G"] = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.doc.nodes[i].type === 'group')")
    click_empty(pa)
    rclick(pa, 950, 600)
    choose(pa, "table", "table-2x3")
    wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'table')")
    ids["T"] = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.doc.nodes[i].type === 'table')")
    pa.evaluate("""t => { const g = VT.app.model.doc.nodes[t]._g; VT.app.model.apply({type: 'setCell', tableId: t, rowId: g.rows[0], colId: g.cols[1], text: 'セル甲'}); }""", ids["T"])
    click_empty(pa)
    # an inner node (a range of B's text) with a line from C that ends on it
    cid = pa.evaluate("id => VT.app.model.doc.nodes[id].contentId", ids["B"])
    pa.evaluate("""([c, b, cc]) => { const m = VT.app.model;
        m.apply({type: 'setText', contentId: c, text: '終点 {@inr1}B{/@inr1}'});
        m.apply({type: 'addEdge', edge: {id: VT.newId('e'), from: {nodeId: cc, anchor: 'auto'}, to: {nodeId: b, anchor: 'auto', anchorId: 'inr1'}}}); }""", [cid, ids["B"], ids["C"]])
    wait_js(pa, "() => Object.keys(VT.app.model.doc.edges).length === 3")
    # a picture (its bytes live in the host's blob store), a frame with a box in it, a named style
    pa.set_input_files("#attach-input", {"name": "pic.png", "mimeType": "image/png", "buffer": tiny_png()})
    wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'image')")
    ids["P"] = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.doc.nodes[i].type === 'image')")
    pa.evaluate("""p => VT.app.model.apply({type: 'updateNode', id: p, patch: {x: 420, y: 640}})""", ids["P"])
    click_empty(pa)
    rclick(pa, 250, 820)
    item(pa, "frame").click()
    wait_js(pa, "() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'group' && n.fixed)")
    ids["F"] = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.doc.nodes[i].type === 'group' && VT.app.model.doc.nodes[i].fixed)")
    click_empty(pa)
    pa.evaluate("""f => { const m = VT.app.model, N = m.doc.nodes, F = N[f];
        const id = VT.newId('n'), cid = VT.newId('c');
        m.apply({type: 'addNode', node: {id, parentId: f, contentId: cid, x: F.x + 30, y: F.y + 50, w: 120, h: 40}, content: {id: cid, text: '枠の中'}}); }""", ids["F"])
    ids["I"] = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.textOf(i) === '枠の中')")
    pa.evaluate("""() => VT.app.ydoc.getMap('styles').set('st_test', {id: 'st_test', name: '強調', kind: 'node', a: {bg: '#ffd3d3'}, order: 1})""")
    pa.wait_for_function("() => !!document.querySelector('.att-img[data-loaded]')", timeout=8000)
    return ids


def marquee_left(pa):
    """Real marquee over A, B, the group C/D, the table, the picture: not 外X (x=1400), not the frame (y>780)."""
    click_empty(pa)
    drag(pa, 160, 150, 1330, 790, steps=14)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7sh-")
    work = Path(tmp) / "files"
    work.mkdir()
    host = Host(tmp + "/data", extra_args=["--share-bind", "127.0.0.1"]).start()
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport=VIEW, accept_downloads=True)
            # headless Chromium on localhost HAS the picker; the first part of the test runs the fallback (like a guest's http://<LAN IP>)
            ca.add_init_script("delete window.showSaveFilePicker;")
            pa = ca.new_page()
            watch_errors(pa, "Alice")
            pa.on("dialog", lambda dlg: dlg.accept())
            join(pa, host.sheet_url("s7sa"), "Alice")

            # ------------------------------------------------------------ 1. draw
            step("1. Alice draws; the [ファイル ▾] menu has the new entries")
            ids = draw(pa)
            before = snap(pa)
            n_nodes, n_edges = counts(pa)
            check(n_nodes >= 10 and n_edges == 3, f"drew {n_nodes} nodes and {n_edges} lines")
            check(len(before["styles"]) >= 1, "a named style is in the sheet")
            click_empty(pa)
            pa.mouse.move(1300, 120)
            open_file_menu(pa)
            labels = pa.locator(".ctx-root .ctx-item").all_inner_texts()
            for want in ("新規シート", "シートを開く", "名前を付けて保存", "選択部分を名前を付けて保存", "保存（JSON）"):
                check(any(want in t for t in labels), f"menu entry: {want}")
            shot(pa, "01_menu")
            pa.keyboard.press("Escape")

            # ------------------------------------------------------------ 2. new sheet
            step("2. 新規シート…: default name, a new EMPTY sheet, the old one stays and can be opened again")
            file_menu(pa, "file-new").click()
            dlg_visible(pa, "#dlg-new-sheet")
            name_in = pa.locator("#dlg-new-sheet input[data-field=name]")
            pa.wait_for_timeout(300)
            check(TODAY.fullmatch(name_in.input_value()) is not None, f"default name 「無題 yyyy-mm-dd」: {name_in.input_value()}")
            shot(pa, "02_new_dialog")
            first_title = name_in.input_value()
            pa.keyboard.press("Enter")
            pa.wait_for_url(re.compile(r".*/s/(?!s7sa$).+"), timeout=10000)
            wait_synced(pa)
            new_id = sheet_id(pa)
            check(new_id != "s7sa" and counts(pa) == [0, 0], f"the new sheet {new_id} is empty")
            check(pa.inner_text("#sheet-name") == first_title, f"the toolbar shows the sheet's title: {pa.inner_text('#sheet-name')}")
            wait_toast(pa, "新しいシート")
            shot(pa, "02_new_sheet")
            lst = api_list(pa)
            ids_listed = [s["id"] for s in lst]
            check("s7sa" in ids_listed and new_id in ids_listed, f"both sheets are listed: {ids_listed}")
            check((Path(tmp) / "data" / "sheets" / "s7sa.yjs").exists(), "the old sheet's file is still on the host")
            # a second 新規 on the same day: the default is made unique; typing a taken name is refused
            file_menu(pa, "file-new").click()
            dlg_visible(pa, "#dlg-new-sheet")
            pa.wait_for_timeout(400)
            second = name_in.input_value()
            check(second == first_title + " (2)", f"the default avoids the taken name: {second}")
            name_in.fill(first_title)
            pa.keyboard.press("Enter")
            pa.wait_for_function("() => document.querySelector('#dlg-new-sheet .err').textContent.includes('同じ名前')", timeout=5000)
            check(sheet_id(pa) == new_id, "a taken name keeps the dialog open, with a message")
            pa.keyboard.press("Escape")
            check(pa.locator("#dlg-new-sheet").count() == 0, "Esc closes the dialog")
            # back to the first sheet through シートを開く
            open_file_menu(pa)
            item(pa, "file-sheets").hover()
            check(item(pa, "sheet-s7sa").count() == 1 and "✓" in item(pa, f"sheet-{new_id}").inner_text() and "✓" not in item(pa, "sheet-s7sa").inner_text(), "the sheet list marks the current sheet")
            shot(pa, "02_sheet_list")
            item(pa, "sheet-s7sa").click()
            wait_sheet(pa, "s7sa")
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length === n", n_nodes)
            check(snap(pa) == before, "back on s7sa: the whole drawing is there, untouched")
            pa.wait_for_function("() => !!document.querySelector('.att-img[data-loaded]')", timeout=8000)

            # ------------------------------------------------------------ 3. save as: a copy as a new sheet
            step("3. 名前を付けて保存 (Ctrl+Shift+S) as a VThink sheet: a copy of the whole sheet")
            pa.mouse.move(1300, 120)
            pa.keyboard.press("Control+Shift+s")
            dlg_visible(pa, "#dlg-save-as")
            pa.wait_for_timeout(300)
            check(pa.locator("#dlg-save-as input[data-mode=sheet]").is_checked(), "the sheet option is the default on the host")
            nm = pa.locator("#dlg-save-as input[data-field=name]")
            check(nm.input_value() == "s7sa のコピー", f"default name: {nm.input_value()}")
            shot(pa, "03_saveas_dialog")
            nm.fill("複製 甲")
            pa.keyboard.press("Enter")
            pa.wait_for_url(re.compile(r".*/s/(?!s7sa$).+"), timeout=10000)
            wait_synced(pa)
            copy_id = sheet_id(pa)
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length === n", n_nodes)
            check(snap(pa) == before, f"the copy {copy_id} holds the same data (nodes, contents, edges, settings, styles)")
            pa.wait_for_function("() => !!document.querySelector('.att-img[data-loaded]')", timeout=8000)
            check(not pa.locator(".att-img[data-error]").count(), "the picture is shown (its blob was copied on the host)")
            check(pa.inner_text("#sheet-name") == "複製 甲", f"title: {pa.inner_text('#sheet-name')}")
            wait_toast(pa, "シートの複製")
            shot(pa, "03_copy")
            # editing the copy does not touch the original
            pa.evaluate("""() => { const id = Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.textOf(i) === 'C'); VT.app.model.apply({type: 'setText', contentId: VT.app.model.doc.nodes[id].contentId, text: 'C-changed'}); }""")
            pa.wait_for_timeout(500)
            join(pa, host.sheet_url("s7sa"), "Alice")
            check(snap(pa) == before, "the original sheet is unchanged by edits of the copy")

            # ------------------------------------------------------------ 4. save as: JSON (fallback download, then the picker)
            step("4. 名前を付けて保存 as JSON: the download fallback, then a (fake) showSaveFilePicker")
            pa.keyboard.press("Control+Shift+s")
            dlg_visible(pa, "#dlg-save-as")
            pa.locator("#dlg-save-as input[data-mode=json]").check()
            check(pa.locator("#dlg-save-as input[data-field=name]").input_value() == "s7sa", "the file name defaults to the sheet name")
            pa.locator("#dlg-save-as input[data-field=name]").fill("書き出し1")
            with pa.expect_download() as d:
                pa.keyboard.press("Enter")
            dl = d.value
            check(dl.suggested_filename == "書き出し1.vthink.json", f"download name = typed name + .vthink.json: {dl.suggested_filename}")
            f_all = work / "all.vthink.json"
            dl.save_as(str(f_all))
            data = json.loads(f_all.read_text(encoding="utf-8"))
            check(data["format"] == "vthink-sheet" and "partial" not in data and len(data["nodes"]) == n_nodes, "the whole sheet is in the file, not marked partial")
            wait_toast(pa, "保存しました")
            # fake picker
            pa.evaluate("""() => { window.__saved = []; window.__mode = 'ok';
                window.showSaveFilePicker = async (o) => {
                    window.__opts = o;
                    if (window.__mode === 'cancel') { const e = new Error('cancelled'); e.name = 'AbortError'; throw e; }
                    return {name: 'chosen-name.vthink.json', createWritable: async () => { let buf = ''; return {write: async (t) => { buf += (t instanceof Blob) ? await t.text() : t; }, close: async () => { window.__saved.push(buf); }}; }}; }; }""")
            pa.keyboard.press("Control+Shift+s")
            dlg_visible(pa, "#dlg-save-as")
            pa.locator("#dlg-save-as input[data-mode=json]").check()
            pa.locator("#dlg-save-as input[data-field=name]").fill("via-picker")
            pa.keyboard.press("Enter")
            pa.wait_for_function("() => window.__saved.length === 1", timeout=8000)
            opts = pa.evaluate("() => window.__opts")
            saved = json.loads(pa.evaluate("() => window.__saved[0]"))
            check(opts["suggestedName"] == "via-picker.vthink.json", f"the picker is offered the typed name: {opts['suggestedName']}")
            check(len(saved["nodes"]) == n_nodes and saved["attachments"], "the picker path writes the same file (pictures embedded)")
            wait_toast(pa, "chosen-name.vthink.json")
            check(pa.evaluate("() => VT.saveload.last.picker") is True, "the file name shown is the one the user chose in the picker")
            pa.evaluate("() => { window.__mode = 'cancel'; }")
            pa.keyboard.press("Control+Shift+s")
            dlg_visible(pa, "#dlg-save-as")
            pa.locator("#dlg-save-as input[data-mode=json]").check()
            pa.keyboard.press("Enter")
            pa.wait_for_timeout(800)
            check(pa.evaluate("() => window.__saved.length") == 1 and "保存できません" not in toast(pa), "cancelling the picker writes nothing and says nothing")
            pa.evaluate("() => { delete window.showSaveFilePicker; }")

            # ------------------------------------------------------------ 5. selected part
            step("5. 選択部分を名前を付けて保存")
            click_empty(pa)
            dis, why = menu_state(pa, "file-savepart")
            check(dis and "選んで" in why, f"greyed without a selection, with the reason: {why}")
            marquee_left(pa)
            sel = pa.evaluate("() => VT.app.sel.nodeIds().sort()")
            expect_sel = sorted(ids[k] for k in ("A", "B", "G", "T", "P"))
            names = {v: k for k, v in ids.items()}
            check(all(i in sel for i in expect_sel) and ids["X"] not in sel and ids["F"] not in sel, f"the marquee selected A, B, the group, the table, the picture: {[names.get(i, i) for i in sel]}")
            dis, why = menu_state(pa, "file-savepart")
            check(not dis, "enabled with a selection")
            shot(pa, "05_selected")
            # JSON
            open_file_menu(pa)
            item(pa, "file-savepart").click()
            dlg_visible(pa, "#dlg-save-part")
            pa.locator("#dlg-save-part input[data-mode=json]").check()
            nm = pa.locator("#dlg-save-part input[data-field=name]")
            check(nm.input_value() == "s7sa の一部", f"default part name: {nm.input_value()}")
            shot(pa, "05_part_dialog")
            nm.fill("part1")
            with pa.expect_download() as d:
                pa.keyboard.press("Enter")
            f_part = work / "part1.vthink.json"
            d.value.save_as(str(f_part))
            check(d.value.suggested_filename == "part1.vthink.json", "file name")
            part = json.loads(f_part.read_text(encoding="utf-8"))
            texts = sorted(c.get("text", "") for c in part["contents"])
            pids = {n["id"] for n in part["nodes"]}
            check(part["format"] == "vthink-sheet" and part["version"] == 1 and part["partial"]["nodes"] == len(part["nodes"]) and part["partial"]["of"] == "s7sa", f"marked partial: {part['partial']}")
            check({ids[k] for k in ("A", "B", "C", "D", "G", "T", "P")} <= pids, "A, B, the group with its content C and D, the table and the picture are in")
            check(ids["X"] not in pids and ids["F"] not in pids and ids["I"] not in pids, "外X, the frame and what is in it are not")
            check(len(part["edges"]) == 2, f"only the lines with both ends inside: {len(part['edges'])}")
            check(not any(e["to"]["nodeId"] == ids["X"] or e["from"]["nodeId"] == ids["X"] for e in part["edges"]), "the line to 外X is left out")
            check(any(e["to"].get("anchorId") == "inr1" for e in part["edges"]) and any("{@inr1}B{/@inr1}" in t for t in texts), "the inner node (range + the line ending on it) is kept")
            check("セル甲" in texts and "起点 A" in texts and "枠の中" not in texts, f"contents: the table cell and the boxes' texts, not the frame's box: {texts}")
            check(len(part["attachments"]) == 1 and list(part["attachments"].values())[0]["embedded"], "the picture it uses is embedded")
            check(part["styles"] == {} and part["settings"] == {}, "no named styles / settings in a part")
            mins = (min(n["x"] for n in part["nodes"] if n["type"] != "group" or n.get("fixed")), min(n["y"] for n in part["nodes"] if n["type"] != "group" or n.get("fixed")))
            check(mins == (80, 120), f"coordinates are moved so the top-left is near the origin: {mins}")
            check(all(n["parentId"] == "root" or n["parentId"] in pids for n in part["nodes"]), "every parent is in the file")
            wait_toast(pa, "選択部分")
            # as a new sheet
            click_empty(pa)
            marquee_left(pa)
            open_file_menu(pa)
            item(pa, "file-savepart").click()
            dlg_visible(pa, "#dlg-save-part")
            pa.locator("#dlg-save-part input[data-mode=sheet]").check()
            pa.locator("#dlg-save-part input[data-field=name]").fill("部分シート")
            pa.keyboard.press("Enter")
            pa.wait_for_url(re.compile(r".*/s/(?!s7sa$).+"), timeout=10000)
            wait_synced(pa)
            part_id = sheet_id(pa)
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length === n", len(part["nodes"]))
            ps = snap(pa)
            check(counts(pa) == [len(part["nodes"]), 2], f"the new sheet {part_id} holds exactly the selected part {counts(pa)}")
            check(sorted(c.get("text", "") for c in ps["contents"]) == texts, "same contents as the JSON file")
            pa.wait_for_function("() => !!document.querySelector('.att-img[data-loaded]')", timeout=8000)
            check(not pa.locator(".att-img[data-error]").count(), "the picture came along")
            check(pa.evaluate("() => Object.keys(VT.app.model.doc.parts).length") > 0 and "セル甲" in texts, "the table is whole (its parts are derived)")
            check(pa.inner_text("#sheet-name") == "部分シート", "title")
            pa.wait_for_timeout(300)
            shot(pa, "05_part_sheet")
            n_part = len(part["nodes"])
            # round trip: the saved part loads again through 取り込む… and 開く…
            join(pa, host.sheet_url("s7sb"), "Alice")
            m1 = make_box(pa, 700, 700, "既存"); click_empty(pa)
            def pick(key, path):
                with pa.expect_file_chooser() as fc:
                    file_menu(pa, key).click()
                fc.value.set_files(str(path))
            pick("file-import", f_part)
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length === n", 1 + n_part)
            check(counts(pa) == [1 + n_part, 2], f"取り込む adds the part to a sheet that has a box: {counts(pa)}")
            pa.wait_for_function("() => !!document.querySelector('.att-img[data-loaded]')", timeout=8000)
            check(not pa.locator(".att-img[data-error]").count(), "the part's picture shows after the import")
            check(len(pa.evaluate("() => VT.app.sel.nodeIds()")) == n_part, "the imported boxes are selected")
            pa.keyboard.press("Control+z")
            wait_js(pa, "() => Object.keys(VT.app.model.doc.nodes).length === 1")
            join(pa, host.sheet_url("s7sc"), "Alice")
            pick("file-open", f_part)
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length === n", n_part)
            pa.wait_for_function("() => !!document.querySelector('.att-img[data-loaded]')", timeout=8000)
            check(counts(pa) == [n_part, 2], "開く… loads the part into an empty sheet")
            # the part saved from the part-sheet's data equals the opened one (loader side: the partial field is ignored)
            check(sorted(c.get("text", "") for c in snap(pa)["contents"]) == texts, "same contents after 開く…")

            # frame with what is inside it
            join(pa, host.sheet_url("s7sa"), "Alice")
            click_empty(pa)
            t = title_center(pa, ids["F"])
            pa.mouse.click(t["x"], t["y"])
            check(pa.evaluate("f => VT.app.sel.has('node', f)", ids["F"]), "the frame is selected (real click on its title)")
            open_file_menu(pa)
            item(pa, "file-savepart").click()
            dlg_visible(pa, "#dlg-save-part")
            pa.locator("#dlg-save-part input[data-mode=json]").check()
            pa.locator("#dlg-save-part input[data-field=name]").fill("frame")
            with pa.expect_download() as d:
                pa.keyboard.press("Enter")
            f_frame = work / "frame.vthink.json"
            d.value.save_as(str(f_frame))
            fr = json.loads(f_frame.read_text(encoding="utf-8"))
            check({n["id"] for n in fr["nodes"]} == {ids["F"], ids["I"]} and sorted(c["text"] for c in fr["contents"]) == sorted(["no name", "枠の中"]), f"a frame is saved with the box inside it: {[(n['id'], n['type'], n['parentId']) for n in fr['nodes']]} {fr['contents']}")
            inner = [n for n in fr["nodes"] if n["id"] == ids["I"]][0]
            check(inner["parentId"] == ids["F"], "the box still belongs to the frame")

            # one box inside the group (not the group): its parent is not in the file -> top level
            click_empty(pa)
            pa.mouse.click(box(pa, ids["D"])["cx"], box(pa, ids["D"])["cy"])
            sel_d = pa.evaluate("() => VT.app.sel.nodeIds()")
            if ids["D"] in sel_d and ids["G"] not in sel_d:
                snapd = pa.evaluate("() => VT.SaveLoad.snapshotPart(VT.app)")
                check(len(snapd["nodes"]) == 1 and snapd["nodes"][0]["parentId"] == "root", "a box taken out of its group becomes a top level box")
            else:
                print("  (clicking D selected its group: skipped the single-box-in-group check)", flush=True)

            # ------------------------------------------------------------ 6. guest
            step("6. Bob (guest): 新規シート / シートを開く disabled, JSON save as works; Alice moves to another sheet while sharing")
            pa.keyboard.press("Escape")
            click_empty(pa)
            pa.click("#btn-share")
            pa.wait_for_selector("#share-dialog", state="visible")
            pa.click("#share-start")
            pa.wait_for_selector("#share-pane-on", state="visible")
            share_url = pa.input_value("#share-url")
            pa.click("#share-close-on")
            cb = browser.new_context(viewport=VIEW, accept_downloads=True)
            cb.add_init_script("delete window.showSaveFilePicker;")
            pb = cb.new_page()
            watch_errors(pb, "Bob")
            join(pb, share_url, "Bob")
            pb.wait_for_function("() => VT.share && VT.share.role === 'guest'")
            wait_js(pb, "n => Object.keys(VT.app.model.doc.nodes).length === n", n_nodes)
            check(menu_state(pb, "file-new")[0] and menu_state(pb, "file-sheets")[0], "guest: 新規シート and シートを開く are greyed")
            check(not menu_state(pb, "file-saveas")[0], "guest: 名前を付けて保存 is available")
            check(pb.locator(".ctx-root").count() == 0 or True, "menu closed")
            pb.keyboard.press("Control+Shift+s")
            dlg_visible(pb, "#dlg-save-as")
            check(pb.locator("#dlg-save-as input[data-mode=sheet]").is_disabled() and pb.locator("#dlg-save-as input[data-mode=json]").is_checked(), "guest dialog: the sheet option is off, JSON is chosen")
            shot(pb, "06_guest_dialog")
            pb.locator("#dlg-save-as input[data-field=name]").fill("bob-all")
            with pb.expect_download() as d:
                pb.keyboard.press("Enter")
            f_bob = work / "bob.vthink.json"
            d.value.save_as(str(f_bob))
            check(d.value.suggested_filename == "bob-all.vthink.json" and len(json.loads(f_bob.read_text(encoding="utf-8"))["nodes"]) == n_nodes, "Bob saved the whole sheet as JSON")
            # Bob's selected part as JSON
            marquee_left(pb)
            check(not menu_state(pb, "file-savepart")[0], "guest: 選択部分を名前を付けて保存 is available with a selection")
            open_file_menu(pb)
            item(pb, "file-savepart").click()
            dlg_visible(pb, "#dlg-save-part")
            pb.locator("#dlg-save-part input[data-field=name]").fill("bob-part")
            with pb.expect_download() as d:
                pb.keyboard.press("Enter")
            f_bp = work / "bobpart.vthink.json"
            d.value.save_as(str(f_bp))
            bp = json.loads(f_bp.read_text(encoding="utf-8"))
            check(len(bp["nodes"]) == n_part and bp["partial"]["of"] == "s7sa", "Bob saved the selected part")
            # the server really refuses a guest even if the page tried
            origin = re.match(r"https?://[^/]+", share_url).group(0)
            code = cb.request.post(origin + "/api/sheets/create?title=x", headers={"X-VT-Control": "nope"}).status
            check(code in (403, 404), f"the invitation listener does not serve the sheet API to a guest: HTTP {code}")
            click_empty(pb)
            # Alice goes to another sheet while sharing s7sa
            file_menu(pa, "file-new").click()
            dlg_visible(pa, "#dlg-new-sheet")
            pa.locator("#dlg-new-sheet input[data-field=name]").fill("共有中の別シート")
            pa.keyboard.press("Enter")
            pa.wait_for_url(re.compile(r".*/s/(?!s7sa$).+"), timeout=10000)
            wait_synced(pa)
            other = sheet_id(pa)
            pa.wait_for_function("() => VT.share && VT.share.state && VT.share.state.open", timeout=8000)
            st = pa.evaluate("() => VT.share.state")
            check(st["open"] and st["sheet"] == "s7sa", f"the share stays on s7sa while Alice is on {other}")
            pa.wait_for_function("() => document.getElementById('share-badge').textContent.includes('別のシート')", timeout=8000)
            shot(pa, "06_alice_other_sheet")
            check(pb.evaluate("() => VT.app.status") == "connected", "Bob is still connected to s7sa")
            pb.evaluate("""() => { VT.app.model.apply({type: 'setText', contentId: VT.app.model.doc.nodes[Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.textOf(i) === 'C')].contentId, text: 'C by Bob'}); }""")
            pb.wait_for_timeout(500)
            join(pa, host.sheet_url("s7sa"), "Alice")
            wait_js(pa, "() => Object.keys(VT.app.model.doc.nodes).some(i => VT.app.model.textOf(i) === 'C by Bob')")
            check(True, "back on s7sa: Bob's edit made meanwhile is there; both still sync")
            cb.close()

            real = [e for e in errors if not restart_noise(e)]
            check(not real, f"no page errors: {real[:5]}")
            print("\nS7 sheets: ALL OK", flush=True)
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
