"""The shared e2e foundation: start / collect page errors / clean up in one place, and the words every script uses.

    from lib import session, check, step, shot, quiet, OUT

    def run():
        with session("smoke") as s:          # temp data dir + host server + Chromium; all closed / removed on the way out
            page = s.page()                   # a new context + page; every page of the context is watched for errors
            join(page, s.host.sheet_url("smoke"), "Solo")
            step("...")
            check(cond, "what must hold")
            s.check_errors()                  # "ok: no page errors: []" (also done on the way out if the body did not)
            return 0

Page errors (pageerror and console.error, from every page of every context of the session) fail the session: one is
enough. A server restart step puts its lines in `with s.errors.restart(): ...` (only `host.restart_noise` lines are
dropped, and only inside the section); a step that provokes a known error names it with `s.errors.allow(regex, why)`.

`quiet(page, ms)` waits while Playwright keeps delivering events. Use it, not time.sleep, before checking that a
listener saw nothing: during time.sleep no page event reaches a listener.

Scripts that still use the old words (`check`, `step`, `OUT` from stage1_smoke) keep working: stage1_smoke re-exports them.
"""
from .core import OUT, ROOT, check, shot, step
from .saved import page_state, wait_page_saved
from .session import PageErrors, Session, quiet, session

__all__ = ["OUT", "ROOT", "check", "shot", "step", "page_state", "wait_page_saved", "PageErrors", "Session", "quiet", "session"]
