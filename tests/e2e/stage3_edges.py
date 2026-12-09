"""Stage 3 E2E: edge labels, arrowheads and fixed anchors, by two people (Alice and Bob).

Alice connects A -> B, double-clicks the line and types a label; Bob sees it at the
line's midpoint, and it follows when B moves. While Alice edits the label Bob sees her
lock and cannot edit it nor change its arrowheads. A cycles the arrowheads
(none -> forward -> backward -> both -> none) for everyone. Dropping a line end on one of the
target box's midpoint handles fixes the end there, even after the box moves.

Run: .venv\\Scripts\\python tests/e2e/stage3_edges.py
Screenshots go to tests/e2e/out/s3e_*.png.
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join
from stage1_smoke import OUT, check, edges, handle_center, node_by_text, step, wait_editor

errors = []
SHEET = "edges"


def shot(page, name):
    p = OUT / f"s3e_{name}.png"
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


def edge_on_screen(page, edge_id):
    for e in edges(page):
        if e["id"] == edge_id:
            return e
    return None


def label_info(page, edge_id):
    """Label text, its background box center on screen, and whether it is shown."""
    return page.evaluate(
        """id => { const g = document.querySelector(`#layer-edges .edge[data-edge-id="${id}"] .edge-label`);
                  if (!g) return null;
                  const r = g.querySelector('.label-bg').getBoundingClientRect();
                  return {text: g.querySelector('.label-text').textContent.replace(/\\u200b/g, ''),
                          shown: getComputedStyle(g).display !== 'none' && r.width > 0,
                          cx: r.x + r.width / 2, cy: r.y + r.height / 2, w: r.width, h: r.height}; }""",
        edge_id)


def wait_label(page, edge_id, text, timeout=5000):
    page.wait_for_function(
        """([id, t]) => { const g = document.querySelector(`#layer-edges .edge[data-edge-id="${id}"] .edge-label`);
                  return g && getComputedStyle(g).display !== 'none'
                      && g.querySelector('.label-text').textContent.replace(/\\u200b/g, '') === t; }""",
        arg=[edge_id, text], timeout=timeout)


def check_label_at_midpoint(page, edge_id, who):
    e = edge_on_screen(page, edge_id)
    lab = label_info(page, edge_id)
    mx, my = e["mx"], e["my"]
    check(lab["shown"] and abs(lab["cx"] - mx) < 1.5 and abs(lab["cy"] - my) < 1.5,
          f"{who}: label '{lab['text']}' centered on the line midpoint ({lab['cx']:.1f},{lab['cy']:.1f}) vs ({mx:.1f},{my:.1f})")
    # the line is drawn under the label background: the background is opaque
    fill = page.evaluate(f"getComputedStyle(document.querySelector('.edge[data-edge-id=\"{edge_id}\"] .label-bg')).fill")
    check(fill not in ("none", "transparent", "rgba(0, 0, 0, 0)"), f"{who}: label has a background ({fill})")


def arrow(page, edge_id):
    """(dir attribute, number of arrowheads drawn) for an edge."""
    return page.evaluate(
        """id => { const a = document.querySelector(`.edge[data-edge-id="${id}"] .arrow`);
                  const d = a.getAttribute('d') || '';
                  return [a.getAttribute('data-dir'), a.style.display === 'none' ? 0 : (d.match(/M/g) || []).length]; }""",
        edge_id)


def wait_arrow(page, edge_id, d, count, timeout=5000):
    page.wait_for_function(
        """([id, d, c]) => { const a = document.querySelector(`.edge[data-edge-id="${id}"] .arrow`);
                  if (!a || a.getAttribute('data-dir') !== d) return false;
                  const n = a.style.display === 'none' ? 0 : ((a.getAttribute('d') || '').match(/M/g) || []).length;
                  return n === c; }""",
        arg=[edge_id, d, count], timeout=timeout)


def model_edge(page, edge_id):
    return page.evaluate("id => VT.app.model.edge(id)", edge_id)


def node_world(page, node_id):
    return page.evaluate("id => VT.app.model.node(id)", node_id)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s3e-")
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

            step("Alice makes boxes A and B and drags a line from A's handle onto B's body")
            make_box(pa, 300, 300, "A")
            make_box(pa, 760, 300, "B")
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
            me = model_edge(pa, eid)
            check(me["from"]["anchor"] == "auto" and me["to"]["anchor"] == "auto", f"dropped on the body: both ends 'auto' {me['from']['anchor']}/{me['to']['anchor']}")
            pb.wait_for_function(f"!!document.querySelector('.edge[data-edge-id=\"{eid}\"]')")

            step("the line has an arrowhead at B (the 'to' end) for Alice and Bob")
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                wait_arrow(p, eid, "forward", 1)
                tip = p.evaluate(f"""() => {{ const a = document.querySelector('.edge[data-edge-id="{eid}"] .arrow');
                    const m = a.getCTM(); const d = a.getAttribute('d').match(/M([-\\d.e]+),([-\\d.e]+)/);
                    const q = new DOMPoint(+d[1], +d[2]).matrixTransform(m); return {{x: q.x, y: q.y}}; }}""")
                e = edge_on_screen(p, eid)
                check(abs(tip["x"] - e["x2"]) < 0.5 and abs(tip["y"] - e["y2"]) < 0.5, f"{who}: arrow tip at the B end of the line")

            step("Alice double-clicks the line -> label editor at the midpoint; Bob sees her lock")
            e = edge_on_screen(pa, eid)
            mx, my = e["mx"], e["my"]
            pa.mouse.dblclick(mx, my)
            wait_editor(pa)
            ed = pa.evaluate("() => { const r = document.getElementById('editor').getBoundingClientRect(); return {cx: r.x + r.width / 2, cy: r.y + r.height / 2}; }")
            check(abs(ed["cx"] - mx) < 2 and abs(ed["cy"] - my) < 2, f"editor sits on the line midpoint ({ed['cx']:.0f},{ed['cy']:.0f})")
            pb.wait_for_function(f"Array.from(document.querySelectorAll('#layer-locks .lock-tag[data-edge-id=\"{eid}\"] .lock-label')).some(t => t.textContent.startsWith('Alice') && t.textContent.includes('編集中'))")
            col_a = pa.evaluate("VT.app.user.color")
            stroke = pb.evaluate(f"document.querySelector('#layer-locks .lock-outline[data-edge-id=\"{eid}\"]').getAttribute('stroke')")
            check(stroke == col_a, f"Bob sees the label outlined in Alice's color {stroke}")
            pa.keyboard.type("原")
            pb.wait_for_function(f"VT.app.model.edge('{eid}').label === '原'")
            check(True, "Bob receives Alice's label while she types")
            shot(pb, "01_bob_sees_alice_editing_label")

            step("Bob tries to edit the label and to change its arrowheads -> refused")
            pb.evaluate("() => { document.getElementById('toast').textContent = ''; }")
            pb.mouse.dblclick(mx, my)
            pb.wait_for_function("() => document.getElementById('toast').textContent.includes('Alice')", timeout=30000)  # the refusal toast
            check(pb.evaluate("document.getElementById('editor').style.display") == "none", "Bob's label editor does not open")
            check(pb.locator("#toast").is_visible() and "Alice" in pb.inner_text("#toast"), f"Bob is told why: {pb.inner_text('#toast')!r}")
            check(pb.evaluate("VT.app.sel.edgeIds()") == [eid], "Bob has the line selected")
            pb.keyboard.press("a")
            time.sleep(0.3)
            check(model_edge(pb, eid)["dir"] == "forward" and model_edge(pa, eid)["dir"] == "forward", "Bob's A did not change the arrowheads")
            pb.keyboard.press("Delete")
            time.sleep(0.3)
            check(len(edges(pa)) == 1 and len(edges(pb)) == 1, "Bob's Delete did not remove the line")

            step("Alice finishes '原因' + Enter -> label at the midpoint for both; lock gone")
            pa.keyboard.type("因")
            pa.keyboard.press("Enter")
            check(pa.evaluate("document.getElementById('editor').style.display") == "none", "Alice's editor closed on Enter")
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                wait_label(p, eid, "原因")
                check_label_at_midpoint(p, eid, who)
            pb.wait_for_function("document.querySelectorAll('#layer-locks .lock-outline').length === 0")
            check(True, "Bob's lock view cleared")
            check(pa.evaluate("VT.app.sel.edgeIds()") == [eid], "the line stays selected on Alice's side")
            shot(pa, "02_alice_label")
            shot(pb, "03_bob_label")

            step("Shift+Enter makes a two-line label; Esc commits")
            lab = label_info(pa, eid)
            pa.mouse.dblclick(lab["cx"], lab["cy"])
            wait_editor(pa)
            pa.keyboard.press("Shift+Enter")
            pa.keyboard.type("仮説")
            pa.keyboard.press("Escape")
            pb.wait_for_function(f"VT.app.model.edge('{eid}').label === '原因\\n仮説'")
            wait_label(pb, eid, "原因仮説")  # textContent of the two tspans
            check(pb.evaluate(f"document.querySelectorAll('.edge[data-edge-id=\"{eid}\"] .label-text tspan').length") == 2, "Bob sees 2 lines")
            check_label_at_midpoint(pb, eid, "Bob")

            step("Alice moves B down -> the label follows to the new midpoint for both")
            b = node_by_text(pa, "B")
            pa.mouse.move(b["cx"], b["cy"], steps=3)
            pa.mouse.down()
            pa.mouse.move(b["cx"] + 40, b["cy"] + 220, steps=12)
            pa.mouse.up()
            bw = node_world(pa, b["id"])
            pb.wait_for_function(f"(() => {{ const n = VT.app.model.node('{b['id']}'); return Math.abs(n.x - {bw['x']}) < 0.5 && Math.abs(n.y - {bw['y']}) < 0.5; }})()")
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                check_label_at_midpoint(p, eid, who)
            shot(pb, "04_bob_label_follows")

            step("Alice selects the line and presses A -> backward / both / none / forward, for Bob too")
            lab = label_info(pa, eid)
            pa.mouse.click(lab["cx"], lab["cy"])
            check(pa.evaluate("VT.app.sel.edgeIds()") == [eid], "click on the label selects the line")
            pa.keyboard.press("a")
            wait_arrow(pb, eid, "backward", 1)
            check(arrow(pa, eid) == ["backward", 1], "A: arrowhead at the start only (Alice and Bob)")
            pa.keyboard.press("a")
            wait_arrow(pb, eid, "both", 2)
            check(arrow(pa, eid) == ["both", 2], "A again: arrowheads at both ends (Alice)")
            check(True, "Bob sees both arrowheads")
            shot(pb, "05_bob_both_arrows")
            pa.keyboard.press("a")
            wait_arrow(pb, eid, "none", 0)
            check(arrow(pa, eid) == ["none", 0], "A again: no arrowhead (Alice and Bob)")
            shot(pb, "06_bob_no_arrow")
            pa.keyboard.press("a")
            wait_arrow(pb, eid, "forward", 1)
            check(arrow(pa, eid) == ["forward", 1], "A again: back to forward (Alice and Bob)")

            step("Bob can edit the label once Alice is done")
            lab = label_info(pb, eid)
            pb.mouse.dblclick(lab["cx"], lab["cy"])
            wait_editor(pb)
            check(pb.evaluate("document.getElementById('editor').value") == "原因\n仮説", "Bob's editor shows the label")
            pa.wait_for_function(f"Array.from(document.querySelectorAll('#layer-locks .lock-tag[data-edge-id=\"{eid}\"] .lock-label')).some(t => t.textContent.startsWith('Bob'))")
            check(True, "Alice sees Bob's lock on the label")
            pb.keyboard.press("Escape")
            pa.wait_for_function("document.querySelectorAll('#layer-locks .lock-outline').length === 0")

            step("fixed anchor: Alice drags from A onto C's east handle (auto would pick north)")
            make_box(pa, 300, 560, "C")
            a, c = node_by_text(pa, "A"), node_by_text(pa, "C")
            pa.mouse.move(a["cx"], a["cy"], steps=3)
            h = handle_center(pa, a["id"], "s")
            pa.mouse.move(h["x"], h["y"], steps=2)
            pa.mouse.down()
            ce = handle_center(pa, c["id"], "e")
            pa.mouse.move(ce["x"] - 30, ce["y"] - 30, steps=8)
            pa.mouse.move(ce["x"] + 3, ce["y"] + 2, steps=6)  # a few px off the dot still counts
            check(pa.evaluate(f"!!document.querySelector('.handle.drop-anchor[data-node-id=\"{c['id']}\"][data-anchor=\"e\"]')"), "C's east handle is highlighted while hovering it")
            shot(pa, "07_hover_anchor")
            pa.mouse.up()
            eid2 = [x["id"] for x in edges(pa) if x["id"] != eid][0]
            me2 = model_edge(pa, eid2)
            check(me2["to"]["nodeId"] == c["id"] and me2["to"]["anchor"] == "e", f"to-end stored as anchor 'e' ({me2['to']})")
            check(me2["from"]["anchor"] == "auto", "from-end stays 'auto'")
            pb.wait_for_function(f"!!VT.app.model.edge('{eid2}') && VT.app.model.edge('{eid2}').to.anchor === 'e'")

            def end_at_east(p, who):
                cc = node_by_text(p, "C")
                e2 = edge_on_screen(p, eid2)
                ex, ey = cc["x"] + cc["w"], cc["cy"]
                check(abs(e2["x2"] - ex) < 1 and abs(e2["y2"] - ey) < 1, f"{who}: line end at C's east midpoint ({e2['x2']:.1f},{e2['y2']:.1f}) vs ({ex:.1f},{ey:.1f})")

            end_at_east(pa, "Alice")
            end_at_east(pb, "Bob")

            step("Alice moves C to the right -> the end stays on C's east midpoint")
            c = node_by_text(pa, "C")
            pa.mouse.move(c["cx"], c["cy"], steps=3)
            pa.mouse.down()
            pa.mouse.move(c["cx"] + 260, c["cy"] + 40, steps=12)
            pa.mouse.up()
            cw = node_world(pa, c["id"])
            pb.wait_for_function(f"(() => {{ const n = VT.app.model.node('{c['id']}'); return Math.abs(n.x - {cw['x']}) < 0.5 && Math.abs(n.y - {cw['y']}) < 0.5; }})()")
            end_at_east(pa, "Alice")
            end_at_east(pb, "Bob")
            shot(pb, "08_bob_fixed_anchor_after_move")

            step("A lies on the far side of C's east anchor -> the line leaves east first; the arrowhead is outside C and visible")
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                cc = node_by_text(p, "C")
                aa = node_by_text(p, "A")
                check(aa["cx"] < cc["x"], f"{who}: A is left of C, i.e. behind C's east anchor")
                e2 = edge_on_screen(p, eid2)
                check(len(e2["pts"]) == 3 and e2["pts"][1]["x"] > cc["x"] + cc["w"] + 5 and abs(e2["pts"][1]["y"] - cc["cy"]) < 1,
                      f"{who}: path A -> stub east of C -> C's east midpoint {[(round(q['x']), round(q['y'])) for q in e2['pts']]}")
                head = p.evaluate(f"""() => {{ const a = document.querySelector('.edge[data-edge-id="{eid2}"] .arrow');
                    const m = a.getCTM(); const nums = (a.getAttribute('d').match(/-?[\\d.]+(e-?\\d+)?/g) || []).map(Number);
                    const v = []; for (let i = 0; i + 1 < nums.length; i += 2) {{ const q = new DOMPoint(nums[i], nums[i + 1]).matrixTransform(m); v.push({{x: q.x, y: q.y}}); }}
                    return v; }}""")
                right = cc["x"] + cc["w"]
                check(len(head) == 3 and abs(head[0]["x"] - right) < 1 and all(v["x"] > right + 3 for v in head[1:]),
                      f"{who}: arrowhead tip on C's east edge, its body outside C {[(round(v['x'], 1), round(v['y'], 1)) for v in head]}")
                cx = sum(v["x"] for v in head) / 3
                cy = sum(v["y"] for v in head) / 3
                top = p.evaluate(f"(() => {{ const el = document.elementFromPoint({cx}, {cy}); const g = el && el.closest('.edge, .node'); return g ? (g.dataset.edgeId || 'node:' + g.dataset.nodeId) : null; }})()")
                check(top == eid2, f"{who}: nothing covers the arrowhead (topmost at its center: {top})")
            shot(pb, "08b_bob_far_side_anchor_arrow")

            step("empty label = none: Alice types on the A->C line, erases it, Enter")
            e2 = edge_on_screen(pa, eid2)
            pa.mouse.dblclick(e2["mx"], e2["my"])
            wait_editor(pa)
            pa.keyboard.type("x")
            pb.wait_for_function(f"VT.app.model.edge('{eid2}').label === 'x'")
            pa.keyboard.press("Backspace")
            pa.keyboard.type("  ")
            pa.keyboard.press("Enter")
            pb.wait_for_function(f"VT.app.model.edge('{eid2}').label === ''")
            check(not label_info(pb, eid2)["shown"], "Bob: blank label shows nothing")
            check(not label_info(pa, eid2)["shown"], "Alice: blank label shows nothing")

            step("Bob's Ctrl+Z undoes only his own edits: Alice's label stays")
            pb.mouse.click(1200, 760)
            pb.keyboard.press("Control+z")
            time.sleep(0.3)
            check(model_edge(pa, eid)["label"] == "原因\n仮説", "Alice's label survives Bob's Ctrl+Z")
            step("Alice's Ctrl+Z x3 (blank label edit, move of C, line A->C); Ctrl+Y brings the line back")
            pa.mouse.click(1200, 760)
            pa.keyboard.press("Control+z")  # undo: label edit of A->C ('x' then erased: no visible change)
            pa.keyboard.press("Control+z")  # undo: move of C
            pa.keyboard.press("Control+z")  # undo: line A->C
            pb.wait_for_function(f"!VT.app.model.edge('{eid2}')")
            check(model_edge(pb, eid)["label"] == "原因\n仮説", "A->B label unchanged")
            pa.keyboard.press("Control+y")
            pb.wait_for_function(f"!!VT.app.model.edge('{eid2}')")
            check(model_edge(pb, eid2)["to"]["anchor"] == "e", "Ctrl+Y brings the A->C line back with its fixed anchor")
            shot(pa, "09_alice_final")
            shot(pb, "10_bob_final")
            check(not pb.locator("#toast").is_visible(), "no stray toast on Bob's side while he is idle")

            step("zoomed out (k~0.5): a drop on the middle of a box body stays 'auto'")
            pa.mouse.move(640, 400)
            pa.mouse.wheel(0, 460)
            pa.wait_for_function("VT.app.camera.k < 0.6")
            a, b = node_by_text(pa, "A"), node_by_text(pa, "B")
            pa.mouse.move(a["cx"], a["cy"], steps=3)
            h = handle_center(pa, a["id"], "w")
            pa.mouse.move(h["x"], h["y"], steps=2)
            pa.mouse.down()
            pa.mouse.move(b["cx"], b["cy"], steps=12)
            pa.mouse.up()
            new = [x["id"] for x in edges(pa) if x["id"] not in (eid, eid2)]
            check(len(new) == 1, "a new line A -> B")
            me3 = model_edge(pa, new[0])
            check(me3["to"]["nodeId"] == b["id"] and me3["to"]["anchor"] == "auto", f"zoomed-out body drop keeps 'auto' ({me3['to']['anchor']})")
            shot(pa, "11_zoomed_out_body_drop")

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
