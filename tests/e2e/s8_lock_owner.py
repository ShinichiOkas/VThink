"""E2E for review L2 (C-6, C-7, A-7): "may I change it" answered in one place (presence.holderOf).

Two people (two browser contexts) on one sheet:
  1. Alice makes a 2x2 table and a box, puts both in a group (click, Shift+click, Ctrl+G).
  2. Bob double-clicks a cell of that table and types (still editing).
     Alice clicks the group's title and presses Delete -> the group and the table stay; her toast says Bob is
     working there and nothing went (not "deleted").
  3. Bob finishes. Alice links a new box 'linked' to another cell with a line (cell <-> box sync).
     Bob double-clicks the box 'linked' and types (still editing). Alice double-clicks the synced cell ->
     no editor opens for her, the toast names Bob; Bob's text is not overwritten.
  4. No page errors.

Run: .venv\\Scripts\\python tests/e2e/s8_lock_owner.py     Screenshots: tests/e2e/out/s8lo_*.png
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import Host, join
from stage1_smoke import OUT, check, step, wait_editor
from stage3_groups import box, click_empty, groups, make_box, title_center
from stage5_table import cell_id, create_table, part_rect, text
from s7_cell_sync import link

errors = []
SHEET = "lockowner"
VIEW = {"width": 1600, "height": 1000}


def shot(page, name):
    p = OUT / f"s8lo_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def wait_toast(page, part, timeout=8000):
    page.wait_for_function(
        """p => { const t = document.getElementById('toast'); return t && t.style.display !== 'none' && t.textContent.indexOf(p) >= 0; }""",
        arg=part, timeout=timeout)
    return page.inner_text("#toast")


def wait_lock(page, who, timeout=8000):
    page.wait_for_function("w => Object.values(VT.app.ui.locks || {}).some(l => l.name === w)", arg=who, timeout=timeout)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s8lo-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport=VIEW)
            cb = browser.new_context(viewport=VIEW)
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, url, "Alice")
            join(pb, url, "Bob")
            pb.wait_for_function("document.querySelectorAll('#people .chip').length === 2")

            step("1. Alice makes a table and a box and groups them")
            tid = create_table(pa, 200, 200, key="table-2x2")
            bx = make_box(pa, 700, 260, "beside")
            click_empty(pa)
            tr = part_rect(pa, tid)
            pa.mouse.click(tr["x"] + tr["w"] / 2, tr["y"] + 6)
            b = box(pa, bx)
            pa.keyboard.down("Shift")
            pa.mouse.click(b["cx"], b["cy"])
            pa.keyboard.up("Shift")
            check(sorted(pa.evaluate("VT.app.selectedNodeIds()")) == sorted([tid, bx]), "table and box selected")
            pa.keyboard.press("Control+g")
            gs = groups(pa)
            check(len(gs) == 1, f"one group {gs}")
            g = gs[0]
            pb.wait_for_function("id => !!VT.app.model.doc.nodes[id]", arg=g)

            step("2. Bob types in a cell; Alice deletes the group -> it stays, the toast says why")
            c11 = cell_id(pb, tid, 0, 0)
            r = part_rect(pb, c11)
            pb.mouse.dblclick(r["cx"], r["cy"])
            wait_editor(pb)
            pb.keyboard.type("Bob cell")
            wait_lock(pa, "Bob")
            click_empty(pa)
            t = title_center(pa, g)
            pa.mouse.click(t["x"], t["y"])
            check(pa.evaluate("VT.app.selectedNodeIds()") == [g], "the group is selected")
            pa.keyboard.press("Delete")
            msg = wait_toast(pa, "Bob")
            check("消せませんでした" in msg and "消しました" not in msg.replace("消せませんでした", ""), f"Alice's toast: {msg!r}")
            time.sleep(0.3)
            check(pa.evaluate("([g, t]) => !!VT.app.model.doc.nodes[g] && !!VT.app.model.doc.nodes[t]", [g, tid]), "the group and the table stay")
            check(pb.evaluate("VT.app.editor.isEditing()"), "Bob is still editing")
            shot(pa, "01_group_kept")
            pb.keyboard.press("Escape")
            pa.wait_for_function("() => !Object.values(VT.app.ui.locks || {}).some(l => l.name === 'Bob')")
            check(text(pa, c11) == "Bob cell", "Bob's cell text is there")

            step("3. a box synced with a cell: Bob edits the box, Alice cannot open the cell")
            c12 = cell_id(pa, tid, 1, 0)
            nl = make_box(pa, 700, 520, "linked")
            click_empty(pa)
            link(pa, nl, c12)
            pa.wait_for_function("id => VT.app.model.textOf(id) === 'linked'", arg=c12, timeout=10000)
            pb.wait_for_function("id => VT.app.model.textOf(id) === 'linked'", arg=c12, timeout=10000)
            click_empty(pb)
            pb.wait_for_function("() => Object.keys(VT.app.ui.locks || {}).length === 0", timeout=10000)  # Alice's edit lock is gone
            bb = box(pb, nl)
            pb.mouse.dblclick(bb["cx"], bb["cy"])
            wait_editor(pb)
            pb.keyboard.press("End")
            pb.keyboard.type(" by Bob")
            pa.wait_for_function("id => VT.app.model.textOf(id) === 'linked by Bob'", arg=c12, timeout=10000)
            pa.wait_for_function("id => { const l = VT.app.ui.locks[id]; return !!l && l.name === 'Bob'; }", arg=c12, timeout=8000)
            check(True, "Alice sees Bob's lock on the synced cell")
            click_empty(pa)
            cr = part_rect(pa, c12)
            pa.mouse.dblclick(cr["cx"], cr["cy"])
            msg = wait_toast(pa, "Bob")
            check(True, f"Alice's toast: {msg!r}")
            time.sleep(0.3)
            check(not pa.evaluate("VT.app.editor.isEditing()"), "no editor opened for Alice")
            pb.keyboard.type(" more")
            pb.keyboard.press("Enter")
            pa.wait_for_function("id => VT.app.model.textOf(id) === 'linked by Bob more'", arg=c12, timeout=10000)
            check(text(pb, nl) == "linked by Bob more", "Bob's text is whole")
            shot(pa, "02_synced_lock")

            step("4. No page errors")
            check(not errors, f"no page errors: {errors}")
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
