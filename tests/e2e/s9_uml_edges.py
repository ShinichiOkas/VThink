"""E2E S9: the UML relations as line styles, and the shapes of a line's two ends (web/js/edgeheads.js). Alice and Bob.

  1. Alice draws A -> B, clicks the line, presses UML▾ in the style bar: the seven relations of a class diagram are there with a
     name and a small picture; ONE click gives line style + both ends; Bob sees it; ONE Ctrl+Z takes it back. Colour, width,
     route and text stay as they were.
  2. The same list in the line's right-click menu (UML の関係), with a check mark on the current relation.
  3. «include» / «extend»: the keyword goes on a line without text only.
  4. 端の形: 始点 / 終点 one by one; 両端の形を入れ替える; the A key and the 矢印 menu go back to the plain arrowheads.
  5. Two lines at once; 書式コピー / 貼り付け and a saved style carry the ends.
  6. A line without the new attributes is drawn as before; an unknown shape name is drawn as the plain arrowhead.
  7. Save (JSON) -> open gives the same; after a server restart the lines look the same.
  8. Hollow shapes hide the line under them (pixels), also in the picture copied as PNG / SVG. A gallery of every relation:
     straight / curve / orthogonal, width 1 and 6 -> tests/e2e/out/s9_uml_*.png, s9_uml_gallery.svg

Run: .venv\\Scripts\\python tests/e2e/s9_uml_edges.py
"""
import base64
import sys

for _s in (sys.stdout, sys.stderr):
    if hasattr(_s, "reconfigure"):
        _s.reconfigure(encoding="utf-8", errors="replace")

from host import join, reload
from lib import OUT, check, session, shot, step, wait_page_saved
from stage1_smoke import handle_center, node_by_text
from stage3_edges import edge_on_screen, wait_label
from stage3_groups import click_empty, make_box, wait_js
from ux_menu_groups import choose, edge_of, item, rclick

SHEET = "umledges"
REQUIRED = {  # id: (label in the list, line style, dir, fromHead, toHead)
    "assoc": ("関連", "solid", "none", None, None),
    "nav": ("誘導可能な関連", "solid", "forward", None, "open"),
    "aggr": ("集約", "solid", "backward", "diamond", None),
    "comp": ("コンポジション", "solid", "backward", "diamondfill", None),
    "gen": ("汎化（継承）", "solid", "forward", None, "triangle"),
    "real": ("実現", "dashed", "forward", None, "triangle"),
    "dep": ("依存", "dashed", "forward", None, "open"),
}


def drawn(page, eid):
    """What is on the screen: the dash, the plain arrowheads, and the shape path at each end (world units)."""
    return page.evaluate(
        """id => { const g = document.querySelector(`#layer-edges .edge[data-edge-id="${id}"]`), a = g.querySelector('.arrow');
             const o = {dash: getComputedStyle(g.querySelector('.stroke')).strokeDasharray !== 'none',
                        arrows: a.style.display === 'none' ? 0 : (a.getAttribute('d').match(/M/g) || []).length, color: getComputedStyle(g.querySelector('.stroke')).stroke};
             for (const s of ['from', 'to']) { const h = g.querySelector(`[data-end-head="${s}"]`);
               o[s] = h ? {cls: h.getAttribute('class'), d: h.getAttribute('d'), fill: getComputedStyle(h).fill, stroke: getComputedStyle(h).stroke,
                           box: (b => ({x: b.x, y: b.y, w: b.width, h: b.height}))(h.getBoundingClientRect())} : null; }
             return o; }""", eid)


def attrs(page, eid):
    e = edge_of(page, eid)
    return tuple(e.get(k) for k in ("style", "dir", "fromHead", "toHead"))


def wait_attrs(page, eid, want):
    page.wait_for_function(
        """([id, w]) => { const e = VT.app.model.edge(id); return e && ['style', 'dir', 'fromHead', 'toHead'].every((k, i) => (e[k] == null ? null : e[k]) === w[i]); }""",
        arg=[eid, list(want)], timeout=10000)


def click_line(page, eid, t=0.3):
    e = edge_on_screen(page, eid)
    p = (e["x1"] + (e["x2"] - e["x1"]) * t, e["y1"] + (e["y2"] - e["y1"]) * t)
    page.mouse.click(*p)
    check(page.evaluate("VT.app.sel.edgeIds()") == [eid], "the line is selected by clicking it")
    return p


def bar_uml(page, key=None):
    page.locator('#style-bar [data-key="sb-uml"]').click()
    page.wait_for_selector(".ctx-menu", state="visible")
    if key:
        item(page, key).click()


def pixels(page, png, pts):
    """RGB of the given points of a PNG (bytes), decoded by the browser."""
    return page.evaluate(
        """async ([b, pts]) => { const bm = await createImageBitmap(await (await fetch('data:image/png;base64,' + b)).blob());
             const c = new OffscreenCanvas(bm.width, bm.height), x = c.getContext('2d'); x.drawImage(bm, 0, 0);
             return pts.map(p => Array.from(x.getImageData(Math.round(p[0]), Math.round(p[1]), 1, 1).data.slice(0, 3))); }""",
        [base64.b64encode(png).decode(), pts])


def gallery(page):
    """Every relation x (straight, curve, ortho) x (width 1, 6), each between two boxes of its own."""
    return page.evaluate(
        """() => { const ops = [{type: 'clear'}], ids = []; const U = VT.EdgeHeads.UML.flatMap(g => g.items);
             const box = (id, x, y, t) => { ops.push({type: 'addContent', content: {id: 'c' + id, text: t}}, {type: 'addNode', node: {id, type: 'text', parentId: 'root', contentId: 'c' + id, x, y, w: t.length > 1 ? 130 : 80, h: 36}}); };
             U.forEach((u, r) => ['straight', 'curve', 'ortho'].forEach((rt, ci) => [1, 2, 6].forEach((w, wi) => {
               const k = u.id + '_' + rt + w, x = 120 + ci * 1000 + wi * 310, y = 40 + r * 110, dy = rt === 'straight' ? 0 : 46;
               box('a' + k, wi === 0 ? x - 50 : x, y, wi === 0 ? u.name.split('（')[0] : 'A'); box('b' + k, x + 190, y + dy, 'B');
               const e = Object.assign({id: 'e' + k, from: {nodeId: 'a' + k, anchor: 'auto'}, to: {nodeId: 'b' + k, anchor: 'auto'}, label: '', width: w, route: rt, style: u.style}, VT.EdgeHeads.patchOf(u.from, u.to));
               for (const q in e) if (e[q] == null) delete e[q];
               ops.push({type: 'addEdge', edge: e}); ids.push(e.id); })));
             VT.app.model.apply({type: 'batch', ops}); VT.app.sel.clear && VT.app.sel.clear(); VT.app.requestRender(); return ids; }""")


def camera(page, x, y, k):
    page.evaluate("([x, y, k]) => { VT.app.camera = {x: -x * k, y: -y * k, k}; VT.app.requestRender(); }", [x, y, k])
    page.wait_for_timeout(200)


def run():
    with session("s9uml") as s:
        url = s.host.sheet_url(SHEET)
        pa, pb = s.page(1600, 1000), s.page(1600, 1000)
        join(pa, url, "Alice")
        join(pb, url, "Bob")

        step("1. draw A -> B, click the line, UML▾ in the style bar: the relations with name and picture")
        for x, y, t in ((300, 300, "A"), (760, 300, "B"), (300, 560, "C"), (760, 560, "D")):
            make_box(pa, x, y, t)
        ids = {t: node_by_text(pa, t)["id"] for t in "ABCD"}
        for a, b in (("A", "B"), ("C", "D")):
            ba, bb = node_by_text(pa, a), node_by_text(pa, b)
            pa.mouse.move(ba["cx"], ba["cy"], steps=3)
            h = handle_center(pa, ids[a], "s")
            pa.mouse.move(h["x"], h["y"], steps=2)
            pa.mouse.down()
            pa.mouse.move(bb["cx"], bb["cy"], steps=12)
            pa.mouse.up()
        e1 = pa.evaluate("id => Object.values(VT.app.model.doc.edges).find(e => e.from.nodeId === id).id", ids["A"])
        e2 = pa.evaluate("id => Object.values(VT.app.model.doc.edges).find(e => e.from.nodeId === id).id", ids["C"])
        plain = drawn(pa, e1)
        check(plain["arrows"] == 1 and not plain["from"] and not plain["to"], "a new line: one filled arrowhead, as before")
        click_empty(pa)
        check(not pa.locator('#style-bar [data-key="sb-uml"]').is_visible(), "no UML button while nothing is selected")
        click_line(pa, e1)
        bar_uml(pa)
        for key, (label, *_rest) in REQUIRED.items():
            row = item(pa, "uml-" + key)
            check(row.locator(".ctx-label").inner_text() == label and row.locator("svg.ctx-line").count() == 1, f"{label}: a row with a picture")
        shot(pa, "s9_uml_bar")
        pa.keyboard.press("Escape")
        before = attrs(pa, e1)
        pa.evaluate("id => { VT.app.history.mark(); VT.app.setEdgeAttr([id], {color: '#c62828', width: 4}); }", e1)
        wait_js(pb, "id => VT.app.model.edge(id).width === 4", e1)
        for key, (label, style, d, fh, th) in REQUIRED.items():
            click_empty(pa)
            click_line(pa, e1)
            bar_uml(pa, "uml-" + key)
            want = (style, d, fh, th)
            wait_attrs(pb, e1, want)
            check(attrs(pa, e1) == want, f"{label}: {want}")
            pb.wait_for_timeout(100)
            o = drawn(pb, e1)
            check(o["dash"] == (style == "dashed") and bool(o["from"]) == bool(fh) and bool(o["to"]) == bool(th) and o["arrows"] == 0, f"{label}: drawn so at Bob's ({o['dash']}, {bool(o['from'])}, {bool(o['to'])})")
            for side, name in (("from", fh), ("to", th)):
                if name:
                    e, b = edge_on_screen(pb, e1), o[side]["box"]
                    x, y = (e["x1"], e["y1"]) if side == "from" else (e["x2"], e["y2"])
                    edge = b["x"] if side == "from" else b["x"] + b["w"]
                    check(abs(edge - x) < 5 and b["y"] < y < b["y"] + b["h"], f"{label}: the shape sits at the {side} end")
                    fill = {"open": "none", "triangle": "rgb(255, 255, 255)", "diamond": "rgb(255, 255, 255)", "diamondfill": "rgb(198, 40, 40)"}[name]
                    check(o[side]["fill"] == fill and o[side]["stroke"] == "rgb(198, 40, 40)", f"{label}: fill {fill}, outline in the line's colour")
            e = edge_of(pa, e1)
            check((e["color"], e["width"], e["label"], e.get("route")) == ("#c62828", 4, "", None), "colour, width, text and route are untouched")
            pa.keyboard.press("Control+z")
            wait_attrs(pb, e1, before)
            check(attrs(pa, e1) == before, "ONE Ctrl+Z takes it back")

        step("2. right-click > UML の関係: the same list, a check mark on the current one")
        e = edge_on_screen(pa, e1)
        at = (e["x1"] + (e["x2"] - e["x1"]) * 0.4, e["y1"] + (e["y2"] - e["y1"]) * 0.4)
        rclick(pa, *at)
        choose(pa, "uml", "uml-gen")
        wait_attrs(pb, e1, ("solid", "forward", None, "triangle"))
        rclick(pa, *at)
        item(pa, "uml").hover()
        marked = pa.evaluate("[...document.querySelectorAll('[data-key^=\"uml-\"]')].filter(r => r.querySelector('.ctx-check').textContent).map(r => r.dataset.key)")
        check(marked == ["uml-gen"], f"汎化 is checked {marked}")
        item(pa, "arrow").hover()
        check(not any(item(pa, k).locator(".ctx-check").inner_text().strip() for k in ("arrow-none", "arrow-forward", "arrow-backward", "arrow-both")), "矢印: no row claims a triangle")
        item(pa, "uml").hover()
        shot(pa, "s9_uml_menu")
        pa.keyboard.press("Escape")

        step("3. «include» / «extend» put the keyword on a line without text only")
        click_line(pa, e2)
        bar_uml(pa, "uml-include")
        wait_attrs(pb, e2, ("dashed", "forward", None, "open"))
        wait_label(pb, e2, "«include»")
        pa.keyboard.press("Control+z")
        wait_js(pb, "id => !VT.app.model.edge(id).label", e2)
        check(attrs(pa, e2)[3] is None, "ONE Ctrl+Z takes the keyword and the ends back")
        pa.evaluate("id => { VT.app.history.mark(); VT.app.setEdgeAttr([id], {label: '自分の文字'}); }", e2)
        click_line(pa, e2)
        bar_uml(pa, "uml-extend")
        wait_attrs(pb, e2, ("dashed", "forward", None, "open"))
        check(edge_of(pa, e2)["label"] == "自分の文字", "the person's own text stays")

        step("4. each end on its own, swap, the A key, the 矢印 menu")
        click_empty(pa)
        click_line(pa, e1)
        bar_uml(pa)
        item(pa, "head-from").hover()
        check(item(pa, "head-from-none").locator(".ctx-check").inner_text().strip() == "✓", "始点: なし is checked")
        shot(pa, "s9_uml_ends")
        item(pa, "head-from-diamond").click()
        wait_attrs(pb, e1, ("solid", "both", "diamond", "triangle"))
        bar_uml(pa, "head-swap")
        wait_attrs(pb, e1, ("solid", "both", "triangle", "diamond"))
        check(edge_of(pa, e1)["from"]["nodeId"] == ids["A"], "swapping the shapes does not touch the connection")
        rclick(pa, *at)
        pa.locator('.ctx-item[data-key="ends"]').hover()
        item(pa, "head-to").hover()
        item(pa, "head-to-arrow").click()
        wait_attrs(pb, e1, ("solid", "both", "triangle", None))
        o = drawn(pb, e1)
        check(o["arrows"] == 1 and o["from"] and not o["to"], "a triangle at one end, the filled arrowhead at the other")
        pa.keyboard.press("a")
        wait_attrs(pb, e1, ("solid", "none", None, None))
        pa.keyboard.press("a")
        wait_attrs(pb, e1, ("solid", "forward", None, None))
        check(drawn(pa, e1)["arrows"] == 1 and not drawn(pa, e1)["to"], "A: the plain arrowheads again")
        bar_uml(pa, "uml-comp")
        rclick(pa, *at)
        choose(pa, "arrow", "arrow-forward")
        wait_attrs(pb, e1, ("solid", "forward", None, None))

        step("5. two lines at once; 書式コピー / 貼り付け and a saved style carry the ends")
        pa.keyboard.down("Shift")
        e = edge_on_screen(pa, e2)
        pa.mouse.click(e["x1"] + (e["x2"] - e["x1"]) * 0.2, e["y1"] + (e["y2"] - e["y1"]) * 0.2)
        pa.keyboard.up("Shift")
        check(sorted(pa.evaluate("VT.app.sel.edgeIds()")) == sorted([e1, e2]), "both lines selected")
        bar_uml(pa, "uml-real")
        for i in (e1, e2):
            wait_attrs(pb, i, ("dashed", "forward", None, "triangle"))
        pa.keyboard.press("Control+z")
        wait_attrs(pb, e1, ("solid", "forward", None, None))
        wait_attrs(pb, e2, ("dashed", "forward", None, "open"))
        click_line(pa, e1)
        bar_uml(pa, "uml-aggr")
        pa.keyboard.press("Control+Shift+c")
        sid = pa.evaluate("VT.app.styleops.saveStyle('集約の線')")
        click_empty(pa)
        click_line(pa, e2, 0.2)
        pa.keyboard.press("Control+Shift+v")
        wait_attrs(pb, e2, ("solid", "backward", "diamond", None))
        bar_uml(pa, "uml-gen")
        pa.locator('#style-bar [data-key="sb-style"]').click()
        item(pa, "preset-" + sid).click()
        wait_attrs(pb, e2, ("solid", "backward", "diamond", None))
        pa.evaluate("() => VT.app.styleops.applyStyle({kind: 'edge', name: '前の版で保存', a: {color: null, style: null, width: null, dir: 'forward'}})")
        wait_attrs(pb, e2, (None, "forward", None, None))

        step("6. old lines and unknown names")
        pa.evaluate("id => VT.app.setEdgeAttr([id], () => ({dir: 'both', fromHead: 'constructor', toHead: 'later-version'}))", e2)
        pb.wait_for_function("id => VT.app.model.edge(id).toHead === 'later-version'", arg=e2)
        pb.wait_for_timeout(100)
        o = drawn(pb, e2)
        check(o["arrows"] == 2 and not o["from"] and not o["to"], "an unknown shape name is drawn as the filled arrowhead")
        pa.evaluate("id => VT.app.setEdgeAttr([id], {dir: 'none'})", e2)

        step("7. every relation: gallery, save -> open, restart")
        eids = gallery(pa)
        wait_js(pb, "n => Object.keys(VT.app.model.doc.edges).length === n", len(eids))
        check(pa.evaluate("""() => Object.keys(VT.app.model.doc.edges).every(id => { const g = document.querySelector(`.edge[data-edge-id="${id}"]`), h = VT.EdgeHeads.of(VT.app.model.edge(id));
                 return g.dataset.fromHead === h.from && g.dataset.toHead === h.to && !/NaN|undefined/.test(g.outerHTML); })"""), "every line of the gallery is drawn")
        snap = "() => JSON.stringify(Object.values(VT.app.model.doc.edges).sort((a, b) => a.id < b.id ? -1 : 1).map(e => [e.id, e.style, e.dir, e.fromHead, e.toHead, e.width, e.route]))"
        look = """() => JSON.stringify([...document.querySelectorAll('#layer-edges .edge')].sort((a, b) => a.dataset.edgeId < b.dataset.edgeId ? -1 : 1).map(g => [g.dataset.edgeId, ...[...g.querySelectorAll('path')].map(p => p.getAttribute('d'))]))"""
        was, seen = pa.evaluate(snap), pa.evaluate(look)
        pa.keyboard.press("Escape")
        with pa.expect_download() as dl:
            pa.keyboard.press("Control+s")
        f = OUT / "s9_uml.vthink.json"
        dl.value.save_as(str(f))
        pb.goto(s.host.sheet_url("umlcopy"))
        pb.wait_for_function("window.VT && VT.app && VT.app.synced === true")
        pb.evaluate("t => VT.SaveLoad.applyReplace(VT.app, VT.SaveLoad.parse(t))", f.read_text(encoding="utf-8"))
        wait_js(pb, "n => Object.keys(VT.app.model.doc.edges).length === n", len(eids))
        check(pb.evaluate(snap) == was, "saved as JSON and opened in another sheet: the same lines")
        wait_page_saved(s.host, page=pa)
        with s.errors.restart():
            s.host.stop()
            s.host.start()
            reload(pa)
        check(pa.evaluate(snap) == was and pa.evaluate(look) == seen, "after a restart of the server and a reload: the same lines, drawn the same")

        step("8. hollow shapes hide the line; pictures")
        for n, (x, y, k) in {"all": (-100, -20, 0.5), "straight": (20, 10, 1.6), "curve": (1020, 10, 1.6), "ortho": (2020, 10, 1.6), "straight2": (20, 610, 1.6), "curve2": (1020, 610, 1.6), "ortho2": (2020, 610, 1.6)}.items():
            camera(pa, x, y, k)
            shot(pa, "s9_uml_gallery_" + n)
        for u, side in (("gen", "to"), ("real", "to"), ("aggr", "from"), ("provided", "to")):
            for rt in ("straight", "curve", "ortho"):
                eid = f"e{u}_{rt}6"
                pos = pa.evaluate("id => { const n = VT.app.model.node(VT.app.model.edge(id).from.nodeId); return [n.x - 20, n.y - 30]; }", eid)
                camera(pa, pos[0], pos[1], 4)
                b = drawn(pa, eid)[side]["box"]
                c = (b["x"] + b["w"] / 2, b["y"] + b["h"] / 2)
                if u in ("gen", "real") and rt == "straight":
                    c = (b["x"] + b["w"] * 0.35, c[1])
                got = pixels(pa, pa.screenshot(), [c])[0]
                check(min(got) > 250, f"{eid}: white inside the shape {got}")
        hidden = pa.evaluate("""() => [...document.querySelectorAll('#layer-edges [data-end-head]')].filter(h => { const id = h.closest('.edge').dataset.edgeId, side = h.dataset.endHead,
                 n = VT.app.model.node(VT.app.model.edge(id)[side].nodeId), b = h.getBBox(); return side === 'to' ? b.x + b.width > n.x + 1 : b.x < n.x + n.w - 1; }).map(h => h.closest('.edge').dataset.edgeId)""")
        check(not hidden, f"no shape reaches under its box {hidden}")
        svg = pa.evaluate("""() => { const es = {}, ns = {}; for (const i in VT.app.model.doc.edges) es[i] = true; for (const i in VT.app.model.doc.nodes) ns[i] = true;
                 const s = VT.ClipImage.snapshot(VT.app, ns, es); return new XMLSerializer().serializeToString(s.root); }""")
        (OUT / "s9_uml_gallery.svg").write_text(svg, encoding="utf-8")
        check(svg.count('data-end-head="') == pa.locator("#layer-edges [data-end-head]").count(), "the picture of the selection holds every shape")
        pc = s.page(1600, 1000)
        pc.goto((OUT / "s9_uml_gallery.svg").as_uri())
        shot(pc, "s9_uml_gallery_svg")
        s.check_errors()
        print("\nALL STEPS PASSED")
        return 0


if __name__ == "__main__":
    try:
        sys.exit(run())
    except AssertionError as e:
        print("\nFAILED:", e, flush=True)
        sys.exit(1)
