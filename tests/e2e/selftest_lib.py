"""E2E: the foundation itself (tests/e2e/lib). The script passes when the foundation FAILS the sessions it should.

- one console.error on the page fails the session (also when nobody calls check_errors())
- a page error that arrives after the last Playwright call (the script then only time.sleep's) still fails it
- an error on a second page of the context (opened by the page itself) fails it
- inside `with s.errors.restart()` the browser's lost-connection lines are not counted; outside they are
- `s.errors.allow(regex, why)` drops only the named line
- wait_page_saved(): once it returns, a killed host has the last change; it fails when the file never gets there
- a session whose body raises still stops its server and removes its temp folder

Run: .venv\\Scripts\\python tests/e2e/selftest_lib.py
"""
import os
import sys
import time

from host import join
from lib import check, page_state, quiet, session, step, wait_page_saved


def fails(body):
    """Run body(s) inside a session; return (the AssertionError the session raised or None, the session)."""
    box = {}
    try:
        with session("selftest") as s:
            box["s"] = s
            body(s)
    except AssertionError as e:
        return e, box.get("s")
    return None, box.get("s")


def open_page(s):
    page = s.page(800, 600)
    join(page, s.host.sheet_url("selftest"), "Self")
    return page


def run():
    step("a console.error fails the session at its end (the script never asked)")
    e, _ = fails(lambda s: open_page(s).evaluate("() => console.error('selftest: one console error')"))
    check(e is not None and "selftest: one console error" in str(e), f"session failed with the line: {e}")

    step("an error thrown after the last Playwright call (the script only time.sleep's) is still caught")
    def late(s):
        open_page(s).evaluate("() => { setTimeout(() => { throw new Error('selftest: late error'); }, 200); }")
        time.sleep(1.0)  # no Playwright call: nothing is delivered here; the session's own end delivers it
    e, _ = fails(late)
    check(e is not None and "selftest: late error" in str(e), f"late error caught: {e}")

    step("an error on a page the page itself opened (same context) is caught")
    def popup(s):
        page = open_page(s)
        with page.context.expect_page() as info:
            page.evaluate("() => { window.open('about:blank'); }")
        info.value.evaluate("() => console.error('selftest: error in the popup')")
    e, _ = fails(popup)
    check(e is not None and "selftest: error in the popup" in str(e), f"popup error caught: {e}")

    step("restart(): lost-connection lines are dropped inside the section only")
    def restart_section(s):
        page = open_page(s)
        with s.errors.restart():
            page.evaluate("() => console.error('WebSocket connection to ws://localhost:1/x failed')")
            quiet(page, 100)
        check(not s.errors and len(s.errors.dropped) == 1, f"inside: dropped {s.errors.dropped}, counted {list(s.errors)}")
        page.evaluate("() => console.error('WebSocket connection to ws://localhost:1/y failed')")
    e, s = fails(restart_section)
    check(e is not None and "localhost:1/y" in str(e) and "localhost:1/x" not in str(e), f"outside the section it counts: {e}")

    step("allow(): only the named line is dropped")
    def allowed(s):
        page = open_page(s)
        s.errors.allow(r"selftest-named\.png", "the step asks for a missing picture on purpose")
        page.evaluate("() => { console.error('Failed to load resource: selftest-named.png'); console.error('Failed to load resource: other.png'); }")
    e, _ = fails(allowed)
    check(e is not None and "other.png" in str(e) and "selftest-named" not in str(e), f"only the other line counts: {e}")

    step("a clean session passes, and check_errors() prints the usual line")
    e, s = fails(lambda s: (open_page(s), s.check_errors()))
    check(e is None, f"clean session passes: {e}")

    step("wait_page_saved(): after it returns, a killed host still has the page's last change")
    def saved(s):
        page = open_page(s)
        page.mouse.dblclick(300, 300)
        page.wait_for_function("document.activeElement && document.activeElement.id === 'editor'")
        page.keyboard.type("saved before the kill")
        page.keyboard.press("Enter")
        wait_page_saved(s.host, page=page)
        want = page_state(page)
        with s.errors.restart():
            s.host.stop()
            s.host.start()
            page.reload()
            page.wait_for_function("window.VT && VT.app && VT.app.synced === true", timeout=30000)
        check(page_state(page) == want, "the reopened sheet equals the page before the kill")
        late = dict(want, maps=dict(want["maps"], s8_never=[1]))  # a state the host never had
        try:
            wait_page_saved(s.host, late, timeout=2)
        except AssertionError as e:
            check("did not save" in str(e), "wait_page_saved fails when the file never gets there")
        else:
            check(False, "wait_page_saved should have failed")
        s.check_errors()
    e, _ = fails(saved)
    check(e is None, f"the save round trip passes: {e}")

    step("a body that raises: the server is stopped and the temp folder removed")
    seen = {}
    def boom(s):
        seen["tmp"], seen["proc"] = s.tmp, s.host.proc
        raise AssertionError("selftest: the body failed")
    e, s = fails(boom)
    check(e is not None and "the body failed" in str(e), "the body's own error is what comes out")
    check(seen["proc"].poll() is not None, "the host server process has ended")
    check(not os.path.exists(seen["tmp"]), "the temp data folder is gone")

    print("\nALL STEPS PASSED")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(run())
    except AssertionError as e:
        print("\nFAILED:", e, flush=True)
        sys.exit(1)
