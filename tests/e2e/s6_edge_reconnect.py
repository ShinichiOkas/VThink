"""S6 E2E: re-attach an end of a line to another box by dragging its end handle (Alice and Bob).

Alice draws A -> B and selects the line: two end handles appear (Bob, who has not selected it, sees none).
She drags the "to" end handle from B onto C: while dragging, C is highlighted and a preview line follows;
on release the line is A -> C for Alice and Bob. Ctrl+Z puts it back on B, Ctrl+Y on C again. Dropping an end
on a midpoint handle fixes the anchor. Dropping on empty space puts the end back (the line is not deleted);
dropping onto the other end's own box (a loop) changes nothing. While Alice holds the line (mid-drag) Bob sees a
"reconnecting" lock tag and cannot edit its label. Right-drag still pans, left-drag on empty space still selects.

Run: .venv\\Scripts\\python tests/e2e/s6_edge_reconnect.py
Screenshots go to tests/e2e/out/s6r_*.png. Uses a free port and a temp data dir.
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join
from stage1_smoke import OUT, check, edges, handle_center, node_by_text, step, wait_editor

errors = []
SHEET = "reconnect"
# (no fixed port: Host picks a free one, so parallel runs do not collide)


def shot(page, name):
    p = OUT / f"s6r_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def make_box(page, x, y, text):
    page.mouse.dblclick(x, y)
    wait_editor(page)
    page.keyboard.type(text)
    page.keyboard.press("Enter")
    page.wait_for_function("document.getElementById('editor').style.display === 'none'")


def model_edge(page, eid):
    return page.evaluate("id => VT.app.model.edge(id)", eid)


def wait_end(page, eid, end, node_id, anchor=None, timeout=5000):
    page.wait_for_function(
        """([id, end, nid, a]) => { const e = VT.app.model.edge(id); return !!e && e[end].nodeId === nid && (a === null || e[end].anchor === a); }""",
        arg=[eid, end, node_id, anchor], timeout=timeout)


def end_handle(page, eid, end):
    """Center (screen) of an end handle, or None."""
    return page.evaluate(
        """([id, end]) => { const c = document.querySelector(`#layer-edge-ends .edge-end[data-edge-id="${id}"][data-end="${end}"]`);
            if (!c) return null; const r = c.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""",
        [eid, end])


def end_handle_count(page):
    return page.evaluate("document.querySelectorAll('#layer-edge-ends .edge-end').length")


def edge_end_pt(page, eid, end):
    e = [x for x in edges(page) if x["id"] == eid][0]
    return (e["x1"], e["y1"]) if end == "from" else (e["x2"], e["y2"])


def select_edge(page, eid):
    e = [x for x in edges(page) if x["id"] == eid][0]
    page.mouse.click(e["mx"], e["my"])
    check(page.evaluate("VT.app.sel.edgeIds()") == [eid], "clicking the line selects it")


def temp_line_shown(page):
    return page.evaluate("document.getElementById('temp-line').style.display !== 'none'")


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

            step("Alice makes A, B, C, D and draws the line A -> B")
            make_box(pa, 300, 300, "A")
            make_box(pa, 760, 300, "B")
            make_box(pa, 760, 560, "C")
            make_box(pa, 300, 560, "D")
            a, b = node_by_text(pa, "A"), node_by_text(pa, "B")
            pa.mouse.move(a["cx"], a["cy"], steps=3)
            h = handle_center(pa, a["id"], "e")
            pa.mouse.move(h["x"], h["y"], steps=2)
            pa.mouse.down()
            pa.mouse.move(b["cx"] - 10, b["cy"] + 5, steps=12)
            pa.mouse.up()
            es = edges(pa)
            check(len(es) == 1, "1 line A -> B")
            eid = es[0]["id"]
            ids = {t: node_by_text(pa, t)["id"] for t in "ABCD"}
            pb.wait_for_function(f"!!VT.app.model.edge('{eid}')")

            step("an unselected line shows no end handles; selecting it shows two (Alice only)")
            pa.mouse.click(1200, 760)  # empty: nothing selected
            check(end_handle_count(pa) == 0, "no end handles while the line is not selected")
            select_edge(pa, eid)
            check(end_handle_count(pa) == 2, "two end handles on the selected line")
            check(end_handle_count(pb) == 0, "Bob (line not selected on his side) sees no end handles")
            hf, ht = end_handle(pa, eid, "from"), end_handle(pa, eid, "to")
            ef, et = edge_end_pt(pa, eid, "from"), edge_end_pt(pa, eid, "to")
            check(abs(hf["x"] - ef[0]) < 1.5 and abs(hf["y"] - ef[1]) < 1.5, "'from' handle sits on the line's start")
            check(abs(ht["x"] - et[0]) < 1.5 and abs(ht["y"] - et[1]) < 1.5, "'to' handle sits on the line's end")
            shot(pa, "01_end_handles")

            step("Alice drags the 'to' handle from B onto C: C is highlighted, a preview line follows")
            c = node_by_text(pa, "C")
            pa.mouse.move(ht["x"], ht["y"], steps=3)
            pa.mouse.down()
            pa.mouse.move(c["cx"] - 40, c["cy"] - 60, steps=10)
            pa.mouse.move(c["cx"] - 5, c["cy"] + 3, steps=6)
            check(pa.evaluate(f"!!document.querySelector('.node.drop-target[data-node-id=\"{ids['C']}\"]')"), "C is highlighted as the drop target")
            check(temp_line_shown(pa), "preview line is shown while dragging")
            check(pa.evaluate(f"document.querySelector('.edge[data-edge-id=\"{eid}\"]').getAttribute('class').includes('reconnecting')"), "the old line is dimmed while dragging")
            check(model_edge(pa, eid)["to"]["nodeId"] == ids["B"], "nothing changed in the document before the drop")
            shot(pa, "02_dragging_to_C")
            pa.mouse.up()
            check(model_edge(pa, eid)["to"]["nodeId"] == ids["C"], "line is now A -> C for Alice")
            check(model_edge(pa, eid)["to"]["anchor"] == "auto", "dropped on the body: anchor 'auto'")
            wait_end(pb, eid, "to", ids["C"])
            check(len(edges(pa)) == 1 and len(edges(pb)) == 1, "still exactly one line (not duplicated, not deleted)")
            check(not temp_line_shown(pa) and pa.evaluate("VT.app.ui.reconnect") is None, "preview cleared after the drop")
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                cc = node_by_text(p, "C")
                x2, y2 = edge_end_pt(p, eid, "to")
                check(cc["x"] - 1.5 <= x2 <= cc["x"] + cc["w"] + 1.5 and cc["y"] - 1.5 <= y2 <= cc["y"] + cc["h"] + 1.5, f"{who}: the line ends on C's border ({x2:.0f},{y2:.0f})")
            shot(pb, "03_bob_sees_A_to_C")

            step("Ctrl+Z puts the end back on B (both), Ctrl+Y moves it to C again")
            pa.keyboard.press("Control+z")
            wait_end(pb, eid, "to", ids["B"])
            check(model_edge(pa, eid)["to"]["nodeId"] == ids["B"], "undo: A -> B for Alice and Bob")
            pa.keyboard.press("Control+y")
            wait_end(pb, eid, "to", ids["C"])
            check(model_edge(pa, eid)["to"]["nodeId"] == ids["C"], "redo: A -> C for Alice and Bob")

            step("Alice drags the 'from' handle onto D's east midpoint handle: anchor 'e' is fixed")
            select_edge(pa, eid)
            hf = end_handle(pa, eid, "from")
            d = node_by_text(pa, "D")
            pa.mouse.move(hf["x"], hf["y"], steps=3)
            pa.mouse.down()
            de = handle_center(pa, ids["D"], "e")  # handles are only visible when hovered, but the dot is there
            pa.mouse.move(de["x"] - 40, de["y"] - 40, steps=10)
            pa.mouse.move(de["x"] + 2, de["y"] + 1, steps=6)
            check(pa.evaluate(f"!!document.querySelector('.handle.drop-anchor[data-node-id=\"{ids['D']}\"][data-anchor=\"e\"]')"), "D's east handle is highlighted while hovering it")
            pa.mouse.up()
            wait_end(pb, eid, "from", ids["D"], "e")
            check(model_edge(pa, eid)["from"]["nodeId"] == ids["D"] and model_edge(pa, eid)["from"]["anchor"] == "e", "from-end is D / 'e' (Alice and Bob)")
            d = node_by_text(pb, "D")
            fx, fy = edge_end_pt(pb, eid, "from")
            check(abs(fx - (d["x"] + d["w"])) < 1.5 and abs(fy - d["cy"]) < 1.5, f"Bob: the line starts at D's east midpoint ({fx:.0f},{fy:.0f})")
            shot(pb, "04_bob_D_east_to_C")

            step("dropping on empty space puts the end back; the line is not deleted")
            select_edge(pa, eid)
            ht = end_handle(pa, eid, "to")
            before = model_edge(pa, eid)
            pa.mouse.move(ht["x"], ht["y"], steps=3)
            pa.mouse.down()
            pa.mouse.move(1000, 150, steps=12)
            check(temp_line_shown(pa), "preview follows the pointer over empty space")
            pa.mouse.up()
            time.sleep(0.3)
            after = model_edge(pa, eid)
            check(after is not None and after["from"] == before["from"] and after["to"] == before["to"], "empty drop: both ends unchanged")
            check(len(edges(pa)) == 1 and len(edges(pb)) == 1, "the line still exists for both")
            check(not temp_line_shown(pa), "preview cleared")

            step("a loop is refused: dragging the 'to' end onto the other end's own box changes nothing")
            select_edge(pa, eid)
            ht = end_handle(pa, eid, "to")
            d = node_by_text(pa, "D")
            pa.mouse.move(ht["x"], ht["y"], steps=3)
            pa.mouse.down()
            pa.mouse.move(d["cx"], d["cy"], steps=14)
            check(not pa.evaluate(f"!!document.querySelector('.node.drop-target[data-node-id=\"{ids['D']}\"]')"), "D (the other end) is not offered as a target")
            pa.mouse.up()
            time.sleep(0.3)
            check(model_edge(pa, eid)["to"]["nodeId"] == ids["C"] and model_edge(pa, eid)["from"]["nodeId"] == ids["D"], "no loop: ends unchanged (D -> C)")

            step("Esc during the drag puts the end back")
            select_edge(pa, eid)
            ht = end_handle(pa, eid, "to")
            b = node_by_text(pa, "B")
            pa.mouse.move(ht["x"], ht["y"], steps=3)
            pa.mouse.down()
            pa.mouse.move(b["cx"], b["cy"], steps=10)
            pa.keyboard.press("Escape")
            pa.mouse.up()
            time.sleep(0.3)
            check(model_edge(pa, eid)["to"]["nodeId"] == ids["C"], "Esc: the end stayed on C")
            check(pa.evaluate("VT.app.ui.reconnect") is None and not temp_line_shown(pa), "Esc: no leftover drag state")

            step("soft lock: while Alice holds the line mid-drag Bob sees the tag and cannot edit its label")
            select_edge(pa, eid)
            ht = end_handle(pa, eid, "to")
            b = node_by_text(pa, "B")
            pa.mouse.move(ht["x"], ht["y"], steps=3)
            pa.mouse.down()
            pa.mouse.move(b["cx"] - 30, b["cy"] + 10, steps=10)
            pb.wait_for_function(f"Array.from(document.querySelectorAll('#layer-locks .lock-tag[data-edge-id=\"{eid}\"] .lock-label')).some(t => t.textContent.startsWith('Alice'))")
            check(True, "Bob sees Alice's lock tag on the line while she drags")
            e = [x for x in edges(pb) if x["id"] == eid][0]
            pb.mouse.dblclick(e["mx"], e["my"])
            time.sleep(0.3)
            check(pb.evaluate("document.getElementById('editor').style.display") == "none", "Bob's label editor does not open while Alice drags")
            check("Alice" in pb.inner_text("#toast"), f"Bob is told why: {pb.inner_text('#toast')!r}")
            shot(pb, "05_bob_sees_alice_dragging")
            pa.mouse.up()
            wait_end(pb, eid, "to", ids["B"])
            pb.wait_for_function("document.querySelectorAll('#layer-locks .lock-outline').length === 0")
            check(True, "after the drop the lock is gone for Bob")

            step("and the other way round: Bob is editing the label -> Alice cannot start a reconnect")
            lab_e = [x for x in edges(pb) if x["id"] == eid][0]
            pb.mouse.dblclick(lab_e["mx"], lab_e["my"])
            wait_editor(pb)
            pa.wait_for_function(f"Array.from(document.querySelectorAll('#layer-locks .lock-tag[data-edge-id=\"{eid}\"] .lock-label')).some(t => t.textContent.startsWith('Bob'))")
            select_edge(pa, eid)
            check(end_handle_count(pa) == 0, "no end handles offered on a line Bob holds")
            pb.keyboard.press("Escape")
            pa.wait_for_function("document.querySelectorAll('#layer-locks .lock-outline').length === 0")

            step("existing gestures still work: right-drag pans, left-drag on empty space selects")
            cam0 = pa.evaluate("({x: VT.app.camera.x, y: VT.app.camera.y})")
            pa.mouse.move(1100, 700)
            pa.mouse.down(button="right")
            pa.mouse.move(1000, 650, steps=6)
            pa.mouse.up(button="right")
            cam1 = pa.evaluate("({x: VT.app.camera.x, y: VT.app.camera.y})")
            check(abs(cam1["x"] - cam0["x"] + 100) < 2 and abs(cam1["y"] - cam0["y"] + 50) < 2, f"right-drag panned the view by (-100,-50): {cam0} -> {cam1}")
            pa.mouse.move(90, 120)
            pa.mouse.down()
            pa.mouse.move(1180, 700, steps=8)
            pa.mouse.up()
            check(len(pa.evaluate("VT.app.sel.nodeIds()")) == 4, "left-drag on empty space selected all four boxes")

            step("no page errors")
            check(not errors, f"no console/page errors: {errors}")
            print("S6 edge reconnect E2E: PASS", flush=True)
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except Exception as ex:  # noqa: BLE001
        print("FAIL:", repr(ex), flush=True)
        sys.exit(1)
