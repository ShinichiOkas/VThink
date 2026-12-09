"""S7 E2E: file attachments are shown as thumbnails "as far as possible" (web/js/thumbs.js, server/thumbs.js, tools/office-thumb.ps1).

What is tested, with a real browser, real mouse / file operations and (when this PC has it) the REAL Microsoft Office:
  - SVG: a good SVG drop is a picture (icon node, existing); an SVG that cannot be sanitized is attached as a plain file row;
    an EVIL SVG in a file node (an old sheet's file node) is drawn as a thumbnail that runs nothing and loads nothing
    (no <script>, onload, foreignObject, external reference in what is shown; a probe server sees no request; window.__xss stays unset)
  - text (.md / .csv): the first lines; video (.webm recorded in the page): the first frame; unknown type: the classic file row
  - Office (PPTX made by PowerPoint, DOCX / XLSX hand-zipped): the host makes a PNG with Office, the card shows it, it is cached
    in <data>/thumbs/, the host's own running PowerPoint is not disturbed, no Office process of ours is left behind
  - a fake .pptx (text inside) -> no thumbnail, no Office start; the host switch (表示 menu) turns thumbnail making off / on
  - a guest of an invitation sees the same thumbnails through the share listener (strict whitelist: own sheet only)
  - the time limit: a job that takes too long is stopped, the Office program we started is killed (Word, when none runs)
  - --no-office: no Office thumbnails, the classic row, the answers are 404 {state:'none'}

Run: .venv\\Scripts\\python tests/e2e/s7_thumbs.py        Screenshots: tests/e2e/out/s7_thumbs_*.png
Office parts are skipped (and said so) when there is no PowerPoint / Word / Excel on this PC.
"""
import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

from host import Host, join
from office_fixtures import docx_bytes, pptx_bytes, xlsx_bytes
from s6_icons import Probe, evil_svg, start_probe
from stage1_smoke import OUT, check, step
from stage3_attachments import drop_files
from stage3_groups import click_empty, watch_errors, errors
from ux_menu_groups import item, rclick

SHEET = "thumbs"
VIEW = {"width": 1500, "height": 950}


def shot(page, name):
    p = OUT / f"s7_thumbs_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def pids(image):
    out = subprocess.run(["tasklist", "/FI", f"IMAGENAME eq {image}", "/FO", "CSV", "/NH"], capture_output=True, encoding="mbcs", errors="replace").stdout or ""
    return sorted(int(l.split('","')[1]) for l in out.splitlines() if l.startswith('"') and '","' in l)


def file_nodes(page):
    return page.evaluate(
        """() => Array.from(document.querySelectorAll('#layer-nodes .att-face.att-file')).map(f => {
            const g = f.closest('.node'); const r = g.querySelector('.box').getBoundingClientRect();
            const im = f.querySelector('.att-thumb-img');
            return {id: g.dataset.nodeId, hash: f.dataset.hash, name: (f.querySelector('.att-name') || {}).textContent,
                    thumb: f.dataset.thumb || null, kind: f.dataset.thumbKind || null, x: r.x, y: r.y, w: r.width, h: r.height,
                    href: im ? im.getAttribute('href') : null, loaded: im ? im.dataset.loaded === '1' : null,
                    lines: Array.from(f.querySelectorAll('.att-thumb-line')).map(t => t.textContent),
                    generating: !!f.querySelector('.att-gen')};
        })""")


def node_named(page, name):
    return next((n for n in file_nodes(page) if n["name"] and n["name"].startswith(name)), None)


def wait_node(page, name, timeout=15000):
    page.wait_for_function(
        """n => Array.from(document.querySelectorAll('#layer-nodes .att-face.att-file .att-name')).some(t => t.textContent.startsWith(n))""",
        arg=name, timeout=timeout)
    return node_named(page, name)


def wait_thumb(page, name, state, timeout=60000):
    page.wait_for_function(
        """([n, s]) => Array.from(document.querySelectorAll('#layer-nodes .att-face.att-file')).some(f => {
            const t = f.querySelector('.att-name'); return t && t.textContent.startsWith(n) && f.dataset.thumb === s; })""",
        arg=[name, state], timeout=timeout)
    return node_named(page, name)


def png_size(page, url):
    return page.evaluate(
        """async u => { const r = await fetch(u); const b = new Uint8Array(await r.arrayBuffer());
            const sig = Array.from(b.slice(0, 8)).join(','); const dv = new DataView(b.buffer);
            return {status: r.status, type: r.headers.get('content-type'), sig: sig, w: dv.getUint32(16), h: dv.getUint32(20), n: b.length}; }""", url)


def http(url, method="GET", headers=None, data=None):
    req = urllib.request.Request(url, method=method, headers=headers or {}, data=data)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def record_webm(page):
    return page.evaluate(
        """async () => { const c = document.createElement('canvas'); c.width = 320; c.height = 180; const x = c.getContext('2d');
            const rec = new MediaRecorder(c.captureStream(20), {mimeType: 'video/webm'}); const chunks = [];
            rec.ondataavailable = e => chunks.push(e.data); const stopped = new Promise(r => rec.onstop = r); rec.start();
            for (let i = 0; i < 24; i++) { x.fillStyle = '#2b7de9'; x.fillRect(0, 0, 320, 180); x.fillStyle = '#f76b15'; x.fillRect(20 + i * 4, 40, 90, 60);
                x.fillStyle = '#fff'; x.font = 'bold 34px sans-serif'; x.fillText('VIDEO', 100, 150); await new Promise(r => setTimeout(r, 50)); }
            rec.stop(); await stopped; const b = new Uint8Array(await new Blob(chunks, {type: 'video/webm'}).arrayBuffer());
            let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return btoa(s); }""")


def add_legacy_svg_file(page, name, data: bytes):
    """What an old sheet holds: a FILE node of an .svg (before SVGs became icon nodes). Uploaded for real, node added to the doc."""
    return page.evaluate(
        """async ([name, b64, x, y]) => { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
            const info = await VT.Attach.upload(new File([u], name, {type: 'image/svg+xml'}));
            const cid = VT.newId('c'), nid = VT.newId('n'); VT.app.history.mark();
            VT.app.model.apply({type: 'addNode', content: {id: cid, kind: 'file', hash: info.hash, name: name, mime: 'image/svg+xml', size: info.size, w: 0, h: 0},
                node: {id: nid, type: 'file', parentId: 'root', contentId: cid, x: x, y: y, w: 220, h: 170}});
            VT.app.requestRender(); return nid; }""", [name, base64.b64encode(data).decode(), 40, 520])


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7t-")
    fix = Path(tmp) / "fix"
    fix.mkdir()
    srv, pport = start_probe()
    word_before = pids("WINWORD.EXE")
    ppt_before = pids("POWERPNT.EXE")
    excel_before = pids("EXCEL.EXE")
    pptx = pptx_bytes(fix)
    office_here = pptx is not None
    print(f"  Office on this PC (PowerPoint COM worked): {office_here}; running before: POWERPNT {ppt_before} WINWORD {word_before} EXCEL {excel_before}", flush=True)
    host = Host(Path(tmp) / "h1", extra_args=["--share-bind", "127.0.0.1"]).start()
    url = host.sheet_url(SHEET)
    thumbs_dir = Path(tmp) / "h1" / "thumbs"
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            pa = browser.new_context(viewport=VIEW).new_page()
            watch_errors(pa, "Alice")
            pa.add_init_script("window.__xss = undefined;")
            join(pa, url, "Alice")
            pa.wait_for_function("VT.Thumbs && VT.Thumbs.caps.detected === true", timeout=15000)
            caps = pa.evaluate("VT.Thumbs.caps")
            print("  caps:", caps, flush=True)

            # ---------------------------------------------------------------- SVG
            step("SVG: a good SVG is a picture (icon node); an SVG that cannot be sanitized is a plain file row")
            drop_files(pa, 120, 90, [("two.svg", "image/svg+xml", b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect x="2" y="2" width="45" height="46" fill="#2b7de9"/><circle cx="75" cy="25" r="22" fill="#f76b15"/></svg>')])
            pa.wait_for_function("document.querySelectorAll('.node .icon-art').length === 1")
            check(pa.evaluate("document.querySelectorAll('.node .icon-art rect, .node .icon-art circle').length") == 2, "a good SVG is drawn as a picture (rect + circle)")
            drop_files(pa, 300, 90, [("broken.svg", "image/svg+xml", b'<svg xmlns="http://www.w3.org/2000/svg"><script>window.__xss="broken"</script></svg>')])
            n = wait_node(pa, "broken.svg")
            check(abs(n["h"] - 52) < 2 and n["thumb"] is None, f"an unsanitizable SVG is attached as the classic file row, nothing drawn from it ({n['w']:.0f}x{n['h']:.0f}, thumb={n['thumb']})")

            step("SVG: realistic exports - style attributes are kept; a <style> sheet with class selectors is applied (simple selectors only)")
            drop_files(pa, 120, 250, [("inline-style.svg", "image/svg+xml", b'<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="120" height="60" viewBox="0 0 120 60"><rect x="4" y="4" width="50" height="50" style="fill:#2b7de9;stroke:#123456;stroke-width:3"/><circle cx="90" cy="30" r="22" style="fill:#f76b15"/></svg>')])
            drop_files(pa, 300, 250, [("classed.svg", "image/svg+xml", b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60"><style>.a{fill:#f76b15}.b{fill:#2b7de9}</style><rect class="b" x="4" y="4" width="50" height="50"/><circle class="a" cx="90" cy="30" r="22"/></svg>')])
            pa.wait_for_function("document.querySelectorAll('.node .icon-art').length === 3")
            fills = pa.evaluate("""() => Array.from(document.querySelectorAll('.node')).filter(g => g.querySelector('.icon-art') && /inline-style|classed/.test(g.textContent)).map(g => [g.textContent.match(/inline-style|classed/)[0], Array.from(g.querySelectorAll('.icon-art rect, .icon-art circle')).map(s => getComputedStyle(s).fill)])""")
            print("  SVG fills as drawn:", fills, flush=True)
            check(any(f[0] == "inline-style" and "rgb(43, 125, 233)" in f[1] for f in fills), "inline style attributes survive (blue square drawn)")
            check(any(f[0] == "classed" and f[1] == ["rgb(43, 125, 233)", "rgb(247, 107, 21)"] for f in fills), "a <style> sheet with class selectors is applied (blue square, orange circle), not drawn black")
            step("SVG: an EVIL SVG inside a file node is shown as a thumbnail that runs nothing and loads nothing")
            add_legacy_svg_file(pa, "evil-legacy.svg", evil_svg(pport))
            n = wait_thumb(pa, "evil-legacy.svg", "ok", 10000)
            check(n["href"] and n["href"].startswith("data:image/svg+xml"), "the thumbnail is an <image> of a data URL (a picture, not a document)")
            clean = urllib.parse.unquote(n["href"].split(",", 1)[1]).replace("http://www.w3.org/2000/svg", "")
            bad = [w for w in ("<script", "onload", "onclick", "onmouseover", "foreignObject", "http://", "https://", "javascript:", "<image", "<style", "<a ", "iframe", "xlink:href") if w.lower() in clean.lower()]
            check(not bad and "<rect" in clean, f"what is shown holds none of {bad or 'script / on* / foreignObject / external references'} and keeps the harmless shapes")
            time.sleep(1.0)
            n = node_named(pa, "evil-legacy.svg")
            pa.mouse.move(n["x"] + n["w"] / 2, n["y"] + 40, steps=3)
            pa.mouse.click(n["x"] + n["w"] / 2, n["y"] + 40)
            time.sleep(0.5)
            check(pa.evaluate("window.__xss === undefined"), "no script ran (window.__xss is unset)")
            check(Probe.hits == [], f"no external reference was followed (probe server saw {Probe.hits})")
            check(pa.evaluate("document.querySelectorAll('#layer-nodes script, #layer-nodes foreignObject, #layer-nodes iframe').length") == 0, "no script / foreignObject / iframe in the page")
            shot(pa, "01_svg")

            # ---------------------------------------------------------------- text / video / unknown
            step("text: a .log and a .csv (an .md / .html is shown as a document: s7_docview.py) show their first lines; an unknown type keeps the classic row")
            drop_files(pa, 500, 130, [("notes.log", "text/plain", "# VThink メモ\n\n- 一行目\n- second line\n".encode("utf-8"))])
            n = wait_thumb(pa, "notes.log", "ok", 10000)
            check(n["lines"][:1] == ["# VThink メモ"] and "- second line" in n["lines"], f"the log card shows its first lines {n['lines'][:4]}")
            check(n["w"] > 200 and n["h"] > 150, f"the node is created card-sized {n['w']:.0f}x{n['h']:.0f}")
            drop_files(pa, 760, 130, [("data.csv", "text/csv", b"a,b,c\n1,2,3\n4,5,6\n")])
            n = wait_thumb(pa, "data.csv", "ok", 10000)
            check(n["lines"][:2] == ["a,b,c", "1,2,3"], f"the csv card {n['lines'][:3]}")
            drop_files(pa, 1100, 100, [("blob.bin", "application/octet-stream", bytes(range(256)) * 4)])
            n = wait_node(pa, "blob.bin")
            check(abs(n["h"] - 52) < 2 and n["thumb"] is None, f"unknown type: the classic file row ({n['w']:.0f}x{n['h']:.0f})")
            drop_files(pa, 1100, 220, [("binary.txt", "text/plain", b"abc\x00\x01\x02binary")])
            n = wait_thumb(pa, "binary.txt", "none", 10000)
            check(not n["lines"], "a .txt that is really binary: no text drawn (icon only)")

            step("video: the first frame of a .webm recorded in the page")
            webm = base64.b64decode(record_webm(pa))
            check(len(webm) > 1000, f"recorded a webm ({len(webm)} bytes)")
            drop_files(pa, 1250, 360, [("clip.webm", "video/webm", webm)])
            n = wait_thumb(pa, "clip.webm", "ok", 30000)
            check(n["href"].startswith("data:image/jpeg") and n["kind"] == "video", "the video card shows a JPEG frame")
            time.sleep(0.5)
            shot(pa, "02_text_video")

            # ---------------------------------------------------------------- Office
            if office_here:
                step("Office: PPTX (real file chooser, toolbar button), DOCX and XLSX dropped; the host makes PNGs with its Office")
                pp = fix / "計画 sample.pptx"
                pp.write_bytes(pptx)
                (fix / "report.docx").write_bytes(docx_bytes())
                (fix / "table.xlsx").write_bytes(xlsx_bytes())
                pa.set_input_files("#attach-input", str(pp))
                n = wait_node(pa, "計画 sample.pptx")
                check(n["w"] > 200 and n["h"] > 150, f"the pptx node is created card-sized at once ({n['w']:.0f}x{n['h']:.0f})")
                drop_files(pa, 420, 560, [("report.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", (fix / "report.docx").read_bytes())])
                drop_files(pa, 760, 560, [("table.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", (fix / "table.xlsx").read_bytes())])
                n = wait_thumb(pa, "計画 sample.pptx", "ok", 90000)
                pa.wait_for_function("document.querySelector('.att-thumb-img[href^=\"/thumb/\"]').dataset.loaded === '1'")
                check(True, "the pptx thumbnail image loaded")
                info = png_size(pa, n["href"])
                check(info["status"] == 200 and info["type"] == "image/png" and info["sig"] == "137,80,78,71,13,10,26,10", f"GET {n['href'][:40]}… is a PNG: {info}")
                check(info["w"] == 640 and info["h"] == 360, f"the slide is 640x360 (16:9 kept): {info['w']}x{info['h']}")
                check((thumbs_dir / f"{n['hash']}.png").exists(), "the host cached it: <data>/thumbs/<hash>.png")
                shot(pa, "03_pptx_first")
                n_doc = wait_thumb(pa, "report.docx", "ok", 120000)
                n_xls = wait_thumb(pa, "table.xlsx", "ok", 120000)
                di = png_size(pa, n_doc["href"]); xi = png_size(pa, n_xls["href"])
                check(di["sig"].startswith("137,80,78,71") and di["h"] > di["w"], f"the docx page 1 is a portrait PNG {di['w']}x{di['h']}")
                check(xi["sig"].startswith("137,80,78,71") and xi["w"] > 100, f"the xlsx cells are a PNG {xi['w']}x{xi['h']}")
                t0 = time.time()
                again = png_size(pa, n["href"])
                check(again["status"] == 200 and time.time() - t0 < 2, "asking again is instant (cache)")
                click_empty(pa)
                time.sleep(0.8)
                shot(pa, "04_office_all")
                step("Office: nothing of ours is left running; the host's own PowerPoint was not touched")
                for _ in range(40):
                    left = [p for p in pids("WINWORD.EXE") if p not in word_before] + [p for p in pids("EXCEL.EXE") if p not in excel_before]
                    if not left:
                        break
                    time.sleep(0.5)
                check(not left, f"no Word / Excel started by the thumbnail job is left ({left})")
                check(all(p in pids("POWERPNT.EXE") for p in ppt_before), f"a PowerPoint that was already running is still there ({ppt_before})")
                check(not any(Path(tempfile_dir).exists() for tempfile_dir in Path(tempfile.gettempdir()).glob("vthink-thumb-*")), "the temp copies of the files are removed")

                step("a person's own PowerPoint / Word / Excel is already running with their file open: it is never quit or killed, ours is separate and goes away")
                (fix / "u").mkdir(); (fix / "v").mkdir()
                variants = {
                    "POWERPNT.EXE": ("pptx", pptx_bytes(fix / "u"), pptx_bytes(fix / "v"), 300, "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
                    "WINWORD.EXE": ("docx", docx_bytes("PERSON DOC"), docx_bytes("OTHER DOC"), 560, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
                    "EXCEL.EXE": ("xlsx", xlsx_bytes("P"), xlsx_bytes("Q"), 820, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
                }
                for image, (ext, mine, other, x, mime) in variants.items():
                    if pids(image) or mine is None:
                        print(f"  SKIPPED {image}: one is running before the test (not ours to start/stop)", flush=True)
                        continue
                    upath = fix / f"person.{ext}"
                    upath.write_bytes(mine)
                    os.startfile(str(upath))  # like a person double-clicking the file
                    upid = None
                    for _ in range(80):
                        now = pids(image)
                        if now:
                            upid = now[0]
                            break
                        time.sleep(0.5)
                    check(upid is not None, f"{image}: the person's program is up (pid {upid})")
                    time.sleep(4)
                    drop_files(pa, x, 800, [(f"other-{ext}.{ext}", mime, other)])
                    wait_thumb(pa, f"other-{ext}", "ok", 120000)
                    for _ in range(60):
                        extra = [p for p in pids(image) if p != upid]
                        if not extra:
                            break
                        time.sleep(0.5)
                    check(upid in pids(image), f"{image}: the person's program (pid {upid}) is still running")
                    check(not extra, f"{image}: the instance the job started is gone ({extra})")
                    subprocess.run(["taskkill", "/PID", str(upid), "/F"], capture_output=True)  # we started it for this test
                    for _ in range(20):
                        if not pids(image):
                            break
                        time.sleep(0.5)
                shot(pa, "04b_with_person_programs")

                step("a fake .pptx (really text): the host does not start Office, no thumbnail, the card shows the plain icon")
                drop_files(pa, 1100, 600, [("fake.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation", b"I am not a presentation")])
                n = wait_thumb(pa, "fake.pptx", "none", 30000)
                st, body = http(f"{host.base}/thumb/{n['hash']}?sheet={SHEET}&ext=pptx")
                check(st == 404 and json.loads(body)["state"] == "none", f"GET /thumb for it: 404 {body[:60]!r}")

                step("host switch: 表示 > Office ファイルのサムネイルを作る is checked; off -> a new pptx is the classic row; on again")
                click_empty(pa)
                rclick(pa, 1000, 800)
                item(pa, "view").hover()
                it = item(pa, "thumbs-office")
                check("✓" in it.locator(".ctx-check").inner_text(), "the menu item is there and checked (default on)")
                it.click()
                pa.wait_for_function("VT.Thumbs.caps.enabled === false")
                st, body = http(f"{host.base}/api/thumbs")
                check(json.loads(body)["enabled"] is False, "the host really switched it off (GET /api/thumbs)")
                drop_files(pa, 1250, 600, [("off.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation", pptx + b"\x00" * 7)])
                n = wait_node(pa, "off.pptx")
                check(abs(n["h"] - 52) < 2 and n["thumb"] is None, f"switched off: the classic file row ({n['w']:.0f}x{n['h']:.0f})")
                st, _ = http(f"{host.base}/api/thumbs", "POST", {"Content-Type": "application/json"}, b'{"enabled":true}')
                check(st == 403, "POST /api/thumbs without the X-VThink header is refused (cross-site form post)")
                click_empty(pa)
                rclick(pa, 1000, 800)
                item(pa, "view").hover()
                item(pa, "thumbs-office").click()
                pa.wait_for_function("VT.Thumbs.caps.enabled === true")
                check((Path(tmp) / "h1" / "settings.json").exists(), "the setting is kept in <data>/settings.json")

                # ---------------------------------------------------------------- guest
                step("a guest of an invitation sees the same thumbnails through the share listener (own sheet only)")
                pa.click("#btn-share")
                pa.wait_for_selector("#share-dialog", state="visible")
                pa.click("#share-start")
                pa.wait_for_selector("#share-pane-on", state="visible")
                share_url = pa.input_value("#share-url")
                pa.click("#share-close-on")
                pb = browser.new_context(viewport=VIEW).new_page()
                watch_errors(pb, "Bob")
                join(pb, share_url, "Bob")
                nb = wait_thumb(pb, "計画 sample.pptx", "ok", 30000)
                pb.wait_for_function("document.querySelector('.att-thumb-img[href^=\"/thumb/\"]').dataset.loaded === '1'")
                check(nb["href"].startswith("/thumb/"), "Bob's card loads the PNG from the share listener")
                nb2 = wait_thumb(pb, "evil-legacy.svg", "ok", 10000)
                check(nb2["href"].startswith("data:image/svg+xml"), "Bob also sees the SVG thumbnail (made in his own browser)")
                got = pb.evaluate(
                    """async ([h, sheet]) => { const f = async u => (await fetch(u)).status;
                        return {other: await f('/thumb/' + h + '?sheet=zzz&ext=pptx'), mine: await f('/thumb/' + h + '?sheet=' + sheet + '&ext=pptx'),
                                badhash: await f('/thumb/xyz?sheet=' + sheet), api: await f('/api/thumbs'),
                                post: (await fetch('/api/thumbs', {method: 'POST', headers: {'X-VThink': '1'}, body: '{"enabled":false}'})).status}; }""", [nb["hash"], SHEET])
                check(got["mine"] == 200 and got["other"] == 403, f"own sheet 200, another sheet 403 {got}")
                check(got["badhash"] in (400, 404) and got["api"] == 404 and got["post"] == 404, f"a bad hash is refused; the host setting API does not exist on the share listener {got}")
                check(pb.evaluate("VT.Thumbs.menuItems().length") == 0, "a guest's 表示 menu has no host switch")
                from urllib.parse import urlparse
                sp = urlparse(share_url).port
                st, _ = http(f"http://127.0.0.1:{sp}/thumb/{nb['hash']}?sheet={SHEET}&ext=pptx")
                check(st == 403, "without the invitation cookie the share listener refuses /thumb")
                shot(pb, "05_guest")
            else:
                print("  SKIPPED Office parts: no PowerPoint COM on this PC (office not confirmed here)", flush=True)

            errs = [e for e in errors if "Failed to load resource" not in e]
            check(not errs, f"no page errors: {errs}")
        finally:
            if browser:
                browser.close()
            host.stop()

    # ------------------------------------------------------------------ time limit (Word, when nobody runs Word)
    if office_here and not word_before:
        step("time limit: a job over the limit is stopped and the Word WE started is killed (limit 1.5 s here; a cold Word needs ~30 s)")
        os.environ["VTHINK_THUMB_TIMEOUT_MS"] = "1500"
        h2 = Host(Path(tmp) / "h2").start()
        del os.environ["VTHINK_THUMB_TIMEOUT_MS"]
        with sync_playwright() as pw:
            b2 = pw.chromium.launch()
            try:
                p2 = b2.new_context(viewport=VIEW).new_page()
                watch_errors(p2, "Carol")
                join(p2, h2.sheet_url("limit"), "Carol")
                p2.wait_for_function("VT.Thumbs.caps.detected === true", timeout=15000)
                drop_files(p2, 400, 400, [("slow.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", docx_bytes())])
                n = wait_thumb(p2, "slow.docx", "none", 60000)
                check(n["thumb"] == "none", "over the limit: no thumbnail, the plain icon stays")
                for _ in range(60):
                    left = [p for p in pids("WINWORD.EXE") if p not in word_before]
                    if not left:
                        break
                    time.sleep(0.5)
                check(not left, f"the Word we started is gone ({left})")
                log = (Path(tmp) / "h2" / "server.log").read_text(errors="replace")
                check("time limit" in log, "the server log says it stopped the job")
                shot(p2, "06_timeout_fallback")
            finally:
                b2.close()
                h2.stop()
    elif office_here:
        print("  SKIPPED time-limit test: a Word of the user is running (it would not be touched, so nothing to prove)", flush=True)

    # ------------------------------------------------------------------ no Office
    step("--no-office: pptx is the classic row, /thumb is 404 {state:'none'}, caps say no Office")
    h3 = Host(Path(tmp) / "h3", extra_args=["--no-office"]).start()
    with sync_playwright() as pw:
        b3 = pw.chromium.launch()
        try:
            p3 = b3.new_context(viewport=VIEW).new_page()
            watch_errors(p3, "Dave")
            join(p3, h3.sheet_url("plain"), "Dave")
            p3.wait_for_function("VT.Thumbs.caps.detected === true", timeout=15000)
            check(not any(p3.evaluate("VT.Thumbs.caps.office").values()), "caps: no Office")
            drop_files(p3, 400, 300, [("deck.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation", pptx or b"PK\x03\x04deck")])
            n = wait_node(p3, "deck.pptx")
            check(abs(n["h"] - 52) < 2 and n["thumb"] is None, f"the classic file row ({n['w']:.0f}x{n['h']:.0f}), no error, no spinner")
            st, body = http(f"{h3.base}/thumb/{n['hash']}?sheet=plain&ext=pptx")
            check(st == 404 and json.loads(body)["state"] == "none", f"GET /thumb: 404 {body[:50]!r}")
            check(p3.evaluate("VT.Thumbs.menuItems().length") == 0, "no host switch in the menu when there is no Office")
            shot(p3, "07_no_office")
        finally:
            b3.close()
            h3.stop()
    srv.shutdown()
    shutil.rmtree(tmp, ignore_errors=True)
    print("\nALL STEPS PASSED")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(run())
    except AssertionError as e:
        print("\nFAILED:", e, flush=True)
        if errors:
            print("page errors:", errors)
        sys.exit(1)
