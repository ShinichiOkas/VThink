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


SECTIONS = {"1": sec_loop, "2": sec_keys}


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
