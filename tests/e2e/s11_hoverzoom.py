"""S11 E2E: hover zoom (web/js/hoverzoom.js). Zoomed out so far that a node's text cannot be read, the node under the resting mouse is
shown large. Real mouse and wheel; the sheets are built through the model, what is checked is what the page shows.

  1. SIZE     decided per node: the 9 px border from both sides, a readable heading next to unreadable ends, mixed sizes in one node.
  2. WHEN     only after the mouse rested; gone when it leaves, while dragging, panning, editing; zooming with a still mouse counts.
  3. KINDS    every kind with text, a line's text, a group's title; nothing for pictures, icons, empty ones.
  4. EDGES    in the corners of the screen it is moved inwards.
  5. LARGE    a large table, a long text, Markdown / HTML pages: at most 60 % of the screen, the place under the mouse, text still 14 px.
  6. THROUGH  click, double click, drag, right drag and wheel work on what lies below.
  7. ALONE    nobody else sees it; the document, the undo steps and a copied picture stay as they were.
  8. OFFLINE  works while the server is out of reach.
  9. SPEED    300 nodes + 300 lines: the time a mouse move takes (printed; a wide limit).

Run: .venv\\Scripts\\python tests/e2e/s11_hoverzoom.py [section ...]     (free port + temp data dir)
Screenshots: tests/e2e/out/s11hz_*.png
"""
import statistics
import sys

for _s in (sys.stdout, sys.stderr):  # Japanese messages on a cp932 console
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import join
from lib import check, session, shot, step
from s10_mindmap import editing, grow, put_map

W, H = 1280, 800
REST = 320  # ms: longer than the 150 ms the mouse has to rest


# ---------- helpers ----------
MK = """(specs) => { const K = VT.Kinds, ops = [], ids = [];
  for (const s of specs) { const m = K.newNode(s.kind || 'text', s.x, s.y); Object.assign(m.content, s.content || {});
    if (s.text != null) m.content.text = s.text;
    const z = K.sizeFor(m.node, m.content); if (z) Object.assign(m.node, z); Object.assign(m.node, {x: s.x, y: s.y}, s.node || {});
    ops.push({type: 'addNode', content: m.content, node: m.node}); ids.push(m.node.id); }
  VT.app.model.apply({type: 'batch', ops}); VT.app.history.mark(); VT.app.sel.clear(); VT.app.requestRender(); return ids; }"""


def make(page, *specs):
    return page.evaluate(MK, list(specs))


def camera(page, x, y, k):
    page.evaluate("c => { VT.app.camera = c; VT.app.requestRender(); }", {"x": x, "y": y, "k": k})


def at(page, nid, fx=0.5, fy=0.5):
    """The screen point of a node (fractions of its box)."""
    return page.evaluate("""([id, fx, fy]) => { const n = VT.app.model.doc.nodes[id], r = VT.app.svg.getBoundingClientRect();
        const p = VT.toScreen(VT.app.camera, {x: n.x + n.w * fx, y: n.y + n.h * fy}); return [p.x + r.left, p.y + r.top]; }""", [nid, fx, fy])


# what is shown + the size its texts have on the screen (the most common one) + is it really visible
SHOWN = """() => { const h = VT.HoverZoom.shown(); if (!h) return null;
  const by = {}; h.root.querySelectorAll('text, tspan, .md-doc, .md-doc *').forEach(t => { const s = [...t.childNodes].filter(c => c.nodeType === 3).map(c => c.data.trim()).join('');
    if (!s || !t.getClientRects().length) return; const e = t.ownerSVGElement ? t : t.closest('foreignObject');
    const px = Math.round(parseFloat(getComputedStyle(t).fontSize) * e.getScreenCTM().a * 10) / 10; by[px] = (by[px] || 0) + s.length; });
  const el = document.getElementById('hover-zoom'), cs = getComputedStyle(el);
  return {kind: h.kind, id: h.id, x: h.x, y: h.y, w: h.w, h: h.h, text: h.text, px: by, visible: cs.display !== 'none' && cs.visibility === 'visible'}; }"""


def shown(page):
    return page.evaluate(SHOWN)


def rest(page, p):
    page.mouse.move(p[0] - 3, p[1])
    page.mouse.move(p[0], p[1])
    page.wait_for_timeout(REST)
    return shown(page)


def inside(h):
    return h["x"] >= 0 and h["y"] >= 0 and h["x"] + h["w"] <= W and h["y"] + h["h"] <= H


def open_sheet(s, name, who="Alice"):
    page = s.page(W, H)
    join(page, s.host.sheet_url(name), who)
    return page


# ---------- 1 ----------
def size(s):
    page = open_sheet(s, "size")
    step("1. a 14 px text: shown at 8.96 px, not at 9.1 px")
    box, = make(page, {"text": "顧客満足度", "x": 600, "y": 300, "node": {"bg": "#fde2e2", "bcolor": "#e5484d"}})
    for k, want in ((0.65, False), (0.64, True)):
        camera(page, 100, 100, k)
        h = rest(page, at(page, box))
        check(bool(h) == want, f"zoom {k} = {14 * k:.2f} px: {'shown' if want else 'nothing'} ({h})")
    check(h["id"] == box and h["visible"] and h["text"] == "顧客満足度" and list(h["px"]) == ["14"], f"the node itself, its text 14 px on the screen: {h}")
    same = page.evaluate("""id => { const f = e => { const c = getComputedStyle(e); return [c.fill, c.stroke, c.strokeWidth, e.getAttribute('rx')].join(); };
        return [f(VT.HoverZoom.shown().root.querySelector('.box')), f(VT.app.view.nodeEls[id].querySelector('.box'))]; }""", box)
    check(same[0] == same[1], f"same colours, frame and corners as the node: {same}")

    step("1. one picture with a heading that can be read and ends that cannot (zoom 0.35)")
    big, end, small = make(page, {"text": "見出し", "x": 200, "y": 600, "content": {"fsize": 32}}, {"text": "末端の項目", "x": 600, "y": 600},
                           {"text": "小さい注記", "x": 900, "y": 600, "content": {"fsize": 10}})
    camera(page, 100, 100, 0.35)
    check(rest(page, at(page, big)) is None, "heading 32 px x 0.35 = 11.2 px: nothing")
    h = rest(page, at(page, end))
    check(h and h["id"] == end, "end 14 px x 0.35 = 4.9 px: shown")
    shot(page, "s11hz_mixed")
    camera(page, 100, 100, 0.8)
    check(rest(page, at(page, end)) is None, "zoom 0.8: the 14 px one can be read")
    h = rest(page, at(page, small))
    check(h and h["id"] == small and list(h["px"]) == ["14"], f"zoom 0.8: the 10 px one (8 px) is shown, at 14 px: {h and h['px']}")

    step("1. mixed sizes in one node: the size in the middle of its characters decides")
    a, b = make(page, {"text": "{size=30}題{/}\nここから長い本文が続きます", "x": 200, "y": 900}, {"text": "{size=30}長い見出しが主役です{/}\n注", "x": 700, "y": 900})
    camera(page, 100, 0, 0.5)
    h = rest(page, at(page, a))
    check(h and h["px"].get("14") == 13, f"a short heading over a long text: the text is made 14 px: {h and h['px']}")
    check(rest(page, at(page, b)) is None, "a long heading with one small note can be read: nothing")


# ---------- 2 ----------
def when(s):
    page = open_sheet(s, "when")
    a, b = make(page, {"text": "左の箱", "x": 600, "y": 600}, {"text": "右の箱", "x": 1400, "y": 600})
    camera(page, 200, 100, 0.4)
    step("2. after a rest only")
    p = at(page, a)
    for i in range(12):  # moving on the node all the time
        page.mouse.move(p[0] - 6 + i, p[1])
        page.wait_for_timeout(40)
        check(shown(page) is None, "nothing while the mouse moves") if i == 11 else None
    page.wait_for_timeout(REST)
    check(shown(page)["id"] == a, "the mouse rests: shown")
    page.mouse.move(p[0] + 3, p[1] + 1)
    check(shown(page)["id"] == a, "a small move on the node: stays")
    page.mouse.move(p[0], p[1] + 200)
    check(shown(page) is None, "off the node: gone at once")
    check(rest(page, at(page, b))["id"] == b, "the other node")
    page.mouse.move(500, 20)
    page.wait_for_timeout(50)
    check(shown(page) is None, "onto the toolbar: gone")

    step("2. the wheel with a still mouse")
    camera(page, 200, 100, 1)
    p = at(page, a)
    check(rest(page, p) is None, "100 %: nothing")
    for _ in range(4):
        page.mouse.wheel(0, 200)
        page.wait_for_timeout(30)
    page.wait_for_timeout(REST)
    k = page.evaluate("VT.app.camera.k")
    check(0.2 < k < 0.4 and shown(page) and shown(page)["id"] == a, f"zoomed out to {k:.2f}, the mouse did not move: shown")
    for _ in range(4):
        page.mouse.wheel(0, -200)
    check(shown(page) is None, "zooming: gone")
    page.wait_for_timeout(REST)
    check(shown(page) is None, "back at 100 %: nothing")

    step("2. not while dragging, panning or editing")
    camera(page, 200, 100, 0.4)
    p = at(page, a)
    check(rest(page, p), "shown")
    page.mouse.down()
    check(shown(page) is None, "pressed: gone")
    page.mouse.move(p[0] + 30, p[1] + 20, steps=4)
    page.wait_for_timeout(REST)
    check(shown(page) is None and page.evaluate("VT.app.interaction.mode") == "move", "resting in the middle of a drag: nothing")
    page.mouse.up()
    page.wait_for_timeout(REST)
    check(shown(page)["id"] == a, "let go, resting on it: shown again")
    page.mouse.down(button="right")
    page.mouse.move(p[0] + 80, p[1] + 60, steps=4)
    page.wait_for_timeout(REST)
    check(shown(page) is None and page.evaluate("VT.app.interaction.mode") == "pan", "resting in the middle of a pan: nothing")
    page.mouse.up(button="right")
    p = at(page, a)
    rest(page, p)
    page.mouse.dblclick(*p)
    page.wait_for_function("VT.app.editor.isEditing()")
    page.wait_for_timeout(REST)
    page.mouse.move(p[0] + 2, p[1])
    q = at(page, b)
    page.mouse.move(*q)
    page.wait_for_timeout(REST)
    check(shown(page) is None, "while a text is edited: nothing, also on another node")
    page.keyboard.press("Escape")
    check(rest(page, q)["id"] == b, "after the edit: shown")
    page.mouse.click(*q, button="right")
    page.wait_for_selector(".ctx-menu")
    page.wait_for_timeout(REST)
    check(shown(page) is None, "a menu is open: nothing")
    page.keyboard.press("Escape")


# ---------- 3 ----------
PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="


def kinds(s):
    page = open_sheet(s, "kinds")
    step("3. every kind with text")
    names = ["text", "memo", "doc", "class", "pill", "chevron"]
    texts = {"doc": "# 題\n\n本文の行です", "class": "注文"}
    ids = make(page, *[{"kind": n, "text": texts.get(n, "文字 " + n), "x": 200 + (i % 4) * 500, "y": 200 + (i // 4) * 500,
                        "content": {"props": "番号: int\n日付: date", "ops": "確定()"} if n == "class" else {}} for i, n in enumerate(names)])
    camera(page, 150, 80, 0.4)
    for n, i in zip(names, ids):
        h = rest(page, at(page, i))
        check(h and h["id"] == i and inside(h) and "14" in h["px"], f"{n}: shown ({h and h['px']})")
        shot(page, "s11hz_kind_" + n)

    step("3. the topics of a mind map, down to those with only a line under them")
    page.evaluate("() => { VT.app.camera = {x: 100, y: 100, k: 1}; VT.app.requestRender(); }")
    put_map(page, 700, 700)
    grow(page, ["製品", "<Enter>", "<Tab>", "技術", "<Enter>", "<Tab>", "電池", "<Enter>", "<Tab>", "寿命を延ばす", "<Enter>"])
    editing(page, False)
    page.evaluate("() => { const a = VT.app, n = Object.values(a.model.doc.nodes).find(n => n.gkind); a.sel.clear(); a.camera = {x: 600 - n.x * .3, y: 400 - n.y * .3, k: 0.3}; a.requestRender(); }")
    for text in ("製品", "技術", "電池", "寿命を延ばす"):
        i = page.evaluate("t => Object.values(VT.app.model.doc.nodes).find(n => VT.app.model.textOf(n.id) === t).id", text)
        h = rest(page, at(page, i))
        check(h and h["id"] == i and h["text"] == text and list(h["px"]) == ["14"], f"{text}: shown, 14 px")
    check(page.evaluate("VT.HoverZoom.shown().root.querySelectorAll('.mm-under').length") == 1, "the last one with the line under it")
    shot(page, "s11hz_topic")

    step("3. the text of a line, the title of a group")
    r = page.evaluate("""() => { const a = VT.app, K = VT.Kinds;
        const mk = (x, y) => { const m = K.newNode('text', x, y); m.content.text = '端'; a.model.apply({type: 'addNode', content: m.content, node: m.node}); return m.node.id; };
        const p = mk(300, 1300), q = mk(900, 1300), e = a.connect(p, q), e0 = a.connect(p, q, 's');
        a.model.apply({type: 'updateEdge', id: e, patch: {label: '依頼する', color: '#e5484d'}});
        a.sel.clear(); a.sel.add('node', p); a.sel.add('node', q); const g = a.groupSelection(); a.editor.commit();
        a.model.apply({type: 'updateContent', id: a.model.doc.nodes[g].contentId, patch: {text: '受付の流れ'}});
        a.sel.clear(); a.camera = {x: 150, y: -100, k: 0.4}; a.requestRender();
        const c = el => { const b = el.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; };
        return {e, g, label: c(a.view.edgeEls[e]._lg), title: c(a.view.groupEls[g].childNodes[2]), outline: [c(a.view.groupEls[g].childNodes[0])[0], a.view.groupEls[g].childNodes[0].getBoundingClientRect().bottom]}; }""")
    h = rest(page, r["label"])
    check(h and h["kind"] == "edge" and h["id"] == r["e"] and h["text"] == "依頼する" and list(h["px"]) == ["14"], f"the line's text: {h}")
    shot(page, "s11hz_edge_label")
    h = rest(page, r["title"])
    check(h and h["kind"] == "group" and h["id"] == r["g"] and h["text"].startswith("受付の流れ") and h["h"] < 60, f"the group's title only: {h}")
    shot(page, "s11hz_group_title")
    h = rest(page, r["outline"])
    check(h and h["id"] == r["g"] and abs(h["x"] + h["w"] / 2 - r["outline"][0]) < 3 and abs(h["y"] + h["h"] / 2 - r["outline"][1]) < 60, f"on the group's lower edge: the title at the mouse: {h}")

    step("3. nothing without text")
    hash_ = page.evaluate("""async b64 => { const b = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
        return (await VT.Attach.upload(new File([b], 'p.png', {type: 'image/png'}))).hash; }""", PNG)
    ids = make(page, {"kind": "image", "x": 1600, "y": 1200, "text": None, "content": {"kind": "image", "hash": hash_, "name": "p.png", "mime": "image/png", "text": ""}, "node": {"w": 200, "h": 200}},
               {"text": "", "x": 1900, "y": 1200}, {"kind": "junction", "x": 2100, "y": 1200},
               {"kind": "polygon", "x": 2300, "y": 1200, "node": {"w": 120, "h": 90, "bg": "#2b7de9", "fillop": 1, "pw": 120, "ph": 90, "pts": [[0, 0], [120, 0], [60, 90]]}})
    for what, i in zip(("a picture", "an empty box", "a junction", "a polygon"), ids):
        check(rest(page, at(page, i)) is None, f"{what}: nothing")
    icon = page.evaluate("""() => { const a = VT.app, K = VT.Kinds, ic = [];
        for (const text of ['', '承認者']) { const m = K.newNode('icon', 0, 0); Object.assign(m.content, {icon: 'arrow_right', text});
          Object.assign(m.node, {x: 1600 + ic.length * 300, y: 1500, w: 96, h: 96}); a.model.apply({type: 'addNode', content: m.content, node: m.node}); ic.push(m.node.id); }
        a.requestRender(); return ic; }""")
    check(rest(page, at(page, icon[0])) is None, "an icon without a label: nothing")
    h = rest(page, at(page, icon[1]))
    check(h and h["id"] == icon[1] and h["text"] == "承認者", f"an icon with a label: shown with it ({h and h['text']})")
    shot(page, "s11hz_icon")


# ---------- 4 ----------
def edges(s):
    page = open_sheet(s, "edges")
    step("4. the four corners of the sheet")
    ids = make(page, *[{"text": f"隅にある長めの文章のノード {i}", "x": x, "y": y} for i, (x, y) in enumerate(((0, 0), (5750, 0), (0, 3650), (5750, 3650)))])
    camera(page, 78, 52, 0.2)
    for i, n in enumerate(ids):
        h = rest(page, at(page, n))
        check(h and h["id"] == n and inside(h), f"corner {i}: whole inside the screen: {h}")
        shot(page, f"s11hz_corner{i}")
    camera(page, -20, 52, 0.2)  # cut off by the left edge of the screen (the left bar lies over it: from its right side)
    camera(page, 1280 - 10, 300, 0.2)
    h = rest(page, (1274, at(page, ids[0])[1]))
    check(h and h["id"] == ids[0] and inside(h), f"a node mostly outside the screen: shown whole inside: {h}")


# ---------- 5 ----------
def large(s):
    page = open_sheet(s, "large")

    def fits(h):
        return h and h["w"] <= W * 0.6 + 1 and h["h"] <= H * 0.6 + 1 and inside(h)

    step("5. a table of 40 x 12 (zoom 0.3)")
    t = page.evaluate("""() => { const rows = []; for (let r = 0; r < 40; r++) { rows.push([]); for (let c = 0; c < 12; c++) rows[r].push('行' + (r + 1) + '列' + (c + 1)); }
        const id = VT.app.createTable(40, 12, {x: 100, y: 100}, rows); VT.app.sel.clear(); VT.app.camera = {x: 120, y: 60, k: 0.3}; VT.app.requestRender(); return id; }""")
    for name, fx, fy in (("middle", .52, .5), ("top_left", .06, .04), ("bottom_right", .985, .985)):
        p = at(page, t, fx, fy)
        h = rest(page, p)
        check(fits(h) and h["kind"] == "table" and h["px"].get("14"), f"{name}: at most 60 %, 14 px: {h['w']:.0f} x {h['h']:.0f}")
        cells = page.evaluate("""([x, y]) => { const f = (els) => { for (const r of els) { const b = r.getBoundingClientRect(); if (b.width && x >= b.left && x < b.right && y >= b.top && y < b.bottom) return r.nextSibling.textContent; } return null; };
            return [f(VT.HoverZoom.shown().root.querySelectorAll('.tb-cell')), f(VT.app.view.tableEls[VT.HoverZoom.shown().id].g.querySelectorAll('.tb-cell'))]; }""", p)
        whole = page.evaluate("""t => { const s = VT.HoverZoom.shown(), c = [...s.root.querySelectorAll('.tb-cell')].find(r => r.nextSibling.textContent === t).getBoundingClientRect();
            return c.left >= s.x && c.right <= s.x + s.w && c.top >= s.y && c.bottom <= s.y + s.h; }""", cells[1])
        check(whole and (name != "middle" or cells[0] == cells[1]), f"{name}: the cell under the mouse can be read in it (in the middle: lies under the mouse there too): {cells}")
        shot(page, "s11hz_table_" + name)
    page.mouse.move(*at(page, t, .5, .5))
    page.wait_for_timeout(REST)
    x1 = page.evaluate("VT.HoverZoom.shown().root.querySelector('.tb-cell').getBoundingClientRect().x")
    p = at(page, t, .5, .5)
    page.mouse.move(p[0] + 10, p[1])
    x2 = page.evaluate("VT.HoverZoom.shown().root.querySelector('.tb-cell').getBoundingClientRect().x")
    check(x2 < x1 - 10, f"the part shown follows the mouse at once: {x1:.0f} -> {x2:.0f}")

    step("5. a long text (zoom 0.25)")
    long = "# 長い文書\n\n" + "\n\n".join(f"## 第{i}章\n\n" + "ここは本文です。" * 12 for i in range(1, 31))
    d, = make(page, {"kind": "doc", "text": long, "x": 3000, "y": 0, "node": {"w": 700}})
    camera(page, -500, 60, 0.25)
    page.evaluate("id => { const a = VT.app, n = a.model.doc.nodes[id]; a.model.apply({type: 'updateNode', id, patch: VT.Kinds.sizeFor(n, a.model.doc.contents[n.contentId]) || {}}); a.requestRender(); }", d)
    h = rest(page, at(page, d, .5, .4))
    check(fits(h) and h["px"].get("14"), f"a part of it, 14 px: {h['w']:.0f} x {h['h']:.0f}")
    shot(page, "s11hz_doc")

    step("5. Markdown / HTML files shown as pages; a scrolled page shows the same place")
    files = page.evaluate("""async () => { const a = VT.app, out = {};
        const md = '# 手順\\n\\n' + Array.from({length: 80}, (_, i) => '項目 ' + (i + 1) + ' を確かめる').join('\\n\\n');
        const html = '<h1>報告</h1>' + '<p>HTML の本文です。</p>'.repeat(5);
        for (const [k, name, mime, body, x] of [['md', 'a.md', 'text/markdown', md, 4200], ['html', 'b.html', 'text/html', html, 4800]]) {
          const up = await VT.Attach.upload(new File([body], name, {type: mime})), m = VT.Kinds.newNode('file', 0, 0);
          Object.assign(m.content, {kind: 'file', hash: up.hash, name, mime, size: body.length}); Object.assign(m.node, {x, y: 0, w: 380, h: 440});
          a.model.apply({type: 'addNode', content: m.content, node: m.node}); out[k] = m.node.id; }
        a.camera = {x: -1500, y: 200, k: 0.45}; a.requestRender(); return out; }""")
    page.wait_for_function("f => VT.app.view.nodeEls[f.md].querySelector('.dv-md') && VT.app.view.nodeEls[f.html].querySelector('iframe')", arg=files)
    page.mouse.move(*at(page, files["md"], .5, .4))
    page.mouse.wheel(0, 600)
    page.wait_for_timeout(REST)
    tops = page.evaluate("id => [VT.app.view.nodeEls[id].querySelector('.dv-md').scrollTop, VT.HoverZoom.shown().root.querySelector('.dv-md').scrollTop, VT.app.camera.k]", files["md"])
    check(tops[0] > 300 and tops[0] == tops[1] and tops[2] == 0.45, f"the wheel scrolls the page below, the copy shows the same place: {tops}")
    check(fits(shown(page)), "at most 60 %")
    shot(page, "s11hz_md")
    page.mouse.move(20 + at(page, files["html"], 1)[0], 700)
    h = rest(page, at(page, files["html"], .5, .4))
    check(fits(h) and h["id"] == files["html"], f"an HTML page: {h and h['text']}")
    page.wait_for_timeout(300)
    shot(page, "s11hz_html")


# ---------- 6 ----------
def through(s):
    page = open_sheet(s, "through")
    a, b = make(page, {"text": "上のノードの長い文章です", "x": 1000, "y": 600}, {"text": "隣のノード", "x": 1000, "y": 660})
    camera(page, 200, 100, 0.3)
    step("6. click, drag and double click on the node below")
    p = at(page, a)
    rest(page, p)
    page.mouse.click(*p)
    check(page.evaluate("VT.app.sel.nodeIds()") == [a], "a click selects it")
    n0 = page.evaluate("id => VT.app.model.doc.nodes[id].x", a)
    page.wait_for_timeout(REST)
    check(shown(page), "shown over the selected node")
    check(page.evaluate("VT.HoverZoom.shown().root.querySelectorAll('.selected, .handle, .rz').length") == 0, "without the marks of the selection")
    page.mouse.down()
    page.mouse.move(p[0] - 60, p[1], steps=5)
    page.mouse.up()
    n1 = page.evaluate("id => VT.app.model.doc.nodes[id].x", a)
    check(abs(n1 - n0 + 200) < 25, f"a drag moves it: {n0} -> {n1}")
    page.mouse.move(p[0] + 60, p[1])
    page.keyboard.press("Control+z")

    step("6. a neighbour covered by the large one")
    rest(page, p)
    h, q = shown(page), at(page, b)
    check(h["id"] == a and h["x"] < q[0] < h["x"] + h["w"] and h["y"] < q[1] < h["y"] + h["h"], "it lies over the neighbour")
    page.evaluate("VT.app.sel.clear()")
    page.mouse.click(*q)
    check(page.evaluate("VT.app.sel.nodeIds()") == [b], "a click there reaches the neighbour")
    rest(page, q)
    page.mouse.dblclick(*q)
    page.wait_for_function("VT.app.editor.nodeId")
    check(page.evaluate("VT.app.editor.nodeId") == b and shown(page) is None, "a double click edits it")
    page.keyboard.press("Escape")

    step("6. right drag and wheel")
    rest(page, p)
    c0 = page.evaluate("VT.app.camera.x")
    page.mouse.down(button="right")
    page.mouse.move(p[0] + 50, p[1], steps=4)
    page.mouse.up(button="right")
    check(abs(page.evaluate("VT.app.camera.x") - c0 - 50) < 2, "a right drag moves the screen")
    rest(page, at(page, a))
    k0 = page.evaluate("VT.app.camera.k")
    page.mouse.wheel(0, 200)
    page.wait_for_timeout(60)
    check(page.evaluate("VT.app.camera.k") < k0, "the wheel zooms")


# ---------- 7 ----------
def alone(s):
    pa, pb = open_sheet(s, "alone"), open_sheet(s, "alone", "Bob")
    step("7. two people on the sheet")
    a, = make(pa, {"text": "共有のノード", "x": 900, "y": 600})
    pb.wait_for_function("id => VT.app.model.doc.nodes[id]", arg=a)
    for p in (pa, pb):
        camera(p, 100, 100, 0.4)
    pa.mouse.move(700, 700)
    pa.wait_for_timeout(200)
    state = "() => [JSON.stringify([...Y.encodeStateVector(VT.app.ydoc)]), VT.app.history.depth(), document.querySelectorAll('.node').length, JSON.stringify(VT.app.model.doc)]"
    pic = "id => new XMLSerializer().serializeToString(VT.ClipImage.snapshot(VT.app, {[id]: true}, {}).root)"
    before, pic0 = pa.evaluate(state), pa.evaluate(pic, a)
    pa.mouse.move(*at(pa, a))
    pa.wait_for_timeout(REST)
    check(shown(pa)["id"] == a, "Alice rests on it: shown")
    check(shown(pb) is None and pb.evaluate("document.getElementById('hover-zoom')") is None, "nothing on Bob's screen")
    shot(pb, "s11hz_bob")
    check(pa.evaluate(state) == before, "the document, the undo steps and the drawing are as before")
    check(pa.evaluate(pic, a) == pic0, "a copied picture is the same with it on the screen")
    step("7. Bob's mouse does not make it go away; his change is shown")
    for i in range(10):
        pb.mouse.move(300 + i * 20, 300)
        pb.wait_for_timeout(30)
    check(shown(pa) and shown(pa)["id"] == a, "still shown")
    pb.evaluate("id => { const n = VT.app.model.doc.nodes[id]; VT.app.model.apply({type: 'updateContent', id: n.contentId, patch: {text: 'ボブが直した'}}); }", a)
    pa.wait_for_function("() => { const h = VT.HoverZoom.shown(); return h && h.text === 'ボブが直した'; }")
    check(True, "the changed text is in it")
    pb.evaluate("id => VT.app.model.apply({type: 'deleteNodes', ids: [id]})", a) if pb.evaluate("() => /deleteNodes/.test(VT.Model.prototype.apply + VT.Model.toString())") else (
        pb.mouse.click(*at(pb, a)), pb.keyboard.press("Delete"))
    pa.wait_for_function("() => !VT.HoverZoom.shown()")
    check(True, "deleted by Bob: gone")


# ---------- 8 ----------
def offline(s):
    page = open_sheet(s, "offline")
    step("8. the server goes away")
    a, = make(page, {"text": "見るだけのとき", "x": 900, "y": 600})
    camera(page, 100, 100, 0.4)
    page.mouse.move(700, 700)
    with s.errors.restart():
        s.host.stop()
        page.wait_for_selector("body.view-only")
        h = rest(page, at(page, a))
        check(h and h["id"] == a and h["visible"], f"view only: shown and visible: {h}")
        shot(page, "s11hz_offline")
        page.mouse.down(button="right")
        page.mouse.move(700, 500, steps=4)
        page.wait_for_timeout(REST)
        check(shown(page) is None, "panning: nothing")
        page.mouse.up(button="right")
        check(rest(page, at(page, a)), "and again after it")
        s.host.start()
        page.wait_for_function("VT.app.canEdit()", timeout=60000)


# ---------- 9 ----------
def speed(s):
    page = open_sheet(s, "speed")
    step("9. 300 nodes + 300 lines")
    page.evaluate("""() => { const a = VT.app, K = VT.Kinds, ops = [], ids = [];
        for (let i = 0; i < 300; i++) { const m = K.newNode('text', 0, 0); m.content.text = 'ノード ' + i; Object.assign(m.node, {x: (i % 20) * 170, y: Math.floor(i / 20) * 110}); ids.push(m.node.id); ops.push({type: 'addNode', content: m.content, node: m.node}); }
        for (let i = 0; i < 300; i++) ops.push({type: 'addEdge', edge: {id: 'e' + i, from: {nodeId: ids[i], anchor: 'auto'}, to: {nodeId: ids[(i * 7 + 1) % 300], anchor: 'auto'}, label: i % 3 ? '' : 'L' + i, dir: 'forward'}});
        a.model.apply({type: 'batch', ops}); a.camera = {x: 120, y: 80, k: 0.33}; a.requestRender();
        window.__t = []; let t0; // the whole handling of one move: from the first listener (window, capture) to the last (window, bubble)
        window.addEventListener('pointermove', () => { t0 = performance.now(); }, true); window.addEventListener('pointermove', () => { __t.push(performance.now() - t0); }); }""")

    def sweep(rests):
        page.evaluate("() => { __t.length = 0; window.__f = []; window.__on = true; let p = performance.now(); const l = t => { __f.push(t - p); p = t; if (__on) requestAnimationFrame(l); }; requestAnimationFrame(l); }")
        n = 0
        for r in range(6):
            for i in range(50):
                page.mouse.move(139 + (i + 1) * 17 * 170 * .33 / 50, 86 + r * 2 * 110 * .33 + i % 3 - 1)
            if rests:
                page.wait_for_timeout(220)
                n += 1 if shown(page) else 0
        r = page.evaluate("() => { __on = false; return [__t.slice(), __f.slice(2)]; }")
        q = lambda a, x: sorted(a)[int(len(a) * x)]
        return {"moves": len(r[0]), "p50": round(statistics.median(r[0]), 2), "p95": round(q(r[0], .95), 2), "max": round(max(r[0]), 2), "frame_p95": round(q(r[1], .95), 1), "shown": n}

    on = sweep(True)
    delay = page.evaluate("() => { const d = VT.HoverZoom.MIN_PX; VT.HoverZoom.MIN_PX = 0; return d; }")  # never too small: the same sweep without it
    off = sweep(True)
    page.evaluate("d => { VT.HoverZoom.MIN_PX = d; }", delay)
    print("  ms per mouse move, with it   :", on, flush=True)
    print("  ms per mouse move, never shown:", off, flush=True)
    check(on["shown"] == 6 and off["shown"] == 0, f"every rest showed one: {on['shown']}")
    step("9. the time it takes to show one (the timer's whole work)")
    t = page.evaluate("""() => { const rows = []; for (let r = 0; r < 60; r++) { rows.push([]); for (let c = 0; c < 15; c++) rows[r].push('値' + r + '-' + c); }
        const st = window.setTimeout; window.__s = []; window.setTimeout = (f, ms, ...a) => st(ms === VT.HoverZoom.DELAY_MS ? () => { const t = performance.now(); f(); __s.push(Math.round((performance.now() - t) * 10) / 10); } : f, ms, ...a);
        const t = VT.app.createTable(60, 15, {x: 0, y: 1900}, rows); VT.app.sel.clear(); VT.app.requestRender(); return t; }""")
    for what, p in (("a node", (120 + 60 * .33, 80 + 18 * .33)), ("a table of 900 cells", None)):
        page.evaluate("__s.length = 0")
        for i in range(5):
            page.mouse.move(1270, 790)
            rest(page, p or at(page, t, .3 + i * .05, .1))
        ms = page.evaluate("__s.slice()")
        print(f"  ms to show {what}: {ms}", flush=True)
    check(on["p95"] < 16, f"a move takes less than a frame: p95 {on['p95']} ms")


SECTIONS = {"size": size, "when": when, "kinds": kinds, "edges": edges, "large": large, "through": through, "alone": alone, "offline": offline, "speed": speed}


def run(names):
    with session("hoverzoom") as s:
        for n in names or SECTIONS:
            SECTIONS[n](s)
            for c in s.contexts:
                c.close()
            s.contexts.clear()
        s.check_errors()
    print("PASS s11_hoverzoom", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(run(sys.argv[1:]))
