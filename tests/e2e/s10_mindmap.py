"""S10 E2E: the mind map, the first derived kind of group (docs/mindmap-scenario.md; the section numbers are the same).
Real mouse, real keys; what is checked is what the page draws.

  1. LOOP    palette -> click -> the centre is being edited -> type, Tab (child), Enter (sibling), Tab while typing -> reload.
  2. KEYS    Tab / Enter / Shift+Enter / F2 / typing / Esc / Delete / arrows / Alt+arrows; a plain box and a plain group: as before.

Run: .venv\\Scripts\\python tests/e2e/s10_mindmap.py [section ...]     (free port + temp data dir)
Screenshots: tests/e2e/out/s10mm_*.png
"""
import sys

for _s in (sys.stdout, sys.stderr):  # Japanese messages on a cp932 console
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import join, reload
from lib import check, session, shot, step, wait_page_saved
from stage1_smoke import node_by_text, nodes

VIEW = (1400, 900)


# ---------- helpers ----------
def editing(page, yes=True):
    page.wait_for_function("yes => VT.app.editor.isEditing() === yes && (!yes || document.activeElement.id === 'editor')", arg=yes)


def tree(page):
    """The (only, or first) map as nested lists of texts: ['centre', ['child', ...], ...], in the order of the siblings."""
    return page.evaluate("""() => { const N = VT.app.model.doc.nodes, T = id => VT.app.model.textOf(id);
        const g = Object.values(N).find(n => n.gkind === 'mindmap'); if (!g) return null;
        const t = VT.Tree.of(N, g.id), f = id => [T(id)].concat(t.kids[id].map(f));
        return f(t.root); }""")


def put_map(page, x=520, y=420):
    page.click('#tool-palette [data-tool="kind-mindmap"]')
    page.mouse.click(x, y)
    editing(page)


def grow(page, keys):
    """Type a map: plain strings are typed, '<Tab>' style entries are pressed."""
    for k in keys:
        if k.startswith("<") and k.endswith(">"):
            page.keyboard.press(k[1:-1])
        else:
            page.keyboard.type(k)


SAMPLE = ["新製品", "<Enter>", "<Tab>", "市場", "<Enter>", "<Enter>", "技術", "<Tab>", "電池", "<Enter>", "<Enter>", "画面", "<Enter>"]
SAMPLE_TREE = ["新製品", ["市場"], ["技術", ["電池"], ["画面"]]]


def sample(page):
    put_map(page)
    grow(page, SAMPLE)
    editing(page, False)
    check(tree(page) == SAMPLE_TREE, f"the tree typed: {tree(page)}")


def selected(page):
    return page.evaluate("() => VT.app.sel.nodeIds().map(i => VT.app.model.textOf(i))")


def pick(page, text):
    n = node_by_text(page, text)
    page.mouse.click(n["cx"], n["cy"])
    check(selected(page) == [text], f"{text} is selected: {selected(page)}")
    return n


def arrange(page, kind):
    """The two buttons over the title (a topic or the map is selected)."""
    page.click(f"#gk-bar [data-key=mm-{kind}]")
    page.wait_for_function("k => { const g = Object.values(VT.app.model.doc.nodes).find(n => n.gkind); return (g.arr === 'right' ? 'right' : 'radial') === k && !VT.app.model.anim; }", arg=kind)


def overlaps(page):
    ns = nodes(page)
    return [(a["text"], b["text"]) for i, a in enumerate(ns) for b in ns[i + 1:]
            if a["x"] < b["x"] + b["w"] and b["x"] < a["x"] + a["w"] and a["y"] < b["y"] + b["h"] and b["y"] < a["y"] + a["h"]]


def undo(page):
    page.keyboard.press("Control+z")


MAKE = """([mains, kids, grand, arr, x, y]) => { const app = VT.app, O = VT.Mindmap.ops, gid = VT.newId('g'), cid = VT.newId('c');
    const W = ['電池', '画面の大きさ', '技術', '価格', '筐体の素材', '販売'], ops = [{ type: 'addContent', content: { id: cid, text: mains + ' x ' + kids + (grand ? ' +' : '') } }, null];
    const mk = (d, text, p, o, col) => { const m = O.topic(gid, { x, y }, d, text); if (p) m.node.tparent = p; m.node.tord = o; if (col != null) m.node.tcol = col;
        ops.push({ type: 'addNode', content: m.content, node: m.node }); return m.node.id; };
    const root = mk(0, '新製品', null, 1);
    ops[1] = { type: 'addNode', node: { id: gid, type: 'group', gkind: 'mindmap', arr, troot: root, parentId: 'root', contentId: cid, x, y, w: 100, h: 60 } };
    for (let i = 0; i < mains; i++) { const a = mk(1, W[(i + 2) % 6], root, i + 1, i);
        for (let j = 0; j < kids; j++) { const b = mk(2, W[(i + j) % 6], a, j + 1); if (grand && j === 0) { mk(3, '国内', b, 1); mk(3, '海外の市場', b, 2); } } }
    app.model.apply({ type: 'batch', ops }); app.requestRender(); return gid; }"""

# per map: {name, turn: the widest angle between "away from the centre" and parent -> child, through: branches running through a
# topic that is not theirs, cross: branches crossing (two of one parent: away from the parent), lap: topics overlapping}
SHAPE = """() => { const N = VT.app.model.doc.nodes, mid = n => ({ x: n.x + n.w / 2, y: n.y + n.h / 2 });
    const side = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x), X = (a, b, c, d) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
    return Object.values(N).filter(g => g.gkind).map(g => { const t = VT.Tree.of(N, g.id), o = mid(N[t.root]); let turn = 0, through = 0, cross = 0, lap = 0;
        t.ids.forEach(k => { const p = t.parent[k]; if (!p || p === t.root) return; const a = mid(N[p]), b = mid(N[k]);
            let d = Math.abs(Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(a.y - o.y, a.x - o.x)); turn = Math.max(turn, (d > Math.PI ? 2 * Math.PI - d : d) * 180 / Math.PI); });
        const bs = [...document.querySelectorAll('.mm-branch')].filter(e => N[e.dataset.topic].parent === g.id).map(e => { const L = e.getTotalLength(), pts = [];
            for (let i = 0; i <= 30; i++) pts.push(e.getPointAtLength(L * i / 30)); return { k: e.dataset.topic, p: e.dataset.parent, pts }; });
        bs.forEach(b => t.ids.forEach(k => { const n = N[k]; if (k !== b.k && k !== b.p && b.pts.some(q => q.x > n.x && q.x < n.x + n.w && q.y > n.y && q.y < n.y + n.h)) through++; }));
        bs.forEach((a, i) => bs.slice(i + 1).forEach(b => { const s = a.p === b.p ? 6 : 1; let hit = false;
            for (let i = s; i < 31 && !hit; i++) for (let j = s; j < 31 && !hit; j++) hit = X(a.pts[i - 1], a.pts[i], b.pts[j - 1], b.pts[j]); if (hit) cross++; }));
        t.ids.forEach((a, i) => t.ids.slice(i + 1).forEach(b => { const p = N[a], q = N[b]; if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) lap++; }));
        return { name: VT.app.model.textOf(g.id) + (g.arr === 'right' ? ' tree' : ''), turn: Math.round(turn), through, cross, lap }; }); }"""


# ---------- 1 ----------
def sec_loop(s):
    page = s.page(*VIEW)
    join(page, s.host.sheet_url("mm1"), "Solo")
    step("1. palette「マインドマップ」, click the sheet: a map with its centre being edited")
    put_map(page)
    check(page.evaluate("() => document.querySelectorAll('.group[data-gkind=mindmap]').length") == 1, "one map is drawn")
    check(len(nodes(page)) == 1, "one topic: the centre")
    c = nodes(page)[0]
    check(abs(c["cx"] - 520) < 3 and abs(c["cy"] - 420) < 3, "the centre is where the click was")
    grow(page, ["新製品", "<Enter>"])
    editing(page, False)
    check(tree(page) == ["新製品"] and selected(page) == ["新製品"], "Enter takes the text; the centre stays selected")
    step("1. Tab = child, Enter = sibling, Tab while typing = take it and add a child")
    page.keyboard.press("Tab")
    editing(page)
    check(len(nodes(page)) == 2, "Tab added a topic, being edited")
    grow(page, SAMPLE[3:])
    editing(page, False)
    check(tree(page) == SAMPLE_TREE, f"the tree: {tree(page)}")
    check(not overlaps(page), f"nothing overlaps: {overlaps(page)}")
    branches = page.evaluate("() => document.querySelectorAll('.group[data-gkind=mindmap] .mm-branch').length")
    check(branches == 4, f"a branch per child: {branches}")
    shot(page, "s10mm_1_loop")
    step("1. reload: the same map at the same places")
    before = sorted((n["text"], round(n["x"]), round(n["y"])) for n in nodes(page))
    wait_page_saved(s.host, page=page)
    reload(page)
    after = sorted((n["text"], round(n["x"]), round(n["y"])) for n in nodes(page))
    check(before == after and tree(page) == SAMPLE_TREE, "the same after a reload")
    step("1. one operation = one Ctrl+Z")
    pick(page, "市場")
    grow(page, ["<Tab>", "国内", "<Enter>"])
    check(len(nodes(page)) == 6, "a topic more")
    undo(page)
    check(tree(page) == SAMPLE_TREE, f"Ctrl+Z once takes the topic and its text away: {tree(page)}")


# ---------- 2 ----------
def sec_keys(s):
    page = s.page(*VIEW)
    join(page, s.host.sheet_url("mm2"), "Solo")
    sample(page)
    step("2. Enter / Shift+Enter put the sibling right after / before; on the centre: a child")
    pick(page, "電池")
    grow(page, ["<Enter>", "筐体", "<Enter>"])
    check(tree(page)[2] == ["技術", ["電池"], ["筐体"], ["画面"]], f"after: {tree(page)}")
    grow(page, ["<Shift+Enter>", "重さ", "<Enter>"])
    check(tree(page)[2] == ["技術", ["電池"], ["重さ"], ["筐体"], ["画面"]], f"before: {tree(page)}")
    pick(page, "新製品")
    grow(page, ["<Enter>", "価格", "<Enter>"])
    check(tree(page)[-1] == ["価格"], f"Enter on the centre adds a child: {tree(page)}")

    step("2. F2 keeps the text, typing replaces it, Esc ends the editing")
    pick(page, "価格")
    page.keyboard.press("F2")
    editing(page)
    page.keyboard.type("帯")
    page.keyboard.press("Escape")
    editing(page, False)
    check(selected(page) == ["価格帯"], f"F2 + text + Esc: {selected(page)}")
    page.keyboard.type("売価")
    editing(page)
    page.keyboard.press("Enter")
    editing(page, False)
    check(selected(page) == ["売価"], f"typing replaces the text: {selected(page)}")
    undo(page)
    check("価格帯" in [n["text"] for n in nodes(page)], "Ctrl+Z once brings the old text back")

    step("2. arrows: right tree = child / parent / siblings, at the end of them the next branch")
    pick(page, "技術")
    arrange(page, "right")
    pick(page, "技術")
    page.keyboard.press("ArrowRight")
    check(selected(page) == ["電池"], f"right: the first child ({selected(page)})")
    page.keyboard.press("ArrowDown")
    check(selected(page) == ["重さ"], f"down: the next sibling ({selected(page)})")
    page.keyboard.press("ArrowLeft")
    check(selected(page) == ["技術"], f"left: the parent ({selected(page)})")
    page.keyboard.press("ArrowRight")
    check(selected(page) == ["重さ"], f"right again: the child it came from ({selected(page)})")
    pick(page, "技術")
    page.keyboard.press("ArrowUp")
    check(selected(page) == ["市場"], f"up: the branch above ({selected(page)})")
    page.keyboard.press("ArrowDown")
    page.keyboard.press("ArrowDown")
    check(selected(page) == ["価格帯"], f"down twice: the branch below ({selected(page)})")

    step("2. arrows: radial = what is seen in that direction")
    pick(page, "技術")
    arrange(page, "radial")
    for start in ("技術", "新製品", "市場"):
        for k, (dx, dy) in {"ArrowLeft": (-1, 0), "ArrowRight": (1, 0), "ArrowUp": (0, -1), "ArrowDown": (0, 1)}.items():
            a = pick(page, start)
            page.keyboard.press(k)
            to = selected(page)[0]
            if to != start:
                c = node_by_text(page, to)
                check((c["cx"] - a["cx"]) * dx + (c["cy"] - a["cy"]) * dy > 0, f"{start} {k} -> {to}, which lies that way")
    pick(page, "技術")
    arrange(page, "right")

    step("2. Alt+Down / Alt+Up reorder")
    pick(page, "電池")
    page.keyboard.press("Alt+ArrowDown")
    check([x[0] for x in tree(page)[2][1:]] == ["重さ", "電池", "筐体", "画面"], f"{tree(page)}")
    page.keyboard.press("Alt+ArrowUp")
    check([x[0] for x in tree(page)[2][1:]] == ["電池", "重さ", "筐体", "画面"], f"{tree(page)}")

    step("2. Delete takes the topic and everything below; the neighbour is selected; the centre stays")
    pick(page, "重さ")
    page.keyboard.press("Delete")
    check(selected(page) == ["筐体"], f"the next sibling is selected: {selected(page)}")
    pick(page, "技術")
    page.keyboard.press("Delete")
    check(tree(page) == ["新製品", ["市場"], ["価格帯"]], f"the whole branch went: {tree(page)}")
    undo(page)
    check(len(tree(page)[2]) == 4, f"Ctrl+Z once brings the branch back: {tree(page)}")
    pick(page, "新製品")
    page.keyboard.press("Delete")
    check(tree(page)[0] == "新製品" and len(tree(page)) == 4, "Delete on the centre removes nothing")

    step("2. outside the map the keys are what they were")
    page.mouse.dblclick(1200, 760)
    editing(page)
    grow(page, ["外の箱", "<Enter>"])
    editing(page, False)
    n0 = len(nodes(page))
    for k in ("Tab", "ArrowDown", "x"):
        page.keyboard.press(k)
    check(len(nodes(page)) == n0 and not page.evaluate("VT.app.editor.isEditing()"), "Tab / arrows / a letter do nothing on a plain box")
    page.keyboard.press("Enter")
    editing(page)
    page.keyboard.press("Enter")
    shot(page, "s10mm_2_keys")


# ---------- 3 ----------
def sec_shape(s):
    page = s.page(1900, 1000)
    step("3. parent and child can be told: children beyond their parent, no branch through a topic or across another")
    for mains in (1, 2, 3, 6):
        join(page, s.host.sheet_url(f"mm3_{mains}"), "Solo")
        i = 0
        for grand in (False, True):
            for kids in (1, 2, 3, 5):
                for arr in ("radial", "right"):
                    page.evaluate(MAKE, [mains, kids, grand, arr, (i % 4) * 1700, (i // 4) * 1500])
                    i += 1
        page.evaluate("() => VT.app.fitAll()")
        page.wait_for_function("() => !VT.app.model.anim")
        page.wait_for_timeout(500)
        bad = [r for r in page.evaluate(SHAPE) if r["through"] or r["cross"] or r["lap"] or (r["turn"] > 65 and "tree" not in r["name"])]
        check(not bad, f"{mains} main branches, 1 to 5 children, with and without grandchildren: {bad}")
        shot(page, f"s10mm_3_shape_{mains}")
    step("3. the + buttons of the topmost and the outermost topics are inside the outline, off the title")
    join(page, s.host.sheet_url("mm3_marks"), "Solo")
    page.evaluate(MAKE, [6, 2, False, "radial", 900, 500])
    page.wait_for_timeout(500)
    for k in page.evaluate("() => { const N = VT.app.model.doc.nodes; return Object.keys(N).filter(i => N[i].type === 'topic'); }"):
        page.evaluate("k => { VT.app.sel.only('node', k); VT.app.requestRender(); }", k)
        bad = page.evaluate("""k => { const N = VT.app.model.doc.nodes, g = N[N[k].parent], cam = VT.app.camera, R = e => e.getBoundingClientRect();
            const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
            const tops = [...document.querySelectorAll('.node')].filter(e => e.dataset.nodeId !== k).map(e => R(e.querySelector('.box')));
            const ms = [...document.querySelectorAll('.node[data-node-id="' + k + '"] .mm-add')].map(R), y0 = R(document.getElementById('sheet') || document.querySelector('svg')).top;
            const title = { left: -1e9, right: 1e9, top: -1e9, bottom: y0 + cam.y + (g.y + VT.Groups.TITLE_H) * cam.k };
            return ms.length ? ms.filter(m => hit(m, title) || tops.some(t => hit(m, t))).length : 'no buttons'; }""", k)
        check(bad == 0, f"the buttons of {k} touch neither the title nor a topic ({bad})")
    shot(page, "s10mm_3_marks")


# ---------- 4 ----------
def mark(page, text):
    """The fold mark of a topic: [its text, x, y] or None."""
    return page.evaluate("""t => { const i = Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.textOf(i) === t && !VT.app.model.doc.nodes[i].hidden);
        const e = document.querySelector('.node[data-node-id="' + i + '"] .mm-fold'); if (!e) return null; const r = e.getBoundingClientRect(); return [e.querySelector('text').textContent, r.x + r.width / 2, r.y + r.height / 2]; }""", text)


def drawn(page):
    return page.evaluate("() => [...document.querySelectorAll('#layer-nodes .node')].map(e => VT.app.model.textOf(e.dataset.nodeId)).sort()")


def sec_fold(s):
    page = s.page(*VIEW)
    join(page, s.host.sheet_url("mm4"), "Solo")
    page.evaluate("""() => { const id = VT.app.createNodeAt(980, 640); VT.app.model.apply({ type: 'setText', contentId: VT.app.model.node(id).contentId, text: '外' }); }""")
    sample(page)
    pick(page, "画面")
    grow(page, ["<Tab>", "液晶", "<Enter>"])
    editing(page, False)
    full = tree(page)
    page.evaluate("() => { const N = VT.app.model.doc.nodes, f = t => Object.keys(N).find(i => VT.app.model.textOf(i) === t); VT.app.connect(f('外'), f('液晶')); VT.app.requestRender(); }")
    step("4. the mark at the root of the branch folds it: the number of all hidden topics stays to be seen")
    pick(page, "技術")
    m = mark(page, "技術")
    check(m and m[0] == "−", f"open: {m}")
    page.mouse.click(m[1], m[2])
    settle(page)
    check(drawn(page) == sorted(["外", "市場", "技術", "新製品"]), f"hidden: {drawn(page)}")
    check(mark(page, "技術")[0] == "3", f"3 topics are hidden: {mark(page, '技術')}")
    check(tree(page) == full, "the tree itself is unchanged")
    shot(page, "s10mm_4_fold")
    step("4. a line to a hidden topic ends on the folded one")
    end = page.evaluate("""() => { const N = VT.app.model.doc.nodes, e = Object.values(VT.app.model.doc.edges)[0], n = Object.values(N).find(n => VT.app.model.textOf(n.id) === '技術'), p = VT.Geo.edgePoints(VT.app.model, e), q = { x: p.x2, y: p.y2 };
        return [q.x >= n.x - 2 && q.x <= n.x + n.w + 2 && q.y >= n.y - 2 && q.y <= n.y + n.h + 2, document.querySelectorAll('#layer-edges .edge').length]; }""")
    check(end == [True, 1], f"{end}")
    step("4. kept over a reload; Ctrl+/ opens; Ctrl+Z / Ctrl+Y are one step each")
    wait_page_saved(s.host, page=page)
    reload(page)
    check(mark(page, "技術")[0] == "3" and len(drawn(page)) == 4, f"still folded: {drawn(page)}")
    pick(page, "技術")
    page.keyboard.press("Control+/")
    settle(page)
    check(len(drawn(page)) == 7 and mark(page, "技術")[0] == "−", f"open again: {drawn(page)}")
    undo(page)
    check(len(drawn(page)) == 4, "undo folds it")
    page.keyboard.press("Control+y")
    check(len(drawn(page)) == 7, "redo opens it")
    step("4. folding with a hidden topic selected selects the folded one; the arrow to the children opens first; Tab on a folded one opens it")
    page.evaluate("() => { const N = VT.app.model.doc.nodes, f = t => Object.keys(N).find(i => VT.app.model.textOf(i) === t); VT.app.sel.only('node', f('液晶')); VT.app.model.apply({ type: 'updateNode', id: f('技術'), patch: { tfold: true } }); VT.app.requestRender(); }")
    check(selected(page) == ["技術"], f"{selected(page)}")
    arrange(page, "right")
    page.keyboard.press("ArrowRight")
    settle(page)
    check(selected(page) == ["技術"] and len(drawn(page)) == 7, f"the arrow opened it: {selected(page)} {drawn(page)}")
    page.keyboard.press("Control+/")
    settle(page)
    grow(page, ["<Tab>", "筐体", "<Enter>"])
    check(len(drawn(page)) == 8 and "筐体" in drawn(page), f"a new child is seen: {drawn(page)}")


# ---------- 5 ----------
def hold(page, text, x, y, alt=False):
    """Press on the topic and move to (x, y) in steps; the button stays down."""
    n = node_by_text(page, text)
    page.mouse.move(n["cx"], n["cy"])
    page.mouse.down()
    page.mouse.move(n["cx"] + 8, n["cy"] + 4)
    page.mouse.move(x, y, steps=12)


def plan(page):
    return page.evaluate("() => { const d = VT.app.ui.gkDrag, e = document.querySelector('.mm-toname'); return d && d.plan ? { parent: VT.app.model.textOf(d.plan.pid), at: d.plan.at, drawn: e ? e.textContent : null } : null; }")


def settle(page):
    page.wait_for_function("() => !VT.app.interaction.mode && !VT.app.model.anim")


def sec_drag(s):
    page = s.page(*VIEW)
    join(page, s.host.sheet_url("mm5"), "Solo")
    sample(page)
    pick(page, "市場")
    arrange(page, "right")
    step("5. onto a topic: its last child; before letting go the place is shown")
    t = node_by_text(page, "市場")
    hold(page, "画面", t["cx"], t["cy"])
    p = plan(page)
    check(p == {"parent": "市場", "at": 0, "drawn": "〈市場〉の 1 番目"}, f"the plan: {p}")
    for cls in ("mm-into", "mm-to", "mm-was"):
        check(page.evaluate("c => document.querySelectorAll('.' + c).length", cls) > 0, f"{cls} is drawn")
    shot(page, "s10mm_5_drag")
    page.mouse.up()
    settle(page)
    check(tree(page) == ["新製品", ["市場", ["画面"]], ["技術", ["電池"]]], f"moved: {tree(page)}")
    undo(page)
    check(tree(page) == SAMPLE_TREE, f"Ctrl+Z once: {tree(page)}")
    step("5. between siblings: reordered; a branch goes with everything below it and keeps its colour")
    settle(page)
    col = page.evaluate("() => { const N = VT.app.model.doc.nodes; return Object.values(N).find(n => n.mm && VT.app.model.textOf(n.id) === '技術').mm.color; }")
    m = node_by_text(page, "市場")
    hold(page, "技術", m["cx"], m["y"] - 12)
    check(plan(page)["parent"] == "新製品" and plan(page)["at"] == 0, f"before 市場: {plan(page)}")
    page.mouse.up()
    settle(page)
    check(tree(page) == ["新製品", ["技術", ["電池"], ["画面"]], ["市場"]], f"reordered: {tree(page)}")
    check(page.evaluate("() => { const N = VT.app.model.doc.nodes; return Object.values(N).find(n => n.mm && VT.app.model.textOf(n.id) === '技術').mm.color; }") == col, "the colour stays")
    undo(page)
    step("5. not under itself: over its own child nothing can be dropped there")
    settle(page)
    c = node_by_text(page, "画面")
    hold(page, "技術", c["cx"], c["cy"])
    p = plan(page)
    check(p == {"parent": "新製品", "at": 1, "drawn": None}, f"it would stay where it is, nothing is announced: {p}")
    check(page.evaluate("() => document.querySelectorAll('.mm-to,.mm-into').length") == 0, "no new place is drawn")
    step("5. Esc puts everything back")
    page.keyboard.press("Escape")
    page.mouse.up()
    settle(page)
    check(tree(page) == SAMPLE_TREE and not plan(page), f"as before: {tree(page)}")
    check(page.evaluate("() => document.querySelectorAll('.mm-to,.mm-was,.mm-into').length") == 0, "nothing of the drag is left")
    step("5. the centre moves the whole map")
    a, b = node_by_text(page, "新製品"), node_by_text(page, "市場")
    hold(page, "新製品", a["cx"] + 90, a["cy"] + 60)
    page.mouse.up()
    settle(page)
    a2, b2 = node_by_text(page, "新製品"), node_by_text(page, "市場")
    check(abs((a2["cx"] - a["cx"]) - (b2["cx"] - b["cx"])) < 1 and a2["cx"] - a["cx"] > 60 and tree(page) == SAMPLE_TREE, "all moved alike")
    step("5. radial: the same, the order goes clockwise")
    pick(page, "市場")
    arrange(page, "radial")
    t = node_by_text(page, "市場")
    hold(page, "電池", t["x"] + t["w"] + 30, t["cy"])
    p = plan(page)
    check(p and p["parent"] == "市場", f"beyond 市場: its child ({p})")
    shot(page, "s10mm_5_drag_radial")
    page.mouse.up()
    settle(page)
    check(tree(page) == ["新製品", ["市場", ["電池"]], ["技術", ["画面"]]], f"moved: {tree(page)}")


# ---------- 6 ----------
def kinds(page):
    return page.evaluate("() => Object.fromEntries(Object.values(VT.app.model.doc.nodes).filter(n => n.type !== 'group').map(n => [VT.app.model.textOf(n.id), [n.type || 'text', n.parent === 'root', 'tparent' in n]]))")


def sec_inout(s):
    page = s.page(*VIEW)
    join(page, s.host.sheet_url("mm6"), "Solo")
    sample(page)
    step("6. out of the map: plain boxes, parent and child joined by lines; Ctrl+Z once")
    hold(page, "技術", 1050, 700)
    page.mouse.up()
    settle(page)
    k = kinds(page)
    check(tree(page) == ["新製品", ["市場"]] and all(k[x] == ["text", True, False] for x in ("技術", "電池", "画面")), f"{tree(page)} {k}")
    lines = page.evaluate("() => Object.values(VT.app.model.doc.edges).map(e => [VT.app.model.textOf(e.from.nodeId), VT.app.model.textOf(e.to.nodeId)]).sort()")
    check(sorted(lines) == sorted([["技術", "電池"], ["技術", "画面"]]), f"lines: {lines}")
    check(not overlaps(page), f"nothing overlaps: {overlaps(page)}")
    shot(page, "s10mm_6_out")
    step("6. selected together and dropped into the map: the same branch again, the lines are gone")
    page.evaluate("""() => { const a = VT.app, N = a.model.doc.nodes; a.sel.clear(); Object.values(N).forEach(n => { if (n.type !== 'group' && n.parent === 'root') a.sel.add('node', n.id); }); a.requestRender(); }""")
    c = node_by_text(page, "市場")
    hold(page, "技術", c["cx"], c["cy"])
    check(plan(page)["parent"] == "市場", f"{plan(page)}")
    page.mouse.up()
    settle(page)
    got = tree(page)
    check(got[0] == "新製品" and got[1][0] == "市場" and got[1][1][0] == "技術" and sorted(x[0] for x in got[1][1][1:]) == ["画面", "電池"], f"in: {got}")
    check(page.evaluate("() => Object.keys(VT.app.model.doc.edges).length") == 0, "no lines left")
    check(all(v == ["topic", False, True] for t, v in kinds(page).items() if t != "新製品"), f"{kinds(page)}")
    undo(page)
    undo(page)
    check(tree(page) == SAMPLE_TREE, f"two steps back: {tree(page)}")
    step("6. a line pulled from a topic to an empty place of the map, a double click there: a child")
    settle(page)
    n = node_by_text(page, "市場")
    page.mouse.move(n["cx"], n["cy"])
    h = page.evaluate("id => { const r = document.querySelector('.node[data-node-id=\"' + id + '\"] .handle[data-anchor=s]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }", n["id"])
    page.mouse.move(*h)
    page.mouse.down()
    page.mouse.move(n["cx"], n["cy"] + 50, steps=6)
    page.mouse.up()
    editing(page)
    grow(page, ["国内", "<Enter>"])
    editing(page, False)
    check(tree(page)[1] == ["市場", ["国内"]] and page.evaluate("() => Object.keys(VT.app.model.doc.edges).length") == 0, f"{tree(page)}")


SECTIONS = {"1": sec_loop, "2": sec_keys, "3": sec_shape, "4": sec_fold, "5": sec_drag, "6": sec_inout}


def run():
    want = [a for a in sys.argv[1:] if a in SECTIONS] or list(SECTIONS)
    with session("s10mm") as s:
        for k in want:
            SECTIONS[k](s)
            s.check_errors()
    print("ALL OK")
    return 0


if __name__ == "__main__":
    sys.exit(run())
