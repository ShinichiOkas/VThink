"""session(): temp data dir + host server + Chromium + error collection from every page + cleanup, as one `with`."""
import os
import re
import shutil
import tempfile
import time
from contextlib import contextmanager

from playwright.sync_api import sync_playwright

from host import Host, console_text, restart_noise

from .core import check


def quiet(page, ms):
    """Wait `ms` while Playwright keeps delivering events (requests, console lines, page errors) to the listeners.
    time.sleep delivers nothing: a listener's list read right after a time.sleep misses what came after the last call."""
    page.wait_for_timeout(ms)


class PageErrors(list):
    """Errors seen on the pages of a session ("pageerror: ..." / "console.error: ..."). A plain list for reading
    (`not errors`, `errors[mark:]`, printed as [...]); lines come in through watch(page)."""

    def __init__(self):
        super().__init__()
        self.dropped = []  # lines not counted: (why, line)
        self._allowed = []  # (compiled regex, why)
        self._restart = 0

    def watch(self, page):
        page.on("pageerror", lambda e: self.add(f"pageerror: {e}"))
        page.on("console", lambda m: self.add(f"console.{m.type}: {console_text(m)}") if m.type == "error" else None)

    def add(self, line):
        if self._restart and restart_noise(line):
            self.dropped.append(("server restart", line))
            return
        for rx, why in self._allowed:
            if rx.search(line):
                self.dropped.append((why, line))
                return
        self.append(line)

    def allow(self, pattern, why):
        """Do not count lines matching `pattern` (a regex) from now on: for a step that provokes this exact error.
        Name the URL / message, never a whole class of lines ("Failed to load resource", "WebSocket")."""
        self._allowed.append((re.compile(pattern), why))

    @contextmanager
    def restart(self):
        """A server restart: inside the section, the browser's own lines about the lost connection
        (host.restart_noise) are not counted. Events reach the listeners during Playwright calls only, so keep the
        call that waits for the page to come back (join / wait_synced / wait_for_function) inside the section."""
        self._restart += 1
        try:
            yield
        finally:
            self._restart -= 1


class Session:
    def __init__(self, tmp):
        self.tmp = tmp
        self.host = None
        self.pw = None
        self.browser = None
        self.contexts = []
        self.errors = PageErrors()
        self._checked = None  # how many errors there were when check_errors() last passed

    def context(self, **kw):
        """A new browser context; every page opened in it (new_page, popups, window.open) is watched for errors."""
        ctx = self.browser.new_context(**kw)
        ctx.on("page", self.errors.watch)
        self.contexts.append(ctx)
        return ctx

    def page(self, width=1280, height=800, **kw):
        """A new context + page (viewport width x height). Further context options (permissions, ...) as keywords."""
        kw.setdefault("viewport", {"width": width, "height": height})
        return self.context(**kw).new_page()

    def pump(self, ms=50):
        """Let pending events reach the listeners (any open page will do: they share one event loop)."""
        for ctx in self.contexts:
            for p in ctx.pages:
                if not p.is_closed():
                    try:
                        quiet(p, ms)
                        return
                    except Exception:  # a page that is going away: try the next one
                        continue

    def check_errors(self):
        self.pump()
        check(not self.errors, f"no page errors: {list(self.errors)}")
        self._checked = len(self.errors)


def _remove(tmp, timeout=15):
    """A killed server's files can stay locked for a moment on Windows: retry for a while before giving up."""
    deadline = time.time() + timeout
    while True:
        shutil.rmtree(tmp, ignore_errors=True)
        if not os.path.exists(tmp):
            return
        if time.time() > deadline:
            print(f"  cleanup: could not remove {tmp}", flush=True)
            return
        time.sleep(0.2)


def _guard(what, fn):
    try:
        fn()
    except Exception as e:  # one failed cleanup step must not skip the next ones
        print(f"  cleanup: {what} failed: {e!r}", flush=True)


@contextmanager
def session(name="e2e", host_args=None, start_host=True):
    """Everything a script needs, started inside the guarded region and always cleaned up:
    temp data dir (vthink-<name>-*), Host on a free port (host_args: extra server arguments), Playwright + Chromium.
    When the body finishes without raising, page errors are checked (unless check_errors() already passed and nothing
    new came). When the body raises, its error is what the script reports; the cleanup still runs."""
    tmp = tempfile.mkdtemp(prefix=f"vthink-{name}-")
    s = Session(tmp)
    try:
        if start_host:
            s.host = Host(tmp, extra_args=host_args)
            s.host.start()
        s.pw = sync_playwright().start()
        s.browser = s.pw.chromium.launch()
        yield s
        s.pump()
        if s._checked is None or len(s.errors) > s._checked:
            s.check_errors()
    finally:
        if s.browser is not None:
            _guard("closing the browser", s.browser.close)
        if s.pw is not None:
            _guard("stopping Playwright", s.pw.stop)
        if s.host is not None:
            _guard("stopping the host server", s.host.stop)
        _remove(tmp)
