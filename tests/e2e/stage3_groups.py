"""Stage 3 E2E: groups (囲み) and avatars (化身), two people, the way they really use it.

Alice draws 3 boxes, groups 2 with Shift+click + Ctrl+G, drags the group (children and
lines follow), nests it in a bigger group, drags a box out, makes an avatar (Ctrl+D) and
drags it into a group, edits the text of one avatar (all change). Bob watches live and sees
the locks (on every avatar while Alice edits; on the group while she moves it). Finally the
host restarts and everything is still there.

Run: .venv\\Scripts\\python tests/e2e/stage3_groups.py
Screenshots go to tests/e2e/out/s3_*.png.
"""
import shutil
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

from host import Host, console_text, join, restart_noise
from lib import page_state, wait_page_saved
from stage1_smoke import OUT, check, edges, nodes, step, wait_editor

errors = []
SHEET = "groups"


def shot(page, name):
    p = OUT / f"s3_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {console_text(m)}") if m.type == "error" else None)


def make_box(page, x, y, text):
    page.mouse.dblclick(x, y)
    wait_editor(page)
    page.keyboard.type(text)
    page.keyboard.press("Enter")
    return node_id(page, text)


def node_id(page, text):
    """id of the (first) box showing `text`."""
    return page.evaluate(
        """t => { const m = VT.app.model; const ids = Object.keys(m.doc.nodes).sort();
                  return ids.find(i => m.doc.nodes[i].type !== 'group' && m.textOf(i) === t) || null; }""", text)


def box(page, nid):
    """Screen rect of a box (or a group outline) by id."""
    return page.evaluate(
        """id => { const e = document.querySelector(`.node[data-node-id="${id}"] .box`) ||
                            document.querySelector(`.group[data-node-id="${id}"] .group-outline`);
                   if (!e) return null; const r = e.getBoundingClientRect();
                   return {x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2}; }""", nid)


def title_center(page, gid):
    return page.evaluate(
        """id => { const r = document.querySelector(`.group[data-node-id="${id}"] .group-title-bg`).getBoundingClientRect();
                   return {x: r.x + Math.min(30, r.width / 2), y: r.y + r.height / 2}; }""", gid)


def groups(page):
    return page.evaluate("() => Array.from(document.querySelectorAll('#layer-groups .group')).map(g => g.dataset.nodeId)")


def parent(page, nid):
    return page.evaluate("id => { const n = VT.app.model.doc.nodes[id]; return n ? n.parent : null; }", nid)


def wpos(page, nid):
    return page.evaluate("id => { const n = VT.app.model.doc.nodes[id]; return n ? {x: n.x, y: n.y} : null; }", nid)


def text_of(page, nid):
    return page.evaluate("id => VT.app.model.textOf(id)", nid)


def label_of(page, nid):
    return page.evaluate("""id => document.querySelector(`.node[data-node-id="${id}"] .label`).textContent.replace(/\\u200b/g, '')""", nid)


def mark_of(page, nid):
    """Text of the avatar mark on a box, or None when hidden."""
    return page.evaluate("""id => { const m = document.querySelector(`.node[data-node-id="${id}"] .avatar-mark`);
                               return m && m.style.display !== 'none' ? m.querySelector('text').textContent : null; }""", nid)


def drag(page, x1, y1, x2, y2, steps=15, release=True):
    page.mouse.move(x1, y1, steps=3)
    page.mouse.down()
    page.mouse.move(x2, y2, steps=steps)
    if release:
        page.mouse.up()


def tiny_png():
    import struct
    import zlib
    w, h = 90, 60
    raw = b"".join(b"\x00" + b"".join(bytes((200, 60, 60) if x < 45 else (60, 60, 200)) for x in range(w)) for y in range(h))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def click_empty(page):
    page.mouse.click(1200, 120)


def wait_js(page, expr, arg=None, timeout=30000):
    page.wait_for_function(expr, arg=arg, timeout=timeout)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s3g-")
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

            step("Alice makes 3 boxes and a line from 'idea A' to 'idea C'")
            a = make_box(pa, 300, 260, "idea A")
            b = make_box(pa, 520, 260, "idea B")
            c = make_box(pa, 420, 520, "idea C")
            ba, bc = box(pa, a), box(pa, c)
            pa.mouse.move(ba["cx"], ba["cy"], steps=3)
            hs = pa.evaluate(f"""() => {{ const r = document.querySelector('.handle[data-node-id="{a}"][data-anchor="s"]').getBoundingClientRect();
                                       return {{x: r.x + r.width / 2, y: r.y + r.height / 2}}; }}""")
            drag(pa, hs["x"], hs["y"], bc["cx"], bc["cy"], steps=12)
            check(len(edges(pa)) == 1, "1 line A -> C")
            wait_js(pb, "() => document.querySelectorAll('#layer-nodes .node').length === 3 && document.querySelectorAll('#layer-edges .edge').length === 1")

            step("Alice clicks A, Shift+clicks B, presses Ctrl+G -> a group outline around A and B")
            click_empty(pa)
            pa.mouse.click(box(pa, a)["cx"], box(pa, a)["cy"])
            pa.keyboard.down("Shift")
            pa.mouse.click(box(pa, b)["cx"], box(pa, b)["cy"])
            pa.keyboard.up("Shift")
            check(pa.evaluate("VT.app.selectedNodeIds().length") == 2, "2 boxes selected")
            pa.keyboard.press("Control+g")
            gs = groups(pa)
            check(len(gs) == 1, f"1 group outline drawn {gs}")
            g1 = gs[0]
            check(parent(pa, a) == g1 and parent(pa, b) == g1 and parent(pa, c) == "root", "A and B are in the group, C is not")
            go, ra, rb = box(pa, g1), box(pa, a), box(pa, b)
            check(go["x"] < ra["x"] and go["y"] < ra["y"] and go["x"] + go["w"] > rb["x"] + rb["w"] and go["y"] + go["h"] > rb["y"] + rb["h"],
                  f"outline encloses A and B with padding {go}")
            check(pa.evaluate(f"""document.querySelector('.group[data-node-id="{g1}"] .group-title').textContent""") == "no name", "default title 'no name'")
            wait_js(pb, "id => !!document.querySelector(`.group[data-node-id=\"${id}\"]`)", g1)
            check(True, "Bob sees the group")
            shot(pa, "01_grouped")

            step("Alice double-clicks the group's title and renames it 'Cluster 1'")
            t = title_center(pa, g1)
            pa.mouse.dblclick(t["x"], t["y"])
            wait_editor(pa)
            pa.keyboard.press("Control+a")
            pa.keyboard.type("Cluster 1")
            pa.keyboard.press("Enter")
            check(text_of(pa, g1) == "Cluster 1", "title changed")
            wait_js(pb, "id => document.querySelector(`.group[data-node-id=\"${id}\"] .group-title`).textContent === 'Cluster 1'", g1)
            check(True, "Bob sees the new title")

            step("Alice drags the group by its title by (+120, +40) -> A, B and the line follow; C stays")
            pa0, pb0, pc0 = wpos(pa, a), wpos(pa, b), wpos(pa, c)
            e0 = edges(pa)[0]
            t = title_center(pa, g1)
            drag(pa, t["x"], t["y"], t["x"] + 120, t["y"] + 40, steps=15)
            pa1, pb1 = wpos(pa, a), wpos(pa, b)
            check(abs(pa1["x"] - pa0["x"] - 120) < 1 and abs(pa1["y"] - pa0["y"] - 40) < 1, f"A moved with the group {pa0} -> {pa1}")
            check(abs(pb1["x"] - pb0["x"] - 120) < 1 and abs(pb1["y"] - pb0["y"] - 40) < 1, "B moved with the group")
            check(wpos(pa, c) == pc0, "C did not move")
            e1 = edges(pa)[0]
            check(abs(e1["x1"] - e0["x1"]) > 20, "the line's end at A followed")
            check(parent(pa, a) == g1 and parent(pa, b) == g1, "A and B still in the group after the drag")
            wait_js(pb, "([id, x, y]) => { const n = VT.app.model.doc.nodes[id]; return n && Math.abs(n.x - x) < 0.5 && Math.abs(n.y - y) < 0.5; }", [a, pa1["x"], pa1["y"]])
            check(True, "Bob sees A where Alice dropped the group")
            shot(pb, "02_bob_sees_group_moved")

            step("Alice selects the group (title) + Shift+clicks C, Ctrl+G -> a nested group")
            click_empty(pa)
            t = title_center(pa, g1)
            pa.mouse.click(t["x"], t["y"])
            pa.keyboard.down("Shift")
            pa.mouse.click(box(pa, c)["cx"], box(pa, c)["cy"])
            pa.keyboard.up("Shift")
            pa.keyboard.press("Control+g")
            gs = groups(pa)
            check(len(gs) == 2, f"2 groups {gs}")
            g2 = [g for g in gs if g != g1][0]
            check(parent(pa, g1) == g2 and parent(pa, c) == g2 and parent(pa, a) == g1, "group 1 and C are inside group 2; A still in group 1")
            o1, o2 = box(pa, g1), box(pa, g2)
            check(o2["x"] < o1["x"] and o2["y"] < o1["y"] and o2["x"] + o2["w"] > o1["x"] + o1["w"], "outer outline encloses the inner one")
            wait_js(pb, "() => document.querySelectorAll('#layer-groups .group').length === 2")
            check(pb.evaluate(f"VT.app.model.doc.nodes['{g1}'].parent") == g2, "Bob sees the nesting")
            shot(pa, "03_nested")

            step("Alice drags B out of both groups to empty space -> B leaves; outlines shrink")
            rb = box(pa, b)
            o1_before = box(pa, g1)
            drag(pa, rb["cx"], rb["cy"], 1000, 620, steps=20, release=False)
            mid = box(pa, g1)
            check(abs(mid["x"] - o1_before["x"]) < 1 and abs(mid["w"] - o1_before["w"]) < 1 and abs(mid["h"] - o1_before["h"]) < 1,
                  "while B is dragged away, group 1's outline stays put (frozen at drag start)")
            check(pa.evaluate("document.querySelectorAll('.group.drop-target').length") == 0, "no group is highlighted as a drop target outside")
            shot(pa, "04a_dragging_out")
            pa.mouse.up()
            check(parent(pa, b) == "root", "B is on the sheet (root) now")
            check(parent(pa, a) == g1, "A stays in group 1")
            check(box(pa, g1)["w"] < o1_before["w"] - 50, "group 1's outline shrank to A")
            wait_js(pb, "id => VT.app.model.doc.nodes[id].parent === 'root'", b)
            check(True, "Bob sees B outside")
            shot(pa, "04_dragged_out")

            step("Alice selects B, Ctrl+D -> an avatar of B; mark shows 2 on both")
            click_empty(pa)
            pa.mouse.click(box(pa, b)["cx"], box(pa, b)["cy"])
            pa.keyboard.press("Control+d")
            av = pa.evaluate(f"VT.app.avatarsOf('{b}').filter(i => i !== '{b}')[0]")
            check(av is not None, "avatar created")
            check(mark_of(pa, b) == "2" and mark_of(pa, av) == "2", "both show the avatar mark '2'")
            check(label_of(pa, av) == "idea B", "the avatar shows the same text")

            step("Alice drags the avatar into group 1 -> it joins group 1, B stays on the sheet")
            rv, o1 = box(pa, av), box(pa, g1)
            drag(pa, rv["cx"], rv["cy"], o1["x"] + o1["w"] - 12, o1["y"] + o1["h"] - 10, steps=20, release=False)
            wait_js(pa, "id => !!document.querySelector(`.group[data-node-id=\"${id}\"].drop-target`)", g1)
            check(True, "group 1 is highlighted (dashed) as the drop target while the avatar hovers inside it")
            shot(pa, "05a_drop_target")
            pa.mouse.up()
            check(pa.evaluate("document.querySelectorAll('.group.drop-target').length") == 0, "highlight gone after the drop")
            check(parent(pa, av) == g1, f"avatar is in group 1 (parent {parent(pa, av)})")
            check(parent(pa, b) == "root", "the original B is still on the sheet")
            wait_js(pb, "([id, g]) => VT.app.model.doc.nodes[id] && VT.app.model.doc.nodes[id].parent === g", [av, g1])
            check(mark_of(pb, b) == "2" and mark_of(pb, av) == "2", "Bob sees the mark '2' on both avatars")
            shot(pa, "05_avatar_in_group")

            step("Alice edits B's text -> while she types, Bob sees locks on BOTH avatars and can't edit either")
            rb = box(pa, b)
            pa.mouse.dblclick(rb["cx"], rb["cy"])
            wait_editor(pa)
            pa.keyboard.press("Control+a")
            pa.keyboard.type("idea B2")
            wait_js(pb, "() => document.querySelectorAll('#layer-locks .lock-outline').length === 2")
            locked = sorted(pb.evaluate("() => Array.from(document.querySelectorAll('#layer-locks .lock-outline')).map(e => e.dataset.nodeId)"))
            check(locked == sorted([b, av]), f"Bob sees the lock on both avatars {locked}")
            labels = pb.evaluate("() => Array.from(document.querySelectorAll('#layer-locks .lock-label')).map(t => t.textContent)")
            check(all(l.startswith("Alice") and "編集中" in l for l in labels), f"lock tags say Alice is editing {labels}")
            wait_js(pb, "([id, t]) => VT.app.model.textOf(id) === t", [av, "idea B2"])
            check(label_of(pb, av) == "idea B2", "Bob already sees the avatar's text change while Alice types")
            rva = box(pb, av)
            pb.evaluate("() => { document.getElementById('toast').textContent = ''; }")
            pb.mouse.dblclick(rva["cx"], rva["cy"])
            wait_js(pb, "() => document.getElementById('toast').textContent.includes('Alice')", timeout=30000)  # the refusal toast (text cleared before the action: a stale or already-faded toast cannot satisfy or miss this)
            check(pb.evaluate("document.getElementById('editor').style.display") == "none", "Bob cannot open the editor on the other avatar")
            shot(pb, "06_bob_sees_locks_on_both_avatars")
            pa.keyboard.press("Enter")
            check(label_of(pa, b) == "idea B2" and label_of(pa, av) == "idea B2", "both avatars show 'idea B2' for Alice")
            wait_js(pb, "() => document.querySelectorAll('#layer-locks .lock-outline').length === 0")
            check(True, "locks gone after Enter")

            step("Bob edits the avatar inside the group -> the original changes too")
            pb.wait_for_selector("#toast", state="hidden")
            rva = box(pb, av)
            pb.mouse.dblclick(rva["cx"], rva["cy"])
            wait_editor(pb)
            pb.keyboard.press("End")
            pb.keyboard.type("!")
            pb.keyboard.press("Enter")
            wait_js(pa, "([id, t]) => VT.app.model.textOf(id) === t", [b, "idea B2!"])
            check(label_of(pa, b) == "idea B2!", "Alice's original B shows Bob's edit")

            step("Alice clicks the avatar mark on B -> the view jumps to the other avatar and selects it")
            mk = pa.evaluate(f"""() => {{ const r = document.querySelector('.node[data-node-id="{b}"] .avatar-mark circle').getBoundingClientRect();
                                       return {{x: r.x + r.width / 2, y: r.y + r.height / 2}}; }}""")
            pa.mouse.click(mk["x"], mk["y"])
            check(pa.evaluate("VT.app.selectedNodeIds()") == [av], "the other avatar is selected")
            rv = box(pa, av)
            check(abs(rv["cx"] - 640) < 3 and abs(rv["cy"] - 400) < 3, f"and centered in the view {rv}")
            shot(pa, "07_jumped_to_avatar")

            step("Alice grabs group 1 (mouse held) -> Bob sees the lock on the group and can't drag A inside it")
            t = title_center(pa, g1)
            drag(pa, t["x"], t["y"], t["x"] + 30, t["y"] + 30, steps=8, release=False)
            wait_js(pb, "id => Array.from(document.querySelectorAll('#layer-locks .lock-outline')).some(e => e.dataset.nodeId === id)", g1)
            check(True, "Bob sees Alice's lock on the group")
            # The lock (awareness) can reach Bob before the last doc updates of Alice's live drag do (separate channels; under load
            # they can lag): wait until Bob's A is where Alice's A is, so `before` is the settled position, not a mid-drag one.
            apos = wpos(pa, a)
            wait_js(pb, "([id, x, y]) => { const n = VT.app.model.doc.nodes[id]; return n && Math.abs(n.x - x) < 0.5 && Math.abs(n.y - y) < 0.5; }", [a, apos["x"], apos["y"]], timeout=15000)
            before = wpos(pb, a)
            # A as seen by Bob; Bob's camera was never moved
            ra_b = box(pb, a)
            gx, gy = ra_b["x"] + 18, ra_b["cy"]  # left part of A: the avatar dropped next to it overlaps the right part
            pb.mouse.move(gx, gy, steps=3)
            pb.evaluate("() => { document.getElementById('toast').textContent = ''; }")
            pb.mouse.down()
            # the refusal toast is shown on the press; read it right then (it fades after ~1.8 s, which a slow drag could outlast)
            wait_js(pb, "() => { const t = document.getElementById('toast'); return t.textContent.includes('Alice') && t.textContent.includes('グループ'); }", timeout=30000)
            check(True, f"Bob is told why: {pb.inner_text('#toast')!r}")
            pb.mouse.move(gx + 150, gy + 150, steps=10)
            pb.mouse.up()
            after = wpos(pb, a)
            check(abs(after["x"] - before["x"]) < 0.5 and abs(after["y"] - before["y"]) < 0.5,
                  f"A did not move on Bob's side (before {before}, after {after}, Alice's A {wpos(pa, a)}: a delta of ~30 px = late sync of Alice's drag, ~150 px = the lock was bypassed)")
            shot(pb, "08_bob_sees_group_lock")
            pa.mouse.up()
            check(parent(pa, g1) == g2, "group 1 moved a little inside group 2 stays in group 2")
            wait_js(pb, "() => document.querySelectorAll('#layer-locks .lock-outline').length === 0")

            step("Alice deletes the avatar in group 1 -> B keeps its content, the mark disappears")
            click_empty(pa)
            pa.mouse.click(box(pa, av)["cx"], box(pa, av)["cy"])
            pa.keyboard.press("Delete")
            check(pa.evaluate(f"!VT.app.model.doc.nodes['{av}']"), "avatar removed")
            check(text_of(pa, b) == "idea B2!" and mark_of(pa, b) is None, "B keeps its text, no mark")
            check(parent(pa, a) == g1, "group 1 still holds A")

            step("Ctrl+D then Ctrl+Shift+D -> the copy gets its own content (editing it no longer changes B)")
            pa.mouse.click(box(pa, b)["cx"], box(pa, b)["cy"])
            pa.keyboard.press("Control+d")
            av2 = pa.evaluate("VT.app.selectedNodeIds()[0]")
            check(mark_of(pa, b) == "2", "avatar again")
            pa.keyboard.press("Control+Shift+d")
            check(mark_of(pa, b) is None and mark_of(pa, av2) is None, "avatar unlinked: no marks")
            check(text_of(pa, av2) == "idea B2!", "copy keeps the text")
            rv = box(pa, av2)
            pa.mouse.dblclick(rv["cx"], rv["cy"])
            wait_editor(pa)
            pa.keyboard.press("Control+a")
            pa.keyboard.type("copy")
            pa.keyboard.press("Enter")
            check(text_of(pa, b) == "idea B2!" and text_of(pa, av2) == "copy", "editing the copy leaves B alone")

            step("Alt+drag C into group 1 -> an avatar of C in group 1, C stays in group 2")
            rc, o1 = box(pa, c), box(pa, g1)
            pa.keyboard.down("Alt")
            drag(pa, rc["cx"], rc["cy"], o1["x"] + 14, o1["y"] + o1["h"] - 10, steps=20)
            pa.keyboard.up("Alt")
            avc = [i for i in pa.evaluate(f"VT.app.avatarsOf('{c}')") if i != c]
            check(len(avc) == 1 and parent(pa, avc[0]) == g1 and parent(pa, c) == g2, f"avatar of C in group 1, C in group 2 ({avc})")
            check(mark_of(pa, c) == "2", "C shows mark 2")
            shot(pa, "09_alt_drag_avatar")

            step("Ctrl+Shift+G on group 2 -> it dissolves; group 1 and C go to the sheet")
            click_empty(pa)
            o2 = box(pa, g2)
            t2 = title_center(pa, g2)
            pa.mouse.click(t2["x"], t2["y"])
            pa.keyboard.press("Control+Shift+g")
            check(g2 not in groups(pa) and parent(pa, g1) == "root" and parent(pa, c) == "root", "group 2 gone, its children on the sheet")
            pa.keyboard.press("Control+z")
            check(g2 in groups(pa) and parent(pa, g1) == g2, "Ctrl+Z brings group 2 back")
            wait_js(pb, "id => !!document.querySelector(`.group[data-node-id=\"${id}\"]`)", g2)
            shot(pb, "10_bob_final")

            step("restart the host server -> groups, nesting and avatars are still there")
            final = pa.evaluate("""() => { const m = VT.app.model; const r = {};
                for (const id in m.doc.nodes) { const n = m.doc.nodes[id]; r[id] = {parent: n.parent, type: n.type, text: m.textOf(id), contentId: n.contentId}; }
                return r; }""")
            want = page_state(pa)
            ca.close()
            cb.close()
            wait_page_saved(host, want)  # the host has written it (a kill does not save)
            host.stop()
            host.start()
            cc = browser.new_context(viewport={"width": 1280, "height": 800})
            pc = cc.new_page()
            watch_errors(pc, "Carol")
            join(pc, url, "Carol")
            wait_js(pc, "() => document.querySelectorAll('#layer-groups .group').length === 2")
            again = pc.evaluate("""() => { const m = VT.app.model; const r = {};
                for (const id in m.doc.nodes) { const n = m.doc.nodes[id]; r[id] = {parent: n.parent, type: n.type, text: m.textOf(id), contentId: n.contentId}; }
                return r; }""")
            check(again == final, "same nodes, parents, texts and shared contents after restart")
            check(mark_of(pc, c) == "2", "avatar mark still '2'")
            shot(pc, "11_after_restart")

            step("Carol drags a marquee around two new boxes and presses Ctrl+G -> they are grouped")
            d = make_box(pc, 900, 150, "idea D")
            e = make_box(pc, 1060, 150, "idea E")
            n_groups = len(groups(pc))
            click_empty(pc)
            drag(pc, 860, 100, 1150, 215, steps=12)
            check(sorted(pc.evaluate("VT.app.selectedNodeIds()")) == sorted([d, e]), "the marquee selected D and E")
            pc.keyboard.press("Control+g")
            check(len(groups(pc)) == n_groups + 1, "a new group appeared")
            check(parent(pc, d) == parent(pc, e) and parent(pc, d) != "root", "D and E share the new group")
            shot(pc, "12_marquee_grouped")

            step("Carol attaches a picture (toolbar), Ctrl+D -> an avatar showing the same picture; Ctrl+Shift+D keeps it")
            png_path = Path(tmp) / "dot.png"
            png_path.write_bytes(tiny_png())
            click_empty(pc)
            with pc.expect_file_chooser() as fc:
                pc.click("#btn-attach")
            fc.value.set_files(str(png_path))
            pc.wait_for_function("document.querySelectorAll('#layer-nodes .att-face.att-image image[data-loaded=\"1\"]').length === 1", timeout=8000)
            im = pc.evaluate("Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.doc.nodes[i].type === 'image')")
            ri = box(pc, im)
            pc.mouse.click(ri["cx"], ri["cy"])
            pc.keyboard.press("Control+d")
            pc.wait_for_function("document.querySelectorAll('#layer-nodes .att-face.att-image image[data-loaded=\"1\"]').length === 2", timeout=8000)
            ims = pc.evaluate("Object.keys(VT.app.model.doc.nodes).filter(i => VT.app.model.doc.nodes[i].type === 'image')")
            check(len(ims) == 2 and all(mark_of(pc, i) == "2" for i in ims), "two image avatars, both marked 2")
            check(pc.evaluate("ids => ids.every(i => document.querySelector(`.node[data-node-id=\"${i}\"]`).lastElementChild.classList.contains('avatar-mark'))", ims),
                  "the mark is drawn on top of the picture")
            pc.keyboard.press("Control+Shift+d")
            check(all(mark_of(pc, i) is None for i in ims), "unlinked: no marks")
            pc.wait_for_function("document.querySelectorAll('#layer-nodes .att-face.att-image image[data-loaded=\"1\"]').length === 2")
            hashes = pc.evaluate("ids => ids.map(i => VT.app.model.doc.contents[VT.app.model.doc.nodes[i].contentId].hash)", ims)
            check(hashes[0] and hashes[0] == hashes[1], "both still have the picture's data after unlinking")
            shot(pc, "13_image_avatars")
            cc.close()

            errs = [e for e in errors if not restart_noise(e)]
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
