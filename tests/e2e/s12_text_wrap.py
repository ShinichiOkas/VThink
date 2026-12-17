"""S12 E2E: a long text wraps (web/js/richtext.js: the box and the mind-map topic, docs/spec/A-editing-core.md).
Real mouse, real keys; what is checked is what the page draws (the <tspan> rows of a node's label).

  1. BOX     long Japanese / long English / a long URL / a text with line breaks / a short text, typed into boxes: the long ones
             break at no more than 20 characters' worth (the box grows downwards), Japanese anywhere, English at blanks, a URL
             inside, the user's line breaks stay, the short box is as before. The editor breaks at the same places (zoom 1 and
             others). Bob, a reload, Ctrl+Z / Ctrl+Y, the copied picture, the hover zoom, a saved file opened again: the same rows.
  2. MANUAL  the width of a box set by hand (corner handle): it wraps at that width, its height is its text's; Bob, reload,
             undo / redo, typing more, 「自動サイズに戻す」.
  3. OLD     a box saved before (wider than the limit, its text on one line) is drawn as before and is never written to.
  4. MAP     long topics in a mind map wrap too (a line break typed in a topic stays) and the map is arranged with their new
             size (no overlaps, no crossings).
  5. FONT    a PC whose font is a little wider draws the same number of rows; a short box stays on one row.

Run: .venv\\Scripts\\python tests/e2e/s12_text_wrap.py [section ...]     (free port + temp data dir)
Screenshots: tests/e2e/out/s12wrap_*.png
"""
import json
import sys
from pathlib import Path

for _s in (sys.stdout, sys.stderr):  # Japanese messages on a cp932 console
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import join, reload
from lib import check, session, step, wait_page_saved
from lib.core import OUT
from s10_mindmap import SHAPE, editing, grow, put_map

VIEW = (1500, 950)
LIMIT = 20 * 14  # the text of a box breaks at 20 characters' worth of the standard size (richtext.js WRAP.EM)
TEXTS = {
    "ja": "長い日本語の文を箱に書いても、箱が横に長く伸び続けず、読みやすい幅で折り返して縦に伸びるようにする。句読点、括弧（かっこ）の扱いも見る。",
    "en": "The quick brown fox jumps over the lazy dog, and then keeps running across the whole field until the sun goes down.",
    "url": "https://example.com/a/very/long/path/that/does/not/have/any/spaces/in/it/index.html?query=value&another=thing",
    "nl": "一行目は短い\n二行目は長い文で、ここは折り返すはずの長さを持っている行です。英語 mixed words も入る。\n三行目",
    "short": "短い文",
}


def shot(page, name):
    p = OUT / f"s12wrap_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


# the rows a node's label draws: its tspans grouped by their y (a zero-width space = an empty row), trailing blanks dropped
ROWS = """(id) => { const g = VT.app.view.nodeEls[id]; if (!g) return null; const rows = [];
    let y = null; g.querySelectorAll('text.label tspan').forEach(t => { const ty = t.getAttribute('y');
        if (ty !== y) { rows.push(''); y = ty; } rows[rows.length - 1] += t.textContent.replace(/\\u200b/g, ''); });
    return rows.map(r => r.replace(/[ \\t]+$/, '')); }"""
# the same from a copy of the drawing (the copied picture, the hover zoom): rows of the first label under `root`
ROWS_IN = """(root) => { const rows = []; let y = null; root.querySelectorAll('text.label tspan').forEach(t => { const ty = t.getAttribute('y');
        if (ty !== y) { rows.push(''); y = ty; } rows[rows.length - 1] += t.textContent.replace(/\\u200b/g, ''); });
    return rows.map(r => r.replace(/[ \\t]+$/, '')); }"""
# the rows the editor's text area shows: a hidden copy with its computed style, the row of every character
EDITOR_ROWS = """() => { const ta = document.getElementById('editor'), cs = getComputedStyle(ta), d = document.createElement('div');
    ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'whiteSpace', 'wordBreak', 'overflowWrap', 'lineBreak',
     'textAlign', 'boxSizing', 'paddingLeft', 'paddingRight', 'width'].forEach(p => d.style[p] = cs[p]);
    d.style.borderLeft = cs.borderLeftWidth + ' solid transparent'; d.style.borderRight = cs.borderRightWidth + ' solid transparent';
    d.style.position = 'fixed'; d.style.left = '0'; d.style.top = '0'; d.style.visibility = 'hidden';
    document.body.appendChild(d); const t = ta.value; d.textContent = t; const tn = d.firstChild, r = document.createRange(), rows = [];
    let cur = '', top = null;
    for (let i = 0; i < t.length; i++) { if (t[i] === '\\n') { rows.push(cur); cur = ''; top = null; continue; }
        r.setStart(tn, i); r.setEnd(tn, i + 1); const q = r.getClientRects(), y = q.length ? q[q.length - 1].top : top;
        if (top !== null && y > top + 2 && cur) { rows.push(cur); cur = ''; } top = y; cur += t[i]; }
    rows.push(cur); d.remove(); return { rows: rows.map(s => s.replace(/[ \\t]+$/, '')), wrapping: ta.classList.contains('wrapping') }; }"""


def rows(page, nid):
    return page.evaluate(ROWS, nid)


def node(page, nid):
    return page.evaluate("id => { const n = VT.app.model.doc.nodes[id]; return n && { x: n.x, y: n.y, w: n.w, h: n.h, fixed: n.fixed || null }; }", nid)


def by_text(page, text):
    return page.evaluate("t => Object.keys(VT.app.model.doc.nodes).find(i => VT.app.model.textOf(i) === t) || null", text)


def screen_box(page, nid):
    return page.evaluate("""id => { const r = VT.app.view.nodeEls[id].querySelector('.box').getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 }; }""", nid)


def text_inside(page, nid, slack=1):
    """Every drawn row lies inside the box (the text uses at most the padding)."""
    return page.evaluate("""([id, s]) => { const g = VT.app.view.nodeEls[id], b = g.querySelector('.box').getBoundingClientRect();
        return [...g.querySelectorAll('text.label tspan')].every(t => { const r = t.getBoundingClientRect();
            return !r.width || (r.left >= b.left - s && r.right <= b.right + s && r.top >= b.top - s && r.bottom <= b.bottom + s); }); }""", [nid, slack])


def type_text(page, text):
    parts = text.split("\n")
    for i, p in enumerate(parts):
        page.keyboard.type(p)
        if i < len(parts) - 1:
            page.keyboard.press("Shift+Enter")


def new_box(page, x, y, text):
    page.mouse.dblclick(x, y)
    editing(page)
    type_text(page, text)
    page.keyboard.press("Enter")
    editing(page, False)
    nid = by_text(page, text)
    check(nid, f"a box with the text {text[:12]!r}...")
    return nid


def camera(page, x, y, k):
    page.evaluate("c => { VT.app.camera = c; VT.app.requestRender(); }", {"x": x, "y": y, "k": k})


def editor_rows(page, nid):
    b = screen_box(page, nid)
    page.mouse.dblclick(b["cx"], b["cy"])
    editing(page)
    got = page.evaluate(EDITOR_ROWS)
    page.keyboard.press("Escape")
    editing(page, False)
    return got


def check_shape(page, ids, who):
    r = {k: rows(page, ids[k]) for k in ids}
    n = {k: node(page, ids[k]) for k in ids}
    check(len(r["ja"]) >= 3 and "".join(r["ja"]) == TEXTS["ja"] and n["ja"]["w"] <= LIMIT + 24, f"{who}: Japanese wraps, no character lost, box <= {LIMIT + 24} wide: {n['ja']} {r['ja']}")
    check(n["ja"]["h"] == len(r["ja"]) * 18 + 18, f"{who}: the box grew downwards to its rows ({len(r['ja'])} rows, h {n['ja']['h']})")
    check(len(r["en"]) >= 3 and " ".join(r["en"]) == TEXTS["en"] and n["en"]["w"] <= LIMIT + 24, f"{who}: English wraps at blanks only (no word cut): {r['en']}")
    check(len(r["url"]) >= 2 and "".join(r["url"]) == TEXTS["url"] and n["url"]["w"] <= LIMIT + 24, f"{who}: the URL is cut inside, nothing lost: {r['url']}")
    nl = TEXTS["nl"].split("\n")
    check(r["nl"][0] == nl[0] and r["nl"][-1] == nl[2] and "".join(r["nl"][1:-1]) == nl[1] and len(r["nl"]) >= 4, f"{who}: the typed line breaks stay, the long line wraps: {r['nl']}")
    natural = page.evaluate("t => VT.Text.measure(t).w", TEXTS["short"])
    check(r["short"] == [TEXTS["short"]] and n["short"]["w"] == natural, f"{who}: the short box is as before ({n['short']['w']} = {natural})")
    for k in ids:
        check(text_inside(page, ids[k]), f"{who}: every row of {k} inside its box")
    return r, n


# ---------- 1 ----------
def sec_box(s):
    pa, pb = s.page(*VIEW), s.page(*VIEW)
    url = s.host.sheet_url("wrap1")
    join(pa, url, "Alice")
    join(pb, url, "Bob")
    step("1. Alice types five texts into new boxes (double-click, keys, Shift+Enter for a line break, Enter)")
    spots = {"ja": (260, 180), "en": (720, 180), "url": (1180, 180), "nl": (330, 520), "short": (820, 520)}
    ids = {k: new_box(pa, *spots[k], TEXTS[k]) for k in TEXTS}
    pa.mouse.click(1400, 900)
    r, n = check_shape(pa, ids, "Alice")
    shot(pa, "1_boxes")

    step("the editor breaks the rows where the drawing does (zoom 1, 0.7, 1.6)")
    for k in ("ja", "en", "url", "nl"):
        e = editor_rows(pa, ids[k])
        check(e["wrapping"] and e["rows"] == r[k], f"editing {k}: {e['rows']}")
    pa.mouse.dblclick(*[screen_box(pa, ids["ja"])[c] for c in ("cx", "cy")])
    editing(pa)
    pa.keyboard.press("End")
    shot(pa, "1_editing")
    pa.keyboard.press("Escape")
    for k in (0.7, 1.6):
        camera(pa, 40, 40, k)
        for t in ("ja", "en"):
            e = editor_rows(pa, ids[t])
            check(e["rows"] == r[t], f"zoom {k}, editing {t}: the same rows")
        b = screen_box(pa, ids["ja"])
        pa.mouse.dblclick(b["cx"], b["cy"])
        editing(pa)
        ta = pa.evaluate("() => { const r = document.getElementById('editor').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }")
        check(all(abs(ta[c] - b[c]) <= 1.5 for c in ("x", "y", "w", "h")), f"zoom {k}: the (scaled) editor lies exactly on the box: {ta} vs {b}")
        shot(pa, f"1_editing_zoom{k}")
        pa.keyboard.press("Escape")
        editing(pa, False)
    camera(pa, 0, 0, 1)
    e = editor_rows(pa, ids["short"])
    check(not e["wrapping"] and e["rows"] == [TEXTS["short"]], "the short box: the editor as before (no wrapping)")

    step("Bob sees the same rows and sizes")
    pb.wait_for_function("n => Object.keys(VT.app.model.doc.nodes).length === n", arg=len(ids))
    for k in ids:
        pb.wait_for_function("([id, w]) => VT.app.model.doc.nodes[id] && VT.app.model.doc.nodes[id].w === w", arg=[ids[k], n[k]["w"]])
        check(rows(pb, ids[k]) == r[k] and node(pb, ids[k]) == n[k], f"Bob: {k} the same")

    step("Ctrl+Z takes the typing back, Ctrl+Y brings the same rows again")
    pa.mouse.click(1400, 900)
    pa.keyboard.press("Control+z")
    pa.wait_for_function("id => !VT.app.model.doc.nodes[id]", arg=ids["short"])
    pa.keyboard.press("Control+y")
    pa.wait_for_function("id => !!VT.app.model.doc.nodes[id]", arg=ids["short"])
    b = screen_box(pa, ids["ja"])
    pa.mouse.dblclick(b["cx"], b["cy"])
    editing(pa)
    pa.keyboard.press("End")
    pa.keyboard.type("追記の文字。")
    pa.keyboard.press("Enter")
    editing(pa, False)
    longer = rows(pa, ids["ja"])
    check("".join(longer) == TEXTS["ja"] + "追記の文字。", f"typed at the end: {longer}")
    pa.keyboard.press("Control+z")
    pa.wait_for_function("([id, t]) => VT.app.model.textOf(id) === t", arg=[ids["ja"], TEXTS["ja"]])
    check(rows(pa, ids["ja"]) == r["ja"] and node(pa, ids["ja"]) == n["ja"], "Ctrl+Z: the rows and the size of before")
    pa.keyboard.press("Control+y")
    pa.wait_for_function("([id, t]) => VT.app.model.textOf(id) === t", arg=[ids["ja"], TEXTS["ja"] + "追記の文字。"])
    check(rows(pa, ids["ja"]) == longer, "Ctrl+Y: the longer rows again")
    pa.keyboard.press("Control+z")
    pa.wait_for_function("([id, t]) => VT.app.model.textOf(id) === t", arg=[ids["ja"], TEXTS["ja"]])

    step("a reload (both): the same rows, nothing written")
    wait_page_saved(s.host, page=pa)
    before = pa.evaluate("() => JSON.stringify(VT.app.model.doc.nodes)")
    reload(pa)
    reload(pb)
    for pg, who in ((pa, "Alice"), (pb, "Bob")):
        for k in ids:
            check(rows(pg, ids[k]) == r[k] and node(pg, ids[k]) == n[k], f"{who} after the reload: {k} the same")
    check(pa.evaluate("() => JSON.stringify(VT.app.model.doc.nodes)") == before, "the nodes are exactly as saved")

    step("the copied picture and the hover zoom draw the same rows")
    for k in ids:
        got = pa.evaluate("([id, f]) => { const s = VT.ClipImage.snapshot(VT.app, {[id]: true}, {}); return (new Function('return ' + f))()(s.root); }", [ids[k], ROWS_IN])
        check(got == r[k], f"copied picture: {k}")
    camera(pa, 0, 0, 0.4)
    for k in ("ja", "en", "url"):
        b = screen_box(pa, ids[k])
        pa.mouse.move(b["cx"] - 3, b["cy"])
        pa.mouse.move(b["cx"], b["cy"])
        pa.wait_for_function("id => { const h = VT.HoverZoom.shown(); return h && h.id === id; }", arg=ids[k])
        got = pa.evaluate("f => (new Function('return ' + f))()(VT.HoverZoom.shown().root)", ROWS_IN)
        check(got == r[k], f"hover zoom: {k}")
    shot(pa, "1_hoverzoom")
    camera(pa, 0, 0, 1)
    pa.mouse.move(1400, 900)

    step("saved to a file and opened again on another sheet: the same rows and sizes")
    work = Path(s.tmp) / "files"
    work.mkdir(exist_ok=True)
    with pa.expect_download() as d:
        pa.click("#btn-file")
        pa.wait_for_selector(".ctx-root", state="visible")
        pa.locator('.ctx-item[data-key="file-save"]').click()
    f = work / "wrap.json"
    d.value.save_as(str(f))
    saved = json.loads(f.read_text(encoding="utf-8"))
    check(saved and "nodes" in json.dumps(saved), "the file was saved")
    pc = s.page(*VIEW, accept_downloads=True)
    pc.on("dialog", lambda dlg: dlg.accept())
    join(pc, s.host.sheet_url("wrap1b"), "Carol")
    with pc.expect_file_chooser() as fc:
        pc.click("#btn-file")
        pc.wait_for_selector(".ctx-root", state="visible")
        pc.locator('.ctx-item[data-key="file-open"]').click()
    fc.value.set_files(str(f))
    pc.wait_for_function("n => Object.keys(VT.app.model.doc.nodes).length === n", arg=len(ids))
    for k in ids:
        nid = by_text(pc, TEXTS[k])
        nn = node(pc, nid)
        check(rows(pc, nid) == r[k] and nn["w"] == n[k]["w"] and nn["h"] == n[k]["h"], f"opened from the file: {k} the same")


# ---------- 2 ----------
def drag_corner(page, nid, corner, dx, dy):
    p = page.evaluate("""([id, c]) => { const r = document.querySelector(`.rz-handle[data-node-id="${id}"][data-corner="${c}"]`).getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2]; }""", [nid, corner])
    page.mouse.move(*p)
    page.mouse.down()
    for i in range(1, 11):
        page.mouse.move(p[0] + dx * i / 10, p[1] + dy * i / 10)
    page.mouse.up()


def sec_manual(s):
    pa, pb = s.page(*VIEW, permissions=["clipboard-read", "clipboard-write"]), s.page(*VIEW)
    url = s.host.sheet_url("wrap2")
    join(pa, url, "Alice")
    join(pb, url, "Bob")
    step("2. a box with a long text; its width is set by hand with the corner handle")
    nid = new_box(pa, 500, 300, TEXTS["ja"])
    auto = node(pa, nid)
    auto_rows = rows(pa, nid)
    b = screen_box(pa, nid)
    pa.mouse.click(b["cx"], b["cy"])
    drag_corner(pa, nid, "se", -120, 80)
    m = node(pa, nid)
    r = rows(pa, nid)
    check(m["fixed"] and m["w"] == auto["w"] - 120, f"manual width {m['w']} (was {auto['w']}), fixed: {m}")
    check(len(r) > len(auto_rows) and "".join(r) == TEXTS["ja"], f"more, narrower rows: {r}")
    check(m["h"] == len(r) * 18 + 18, f"the height is the text's (not the drag's): {m['h']} for {len(r)} rows")
    check(text_inside(pa, nid), "every row inside the box")
    widest = pa.evaluate("id => Math.max(...[...VT.app.view.nodeEls[id].querySelectorAll('text.label tspan')].map(t => t.getComputedTextLength()))", nid)
    check(widest <= m["w"] - 24 + 0.5, f"the rows fit the width less the padding: {widest:.1f} <= {m['w'] - 24}")
    shot(pa, "2_manual")
    e = editor_rows(pa, nid)
    check(e["wrapping"] and e["rows"] == r, f"the editor breaks the same: {e['rows']}")
    pb.wait_for_function("([id, w]) => VT.app.model.doc.nodes[id] && VT.app.model.doc.nodes[id].w === w", arg=[nid, m["w"]])
    check(rows(pb, nid) == r and node(pb, nid) == m, "Bob: the same rows and size")

    step("typing more: the width stays, the box grows downwards")
    b = screen_box(pa, nid)
    pa.mouse.dblclick(b["cx"], b["cy"])
    editing(pa)
    pa.keyboard.press("End")
    pa.keyboard.type("さらに文字を足して、もう一行か二行ぶん長くする。")
    pa.keyboard.press("Enter")
    editing(pa, False)
    m2, r2 = node(pa, nid), rows(pa, nid)
    check(m2["w"] == m["w"] and m2["fixed"] and len(r2) > len(r) and m2["h"] == len(r2) * 18 + 18, f"same width, taller: {m2}")
    pa.keyboard.press("Control+z")
    pa.wait_for_function("([id, h]) => VT.app.model.doc.nodes[id].h === h", arg=[nid, m["h"]])
    check(rows(pa, nid) == r, "Ctrl+Z: the text and rows of before")

    step("a reload (both): the manual width and the rows stay")
    wait_page_saved(s.host, page=pa)
    reload(pa)
    reload(pb)
    for pg, who in ((pa, "Alice"), (pb, "Bob")):
        check(node(pg, nid) == m and rows(pg, nid) == r, f"{who} after the reload: the same")

    step("Ctrl+Z takes the resize back (auto size), Ctrl+Y does it again")
    pa.mouse.click(1400, 900)
    b = screen_box(pa, nid)
    pa.mouse.click(b["cx"], b["cy"])
    drag_corner(pa, nid, "se", 60, 0)
    m3 = node(pa, nid)
    check(m3["w"] == m["w"] + 60 and m3["fixed"], f"wider by hand: {m3}")
    pa.keyboard.press("Control+z")
    pa.wait_for_function("([id, w]) => VT.app.model.doc.nodes[id].w === w", arg=[nid, m["w"]])
    check(node(pa, nid) == m and rows(pa, nid) == r, "Ctrl+Z: back to the narrower manual width")
    pa.keyboard.press("Control+y")
    pa.wait_for_function("([id, w]) => VT.app.model.doc.nodes[id].w === w", arg=[nid, m3["w"]])
    check(node(pa, nid)["h"] == len(rows(pa, nid)) * 18 + 18, "Ctrl+Y: wider again, height = rows")
    got = pa.evaluate("([id, f]) => { const s = VT.ClipImage.snapshot(VT.app, {[id]: true}, {}); return (new Function('return ' + f))()(s.root); }", [nid, ROWS_IN])
    check(got == rows(pa, nid), "the copied picture: the same rows")

    step("Ctrl+C / Ctrl+V and Ctrl+D (an avatar) keep the manual width and the rows")
    m4, r4 = node(pa, nid), rows(pa, nid)
    pa.mouse.click(1400, 900)
    b = screen_box(pa, nid)
    pa.mouse.click(b["cx"], b["cy"])
    count = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).length")
    pa.keyboard.press("Control+c")
    pa.wait_for_timeout(300)
    pa.mouse.move(300, 700)
    pa.keyboard.press("Control+v")
    pa.wait_for_function("n => Object.keys(VT.app.model.doc.nodes).length === n + 1", arg=count)
    pa.mouse.click(b["cx"], b["cy"])
    pa.keyboard.press("Control+d")
    pa.wait_for_function("n => Object.keys(VT.app.model.doc.nodes).length === n + 2", arg=count)
    for other in pa.evaluate("id => Object.keys(VT.app.model.doc.nodes).filter(i => i !== id)", nid):
        o = node(pa, other)
        check(o["fixed"] and o["w"] == m4["w"] and o["h"] == m4["h"] and rows(pa, other) == r4, f"the copy keeps the manual width and rows: {o}")
    pa.keyboard.press("Control+z")
    pa.keyboard.press("Control+z")
    pa.wait_for_function("n => Object.keys(VT.app.model.doc.nodes).length === n", arg=count)
    pa.mouse.click(1400, 900)

    step("the PNG put on the clipboard by Ctrl+C shows the same rows")
    b = screen_box(pa, nid)
    pa.mouse.click(b["cx"], b["cy"])
    pa.evaluate("() => { VT.app.clipboard.lastImage = null; }")  # the earlier copy's
    pa.keyboard.press("Control+c")
    pa.wait_for_function("() => VT.app.clipboard.lastImage && VT.app.clipboard.lastImage.kind === 'copy'", timeout=30000)
    png = None
    for _ in range(10):
        try:
            png = pa.evaluate("""async () => { const it = (await navigator.clipboard.read())[0]; if (!it.types.includes('image/png')) return null;
                const b = await it.getType('image/png'), u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (const c of u) s += String.fromCharCode(c); return btoa(s); }""")
            break
        except Exception as ex:  # small things are written again a moment after the copy
            if "Clipboard data has changed" not in str(ex):
                raise
            pa.wait_for_timeout(300)
    check(png, "a PNG is on the clipboard")
    import base64
    (OUT / "s12wrap_2_clip.png").write_bytes(base64.b64decode(png))
    print("  picture:", OUT / "s12wrap_2_clip.png", flush=True)
    pa.mouse.click(1400, 900)

    step("a long text pasted onto the sheet becomes a box that wraps")
    pa.evaluate("t => navigator.clipboard.writeText(t)", TEXTS["en"])
    pa.mouse.move(400, 750)
    pa.keyboard.press("Control+v")
    pa.wait_for_function("t => Object.keys(VT.app.model.doc.nodes).some(i => VT.app.model.textOf(i) === t)", arg=TEXTS["en"])
    pid = by_text(pa, TEXTS["en"])
    check(" ".join(rows(pa, pid)) == TEXTS["en"] and len(rows(pa, pid)) >= 3 and node(pa, pid)["w"] <= LIMIT + 24, f"the pasted box wraps: {node(pa, pid)} {rows(pa, pid)}")
    pa.keyboard.press("Control+z")
    pa.wait_for_function("id => !VT.app.model.doc.nodes[id]", arg=pid)

    step("right click 「自動サイズに戻す」: no manual width any more, the box measures itself again")
    b = screen_box(pa, nid)
    pa.mouse.click(b["cx"], b["cy"], button="right")
    pa.locator('.ctx-item[data-key="memo-auto"]').click()
    back = node(pa, nid)
    check(not back["fixed"] and back["w"] == auto["w"] and back["h"] == auto["h"] and rows(pa, nid) == auto_rows, f"auto size again: {back}")
    pb.wait_for_function("id => !VT.app.model.doc.nodes[id].fixed", arg=nid)
    check(rows(pb, nid) == auto_rows, "Bob: auto rows too")

    step("a memo of manual size (the same breaking): its editor breaks where it is drawn")
    memo = pa.evaluate("""t => { const m = VT.Kinds.newNode('memo', 900, 650); m.content.text = t; Object.assign(m.node, { fixed: true, w: 220 });
        m.node.h = VT.Kinds.get('memo').minHeightAt(m.node, m.content, 220); VT.app.model.apply({ type: 'addNode', content: m.content, node: m.node }); return m.node.id; }""", TEXTS["nl"])
    mr = rows(pa, memo)
    check(len(mr) >= 5 and text_inside(pa, memo), f"the memo wraps at its width: {mr}")
    e = editor_rows(pa, memo)
    check(e["wrapping"] and e["rows"] == mr, f"its editor: the same rows {e['rows']}")
    b = screen_box(pa, memo)
    pa.mouse.dblclick(b["cx"], b["cy"])
    editing(pa)
    shot(pa, "2_memo_editing")
    pa.keyboard.press("Escape")
    editing(pa, False)


# ---------- 3 ----------
def sec_old(s):
    pa, pb = s.page(*VIEW), s.page(*VIEW)
    url = s.host.sheet_url("wrap3")
    join(pa, url, "Alice")
    step("3. a box as an older version saved it: as wide as its long text, one row")
    old = pa.evaluate("""t => { const m = VT.Text.measure(t), cid = VT.newId('c'), id = VT.newId('n');
        VT.app.model.apply({ type: 'addNode', content: { id: cid, text: t }, node: { id, type: 'text', parentId: 'root', contentId: cid, x: 60, y: 200, w: m.w, h: m.h } });
        return id; }""", TEXTS["ja"])
    n0 = node(pa, old)
    check(n0["w"] > LIMIT + 24 and rows(pa, old) == [TEXTS["ja"]], f"drawn on one row as before: {n0}")
    wait_page_saved(s.host, page=pa)
    join(pb, url, "Bob")
    before = pa.evaluate("() => JSON.stringify(VT.app.model.doc.nodes)")
    reload(pa)
    for pg, who in ((pa, "Alice"), (pb, "Bob")):
        check(node(pg, old) == n0 and rows(pg, old) == [TEXTS["ja"]], f"{who}: the same size, one row")
    pa.wait_for_timeout(600)
    check(pa.evaluate("() => JSON.stringify(VT.app.model.doc.nodes)") == before, "opening wrote nothing")
    shot(pa, "3_old")
    step("once its text is edited, it is measured anew: it wraps")
    b = screen_box(pa, old)
    pa.mouse.dblclick(b["cx"], b["cy"])
    editing(pa)
    pa.keyboard.press("End")
    pa.keyboard.type("！")
    pa.keyboard.press("Enter")
    editing(pa, False)
    check(node(pa, old)["w"] <= LIMIT + 24 and len(rows(pa, old)) >= 3, f"wraps after the edit: {node(pa, old)}")


# ---------- 4 ----------
def fit(page):
    """The camera shows every node (zoom at most 1)."""
    page.evaluate("""() => { const N = Object.values(VT.app.model.doc.nodes).filter(n => n.type !== 'group'), r = VT.app.svg.getBoundingClientRect();
        const x0 = Math.min(...N.map(n => n.x)) - 60, y0 = Math.min(...N.map(n => n.y)) - 90, x1 = Math.max(...N.map(n => n.x + n.w)) + 60, y1 = Math.max(...N.map(n => n.y + n.h)) + 40;
        const k = Math.min(1, r.width / (x1 - x0), r.height / (y1 - y0)); VT.app.camera = { x: -x0 * k + (r.width - (x1 - x0) * k) / 2, y: -y0 * k, k }; VT.app.requestRender(); }""")
    page.wait_for_timeout(100)


def sec_map(s):
    page = s.page(*VIEW)
    join(page, s.host.sheet_url("wrap4"), "Alice")
    step("4. a mind map typed with long topics (Tab = child, Enter = sibling)")
    put_map(page, 700, 450)
    grow(page, ["新しい製品の企画について、関係者みんなで考えたことをまとめる中心のトピック", "<Enter>", "<Tab>",
                TEXTS["ja"], "<Enter>", "<Enter>", TEXTS["en"], "<Enter>", "<Enter>", TEXTS["url"], "<Tab>",
                "短い", "<Enter>", "<Enter>", "もう一つの長い子のトピックで、ここも二行以上に折り返すくらいの長さがある", "<Enter>", "<Enter>"])
    type_text(page, TEXTS["nl"])  # editing a topic: Shift+Enter is a line break
    page.keyboard.press("Enter")
    editing(page, False)
    page.wait_for_function("() => !VT.app.model.anim")
    ids = {k: by_text(page, TEXTS[k]) for k in ("ja", "en", "url")}
    for k, nid in ids.items():
        r, n = rows(page, nid), node(page, nid)
        size = page.evaluate("id => VT.Text.styleOf(VT.app.model.doc.contents[VT.app.model.doc.nodes[id].contentId]).size", nid)
        check(len(r) >= 2 and n["w"] <= 20 * size + 28 and text_inside(page, nid), f"topic {k} ({size} px) wraps within 20 characters' worth: {n} {r}")
    nlt = by_text(page, TEXTS["nl"])
    r = rows(page, nlt)
    nl = TEXTS["nl"].split("\n")
    check(r[0] == nl[0] and r[-1] == nl[2] and "".join(r[1:-1]) == nl[1] and len(r) >= 4 and text_inside(page, nlt), f"a topic with line breaks: they stay, the long line wraps: {r}")
    short = by_text(page, "短い")
    check(rows(page, short) == ["短い"], "a short topic: one row")
    sh = page.evaluate(SHAPE)
    check(all(m["lap"] == 0 and m["cross"] == 0 and m["through"] == 0 for m in sh), f"arranged with the wrapped sizes: no overlap / crossing: {sh}")
    fit(page)
    shot(page, "4_map")
    e = editor_rows(page, ids["ja"])
    check(e["wrapping"] and e["rows"] == rows(page, ids["ja"]), "editing a topic: the same rows")
    page.keyboard.press("Escape")
    b = screen_box(page, short)
    page.mouse.click(b["cx"], b["cy"])  # a topic selected: the two buttons of the map show over it
    page.locator("#gk-bar [data-key=mm-right]").click()
    page.wait_for_function("() => !VT.app.model.anim")
    sh = page.evaluate(SHAPE)
    check(all(m["lap"] == 0 and m["cross"] == 0 for m in sh), f"the tree to the right: no overlap / crossing either: {sh}")
    fit(page)
    shot(page, "4_map_right")


# ---------- 5 ----------
WIDER = "(() => { const m = CanvasRenderingContext2D.prototype.measureText; CanvasRenderingContext2D.prototype.measureText = function (t) { const r = m.call(this, t); return { width: r.width * 1.04 }; }; })();"


def sec_font(s):
    pa = s.page(*VIEW)
    url = s.host.sheet_url("wrap5")
    join(pa, url, "Alice")
    step("5. Bob's PC measures text 4 % wider (a font a little wider): he draws Alice's boxes with the same number of rows")
    texts = dict(TEXTS, t15="もう少し長い日本語の文で、十五字", t19="あいうえおかきくけこ、さしすせそたち。")
    spots = [(260, 160), (720, 160), (1180, 160), (330, 480), (820, 480), (260, 760), (720, 760)]
    ids = {k: new_box(pa, *xy, texts[k]) for k, xy in zip(texts, spots)}
    ctx = s.context(viewport={"width": VIEW[0], "height": VIEW[1]})
    ctx.add_init_script(WIDER)
    pb = ctx.new_page()
    join(pb, url, "Bob")
    pb.wait_for_function("n => Object.keys(VT.app.model.doc.nodes).length === n", arg=len(ids))
    for k, nid in ids.items():
        ra, rb = rows(pa, nid), rows(pb, nid)
        check(len(rb) == len(ra), f"{k}: {len(ra)} rows on both ({rb})")
    shot(pb, "5_wider_font_bob")


SECTIONS = {"1": sec_box, "2": sec_manual, "3": sec_old, "4": sec_map, "5": sec_font}


def run():
    want = [a for a in sys.argv[1:] if a in SECTIONS] or list(SECTIONS)
    with session("s12wrap") as s:
        for k in want:
            SECTIONS[k](s)
            s.check_errors()
    print("\nALL STEPS PASSED")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(run())
    except AssertionError as e:
        print("\nFAILED:", e, flush=True)
        sys.exit(1)
