"""E2E for review F-3: 「ファイルから開く（置き換え）」 first asks the host for a snapshot of the sheet as it is.

One host on a sheet:
  1. Three boxes; the sheet is saved as JSON (the file keeps the boxes' ids).
  2. Two more boxes are drawn and one of the three is renamed (the edits after saving).
  2b. While the host does not answer the snapshot request, opening the file replaces nothing and the toast says so.
  2c. The same while the host cannot write the snapshot (and 「控えから戻す」 does not go on either).
  3. The saved file is opened (replace, the confirm accepted): the drawing is the file's three boxes again. (Just before, a
     'replace' snapshot of the same drawing was taken by hand: the newest one already holding it is enough, no second one.)
  4. A 'replace' snapshot of the sheet before opening (5 boxes) is in the sheet's history and in the list of 控え; restoring it
     brings the edits back.

Run: .venv\\Scripts\\python tests/e2e/s8_replace_snapshot.py     Screenshots: tests/e2e/out/s8rs_*.png
"""
import sys
import time

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import join
from lib import check, quiet, session, shot, step

SHEET = "replsnap"


def history(host):
    d = host.data_dir / "sheets" / (SHEET + ".history")
    return sorted(p.name for p in d.glob("*.yjs")) if d.exists() else []


def texts(page):
    return sorted(page.evaluate("() => Object.values(VT.app.model.doc.contents).map(c => c.text).filter(Boolean)"))


def run():
    with session("s8rs") as s:
        page = s.page()
        join(page, s.host.sheet_url(SHEET), "Host")
        page.on("dialog", lambda d: d.accept())

        step("1. three boxes, saved as JSON")
        page.evaluate("""() => {
            const app = VT.app, mk = (x, t) => { const id = app.createNodeAt(x, 300, 'root');
                app.model.apply({ type: 'setText', contentId: app.model.doc.nodes[id].contentId, text: t }); return id; };
            window.__rs = { a: mk(200, 'mon-a'), b: mk(400, 'mon-b'), c: mk(600, 'mon-c') };
            window.__rsFile = VT.SaveLoad.toText(VT.SaveLoad.snapshot(app));
        }""")
        check(texts(page) == ["mon-a", "mon-b", "mon-c"], "three boxes")

        step("2. the edits after saving")
        page.evaluate("""() => {
            const app = VT.app, mk = (x, t) => { const id = app.createNodeAt(x, 500, 'root');
                app.model.apply({ type: 'setText', contentId: app.model.doc.nodes[id].contentId, text: t }); };
            mk(200, 'week-d'); mk(400, 'week-e');
            app.model.apply({ type: 'setText', contentId: app.model.doc.nodes[window.__rs.a].contentId, text: 'week-a' });
        }""")
        check(texts(page) == ["mon-b", "mon-c", "week-a", "week-d", "week-e"], "five boxes, one renamed")
        before = set(history(s.host))

        step("2b. when the host does not take the snapshot, nothing is replaced and the toast says why")
        s.errors.allow("ERR_FAILED|Failed to fetch|Failed to load resource", "step 2b stops the snapshot request on purpose")
        page.route("**/api/sheets/snapshots/take*", lambda route: route.abort())
        ok = page.evaluate("() => VT.saveload.openFile(new File([window.__rsFile], 'monday.vthink.json'))")
        check(ok is False, f"not opened: {ok}")
        check(texts(page) == ["mon-b", "mon-c", "week-a", "week-d", "week-e"], f"the drawing is as it was: {texts(page)}")
        msg = page.evaluate("() => document.getElementById('toast').textContent")
        check("控えにできなかった" in msg and "読み込めません" not in msg, f"the toast says the snapshot failed: {msg!r}")
        shot(page, "s8rs_00_refused")
        page.unroute("**/api/sheets/snapshots/take*")

        step("2c. when the host cannot write the snapshot, nothing is replaced either")
        hdir = s.host.data_dir / "sheets" / (SHEET + ".history")
        moved = hdir.with_name(SHEET + ".history-away")
        if hdir.exists():
            hdir.rename(moved)
        hdir.write_text("not a folder", encoding="utf-8")  # the history folder cannot be made
        page.evaluate("() => { document.getElementById('toast').textContent = ''; }")
        ok = page.evaluate("() => VT.saveload.openFile(new File([window.__rsFile], 'monday.vthink.json'))")
        check(ok is False, f"not opened: {ok}")
        check(texts(page) == ["mon-b", "mon-c", "week-a", "week-d", "week-e"], f"the drawing is as it was: {texts(page)}")
        msg = page.evaluate("() => document.getElementById('toast').textContent")
        check("控えにできなかった" in msg, f"the toast says the snapshot failed: {msg!r}")
        why = page.evaluate("() => VT.snapshots.restore({ name: 'x', at: Date.now(), nodes: 0 }).then(() => 'restored', e => String(e && e.message || e))")
        check("控えを書けません" in why, f"「控えから戻す」 does not go on either: {why!r}")
        check(texts(page) == ["mon-b", "mon-c", "week-a", "week-d", "week-e"], f"the drawing is as it was: {texts(page)}")
        hdir.unlink()
        if moved.exists():
            moved.rename(hdir)

        step("3. open the saved file (replace); the newest 控え already holds the drawing as it is, which is enough")
        first = page.evaluate("() => VT.snapshots.take('replace')")
        check(bool(first and first.get("name")), f"a replace snapshot of the drawing as it is: {first}")
        ok = page.evaluate("() => VT.saveload.openFile(new File([window.__rsFile], 'monday.vthink.json'))")
        check(ok is True, f"opened: {ok}")
        quiet(page, 300)
        check(texts(page) == ["mon-a", "mon-b", "mon-c"], f"the file's three boxes: {texts(page)}")
        shot(page, "s8rs_01_replaced")

        step("4. the sheet before opening is a 'replace' snapshot")
        end, new = time.time() + 10, []
        while time.time() < end:
            new = [n for n in history(s.host) if n not in before and "_replace_" in n]
            if new:
                break
            time.sleep(0.2)
        check(len(new) == 1, f"one replace snapshot: {new}")
        check(new and new[0].endswith("_n5.yjs"), f"it has the five boxes: {new}")
        listed = page.evaluate("() => VT.snapshots.list().then(j => j.snapshots.map(x => x.reason))")
        check("replace" in listed, f"the list has it: {listed}")
        restored = page.evaluate("""name => VT.snapshots.list().then(j => VT.snapshots.restore(j.snapshots.find(x => x.name === name)))""", new[0])
        quiet(page, 300)
        check(texts(page) == ["mon-b", "mon-c", "week-a", "week-d", "week-e"], f"restoring it brings the edits back ({restored}): {texts(page)}")
        shot(page, "s8rs_02_restored")
    print("\nS8 REPLACE SNAPSHOT: ALL OK")


if __name__ == "__main__":
    run()
