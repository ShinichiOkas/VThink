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
from lib.core import OUT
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

    step("2. Japanese input: the conversion starts on the selected topic, its first character is not lost")
    settle(page)
    pick(page, "市場")
    ime = page.context.new_cdp_session(page)
    page.evaluate("() => { const t = document.getElementById('editor'); window.__k = []; t.addEventListener('compositionstart', () => window.__k.push(VT.app.editor.isEditing())); }")
    for part in ("ｓ", "し", "しじ", "しじょう"):
        ime.send("Input.imeSetComposition", {"text": part, "selectionStart": len(part), "selectionEnd": len(part)})
        page.wait_for_timeout(40)
    ime.send("Input.insertText", {"text": "市場調査"})
    editing(page)
    page.keyboard.press("Enter")
    editing(page, False)
    check(any(t[0] == "市場調査" for t in tree(page)[1:]) and not any("ｓ" in t[0] or "し" in t[0] for t in tree(page)[1:]), f"{tree(page)}")
    undo(page)
    check(any(t[0] == "市場" for t in tree(page)[1:]), f"one step: {tree(page)}")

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
    step("6. a double click on an empty place of the map, a memo put there from the palette: the nearest topic's")
    settle(page)
    page.mouse.click(1200, 120)  # nothing selected: no + button there
    n = node_by_text(page, "国内")
    page.mouse.dblclick(n["x"] + n["w"] + 18, n["cy"])
    editing(page)
    grow(page, ["関東", "<Enter>"])
    editing(page, False)
    check(tree(page)[1] == ["市場", ["国内", ["関東"]]], f"{tree(page)}")
    settle(page)
    page.keyboard.press("Escape")
    page.click('#tool-palette [data-tool="kind-memo"]')
    n = node_by_text(page, "画面")
    page.mouse.click(n["x"] - 18, n["cy"])
    page.wait_for_timeout(300)
    page.keyboard.press("Escape")
    settle(page)
    memo = page.evaluate("() => { const N = VT.app.model.doc.nodes, m = Object.values(N).find(n => n.type === 'memo'); return m && m.tparent ? VT.app.model.textOf(m.tparent) : null; }")
    check(memo == "画面" and not overlaps(page), f"the memo is a child of {memo}, keeps its kind, nothing overlaps")
    fill = page.evaluate("() => { const m = Object.values(VT.app.model.doc.nodes).find(n => n.type === 'memo'); return [getComputedStyle(document.querySelector('.node[data-node-id=\"' + m.id + '\"] .box')).fill, VT.Kinds.lookOf(m).bg, VT.Kinds.lookOf({ type: 'memo' }).bg]; }")
    check(fill[1] == fill[2], f"the memo keeps its own look: {fill}")
    step("6. the memo does what a topic does: arrows, order, fold, dragged to another parent")
    page.evaluate("() => { const m = VT.app.model, n = Object.values(m.doc.nodes).find(n => n.type === 'memo'); m.apply({ type: 'setText', contentId: n.contentId, text: 'めも' }); VT.app.requestRender(); }")
    pick(page, "画面")
    grow(page, ["<Tab>", "液晶", "<Enter>"])
    editing(page, False)
    settle(page)
    pick(page, "めも")
    page.keyboard.press("Alt+ArrowDown")
    settle(page)
    page.keyboard.press("Alt+ArrowUp")
    settle(page)
    check(selected(page) == ["めも"], f"{selected(page)}")
    pick(page, "画面")
    page.keyboard.press("Control+/")
    settle(page)
    check("めも" not in drawn(page), f"{drawn(page)}")
    page.keyboard.press("Control+/")
    settle(page)
    m = node_by_text(page, "市場")
    hold(page, "めも", m["cx"], m["cy"])
    page.wait_for_timeout(100)
    check(plan(page) and plan(page)["parent"] == "市場", f"{plan(page)}")
    page.mouse.up()
    settle(page)
    check(["めも"] in tree(page)[1], f"{tree(page)}")
    page.keyboard.press("Enter")
    grow(page, ["弟", "<Enter>"])
    editing(page, False)
    check(tree(page)[1][-2:] == [["めも"], ["弟"]], f"{tree(page)}")
    arrange(page, "right")
    settle(page)
    check(not overlaps(page), "the other arrangement with a memo in it")
    s.check_errors()
    shot(page, "s10mm_6_memo")


# ---------- 7 ----------
def copy(page):
    """Ctrl+C, then what a text editor would get."""
    page.keyboard.press("Control+c")
    page.wait_for_timeout(900)  # the picture is written a moment later
    return page.evaluate("() => navigator.clipboard.readText()").replace("\r\n", "\n")


def paste(page, text=None):
    if text is not None:
        page.evaluate("t => navigator.clipboard.writeText(t)", text)
    page.keyboard.press("Control+v")
    page.wait_for_timeout(400)
    settle(page)


def sec_text(s):
    page = s.page(*VIEW)
    page.context.grant_permissions(["clipboard-read", "clipboard-write"])
    join(page, s.host.sheet_url("mm7"), "Solo")
    sample(page)
    step("7. a Markdown list pasted on a topic becomes its branch; Ctrl+Z once")
    pick(page, "市場")
    paste(page, "- 国内\n  - 若年層\n  - シニア\n- 海外\n\t1. 北米\n")
    want = ["市場", ["国内", ["若年層"], ["シニア"]], ["海外", ["北米"]]]
    check(tree(page)[1] == want, f"{tree(page)}")
    check(not overlaps(page), f"nothing overlaps: {overlaps(page)}")
    undo(page)
    check(tree(page) == SAMPLE_TREE, f"undone: {tree(page)}")
    pick(page, "市場")
    paste(page, "# 章\n本文\n## 節\n* 項\n# 次の章")
    check(tree(page)[1] == ["市場", ["章", ["本文"], ["節", ["項"]]], ["次の章"]], f"headings: {tree(page)}")
    undo(page)
    step("7. a branch copied: a tab-indented text for other programs, the branch itself on another topic")
    pick(page, "技術")
    check(copy(page) == "技術\n\t電池\n\t画面", "the text")
    pick(page, "市場")
    paste(page)
    check(tree(page) == ["新製品", ["市場", ["技術", ["電池"], ["画面"]]], ["技術", ["電池"], ["画面"]]], f"{tree(page)}")
    undo(page)
    check(tree(page) == SAMPLE_TREE, "undone in one step")
    step("7. the copied branch pasted on the empty sheet: boxes joined by lines")
    page.mouse.click(1100, 760)
    paste(page)
    k = page.evaluate("() => Object.values(VT.app.model.doc.nodes).filter(n => n.type !== 'group' && n.parent === 'root').map(n => [VT.app.model.textOf(n.id), n.type, 'tparent' in n])")
    check(sorted(k) == sorted([["技術", "text", False], ["電池", "text", False], ["画面", "text", False]]), f"{k}")
    check(page.evaluate("() => Object.keys(VT.app.model.doc.edges).length") == 2 and tree(page) == SAMPLE_TREE, "two lines, the map as it was")
    undo(page)
    step("7. the whole map copied and pasted: a second map with the same tree")
    page.evaluate("() => { const g = Object.values(VT.app.model.doc.nodes).find(n => n.gkind); VT.app.sel.only('node', g.id); VT.app.requestRender(); }")
    check(copy(page).endswith("新製品\n\t市場\n\t技術\n\t\t電池\n\t\t画面"), "the text of the whole map")
    page.mouse.move(700, 620)
    paste(page)
    maps = page.evaluate("""() => { const N = VT.app.model.doc.nodes; return Object.values(N).filter(n => n.gkind).map(g => { const t = VT.Tree.of(N, g.id), f = id => [VT.app.model.textOf(id)].concat(t.kids[id].map(f)); return [f(t.root), g.troot === t.root]; }); }""")
    check(maps == [[SAMPLE_TREE, True]] * 2, f"{maps}")
    shot(page, "s10mm_7_two")
    undo(page)
    step("7. Ctrl+Shift+Enter duplicates a branch next to it; Ctrl+Shift+G takes the map apart")
    pick(page, "技術")
    page.keyboard.press("Control+Shift+Enter")
    settle(page)
    check(tree(page) == SAMPLE_TREE + [["技術", ["電池"], ["画面"]]], f"{tree(page)}")
    undo(page)
    page.evaluate("() => { const g = Object.values(VT.app.model.doc.nodes).find(n => n.gkind); VT.app.sel.only('node', g.id); VT.app.requestRender(); }")
    page.keyboard.press("Control+Shift+g")
    settle(page)
    k = kinds(page)
    check(tree(page) is None and len(k) == 5 and all(v == ["text", True, False] for v in k.values()), f"{k}")
    check(page.evaluate("() => Object.keys(VT.app.model.doc.edges).length") == 4 and not overlaps(page), f"four lines, nothing overlaps {overlaps(page)}")
    undo(page)
    check(tree(page) == SAMPLE_TREE, "undone")


# ---------- 8 ----------
def both(a, b, want):
    for p in (a, b):
        p.wait_for_function("""want => { const N = VT.app.model.doc.nodes, g = Object.values(N).find(n => n.gkind); if (!g) return false;
            const t = VT.Tree.of(N, g.id), f = id => [VT.app.model.textOf(id)].concat(t.kids[id].map(f)); return JSON.stringify(f(t.root)) === want; }""", arg=__import__("json").dumps(want, ensure_ascii=False, separators=(",", ":")), timeout=5000)


def sec_together(s):
    a, b = s.page(*VIEW), s.page(*VIEW)
    url = s.host.sheet_url("mm8")
    join(a, url, "Alice")
    join(b, url, "Bob")
    sample(a)
    both(a, b, SAMPLE_TREE)
    step("8. both add a child to the same topic at the same moment: both stay, in the same order on both sides")
    pick(a, "市場")
    pick(b, "市場")
    a.keyboard.press("Tab")
    b.keyboard.press("Tab")
    editing(a)
    editing(b)
    a.keyboard.type("国内")
    b.keyboard.type("海外")
    a.keyboard.press("Enter")
    b.keyboard.press("Enter")
    a.wait_for_function("() => { const M = VT.app.model; return Object.keys(M.doc.nodes).map(i => M.textOf(i)).filter(t => t === '国内' || t === '海外').length === 2; }")
    want = tree(a)
    check(sorted(x[0] for x in want[1][1:]) == ["国内", "海外"], f"{want}")
    both(a, b, want)
    settle(a)
    settle(b)
    where = lambda p: sorted((n["text"], round(n["x"]), round(n["y"])) for n in nodes(p))
    b.wait_for_function("w => JSON.stringify(Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'topic').map(n => [VT.app.model.textOf(n.id), Math.round(n.x), Math.round(n.y)]).sort()) === w",
                        arg=a.evaluate("() => JSON.stringify(Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'topic').map(n => [VT.app.model.textOf(n.id), Math.round(n.x), Math.round(n.y)]).sort())"))
    check(where(a) == where(b), "drawn at the same places on both sides")
    step("8. Ctrl+Z takes back only my own topic")
    undo(a)
    both(a, b, [want[0], ["市場", ["海外"]], want[2]])
    step("8. a branch somebody is typing in cannot be deleted or dragged away")
    pick(b, "電池")
    b.keyboard.press("F2")
    editing(b)
    a.wait_for_function("() => Object.keys(VT.app.ui.locks || {}).length > 0")
    before = tree(a)
    pick(a, "技術")
    a.keyboard.press("Delete")
    check(tree(a) == before, f"not deleted: {tree(a)}")
    m = node_by_text(a, "市場")
    hold(a, "技術", m["cx"], m["cy"])
    a.mouse.up()
    settle(a)
    check(tree(a) == before, f"not moved: {tree(a)}")
    toast = a.evaluate("() => document.body.innerText")
    check("Bob さんがこの枝の中を操作しています" in toast, "who is in the way is said")
    b.keyboard.press("Escape")
    editing(b, False)
    step("8. Ctrl+Z does not take a topic away somebody else has put a child under")
    pick(a, "新製品")
    grow(a, ["<Tab>", "体制", "<Enter>"])
    editing(a, False)
    b.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).some(i => VT.app.model.textOf(i) === '体制')")
    settle(b)
    pick(b, "体制")
    grow(b, ["<Tab>", "営業", "<Enter>"])
    editing(b, False)
    a.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).some(i => VT.app.model.textOf(i) === '営業')")
    undo(a)
    a.wait_for_timeout(300)
    check(tree(a)[-1] == ["体制", ["営業"]], f"still there, with Bob's child under it: {tree(a)}")
    step("8. what one folds is folded for the other")
    settle(a)
    pick(a, "技術")
    a.keyboard.press("Control+/")
    b.wait_for_function("() => !Object.keys(VT.app.model.doc.nodes).some(i => VT.app.model.textOf(i) === '電池' && document.querySelector('.node[data-node-id=\"' + i + '\"]'))")
    check("電池" not in drawn(b), f"{drawn(b)}")
    step("8. two topics put under each other at the same moment: no loop, the same tree on both sides")
    a.keyboard.press("Control+/")
    settle(a)
    for p in (a, b):
        p.evaluate("() => VT.app.sel.clear()")
    swap = """([x, y]) => { const N = VT.app.model.doc.nodes, f = t => Object.keys(N).find(i => VT.app.model.textOf(i) === t); VT.app.model.apply({ type: 'updateNode', id: f(x), patch: { tparent: f(y) } }); VT.app.requestRender(); }"""
    # an edit made just before the cut, not sent yet: the app itself lets nobody edit while it is cut off (s8_view_only.py)
    unsent = """([x, y]) => { const N = VT.app.model.doc.nodes, f = t => Object.keys(N).find(i => VT.app.model.textOf(i) === t); VT.app.model.ynodes.get(f(x)).set('tparent', f(y)); }"""
    a.evaluate("() => VT.app.provider.disconnect()")
    a.evaluate(unsent, ["市場", "技術"])
    b.evaluate(swap, ["技術", "市場"])
    b.wait_for_timeout(500)
    ta, tb = tree(a), tree(b)
    check(ta != tb, f"neither has seen the other's yet: {ta} / {tb}")
    a.evaluate("() => VT.app.provider.connect()")
    a.wait_for_function("() => VT.app.provider.synced")
    a.wait_for_timeout(1000)
    ta, tb = tree(a), tree(b)
    texts = lambda t: [t[0]] + [x for k in t[1:] for x in texts(k)]
    check(ta == tb and sorted(texts(ta)) == sorted(n["text"] for n in nodes(a)), f"{ta} / {tb}")


# ---------- 9 ----------
def menu_click(page, text, *keys):
    n = node_by_text(page, text)
    page.mouse.click(n["cx"], n["cy"], button="right")
    for k in keys:
        page.click(f'[data-key="{k}"]')


def sec_more(s):
    """The second half of the keys (scenario section 2), and the menu."""
    page = s.page(*VIEW)
    join(page, s.host.sheet_url("mm9"), "Solo")
    sample(page)
    pick(page, "市場")
    arrange(page, "right")
    step("9. Ctrl+Enter puts a parent in between, Ctrl+Delete takes only the topic")
    pick(page, "画面")
    grow(page, ["<Control+Enter>", "部品", "<Enter>"])
    editing(page, False)
    check(tree(page)[2] == ["技術", ["電池"], ["部品", ["画面"]]], f"{tree(page)}")
    settle(page)
    pick(page, "部品")
    page.keyboard.press("Control+Delete")
    check(tree(page) == SAMPLE_TREE, f"{tree(page)}")
    settle(page)
    pick(page, "技術")
    page.keyboard.press("Control+Delete")
    check(tree(page) == ["新製品", ["市場"], ["電池"], ["画面"]], f"the children take its place: {tree(page)}")
    undo(page)
    settle(page)
    step("9. Alt+Right = below the sibling before, Alt+Left = after the parent; the page stays")
    url = page.url
    pick(page, "画面")
    page.keyboard.press("Alt+ArrowRight")
    check(tree(page)[2] == ["技術", ["電池", ["画面"]]], f"{tree(page)}")
    settle(page)
    page.keyboard.press("Alt+ArrowLeft")
    check(tree(page) == SAMPLE_TREE, f"{tree(page)}")
    settle(page)
    page.keyboard.press("Alt+ArrowLeft")
    check(tree(page) == ["新製品", ["市場"], ["技術", ["電池"]], ["画面"]] and page.url == url, f"{tree(page)}")
    page.keyboard.press("Alt+ArrowLeft")
    check(tree(page)[-1] == ["画面"] and page.url == url, "a main branch stays")
    undo(page)
    undo(page) if tree(page) != SAMPLE_TREE else None
    check(tree(page) == SAMPLE_TREE, f"{tree(page)}")
    settle(page)
    step("9. Shift+arrows select several; Delete removes them together")
    pick(page, "電池")
    page.keyboard.press("Shift+ArrowDown")
    check(selected(page) == ["電池", "画面"], f"{selected(page)}")
    page.keyboard.press("Delete")
    check(tree(page) == ["新製品", ["市場"], ["技術"]], f"{tree(page)}")
    undo(page)
    settle(page)
    step("9. several with the mouse: Ctrl+click, Shift+click, a drag over an empty place; then dragged / folded together")
    page.keyboard.press("Escape")
    for mod, names in (("Control", ("電池", "画面")), ("Shift", ("市場", "画面"))):
        page.mouse.click(1200, 120)
        for i, name in enumerate(names):
            n = node_by_text(page, name)
            if i:
                page.keyboard.down(mod)
            page.mouse.click(n["cx"], n["cy"])
            if i:
                page.keyboard.up(mod)
        check(sorted(selected(page)) == sorted(names), f"{mod}+click: {selected(page)}")
    page.mouse.click(1200, 120)
    a, b = node_by_text(page, "電池"), node_by_text(page, "画面")
    x1, x2 = min(a["x"], b["x"]) - 8, max(a["x"] + a["w"], b["x"] + b["w"]) + 4
    y1, y2 = min(a["y"], b["y"]) - 8, max(a["y"] + a["h"], b["y"] + b["h"]) + 8
    page.mouse.move(x1, y1)
    page.mouse.down()
    page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, steps=4)
    page.mouse.move(x2, y2, steps=4)
    page.mouse.up()
    check(sorted(selected(page)) == ["画面", "電池"], f"range: {selected(page)}")
    m = node_by_text(page, "市場")
    hold(page, "電池", m["cx"], m["cy"])
    page.mouse.up()
    settle(page)
    check(tree(page) == ["新製品", ["市場", ["電池"], ["画面"]], ["技術"]], f"both moved: {tree(page)}")
    undo(page)
    settle(page)
    check(tree(page) == SAMPLE_TREE, f"one step: {tree(page)}")
    for name, kid in (("市場", "国内"),):
        pick(page, name)
        grow(page, ["<Tab>", kid, "<Enter>"])
        editing(page, False)
        settle(page)
    page.mouse.click(1200, 120)
    n = node_by_text(page, "市場")
    page.mouse.click(n["cx"], n["cy"])
    n = node_by_text(page, "技術")
    page.keyboard.down("Control")
    page.mouse.click(n["cx"], n["cy"])
    page.keyboard.up("Control")
    page.keyboard.press("Control+/")
    settle(page)
    check(drawn(page) == sorted(["新製品", "市場", "技術"]), f"both folded: {drawn(page)}")
    undo(page)
    undo(page)
    settle(page)
    check(tree(page) == SAMPLE_TREE and len(drawn(page)) == 5, f"{tree(page)}")
    step("9. Ctrl+Alt+/ folds all, again: opens all; the menu opens one level")
    pick(page, "画面")
    grow(page, ["<Tab>", "液晶", "<Enter>"])
    editing(page, False)
    settle(page)
    pick(page, "新製品")
    page.keyboard.press("Control+Alt+/")
    settle(page)
    check(drawn(page) == sorted(["新製品", "市場", "技術"]), f"{drawn(page)}")
    page.keyboard.press("Control+Alt+/")
    settle(page)
    check(len(drawn(page)) == 6, f"{drawn(page)}")
    menu_click(page, "新製品", "mm-levels", "mm-l2")
    settle(page)
    check(drawn(page) == sorted(["新製品", "市場", "技術", "電池", "画面"]), f"two levels: {drawn(page)}")
    step("9. what is not there yet says so in the menu")
    menu_click(page, "画面")
    page.wait_for_timeout(200)
    shot(page, "s10mm_9_menu")
    keys = page.evaluate("() => Object.fromEntries([...document.querySelectorAll('.ctx-root [data-key]')].map(e => [e.dataset.key, e.textContent]))")
    check("F2" in keys["edit"] and "Enter" not in keys["edit"], f"編集 is F2 in a map (Enter adds a sibling): {keys['edit']}")
    print("  menu:", " | ".join(keys.values()), flush=True)
    words = page.evaluate("() => [...document.querySelectorAll('[data-key=mm-image],[data-key=mm-boundary],[data-key=mm-summary]')].map(e => e.textContent)")
    check(len(words) == 3 and all("未実装" in w for w in words), f"{words}")
    page.keyboard.press("Escape")
    step("9. Ctrl+G inside the map says why not, nothing changes")
    before = tree(page)
    pick(page, "画面")
    page.keyboard.press("Control+g")
    check(tree(page) == before and page.evaluate("() => Object.values(VT.app.model.doc.nodes).filter(n => n.type === 'group').length") == 1, "no group was made")


# ---------- 10 ----------
def sec_file(s):
    import json, pathlib, tempfile
    page = s.page(*VIEW)
    page.on("dialog", lambda d: d.accept())
    join(page, s.host.sheet_url("mm10"), "Alice")
    sample(page)
    step("10. Ctrl+D: the avatar is the next sibling")
    pick(page, "市場")
    page.keyboard.press("Control+d")
    settle(page)
    check(tree(page) == ["新製品", ["市場"], ["市場"], ["技術", ["電池"], ["画面"]]] and not overlaps(page), f"{tree(page)}")
    undo(page)
    settle(page)
    step("10. Alt+drag onto another topic: an avatar goes there, the original stays")
    page.keyboard.press("Escape")
    a = node_by_text(page, "市場")
    page.keyboard.down("Alt")
    page.mouse.move(a["cx"], a["cy"])
    page.mouse.down()
    page.mouse.move(a["cx"] - 12, a["cy"])
    page.wait_for_timeout(700)  # the others make room for it
    b = node_by_text(page, "電池")
    for i in range(1, 11):
        page.mouse.move(a["cx"] + (b["cx"] - a["cx"]) * i / 10, a["cy"] + (b["cy"] - a["cy"]) * i / 10)
    page.mouse.up()
    page.keyboard.up("Alt")
    settle(page)
    check(tree(page) == ["新製品", ["市場"], ["技術", ["電池", ["市場"]], ["画面"]]], f"{tree(page)}")
    undo(page)
    check(tree(page) == SAMPLE_TREE, f"one step: {tree(page)}")
    settle(page)
    step("10. saved to a file, opened in another sheet, brought in a second time: the tree, the order, the fold, the arrangement")
    pick(page, "技術")
    page.keyboard.press("Control+/")
    settle(page)
    page.keyboard.press("Escape")
    with page.expect_download() as d:
        page.keyboard.press("Control+s")
    f = pathlib.Path(tempfile.mkdtemp(prefix="vthink-mm-")) / "map.vthink.json"
    d.value.save_as(str(f))
    raw = json.loads(f.read_text(encoding="utf-8"))
    check(raw["version"] == 1 and [n for n in raw["nodes"] if n.get("gkind") == "mindmap" and n["type"] == "group" and n.get("troot")], "the file: version 1, a group with gkind and troot")
    page.goto(s.host.sheet_url("mm10b"))
    page.wait_for_function("() => window.VT && VT.app && VT.app.model && document.getElementById('btn-file')")
    page.wait_for_timeout(500)
    for n, item in ((1, "file-open"), (2, "file-import")):
        page.click("#btn-file")
        with page.expect_file_chooser() as fc:
            page.click(f'.ctx-root [data-key="{item}"]')
        fc.value.set_files(str(f))
        page.wait_for_function("n => Object.values(VT.app.model.doc.nodes).filter(x => x.gkind === 'mindmap').length === n", arg=n)
        page.wait_for_timeout(400)
        got = page.evaluate("""() => { const N = VT.app.model.doc.nodes; return Object.keys(N).filter(i => N[i].gkind).map(g => { const t = VT.Tree.of(N, g);
            const f = i => [VT.app.model.textOf(i)].concat(t.kids[i].map(f)); return [f(t.root), t.ids.filter(i => N[i].hidden).length]; }); }""")
        check(got == [[SAMPLE_TREE, 2]] * n, f"{item}: {got}")
    shot(page, "s10mm_10_imported")


PICTURE = """async top => { const A = VT.app, N = A.model.doc.nodes, g = Object.keys(N).find(i => N[i].gkind), t = VT.Tree.of(N, g);
    const ids = top ? VT.Tree.below(t, t.ids.find(i => A.model.textOf(i) === top)) : [g].concat(t.ids), set = {};
    ids.forEach(i => { set[i] = 1; });
    const s = VT.ClipImage.snapshot(A, set, {}), r = await VT.ClipImage.rasterize(s);
    return [s.root.querySelectorAll('.mm-branch').length, s.root.querySelectorAll('.mm-add').length, await VT.ClipImage.blobToBase64(r.blob)]; }"""


def sec_picture(s):
    import base64
    page = s.page(*VIEW)
    join(page, s.host.sheet_url("mm11"), "Alice")
    sample(page)
    pick(page, "画面")
    grow(page, ["<Tab>", "液晶", "<Tab>", "有機", "<Enter>"])
    settle(page)
    step("11. the picture of a copied map, and of one branch, has the lines of the family (and no + buttons)")
    for name, top, want in (("map", None, 6), ("branch", "技術", 4)):
        lines, plus, png = page.evaluate(PICTURE, top)
        (OUT / f"s10mm_11_{name}.png").write_bytes(base64.b64decode(png))
        check((lines, plus) == (want, 0), f"{name}: {lines} lines, {plus} buttons")


SECTIONS = {"1": sec_loop, "2": sec_keys, "3": sec_shape, "4": sec_fold, "5": sec_drag, "6": sec_inout, "7": sec_text, "8": sec_together, "9": sec_more, "10": sec_file, "11": sec_picture}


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
