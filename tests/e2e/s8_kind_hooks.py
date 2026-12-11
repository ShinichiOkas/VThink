"""E2E for plan K1: what a later part adds to the drawing, the editor and Ctrl+Shift+G keeps working.

One person:
  1. A picture is selected: the 「注釈を書き込む」 button shows over it (it follows every draw).
  2. As an image group, Enter / F2 opens the picture (window.open, recorded here) and no text editor opens.
  3. An image group and an ordinary group selected together: Ctrl+Shift+G turns the image group back into a picture and
     dissolves the ordinary group (its boxes stay). With only the image group selected nothing else is said.
  4. The style bar follows the selection: shown for a selected box, hidden when nothing is selected.
  5. No page errors.

Run: .venv\\Scripts\\python tests/e2e/s8_kind_hooks.py     Screenshots: tests/e2e/out/s8kh_*.png
"""
import sys

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import join
from lib import check, quiet, session, shot, step
from stage3_attachments import PNG1
from stage3_groups import click_empty, make_box

SHEET = "kindhooks"


def ntype(page, nid):
    return page.evaluate("id => { const n = VT.app.model.doc.nodes[id]; return n ? (n.imgg ? 'imagegroup' : n.type) : null; }", nid)


def select(page, ids):
    page.evaluate("ids => { VT.app.sel.clear(); ids.forEach(id => VT.app.sel.add('node', id)); VT.app.requestRender(); }", ids)


def editor_open(page):
    return page.evaluate("() => getComputedStyle(document.getElementById('editor')).display !== 'none'")


def run():
    with session("s8kh") as s:
        page = s.page()
        join(page, s.host.sheet_url(SHEET), "Alice")
        page.evaluate("() => { window.__opened = []; window.open = function (u) { window.__opened.push(String(u)); return null; }; }")

        step("1. a selected picture shows the 「注釈を書き込む」 button")
        page.set_input_files("#attach-input", {"name": "figure.png", "mimeType": "image/png", "buffer": PNG1})
        page.wait_for_function("() => Object.values(VT.app.model.doc.nodes).some(n => n.type === 'image')", timeout=8000)
        g = page.evaluate("() => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.doc.nodes[i].type === 'image')")
        page.wait_for_selector("#imgg-btn", state="visible", timeout=4000)
        check(True, "the button is there over the selected picture")
        click_empty(page)
        page.wait_for_selector("#imgg-btn", state="hidden", timeout=4000)
        check(True, "nothing selected: the button is gone")
        select(page, [g])
        page.wait_for_selector("#imgg-btn", state="visible", timeout=4000)
        page.click("#imgg-btn")
        page.wait_for_function("id => !!VT.app.model.doc.nodes[id].imgg", arg=g)
        check(ntype(page, g) == "imagegroup", "the picture is an image group")

        step("2. Enter / F2 on the image group opens the picture, not a text editor")
        select(page, [g])
        page.keyboard.press("Enter")
        quiet(page, 200)
        opened = page.evaluate("() => window.__opened.slice()")
        check(len(opened) == 1 and "/blob" in opened[0], f"Enter opened the picture once: {opened}")
        check(not editor_open(page), "no text editor")
        page.keyboard.press("F2")
        quiet(page, 200)
        check(len(page.evaluate("() => window.__opened")) == 2, "F2 opened it too")
        check(not editor_open(page), "still no text editor")

        step("3. Ctrl+Shift+G with an image group and an ordinary group: picture back, the group dissolved")
        a = make_box(page, 300, 560, "box A")
        b = make_box(page, 520, 560, "box B")
        select(page, [a, b])
        page.keyboard.press("Control+g")
        page.wait_for_function("([a, b]) => { const N = VT.app.model.doc.nodes; return N[a].parent && N[a].parent === N[b].parent; }", arg=[a, b])
        h = page.evaluate("id => VT.app.model.doc.nodes[id].parent", a)
        check(ntype(page, h) == "group", "box A and box B are in an ordinary group")
        select(page, [g, h])
        page.keyboard.press("Control+Shift+G")
        page.wait_for_function("([g, h]) => { const N = VT.app.model.doc.nodes; return N[g].type === 'image' && !N[h]; }", arg=[g, h])
        check(ntype(page, g) == "image", "the image group is a picture again")
        check(ntype(page, h) is None, "the ordinary group is dissolved")
        check(ntype(page, a) == "text" and ntype(page, b) == "text", "its boxes stay")
        shot(page, "s8kh_03_ungroup")

        step("3b. only an image group selected: Ctrl+Shift+G gives the picture back and says nothing else")
        select(page, [g])
        page.wait_for_selector("#imgg-btn", state="visible", timeout=4000)
        page.click("#imgg-btn")
        page.wait_for_function("id => !!VT.app.model.doc.nodes[id].imgg", arg=g)
        page.evaluate("() => { document.getElementById('toast').textContent = ''; }")
        select(page, [g])
        page.keyboard.press("Control+Shift+G")
        page.wait_for_function("id => VT.app.model.doc.nodes[id].type === 'image'", arg=g)
        toast = page.inner_text("#toast")
        check("解くグループ" not in toast, f"no 'select a group' toast: {toast!r}")

        step("4. the style bar follows the selection")
        select(page, [a])
        page.wait_for_selector("#style-bar", state="visible", timeout=4000)
        check(True, "a selected box: the style bar shows")
        click_empty(page)
        page.wait_for_selector("#style-bar", state="hidden", timeout=4000)
        check(True, "nothing selected: the style bar is hidden")

        s.check_errors()
    return 0


if __name__ == "__main__":
    sys.exit(run())
