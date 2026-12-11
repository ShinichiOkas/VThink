"""E2E for plan K4a: what a drag does when it is stopped in the middle - Esc, pointercancel, or the lock lost to someone
else (VT.app.onLockLost, what presence calls when another person grabbed the same thing first). It pins today's
behaviour, so that moving the drag modes into a table (K4b, K4c) keeps it.

One person (Alice):
  1. move: lock lost -> the box stops following the pointer, Alice holds no lock, a toast names the winner.
     Esc during a move does not stop it (the box ends where the pointer is released).
     pointercancel ends the move like a release (the box stays where it was; later moves do nothing).
  2. reconnect (a line end dragged onto another box): Esc -> the end goes back; lock lost -> the same.
  3. bend (a segment handle of an orthogonal line): Esc -> no waypoints written; lock lost -> the same.
  4. table resize (a size handle): lock lost -> the old size comes back.
  5. picture resize (a corner handle), icon rotation (its handle): lock lost -> the old size / angle comes back.
  6. rectangle selection: pointercancel ends it like a release (what was inside stays selected).
  7. After every case Alice holds no lock and no gesture is open. No page errors.

Run: .venv\\Scripts\\python tests/e2e/s8_drag_cancel.py     Screenshots: tests/e2e/out/s8dc_*.png
"""
import sys

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import join
from lib import check, quiet, session, shot, step
from stage1_smoke import edges
from stage3_attachments import PNG1
from stage3_groups import box, click_empty, make_box
from stage5_table import create_table

SHEET = "dragcancel"


def N(page, nid):
    return page.evaluate("id => { const n = VT.app.model.doc.nodes[id]; return n ? {x: n.x, y: n.y, w: n.w, h: n.h} : null; }", nid)


def E(page, eid):
    return page.evaluate("id => { const e = VT.app.model.doc.edges[id]; return e ? JSON.parse(JSON.stringify(e)) : null; }", eid)


def idle(page, what):
    st = page.evaluate("() => ({mode: VT.app.interaction.mode, drag: !!VT.app.interaction.drag, lock: VT.app.presence.myLock})")
    check(st["mode"] is None and not st["drag"] and st["lock"] is None, f"{what}: no gesture open, no lock held ({st})")


def lose_lock(page, nid):
    page.evaluate("id => VT.app.onLockLost(id, {name: 'Bob'})", nid)
    quiet(page, 100)


def pointercancel(page, x, y):
    page.evaluate("""([x, y]) => { VT.app.svg.dispatchEvent(new PointerEvent('pointercancel', {bubbles: true, pointerId: 1, clientX: x, clientY: y, button: 0})); }""", [x, y])
    quiet(page, 100)


def center_of(page, sel):
    return page.evaluate("""s => { const e = document.querySelector(s); if (!e) return null;
        const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", sel)


def near(a, b, tol=1.0):
    return abs(a - b) <= tol


def run():
    with session("s8dc") as s:
        page = s.page()
        join(page, s.host.sheet_url(SHEET), "Alice")

        step("1a. move, lock lost: the box stops following the pointer")
        a = make_box(page, 300, 300, "box A")
        click_empty(page)
        r = box(page, a)
        a0 = N(page, a)
        page.mouse.move(r["cx"], r["cy"])
        page.mouse.down()
        page.mouse.move(r["cx"] + 40, r["cy"] + 10, steps=5)
        check(page.evaluate("() => VT.app.interaction.mode") == "move", "a move is under way")
        lose_lock(page, a)
        at_loss = N(page, a)
        check(page.evaluate("() => VT.app.interaction.mode") is None, "the move stopped")
        check("Bob" in page.inner_text("#toast"), f"the toast names the winner: {page.inner_text('#toast')!r}")
        page.mouse.move(r["cx"] + 120, r["cy"] + 60, steps=5)
        page.mouse.up()
        quiet(page, 150)
        a1 = N(page, a)
        check(a1 == at_loss, f"later moves did not move it: {at_loss} -> {a1}")
        idle(page, "after the lost move")

        step("1b. move, Esc: the move goes on to the release point")
        r = box(page, a)
        b0 = N(page, a)
        page.mouse.move(r["cx"], r["cy"])
        page.mouse.down()
        page.mouse.move(r["cx"] + 30, r["cy"], steps=5)
        page.keyboard.press("Escape")
        page.mouse.move(r["cx"] + 80, r["cy"], steps=5)
        page.mouse.up()
        quiet(page, 150)
        b1 = N(page, a)
        check(near(b1["x"] - b0["x"], 80, 6), f"the box moved by the whole drag: {b0['x']} -> {b1['x']}")
        idle(page, "after Esc during a move")

        step("1c. move, pointercancel: ends like a release")
        r = box(page, a)
        c0 = N(page, a)
        page.mouse.move(r["cx"], r["cy"])
        page.mouse.down()
        page.mouse.move(r["cx"], r["cy"] + 50, steps=5)
        pointercancel(page, r["cx"], r["cy"] + 50)
        c1 = N(page, a)
        check(near(c1["y"] - c0["y"], 50, 6), f"the box stays where it was moved: {c0['y']} -> {c1['y']}")
        idle(page, "after pointercancel during a move")
        page.mouse.move(r["cx"], r["cy"] + 150, steps=5)
        page.mouse.up()
        quiet(page, 150)
        check(N(page, a) == c1, "later moves do nothing")
        idle(page, "after the release that followed")

        step("2. reconnect: Esc and lock lost put the end back")
        b = make_box(page, 650, 300, "box B")
        c = make_box(page, 650, 520, "box C")
        page.evaluate("([a, b]) => VT.app.model.apply({type: 'addEdge', edge: {id: 'e_dc1', from: {nodeId: a}, to: {nodeId: b}}})", [a, b])
        page.wait_for_function("() => !!VT.app.model.doc.edges['e_dc1']")
        e0 = E(page, "e_dc1")
        for how in ("esc", "lost"):
            page.evaluate("() => { VT.app.sel.only('edge', 'e_dc1'); VT.app.requestRender(); }")
            h = center_of(page, '#layer-edge-ends .edge-end[data-edge-id="e_dc1"][data-end="to"]')
            check(h is not None, "the end handle is there")
            rc = box(page, c)
            page.mouse.move(h["x"], h["y"])
            page.mouse.down()
            page.mouse.move(rc["cx"], rc["cy"], steps=8)
            check(page.evaluate("() => VT.app.interaction.mode") == "reconnect", f"{how}: a reconnect is under way")
            if how == "esc":
                page.keyboard.press("Escape")
            else:
                lose_lock(page, "e_dc1")
            page.mouse.up()
            quiet(page, 150)
            check(E(page, "e_dc1")["to"]["nodeId"] == b, f"{how}: the line still ends at box B")
            idle(page, f"after the stopped reconnect ({how})")
        check(E(page, "e_dc1")["to"] == e0["to"], "the end is exactly as before")

        step("3. bend: Esc and lock lost write no waypoints")
        page.evaluate("() => VT.app.setEdgeAttr(['e_dc1'], {route: 'ortho'})")
        page.evaluate("([b]) => VT.app.model.apply({type: 'updateNode', id: b, patch: {y: VT.app.model.doc.nodes[b].y + 160}})", [b])
        for how in ("esc", "lost"):
            page.evaluate("() => { VT.app.sel.only('edge', 'e_dc1'); VT.app.requestRender(); }")
            h = center_of(page, '.edge-seg[data-edge-id="e_dc1"]')
            check(h is not None, f"{how}: a segment handle is there")
            page.mouse.move(h["x"], h["y"])
            page.mouse.down()
            page.mouse.move(h["x"] + 40, h["y"] + 40, steps=8)
            check(page.evaluate("() => VT.app.interaction.mode") == "bend", f"{how}: a bend is under way")
            if how == "esc":
                page.keyboard.press("Escape")
            else:
                lose_lock(page, "e_dc1")
            page.mouse.up()
            quiet(page, 150)
            check(not E(page, "e_dc1").get("waypoints"), f"{how}: no waypoints written")
            idle(page, f"after the stopped bend ({how})")

        step("4. table resize, lock lost: the old size comes back")
        click_empty(page)
        tid = create_table(page, 250, 520)
        page.evaluate("id => { VT.app.sel.only('node', id); VT.app.requestRender(); }", tid)
        t0 = N(page, tid)
        h = center_of(page, '.tb-rzh[data-handle="se"]')
        check(h is not None, "the size handle is there")
        page.mouse.move(h["x"], h["y"])
        page.mouse.down()
        page.mouse.move(h["x"] + 90, h["y"] + 40, steps=8)
        check(page.evaluate("() => VT.app.interaction.mode") == "tresize", "a table resize is under way")
        t_mid = N(page, tid)
        check(t_mid["w"] > t0["w"] + 30, f"the table grew while dragging: {t0['w']} -> {t_mid['w']}")
        lose_lock(page, tid)
        page.mouse.move(h["x"] + 150, h["y"] + 80, steps=4)
        page.mouse.up()
        quiet(page, 150)
        t1 = N(page, tid)
        check(t1 == t0, f"the old size is back: {t0} / {t1}")
        idle(page, "after the lost table resize")

        step("5. picture resize, lock lost: the old size comes back")
        click_empty(page)
        page.set_input_files("#attach-input", {"name": "figure.png", "mimeType": "image/png", "buffer": PNG1})
        page.wait_for_function("() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'image')", timeout=8000)
        g = page.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.doc.nodes[i].type === 'image')")
        page.evaluate("id => { VT.app.sel.only('node', id); VT.app.requestRender(); }", g)
        g0 = N(page, g)
        h = center_of(page, f'.rz-handle.rz-se[data-node-id="{g}"]')
        check(h is not None, "the corner handle is there")
        page.mouse.move(h["x"], h["y"])
        page.mouse.down()
        page.mouse.move(h["x"] + 60, h["y"] + 60, steps=8)
        check(page.evaluate("() => VT.app.interaction.mode") == "resize", "a picture resize is under way")
        check(N(page, g)["w"] > g0["w"] + 20, "the picture grew while dragging")
        lose_lock(page, g)
        page.mouse.up()
        quiet(page, 150)
        g1 = N(page, g)
        check(g1 == g0, f"the old size is back: {g0} / {g1}")
        idle(page, "after the lost picture resize")
        shot(page, "s8dc_05_resize")

        step("5b. icon rotation, lock lost: the old angle comes back")
        click_empty(page)
        page.click("#btn-icons")
        page.click('#icon-panel .ip-tab[data-cat="arrow"]')
        page.click('#icon-panel .ip-item[data-icon="arrow_right"]')
        page.click("#icon-panel .ip-close")
        ic = page.evaluate("Object.values(VT.app.model.doc.nodes).find(n => n.type === 'icon').id")
        page.evaluate("id => { VT.app.sel.only('node', id); VT.app.requestRender(); }", ic)
        rot0 = page.evaluate("id => VT.app.model.doc.nodes[id].rot || 0", ic)
        h = center_of(page, f'.node[data-node-id="{ic}"] .rot-handle')
        check(h is not None, "the rotation handle is there")
        bi = box(page, ic)
        page.mouse.move(h["x"], h["y"])
        page.mouse.down()
        page.mouse.move(bi["cx"] + 120, bi["cy"], steps=10)
        check(page.evaluate("() => VT.app.interaction.mode") == "rotate", "a rotation is under way")
        check(page.evaluate("id => VT.app.model.doc.nodes[id].rot || 0", ic) != rot0, "the icon turned while dragging")
        lose_lock(page, ic)
        page.mouse.up()
        quiet(page, 150)
        check(page.evaluate("id => VT.app.model.doc.nodes[id].rot || 0", ic) == rot0, "the old angle is back")
        idle(page, "after the lost rotation")

        step("6. rectangle selection, pointercancel: ends like a release")
        click_empty(page)
        ra = box(page, a)
        page.mouse.move(ra["x"] - 20, ra["y"] - 20)
        page.mouse.down()
        page.mouse.move(ra["x"] + ra["w"] + 20, ra["y"] + ra["h"] + 20, steps=8)
        check(page.evaluate("() => VT.app.interaction.mode") == "marquee", "a rectangle selection is under way")
        pointercancel(page, ra["x"] + ra["w"] + 20, ra["y"] + ra["h"] + 20)
        check(a in page.evaluate("() => VT.app.sel.nodeIds()"), "box A is selected")
        idle(page, "after pointercancel during a rectangle selection")
        page.mouse.up()

        s.check_errors()
    return 0


if __name__ == "__main__":
    sys.exit(run())
