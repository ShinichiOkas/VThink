"""E2E: while the host server is out of reach the sheet can only be looked at (web/js/viewonly.js).

The server process is really killed and started again (same port, same data folder); real mouse and keys.
  1. Connected: 接続中, no notice.
  2. The server dies while a text is being typed: what was typed stays, the editor closes, the chip is red 未接続, a notice on the sheet.
  3. Every way in (keys, mouse, menus, palette, toolbar, paste, drop, a late write) changes nothing and shows no message after message.
  4. Pan (right drag, middle drag, Space + drag) and zoom (wheel) work; a right click opens no menu; Esc puts a pan back.
  5. The server comes back: no reload, the notice goes, the last text is on the server, editing and Ctrl+Z work.
  6. It dies in the middle of a drag / a resize / a half-drawn polygon / a pan / a dialog being filled in: nothing half-done stays.
  7. It dies in the middle of a Japanese conversion: the text so far stays. Keys typed on while it is away and after it is back
     overwrite nothing (a topic of a mind map is selected).
  8. A guest: the same, through the share URL.
  9. The server is stuck (process suspended, connections open): noticed within 12 s; it goes on: editing works again.
 10. A page that opens but gets no sync: no editing; 未接続 after 2 s.

Run: .venv\\Scripts\\python tests/e2e/s8_view_only.py     Screenshots: tests/e2e/out/s8vo_*.png
"""
import ctypes
import re
import shutil
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import Host, join, restart_noise
from s10_mindmap import SAMPLE, SAMPLE_TREE, grow, pick, put_map, tree
from s6_guest_reconnect import Relay
from s6_invite import start_via_ui
from stage1_smoke import OUT, check, node_by_text, step, wait_editor
from stage2_sync import wait_text
from stage3_attachments import PNG1, drop_files, paste
from stage3_groups import click_empty, make_box

errors = []
NOTE = "サーバーにつながっていません"
# the shared document (every write of any kind moves it), what is drawn / selected, what is open over the sheet
STATE = "() => [Array.from(Y.encodeStateAsUpdate(VT.app.ydoc)).join(), JSON.stringify(VT.app.model.doc), JSON.stringify(VT.app.ui.selection), VT.app.editor.isEditing(), VT.app.interaction.mode, VT.app.menus.menu.isOpen()]"
OVER = """() => [...document.querySelectorAll('.modal, .vt-dlg, .ctx-root, .icon-palette, .style-bar')].filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden').map(e => e.id || e.className)"""
CAM = "() => [VT.app.camera.x, VT.app.camera.y, VT.app.camera.k]"


def shot(page, name):
    p = OUT / f"s8vo_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def watch_errors(page, who):
    page.on("pageerror", lambda e: errors.append(f"{who} pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{who} console.{m.type}: {m.text}") if m.type == "error" else None)


def away(page, timeout=30000):
    page.wait_for_function("() => !VT.app.canEdit() && document.getElementById('status').textContent === '未接続'", timeout=timeout)


def back(page, timeout=40000):
    page.wait_for_function("() => VT.app.canEdit() && document.getElementById('status').textContent === '接続中'", timeout=timeout)


def rect(page, text):
    return page.evaluate("""t => { const m = VT.app.model, i = Object.keys(m.doc.nodes).find(i => m.textOf(i) === t), n = m.doc.nodes[i];
        return [n.x, n.y, n.w, n.h]; }""", text)


def suspend(pid, yes):
    """Stop / go on with a process of ours without ending it (its connections stay open)."""
    k, nt = ctypes.WinDLL("kernel32"), ctypes.WinDLL("ntdll")
    k.OpenProcess.restype = ctypes.c_void_p
    h = ctypes.c_void_p(k.OpenProcess(0x0800, False, pid))
    (nt.NtSuspendProcess if yes else nt.NtResumeProcess)(h)
    k.CloseHandle(h)


def looks_away(page):
    check(page.inner_text("#status") == "未接続", "the chip says 未接続")
    bg = page.evaluate("getComputedStyle(document.getElementById('status')).backgroundColor")
    r, g, b = [int(x) for x in re.findall(r"\d+", bg)[:3]]
    check(r > 180 and g < 80 and b < 80, f"the chip is red: {bg}")
    check(page.locator("#offline-note").is_visible() and NOTE in page.inner_text("#offline-note"), f"the notice: {page.inner_text('#offline-note')}")
    for word in ("接続しています", "再接続"):
        check(word not in page.inner_text("body"), f"「{word}」 is nowhere")


def nothing_goes_in(page, text):
    """Try everything on the box `text`; nothing may change."""
    before = page.evaluate(STATE)
    page.evaluate("() => { window.__toasts = []; new MutationObserver(() => window.__toasts.push(document.getElementById('toast').textContent)).observe(document.getElementById('toast'), {childList: true, characterData: true, subtree: true}); }")
    downloads, choosers, popups = [], [], []
    page.on("download", lambda d: downloads.append(d))
    page.on("filechooser", lambda c: choosers.append(c))
    page.on("popup", lambda c: popups.append(c))

    def same(what):
        page.wait_for_timeout(60)
        check(page.evaluate(STATE) == before, f"nothing changed: {what}")
        check(page.evaluate(OVER) == [], f"nothing opened: {what}: {page.evaluate(OVER)}")

    b = node_by_text(page, text)
    page.mouse.click(b["cx"], b["cy"])
    same("a click on a box")
    page.mouse.dblclick(b["cx"], b["cy"])
    page.keyboard.type("xyz")
    same("a double click on a box, typing")
    page.mouse.dblclick(1100, 700)
    page.keyboard.type("xyz")
    same("a double click on empty space, typing")
    for button in ("left",):
        page.mouse.move(b["cx"], b["cy"])
        page.mouse.down(button=button)
        page.mouse.move(b["cx"] + 120, b["cy"] + 60, steps=5)
        page.mouse.up(button=button)
        same("a drag of a box")
    page.mouse.move(b["cx"], b["cy"])
    page.mouse.down()
    page.mouse.move(b["cx"] + 300, b["cy"] + 200, steps=4)
    page.keyboard.press("Escape")
    page.mouse.up()
    same("a drag and Esc")
    page.mouse.move(1000, 200)
    page.mouse.down()
    page.mouse.move(100, 750, steps=5)
    page.mouse.up()
    same("a selection rectangle")
    for at in ((b["cx"], b["cy"]), (1100, 700)):
        page.mouse.click(*at, button="right")
        same("a right click")
    for key in ("Delete", "Backspace", "Enter", "F2", "Tab", "a", "Control+z", "Control+y", "Control+Shift+z", "Control+a", "Control+g", "Control+Shift+g", "Control+d",
                "Control+c", "Control+x", "Control+v", "Control+s", "Control+Shift+s", "Control+Enter", "Control+/", "Alt+ArrowDown", "ArrowDown", "Escape"):
        page.keyboard.press(key)
        same(key)
    paste(page, text="pasted text")
    same("a pasted text")
    paste(page, files=[("image.png", "image/png", PNG1)])
    same("a pasted picture")
    drop_files(page, 700, 600, [("diagram.png", "image/png", PNG1)])
    page.wait_for_timeout(300)
    same("a dropped file")
    tools = page.locator("#tool-palette button")
    for i in range(tools.count()):
        r = tools.nth(i).bounding_box()
        page.mouse.click(r["x"] + r["width"] / 2, r["y"] + r["height"] / 2)
        page.mouse.click(1100, 650)
        page.mouse.click(1130, 690)
    same(f"{tools.count()} buttons of the palette, each with two clicks on the sheet")
    buttons = page.locator("#toolbar button, #toolbar .chip.me, #build-badge")
    for i in range(buttons.count()):
        r = buttons.nth(i).bounding_box()
        if not r:
            continue
        page.mouse.click(r["x"] + r["width"] / 2, r["y"] + r["height"] / 2)
        same(f"toolbar: {buttons.nth(i).inner_text()}")
        buttons.nth(i).focus()
        page.keyboard.press("Enter")
        page.keyboard.press("Space")
        same(f"toolbar with the keyboard: {buttons.nth(i).inner_text()}")
    page.evaluate("() => document.activeElement.blur()")
    check(not downloads and not choosers and not popups, f"no download, no file dialog, no new tab: {downloads} {choosers} {popups}")
    check(page.evaluate("() => window.__toasts") == [], f"no message for any of these: {page.evaluate('() => window.__toasts')}")

    # writes that come late, or from a feature that knows nothing about this
    page.evaluate("""() => { const a = VT.app, id = Object.keys(a.model.doc.nodes)[0];
        a.createNodeAt(10, 10); a.model.apply({type: 'updateNode', id, patch: {x: 1}}); a.model.apply({type: 'clear'}); a.undo(); a.redo(); a.setNewEdgeRoute('curve');
        a.ydoc.transact(() => a.ydoc.getMap('nodes').clear()); }""")
    same("writes by the program: Model.apply, undo, a setting, a transaction of its own")


def panning(page):
    n0 = page.evaluate(STATE)
    for how, button, key in (("right drag", "right", None), ("middle drag", "middle", None), ("Space + left drag", "left", "Space")):
        c0 = page.evaluate(CAM)
        page.mouse.move(600, 500)
        if key:
            page.keyboard.down(key)
        page.mouse.down(button=button)
        page.mouse.move(650, 530, steps=4)
        page.mouse.up(button=button)
        if key:
            page.keyboard.up(key)
        c1 = page.evaluate(CAM)
        check([round(c1[i] - c0[i]) for i in (0, 1)] == [50, 30] and c1[2] == c0[2], f"{how} pans: {c0} -> {c1}")
    c0 = page.evaluate(CAM)
    page.mouse.move(600, 500)
    page.mouse.down(button="right")
    page.mouse.move(700, 600, steps=4)
    page.keyboard.press("Escape")
    page.mouse.up(button="right")
    check(page.evaluate(CAM) == c0, "Esc puts a pan back")
    page.mouse.wheel(0, -300)
    page.wait_for_function("k => VT.app.camera.k > k", arg=c0[2])
    page.mouse.wheel(0, 300)
    page.wait_for_function("k => Math.abs(VT.app.camera.k - k) < 1e-6", arg=c0[2])
    check(True, "the wheel zooms in and out")
    check(page.evaluate(STATE) == n0, "looking around changed nothing")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s8vo-")
    host = Host(tmp, extra_args=["--share-bind", "127.0.0.1", "--share-grace-ms", "600000", "--share-live-ms", "800"]).start()
    browser, relay, frozen = None, None, None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ctx = lambda: browser.new_context(viewport={"width": 1280, "height": 800})
            pa, pb = ctx().new_page(), ctx().new_page()
            for p, who in ((pa, "Alice"), (pb, "Bob")):
                watch_errors(p, who)
                join(p, host.sheet_url("view"), who)

            step("1. Connected")
            check(pa.inner_text("#status") == "接続中" and not pa.locator("#offline-note").is_visible(), "接続中, no notice")
            make_box(pa, 400, 300, "idea")
            make_box(pa, 700, 300, "other")
            wait_text(pb, "other")

            step("2. The server dies while Alice types")
            b = node_by_text(pa, "idea")
            pa.mouse.dblclick(b["cx"], b["cy"])
            wait_editor(pa)
            pa.keyboard.press("End")
            pa.keyboard.type(" typed")
            host.stop()
            pa.keyboard.type("!")  # the cut is not noticed at the same instant
            away(pa)
            away(pb)
            check(pa.evaluate("VT.app.editor.isEditing()") is False and not pa.locator("#editor").is_visible(), "the editor is closed")
            texts = pa.evaluate("() => Object.values(VT.app.model.doc.contents).map(c => c.text)")
            kept = next(t for t in texts if t.startswith("idea typed"))
            check(True, f"the typed text stays: {texts}")
            looks_away(pa)
            shot(pa, "01_away")

            step("3. Nothing goes in")
            nothing_goes_in(pa, kept)
            said = pa.evaluate("() => window.__toasts")
            check(len(said) == 1 and "変更できませんでした" in said[0], f"a late write says why, once, and nothing claims it was done: {said}")

            step("4. Pan and zoom work")
            panning(pa)
            looks_away(pa)

            step("5. The server comes back")
            host.start()
            back(pa)
            back(pb)
            check(not pa.locator("#offline-note").is_visible() and not pa.evaluate("document.body.classList.contains('view-only')"), "the notice and the limits are gone, without a reload")
            pe = ctx().new_page()  # someone who was not there before: what this page shows comes from the server
            watch_errors(pe, "Eve")
            join(pe, host.sheet_url("view"), "Eve")
            wait_text(pe, kept)
            check(True, f"the text typed just before the cut is on the server: {kept}")
            pe.close()
            make_box(pa, 900, 600, "after")
            wait_text(pb, "after")
            pa.keyboard.press("Control+z")
            pb.wait_for_function("() => !Object.values(VT.app.model.doc.contents).some(c => c.text === 'after')")
            check(True, "Ctrl+Z works again")
            shot(pa, "02_back")

            step("6. The server dies in the middle of a gesture")
            click_empty(pa)
            r0 = rect(pa, "other")
            b = node_by_text(pa, "other")
            pa.mouse.move(b["cx"], b["cy"])
            pa.mouse.down()
            pa.mouse.move(b["cx"] + 150, b["cy"] + 90, steps=6)
            check(rect(pa, "other") != r0, "the box is being dragged")
            host.stop()
            away(pa)
            check(rect(pa, "other") == r0, f"the box is back where it was: {r0}")
            pa.mouse.move(b["cx"] + 200, b["cy"] + 90, steps=3)
            host.start()
            back(pa)
            back(pb)
            pa.mouse.move(b["cx"] + 250, b["cy"] + 90, steps=3)  # the button is still held
            pa.mouse.up()
            pa.wait_for_timeout(300)
            check(rect(pa, "other") == r0 and rect(pb, "other") == r0, "also after the server is back and the mouse is released; Bob sees the same")
            check(pa.evaluate("VT.app.interaction.mode") is None and pb.evaluate("() => Object.keys(VT.app.ui.locks).length") == 0, "nothing is held")

            pa.click('#tool-palette [data-tool="draw-polygon"]')
            for x, y in ((300, 500), (400, 500), (400, 600)):
                pa.mouse.click(x, y)
            n0 = pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).length")
            host.stop()
            away(pa)
            pa.mouse.move(900, 500)
            pa.mouse.down(button="right")
            pa.mouse.move(930, 520, steps=3)
            host.start()
            back(pa)
            c0 = pa.evaluate(CAM)
            pa.mouse.move(960, 540, steps=3)  # a pan goes on across the change
            c1 = pa.evaluate(CAM)
            pa.mouse.up(button="right")
            check([round(c1[i] - c0[i]) for i in (0, 1)] == [30, 20], f"the pan goes on: {c0} -> {c1}")
            pa.mouse.dblclick(1000, 650)
            wait_editor(pa)
            pa.keyboard.type("plain")
            pa.keyboard.press("Enter")
            check(pa.evaluate("() => Object.keys(VT.app.model.doc.nodes).length") == n0 + 1 and not pa.evaluate("VT.app.shapes.isDrawing()"), "the half-drawn polygon is gone, the tool is put away")

            pa.keyboard.press("Control+Shift+s")
            pa.wait_for_selector(".vt-dlg input[type=text]")
            pa.fill(".vt-dlg input[type=text]", "my copy")
            host.stop()
            away(pa)
            check(pa.evaluate(OVER) == [], f"the dialog waits out of sight: {pa.evaluate(OVER)}")
            panning(pa)
            pa.keyboard.type("zzz")
            host.start()
            back(pa)
            check(pa.locator(".vt-dlg").is_visible() and pa.input_value(".vt-dlg input[type=text]") == "my copy", "the dialog is back with what was typed in it")
            pa.keyboard.press("Escape")
            check(pa.locator(".vt-dlg").count() == 0, "and has the keys: Esc closes it")

            step("7. The server dies in the middle of a Japanese conversion (a topic of a mind map)")
            pc = ctx().new_page()
            watch_errors(pc, "Carol")
            join(pc, host.sheet_url("map"), "Carol")
            put_map(pc)
            grow(pc, SAMPLE)
            pick(pc, "市場")
            pc.keyboard.press("F2")
            pc.wait_for_function("VT.app.editor.isEditing()")
            pc.keyboard.press("End")
            ime = pc.context.new_cdp_session(pc)
            for part in ("ち", "ちょ", "ちょう"):
                ime.send("Input.imeSetComposition", {"text": part, "selectionStart": len(part), "selectionEnd": len(part)})
            host.stop()
            away(pc)
            t = tree(pc)[1][0]
            check(t == "市場ちょう", f"the text so far stays, with the part not converted yet: {t}")
            ime.send("Input.imeSetComposition", {"text": "ちょうさ", "selectionStart": 4, "selectionEnd": 4})
            ime.send("Input.insertText", {"text": "調査"})
            pc.keyboard.type("abc")
            check(tree(pc)[1][0] == t, "what is typed on goes nowhere")
            shot(pc, "03_map_away")
            host.start()
            back(pc)
            pc.keyboard.type("abc")
            pc.keyboard.press("Enter")
            pc.keyboard.press("Delete")
            pc.keyboard.press("Tab")
            pc.wait_for_timeout(300)
            want = [SAMPLE_TREE[0], [t], SAMPLE_TREE[2]]
            check(tree(pc) == want, f"keys still being typed when it is back overwrite nothing: {tree(pc)}")
            pc.evaluate("() => document.activeElement.blur()")  # that Tab went to a button of the toolbar
            pick(pc, t)
            for part in ("に", "にほ"):
                ime.send("Input.imeSetComposition", {"text": part, "selectionStart": len(part), "selectionEnd": len(part)})
            ime.send("Input.insertText", {"text": "日本"})
            pc.keyboard.press("Enter")
            check(tree(pc)[1] == ["日本"], f"and Japanese input works as before: {tree(pc)}")
            pick(pc, "日本")
            host.stop()
            away(pc)
            before = tree(pc)
            pc.keyboard.type("abc")
            ime.send("Input.imeSetComposition", {"text": "か", "selectionStart": 1, "selectionEnd": 1})
            ime.send("Input.insertText", {"text": "彼"})
            for k in ("Tab", "Enter", "Delete", "Control+/"):
                pc.keyboard.press(k)
            check(tree(pc) == before, "the keys of the mind map do nothing on a topic that was selected")
            host.start()
            back(pc)
            check(tree(pc) == before, "nor afterwards")

            step("8. A guest")
            back(pa)
            url = start_via_ui(pa)
            pa.click("#share-close-on")
            sp = int(re.match(r"http://[^:/]+:(\d+)/", url).group(1))
            relay = Relay(sp)
            pg = ctx().new_page()
            watch_errors(pg, "Guest")
            join(pg, url.replace(f":{sp}/", f":{relay.port}/"), "Guest")
            make_box(pg, 300, 650, "by guest")
            wait_text(pa, "by guest")
            relay.cut()
            away(pg)
            looks_away(pg)
            nothing_goes_in(pg, "by guest")
            panning(pg)
            shot(pg, "04_guest_away")
            relay.mend()
            back(pg)
            make_box(pg, 600, 650, "guest again")
            wait_text(pa, "guest again")
            check(True, "the guest edits again, without a reload")

            step("9. The server is stuck: the connection stays open, nothing answers")
            frozen = host.proc.pid
            pa.mouse.move(640, 700)
            pa.wait_for_timeout(1500)
            t0 = time.time()
            suspend(frozen, True)
            make_box(pa, 1050, 250, "unanswered")  # drawn before anyone can know that the server is stuck
            away(pa, timeout=40000)
            ta = time.time() - t0
            check(ta < 12, f"noticed after {ta:.1f} s")
            away(pg, timeout=40000)
            print(f"  the guest noticed after {time.time() - t0:.1f} s")
            suspend(frozen, False)
            frozen = None
            t0 = time.time()
            back(pa)
            print(f"  back {time.time() - t0:.1f} s after the server went on")
            make_box(pa, 900, 400, "thawed")
            back(pg)
            wait_text(pg, "thawed")
            wait_text(pg, "unanswered")
            check(True, "what was drawn before it was noticed is not lost")
            pa.wait_for_timeout(15000)
            check(pa.evaluate("VT.app.canEdit()") and pg.evaluate("VT.app.canEdit()"), "a quiet sheet is not taken for a stuck server")

            step("10. A page that opens but never gets the sheet")
            pd = ctx().new_page()
            watch_errors(pd, "Dave")
            pd.route_web_socket(re.compile(r"/ws/"), lambda ws: None)  # connected, but nothing is ever sent
            pd.goto(host.sheet_url("view"))
            check(pd.inner_text("#status") != "接続中", f"the chip at first: {pd.inner_text('#status')}")
            pd.fill("#name-input", "Dave")
            pd.keyboard.press("Enter")
            pd.mouse.dblclick(600, 400)
            pd.keyboard.type("early")
            check(pd.evaluate("() => Object.keys(VT.app.model.doc.nodes).length") == 0, "nothing can be made before the sheet is there")
            away(pd, timeout=6000)
            looks_away(pd)

            errs = [e for e in errors if not restart_noise(e) and "Failed to load resource" not in e]
            check(not errs, f"no page errors: {errs}")
            print("\nALL STEPS PASSED")
            return 0
        finally:
            if frozen:
                suspend(frozen, False)
            if relay:
                relay.close()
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
