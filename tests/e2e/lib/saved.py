"""wait_page_saved(): wait until the host's file for a sheet holds what a page shows, before the host is killed.

The host writes a sheet 200 ms after a change (server/main.js), and Host.stop() kills the process (no save on the way out).
A fixed sleep before the kill is a guess that fails on a loaded machine. Here the condition itself is checked: the maps of the
saved file (read with yjs by tests/e2e/lib/sheet_json.js) equal the maps of the page's document.

    wait_page_saved(host, page=pa)           # the page is still open
    host.stop()

    want = page_state(pa)               # the pages are closed before the restart: take it while the page is open
    ca.close()
    wait_page_saved(host, want)
    host.stop()

host.wait_saved(host, since) asks the server instead (/api/ping: nothing unsaved). This one checks the result on disk
against a page, so it also covers "the page's last change reached the server" without taking host.changes() first.
"""
import json
import subprocess
import time
from pathlib import Path

from host import NODE

from .core import ROOT

SHEET_JSON = Path(__file__).resolve().parent / "sheet_json.js"

PAGE_STATE = """() => { const d = VT.app.model.ydoc, maps = {};
    for (const k of Array.from(d.share.keys()).sort()) maps[k] = d.getMap(k).toJSON();
    return JSON.stringify({sheet: VT.app.sheet, maps: maps}); }"""


def page_state(page):
    """{"sheet": the page's sheet id, "maps": {map name: content} for every root map of its document}."""
    return json.loads(page.evaluate(PAGE_STATE))


def file_state(host, sheet, names):
    """The saved file's maps (only `names`), or None while there is no readable file."""
    f = Path(host.data_dir) / "sheets" / f"{sheet}.yjs"
    if not f.exists():
        return None
    r = subprocess.run([str(NODE), str(SHEET_JSON), str(f), ",".join(names)], cwd=str(ROOT), capture_output=True, timeout=60)
    try:
        return json.loads(r.stdout.decode("utf-8") or "null")
    except ValueError:
        return None


def wait_page_saved(host, want=None, page=None, timeout=30):
    """Wait until the host's file of the sheet holds `want` (a page_state), or what `page` shows now."""
    if want is None:
        want = page_state(page)
    sheet, maps = want["sheet"], want["maps"]
    deadline = time.time() + timeout
    while True:
        got = file_state(host, sheet, sorted(maps))
        if got == maps:
            return
        if time.time() > deadline:
            raise AssertionError(f"the host did not save sheet {sheet!r} within {timeout}s (file: {json.dumps(got)[:300]})")
        if page is not None and not page.is_closed():
            page.wait_for_timeout(100)  # keeps the page's events flowing while waiting
        else:
            time.sleep(0.1)
