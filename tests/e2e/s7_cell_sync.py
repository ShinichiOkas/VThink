"""E2E: a table cell and a node joined by a line keep the same value (cellsync.js, docs/stage5-notes.md「セルとノードの同期」).

依頼 (2026-12-10): 「表のセルにノードが接続されたら、セルの値とノードの値はSyncする。両方に値がある場合はノード側を採用。
ただし"no name"は値無しとして扱うこと」

Alice (host) and Bob (guest), real mouse and keys:
  1. Alice makes a 3x3 table and types Apple / Banana into two cells.
  2. a "no name" box connected to the Apple cell takes "Apple" (no name = no value: the cell's value goes to the node).
  3. a box "Cherry" connected to the Banana cell: the cell becomes "Cherry" (both have a value: the node wins). Bob sees both.
  4. Alice edits the cell -> the node follows (Alice and Bob); Ctrl+Z undoes the cell AND the node in one step; Ctrl+Y redoes both.
  5. Alice edits the node -> the cell follows; Bob (guest) edits the cell -> Alice's node follows.
  6. the node emptied -> it goes back to "no name" and the cell is emptied (never the literal "no name" in a cell).
  6b. a second box on the same cell: the cell and the first box take its value (all on one cell stay equal).
  7. delete the line -> no more sync for that box (values stay); the other box on the cell still follows.
  7b. move a line's end from one cell onto another: the new cell takes the node's value; the old cell no longer drives it.
  8. save (JSON) -> open on a new sheet: the line still ends on the cell and the sync works there.
  9. copy the table + the box (click, Shift+click, Ctrl+C) and paste (Ctrl+V): the pasted cell and the pasted box sync with each other.
  10. the selection's part file (what 選択部分を名前を付けて保存 writes) -> ファイルを取り込む on an empty sheet: the imported copies sync.
Bob joins through the share URL (an invited guest).

Run: .venv\\Scripts\\python tests/e2e/s7_cell_sync.py     (screenshots: tests/e2e/out/s7_cellsync_*.png)
"""
import json
import shutil
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

from host import Host, join
from stage1_smoke import OUT, check, step, wait_editor
from stage3_groups import box, click_empty, make_box, node_id, wait_js, watch_errors, errors
from stage5_table import cell_id, create_table, drag, edge_list, edge_dom, edit_cell, handle_pt, part_rect, prect, text
from s7_saveload import pick, save_via_menu
from s6_invite import start_via_ui
from s6_edge_reconnect import end_handle

SHEET = "cellsync"
VIEW = {"width": 1600, "height": 1000}


def shot(page, name):
    p = OUT / f"s7_cellsync_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def dom_cell_text(page, pid):
    return page.evaluate(
        """id => { const e = document.querySelector(`.tb-cell[data-pid="${id}"]`); if (!e) return null;
                   const t = e.nextElementSibling; return t && t.classList.contains('tb-text') ? t.textContent.replace(/\\u200b/g, '') : ''; }""", pid)


def node_label(page, nid):
    return page.evaluate("id => { const e = document.querySelector(`.node[data-node-id=\"${id}\"]`); return e ? e.textContent.replace(/\\u200b/g, '').trim() : null; }", nid)


def wait_text(page, pid, value, timeout=10000):
    try:
        page.wait_for_function("([id, v]) => VT.app.model.textOf(id) === v", arg=[pid, value], timeout=timeout)
    except Exception:
        pass  # the check reports the value
    return text(page, pid)


def link(page, nid, pid):
    """Hover the box, drag its west handle onto the cell (like a user draws a line)."""
    bb = box(page, nid)
    page.mouse.move(bb["cx"], bb["cy"], steps=3)
    time.sleep(0.1)
    h = handle_pt(page, nid, "w")
    cr = part_rect(page, pid)
    drag(page, h["x"], h["y"], cr["cx"], cr["cy"], steps=14)
    es = [e for e in edge_list(page) if (e["a"] == nid and e["b"] == pid) or (e["b"] == nid and e["a"] == pid)]
    check(len(es) == 1, f"a line {nid} -> {pid}")
    return es[0]["id"]


def edit_node(page, nid, value):
    bb = box(page, nid)
    page.mouse.dblclick(bb["cx"], bb["cy"])
    wait_editor(page)
    page.keyboard.press("Control+a")
    if value:
        page.keyboard.type(value)
    else:
        page.keyboard.press("Delete")
    page.keyboard.press("Enter")


def retype_cell(page, pid, value):
    r = part_rect(page, pid)
    page.mouse.dblclick(r["cx"], r["cy"])
    wait_editor(page)
    page.keyboard.press("Control+a")
    if value:
        page.keyboard.type(value)
    else:
        page.keyboard.press("Delete")
    page.keyboard.press("Escape")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-cellsync-")
    work = Path(tmp) / "files"
    work.mkdir()
    host = Host(tmp + "/data", extra_args=["--share-bind", "127.0.0.1", "--share-test"]).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport=VIEW, accept_downloads=True)
            ca.grant_permissions(["clipboard-read", "clipboard-write"])
            cb = browser.new_context(viewport=VIEW)
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, url, "Alice")
            share_url = start_via_ui(pa)  # Bob comes in as an invited GUEST through the share URL
            pa.click("#share-close-on")
            join(pb, share_url, "Bob")
            check(pb.locator("#guest-badge").is_visible(), "Bob is a guest")

            step("1. Alice makes a 3x3 table and types Apple / Banana")
            tid = create_table(pa, 200, 200)
            cA = cell_id(pa, tid, 0, 0)
            cB = cell_id(pa, tid, 1, 0)
            edit_cell(pa, cA, "Apple")
            edit_cell(pa, cB, "Banana")
            check(text(pa, cA) == "Apple" and text(pa, cB) == "Banana", "the two cells hold Apple / Banana")

            step("2. a 'no name' box connected to the Apple cell takes the cell's value")
            pa.mouse.dblclick(900, 220)
            wait_editor(pa)
            pa.keyboard.press("Escape")
            n1 = node_id(pa, "no name")
            check(n1 is not None, "a new box called 'no name'")
            click_empty(pa)
            e1 = link(pa, n1, cA)
            check(wait_text(pa, n1, "Apple") == "Apple", f"the 'no name' box became 'Apple' ({text(pa, n1)!r})")
            check(text(pa, cA) == "Apple", "the cell keeps 'Apple'")
            check(wait_text(pb, n1, "Apple") == "Apple", "Bob sees the box as 'Apple'")
            shot(pa, "01_noname_takes_cell")

            step("3. a box 'Cherry' connected to the Banana cell: the node wins (the cell becomes Cherry)")
            n2 = make_box(pa, 900, 420, "Cherry")
            click_empty(pa)
            link(pa, n2, cB)
            check(wait_text(pa, cB, "Cherry") == "Cherry", f"the cell became 'Cherry' ({text(pa, cB)!r})")
            check(text(pa, n2) == "Cherry", "the box keeps 'Cherry'")
            check(wait_text(pb, cB, "Cherry") == "Cherry", "Bob sees the cell as 'Cherry'")
            pb.wait_for_function("id => { const e = document.querySelector(`.tb-cell[data-pid=\"${id}\"]`); return e && e.nextElementSibling && e.nextElementSibling.textContent.includes('Cherry'); }", arg=cB, timeout=10000)
            check("Cherry" in dom_cell_text(pb, cB), "Bob's screen shows Cherry in the cell")
            shot(pa, "02_node_wins")

            step("4. Alice edits the cell -> the node follows; Ctrl+Z undoes both in one step; Ctrl+Y redoes both")
            click_empty(pa)
            retype_cell(pa, cA, "Apricot")
            check(wait_text(pa, n1, "Apricot") == "Apricot", f"Alice's node follows the cell ({text(pa, n1)!r})")
            check(wait_text(pb, n1, "Apricot") == "Apricot", "Bob's node follows the cell")
            pb.wait_for_function("id => { const e = document.querySelector(`.node[data-node-id=\"${id}\"]`); return e && e.textContent.includes('Apricot'); }", arg=n1, timeout=10000)
            check("Apricot" in node_label(pb, n1), "Bob's screen shows Apricot on the box")
            w_box = pa.evaluate("id => VT.app.model.doc.nodes[id].w", n1)
            check(w_box > 40, f"the box was refitted to its new text (w={w_box})")
            click_empty(pa)
            pa.keyboard.press("Control+z")
            check(wait_text(pa, cA, "Apple") == "Apple" and wait_text(pa, n1, "Apple") == "Apple",
                  f"one Ctrl+Z: cell and node are both 'Apple' again ({text(pa, cA)!r}, {text(pa, n1)!r})")
            check(wait_text(pb, n1, "Apple") == "Apple", "Bob sees the undo on the node too")
            pa.keyboard.press("Control+y")
            check(wait_text(pa, cA, "Apricot") == "Apricot" and wait_text(pa, n1, "Apricot") == "Apricot", "Ctrl+Y: both 'Apricot' again")

            step("5. Alice edits the node -> the cell follows; Bob (guest) edits the cell -> Alice's node follows")
            edit_node(pa, n2, "Date")
            check(wait_text(pa, cB, "Date") == "Date", f"the cell follows the node ({text(pa, cB)!r})")
            check(wait_text(pb, cB, "Date") == "Date", "Bob sees the cell as 'Date'")
            click_empty(pb)
            retype_cell(pb, cB, "Elder")
            check(wait_text(pb, n2, "Elder") == "Elder", "Bob's edit of the cell reaches the node on his side")
            check(wait_text(pa, n2, "Elder") == "Elder", "and on Alice's side")
            pa.wait_for_function("id => { const e = document.querySelector(`.node[data-node-id=\"${id}\"]`); return e && e.textContent.includes('Elder'); }", arg=n2, timeout=10000)
            shot(pa, "03_guest_edit")

            step("6. the node emptied -> it is 'no name' again and the cell is emptied (no 'no name' in a cell)")
            click_empty(pa)
            edit_node(pa, n2, "")
            check(wait_text(pa, n2, "no name") == "no name", f"the emptied box is 'no name' ({text(pa, n2)!r})")
            check(wait_text(pa, cB, "") == "", f"the cell is empty ({text(pa, cB)!r})")
            pa.keyboard.press("Control+z")
            check(wait_text(pa, n2, "Elder") == "Elder" and wait_text(pa, cB, "Elder") == "Elder", "Ctrl+Z brings 'Elder' back on both")

            step("6b. a second box 'Kiwi' on the Apricot cell: the cell AND the first box become Kiwi (all on the cell stay equal)")
            n3 = make_box(pa, 900, 620, "Kiwi")
            click_empty(pa)
            link(pa, n3, cA)
            check(wait_text(pa, cA, "Kiwi") == "Kiwi" and wait_text(pa, n1, "Kiwi") == "Kiwi", f"cell and first box are Kiwi ({text(pa, cA)!r}, {text(pa, n1)!r})")
            check(wait_text(pb, n1, "Kiwi") == "Kiwi", "Bob sees the first box as Kiwi")

            step("7. delete the line between n1 and the cell -> n1 no longer syncs (the Kiwi box still does)")
            pts = edge_dom(pa, e1)
            mid = {"x": (pts[0]["x"] + pts[-1]["x"]) / 2, "y": (pts[0]["y"] + pts[-1]["y"]) / 2}
            click_empty(pa)
            pa.mouse.click(mid["x"], mid["y"])
            check(pa.evaluate("() => Object.keys(VT.app.ui.selection.edges)") == [e1], "a click on the line selects it")
            pa.keyboard.press("Delete")
            wait_js(pa, "id => !VT.app.model.doc.edges[id]", e1)
            retype_cell(pa, cA, "Fig")
            time.sleep(0.5)
            check(wait_text(pa, n3, "Fig") == "Fig", f"the still-connected Kiwi box follows the cell ({text(pa, n3)!r})")
            check(text(pa, cA) == "Fig" and text(pa, n1) == "Kiwi", f"the cell is Fig, the disconnected box stays Kiwi ({text(pa, n1)!r})")
            check(text(pb, n1) == "Kiwi", "Bob's disconnected box stays Kiwi")
            shot(pa, "04_disconnected")

            step("7b. move the Kiwi box's line end from the Fig cell onto the Lime cell: the new cell takes the box's value, the old one stops")
            cC = cell_id(pa, tid, 2, 0)
            click_empty(pa)
            edit_cell(pa, cC, "Lime")
            e3 = [e for e in edge_list(pa) if n3 in (e["a"], e["b"])][0]
            end = "to" if e3["b"] == cA else "from"
            pts = edge_dom(pa, e3["id"])
            click_empty(pa)
            pa.mouse.click((pts[0]["x"] + pts[-1]["x"]) / 2, (pts[0]["y"] + pts[-1]["y"]) / 2)
            hp = end_handle(pa, e3["id"], end)
            check(hp is not None, "the selected line shows its end handle on the cell")
            cr = part_rect(pa, cC)
            drag(pa, hp["x"], hp["y"], cr["cx"], cr["cy"], steps=14)
            wait_js(pa, "([id, end, c]) => VT.app.model.edge(id)[end].nodeId === c", [e3["id"], end, cC])
            check(wait_text(pa, cC, "Fig") == "Fig", f"the Lime cell took the box's value Fig ({text(pa, cC)!r})")
            check(wait_text(pb, cC, "Fig") == "Fig", "Bob sees it")
            retype_cell(pa, cA, "Mango")
            time.sleep(0.5)
            check(text(pa, cA) == "Mango" and text(pa, n3) == "Fig", f"the old cell no longer drives the box ({text(pa, n3)!r})")

            step("8. save -> open on a new sheet: the line is still on the cell and syncs")
            f1 = work / "cellsync.vthink.json"
            _, data, _ = save_via_menu(pa, f1)
            ends = [e for e in data["edges"] if cB in (e["from"]["nodeId"], e["to"]["nodeId"])]
            check(len(ends) == 1, "the saved file keeps the line that ends on the cell")
            join(pa, host.sheet_url("cellsync2"), "Alice")
            pick(pa, "file-open", f1)
            wait_js(pa, "id => !!VT.app.model.node(id)", cB)
            check(text(pa, cB) == "Elder" and text(pa, n2) == "Elder", "opened: the cell and the box are both 'Elder'")
            click_empty(pa)
            retype_cell(pa, cB, "Grape")
            check(wait_text(pa, n2, "Grape") == "Grape", f"on the opened sheet the node follows the cell ({text(pa, n2)!r})")
            shot(pa, "05_after_open")

            step("9. copy the table + the box with the line (click, Shift+click, Ctrl+C) and paste (Ctrl+V): the copies sync with each other")
            click_empty(pa)
            n_before = set(pa.evaluate("() => Object.keys(VT.app.model.doc.nodes)"))
            e_before = set(pa.evaluate("() => Object.keys(VT.app.model.doc.edges)"))
            tr = prect(pa, tid)  # the opened sheet is zoomed to fit: click the table's title bar, Shift+click the box
            pa.mouse.click(tr["x"] + tr["w"] / 2, tr["y"] + 6)
            bb = box(pa, n2)
            pa.keyboard.down("Shift")
            pa.mouse.click(bb["cx"], bb["cy"])
            pa.keyboard.up("Shift")
            sel = pa.evaluate("() => VT.app.sel.nodeIds().sort()")
            check(tid in sel and n2 in sel, f"the table and the box are selected {sel}")
            pa.keyboard.press("Control+c")
            pa.mouse.move(90, 600, steps=3)
            pa.keyboard.press("Control+v")
            wait_js(pa, "n => Object.keys(VT.app.model.doc.nodes).length > n", len(n_before))
            new_edges = [e for e in edge_list(pa) if e["id"] not in e_before]
            pe = [e for e in new_edges if "#x:" in e["a"] or "#x:" in e["b"]]
            check(len(pe) == 1, f"the pasted line goes from the pasted box to a pasted cell {new_edges}")
            pcell = pe[0]["a"] if "#x:" in pe[0]["a"] else pe[0]["b"]
            pnode = pe[0]["b"] if pcell == pe[0]["a"] else pe[0]["a"]
            check(pcell.split("#")[0] != tid and pnode not in n_before, "both ends are the copies")
            check(text(pa, pcell) == "Grape" and text(pa, pnode) == "Grape", "the copies hold the same value")
            click_empty(pa)
            retype_cell(pa, pcell, "Hazel")
            check(wait_text(pa, pnode, "Hazel") == "Hazel", f"editing the pasted cell updates the pasted box ({text(pa, pnode)!r})")
            check(text(pa, n2) == "Grape" and text(pa, cB) == "Grape", "the originals are untouched")
            shot(pa, "06_pasted")

            step("10. selection save (the part file of the table + the box) -> ファイルを取り込む on an empty sheet: the imported copies sync")
            click_empty(pa)
            pa.mouse.click(tr["x"] + tr["w"] / 2, tr["y"] + 6)
            pa.keyboard.down("Shift")
            pa.mouse.click(bb["cx"], bb["cy"])
            pa.keyboard.up("Shift")
            # the part file exactly as 選択部分を名前を付けて保存 builds it (its save dialog is a native picker: the bytes are taken here)
            part = pa.evaluate("() => { const f = VT.SaveLoad.snapshotPart(VT.app); delete f._hashes; return JSON.stringify(f); }")
            pf = work / "part.vthink.json"
            pf.write_text(part, encoding="utf-8")
            pdata = json.loads(part)
            check(any("#x:" in (e["from"]["nodeId"] + e["to"]["nodeId"]) for e in pdata["edges"]), "the part file keeps the line on the cell")
            join(pa, host.sheet_url("cellsync3"), "Alice")
            pick(pa, "file-import", pf)
            wait_js(pa, "() => Object.keys(VT.app.model.doc.edges).length === 1")
            ie = edge_list(pa)[0]
            icell = ie["a"] if "#x:" in ie["a"] else ie["b"]
            inode = ie["b"] if icell == ie["a"] else ie["a"]
            check(text(pa, icell) == "Grape" and text(pa, inode) == "Grape", "imported: cell and box are both Grape")
            click_empty(pa)
            retype_cell(pa, icell, "Olive")
            check(wait_text(pa, inode, "Olive") == "Olive", f"the imported box follows the imported cell ({text(pa, inode)!r})")
            shot(pa, "07_imported")

            check(not errors, f"no page errors {errors}")
            print("\nS7 cell sync: ALL OK", flush=True)
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except AssertionError as ex:
        print("FAIL:", ex, flush=True)
        sys.exit(1)
