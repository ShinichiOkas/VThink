"""Stage 2 E2E: two people on the same sheet, the way they really use it.

Starts the host server (server/main.js) on a free port with a temp data dir, opens
two browser contexts as "Alice" and "Bob" (separate localStorage = separate people),
and checks sync, cursors, locks, own-only undo, lock release on disconnect, and that
the drawing survives a server restart.

Run: .venv\\Scripts\\python tests/e2e/stage2_sync.py
Screenshots go to tests/e2e/out/s2_*.png.
"""
import shutil
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

from host import Host, join, restart_noise
from stage1_smoke import OUT, check, edges, handle_center, node_by_text, nodes, step, wait_editor

errors = []
SHEET = "team"


def shot(page, name):
    p = OUT / f"s2_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def wait_text(page, text, timeout=5000):
    page.wait_for_function(
        """t => Array.from(document.querySelectorAll('#layer-nodes .node .label'))
                 .some(l => l.textContent.replace(/\\u200b/g, '') === t)""",
        arg=text, timeout=timeout)


def wait_counts(page, n_nodes, n_edges, timeout=5000):
    page.wait_for_function(
        """([n, e]) => document.querySelectorAll('#layer-nodes .node').length === n
                    && document.querySelectorAll('#layer-edges .edge').length === e""",
        arg=[n_nodes, n_edges], timeout=timeout)


def world_pos(page, text):
    return page.evaluate(
        """t => { const m = VT.app.model; const n = Object.values(m.doc.nodes).find(n => m.textOf(n.id) === t);
                  return n ? {x: n.x, y: n.y} : null; }""", text)


def wait_world_pos(page, text, x, y, tol=0.5, timeout=5000):
    page.wait_for_function(
        """([t, x, y, tol]) => { const m = VT.app.model; const n = Object.values(m.doc.nodes).find(n => m.textOf(n.id) === t);
                  return n && Math.abs(n.x - x) <= tol && Math.abs(n.y - y) <= tol; }""",
        arg=[text, x, y, tol], timeout=timeout)


def lock_labels(page):
    return page.evaluate("() => Array.from(document.querySelectorAll('#layer-locks .lock-label')).map(t => t.textContent)")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s2-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    sheet_file = Path(tmp) / "sheets" / f"{SHEET}.yjs"
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport={"width": 1280, "height": 800})
            cb = browser.new_context(viewport={"width": 1280, "height": 800})
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")

            step("Alice and Bob open the same sheet URL and type their names")
            pa.goto(url)
            check(pa.locator("#name-dialog").is_visible(), "Alice is asked for her name on first open")
            shot(pa, "00_name_dialog")
            join(pa, url, "Alice")
            join(pb, url, "Bob")
            pb.wait_for_function("document.querySelectorAll('#people .chip').length === 2")
            chips = pb.evaluate("() => Array.from(document.querySelectorAll('#people .chip')).map(c => c.textContent)")
            check(any("Alice" in c for c in chips) and any("Bob" in c for c in chips), f"Bob's toolbar lists both people {chips}")
            check(pb.locator("#status.connected").is_visible(), "Bob shows 接続中")

            step("Alice double-clicks and types 'shared idea' + Enter -> Bob sees it")
            pa.mouse.dblclick(400, 300)
            wait_editor(pa)
            pa.keyboard.type("shared idea")
            pa.keyboard.press("Enter")
            wait_text(pb, "shared idea")
            check(len(nodes(pb)) == 1, "Bob sees exactly 1 box")
            shot(pb, "01_bob_sees_alice_box")

            step("Bob creates 'bob idea' and draws a line to Alice's box -> Alice sees both")
            pb.mouse.dblclick(800, 520)
            wait_editor(pb)
            pb.keyboard.type("bob idea")
            pb.keyboard.press("Enter")
            bob_box = node_by_text(pb, "bob idea")
            alice_box = node_by_text(pb, "shared idea")
            pb.mouse.move(bob_box["cx"], bob_box["cy"], steps=3)
            h = handle_center(pb, bob_box["id"], "w")
            pb.mouse.move(h["x"], h["y"], steps=2)
            pb.mouse.down()
            pb.mouse.move(alice_box["cx"], alice_box["cy"], steps=12)
            pb.mouse.up()
            check(len(edges(pb)) == 1, "Bob drew 1 line")
            wait_counts(pa, 2, 1)
            wait_text(pa, "bob idea")
            check(True, "Alice sees Bob's box and the line")

            step("Alice opens a second tab of the same browser -> no name dialog, same drawing, Bob sees it as Alice")
            pa2 = ca.new_page()
            watch_errors(pa2, "Alice-tab2")
            pa2.goto(url)
            check(not pa2.locator("#name-dialog").is_visible(), "second tab reuses the remembered name")
            from host import wait_synced
            wait_synced(pa2)
            wait_counts(pa2, 2, 1)
            pa2.mouse.move(300, 650, steps=3)
            pb.wait_for_function("Array.from(document.querySelectorAll('#layer-cursors .cursor-label')).filter(t => t.textContent === 'Alice').length >= 1")
            check(True, "second tab shows the drawing and its cursor reaches Bob")
            pa2.close()
            pb.wait_for_function("document.querySelectorAll('#people .chip').length === 2")

            step("Bob moves his mouse -> Alice sees Bob's cursor with his name")
            pb.mouse.move(640, 200, steps=5)
            pa.wait_for_function("Array.from(document.querySelectorAll('#layer-cursors .cursor-label')).some(t => t.textContent === 'Bob')")
            pa.wait_for_function("""() => { const g = document.querySelector('#layer-cursors .cursor path'); if (!g) return false;
                const r = g.getBoundingClientRect(); return Math.abs(r.x - 640) < 3 && Math.abs(r.y - 200) < 3; }""", timeout=3000)
            check(True, "Bob's cursor is drawn on Alice's screen where Bob's mouse is (640,200)")
            shot(pa, "02_alice_sees_bob_line_and_cursor")

            step("Alice grabs her box and drags it (mouse still down) -> Bob sees the lock with 'Alice'")
            a = node_by_text(pa, "shared idea")
            start = world_pos(pa, "shared idea")
            pa.mouse.move(a["cx"], a["cy"], steps=3)
            pa.mouse.down()
            pa.mouse.move(a["cx"] + 60, a["cy"] + 40, steps=10)
            pb.wait_for_function("document.querySelectorAll('#layer-locks .lock-outline').length === 1")
            labels = lock_labels(pb)
            check(len(labels) == 1 and labels[0].startswith("Alice"), f"Bob sees lock tag {labels}")
            locked_id = pb.evaluate("document.querySelector('#layer-locks .lock-outline').dataset.nodeId")
            check(locked_id == a["id"], "the lock is on Alice's box")
            check(pb.evaluate(f"document.querySelector('.node[data-node-id=\"{a['id']}\"]').classList.contains('locked')"), "box has the locked (not-allowed) style on Bob's side")
            tip = pb.evaluate(f"document.querySelector('.node[data-node-id=\"{a['id']}\"] title').textContent")
            check("Alice" in tip, f"tooltip on Bob's side: {tip!r}")
            check(pb.evaluate(f"getComputedStyle(document.querySelector('.node[data-node-id=\"{a['id']}\"] .box')).cursor") == "not-allowed", "Bob's mouse cursor over the box is not-allowed")
            mid = world_pos(pa, "shared idea")
            wait_world_pos(pb, "shared idea", mid["x"], mid["y"])
            check(abs(mid["x"] - start["x"] - 60) < 8, "Bob sees the box follow Alice's drag live")
            check(pa.evaluate("document.querySelectorAll('#layer-locks .lock-outline').length") == 0, "Alice does not see a lock on her own box")
            shot(pb, "03_bob_sees_alice_lock")

            step("Bob tries to drag the locked box -> it does not move")
            ab = node_by_text(pb, "shared idea")  # re-read: Alice already moved it
            before = world_pos(pb, "shared idea")
            pb.mouse.move(ab["cx"], ab["cy"], steps=3)
            pb.mouse.down()
            pb.mouse.move(ab["cx"] + 200, ab["cy"] - 150, steps=12)
            shot(pb, "04_bob_blocked")
            pb.mouse.up()
            after = world_pos(pb, "shared idea")
            check(abs(after["x"] - before["x"]) < 0.5 and abs(after["y"] - before["y"]) < 0.5, "box did not move on Bob's side")
            check(pb.locator("#toast").is_visible() and "Alice" in pb.inner_text("#toast"), f"Bob is told why: {pb.inner_text('#toast')!r}")
            time.sleep(0.3)
            check(world_pos(pa, "shared idea") == mid, "box did not move on Alice's side either")
            pb.mouse.dblclick(ab["cx"], ab["cy"])
            check(pb.evaluate("document.getElementById('editor').style.display") == "none", "Bob cannot open the text editor on the locked box")

            step("Alice releases -> lock disappears; Bob can now drag it")
            pa.mouse.up()
            dropped = world_pos(pa, "shared idea")
            pb.wait_for_function("document.querySelectorAll('#layer-locks .lock-outline').length === 0")
            wait_world_pos(pb, "shared idea", dropped["x"], dropped["y"])
            ab = node_by_text(pb, "shared idea")
            pb.mouse.move(ab["cx"], ab["cy"], steps=3)
            pb.mouse.down()
            pb.mouse.move(ab["cx"] + 200, ab["cy"] - 150, steps=12)
            pa.wait_for_function("Array.from(document.querySelectorAll('#layer-locks .lock-label')).some(t => t.textContent.startsWith('Bob'))")
            shot(pa, "05_alice_sees_bob_lock")
            pb.mouse.up()
            moved = world_pos(pb, "shared idea")
            check(abs(moved["x"] - dropped["x"] - 200) < 8 and abs(moved["y"] - dropped["y"] + 150) < 8, "Bob moved the box")
            wait_world_pos(pa, "shared idea", moved["x"], moved["y"])
            pa.wait_for_function("document.querySelectorAll('#layer-locks .lock-outline').length === 0")
            check(True, "Alice sees Bob's move and his lock is gone after the drop")
            shot(pa, "06_alice_after_bob_move")

            step("Bob's Ctrl+Z undoes only Bob's own edits")
            pb.mouse.click(1200, 760)  # empty spot: nothing selected
            pb.keyboard.press("Control+z")  # undo Bob's move of the box
            wait_world_pos(pa, "shared idea", dropped["x"], dropped["y"])
            pb.keyboard.press("Control+z")  # undo Bob's line
            pb.keyboard.press("Control+z")  # undo Bob's box
            wait_counts(pa, 1, 0)
            pb.keyboard.press("Control+z")  # nothing of Bob's left: Alice's box must stay
            time.sleep(0.3)
            check(len(nodes(pa)) == 1 and node_by_text(pa, "shared idea") is not None, "Alice's box survives Bob's extra Ctrl+Z")
            check(world_pos(pa, "shared idea") == dropped, "Alice's own move is kept")
            pb.keyboard.press("Control+y")
            pb.keyboard.press("Control+y")
            pb.keyboard.press("Control+y")
            wait_counts(pa, 2, 1)
            wait_world_pos(pa, "shared idea", moved["x"], moved["y"])
            check(True, "Bob's Ctrl+Y x3 brings his box, line and move back for everyone")

            step("Alice selects both boxes with a left-drag rectangle and drags them -> Bob sees both locked by Alice")
            s_box, b_box = node_by_text(pa, "shared idea"), node_by_text(pa, "bob idea")
            x0 = min(s_box["x"], b_box["x"]) - 30
            y0 = min(s_box["y"], b_box["y"]) - 30
            x1 = max(s_box["x"] + s_box["w"], b_box["x"] + b_box["w"]) + 30
            y1 = max(s_box["y"] + s_box["h"], b_box["y"] + b_box["h"]) + 30
            pa.mouse.move(x0, y0, steps=3)
            pa.mouse.down()
            pa.mouse.move(x1, y1, steps=12)
            pa.mouse.up()
            sel_n = pa.evaluate("VT.app.sel.nodeIds().length")
            check(sel_n == 2, f"Alice has 2 boxes selected ({sel_n})")
            ws0, wb0 = world_pos(pa, "shared idea"), world_pos(pa, "bob idea")
            pa.mouse.move(s_box["cx"], s_box["cy"], steps=3)
            pa.mouse.down()
            pa.mouse.move(s_box["cx"] - 80, s_box["cy"] + 60, steps=12)
            pb.wait_for_function("document.querySelectorAll('#layer-locks .lock-outline').length === 2")
            labels = lock_labels(pb)
            check(len(labels) == 2 and all(l.startswith("Alice") for l in labels), f"Bob sees two lock tags by Alice {labels}")
            locked = sorted(pb.evaluate("Array.from(document.querySelectorAll('#layer-locks .lock-outline')).map(r => r.dataset.nodeId)"))
            check(locked == sorted([s_box["id"], b_box["id"]]), "the locks are on both moving boxes")
            shot(pb, "05b_bob_sees_alice_group_lock")
            mid_b = world_pos(pa, "bob idea")
            wait_world_pos(pb, "bob idea", mid_b["x"], mid_b["y"])  # Bob has caught up with Alice's drag
            bb = node_by_text(pb, "bob idea")
            before_bob = world_pos(pb, "bob idea")
            pb.mouse.move(bb["cx"], bb["cy"], steps=3)
            pb.mouse.down()
            pb.mouse.move(bb["cx"] + 120, bb["cy"] + 80, steps=8)
            pb.mouse.up()
            check(world_pos(pb, "bob idea") == before_bob, "Bob's drag did not move the box Alice is moving")
            check(not pb.evaluate("VT.app.presence.myLock"), "Bob could not grab it (no lock taken)")
            pa.mouse.up()
            pb.wait_for_function("document.querySelectorAll('#layer-locks .lock-outline').length === 0")
            ws1, wb1 = world_pos(pa, "shared idea"), world_pos(pa, "bob idea")
            dx, dy = ws1["x"] - ws0["x"], ws1["y"] - ws0["y"]
            check(abs(dx + 80) < 8 and abs(dy - 60) < 8, f"group moved with Alice's mouse ({dx:.1f},{dy:.1f})")
            check(abs(wb1["x"] - wb0["x"] - dx) < 0.5 and abs(wb1["y"] - wb0["y"] - dy) < 0.5, "both boxes moved by the same amount")
            wait_world_pos(pb, "shared idea", ws1["x"], ws1["y"])
            wait_world_pos(pb, "bob idea", wb1["x"], wb1["y"])
            check(True, "Bob sees both boxes at their new place and the locks gone")
            shot(pb, "05c_bob_after_alice_group_move")

            step("Bob holds 'bob idea' mid-drag; Alice (both still selected) drags 'shared idea' -> only hers moves")
            check(pa.evaluate("VT.app.sel.nodeIds().length") == 2, "Alice still has both selected")
            bb = node_by_text(pb, "bob idea")
            pb.mouse.move(bb["cx"], bb["cy"], steps=3)
            pb.mouse.down()
            pb.mouse.move(bb["cx"] + 40, bb["cy"] + 20, steps=6)
            pa.wait_for_function("Array.from(document.querySelectorAll('#layer-locks .lock-label')).some(t => t.textContent.startsWith('Bob'))")
            sa = node_by_text(pa, "shared idea")
            pa.mouse.move(sa["cx"], sa["cy"], steps=3)
            pa.mouse.down()
            pa.mouse.move(sa["cx"] + 50, sa["cy"] + 50, steps=8)
            check(pa.evaluate("VT.app.presence.myLock.nodeIds.length") == 1, "Alice holds only her own box, not the one Bob holds")
            check(pa.locator("#toast").is_visible() and "Bob" in pa.inner_text("#toast"), f"Alice is told: {pa.inner_text('#toast')!r}")
            bob_held = world_pos(pb, "bob idea")
            shot(pa, "05d_alice_group_skips_bobs_box")
            pa.mouse.up()
            pb.mouse.up()
            time.sleep(0.3)
            check(world_pos(pa, "bob idea") == world_pos(pb, "bob idea") == bob_held, "'bob idea' is where Bob put it, on both screens")
            pa.mouse.click(1200, 760)  # Alice clears her selection

            step("Alice starts editing a box, then closes her window -> Bob sees the lock, then it vanishes")
            pb.wait_for_selector("#toast", state="hidden")  # earlier toasts on Bob's side have faded
            a = node_by_text(pa, "shared idea")
            pa.mouse.dblclick(a["cx"], a["cy"])
            wait_editor(pa)
            pb.wait_for_function("Array.from(document.querySelectorAll('#layer-locks .lock-label')).some(t => t.textContent.startsWith('Alice') && t.textContent.includes('編集中'))")
            check(not pb.locator("#toast").is_visible(), "no toast on Bob's side while he does nothing")
            shot(pb, "07_bob_sees_alice_editing")
            pa.keyboard.press("Escape")
            pb.wait_for_function("document.querySelectorAll('#layer-locks .lock-outline').length === 0")
            pa.mouse.dblclick(a["cx"], a["cy"])
            wait_editor(pa)
            pb.wait_for_function("document.querySelectorAll('#layer-locks .lock-outline').length === 1")
            ca.close()  # disconnect while holding the lock
            pb.wait_for_function("document.querySelectorAll('#layer-locks .lock-outline').length === 0", timeout=5000)
            pb.wait_for_function("document.querySelectorAll('#people .chip').length === 1")
            check(True, "lock and Alice's chip gone right after she disconnected")

            step("restart the host server -> the drawing is still there")
            final_bob = {n["text"]: world_pos(pb, n["text"]) for n in nodes(pb)}
            cb.close()
            deadline = time.time() + 5
            while not sheet_file.exists() and time.time() < deadline:
                time.sleep(0.1)
            time.sleep(0.6)  # > save debounce
            check(sheet_file.exists() and sheet_file.stat().st_size > 0, f"sheet saved by the host: {sheet_file.name} ({sheet_file.stat().st_size} bytes)")
            host.stop()
            host.start()
            cc = browser.new_context(viewport={"width": 1280, "height": 800})
            pc = cc.new_page()
            watch_errors(pc, "Carol")
            join(pc, url, "Carol")
            wait_counts(pc, 2, 1)
            check(sorted(n["text"] for n in nodes(pc)) == ["bob idea", "shared idea"], "both boxes with their text are back")
            for t, p in final_bob.items():
                check(world_pos(pc, t) == p, f"'{t}' is where it was")
            shot(pc, "08_after_restart")
            cc.close()

            errs = [e for e in errors if not restart_noise(e)]  # reconnect noise around the restart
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
