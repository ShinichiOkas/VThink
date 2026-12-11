"""E2E stage 6: node kinds (memo / doc / class) on top of the base box, with real mouse and keyboard.

Alice and Bob share a sheet. Alice makes the three new kinds from the canvas right-click menu
("メモを作る" / "文章を作る" / "クラスを作る"), edits them (a memo: its text; a doc: Markdown, drawn rendered after
the commit, with <script> / <img onerror> / javascript: links escaped; a class: name, properties and
operations compartments by double-click), Bob sees them, lines connect them, Ctrl+Z works, the style menu
(font / text colour / background / frame) and the avatar / group / layout commands apply to the new kinds
exactly like to a plain box (inheritance from the base kind), two people cannot edit the same node, the doc
and class can be resized, an old node with no `type` attribute reads as the base box, a new edge kind inherits
the base line, and everything survives a reload and a host restart.

Run: .venv\\Scripts\\python tests/e2e/s6_node_kinds.py     (free port + temp data dir)
Screenshots: tests/e2e/out/s6_*.png
"""
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from host import Host, join, reload, restart_noise
from lib import wait_page_saved
from stage1_smoke import OUT, check, handle_center, step, wait_editor
from stage3_groups import box, drag, errors, wait_js, watch_errors

SHEET = "kinds"
# (no fixed port: Host picks a free one, so parallel runs do not collide)

XSS_DOC = (
    "# 見出し\n- りんご\n- みかん\n1. 一番\n2. 二番\n\n**太字** と *斜体* と `code`\n> 引用\n"
    "[リンク](https://example.com) [悪](javascript:window.__xss=1)\n"
    "<script>window.__xss=1</script><img src=x onerror=\"window.__xss=1\">"
)


def shot(page, name):
    p = OUT / f"s6_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def node_ids(page, kind=None):
    return page.evaluate(
        "k => Object.keys(VT.app.model.doc.nodes).filter(i => !k || VT.app.model.doc.nodes[i].type === k).sort()", kind)


def make(page, key, x, y):
    """Right-click empty canvas at (x, y), choose the menu item `key`; returns the new node id (its editor is open)."""
    before = set(node_ids(page))
    page.mouse.click(x, y, button="right")
    page.locator(f'.ctx-menu .ctx-item[data-key="{key}"]').click()
    wait_editor(page)
    new = [i for i in node_ids(page) if i not in before]
    check(len(new) == 1, f"menu item {key} made exactly one node")
    return new[0]


def kind_of(page, nid):
    return page.evaluate("id => VT.app.model.doc.nodes[id].type", nid)


def node_attr(page, nid, key):
    return page.evaluate("([id, k]) => VT.app.model.doc.nodes[id][k]", [nid, key])


def content(page, nid):
    return page.evaluate("id => Object.assign({}, VT.app.model.doc.contents[VT.app.model.doc.nodes[id].contentId])", nid)


def rect(page, nid):
    return page.evaluate("id => { const n = VT.app.model.doc.nodes[id]; return {x: n.x, y: n.y, w: n.w, h: n.h}; }", nid)


def menu_keys(page):
    return page.evaluate("() => Array.from(document.querySelectorAll('.ctx-menu .ctx-item')).map(e => e.dataset.key)")


def right_click_node(page, nid):
    b = box(page, nid)
    page.mouse.click(b["cx"], b["cy"], button="right")
    page.wait_for_selector(".ctx-menu")


def rule_ys(page, nid):
    return page.evaluate(
        "id => Array.from(document.querySelectorAll(`.node[data-node-id=\"${id}\"] .cls-rule`)).map(e => e.getBoundingClientRect().y)", nid)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s6-kinds-")
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport={"width": 1400, "height": 850})
            cb = browser.new_context(viewport={"width": 1400, "height": 850})
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, url, "Alice")
            join(pb, url, "Bob")

            # ------------------------------------------------------------------ minimal skeleton: 3 kinds from the menu
            step("the canvas menu offers ボックス / メモ / 文章 / クラス / 表 next to each other")
            pa.mouse.click(250, 200, button="right")
            pa.wait_for_selector(".ctx-menu")
            keys = menu_keys(pa)
            check(all(k in keys for k in ["create", "create-memo", "create-doc", "create-class", "table"]), f"menu items present: {keys[:8]}")
            labels = pa.evaluate("() => Array.from(document.querySelectorAll('.ctx-menu .ctx-item')).slice(0, 5).map(e => e.querySelector('.ctx-label').textContent)")
            check(labels[:4] == ["ここにボックスを作る", "メモを作る", "文章を作る", "クラスを作る"], f"menu labels: {labels}")
            pa.keyboard.press("Escape")

            step("メモを作る: a yellow sticky note appears and its editor opens with the text selected")
            memo = make(pa, "create-memo", 250, 200)
            check(kind_of(pa, memo) == "memo", "node kind is memo")
            check(pa.evaluate("document.getElementById('editor').value") == "no name", "new memo starts as 'no name'")
            pa.keyboard.type("牛乳を買う")
            pa.keyboard.press("Enter")  # a memo is edited like a box: Enter commits
            check(not pa.evaluate("VT.app.editor.isEditing()"), "Enter committed the memo")
            check(pa.evaluate("id => VT.app.model.textOf(id)", memo) == "牛乳を買う", "memo text")
            fill = pa.evaluate("id => getComputedStyle(document.querySelector(`.node[data-node-id=\"${id}\"] .box`)).fill", memo)
            check(fill == "rgb(255, 241, 168)", f"memo default background is the sticky yellow: {fill}")
            check(pa.locator(f'.node[data-node-id="{memo}"] .memo-fold').count() == 1, "memo has the folded corner")
            check(pa.evaluate("id => document.querySelector(`.node[data-node-id=\"${id}\"]`).dataset.kind", memo) == "memo", "DOM data-kind=memo")

            step("文章を作る: Markdown is typed in the textarea (Enter = new line), Ctrl+Enter commits and it is drawn rendered")
            doc = make(pa, "create-doc", 700, 230)
            check(kind_of(pa, doc) == "doc", "node kind is doc")
            check(pa.evaluate("document.getElementById('editor').value") == "# no name", "new doc starts with a heading placeholder")
            pa.keyboard.type(XSS_DOC)
            check(pa.evaluate("VT.app.editor.isEditing()"), "Enter inside a doc did not commit")
            pa.keyboard.press("Control+Enter")
            check(not pa.evaluate("VT.app.editor.isEditing()"), "Ctrl+Enter committed the doc")
            q = f'.node[data-node-id="{doc}"] .md-doc'
            check(pa.locator(q + " h1").inner_text() == "見出し", "heading rendered as <h1>")
            check(pa.locator(q + " ul li").count() == 2, "bullet list: 2 <li> in <ul>")
            check(pa.locator(q + " ol li").count() == 2, "numbered list: 2 <li> in <ol>")
            check(pa.locator(q + " strong").inner_text() == "太字", "bold rendered as <strong>")
            check(pa.locator(q + " em").inner_text() == "斜体", "italic rendered as <em>")
            check(pa.locator(q + " code").first.inner_text() == "code", "inline code rendered as <code>")
            check(pa.locator(q + " blockquote").count() == 1, "quote rendered as <blockquote>")
            check(pa.locator(q + " a").count() == 1 and pa.locator(q + " a").get_attribute("href") == "https://example.com",
                  "only the https link became a link (javascript: stays text)")
            check(pa.locator(q + " script, " + q + " img").count() == 0, "no <script> / <img> element inside the rendered doc (escaped)")
            check("<script>window.__xss=1</script>" in pa.locator(q).inner_text(), "the <script> source is shown as plain text")
            check(pa.evaluate("window.__xss") is None, "nothing was executed (window.__xss undefined)")
            shot(pa, "1_doc_rendered")

            step("クラスを作る: name / properties / operations compartments, each edited by double-click")
            cls = make(pa, "create-class", 330, 520)
            check(kind_of(pa, cls) == "class", "node kind is class")
            check(set(content(pa, cls)) >= {"text", "props", "ops"}, f"class content has text / props / ops: {sorted(content(pa, cls))}")
            pa.keyboard.type("Order")
            pa.keyboard.press("Enter")  # in the name compartment a plain Enter commits
            check(content(pa, cls)["text"] == "Order", "class name")
            ys = rule_ys(pa, cls)
            b = box(pa, cls)
            check(len(ys) == 2 and b["y"] < ys[0] < ys[1] < b["y"] + b["h"], f"two rules split three compartments: {ys}")
            pa.mouse.dblclick(b["cx"], (ys[0] + ys[1]) / 2)
            wait_editor(pa)
            pa.keyboard.type("+ id: int\n- total: Money")
            check(pa.evaluate("VT.app.editor.isEditing()"), "Enter in the properties list is a new line")
            pa.keyboard.press("Control+Enter")
            check(content(pa, cls)["props"] == "+ id: int\n- total: Money", "properties are 2 lines")
            ys = rule_ys(pa, cls)
            b = box(pa, cls)
            pa.mouse.dblclick(b["cx"], (ys[1] + b["y"] + b["h"]) / 2)
            wait_editor(pa)
            pa.keyboard.type("+ pay(): void\n+ cancel(): void")
            pa.keyboard.press("Control+Enter")
            check(content(pa, cls)["ops"] == "+ pay(): void\n+ cancel(): void", "operations are 2 lines")
            lines = pa.evaluate("id => Array.from(document.querySelectorAll(`.node[data-node-id=\"${id}\"] .cls-line`)).map(e => e.textContent)", cls)
            check(lines == ["+ id: int", "- total: Money", "+ pay(): void", "+ cancel(): void"], f"class face lists the items: {lines}")
            check(pa.evaluate("id => document.querySelector(`.node[data-node-id=\"${id}\"] .cls-name`).textContent", cls) == "Order", "class name drawn bold in the header")
            check(rect(pa, cls)["w"] >= 160, "class has at least the minimum width")
            shot(pa, "2_three_kinds")

            step("Bob sees all three, rendered the same way")
            wait_js(pb, "() => Object.keys(VT.app.model.doc.nodes).length === 3")
            for nid, k in [(memo, "memo"), (doc, "doc"), (cls, "class")]:
                check(kind_of(pb, nid) == k, f"Bob: {nid} is a {k}")
            check(pb.locator(f'.node[data-node-id="{doc}"] .md-doc h1').inner_text() == "見出し", "Bob sees the rendered Markdown heading")
            check(pb.locator(f'.node[data-node-id="{doc}"] .md-doc script').count() == 0 and pb.evaluate("window.__xss") is None, "Bob: nothing executed")
            check(pb.evaluate("id => Array.from(document.querySelectorAll(`.node[data-node-id=\"${id}\"] .cls-line`)).length", cls) == 4, "Bob sees the class compartments")
            shot(pb, "3_bob_view")

            # ------------------------------------------------------------------ inherited base behaviour
            step("lines connect the new kinds (memo -> doc, doc -> class) like boxes")
            mb = box(pa, memo)
            pa.mouse.move(mb["cx"], mb["cy"], steps=3)
            hp = handle_center(pa, memo, "e")
            db = box(pa, doc)
            drag(pa, hp["x"], hp["y"], db["cx"], db["cy"], steps=12)
            wait_js(pa, "() => Object.keys(VT.app.model.doc.edges).length === 1", timeout=15000)
            check(len(pa.evaluate("Object.keys(VT.app.model.doc.edges)")) == 1, "line memo -> doc")
            db = box(pa, doc)
            pa.mouse.move(db["cx"], db["cy"], steps=3)
            hp = handle_center(pa, doc, "s")
            cb_ = box(pa, cls)
            drag(pa, hp["x"], hp["y"], cb_["cx"], cb_["cy"], steps=12)
            wait_js(pa, "() => Object.keys(VT.app.model.doc.edges).length === 2", timeout=15000)
            es = pa.evaluate("() => Object.values(VT.app.model.doc.edges).map(e => [VT.app.model.doc.nodes[e.from.nodeId].type, VT.app.model.doc.nodes[e.to.nodeId].type])")
            check(sorted(es) == [["doc", "class"], ["memo", "doc"]], f"lines between kinds: {es}")
            wait_js(pb, "() => Object.keys(VT.app.model.doc.edges).length === 2")
            pa.mouse.click(1250, 700)

            step("moving a memo works; Ctrl+Z puts it back (Bob follows)")
            before = rect(pa, memo)
            mb = box(pa, memo)
            drag(pa, mb["cx"] - 20, mb["cy"] + 10, mb["cx"] + 30, mb["cy"] + 90, steps=10)
            after = rect(pa, memo)
            check(abs(after["x"] - before["x"] - 50) < 3 and abs(after["y"] - before["y"] - 80) < 3, f"memo moved by (50, 80): {before} -> {after}")
            wait_js(pb, "([id, x]) => Math.abs(VT.app.model.doc.nodes[id].x - x) < 1", [memo, after["x"]])
            pa.mouse.click(1250, 700)
            pa.keyboard.press("Control+z")
            check(rect(pa, memo) == before, "Ctrl+Z restored the memo position")
            wait_js(pb, "([id, x]) => Math.abs(VT.app.model.doc.nodes[id].x - x) < 1", [memo, before["x"]])

            step("style menu = inherited from the base: font / text colour / background / frame / avatar / line / delete on every new kind")
            for nid, k in [(memo, "memo"), (doc, "doc"), (cls, "class")]:
                right_click_node(pa, nid)
                keys = menu_keys(pa)
                need = ["edit", "avatar", "font", "tcolor", "bg", "border", "group", "link", "delete"]
                check(all(x in keys for x in need), f"{k}: menu has {need}")
                pa.keyboard.press("Escape")

            step("background colour: メモ → 青, then 標準 gives the kind's yellow back (default look = kind default)")
            right_click_node(pa, memo)
            pa.locator('.ctx-menu .ctx-item[data-key="bg"]').click()
            pa.locator('.ctx-menu .ctx-item[data-key="bg-9"]').click()
            check(node_attr(pa, memo, "bg") == "#2b7de9", "memo.bg = blue after the menu")
            fill = pa.evaluate("id => getComputedStyle(document.querySelector(`.node[data-node-id=\"${id}\"] .box`)).fill", memo)
            check(fill == "rgb(43, 125, 233)", f"memo is blue: {fill}")
            wait_js(pb, "id => VT.app.model.doc.nodes[id].bg === '#2b7de9'", memo)
            right_click_node(pa, memo)
            pa.locator('.ctx-menu .ctx-item[data-key="bg"]').click()
            pa.locator('.ctx-menu .ctx-item[data-key="bg-0"]').click()
            check(node_attr(pa, memo, "bg") is None, "標準 removed the bg attribute")
            fill = pa.evaluate("id => getComputedStyle(document.querySelector(`.node[data-node-id=\"${id}\"] .box`)).fill", memo)
            check(fill == "rgb(255, 241, 168)", f"memo back to its kind's yellow: {fill}")

            step("font size 大(18) on the class: the class grows to fit (kind.fit), Bob sees the new size")
            w0 = rect(pa, cls)
            right_click_node(pa, cls)
            pa.locator('.ctx-menu .ctx-item[data-key="font"]').click()
            pa.locator('.ctx-menu .ctx-item[data-key="font-size"]').click()
            pa.locator('.ctx-menu .ctx-item[data-key="fsize-18"]').click()
            check(content(pa, cls).get("fsize") == 18, "class content fsize = 18")
            w1 = rect(pa, cls)
            check(w1["w"] >= w0["w"] and w1["h"] > w0["h"], f"class grew (taller lines): {w0} -> {w1}")
            wait_js(pb, "([id, w]) => VT.app.model.doc.nodes[id].w === w", [cls, w1["w"]])
            pa.mouse.click(1250, 700)
            pa.keyboard.press("Control+z")  # back to the default size
            check(content(pa, cls).get("fsize") is None, "Ctrl+Z undid the font size")

            step("avatar (Ctrl+D) of a memo: shares the content, same kind; editing one changes both")
            mb = box(pa, memo)
            pa.mouse.click(mb["cx"], mb["cy"])
            pa.keyboard.press("Control+d")
            memos = node_ids(pa, "memo")
            check(len(memos) == 2 and len({node_attr(pa, m, "contentId") for m in memos}) == 1, f"2 memo avatars share one content: {memos}")
            check(pa.evaluate("id => document.querySelector(`.node[data-node-id=\"${id}\"] .avatar-mark`).style.display", memos[0]) != "none", "the avatar mark (count) is shown")
            pa.keyboard.press("Control+z")
            check(len(node_ids(pa, "memo")) == 1, "Ctrl+Z removed the avatar")
            pa.mouse.click(1250, 700)

            step("group + layout: memo and doc join a group; the grid layout arranges them (kinds take part like boxes)")
            mb = box(pa, memo)
            pa.mouse.click(mb["cx"], mb["cy"])
            db = box(pa, doc)
            pa.keyboard.down("Shift")
            pa.mouse.click(db["cx"], db["y"] + 40)
            pa.keyboard.up("Shift")
            pa.keyboard.press("Control+g")
            gids = node_ids(pa, "group")
            check(len(gids) == 1, "a group was made")
            check(all(pa.evaluate("id => VT.app.model.doc.nodes[id].parent", i) == gids[0] for i in (memo, doc)), "memo and doc are children of the group")
            pa.wait_for_selector("#layout-bar", state="visible")
            pa.click('#layout-bar button[data-layout="grid"]')
            wait_js(pa, "id => VT.app.model.doc.nodes[id].layoutActive === 'grid' && !VT.app.model.anim", gids[0], timeout=15000)
            check(pa.evaluate("id => VT.app.model.doc.nodes[id].layoutActive", gids[0]) == "grid", "group layout is グリッド")
            r1, r2 = rect(pa, memo), rect(pa, doc)
            check(r1["x"] + r1["w"] <= r2["x"] + 1 or r2["x"] + r2["w"] <= r1["x"] + 1 or r1["y"] + r1["h"] <= r2["y"] + 1 or r2["y"] + r2["h"] <= r1["y"] + 1, f"the grid separated memo and doc: {r1} {r2}")
            shot(pa, "4_group_grid")
            pa.mouse.click(1250, 760)
            pa.keyboard.press("Control+z")  # back to the free layout
            wait_js(pa, "id => (VT.app.model.doc.nodes[id].layoutActive || 'free') === 'free' && !VT.app.model.anim", gids[0], timeout=15000)
            check(pa.evaluate("id => VT.app.model.doc.nodes[id].layoutActive || 'free'", gids[0]) == "free", "Ctrl+Z restored the free layout")

            step("resize: dragging a corner handle (bottom right) resizes the doc (Bob sees it)")
            rd0 = rect(pa, doc)
            db = box(pa, doc)
            pa.mouse.click(db["cx"], db["cy"])  # select it: its corner handles appear (kinds.js VT.Resize, the same as for pictures)
            pa.wait_for_selector(f'.node[data-node-id="{doc}"] .rz-handle.rz-se', state="attached")
            gp = pa.evaluate("id => { const r = document.querySelector(`.node[data-node-id=\"${id}\"] .rz-handle.rz-se`).getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }", doc)
            drag(pa, gp["x"], gp["y"], gp["x"] + 70, gp["y"] + 50, steps=10)
            rd1 = rect(pa, doc)
            check(abs(rd1["w"] - rd0["w"] - 70) <= 3 and abs(rd1["h"] - rd0["h"] - 50) <= 3, f"doc resized by about (70, 50): {rd0} -> {rd1}")
            wait_js(pb, "([id, w, h]) => VT.app.model.doc.nodes[id].w === w && VT.app.model.doc.nodes[id].h === h", [doc, rd1["w"], rd1["h"]])
            pa.mouse.click(1250, 760)
            pa.keyboard.press("Control+z")
            check(rect(pa, doc) == rd0, "Ctrl+Z undid the resize")
            pa.mouse.click(1250, 760)

            step("two people cannot edit the same node: Bob edits the class operations, Alice is refused")
            cbx = box(pb, cls)
            ysb = rule_ys(pb, cls)
            pb.mouse.dblclick(cbx["cx"], (ysb[1] + cbx["y"] + cbx["h"]) / 2)
            wait_editor(pb)
            wait_js(pa, "id => !!VT.app.ui.locks[id]", cls)
            check(pa.locator(f'.lock-outline[data-node-id="{cls}"]').count() == 1, "Alice sees Bob's lock outline on the class")
            ab = box(pa, cls)
            pa.mouse.dblclick(ab["cx"], ab["y"] + 15)
            check(not pa.evaluate("VT.app.editor.isEditing()"), "Alice could not start editing the locked class")
            pb.keyboard.type(" //x")
            pb.keyboard.press("Escape")
            wait_js(pa, "id => !VT.app.ui.locks[id]", cls)
            wait_js(pa, "id => VT.app.model.doc.contents[VT.app.model.doc.nodes[id].contentId].ops.endsWith(' //x')", cls)
            pa.mouse.click(1250, 760)

            # ------------------------------------------------------------------ compatibility and extension points
            step("an old node with no `type` attribute is read as the base box; the kind registry resolves it")
            pa.evaluate("""() => {
                const d = VT.app.ydoc;
                d.transact(() => {
                  d.getMap('contents').set('c_old', VT.toYMap({id: 'c_old', text: 'legacy box'}));
                  d.getMap('nodes').set('n_old', VT.toYMap({id: 'n_old', parentId: 'root', contentId: 'c_old', x: 900, y: 600, w: 120, h: 40}));
                });
            }""")
            check(pa.evaluate("VT.app.model.doc.nodes.n_old.type") == "text", "mirror reads the missing type as 'text'")
            check(pa.evaluate("document.querySelector('.node[data-node-id=\"n_old\"]').dataset.kind") == "text", "rendered as the base kind")
            check(pa.evaluate("VT.Kinds.get('box').name") == "text" and pa.evaluate("VT.Kinds.get('from-the-future').name") == "text", "alias box and unknown kinds resolve to the base")
            check(pa.evaluate("['memo','doc','class','image','file','group','table'].every(k => VT.Kinds.isKind({type: k}, 'text'))") is True, "every kind derives from the base")
            pa.evaluate("VT.app.model.apply({type: 'removeNode', id: 'n_old'})")

            step("Markdown corner cases: code inside link text, underscores in a URL, a quote in an attribute-like text")
            html = pa.evaluate("VT.Markdown.render('[`a`](https://x.y/_z_) and [q\"](https://x.y/?a=\"><b>)')")
            check('<a href="https://x.y/_z_" target="_blank" rel="noopener noreferrer"><code>a</code></a>' in html and "\u0000" not in html, f"code in a link, no stray placeholder: {html[:160]}")
            check("<b>" not in html, "a quote in a URL cannot open a tag")

            step("a new KIND can be added with VT.Kinds.define and inherits everything (extension point), edge kinds the same")
            pa.evaluate("""() => {
                VT.Kinds.define('probe', {parent: 'memo', label: 'probe', look: {bg: '#c6f6d5'}});
                VT.EdgeKinds.define('thick', {defaults: {width: 6, style: 'dashed', dir: 'both'}});
            }""")
            pid = pa.evaluate("() => { const m = VT.Kinds.newNode('probe', 1100, 450); VT.app.model.apply({type: 'addNode', content: m.content, node: m.node}); return m.node.id; }")
            check(pa.evaluate("VT.Kinds.get('probe').createLabel") == "メモを作る" and pa.evaluate("VT.Kinds.get('probe').avatar") is True, "probe inherits memo / base capabilities")
            check(pa.evaluate("id => getComputedStyle(document.querySelector(`.node[data-node-id=\"${id}\"] .box`)).fill", pid) == "rgb(198, 246, 213)", "probe overrides only the background")
            check(pa.locator(f'.node[data-node-id="{pid}"] .memo-fold').count() == 1, "probe inherits memo's folded-corner face")
            eid = pa.evaluate("([a, b]) => VT.app.connect(a, b, null, 'thick')", [pid, memo])
            check(pa.evaluate("id => VT.app.model.doc.edges[id].type", eid) == "thick", "edge stores its kind")
            ew = pa.evaluate("id => document.querySelector(`.edge[data-edge-id=\"${id}\"] .stroke`).getAttribute('stroke-width')", eid)
            check(ew == "6", f"edge kind default width applied: {ew}")
            check(pa.evaluate("id => document.querySelector(`.edge[data-edge-id=\"${id}\"] .arrow`).getAttribute('data-dir')", eid) == "both", "edge kind default arrow direction applied (dir is not stamped on a derived kind)")
            check(pa.evaluate("id => VT.app.model.doc.edges[id].dir", eid) is None, "derived edge stores no dir")
            check(pa.evaluate("VT.app.model.doc.edges[Object.keys(VT.app.model.doc.edges)[0]].type") is None, "plain edges have no type attribute (= base line)")
            pa.evaluate("id => VT.app.model.apply({type: 'removeNode', id})", pid)

            # ------------------------------------------------------------------ persistence
            step("reload the page: kinds, content and rendering are still there")
            time.sleep(0.8)
            reload(pa)
            for nid, k in [(memo, "memo"), (doc, "doc"), (cls, "class")]:
                check(kind_of(pa, nid) == k, f"after reload {nid} is a {k}")
            check(pa.locator(f'.node[data-node-id="{doc}"] .md-doc h1').inner_text() == "見出し", "after reload the doc is rendered")
            check(content(pa, cls)["props"] == "+ id: int\n- total: Money", "after reload class props")
            shot(pa, "5_after_reload")

            step("restart the host: the drawing (with kinds) is read back from disk")
            wait_page_saved(host, page=pa)  # the host has written it (a kill does not save)
            host.stop()
            host.start()
            pc = browser.new_context(viewport={"width": 1400, "height": 850}).new_page()
            watch_errors(pc, "Carol")
            join(pc, url, "Carol")
            for nid, k in [(memo, "memo"), (doc, "doc"), (cls, "class")]:
                check(kind_of(pc, nid) == k, f"after restart {nid} is a {k}")
            check(pc.locator(f'.node[data-node-id="{doc}"] .md-doc ul li').count() == 2, "after restart the doc list is rendered")
            check(len(pc.evaluate("Object.keys(VT.app.model.doc.edges)")) == 2, "after restart the lines are there")
            shot(pc, "6_after_restart")

            errs = [e for e in errors if not restart_noise(e)]  # reconnect noise around the host restart (pages stay open)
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
        sys.exit(1)
