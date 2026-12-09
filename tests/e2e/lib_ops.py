"""Operation-counting helpers for the milestone scenario (docs/milestone-aidd-gap.md section 7).

Every user-level action goes through `Ops`, which performs it with Playwright's real mouse / keyboard
(never VT.app.model.apply) and counts it:

  click / dblclick / rclick   1 operation each (a right click is the click that opens a menu)
  drag                        1 operation (press, move, release is one gesture)
  key                         1 operation per key press or chord (Ctrl+G, Enter, Shift+click counts as a click)
  type                        1 operation per typed string (the plan counts a string as one operation)
  menu(*path)                 1 operation per menu level the user has to point at (submenus open on hover)
  pick_color(hex)             2 operations: type the hex in the OS colour dialog + OK. The native dialog cannot
                              be automated, so the <input type=color> that menus.js opens is filled in directly
                              (the only place the script talks to the page instead of the screen, and it is counted)

Counters are kept per category (the element type being built) and per kind of action, so the report can show
where the operations go. Reads (screen rects, DOM state) are free: the user sees them.
"""
import collections
import contextlib
import time


class Ops:
    def __init__(self, page):
        self.page = page
        self.n = 0
        self.by_cat = collections.Counter()
        self.by_kind = collections.Counter()
        self.cat = "misc"
        self.menu_overlaps = 0

    @contextlib.contextmanager
    def section(self, cat):
        prev, start = self.cat, self.n
        self.cat = cat
        try:
            yield
        finally:
            self.cat = prev
        self.last_section_ops = self.n - start

    def _c(self, kind, k=1):
        self.n += k
        self.by_cat[self.cat] += k
        self.by_kind[kind] += k

    # ---- pointer ----
    def click(self, x, y, shift=False):
        self._c("click")
        if shift:
            self.page.keyboard.down("Shift")
        try:
            self.page.mouse.click(x, y)
        finally:
            if shift:
                self.page.keyboard.up("Shift")

    def dblclick(self, x, y):
        self._c("dblclick")
        self.page.mouse.dblclick(x, y)

    def rclick(self, x, y):
        self._c("rclick")
        self.page.mouse.click(x, y, button="right")
        self.page.wait_for_selector(".ctx-menu", state="visible", timeout=4000)

    def drag(self, x1, y1, x2, y2, steps=10, hover=False):
        self._c("drag")
        if hover:  # a handle only shows after the pointer has been over the box (free: it is part of aiming)
            self.page.mouse.move(x1 - 4, y1 - 4, steps=2)
        self.page.mouse.move(x1, y1, steps=3)
        self.page.mouse.down()
        self.page.mouse.move(x2, y2, steps=steps)
        self.page.mouse.up()

    # ---- keyboard ----
    def key(self, chord):
        self._c("key")
        self.page.keyboard.press(chord)

    def type(self, text):
        self._c("type")
        self.page.keyboard.type(text)

    # ---- menus ----
    def menu(self, *path):
        """Walk a right-click menu: hover the parents, click the last item. One operation per level."""
        for k in path[:-1]:
            self._c("menu")
            self.page.locator(f'.ctx-item[data-key="{k}"]').first.hover()
        self._c("menu")
        it = self.page.locator(f'.ctx-item[data-key="{path[-1]}"]').first
        try:
            it.click(timeout=2500)
        except Exception:
            # near the bottom of the window a submenu can end up under its parent menu (an item of the parent
            # intercepts the pointer). A user would nudge the window / scroll; the script records it and clicks
            # the item itself so the scenario can go on. Reported as an app finding.
            self.menu_overlaps += 1
            it.dispatch_event("click")
        time.sleep(0.03)

    def pick_color(self, hexcolor):
        """After menu(..., '<prefix>-custom'): answer the colour dialog (2 operations: hex + OK)."""
        self._c("colordialog", 2)
        self.page.evaluate(
            """hex => { const ins = document.querySelectorAll('input[type=color]'); const i = ins[ins.length - 1];
                       i.value = hex; i.dispatchEvent(new Event('change', {bubbles: true})); }""", hexcolor)
        time.sleep(0.03)

    # ---- reports ----
    def summary(self):
        return {"total": self.n, "by_category": dict(self.by_cat), "by_kind": dict(self.by_kind), "menu_overlaps": self.menu_overlaps}
