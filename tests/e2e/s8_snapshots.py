"""E2E for C-02: 控え (snapshots) of a sheet, and the host's way back after a guest's 「クリア」.

  1. Alice (host) draws 6 boxes; with --snapshot-ms 1500 an automatic snapshot appears in data/sheets/<id>.history/
  2. Bob (guest): [ファイル ▾] > 控えから戻す… is greyed; with his real session cookie the share listener answers 404 for every
     snapshot endpoint (GET list, GET bytes, POST take, POST dismiss); without the control token the host listener answers 403
  3. Bob presses 「クリア」 (and accepts the confirm): both screens are empty; the server wrote a 'clear' snapshot of the 6 boxes
  4. Alice: [ファイル ▾] > 控えから戻す… lists the snapshots (time, reason, box count), the newest is 「クリア・大量削除の直前」 with 6 boxes;
     「戻す」 -> 6 boxes again on BOTH screens (texts equal), a toast says so
  5. Alice presses Ctrl+Z: the restore is undone (empty again on both); Ctrl+Y redoes it (6 again); a 'restore' snapshot was taken first
  6. retention: 30 old routine snapshots spread over 12 days are pruned to the newest 20 + one per day of the last 7 days; the
     'clear' snapshot survives

Run: .venv\\Scripts\\python tests/e2e/s8_snapshots.py     Screenshots: tests/e2e/out/s8sn_*.png
"""
import datetime
import json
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
from lib import wait_page_saved
from s6_invite import http_get, raw_get, start_via_ui, url_port
from stage1_smoke import OUT, check, step
from stage2_sync import wait_text
from stage3_groups import errors, make_box, watch_errors
from ux_menu_groups import item

SHEET = "snapy"
WORDS = ["alpha", "beta", "gamma", "delta", "eps", "zeta"]


def shot(page, name):
    p = OUT / f"s8sn_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def texts(page):
    return sorted(page.evaluate("() => Object.values(VT.app.model.doc.contents).map(c => c.text).filter(Boolean)"))


def raw(page):
    return page.evaluate("() => ({nodes: VT.app.ydoc.getMap('nodes').toJSON(), contents: VT.app.ydoc.getMap('contents').toJSON(), edges: VT.app.ydoc.getMap('edges').toJSON()})")


def count(page):
    return page.evaluate("() => Object.keys(VT.app.model.doc.nodes).length")


def taken_at(name):
    """The time in a snapshot name: '...Z_' is UTC (the server writes these), without Z the PC's local time (older names)."""
    stamp = name.split("_", 1)[0]
    t = datetime.datetime.strptime(stamp.rstrip("Z"), "%Y%m%d-%H%M%S-%f")
    if stamp.endswith("Z"):
        return t.replace(tzinfo=datetime.timezone.utc).timestamp()
    return t.timestamp()


def history(host):
    """Snapshot names, newest first (by the time in the name, as the server orders them)."""
    d = host.data_dir / "sheets" / (SHEET + ".history")
    return sorted((p.name for p in d.glob("*.yjs")), key=taken_at, reverse=True) if d.exists() else []


def wait_for(fn, what, timeout=30):
    end = time.time() + timeout
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(0.2)
    raise AssertionError("timed out waiting for " + what)


def open_file_menu(page):
    page.click("#btn-file")
    page.wait_for_selector(".ctx-root", state="visible")


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s8sn-")
    host = Host(tmp, extra_args=["--share-bind", "127.0.0.1", "--no-office", "--snapshot-ms", "1500"]).start()
    browser = None
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            ctx = lambda: browser.new_context(viewport={"width": 1400, "height": 900})

            step("Alice draws 6 boxes; an automatic snapshot is written")
            ca = ctx(); pa = ca.new_page(); watch_errors(pa, "Alice")
            join(pa, host.sheet_url(SHEET), "Alice")
            for i, w in enumerate(WORDS):
                make_box(pa, 300 + (i % 3) * 220, 250 + (i // 3) * 160, w)
            time.sleep(1.8)
            make_box(pa, 300, 600, "tail")
            names = wait_for(lambda: [n for n in history(host) if "_auto_" in n or "_open_" in n], "an auto snapshot")
            check(bool(names), f"auto snapshot(s): {names}")
            pa.evaluate("""() => { const id = Object.keys(VT.app.model.doc.contents).find(k => VT.app.model.doc.contents[k].text === 'tail');
                                   const n = Object.values(VT.app.model.doc.nodes).find(n => n.contentId === id); VT.app.model.apply({type: 'removeNode', id: n.id}); }""")
            check(texts(pa) == sorted(WORDS), f"Alice has the 6 boxes: {texts(pa)}")
            # plus a table (nested Y types) and a line, so the restore must round-trip those too
            pa.evaluate("() => VT.app.createTable(2, 3, {x: 1000, y: 650}, [['a', 'b', 'c'], ['d', 'e', 'f']])")
            pa.evaluate("""() => { const ids = Object.keys(VT.app.model.doc.nodes).filter(k => VT.app.model.doc.nodes[k].type !== 'table'); VT.app.connect(ids[0], ids[1]); }""")
            time.sleep(0.5)
            before = raw(pa)
            check(len(before["nodes"]) == 7 and len(before["edges"]) == 1, f"7 nodes (6 boxes + a table) and a line: {len(before['nodes'])}, {len(before['edges'])}")

            step("Bob joins as a guest: 控えから戻す… is greyed, every snapshot endpoint is out of his reach")
            url = start_via_ui(pa)
            pa.click("#share-close-on")
            sport = url_port(url)
            cb = ctx(); pb = cb.new_page(); watch_errors(pb, "Bob")
            pb.on("dialog", lambda d: d.accept())
            join(pb, url, "Bob")
            wait_text(pb, "zeta", timeout=30000)
            open_file_menu(pb)
            it = item(pb, "file-restore")
            check(it.get_attribute("aria-disabled") == "true", "guest: 控えから戻す… is disabled")
            check("ホストだけ" in (it.get_attribute("title") or ""), f"guest: the reason says host only: {it.get_attribute('title')}")
            pb.keyboard.press("Escape")
            cookie = "; ".join(f"{c['name']}={c['value']}" for c in cb.cookies())
            name0 = history(host)[0]
            gh = {"Host": f"127.0.0.1:{sport}", "Cookie": cookie}
            for p in ["/api/sheets/snapshots?id=" + SHEET, f"/api/sheets/snapshot?id={SHEET}&name={name0}", "/api/sheets", "/api/share/state?x=/api/sheets/snapshots"]:
                st, body = raw_get(sport, p, gh)
                if p.startswith("/api/share/state"):
                    check("snapshots" not in body and "controlToken" not in body, "guest state has no token / snapshots")
                else:
                    check(st == 404, f"share GET {p} -> {st} (404)")
            for p in ["/api/sheets/snapshots/take?id=" + SHEET, "/api/sheets/notice/dismiss?id=" + SHEET]:
                st, _ = http_get(f"http://127.0.0.1:{sport}{p}", headers={"Cookie": cookie}, method="POST", data=b"")
                check(st == 404, f"share POST {p} -> {st} (404)")
            st, _ = http_get(f"http://127.0.0.1:{host.port}/api/sheets/snapshots?id={SHEET}")
            check(st == 403, f"host listener without the control token -> {st} (403)")

            step("Bob presses クリア: both screens are empty, a snapshot of the 6 boxes was taken just before")
            pb.click("#btn-clear")
            pa.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 0", timeout=30000)
            check(count(pb) == 0, "Bob's screen is empty too")
            cl = wait_for(lambda: [n for n in history(host) if "_clear_" in n], "a clear snapshot")
            check(cl[0].endswith("_n7.yjs"), f"clear snapshot holds the 7 nodes: {cl}")

            step("Alice: ファイル ▾ > 控えから戻す… lists the snapshots; 戻す brings the 6 boxes back for everyone")
            open_file_menu(pa)
            it = item(pa, "file-restore")
            check(it.get_attribute("aria-disabled") != "true", "host: 控えから戻す… is enabled")
            it.click()
            pa.wait_for_selector("#dlg-restore .snap-row", state="visible", timeout=10000)
            rows = pa.evaluate("() => Array.from(document.querySelectorAll('#dlg-restore .snap-row')).map(r => r.innerText)")
            check("クリア・大量削除の直前" in rows[0] and "箱 7 個" in rows[0], f"newest row: {rows[0]!r}")
            sel = pa.evaluate("() => { const r = document.querySelector('#dlg-restore .snap-row input:checked'); return r ? r.closest('.snap-row').innerText : null; }")
            check(sel == rows[0], f"the one before the clear is pre-selected: {sel!r}")
            check(len(rows) >= 2, f"rows: {rows}")
            shot(pa, "dialog")
            pa.click('#dlg-restore [data-act="ok"]')
            pa.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 7", timeout=30000)
            pb.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 7", timeout=30000)
            check(raw(pa) == before, "Alice: nodes / contents / edges (the table's structure too) equal to before the clear")
            pb.wait_for_function("b => JSON.stringify(VT.app.ydoc.getMap('edges').toJSON()) === JSON.stringify(b.edges)", arg=before, timeout=30000)
            check(raw(pb) == before, "Bob: the same")
            check(pb.locator("g.node[data-node-id] .tbl-cell, g.node[data-node-id] text").count() > 0, "Bob's screen draws them")
            wait_text(pb, "zeta", timeout=30000)
            pa.wait_for_function("() => document.getElementById('toast').textContent.includes('戻しました')", timeout=10000)
            shot(pa, "restored")
            rs = [n for n in history(host) if "_restore_" in n]
            check(len(rs) == 1 and rs[0].endswith("_n0.yjs"), f"the state before the restore (empty) was kept: {rs}")

            step("Ctrl+Z on Alice's page undoes the restore for everyone; Ctrl+Y redoes it")
            pa.mouse.click(1200, 800)
            pa.keyboard.press("Control+z")
            pb.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 0", timeout=30000)
            check(count(pa) == 0, "undone on both")
            pa.keyboard.press("Control+y")
            pb.wait_for_function("() => Object.keys(VT.app.model.doc.nodes).length === 7", timeout=30000)
            check(texts(pb) == texts(pa) and raw(pa) == before, "redone on both")
            wait_page_saved(host, page=pa)  # the host has written it (the file is read below, then the host is killed)
            pa.close(); pb.close(); ca.close(); cb.close()

            step("retention: old routine snapshots are pruned to 20 + one per day for 7 days; the clear one stays")
            hdir = host.data_dir / "sheets" / (SHEET + ".history")
            src = (host.data_dir / "sheets" / (SHEET + ".yjs")).read_bytes()
            now = datetime.datetime.now()
            # 25 from earlier today (they fill the newest 20; never before midnight) + one at noon of each of the 10 days before today
            base = max(now - datetime.timedelta(minutes=30), now.replace(hour=0, minute=0, second=1, microsecond=0))
            for i in range(25):
                t = base + datetime.timedelta(seconds=i)
                (hdir / (t.strftime("%Y%m%d-%H%M%S-") + "000_auto_n6.yjs")).write_bytes(src + bytes([i]))
            for k in range(1, 11):
                t = (now - datetime.timedelta(days=k)).replace(hour=12, minute=0, second=0)
                (hdir / (t.strftime("%Y%m%d-%H%M%S-") + "000_auto_n6.yjs")).write_bytes(src + bytes([100 + k]))
            host.stop(); host.start()
            # opening + editing makes the server write (and prune)
            cc = ctx(); pc = cc.new_page(); watch_errors(pc, "Alice2")
            join(pc, host.sheet_url(SHEET), "Alice")
            time.sleep(1.8)
            make_box(pc, 300, 700, "more")
            time.sleep(1.5)
            make_box(pc, 600, 700, "again")
            wait_for(lambda: len([n for n in history(host) if "_auto_" in n or "_open_" in n]) <= 26, "pruning")
            routine = [n for n in history(host) if "_auto_" in n or "_open_" in n]
            days = [(now.date() - datetime.timedelta(days=k)).strftime("%Y%m%d") for k in range(11)]
            older = routine[20:]
            check(len(routine) == 26, f"routine snapshots kept: {len(routine)} (the newest 20 of today + days -1..-6)")
            check(sorted(n[:8] for n in older) == sorted(days[1:7]), f"beyond the newest 20: one per day of the last 7 days: {older}")
            check(not any(n[:8] in days[7:] for n in routine), "nothing older than 7 days")
            check(any("_clear_" in n for n in history(host)), "the clear snapshot is kept")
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
