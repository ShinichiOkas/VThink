"""E2E: when a paste becomes a TABLE (B-03 / B-04, the rule agreed 2026-12-10, docs/clipboard.md).

A table ONLY when there are 2+ columns and every row has the same number of columns. Otherwise it is text (a URL -> a link node).
The clipboard contents are what the apps put there (synthetic paste events with the same flavours; Excel's carry a picture of the
cells as a file too). Ctrl+V with the mouse over the sheet, and the canvas right-click 貼り付け.

  1. 2 x 2 tab-separated text                                   -> a 2 x 2 table
  2. tab-indented code (rows of 1 and 2 columns)                -> a text box with that text
  3. Excel, one cell holding a URL (TSV + 1-cell <table> + picture) -> a link node; the picture is NOT pasted
  4. Excel, one cell holding a word                              -> a text box
  5. Excel, one column of 3 cells                                -> a text box of 3 lines
  6. Excel, 2 x 2 (TSV + <table> + picture)                      -> a table (as before)
  7. right-click 貼り付け of Excel's one URL cell                  -> a link node

Run: .venv\\Scripts\\python tests/e2e/s7_paste_rules.py
"""
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import Host, join
from stage1_smoke import OUT, check, step
from stage3_groups import wait_js, watch_errors, errors, tiny_png
from ux_menu_groups import choose, rclick

VIEW = {"width": 1400, "height": 900}


def xl_html(rows):
    """What Excel puts in text/html for a range."""
    body = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>\r\n" for r in rows)
    return ('<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"></head><body>\r\n'
            '<!--StartFragment--><table border=0 cellpadding=0 cellspacing=0>\r\n' + body + '</table><!--EndFragment--></body></html>')


def xl_plain(rows):
    return "".join("\t".join(r) + "\r\n" for r in rows)


def paste(page, plain, html=None, picture=False):
    """Ctrl+V as the browser hands it to the page: text/plain, text/html, and (Excel) a picture of the cells as a file."""
    page.evaluate(
        """([p, h, png]) => { const dt = new DataTransfer(); if (p) dt.setData('text/plain', p); if (h) dt.setData('text/html', h);
            if (png) { const b = atob(png), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); dt.items.add(new File([u], 'image.png', {type: 'image/png'})); }
            (document.activeElement || document.body).dispatchEvent(new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true})); }""",
        [plain, html, __import__("base64").b64encode(tiny_png()).decode() if picture else None])


def nodes(page):
    return page.evaluate("""() => Object.values(VT.app.model.doc.nodes).map(n => { const c = VT.app.model.doc.contents[n.contentId] || {};
        return {id: n.id, type: n.type, text: c.text, url: c.url || null, rows: n.rows ? n.rows.length : null, cols: n.cols ? n.cols.length : null}; })""")


def added(page, n0, what):
    page.wait_for_function("n => Object.keys(VT.app.model.doc.nodes).length > n", arg=n0, timeout=30000)
    page.wait_for_timeout(300)  # anything else this paste would add (a picture) has had its chance
    all_n = nodes(page)
    new = all_n[n0:] if len(all_n) > n0 else []
    ids = set(page.evaluate("() => Object.keys(VT.app.model.doc.nodes)"))
    check(len(ids) == n0 + 1, f"{what}: exactly one new box ({len(ids) - n0})")
    sel = page.evaluate("() => VT.app.sel.nodeIds()")
    nn = [x for x in all_n if x["id"] in sel] or new
    return nn[0]


def table_grid(page, tid):
    return page.evaluate(
        """id => { const m = VT.app.model.doc, n = m.nodes[id];
                   return n.rows.map(r => n.cols.map(c => { const cid = (n.cells || {})[r + '|' + c]; return cid && m.contents[cid] ? m.contents[cid].text : ''; })); }""", tid)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7pr-")
    data = Path(tmp) / "data"
    data.mkdir()
    (data / "settings.json").write_text(json.dumps({"linkThumbs": False}), encoding="utf-8")  # no link pictures: nothing leaves this PC
    os.environ["VTHINK_LINK_BROWSER"] = ""
    host = Host(data, extra_args=["--no-office"]).start()
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport=VIEW, permissions=["clipboard-read", "clipboard-write"])
            pa = ca.new_page()
            pa.add_init_script("window.open = () => null;")
            watch_errors(pa, "Alice")
            join(pa, host.sheet_url("prules"), "Alice")
            n = lambda: len(pa.evaluate("() => Object.keys(VT.app.model.doc.nodes)"))

            step("1. 2 x 2 tab-separated text -> a table")
            pa.mouse.move(250, 250, steps=2)
            n0 = n()
            paste(pa, "a\tb\r\nc\td\r\n")
            t = added(pa, n0, "2x2 TSV")
            check(t["type"] == "table" and table_grid(pa, t["id"]) == [["a", "b"], ["c", "d"]], f"a 2 x 2 table {t}")

            step("2. tab-indented code -> text")
            pa.mouse.move(600, 250, steps=2)
            n0 = n()
            code = "def f():\n\treturn 1\n"
            paste(pa, code)
            t = added(pa, n0, "ragged tabs")
            check(t["type"] == "text" and t["text"] == "def f():\n\treturn 1", f"a text box with the code {t}")

            step("3. Excel: one cell with a URL (TSV + 1-cell table + picture) -> a link node, no picture")
            pa.mouse.move(250, 450, steps=2)
            n0 = n()
            url = "https://example.com/page?q=1"
            paste(pa, url + "\r\n", xl_html([[url]]), picture=True)
            t = added(pa, n0, "Excel 1 cell URL")
            check(t["type"] == "link" and t["url"] == url, f"a link node {t}")
            check(not any(x["type"] == "image" for x in nodes(pa)) and sum(x["type"] == "table" for x in nodes(pa)) == 1, "no picture, no 1 x 1 table")

            step("4. Excel: one cell with a word -> a text box")
            pa.mouse.move(600, 450, steps=2)
            n0 = n()
            paste(pa, "hello\r\n", xl_html([["hello"]]), picture=True)
            t = added(pa, n0, "Excel 1 cell text")
            check(t["type"] == "text" and t["text"] == "hello", f"a text box {t}")

            step("5. Excel: one column of 3 cells -> a text box of 3 lines")
            pa.mouse.move(900, 450, steps=2)
            n0 = n()
            col = [["x1"], ["x2"], ["x3"]]
            paste(pa, xl_plain(col), xl_html(col), picture=True)
            t = added(pa, n0, "Excel 1 column")
            check(t["type"] == "text" and t["text"] == "x1\nx2\nx3", f"a text box {t}")

            step("6. Excel 2 x 2 (TSV + table + picture) -> a table, as before")
            pa.mouse.move(250, 650, steps=2)
            n0 = n()
            g = [["k1", "k2"], ["v1", "v2"]]
            paste(pa, xl_plain(g), xl_html(g), picture=True)
            t = added(pa, n0, "Excel 2x2")
            check(t["type"] == "table" and table_grid(pa, t["id"]) == g, f"a table {t}")
            check(not any(x["type"] == "image" for x in nodes(pa)), "the picture of the cells was not pasted")

            step("7. right-click 貼り付け of Excel's one URL cell -> a link node")
            url2 = "https://example.org/menu"
            pa.evaluate("""([p, h]) => navigator.clipboard.write([new ClipboardItem({'text/plain': new Blob([p], {type: 'text/plain'}), 'text/html': new Blob([h], {type: 'text/html'})})])""",
                        [url2 + "\r\n", xl_html([[url2]])])
            n0 = n()
            rclick(pa, 900, 700)
            choose(pa, "paste")
            t = added(pa, n0, "menu paste of Excel 1 cell URL")
            check(t["type"] == "link" and t["url"] == url2, f"a link node {t}")
            pa.screenshot(path=str(OUT / "s7pr_all.png"))

            if errors:
                raise AssertionError("page errors: " + "; ".join(errors))
            print("S7 PASTE RULES OK", flush=True)
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    try:
        run()
    except Exception as e:
        print("FAIL:", repr(e), file=sys.stderr, flush=True)
        sys.exit(1)
