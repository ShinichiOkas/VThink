"""E2E for plan K4a: what a drag does when it is stopped in the middle - Esc, pointercancel, or the lock lost to someone
else (VT.app.onLockLost, what presence calls when another person grabbed the same thing first). Every one of them
puts back what the drag changed (the mode's cancel in web/js/interaction.js; spec A §1.17 「ドラッグの取り消し」).

One person (Alice):
  1. move: lock lost -> the box stops following the pointer, Alice holds no lock, a toast names the winner.
     Esc during a move stops it and puts the box back (later moves do nothing).
     pointercancel does the same (the browser took the pointer away: nothing is finished).
     Two selected boxes: Esc puts both back. Alt+drag (a new avatar): Esc leaves no avatar.
  2. reconnect (a line end dragged onto another box): Esc -> the end goes back; lock lost -> the same.
  3. bend (a segment handle of an orthogonal line): Esc -> no waypoints written; lock lost -> the same.
  4. table resize (a size handle): lock lost -> the old size comes back; Esc -> the same.
  5. picture resize (a corner handle), icon rotation (its handle): lock lost, Esc -> the old size / angle comes back.
  6. rectangle selection: pointercancel ends it like a release (what was inside stays selected).
  7. After every case Alice holds no lock and no gesture is open. No page errors.
  8. A stopped drag leaves no undo step (1i and the step counts): the first Ctrl+Z after it takes back what came before.
     A line from the menu waiting for its click: a change made meanwhile keeps its step after Esc.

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


def depth(page):
    return page.evaluate("() => VT.app.history.um.undoStack.length")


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

        step("1b. move, Esc: the box goes back where it was")
        r = box(page, a)
        b0 = N(page, a)
        page.mouse.move(r["cx"], r["cy"])
        page.mouse.down()
        page.mouse.move(r["cx"] + 30, r["cy"], steps=5)
        check(N(page, a)["x"] > b0["x"] + 10, "the box followed the pointer")
        page.keyboard.press("Escape")
        quiet(page, 100)
        check(page.evaluate("() => VT.app.interaction.mode") is None, "Esc stopped the move")
        check(N(page, a) == b0, f"the box is back: {b0} / {N(page, a)}")
        page.mouse.move(r["cx"] + 80, r["cy"], steps=5)
        page.mouse.up()
        quiet(page, 150)
        b1 = N(page, a)
        check(b1 == b0, f"later moves did not move it: {b0} -> {b1}")
        idle(page, "after Esc during a move")

        step("1c. move, pointercancel: the box goes back where it was")
        r = box(page, a)
        c0 = N(page, a)
        page.mouse.move(r["cx"], r["cy"])
        page.mouse.down()
        page.mouse.move(r["cx"], r["cy"] + 50, steps=5)
        check(N(page, a)["y"] > c0["y"] + 20, "the box followed the pointer")
        pointercancel(page, r["cx"], r["cy"] + 50)
        c1 = N(page, a)
        check(c1 == c0, f"the box is back: {c0} / {c1}")
        idle(page, "after pointercancel during a move")
        page.mouse.move(r["cx"], r["cy"] + 150, steps=5)
        page.mouse.up()
        quiet(page, 150)
        check(N(page, a) == c0, "later moves do nothing")
        idle(page, "after the release that followed")

        step("1d. move of two selected boxes, Esc: both go back")
        a2 = make_box(page, 300, 450, "box A2")
        page.evaluate("([x, y]) => { VT.app.sel.only('node', x); VT.app.sel.add('node', y); VT.app.requestRender(); }", [a, a2])
        r = box(page, a)
        d0, d20 = N(page, a), N(page, a2)
        page.mouse.move(r["cx"], r["cy"])
        page.mouse.down()
        page.mouse.move(r["cx"] + 60, r["cy"] + 20, steps=6)
        check(N(page, a2)["x"] > d20["x"] + 20, "the second box moved with it")
        page.keyboard.press("Escape")
        quiet(page, 100)
        page.mouse.up()
        quiet(page, 150)
        check(N(page, a) == d0 and N(page, a2) == d20, f"both are back: {d0} {d20} / {N(page, a)} {N(page, a2)}")
        idle(page, "after Esc during a move of two boxes")

        step("1e. Alt+drag (a new avatar), Esc: no avatar is left")
        click_empty(page)
        n_before = page.evaluate("() => Object.keys(VT.app.model.doc.nodes).length")
        n_steps = depth(page)
        r = box(page, a)
        page.mouse.move(r["cx"], r["cy"])
        page.keyboard.down("Alt")
        page.mouse.down()
        page.mouse.move(r["cx"] + 70, r["cy"] + 70, steps=6)
        page.keyboard.up("Alt")
        check(page.evaluate("() => Object.keys(VT.app.model.doc.nodes).length") == n_before + 1, "an avatar is being dragged out")
        page.keyboard.press("Escape")
        quiet(page, 100)
        page.mouse.up()
        quiet(page, 150)
        check(page.evaluate("() => Object.keys(VT.app.model.doc.nodes).length") == n_before, "no avatar is left")
        check(N(page, a) == d0, "the original stays")
        check(depth(page) == n_steps, f"no undo step was added: {n_steps} -> {depth(page)}")
        idle(page, "after Esc during an Alt+drag")

        step("1f. a box of a grid group, Esc: drawn and stored positions and the group are as before")
        click_empty(page)
        ks = [make_box(page, 950, 120, "k1"), make_box(page, 1180, 330, "k2"), make_box(page, 1000, 420, "k3")]
        page.evaluate("ids => { VT.app.sel.clear(); ids.forEach(i => VT.app.sel.add('node', i)); VT.app.requestRender(); }", ks)
        page.keyboard.press("Control+g")
        gk = page.evaluate("id => VT.app.model.doc.nodes[id].parent", ks[0])
        check(gk is not None, "the three boxes are in a group")
        click_empty(page)
        rk = box(page, ks[0])
        page.mouse.click(rk["cx"], rk["cy"])
        page.wait_for_selector("#layout-bar", state="visible")
        page.click('#layout-bar button[data-layout="grid"]')
        page.wait_for_function("g => VT.app.model.doc.nodes[g].layoutActive === 'grid'", arg=gk)
        quiet(page, 400)
        KS = "ids => ids.map(i => { const n = VT.app.model.doc.nodes[i]; return [n.x, n.y, n.sx, n.sy, n.parent]; })"
        k0 = page.evaluate(KS, ks)
        check(k0[1][0] != k0[1][2] or k0[1][1] != k0[1][3], f"the grid draws k2 away from its stored position: {k0[1]}")
        n_steps = depth(page)
        rk = box(page, ks[1])
        page.mouse.move(rk["cx"], rk["cy"])
        page.mouse.down()
        page.mouse.move(rk["cx"] + 160, rk["cy"] + 140, steps=8)
        check(page.evaluate("() => VT.app.interaction.mode") == "move", "a move out of the grid is under way")
        page.keyboard.press("Escape")
        quiet(page, 100)
        page.mouse.up()
        quiet(page, 400)
        check(page.evaluate(KS, ks) == k0, f"all as before: {k0} / {page.evaluate(KS, ks)}")
        check(depth(page) == n_steps, f"no undo step was added: {n_steps} -> {depth(page)}")
        idle(page, "after Esc during a move in a grid group")

        step("1g. a new line from a box's handle, Esc: no line, no box")
        click_empty(page)
        cnt = "() => [Object.keys(VT.app.model.doc.nodes).length, Object.keys(VT.app.model.doc.edges).length]"
        n0 = page.evaluate(cnt)
        ra = box(page, a)
        page.mouse.move(ra["cx"], ra["cy"], steps=3)
        hs = center_of(page, f'.handle[data-node-id="{a}"][data-anchor="s"]')
        check(hs is not None, "the handle is there")
        page.mouse.move(hs["x"], hs["y"])
        page.mouse.down()
        page.mouse.move(hs["x"] + 40, hs["y"] + 120, steps=8)
        check(page.evaluate("() => VT.app.interaction.mode") == "link", "a line is being drawn")
        page.keyboard.press("Escape")
        quiet(page, 100)
        page.mouse.up()
        quiet(page, 150)
        check(page.evaluate(cnt) == n0, f"nothing was added: {n0} / {page.evaluate(cnt)}")
        check(page.evaluate("() => VT.app.ui.tempLine") is None, "no line follows the pointer")
        idle(page, "after Esc while drawing a line")

        step("1h. pan (right drag), Esc: the view goes back and no menu opens")
        cam = "() => [VT.app.camera.x, VT.app.camera.y]"
        v0 = page.evaluate(cam)
        page.mouse.move(1150, 750)
        page.mouse.down(button="right")
        page.mouse.move(1000, 670, steps=6)
        check(page.evaluate(cam) != v0, "the view moved while dragging")
        page.keyboard.press("Escape")
        quiet(page, 100)
        page.mouse.up(button="right")
        quiet(page, 150)
        check(page.evaluate(cam) == v0, f"the view is back: {v0} / {page.evaluate(cam)}")
        check(page.evaluate("() => !document.querySelector('.ctx-menu, #ctxmenu, .context-menu')"), "no menu opened")
        idle(page, "after Esc during a pan")

        step("1i. a stopped move leaves no undo step: the first Ctrl+Z after it takes back the move before")
        click_empty(page)
        u = make_box(page, 300, 650, "box U")
        click_empty(page)

        def drag(nid, dx, dy, stop=None):
            ru = box(page, nid)
            page.mouse.move(ru["cx"], ru["cy"])
            page.mouse.down()
            page.mouse.move(ru["cx"] + dx, ru["cy"] + dy, steps=5)
            if stop == "esc":
                page.keyboard.press("Escape")
                quiet(page, 100)
            elif stop == "cancel":
                pointercancel(page, ru["cx"] + dx, ru["cy"] + dy)
            page.mouse.up()
            quiet(page, 150)

        u0 = N(page, u)
        drag(u, 60, 0)
        u1 = N(page, u)
        check(u1["x"] > u0["x"] + 30, f"the first move moved it: {u0} -> {u1}")
        for how in ("esc", "cancel"):
            n_steps = depth(page)
            drag(u, 0, 60, how)
            check(N(page, u) == u1, f"{how}: the box is back after the stopped move: {u1} / {N(page, u)}")
            check(depth(page) == n_steps, f"{how}: no undo step was added: {n_steps} -> {depth(page)}")
        page.keyboard.press("Control+z")
        quiet(page, 150)
        check(N(page, u) == u0, f"the first Ctrl+Z takes back the move before: {u0} / {N(page, u)}")
        page.keyboard.press("Control+y")
        quiet(page, 150)
        check(N(page, u) == u1, f"Ctrl+Y does it again: {u1} / {N(page, u)}")
        drag(u, 0, 40, "esc")
        drag(u, 0, -50)
        u2 = N(page, u)
        check(u2["y"] < u1["y"] - 20, f"a new move after the stopped one moved it: {u1} -> {u2}")
        page.keyboard.press("Control+z")
        quiet(page, 150)
        check(N(page, u) == u1, f"Ctrl+Z takes back only the new move: {u1} / {N(page, u)}")
        page.keyboard.press("Control+z")
        quiet(page, 150)
        check(N(page, u) == u0, f"the next Ctrl+Z takes back the first move: {u0} / {N(page, u)}")
        idle(page, "after the undo of moves around stopped ones")
        ru = box(page, u)
        page.evaluate("([id, x, y]) => VT.app.interaction.startLinkFrom(id, x, y)", [u, ru["cx"] + 40, ru["cy"] + 80])
        check(page.evaluate("() => VT.app.interaction.mode") == "link", "a line from the menu waits for a click")
        page.evaluate("id => VT.app.model.apply({type: 'updateNode', id, patch: {x: VT.app.model.doc.nodes[id].x + 25}})", u)
        u3 = N(page, u)
        page.keyboard.press("Escape")
        quiet(page, 100)
        check(page.evaluate("() => VT.app.interaction.mode") is None, "Esc stopped the waiting line")
        check(N(page, u) == u3, "the change made meanwhile stays")
        page.keyboard.press("Control+z")
        quiet(page, 150)
        check(N(page, u) == u0, f"Ctrl+Z takes back the change made while the line waited: {u0} / {N(page, u)}")
        idle(page, "after Esc on a waiting line")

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
            n_steps = depth(page)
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
            check(depth(page) == n_steps, f"{how}: no undo step was added: {n_steps} -> {depth(page)}")
            idle(page, f"after the stopped reconnect ({how})")
        check(E(page, "e_dc1")["to"] == e0["to"], "the end is exactly as before")

        step("3. bend: Esc and lock lost write no waypoints")
        page.evaluate("() => VT.app.setEdgeAttr(['e_dc1'], {route: 'ortho'})")
        page.evaluate("([b]) => VT.app.model.apply({type: 'updateNode', id: b, patch: {y: VT.app.model.doc.nodes[b].y + 160}})", [b])
        for how in ("esc", "lost"):
            page.evaluate("() => { VT.app.sel.only('edge', 'e_dc1'); VT.app.requestRender(); }")
            h = center_of(page, '.edge-seg[data-edge-id="e_dc1"]')
            check(h is not None, f"{how}: a segment handle is there")
            n_steps = depth(page)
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
            check(depth(page) == n_steps, f"{how}: no undo step was added: {n_steps} -> {depth(page)}")
            idle(page, f"after the stopped bend ({how})")

        step("4. table resize, lock lost: the old size comes back")
        click_empty(page)
        tid = create_table(page, 250, 520)
        page.evaluate("id => { VT.app.sel.only('node', id); VT.app.requestRender(); }", tid)
        t0 = N(page, tid)
        n_steps = depth(page)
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
        check(depth(page) == n_steps, f"no undo step was added: {n_steps} -> {depth(page)}")
        idle(page, "after the lost table resize")

        step("4b. table resize, Esc: the old size comes back")
        page.evaluate("id => { VT.app.sel.only('node', id); VT.app.requestRender(); }", tid)
        h = center_of(page, '.tb-rzh[data-handle="se"]')
        page.mouse.move(h["x"], h["y"])
        page.mouse.down()
        page.mouse.move(h["x"] + 90, h["y"] + 40, steps=8)
        check(N(page, tid)["w"] > t0["w"] + 30, "the table grew while dragging")
        page.keyboard.press("Escape")
        quiet(page, 100)
        page.mouse.move(h["x"] + 150, h["y"] + 80, steps=4)
        page.mouse.up()
        quiet(page, 150)
        check(N(page, tid) == t0, f"the old size is back: {t0} / {N(page, tid)}")
        idle(page, "after Esc during a table resize")

        step("4c. column width, Esc: the old width comes back")
        cw0 = page.evaluate("id => JSON.stringify(VT.app.model.doc.nodes[id]._g.cw)", tid)
        n_steps = depth(page)
        hc = center_of(page, '[data-tb="cres"][data-idx="2"]')
        check(hc is not None, "a column boundary is there")
        page.mouse.move(hc["x"], hc["y"])
        page.mouse.down()
        page.mouse.move(hc["x"] + 50, hc["y"], steps=6)
        check(page.evaluate("() => VT.app.interaction.mode") == "tres", "a column resize is under way")
        check(page.evaluate("id => JSON.stringify(VT.app.model.doc.nodes[id]._g.cw)", tid) != cw0, "the column grew while dragging")
        page.keyboard.press("Escape")
        quiet(page, 100)
        page.mouse.up()
        quiet(page, 150)
        check(page.evaluate("id => JSON.stringify(VT.app.model.doc.nodes[id]._g.cw)", tid) == cw0, "the old width is back")
        check(depth(page) == n_steps, f"no undo step was added: {n_steps} -> {depth(page)}")
        idle(page, "after Esc during a column resize")

        step("5. picture resize, lock lost: the old size comes back")
        click_empty(page)
        page.set_input_files("#attach-input", {"name": "figure.png", "mimeType": "image/png", "buffer": PNG1})
        page.wait_for_function("() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'image')", timeout=8000)
        g = page.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.doc.nodes[i].type === 'image')")
        page.evaluate("id => { VT.app.sel.only('node', id); VT.app.requestRender(); }", g)
        g0 = N(page, g)
        h = center_of(page, f'.rz-handle.rz-se[data-node-id="{g}"]')
        n_steps = depth(page)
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
        check(depth(page) == n_steps, f"no undo step was added: {n_steps} -> {depth(page)}")
        idle(page, "after the lost picture resize")
        page.evaluate("id => { VT.app.sel.only('node', id); VT.app.requestRender(); }", g)
        h = center_of(page, f'.rz-handle.rz-se[data-node-id="{g}"]')
        n_steps = depth(page)
        page.mouse.move(h["x"], h["y"])
        page.mouse.down()
        page.mouse.move(h["x"] + 60, h["y"] + 60, steps=8)
        check(N(page, g)["w"] > g0["w"] + 20, "the picture grew while dragging (Esc)")
        page.keyboard.press("Escape")
        quiet(page, 100)
        page.mouse.up()
        quiet(page, 150)
        check(N(page, g) == g0, f"Esc: the old size is back: {g0} / {N(page, g)}")
        check(depth(page) == n_steps, f"Esc: no undo step was added: {n_steps} -> {depth(page)}")
        idle(page, "after Esc during a picture resize")
        page.evaluate("id => { VT.app.sel.only('node', id); VT.app.requestRender(); }", g)
        h = center_of(page, f'.rz-handle.rz-se[data-node-id="{g}"]')
        n_steps = depth(page)
        page.mouse.move(h["x"], h["y"])
        page.mouse.down()
        page.mouse.move(h["x"] + 60, h["y"] + 60, steps=8)
        check(N(page, g)["w"] > g0["w"] + 20, "the picture grew while dragging (pointercancel)")
        pointercancel(page, h["x"] + 60, h["y"] + 60)
        check(N(page, g) == g0, f"pointercancel: the old size is back: {g0} / {N(page, g)}")
        check(depth(page) == n_steps, f"pointercancel: no undo step was added: {n_steps} -> {depth(page)}")
        idle(page, "after pointercancel during a picture resize")
        page.mouse.up()
        quiet(page, 150)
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
        n_steps = depth(page)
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
        check(depth(page) == n_steps, f"no undo step was added: {n_steps} -> {depth(page)}")
        idle(page, "after the lost rotation")
        page.evaluate("id => { VT.app.sel.only('node', id); VT.app.requestRender(); }", ic)
        h = center_of(page, f'.node[data-node-id="{ic}"] .rot-handle')
        n_steps = depth(page)
        page.mouse.move(h["x"], h["y"])
        page.mouse.down()
        page.mouse.move(bi["cx"] + 120, bi["cy"], steps=10)
        check(page.evaluate("id => VT.app.model.doc.nodes[id].rot || 0", ic) != rot0, "the icon turned while dragging (Esc)")
        page.keyboard.press("Escape")
        quiet(page, 100)
        page.mouse.up()
        quiet(page, 150)
        check(page.evaluate("id => VT.app.model.doc.nodes[id].rot || 0", ic) == rot0, "Esc: the old angle is back")
        check(depth(page) == n_steps, f"Esc: no undo step was added: {n_steps} -> {depth(page)}")
        idle(page, "after Esc during a rotation")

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
