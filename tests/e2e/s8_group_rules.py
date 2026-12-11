"""E2E for review L1 (A-4, A-5, A-9): the group rules hold through Ctrl+G / Ctrl+Shift+G / a press.

One person, the way it is used:
  1. Boxes X and Y. X alone -> Ctrl+G (group gA). Click X, Shift+click Y, Ctrl+G -> a new group with X and Y;
     gA (now empty) is gone from the drawing and the model. Ctrl+Z -> gA is back with X in it.
  2. Nested groups: c -> Ctrl+G (g2); g2 + o -> Ctrl+G (g1); g1 + q -> Ctrl+G (gP). Select g1 and g2 (title clicks),
     Ctrl+Shift+G -> c and o are in gP, every box points at a group that exists, no empty outline is drawn.
  3. A grid group: pressing (and holding) one of its boxes does not move the drawn box.
  4. No page errors.

Run: .venv\\Scripts\\python tests/e2e/s8_group_rules.py     Screenshots: tests/e2e/out/s8gr_*.png
"""
import shutil
import sys
import tempfile

from playwright.sync_api import sync_playwright

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import Host, join
from stage1_smoke import OUT, check, step, wait_editor
from stage3_groups import box, click_empty, groups, make_box, parent, title_center

errors = []
SHEET = "grouprules"


def shot(page, name):
    p = OUT / f"s8gr_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def click_box(page, nid, shift=False):
    r = box(page, nid)
    if shift:
        page.keyboard.down("Shift")
    page.mouse.click(r["cx"], r["cy"])
    if shift:
        page.keyboard.up("Shift")


def click_title(page, gid, shift=False):
    t = title_center(page, gid)
    if shift:
        page.keyboard.down("Shift")
    page.mouse.click(t["x"], t["y"])
    if shift:
        page.keyboard.up("Shift")


def new_group(page, before):
    gs = [g for g in groups(page) if g not in before]
    check(len(gs) == 1, f"one new group outline {gs}")
    return gs[0]


def dangling(page):
    """Nodes whose stored parent is neither the sheet nor an existing group, and auto-fit groups with no children."""
    return page.evaluate(
        """() => { const N = VT.app.model.doc.nodes, bad = [];
                   for (const id in N) { const p = N[id].parentId;
                     if (p !== 'root' && !(N[p] && N[p].type === 'group')) bad.push('parent:' + id);
                     if (N[id].type === 'group' && !N[id].fixed && !Object.values(N).some(m => m.parentId === id)) bad.push('empty:' + id); }
                   return bad; }""")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s8gr-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ctx = browser.new_context(viewport={"width": 1280, "height": 800})
            pa = ctx.new_page()
            pa.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
            pa.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
            join(pa, url, "Alice")

            step("1. X alone in group gA; X + Y -> Ctrl+G: gA (emptied) disappears in the same step")
            x = make_box(pa, 300, 250, "box X")
            y = make_box(pa, 600, 250, "box Y")
            click_empty(pa)
            click_box(pa, x)
            pa.keyboard.press("Control+g")
            ga = new_group(pa, [])
            check(parent(pa, x) == ga, "X is in gA")
            click_empty(pa)
            click_box(pa, x)
            click_box(pa, y, shift=True)
            check(pa.evaluate("VT.app.selectedNodeIds().length") == 2, "X and Y selected")
            pa.keyboard.press("Control+g")
            gn = new_group(pa, [ga])
            check(parent(pa, x) == gn and parent(pa, y) == gn, "X and Y are in the new group")
            check(ga not in groups(pa), "gA's outline is gone")
            check(pa.evaluate("id => !VT.app.model.doc.nodes[id]", ga), "gA is gone from the model")
            check(dangling(pa) == [], "no empty group, no missing parent")
            shot(pa, "01_grouped")
            pa.keyboard.press("Control+z")
            pa.wait_for_function("id => !!VT.app.model.doc.nodes[id]", arg=ga, timeout=5000)
            check(parent(pa, x) == ga and parent(pa, y) == "root", "Ctrl+Z: X is back in gA, Y on the sheet")
            check(pa.evaluate("id => !VT.app.model.doc.nodes[id]", gn), "Ctrl+Z: the new group is gone")

            step("2. Nested groups gP > g1 > g2 > c; ungroup g1 and g2 together -> c and o go to gP")
            c = make_box(pa, 300, 500, "box c")
            o = make_box(pa, 560, 500, "box o")
            q = make_box(pa, 820, 500, "box q")
            click_empty(pa)
            click_box(pa, c)
            pa.keyboard.press("Control+g")
            g2 = new_group(pa, groups_before := [ga])
            click_empty(pa)
            click_title(pa, g2)
            click_box(pa, o, shift=True)
            pa.keyboard.press("Control+g")
            g1 = new_group(pa, groups_before + [g2])
            click_empty(pa)
            click_title(pa, g1)
            click_box(pa, q, shift=True)
            pa.keyboard.press("Control+g")
            gp = new_group(pa, groups_before + [g2, g1])
            check(parent(pa, c) == g2 and parent(pa, g2) == g1 and parent(pa, g1) == gp and parent(pa, o) == g1, "nesting gP > g1 > g2 > c")
            click_empty(pa)
            click_title(pa, g1)
            click_title(pa, g2, shift=True)
            sel = sorted(pa.evaluate("VT.app.selectedNodeIds()"))
            check(sel == sorted([g1, g2]), f"g1 and g2 selected {sel}")
            pa.keyboard.press("Control+Shift+g")
            pa.wait_for_function("([a, b]) => !VT.app.model.doc.nodes[a] && !VT.app.model.doc.nodes[b]", arg=[g1, g2], timeout=5000)
            check(parent(pa, c) == gp, "c is in gP")
            check(parent(pa, o) == gp, "o is in gP")
            check(pa.evaluate("([id, g]) => VT.app.model.doc.nodes[id].parentId === g", [c, gp]), "c's stored parent is gP")
            check(dangling(pa) == [], "no empty group, no missing parent")
            gr, rc = box(pa, gp), box(pa, c)
            check(gr["x"] <= rc["x"] and gr["x"] + gr["w"] >= rc["x"] + rc["w"], "gP's outline encloses c")
            shot(pa, "02_ungrouped")

            step("3. A grid group: pressing one of its boxes does not move it")
            pa.evaluate("id => VT.app.model.apply({type: 'updateNode', id, patch: {layout: {active: 'grid', grid: {cols: 2}}}})", gp)
            pa.wait_for_timeout(400)  # the layout switch slides for 200 ms
            r0 = box(pa, c)
            pa.mouse.move(r0["cx"], r0["cy"], steps=3)
            pa.mouse.down()
            r1 = box(pa, c)
            check(abs(r1["x"] - r0["x"]) < 1 and abs(r1["y"] - r0["y"]) < 1, f"the pressed box stays where it is drawn {r0} -> {r1}")
            pa.mouse.up()
            r2 = box(pa, c)
            check(abs(r2["x"] - r0["x"]) < 1 and abs(r2["y"] - r0["y"]) < 1, "and after the release")
            shot(pa, "03_grid_press")

            step("4. No page errors")
            check(not errors, f"no page errors: {errors}")
            print("\nALL PASS", flush=True)
            return 0
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(run())
