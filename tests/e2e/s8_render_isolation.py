"""E2E for review P4: one box that fails to draw does not stop the other boxes from being drawn.

One person on a sheet, a kind registered by the test whose drawing always fails:
  1. Boxes 'a' and 'b', then a box of the failing kind, then box 'c' (made after it).
  2. All three ordinary boxes are drawn; the failing box is drawn as a "cannot draw" box; the failure is in the console
     once (not once per frame), even after more redraws.
  3. A kind whose face fails once and then works: after the failure stops, the next redraw builds the face.
  4. The failing box is removed: the others stay, the console gets nothing new.

Run: .venv\\Scripts\\python tests/e2e/s8_render_isolation.py     Screenshots: tests/e2e/out/s8ri_*.png
"""
import sys

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

from host import join
from lib import check, quiet, session, shot, step

SHEET = "renderiso"
FAIL_MSG = "s8ri: this kind fails to draw"


def redraw(page, times=3):
    for _ in range(times):
        page.evaluate("VT.app.requestRender()")
        quiet(page, 80)


def run():
    with session("s8ri") as s:
        page = s.page()
        join(page, s.host.sheet_url(SHEET), "Solo")
        s.errors.allow(FAIL_MSG, "step 1-2 makes a kind that always fails to draw")
        logged = []
        page.on("console", lambda m: logged.append(m.text) if m.type == "error" and FAIL_MSG in m.text else None)

        step("1. boxes a, b, a failing box, then c")
        page.evaluate("""msg => {
            VT.Kinds.define('s8ri_fail', { label: 'fail', creatable: false, render: function () { throw new Error(msg); } });
            window.__s8riFlaky = true;
            VT.Kinds.define('s8ri_flaky', { label: 'flaky', creatable: false, render: function (view, g) {
                VT.Kinds.face(view, g, 'same-key', function (f) {
                    if (window.__s8riFlaky) throw new Error(msg + ' (once)');
                    view.el('rect', { 'class': 's8ri-face', width: 10, height: 10 }, f);
                });
            } });
            const app = VT.app;
            const mk = (x, text, kind) => {
                const id = app.createNodeAt(x, 300, 'root', kind);
                if (text) app.model.apply({ type: 'setText', contentId: app.model.doc.nodes[id].contentId, text: text });
                return id;
            };
            window.__s8ri = { a: mk(200, 'a'), b: mk(400, 'b'), bad: mk(600, null, 's8ri_fail'), c: mk(800, 'c') };
        }""", FAIL_MSG)
        redraw(page)

        step("2. a, b, c are drawn; the failing box is a 'cannot draw' box; one console line")
        texts = page.evaluate("""() => Array.from(document.querySelectorAll('#layer-nodes .node .label'))
            .map(l => l.textContent).filter(t => ['a', 'b', 'c'].includes(t)).sort()""")
        check(texts == ["a", "b", "c"], f"the three ordinary boxes are drawn: {texts}")
        bad = page.evaluate("""() => { const g = document.querySelector('[data-node-id="' + window.__s8ri.bad + '"].node');
            return g ? { cls: g.getAttribute('class'), mark: !!g.querySelector('.render-failed-mark') } : null; }""")
        check(bad is not None and "render-failed" in bad["cls"] and bad["mark"], f"the failing box shows that it cannot be drawn: {bad}")
        shot(page, "s8ri_01_failed_box")
        redraw(page, 5)
        check(len(logged) == 1, f"the failure is logged once: {len(logged)} lines")

        step("3. a face that failed once is built on the next redraw after the failure stops")
        page.evaluate("() => { window.__s8ri.flaky = VT.app.createNodeAt(400, 500, 'root', 's8ri_flaky'); }")
        redraw(page)
        has_face = "() => !!document.querySelector('[data-node-id=\"' + window.__s8ri.flaky + '\"].node .s8ri-face')"
        check(not page.evaluate(has_face), "while it fails, no face")
        page.evaluate("() => { window.__s8riFlaky = false; }")
        redraw(page)
        check(page.evaluate(has_face), "after the failure stops, the face is built")
        flaky_cls = page.evaluate("() => document.querySelector('[data-node-id=\"' + window.__s8ri.flaky + '\"].node').getAttribute('class')")
        check("render-failed" not in flaky_cls, f"the box is no longer marked: {flaky_cls}")

        step("4. remove the failing box: the others stay, nothing new in the console")
        n = len(logged)
        page.evaluate("() => VT.app.model.apply({ type: 'removeNode', id: window.__s8ri.bad })")
        redraw(page)
        left = page.evaluate("() => document.querySelectorAll('#layer-nodes .node').length")
        check(left == 4, f"a, b, c and the flaky box remain: {left}")
        check(len(logged) == n, "no new failure lines")
        s.check_errors()
        print("\nALL STEPS PASSED")
        return 0


if __name__ == "__main__":
    try:
        sys.exit(run())
    except AssertionError as e:
        print("\nFAILED:", e, flush=True)
        sys.exit(1)
