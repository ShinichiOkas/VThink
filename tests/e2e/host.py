"""Start/stop the VThink host server (server/main.js) for E2E tests.

Runs the portable Node in .tools\\node directly (not start.bat) so that stop() kills
exactly this process. Always passes --port, --data-dir and --no-open, so tests never
open the user's browser nor touch the real data/ folder. Files a guest adds are saved to
<data-dir>/guest-downloads (VTHINK_GUEST_DOWNLOADS_DIR), never to the user's real Downloads,
unless the test chose a folder itself (data-dir/settings.json guestDownloadsDir).
"""
import json
import os
import re
import socket
import subprocess
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
NODE = ROOT / ".tools" / "node" / "node.exe"


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class Host:
    """port=None: the first start lets the server pick a free port (--port 0, read from its 'LISTENING <port>' line), so two
    tests can never race for the same port; a restart (stop() then start()) keeps that port, as pages reconnect to it.
    After start(), `boot` is the token of that start of the server (host page /api/ping): the answer came from the server
    this object started, not from an older one still on the port."""

    def __init__(self, data_dir, port=None, extra_args=None):
        self.extra_args = list(extra_args or [])
        self.data_dir = Path(data_dir)
        self.port = port
        self.boot = None
        self.proc = None
        self.log = self.data_dir / "server.log"

    @property
    def base(self):
        return f"http://localhost:{self.port}"

    def sheet_url(self, sheet):
        return f"{self.base}/s/{sheet}"

    def start(self, timeout=60):
        if not NODE.exists():
            raise RuntimeError(f"{NODE} missing: run install.bat first")
        self.data_dir.mkdir(parents=True, exist_ok=True)
        log_from = self.log.stat().st_size if self.log.exists() else 0  # this start's lines come after this offset
        self._logf = open(self.log, "ab")
        env = dict(os.environ)
        try:
            chosen = json.loads((self.data_dir / "settings.json").read_text(encoding="utf-8")).get("guestDownloadsDir")
        except (OSError, ValueError):
            chosen = None
        if not chosen and not env.get("VTHINK_GUEST_DOWNLOADS_DIR"):
            env["VTHINK_GUEST_DOWNLOADS_DIR"] = str(self.data_dir / "guest-downloads")  # server/guestfiles.js: never the real Downloads
        old_boot = self.boot
        self.proc = subprocess.Popen(
            [str(NODE), str(ROOT / "server" / "main.js"), "--port", str(self.port or 0), "--data-dir", str(self.data_dir), "--no-open", *self.extra_args],
            cwd=str(ROOT), stdin=subprocess.DEVNULL, stdout=self._logf, stderr=subprocess.STDOUT, env=env,
        )
        deadline = time.time() + timeout
        last_err = None
        listening = None
        # generous upper bound: node start-up under a loaded machine (parallel e2e runs, CPU hogs) can take well over 20 s
        while time.time() < deadline:
            if self.proc.poll() is not None:
                raise RuntimeError(f"server exited with {self.proc.returncode}: {self.log.read_text(errors='replace')}")
            if listening is None:  # the server's own 'LISTENING <port>' line (main.js), written once it listens
                with open(self.log, "rb") as f:
                    f.seek(log_from)
                    m = re.search(rb"^LISTENING (\d+)\r?$", f.read(), re.M)
                if not m:
                    time.sleep(0.1)
                    continue
                listening = int(m.group(1))
                if self.port and listening != self.port:
                    raise RuntimeError(f"server listens on {listening}, asked for {self.port}")
                self.port = listening
            try:
                p = self.ping()
                if p.get("app") == "vthink" and p.get("boot") and p.get("boot") != old_boot:
                    self.boot = p["boot"]
                    print(f"  host server up on port {self.port} (pid {self.proc.pid})", flush=True)
                    return self
                time.sleep(0.1)
            except (OSError, ValueError) as e:
                last_err = e
                time.sleep(0.1)
        self.stop()
        log = self.log.read_text(errors="replace")[-1000:] if self.log.exists() else ""
        raise RuntimeError(f"server did not come up on port {self.port} within {timeout}s (last error: {last_err!r}); log tail: {log!r}")

    def ping(self):
        """The host page's /api/ping (dict). Raises OSError when the server does not answer."""
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/ping", timeout=2) as r:
            return json.loads(r.read().decode("utf-8"))

    def changes(self):
        """Changes the server has received since it started (every sheet): take it before an edit, pass it to wait_saved()."""
        return self.ping()["save"]["changes"]

    def stop(self):
        if self.proc and self.proc.poll() is None:
            self.proc.kill()  # hard kill, like closing the window: saves must already be on disk
            self.proc.wait(timeout=60)  # killing a process on a loaded machine can take well over 10 s
            print(f"  host server stopped (pid {self.proc.pid})", flush=True)
        self.proc = None
        if getattr(self, "_logf", None):
            self._logf.close()
            self._logf = None


def wait_saved(host, since=None, timeout=30):
    """Wait until every change the server received is on disk (host page /api/ping: save.unsaved == 0).
    since: host.changes() taken before the edit - then also wait until the edit has reached the server (changes > since),
    so "nothing unsaved" is not read before the change arrived. Use it instead of a fixed sleep before stopping the host."""
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        try:
            last = host.ping().get("save") or {}
            if last.get("unsaved") == 0 and (since is None or last.get("changes", 0) > since):
                return last
        except (OSError, ValueError) as e:
            last = repr(e)
        time.sleep(0.05)
    raise AssertionError(f"the host did not save within {timeout}s (since={since}): {last}")


def wait_synced(page, timeout=30000):
    """Wait until the page has finished its first sync with the host."""
    page.wait_for_function("window.VT && VT.app && VT.app.synced === true", timeout=timeout)


def join(page, url, name):
    """Open a sheet like a user: load the URL, answer the name dialog, wait for the sync."""
    page.goto(url, timeout=90000)  # playwright's default 30 s is too tight when the machine is loaded
    dlg = page.locator("#name-dialog")
    if dlg.is_visible():
        page.fill("#name-input", name)
        page.keyboard.press("Enter")
        page.wait_for_selector("#name-dialog", state="hidden", timeout=30000)
    wait_synced(page)


def reload(page):
    page.reload(timeout=90000)
    wait_synced(page)


def restart_noise(msg):
    """True for console errors that are only the browser noticing the server is gone during a restart test:
    the WebSocket's own failed reconnects, and Chromium's own 'Failed to load resource: net::ERR_CONNECTION_*'
    line for a fetch that was in flight / started just as the process was killed. That line is written by the
    browser itself (not catchable from page JS), so restart tests ignore exactly these and nothing else."""
    return "WebSocket" in msg or re.search(r"net::ERR_CONNECTION_(REFUSED|RESET|CLOSED)", msg) is not None


def console_text(m):
    """The text of a console message. The browser's own "Failed to load resource" line does not say which URL;
    add it, so an error list can name the one URL a step may fail on (and a report shows what failed)."""
    t = m.text
    if "Failed to load resource" in t:
        try:
            url = (m.location or {}).get("url")
        except Exception:
            url = None
        if url:
            t += f" [{url}]"
    return t
