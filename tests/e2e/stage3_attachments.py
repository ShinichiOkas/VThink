"""Stage 3 E2E: images and file attachments, two people, the way they really use it.

Alice drops a PNG on the canvas -> both see the picture; she links a text box to it;
she drops a .txt -> a file node; Bob double-clicks it and downloads the same bytes;
Alice pastes an image and a text with Ctrl+V; too-large files are refused with a toast;
delete / undo / move work on an image; after a host restart the picture still renders.

Drop and paste are dispatched as real DOM events carrying a DataTransfer with File
objects (what the browser gives the page on a real drag&drop / Ctrl+V).

Run: .venv\\Scripts\\python tests/e2e/stage3_attachments.py
Screenshots go to tests/e2e/out/s3a_*.png.
"""
import base64
import os
import shutil
import struct
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zlib
from pathlib import Path

from playwright.sync_api import sync_playwright

from host import Host, join, restart_noise
from lib import page_state, wait_page_saved
from stage1_smoke import OUT, check, edges, handle_center, node_by_text, step, wait_editor

errors = []
SHEET = "pics"
LIMIT = 2_000_000  # host limit for this test (VTHINK_MAX_BLOB_BYTES), so the refusal is cheap to hit


def png(w, h, pixel):
    """A real PNG (RGB, 8 bit) from pixel(x, y) -> (r, g, b)."""
    raw = bytearray()
    for y in range(h):
        raw.append(0)
        for x in range(w):
            raw.extend(pixel(x, y))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b""))


# 480x300: red left half, blue right half, a yellow band across the middle -> shown at 320x200
PNG1 = png(480, 300, lambda x, y: (250, 210, 40) if 130 <= y < 170 else ((220, 40, 40) if x < 240 else (40, 80, 220)))
# 120x120 green/white checker (pasted)
PNG2 = png(120, 120, lambda x, y: (30, 170, 80) if (x // 30 + y // 30) % 2 == 0 else (255, 255, 255))
TXT = "hello VThink\nこんにちは 添付\n".encode("utf-8")
TXT_NAME = "メモ 2026.txt"


def shot(page, name):
    p = OUT / f"s3a_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


JS_FILES = """(files) => { const dt = new DataTransfer();
    for (const f of files) {
        const bin = atob(f.b64); const u = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        dt.items.add(new File([u], f.name, {type: f.type}));
    }
    return dt; }"""


def files_arg(files):
    return [{"name": n, "type": t, "b64": base64.b64encode(b).decode()} for n, t, b in files]


def drop_files(page, x, y, files):
    """Drag&drop files from the desktop onto the canvas at screen point (x, y)."""
    dt = page.evaluate_handle(JS_FILES, files_arg(files))
    page.mouse.move(x, y, steps=2)
    for ev in ("dragenter", "dragover", "drop"):
        page.dispatch_event("#canvas", ev, {"dataTransfer": dt, "clientX": x, "clientY": y, "bubbles": True, "cancelable": True})


def paste(page, files=None, text=None):
    """Ctrl+V: a paste event whose clipboardData holds files and/or plain text."""
    page.evaluate(
        """([files, text, make]) => { const dt = (new Function('return ' + make))()(files || []);
            if (text) dt.setData('text/plain', text);
            const ev = new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true});
            (document.activeElement || document.body).dispatchEvent(ev); }""",
        [files_arg(files) if files else None, text, JS_FILES])


def att_nodes(page, kind):
    return page.evaluate(
        """k => Array.from(document.querySelectorAll('#layer-nodes .att-face.att-' + k)).map(f => {
            const g = f.closest('.node'); const r = g.querySelector('.box').getBoundingClientRect();
            const img = f.querySelector('image'); const name = f.querySelector('.att-name');
            return {id: g.dataset.nodeId, hash: f.dataset.hash, x: r.x, y: r.y, w: r.width, h: r.height,
                    cx: r.x + r.width / 2, cy: r.y + r.height / 2,
                    href: img ? img.getAttribute('href') : null, loaded: img ? img.dataset.loaded === '1' : null,
                    name: name ? name.textContent : null};
        })""", kind)


def wait_att(page, kind, count, loaded=True, timeout=8000):
    page.wait_for_function(
        """([k, n, loaded]) => { const fs = document.querySelectorAll('#layer-nodes .att-face.att-' + k);
            if (fs.length !== n) return false;
            return !loaded || k !== 'image' || Array.from(fs).every(f => f.querySelector('image').dataset.loaded === '1'); }""",
        arg=[kind, count, loaded], timeout=timeout)


def fetch_b64(page, href):
    return page.evaluate(
        """async h => { const r = await fetch(h); const b = new Uint8Array(await r.arrayBuffer());
            let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); }""", href)


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s3a-")
    os.environ["VTHINK_MAX_BLOB_BYTES"] = str(LIMIT)
    host = Host(tmp).start()
    url = host.sheet_url(SHEET)
    blob_dir = Path(tmp) / "sheets" / f"{SHEET}.blobs"
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True)
            cb = browser.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True)
            pa, pb = ca.new_page(), cb.new_page()
            watch_errors(pa, "Alice")
            watch_errors(pb, "Bob")
            join(pa, url, "Alice")
            join(pb, url, "Bob")
            pb.wait_for_function("document.querySelectorAll('#people .chip').length === 2")

            step("Alice writes a text box 'idea'")
            pa.mouse.dblclick(250, 300)
            wait_editor(pa)
            pa.keyboard.type("idea")
            pa.keyboard.press("Enter")

            step("Alice drops a PNG from the desktop onto the canvas at (700, 330)")
            drop_files(pa, 700, 330, [("diagram.png", "image/png", PNG1)])
            wait_att(pa, "image", 1)
            wait_att(pb, "image", 1)
            ia, ib = att_nodes(pa, "image")[0], att_nodes(pb, "image")[0]
            check(abs(ia["w"] - 320) < 1.5 and abs(ia["h"] - 200) < 1.5, f"480x300 picture shown at 320x200 ({ia['w']:.0f}x{ia['h']:.0f})")
            check(abs(ia["cx"] - 700) < 2 and abs(ia["cy"] - 330) < 2, "image node is centered on the drop point")
            check(ib["loaded"], "Bob's browser loaded the picture from the host")
            check(base64.b64decode(fetch_b64(pb, ib["href"])) == PNG1, "the bytes Bob gets from the host equal the dropped PNG")
            check((blob_dir / ia["hash"]).read_bytes() == PNG1, f"host stored it next to the sheet: {SHEET}.blobs/{ia['hash'][:12]}…")
            doc_content = pb.evaluate("() => { const m = VT.app.model; const n = Object.values(m.doc.nodes).find(n => n.type === 'image'); return m.doc.contents[n.contentId]; }")
            check(doc_content["kind"] == "image" and doc_content["name"] == "diagram.png" and doc_content["w"] == 480 and doc_content["size"] == len(PNG1)
                  and "b64" not in str(doc_content) and len(str(doc_content)) < 400, f"the shared doc holds only metadata {doc_content}")
            shot(pa, "01_alice_dropped_png")
            shot(pb, "02_bob_sees_png")

            step("Alice draws a line from 'idea' to the picture")
            box = node_by_text(pa, "idea")
            pa.mouse.move(box["cx"], box["cy"], steps=3)
            h = handle_center(pa, box["id"], "e")
            pa.mouse.move(h["x"], h["y"], steps=2)
            pa.mouse.down()
            pa.mouse.move(ia["cx"], ia["cy"], steps=12)
            pa.mouse.up()
            check(len(edges(pa)) == 1, "Alice drew 1 line")
            pb.wait_for_function("document.querySelectorAll('#layer-edges .edge').length === 1")
            e = edges(pb)[0]
            ib = att_nodes(pb, "image")[0]
            check(abs(e["x2"] - ib["x"]) < 2 and ib["y"] <= e["y2"] <= ib["y"] + ib["h"], "Bob sees the line end on the picture's left edge")

            step("Alice drags the picture down by 120px -> the line follows, Bob sees it")
            pa.mouse.move(ia["cx"], ia["cy"], steps=2)
            pa.mouse.down()
            pa.mouse.move(ia["cx"] + 40, ia["cy"] + 120, steps=10)
            pa.mouse.up()
            pb.wait_for_function(f"""() => {{ const f = document.querySelector('#layer-nodes .att-face.att-image');
                const r = f.closest('.node').querySelector('.box').getBoundingClientRect(); return Math.abs(r.y - {ia['y'] + 120}) < 3; }}""")
            ib = att_nodes(pb, "image")[0]
            e = edges(pb)[0]
            check(abs(e["x2"] - ib["x"]) < 2 or abs(e["y2"] - ib["y"]) < 2, "line still ends on the moved picture")

            step(f"Alice drops a text file '{TXT_NAME}' at (300, 600)")
            drop_files(pa, 300, 600, [(TXT_NAME, "text/plain", TXT)])
            wait_att(pb, "file", 1)
            fb = att_nodes(pb, "file")[0]
            check(fb["name"] == TXT_NAME, f"Bob sees a file node named {fb['name']!r}")
            shot(pb, "03_bob_sees_file_node")

            step("Bob double-clicks the file node -> download with the same name and bytes")
            with pb.expect_download() as dl:
                pb.mouse.dblclick(fb["cx"], fb["cy"])
            d = dl.value
            got = Path(d.path()).read_bytes()
            check(got == TXT, f"downloaded {len(got)} bytes equal the original")
            check(d.suggested_filename == TXT_NAME, f"download is named {d.suggested_filename!r}")
            check(pb.evaluate("document.getElementById('editor').style.display") == "none", "double-click did not open the text editor on the file node")
            check(fb["x"] + fb["w"] >= pb.evaluate("""() => { const t = document.querySelector('.att-size'); const r = t.getBoundingClientRect(); return r.x + r.width; }"""),
                  "the size line fits inside the file node")

            step("Bob double-clicks the picture -> it opens full size in a new tab")
            ib = att_nodes(pb, "image")[0]
            with cb.expect_page() as pop:
                pb.mouse.dblclick(ib["cx"], ib["cy"])
            tab = pop.value
            tab.wait_for_load_state()
            check("/blob/" + ib["hash"] in tab.url, f"new tab shows the picture: {tab.url}")
            tab.close()

            step("Alice copies a picture and presses Ctrl+V with the mouse at (1050, 200)")
            pa.mouse.move(1050, 200, steps=3)
            paste(pa, files=[("image.png", "image/png", PNG2)])
            wait_att(pa, "image", 2)
            wait_att(pb, "image", 2)
            pasted = [n for n in att_nodes(pa, "image") if n["id"] != ia["id"]][0]
            check(abs(pasted["cx"] - 1050) < 2 and abs(pasted["cy"] - 200) < 2 and abs(pasted["w"] - 120) < 1.5,
                  "pasted picture appears at the mouse, at its own size (120x120)")
            pa.keyboard.press("Control+z")
            wait_att(pb, "image", 1)
            check(att_nodes(pb, "image")[0]["hash"] == ia["hash"], "Ctrl+Z right after the paste removes just the pasted picture (Bob sees it go)")
            pa.keyboard.press("Control+y")
            wait_att(pb, "image", 2)
            check(True, "Ctrl+Y brings it back for Bob")

            step("Alice copies text and presses Ctrl+V with the mouse at (650, 120)")
            pa.mouse.move(650, 120, steps=3)
            paste(pa, text="pasted thought\r\nsecond line")
            pb.wait_for_function("Array.from(document.querySelectorAll('#layer-nodes .node .label')).some(l => l.textContent.includes('pasted thought'))")
            tb = pa.evaluate("""() => { const m = VT.app.model; const n = Object.values(m.doc.nodes).find(n => m.textOf(n.id).startsWith('pasted'));
                const r = document.querySelector(`.node[data-node-id="${n.id}"] .box`).getBoundingClientRect();
                return {text: m.textOf(n.id), cx: r.x + r.width / 2, cy: r.y + r.height / 2}; }""")
            check(tb["text"] == "pasted thought\nsecond line", f"text box holds the pasted text {tb['text']!r}")
            check(abs(tb["cx"] - 650) < 2 and abs(tb["cy"] - 120) < 2, "text box is at the mouse")
            shot(pb, "04_bob_sees_everything")

            step("Ctrl+V while typing in a box pastes into the box, not a new node")
            n_before = pa.evaluate("Object.keys(VT.app.model.doc.nodes).length")
            box = node_by_text(pa, "idea")
            pa.mouse.dblclick(box["cx"], box["cy"])
            wait_editor(pa)
            paste(pa, text="ignored by the canvas")
            pa.keyboard.press("Escape")
            check(pa.evaluate("Object.keys(VT.app.model.doc.nodes).length") == n_before, "no node created while editing")

            step("too large: a 2.5 MB file is refused with a toast; the host refuses it too (413)")
            big = b"x" * (LIMIT + 500_000)
            drop_files(pa, 900, 650, [("big.bin", "application/octet-stream", big)])
            pa.wait_for_function("document.getElementById('toast').style.display === 'block' && document.getElementById('toast').textContent.includes('大きすぎ')")
            toast = pa.inner_text("#toast")
            check("big.bin" in toast and "2 MB" in toast, f"toast: {toast!r}")
            shot(pa, "05_too_large_toast")
            time.sleep(0.3)
            check(len(att_nodes(pa, "file")) == 1, "no node for the refused file")
            try:
                urllib.request.urlopen(urllib.request.Request(f"{host.base}/blob?sheet={SHEET}", data=big, method="POST"), timeout=10)
                check(False, "host accepted an over-limit upload")
            except urllib.error.HTTPError as err:
                check(err.code == 413, "host answers 413 for an over-limit upload")

            step("Alice selects the picture, Delete -> gone for Bob; Ctrl+Z -> back for Bob")
            ia = [n for n in att_nodes(pa, "image") if n["id"] == ia["id"]][0]
            pa.mouse.click(ia["cx"], ia["cy"])
            pa.keyboard.press("Delete")
            wait_att(pb, "image", 1)
            pb.wait_for_function("document.querySelectorAll('#layer-edges .edge').length === 0")
            pa.keyboard.press("Control+z")
            wait_att(pb, "image", 2)
            pb.wait_for_function("document.querySelectorAll('#layer-edges .edge').length === 1")
            check(True, "picture and its line are back on Bob's screen (and loaded)")

            step("Alice uses the toolbar button 画像・ファイル… and picks data.csv from disk")
            csv_path = Path(tmp) / "data.csv"
            csv_path.write_bytes(b"a,b\n1,2\n")
            pa.mouse.click(1200, 700)  # empty spot
            with pa.expect_file_chooser() as fc_info:
                pa.click("#btn-attach")
            fc_info.value.set_files(str(csv_path))
            wait_att(pb, "file", 2)
            check(any(n["name"] == "data.csv" for n in att_nodes(pb, "file")), "Bob sees the data.csv file node")
            shot(pb, "05b_bob_sees_button_file")

            step("restart the host -> Carol opens the sheet: pictures render, file downloads")
            want = page_state(pa)
            ca.close()
            cb.close()
            wait_page_saved(host, want)  # the host has written it (a kill does not save)
            host.stop()
            host.start()
            cc = browser.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True)
            pc = cc.new_page()
            watch_errors(pc, "Carol")
            join(pc, url, "Carol")
            wait_att(pc, "image", 2)
            wait_att(pc, "file", 2)
            pc.wait_for_function("document.querySelectorAll('#layer-edges .edge').length === 1")
            hrefs = {n["hash"]: n["href"] for n in att_nodes(pc, "image")}
            check(base64.b64decode(fetch_b64(pc, hrefs[ia["hash"]])) == PNG1, "the dropped PNG comes back byte for byte")
            fc = [n for n in att_nodes(pc, "file") if n["name"] == TXT_NAME][0]
            with pc.expect_download() as dl:
                pc.mouse.dblclick(fc["cx"], fc["cy"])
            check(Path(dl.value.path()).read_bytes() == TXT, "the file still downloads after the restart")
            shot(pc, "06_after_restart")
            cc.close()

            errs = [e for e in errors if not restart_noise(e)]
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
        if errors:
            print("page errors:", errors)
        sys.exit(1)
