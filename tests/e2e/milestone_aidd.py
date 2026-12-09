"""Milestone M1 scenario (docs/milestone-aidd-gap.md section 7): draw a diagram of the reference level with the mouse.

Two layers:
  (i)  a SYNTHETIC diagram of the same shape as the reference (dummy texts only, nothing internal): frames nested 5 deep,
       cards, text labels, icon nodes, pill badges, chevron bands, a branch point, lines with labels, ...
       Everything is built with real mouse / keyboard / right-click-menu operations (no VT.app.model.apply) and every
       operation is counted (tests/e2e/lib_ops.py).
  (ii) REAL mode, only when a local reference SVG is passed:  --ref-svg <file.svg>  (internal material, never committed).
       Reads numbers and coordinates only (tools/drawio_stats.py style: no texts). Today: loads + prints the target counts
       and the extracted geometry summary; the replay driver is NOT implemented yet ("未実装").

Not-yet-existing features stay RED on purpose. Each requirement row names the slice it waits for (M0..K1, K2, E1, G1, I1, S1, C1, A1, Kb1);
a cheap probe (a functional try on a scratch sheet, or a look at the menus) says whether the slice has landed. A probe that turns
positive while the driver for the row does not exist yet prints "要ドライバ" (the script then needs a step for it).

Output: a report (per element type OK / 未実装(slice) / 要ドライバ, operations per type, budget 700) and
tests/e2e/out/milestone_aidd_report.json + milestone_aidd_full.png. Exit code 0 = no ERROR in what the script could build
(未実装 rows do not fail the run).

Run:  .venv\\Scripts\\python tests/e2e/milestone_aidd.py [--scale full|small] [--ref-svg <svg>] [--budget 700]
"""
import argparse
import json
import random
import re
import shutil
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

from host import Host, join, reload, wait_synced
from lib_ops import Ops
from stage1_smoke import OUT, check, step, wait_editor
from stage3_groups import box, errors, title_center, watch_errors

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))

# ---------------------------------------------------------------- targets (docs/milestone-aidd-gap.md section 1 / 7.2)
TARGET = {"frames": 29, "cards": 27, "icons": 21, "pills": 32, "labels": 7, "bands": 3, "branch": 1, "edges": 41,
          "edge_labels": 23, "edge_waypoints": 24, "edge_offmid": 24, "max_depth": 5}
# plan 3.1 estimates of the operations per element TODAY (not measured) and the goal, to compare with the measurement
PLAN_NOW_PER = {"cards": 22.2, "frames": 19.0, "edges": 11.0, "labels": 11.4}
PLAN_GOAL_TOTAL = {"cards": 80, "pills": 32, "labels": 20, "icons": 42, "bands_branch": 12, "frames": 175, "edges": 230, "align": 40}

LEAF_W, LEAF_H, GAP = 100, 52, 24
PAD, TITLE = 16, 24  # = VT.Groups.PAD / TITLE_H
ORIGIN = (90, 100)  # x clears the left tool palette (it covers x 8..68 of the sheet)

CARD_STYLES = [  # (bg, border colour, bwidth, fsize, bold, dashed)  -- widths limited to the menu's 1/4 today
    ("#e3f2e1", "#2e7d32", 4, None, True, False),
    ("#e1ecf9", "#1565c0", 4, 12, False, False),
    ("#f3e5f5", "#7b1fa2", 1, None, True, True),
    ("#fff4d6", "#b26a00", 1, 12, False, False),
    ("#eeeeee", "#616161", 4, 12, True, True),
    ("#fde7e7", "#c62828", 1, None, False, False),
]
EDGE_BASE = "#455a64"
EDGE_GROUPS = ["#2e7d32", "#1565c0", "#7b1fa2", "#b26a00", "#c62828"]
EDGE_SINGLES = ["#00897b", "#6d4c41", "#ad1457", "#283593", "#9e9d24"]
FRAME_COLORS = ["#e8f5e9", "#e3f2fd", "#fff8e1", "#f3e5f5", "#eceff1", "#fce4ec"]


# ---------------------------------------------------------------- the synthetic diagram: a tree of frames / cards / labels
class T:
    def __init__(self, kind, name=None, kids=None):
        self.kind, self.name, self.kids = kind, name, kids or []
        self.id = None
        self.x = self.y = self.w = self.h = self.cw = self.ch = 0


def build_tree(scale):
    cnt = {"c": 0, "l": 0, "f": 0}

    def card(n=1):
        out = []
        for _ in range(n):
            cnt["c"] += 1
            out.append(T("card", f"Card-{cnt['c']}"))
        return out

    def label():
        cnt["l"] += 1
        return T("label", f"Label-{cnt['l']}")

    def frame(kids):
        cnt["f"] += 1
        return T("frame", f"Frame-{cnt['f']}", kids)

    if scale == "small":
        f5 = frame(card(2))
        f4 = frame([f5] + card(1))
        f3 = frame([f4])
        f2a = frame([f3, label()])
        f2b = frame(card(2))
        return frame([f2a, f2b, label()])
    # full: 1 + 3 + 6 + 9 + 10 = 29 frames, 27 cards, 7 labels (depth 5)
    f5 = lambda: frame(card(2))
    f4 = {"a1": frame([f5(), f5()]), "a2": frame([f5()]), "b1": frame([f5()]), "c1": frame([f5(), f5()]),
          "c2": frame([f5()]), "d1": frame([f5()]), "e1": frame([f5()]), "e2": frame(card(3)), "f1": frame([f5()])}
    f3a = frame([f4["a1"], f4["a2"]])
    f3b = frame([f4["b1"]] + card(1))
    f3c = frame([f4["c1"], f4["c2"]])
    f3d = frame([f4["d1"]] + card(1))
    f3e = frame([f4["e1"], f4["e2"]])
    f3f = frame([f4["f1"]] + card(1))
    f2a = frame([f3a, f3b, label()])
    f2b = frame([f3c, f3d, label()])
    f2c = frame([f3e, f3f, label()] + card(1))
    return frame([f2a, f2b, f2c, label(), label(), label(), label()])


def walk(t, depth=1):
    yield t, depth
    for k in t.kids:
        yield from walk(k, depth + 1)


def layout(t):
    """Sizes: a leaf is one cell; a frame is its children packed in a near-wide grid plus padding and the title strip."""
    if t.kind != "frame":
        t.w, t.h = LEAF_W, LEAF_H
        return
    for k in t.kids:
        layout(k)
    ks = sorted(t.kids, key=lambda k: (k.kind != "frame",))  # frames first, then leaves
    best = None
    for cols in range(1, len(ks) + 1):
        rows = [ks[i:i + cols] for i in range(0, len(ks), cols)]
        W = max(sum(k.w for k in r) + GAP * (len(r) - 1) for r in rows)
        H = sum(max(k.h for k in r) for r in rows) + GAP * (len(rows) - 1)
        score = max(W, H * 1.8)
        if best is None or score < best[0]:
            best = (score, rows, W, H)
    _, rows, t.cw, t.ch = best
    t._rows = rows
    t.w, t.h = t.cw + 2 * PAD, t.ch + 2 * PAD + TITLE


def place(t, x, y):
    t.x, t.y = x, y
    if t.kind != "frame":
        return
    cx, cy = x + PAD, y + PAD + TITLE
    for r in t._rows:
        cur = cx
        for k in r:
            place(k, cur, cy)
            cur += k.w + GAP
        cy += max(k.h for k in r) + GAP


# ---------------------------------------------------------------- page helpers (reads are free)
def node_ids(page):
    return page.evaluate("() => Object.keys(VT.app.model.doc.nodes)")


def edge_ids(page):
    return page.evaluate("() => Object.keys(VT.app.model.doc.edges)")


def counts(page):
    return page.evaluate(
        """() => { const N = VT.app.model.doc.nodes, E = VT.app.model.doc.edges, C = VT.app.model.doc.contents;
            const ids = Object.keys(N), depth = id => { let d = 0, p = N[id].parent; while (p && N[p]) { d++; p = N[p].parent; } return d; };
            const frames = ids.filter(i => N[i].type === 'group');
            return {nodes: ids.length, frames: frames.length, text: ids.filter(i => N[i].type === 'text').length,
                    max_depth: Math.max(0, ...frames.map(i => depth(i) + 1)), edges: Object.keys(E).length,
                    edge_labels: Object.keys(E).filter(e => (E[e].label || '').trim()).length}; }""")


def click_point_of_edge(page, eid):
    return page.evaluate(
        """eid => { const g = document.querySelector(`#layer-edges .edge[data-edge-id="${eid}"]`); if (!g) return null;
            const l = g.querySelector('.line'), m = l.getCTM();
            const pts = Array.from(l.points).map(p => { const q = new DOMPoint(p.x, p.y).matrixTransform(m); return {x: q.x, y: q.y}; });
            const segs = []; let total = 0;
            for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i].x - pts[i-1].x, pts[i].y - pts[i-1].y); segs.push(d); total += d; }
            for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.12, 0.88]) {
              let want = total * t, x = pts[0].x, y = pts[0].y;
              for (let i = 0; i < segs.length; i++) { if (want <= segs[i] && segs[i] > 1e-9) { x = pts[i].x + (pts[i+1].x - pts[i].x) * want / segs[i]; y = pts[i].y + (pts[i+1].y - pts[i].y) * want / segs[i]; break; } want -= segs[i]; }
              const el = document.elementFromPoint(x, y), eg = el && el.closest && el.closest('.edge');
              if (eg && eg.getAttribute('data-edge-id') === eid) return {x, y};
            }
            return null; }""", eid)


def title_point(page, gid):
    """A point on the frame's title strip that really hits that frame (lines / other frames may cover parts of it)."""
    return page.evaluate(
        """id => { const t = document.querySelector(`.group[data-node-id="${id}"] .group-title-bg`); if (!t) return null;
            const r = t.getBoundingClientRect();
            for (const f of [0.5, 0.3, 0.7, 0.15, 0.85, 0.4, 0.6, 0.9, 0.05]) for (const fy of [0.5, 0.3, 0.7]) {
              const x = r.x + r.width * f, y = r.y + r.height * fy, el = document.elementFromPoint(x, y), g = el && el.closest && el.closest('.group-grab');
              if (g && g.getAttribute('data-node-id') === id) return {x, y};
            }
            return null; }""", gid)


def empty_at(page, x, y):
    return page.evaluate(
        """([x, y]) => { const el = document.elementFromPoint(x, y);
            return !el || !el.closest || !el.closest('.node, .group-grab, .edge, .handle, [data-tb], .ctx-menu, .tool-palette'); }""", [x, y])


def handle_center(page, nid, anchor="s"):
    return page.evaluate(
        """([id, a]) => { const e = document.querySelector(`.handle[data-node-id="${id}"][data-anchor="${a}"]`); if (!e) return null;
            const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", [nid, anchor])


def new_ids(page, before, kind="nodes"):
    now = node_ids(page) if kind == "nodes" else edge_ids(page)
    return [i for i in now if i not in before]


# ---------------------------------------------------------------- the build steps (each returns facts for the report)
class Build:
    def __init__(self, page, ops):
        self.page, self.ops, self.warn, self.miss = page, ops, [], []
        self.badges_inline = False  # True: the state badges are put on the multi-selection of one look while it is styled (bar / preset modes)
        self.mixed = True  # cards get a bold first line + a small grey second line (K2 rich text)

    def commit_pending(self):
        """A box or label being typed is committed by the next click anywhere: one counted click on empty canvas."""
        if self.page.evaluate("() => VT.app.editor.isEditing()"):
            self.click_empty()

    def make_leaves(self, tree):
        o, page = self.ops, self.page
        leaves = sorted([t for t, _ in walk(tree) if t.kind != "frame"], key=lambda t: (round(t.y / 40), t.x))
        for t in leaves:
            before = node_ids(page)
            px, py = ORIGIN[0] + t.x + LEAF_W / 2, ORIGIN[1] + t.y + LEAF_H / 2
            if page.evaluate("([x, y]) => { const e = document.elementFromPoint(x, y); return !!(e && e.closest && e.closest('.fmt-bar')); }", [px, py]):
                self.commit_pending()  # the format bar of the box being typed covers the next spot: finish that box first (one counted click)
            o.dblclick(px, py)
            wait_editor(page)
            if t.kind == "card" and self.mixed:  # K2: first line bold, second line small grey, typed with the markup of the format bar (one node, mixed text)
                o.type(f"**{t.name}**")
                o.key("Shift+Enter")
                o.type("{small gray}memo{/}")
            else:
                o.type(t.name)  # committed by the next dblclick / click
            nid = [i for i in new_ids(page, before)]
            if len(nid) != 1:
                self.warn.append(f"{t.name}: expected 1 new node, got {len(nid)}")
                continue
            t.id = nid[0]
        self.commit_pending()

    def make_frames(self, tree):
        o, page = self.ops, self.page
        frames = sorted([t for t, _ in walk(tree) if t.kind == "frame"], key=lambda t: -depth_of(tree, t))
        for t in frames:
            cx, cy = ORIGIN[0] + t.x + PAD, ORIGIN[1] + t.y + PAD + TITLE
            x1, y1, x2, y2 = cx - 12, cy - 12, cx + t.cw + 12, cy + t.ch + 12
            if not empty_at(page, x1, y1):
                self.warn.append(f"{t.name}: marquee start not on empty canvas")
            before = set(node_ids(page))
            o.drag(x1, y1, x2, y2, steps=8)
            o.key("Control+g")
            gid = new_ids(page, before)
            if len(gid) != 1:
                self.warn.append(f"{t.name}: Ctrl+G made {len(gid)} groups")
                continue
            t.id = gid[0]
            tc = title_point(page, t.id) or title_center(page, t.id)
            o.dblclick(tc["x"], tc["y"])
            wait_editor(page)
            o.type(t.name)  # committed by the next marquee press
        self.commit_pending()

    def child_ids(self, t):
        return [k.id for k in t.kids]

    def point_of(self, t):
        if t.kind == "frame":
            tc = title_point(self.page, t.id) or title_center(self.page, t.id)
            return tc["x"], tc["y"]
        b = box(self.page, t.id)
        return b["cx"], b["cy"]

    def make_edges(self, tree, n_total):
        o, page = self.ops, self.page
        cards = [t for t, _ in walk(tree) if t.kind == "card" and t.id]
        frames = [t for t, _ in walk(tree) if t.kind == "frame" and t.id and t is not tree]
        anc = ancestors_map(tree)
        made, pairs, i = [], set(), 0
        n_frame_edges = int(round(n_total * 14 / 41))
        stuck = 0
        rng = random.Random(7)
        while len(made) < n_total and i < 1200:
            i += 1
            s = rng.choice(cards)
            to_frame = (len(made) % 3 == 0) and len(made) // 3 < n_frame_edges and stuck < 25
            tg = rng.choice(frames) if to_frame else rng.choice(cards)
            if tg is s or (s.id, tg.id) in pairs or tg.id in anc[s.id]:
                stuck += 1
                continue
            stuck = 0
            pairs.add((s.id, tg.id))
            b = box(page, s.id)
            page.mouse.move(b["cx"], b["cy"], steps=3)  # hover: the handles appear (aiming, free)
            h = handle_center(page, s.id, "s")
            if not h:
                self.warn.append(f"no handle on {s.name}")
                continue
            before = set(edge_ids(page))
            tx, ty = self.point_of(tg)
            o.drag(h["x"], h["y"], tx, ty, steps=10)
            e = new_ids(page, before, "edges")
            if len(e) != 1:
                self.warn.append(f"edge {s.name}->{tg.name}: made {len(e)} edges")
                continue
            made.append({"id": e[0], "src": s.id, "dst": tg.id, "dst_is_frame": tg.kind == "frame"})
            if page.evaluate("([e, t]) => VT.app.model.doc.edges[e].to.nodeId !== t", [e[0], tg.id]):
                self.warn.append(f"edge {s.name}->{tg.name}: ended on another box")
        return made

    def label_edges(self, made, n):
        o, page = self.ops, self.page
        labelled = 0
        order = [made[int(i * len(made) / max(1, len(made)))] for i in range(len(made))]
        step_ = max(1, len(made) // max(1, n))
        order = made[::step_] + [e for k, e in enumerate(made) if k % step_]  # spread first, then the rest
        for e in order:
            if labelled >= n:
                break
            p = click_point_of_edge(page, e["id"])
            if not p:
                continue  # crossed by boxes everywhere: try the next line (not an error)
            o.dblclick(p["x"], p["y"])
            wait_editor(page)
            o.type(f"L{labelled + 1}")  # committed by the next press
            labelled += 1
        if labelled < n:
            self.warn.append(f"only {labelled}/{n} line labels (no clickable line left)")
        self.commit_pending()
        return labelled

    # -- styles
    def select(self, boxes):
        """First by click, the rest by Shift+click; `boxes` are node ids."""
        o, page = self.ops, self.page
        for i, nid in enumerate(boxes):
            b = box(page, nid)
            if b is None:  # the box is not on the screen: say which one (an app finding), do not crash the whole scenario
                self.miss.append(f"box {nid} not on screen when selecting (exists in model: {page.evaluate('id => !!VT.app.model.doc.nodes[id]', nid)})")
                continue
            o.click(b["cx"], b["cy"], shift=i > 0)

    def style_cards(self, cards):
        o, page = self.ops, self.page
        for gi, st in enumerate(CARD_STYLES):
            grp = [c for i, c in enumerate(cards) if i % len(CARD_STYLES) == gi]
            if not grp:
                continue
            bg, bc, bw, fs, bold, dashed = st
            self.select([c.id for c in grp])
            b = box(page, grp[0].id)
            o.rclick(b["cx"], b["cy"]); o.menu("bg", "bg-custom"); o.pick_color(bg)
            o.rclick(b["cx"], b["cy"]); o.menu("border", "border-color", "bcolor-custom"); o.pick_color(bc)
            o.rclick(b["cx"], b["cy"]); o.menu("border", "border-width", f"bwidth-{bw}")
            if fs:
                o.rclick(b["cx"], b["cy"]); o.menu("font", "font-size", f"fsize-{fs}")
            if bold:
                o.rclick(b["cx"], b["cy"]); o.menu("font", "deco-bold")
            if dashed:
                o.rclick(b["cx"], b["cy"]); o.menu("border", "border-style", "bstyle-dashed")
        self.click_empty()

    def style_labels(self, labels):
        o, page = self.ops, self.page
        if not labels:
            return
        self.select([c.id for c in labels])
        b = box(page, labels[0].id)
        o.rclick(b["cx"], b["cy"]); o.menu("bg", "bg-transparent")
        o.rclick(b["cx"], b["cy"]); o.menu("border", "border-width", "bwidth-0")
        self.click_empty()

    def style_frames(self, frames):
        o, page = self.ops, self.page
        for i, t in enumerate(frames):
            tc = title_point(page, t.id)
            if not tc:
                self.warn.append(f"{t.name}: no free point on its title strip (covered by lines)")
                continue
            o.rclick(tc["x"], tc["y"])
            if not page.locator('.ctx-item[data-key="color"]').count():
                self.warn.append(f"{t.name}: right-click did not open the frame menu")
                page.keyboard.press("Escape")
                continue
            o.menu("color", "color-custom"); o.pick_color(FRAME_COLORS[i % len(FRAME_COLORS)])
            if i % 3 == 0:  # roughly a third of the reference frames are dashed
                tc = title_point(page, t.id) or tc
                o.rclick(tc["x"], tc["y"]); o.menu("border", "border-style", "bstyle-dashed")
        self.click_empty()

    def style_edges(self, made):
        o, page = self.ops, self.page
        if not made:
            return 0
        colors = set()
        o.key("Control+a")
        p0 = None
        for e in made:
            p0 = click_point_of_edge(page, e["id"])
            if p0:
                break
        if p0:
            o.rclick(p0["x"], p0["y"]); o.menu("ecolor", "ecolor-custom"); o.pick_color(EDGE_BASE); colors.add(EDGE_BASE)
        self.click_empty()
        pool = made[:]
        for gi, col in enumerate(EDGE_GROUPS):
            grp = pool[gi * 4: gi * 4 + 4]
            pts = [(e, click_point_of_edge(page, e["id"])) for e in grp]
            pts = [(e, p) for e, p in pts if p]
            for i, (e, p) in enumerate(pts):
                o.click(p["x"], p["y"], shift=i > 0)
            if pts:
                p = pts[0][1]
                o.rclick(p["x"], p["y"]); o.menu("ecolor", "ecolor-custom"); o.pick_color(col); colors.add(col)
                if gi == 0:
                    o.rclick(p["x"], p["y"]); o.menu("style", "style-dashed")
                if gi == 1:
                    o.rclick(p["x"], p["y"]); o.menu("width", "width-4")
            self.click_empty()
        for i, col in enumerate(EDGE_SINGLES):
            e = pool[20 + i] if 20 + i < len(pool) else None
            p = e and click_point_of_edge(page, e["id"])
            if not p:
                continue
            o.click(p["x"], p["y"])
            o.rclick(p["x"], p["y"]); o.menu("ecolor", "ecolor-custom"); o.pick_color(col); colors.add(col)
        self.click_empty()
        return len(colors)

    def verify(self, cards, labels, frames):
        """Every look must be the one asked for, whatever way it was applied (legacy / bar / preset): a lower operation count must not come from skipped work."""
        bad = []
        n = lambda i: self.page.evaluate("id => { const x = VT.app.model.doc.nodes[id]; return x ? {bg: x.bg ?? null, bc: x.bcolor ?? null, bw: x.bwidth ?? null, bs: x.bstyle ?? null, col: x.color ?? null} : null; }", i)
        c_ = lambda i: self.page.evaluate("id => { const n = VT.app.model.doc.nodes[id]; const c = n && VT.app.model.doc.contents[n.contentId]; return c ? {fs: c.fsize ?? null, bold: c.bold ?? null} : null; }", i)
        for gi, (bg, bc, bw, fs, bold, dashed) in enumerate(CARD_STYLES):
            for t in [c for i, c in enumerate(cards) if i % len(CARD_STYLES) == gi]:
                a, c = n(t.id), c_(t.id)
                if not a or not c:
                    bad.append(f"card {t.name}: no node (creation failed)")
                    continue
                got = (a["bg"], a["bc"], a["bw"], a["bs"] == "dashed", c["fs"], c["bold"] is True)
                want = (bg, bc, bw, dashed, fs, bool(bold))
                if got != want:
                    bad.append(f"card {t.name}: look {got} != {want}")
        for t in labels:
            a = n(t.id) if t.id else None
            if not a:
                bad.append(f"label {t.name}: no node (creation failed)")
                continue
            if (a["bg"], a["bw"]) != ("transparent", 0):
                bad.append(f"label {t.name}: bg/bwidth {(a['bg'], a['bw'])}")
        for i, t in enumerate(frames):
            a = n(t.id) if t.id else None
            if not a:
                bad.append(f"frame {t.name}: no node (creation failed)")
                continue
            if a["col"] != FRAME_COLORS[i % len(FRAME_COLORS)] or (a["bs"] == "dashed") != (i % 3 == 0):
                bad.append(f"frame {t.name}: tint/dash {(a['col'], a['bs'])}")
        return bad[:10]

    def style_frames_ms_legacy(self, frames):
        """Legacy menus (OS colour dialog) but the frames are multi-selected by colour, like the bar way does: isolates what the bar / colour book adds."""
        o, page = self.ops, self.page
        by_col = {}
        for i, t in enumerate(frames):
            by_col.setdefault(i % len(FRAME_COLORS), []).append(t)

        def sel_titles(ts):
            first = None
            for j, t in enumerate(ts):
                tc = title_point(page, t.id)
                if tc:
                    o.click(tc["x"], tc["y"], shift=j > 0)
                    first = first or tc
            return first
        for k, ts in sorted(by_col.items()):
            tc = sel_titles(ts)
            if tc:
                o.rclick(tc["x"], tc["y"]); o.menu("bg", "bg-custom"); o.pick_color(FRAME_COLORS[k])
            self.click_empty()
        tc = sel_titles([t for i, t in enumerate(frames) if i % 3 == 0])
        if tc:
            o.rclick(tc["x"], tc["y"]); o.menu("border", "border-style", "bstyle-dashed")
        self.click_empty()

    # -- styles, S1 way (style bar + colour book + built-in looks). The looks are IDENTICAL to the legacy way (same colours, widths, dashes, sizes);
    #    only the way of getting there changes. mode: "bar" (bar + colour book) | "preset" (also the built-in meaning looks where a card look is one)
    def bar_click(self, key):
        r = self.page.evaluate("k => { const e = document.querySelector(`#style-bar [data-key=\"${k}\"]`); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }", key)
        if r is None:
            self.miss.append(f"style bar button {key} not visible")
            return False
        self.ops.click(r[0], r[1])
        return True

    def cell_click(self, key):
        r = self.page.evaluate("k => { const e = document.querySelector(`.ctx-root .ctx-item[data-key=\"${k}\"]`); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }", key)
        if r is None:
            self.miss.append(f"menu item {key} not found")
            return False
        self.ops.click(r[0], r[1])
        return True

    def bar_color(self, btn, prefix, hexcolor):
        """bar button -> the colour from the book if it is there (recent / sheet / standard), else その他の色… + the OS dialog (2)."""
        if not self.bar_click(btn):
            return
        key = self.page.evaluate("h => { const e = Array.from(document.querySelectorAll('.ctx-root .ctx-item')).find(x => (x.dataset.color || '').toLowerCase() === h); return e ? e.dataset.key : null; }", hexcolor.lower())
        if key:
            self.cell_click(key)
        else:
            self.cell_click(f"{prefix}-custom")
            self.ops.pick_color(hexcolor)

    PRESET_OF = {0: "std-done", 1: "std-wip", 2: "std-other", 4: "std-plan", 5: "std-warn"}  # card look index -> the built-in look with the same colours
    PRESET_DASHED = {"std-plan"}

    def style_cards_new(self, cards, mode):
        o, page = self.ops, self.page
        for gi, st in enumerate(CARD_STYLES):
            grp = [c for i, c in enumerate(cards) if i % len(CARD_STYLES) == gi]
            if not grp:
                continue
            bg, bc, bw, fs, bold, dashed = st
            self.select([c.id for c in grp])
            b = box(page, grp[0].id)
            pid = self.PRESET_OF.get(gi) if mode == "preset" else None
            if pid:
                self.bar_click("sb-style")
                self.cell_click(f"preset-{pid}")
            else:
                self.bar_color("sb-bg", "sbbg", bg)
                self.bar_color("sb-line", "sbline", bc)
            self.bar_click("sb-width")
            self.cell_click(f"sbw-{bw}")
            if fs:
                o.rclick(b["cx"], b["cy"]); o.menu("font", "font-size", f"fsize-{fs}")
            if bold:
                o.rclick(b["cx"], b["cy"]); o.menu("font", "deco-bold")
            if dashed and pid not in self.PRESET_DASHED:
                self.bar_click("sb-dashed")
            self.badge_selected(b, gi)
        self.click_empty()

    def style_labels_new(self, labels):
        if not labels:
            return
        self.select([c.id for c in labels])
        self.bar_click("sb-bg"); self.cell_click("sbbg-transparent")
        self.bar_click("sb-width"); self.cell_click("sbw-0")
        self.badge_selected(box(self.page, labels[0].id), 2)
        self.click_empty()

    def style_frames_new(self, frames):
        o, page = self.ops, self.page
        by_col = {}
        for i, t in enumerate(frames):
            by_col.setdefault(i % len(FRAME_COLORS), []).append(t)
        for k, ts in sorted(by_col.items()):  # one multi-selection per colour: select the frames by their titles, then ONE colour
            for j, t in enumerate(ts):
                tc = title_point(page, t.id)
                if not tc:
                    self.warn.append(f"{t.name}: no free point on its title strip (covered by lines)")
                    continue
                o.click(tc["x"], tc["y"], shift=j > 0)
            self.bar_color("sb-bg", "sbbg", FRAME_COLORS[k])
            self.click_empty()
        dashed = [t for i, t in enumerate(frames) if i % 3 == 0]  # roughly a third of the reference frames are dashed
        for j, t in enumerate(dashed):
            tc = title_point(page, t.id)
            if tc:
                o.click(tc["x"], tc["y"], shift=j > 0)
        self.bar_click("sb-dashed")
        self.click_empty()

    def style_edges_new(self, made):
        o, page = self.ops, self.page
        if not made:
            return 0
        colors = set()
        o.key("Control+a")  # nodes + lines: the line menu (right-click on a line) changes the lines only, the bar would change the boxes too
        p0 = None
        for e in made:
            p0 = click_point_of_edge(page, e["id"])
            if p0:
                break
        if p0:
            o.rclick(p0["x"], p0["y"]); o.menu("ecolor", "ecolor-custom"); o.pick_color(EDGE_BASE); colors.add(EDGE_BASE)
        self.click_empty()
        pool = made[:]
        for gi, col in enumerate(EDGE_GROUPS):
            grp = pool[gi * 4: gi * 4 + 4]
            pts = [(e, click_point_of_edge(page, e["id"])) for e in grp]
            pts = [(e, p) for e, p in pts if p]
            for i, (e, p) in enumerate(pts):
                o.click(p["x"], p["y"], shift=i > 0)
            if pts:
                self.bar_color("sb-line", "sbline", col); colors.add(col)
                if gi == 0:
                    self.bar_click("sb-dashed")
                if gi == 1:
                    self.bar_click("sb-width"); self.cell_click("sbw-4")
            self.click_empty()
        for i, col in enumerate(EDGE_SINGLES):
            e = pool[20 + i] if 20 + i < len(pool) else None
            p = e and click_point_of_edge(page, e["id"])
            if not p:
                continue
            o.click(p["x"], p["y"])
            self.bar_color("sb-line", "sbline", col); colors.add(col)
        self.click_empty()
        return len(colors)

    # ------------------------------------------------ M1 additions: orthogonal lines, off-middle ends, waypoints, parts, icons, badges, frames
    def free_spot(self):
        for (x, y) in self.empty_spots:
            if empty_at(self.page, x, y):
                return x, y
        return self.empty_spots[0]

    def set_new_lines_orthogonal(self):
        """Sheet setting (right-click the sheet -> 表示 -> 新しい線は最初から直交にする): every line drawn afterwards starts orthogonal."""
        x, y = self.free_spot()
        self.ops.rclick(x, y)
        self.ops.menu("view", "neworth")
        if self.page.evaluate("() => VT.app.newEdgeRoute && VT.app.newEdgeRoute()") != "ortho":
            self.miss.append("the 'new lines start orthogonal' setting did not switch on")

    def _end_handle(self, eid, end):
        return self.page.evaluate(
            """([id, end]) => { const e = document.querySelector(`.edge-end[data-edge-id="${id}"][data-end="${end}"]`); if (!e) return null;
                const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", [eid, end])

    def _longest_segment_handle(self, eid):
        return self.page.evaluate(
            """id => { const e = VT.app.model.doc.edges[id], p = e && VT.Geo.edgePoints(VT.app.model, e); if (!p || !p.ortho) return null;
                let best = null;
                for (const sg of VT.Route.segments(p.chain)) {
                  if (sg.len * VT.app.camera.k < 24) continue;
                  const el = document.querySelector(`.edge-seg[data-edge-id="${id}"][data-seg="${sg.i}"]`); if (!el) continue;
                  if (!best || sg.len > best.len) { const r = el.getBoundingClientRect(); best = {len: sg.len, horiz: sg.horiz, x: r.x + r.width / 2, y: r.y + r.height / 2}; }
                }
                return best; }""", eid)

    def tweak_routes(self, made, n):
        """For n card->card lines: select the line (1), drag its 'to' end handle to a point on the side of the target box that is NOT
        the middle (1), drag its longest segment handle sideways = a hand-bent route with waypoints (1)."""
        o, page = self.ops, self.page
        off = wp = tried = 0
        for e in made:  # a line into a frame's title can be bent too; only card ends are dropped off the middle
            if wp >= n and off >= n:
                break
            p = click_point_of_edge(page, e["id"])
            if not p:
                continue
            tried += 1
            o.click(p["x"], p["y"])
            if off < n:
                end, on, other = ("from", e["src"], e["dst"]) if e["dst_is_frame"] else ("to", e["dst"], e["src"])
                d_, s_ = box(page, on), box(page, other)  # d_ = the box whose side the end is dropped on, s_ = the box at the other end of the line
                h = self._end_handle(e["id"], end)
                if s_ and d_ and h:
                    dx, dy = s_["cx"] - d_["cx"], s_["cy"] - d_["cy"]
                    if abs(dx) / d_["w"] > abs(dy) / d_["h"]:
                        tx, ty = (d_["x"] + d_["w"] - 3, d_["y"] + d_["h"] * 0.15) if dx > 0 else (d_["x"] + 3, d_["y"] + d_["h"] * 0.15)
                    else:
                        tx, ty = (d_["x"] + d_["w"] * 0.15, d_["y"] + d_["h"] - 3) if dy > 0 else (d_["x"] + d_["w"] * 0.15, d_["y"] + 3)
                    o.drag(h["x"], h["y"], tx, ty, steps=8)
                    got = page.evaluate("([id, end]) => { const t = VT.app.model.doc.edges[id][end]; return [t.anchor, t.t == null ? null : t.t]; }", [e["id"], end])
                    if got[0] in ("n", "e", "s", "w") and got[1] is not None and abs(got[1] - 0.5) > 0.05:
                        off += 1
                    else:
                        self.warn.append(f"line end drop did not land off the middle: {end} {got} (handle {h}, dropped at {(round(tx), round(ty))}, box {d_})")
            if wp < n:
                sg = self._longest_segment_handle(e["id"])
                if sg:
                    o.drag(sg["x"], sg["y"], sg["x"] + (0 if sg["horiz"] else 28), sg["y"] + (28 if sg["horiz"] else 0), steps=8)
                    if page.evaluate("id => Array.isArray(VT.app.model.doc.edges[id].waypoints)", e["id"]):
                        wp += 1
                    else:
                        self.warn.append("segment drag stored no waypoints")
        self.click_empty()
        if wp < n or off < n:
            self.warn.append(f"hand-routed lines: waypoints {wp}/{n}, off-middle ends {off}/{n} (tried {tried})")
        return off, wp

    def make_icons(self, n, x0, y0):
        """Toolbar アイコン… -> drag n icons out of the palette onto the sheet (3 rows), then close the palette."""
        o, page = self.ops, self.page
        bb = page.evaluate("() => { const r = document.getElementById('btn-icons').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }")
        o.click(bb[0], bb[1])
        page.wait_for_function("document.querySelectorAll('#icon-panel .ip-item').length > 20")
        avail = page.evaluate("Array.from(document.querySelectorAll('#icon-panel .ip-item')).map(i => i.dataset.icon)")
        stepk = max(1, len(avail) // n)
        made = 0
        for i in range(n):
            x, y = x0 + (i % 7) * 105, y0 + (i // 7) * 100
            src = page.locator(f'#icon-panel .ip-item[data-icon="{avail[(i * stepk) % len(avail)]}"]')
            src.scroll_into_view_if_needed()
            o._c("drag")
            src.drag_to(page.locator("#canvas"), target_position={"x": x, "y": y})
            try:
                page.wait_for_function("k => Object.values(VT.app.model.doc.nodes).filter(x => x.type === 'icon').length >= k", arg=i + 1, timeout=4000)
                made += 1
            except Exception:  # noqa: BLE001
                self.warn.append(f"icon {i + 1}: nothing was placed")
        cl = page.evaluate("() => { const r = document.querySelector('#icon-panel .ip-close').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }")
        o.click(cl[0], cl[1])
        return made

    def node_point(self, nid):
        """A point on the node that really hits the node (a line crossing the box would hit the line instead)."""
        b = box(self.page, nid)
        if not b:
            return None
        return self.page.evaluate(
            """([id, b]) => { for (const [fx, fy] of [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8], [0.15, 0.25], [0.85, 0.75]]) {
                const x = b.x + b.w * fx, y = b.y + b.h * fy, el = document.elementFromPoint(x, y), nd = el && el.closest && el.closest('.node');
                if (nd && nd.getAttribute('data-node-id') === id) return {x, y}; } return null; }""", [nid, b])

    def badge_selected(self, b, k):
        """The selected boxes (a group of one look = one state) get the same state badge in one go: right-click one of them -> バッジを付ける（N 個）-> state."""
        if self.badges_inline and b:
            with self.ops.section("badges (pills)"):
                self.ops.rclick(b["cx"], b["cy"])
                self.ops.menu("badge", f"badge-preset-{k % 5}")

    def make_badges(self, targets, n):
        """Right-click a box -> バッジを付ける -> a state preset (pill at the corner, moves with the box): 3 operations each."""
        o, page = self.ops, self.page
        done = 0
        for t in targets:
            if done >= n:
                break
            pt = self.node_point(t.id)
            if not pt:
                self.warn.append(f"{t.name}: no free point to right-click (covered by lines)")
                continue
            o.rclick(pt["x"], pt["y"])
            o.menu("badge", f"badge-preset-{done % 5}")
            done += 1
        return done

    def make_parts(self, x0, y0, n_bands=3):
        """Canvas menu -> シェブロン帯を作る (+ its text), 分岐点を作る."""
        o, page = self.ops, self.page
        for i in range(n_bands):
            o.rclick(x0 + i * 260, y0)
            o.menu("create-chevron")
            wait_editor(page)
            o.type(f"Step-{i + 1}")
        o.rclick(x0 + 3 * 260 + 80, y0)  # commits the last text; the menu of the empty sheet
        o.menu("create-junction")
        self.click_empty()

    def make_manual_frames(self, rects):
        """G1: 枠を描く… (canvas menu, then drag the rectangle): an EMPTY frame of the drawn size."""
        o, page = self.ops, self.page
        made = 0
        for (x1, y1, x2, y2) in rects:
            before = set(node_ids(page))
            o.rclick(x1 - 10, y1 - 10)
            o.menu("frame-draw")
            o.drag(x1, y1, x2, y2, steps=8)
            if len(new_ids(page, before)) == 1:
                made += 1
            else:
                self.warn.append("枠を描く: no frame appeared")
        return made

    def style_frames_g1(self, frames):
        """G1: opaque fill + title centred on the given frames (right-click the title -> 塗りの濃さ / 題の位置): 3 operations each."""
        o, page = self.ops, self.page
        n = 0
        for t in frames:
            for key, sub in (("fill", "fillop-100"), ("tpos", "tpos-center")):
                tc = title_point(page, t.id)
                if not tc:
                    self.warn.append(f"{t.name}: no free point on its title strip for the G1 look")
                    break
                o.rclick(tc["x"], tc["y"])
                o.menu(key, sub)
            else:
                n += 1
        self.click_empty()
        return n

    def click_empty(self):
        o = self.ops
        for (x, y) in self.empty_spots:
            if empty_at(self.page, x, y):
                o.click(x, y)
                return
        o.click(*self.empty_spots[0])


def ancestors_map(tree):
    out = {}

    def rec(t, chain):
        if t.id:
            out[t.id] = list(chain)
        for k in t.kids:
            rec(k, chain + ([t.id] if t.id else []))
    rec(tree, [])
    return out


def depth_of(tree, t):
    for x, d in walk(tree):
        if x is t:
            return d
    return 0


# ---------------------------------------------------------------- probes: has a slice landed? (reads / throw-away tries on a scratch sheet)
def menu_labels(page, x, y):
    """Every label reachable in the right-click menu at (x, y) (submenus opened by hover). Closes the menu."""
    page.mouse.click(x, y, button="right")
    page.wait_for_selector(".ctx-menu", state="visible", timeout=4000)
    items = page.locator(".ctx-root > .ctx-menu > .ctx-item")
    for i in range(items.count()):
        try:
            items.nth(i).hover(timeout=500)
        except Exception:
            pass
    labels = page.evaluate("() => Array.from(document.querySelectorAll('.ctx-label')).map(e => e.textContent)")
    page.keyboard.press("Escape")
    time.sleep(0.05)
    return labels


def run_probes(page):
    """Returns {probe: (positive, detail)}. Works on the scratch sheet only."""
    P = {}
    page.mouse.dblclick(300, 300); wait_editor(page); page.keyboard.type("P1"); page.keyboard.press("Enter")
    page.mouse.dblclick(520, 300); wait_editor(page); page.keyboard.type("P2"); page.keyboard.press("Enter")
    ids = node_ids(page)
    a = box(page, ids[0]); b = box(page, ids[1])
    page.mouse.move(a["cx"], a["cy"], steps=3)
    h = handle_center(page, ids[0], "e")
    page.mouse.move(h["x"], h["y"], steps=2); page.mouse.down(); page.mouse.move(b["cx"], b["cy"], steps=10); page.mouse.up()
    page.mouse.click(900, 600)
    # menus
    cl = menu_labels(page, 900, 600)
    P["K1"] = (bool(re.search(r"ピル|シェブロン|帯|分岐|図形|部品", " ".join(cl))), "canvas menu: " + ", ".join(cl[:8]))
    a = box(page, ids[0])
    bl = menu_labels(page, a["cx"], a["cy"])
    P["K2"] = (bool(re.search(r"バッジ|リッチ", " ".join(bl))), "box menu has バッジ/リッチ")
    P["S1"] = (bool(re.search(r"プリセット|書式", " ".join(bl))), "box menu has プリセット/書式")
    page.mouse.click(900, 600)
    ep = click_point_of_edge(page, edge_ids(page)[0])
    el = menu_labels(page, ep["x"], ep["y"]) if ep else []
    P["E1"] = (bool(re.search(r"直交|経路|ルート|中継", " ".join(el))) or page.evaluate("() => !!(VT.Route || (VT.EdgeKinds && VT.EdgeKinds.route))"), "edge menu: " + ", ".join(el[:8]))
    page.mouse.click(900, 600)
    # I1: an SVG dropped in becomes an image node (not a file node)
    n0 = len(node_ids(page))
    page.evaluate("""() => VT.Attach.addFiles([new File(['<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#369"/></svg>'], 'a.svg', {type: 'image/svg+xml'})], {x: 700, y: 450})""")
    t_end, kind = time.time() + 4, None
    while time.time() < t_end:
        new = new_ids(page, ids)
        if len(node_ids(page)) > n0:
            kind = page.evaluate("id => VT.app.model.doc.nodes[id].type", new[-1] if new else ids[0])
            break
        time.sleep(0.1)
    shown = False
    if kind == "file":  # an attached SVG is a file node with a thumbnail of the original (right-click 'アイコンにする' makes it an icon)
        try:
            page.wait_for_selector('.att-face[data-thumb="ok"]', timeout=4000)
            shown = True
        except Exception:
            shown = False
    P["I1"] = (kind in ("image", "icon") or (kind == "file" and shown), f"an .svg dropped becomes node type {kind}" + (" with its thumbnail" if shown else ""))
    # G1: a frame can be widened by its corner (manual size)
    ids2 = node_ids(page)
    page.mouse.click(a["cx"], a["cy"])
    page.keyboard.press("Control+g")
    gid = [i for i in node_ids(page) if i not in ids2]
    if gid:
        g0 = box(page, gid[0])
        page.mouse.move(g0["x"] + g0["w"] - 1, g0["y"] + g0["h"] - 1, steps=3)
        page.mouse.down(); page.mouse.move(g0["x"] + g0["w"] + 119, g0["y"] + g0["h"] + 79, steps=8); page.mouse.up()
        g1 = box(page, gid[0])
        P["G1"] = (g1 is not None and g1["w"] > g0["w"] + 60, f"dragging a frame's corner: w {g0['w']:.0f} -> {g1['w']:.0f}" if g1 else "frame gone")
        tt = title_center(page, gid[0])
        gl = menu_labels(page, tt["x"], tt["y"])
        P["G1"] = (P["G1"][0] or bool(re.search(r"枠のサイズを固定|題の位置|塗りの濃さ|内容に合わせる", " ".join(gl))), P["G1"][1] + "; group menu: " + ", ".join(gl[:12]))
    else:
        P["G1"] = (False, "could not make a frame")
    # C1 / Kb1: copy-paste and Tab-to-child
    n1 = len(node_ids(page))
    page.mouse.click(a["cx"], a["cy"]); page.keyboard.press("Control+c"); page.mouse.move(800, 700); page.keyboard.press("Control+v")
    time.sleep(0.3)
    P["C1"] = (len(node_ids(page)) > n1, "Ctrl+C / Ctrl+V on a box adds a node")
    page.mouse.click(1250, 800)
    page.mouse.dblclick(1100, 700); wait_editor(page); page.keyboard.type("Dup"); page.keyboard.press("Enter")
    page.mouse.click(1250, 800)
    dup = [i for i in node_ids(page) if page.evaluate("id => VT.app.model.textOf(id)", i) == "Dup"]
    n1d = len(node_ids(page))
    if dup:
        db = box(page, dup[0]); page.mouse.click(db["cx"], db["cy"]); page.keyboard.press("Control+Shift+Enter")
    time.sleep(0.3)
    P["C1d"] = (len(node_ids(page)) > n1d, "Ctrl+Shift+Enter on a selected box adds a node (duplicate)")
    n2 = len(node_ids(page))
    page.mouse.click(a["cx"], a["cy"]); page.keyboard.press("Tab")
    time.sleep(0.2)
    P["Kb1"] = (len(node_ids(page)) > n2, "Tab on a selected box adds a node")
    page.keyboard.press("Escape")
    return P


# ---------------------------------------------------------------- real mode (local reference only)
def real_mode(svg_path):
    """Numbers and coordinates only. The replay driver is not implemented yet (未実装)."""
    import drawio_stats as D
    root = D.load_graph(svg_path)
    st = D.analyse(root)
    cells = root.find("root").findall("mxCell")
    V = [c for c in cells if c.get("vertex") == "1"]
    geo = [D.box(c) for c in V]
    xs = [g[0] for g in geo] + [g[2] for g in geo]
    ys = [g[1] for g in geo] + [g[3] for g in geo]
    info = {"vertices": st["vertices"], "edges": st["edges"], "frames": st["frames_with_real_children"], "max_depth": st["max_frame_nesting_depth"],
            "extent_px": [round(max(xs) - min(xs)), round(max(ys) - min(ys))], "replay": "未実装 (driver for --ref-svg replay is not written yet)"}
    return info


# ---------------------------------------------------------------- report
def verdict(ok, built, target, slice_, probes):
    if ok:
        return "OK", ""
    pos = probes.get(slice_, (False, ""))[0] if slice_ in probes else False
    return ("要ドライバ" if pos else "未実装"), slice_


def run(args):
    tmp = tempfile.mkdtemp(prefix="vthink-m1-")
    host = Host(tmp).start()
    tree = build_tree(args.scale)
    layout(tree)
    place(tree, 0, 0)
    W, H = int(tree.w + ORIGIN[0] * 2), int(tree.h + ORIGIN[1] + 280 + 420)  # the help text covers the bottom ~230 px; +420: the strip under the tree (icons, bands, branch, drawn frames)
    STRIP_Y = int(ORIGIN[1] + tree.h + 40)
    view = {"width": max(1600, W), "height": max(1000, H)}
    print(f"  scale={args.scale}: layout {tree.w:.0f}x{tree.h:.0f}, viewport {view['width']}x{view['height']}", flush=True)
    report = {"scale": args.scale}
    t0 = time.time()
    with sync_playwright() as pw:
        browser = None
        try:
            browser = pw.chromium.launch()
            ca = browser.new_context(viewport=view)
            cb = browser.new_context(viewport=view)
            cp = browser.new_context(viewport={"width": 1400, "height": 900}, permissions=["clipboard-read", "clipboard-write"])
            pa, pb, pp = ca.new_page(), cb.new_page(), cp.new_page()
            for p, n in ((pa, "Alice"), (pb, "Bob"), (pp, "Prober")):
                watch_errors(p, n)
            join(pp, host.sheet_url("probe"), "Prober")
            step("probes on a scratch sheet: which slices have landed?")
            probes = run_probes(pp)
            for k, (pos, why) in probes.items():
                print(f"  probe {k}: {'POSITIVE' if pos else 'not yet'}  ({why})", flush=True)
            cp.close()

            join(pa, host.sheet_url("milestone"), "Alice")
            join(pb, host.sheet_url("milestone"), "Bob")
            ops = Ops(pa)
            B = Build(pa, ops)
            B.empty_spots = [(view["width"] - 30, 120), (view["width"] - 30, 400), (12, 700)]
            cards = [t for t, _ in walk(tree) if t.kind == "card"]
            labels = [t for t, _ in walk(tree) if t.kind == "label"]
            frames = [t for t, _ in walk(tree) if t.kind == "frame"]
            nA = {"cards": len(cards), "labels": len(labels), "frames": len(frames)}
            n_edges = TARGET["edges"] if args.scale == "full" else 8
            n_elabels = TARGET["edge_labels"] if args.scale == "full" else 4

            step(f"cards ({len(cards)}) and text labels ({len(labels)}): double-click + type")
            with ops.section("cards+labels (create)"):
                B.make_leaves(tree)
            step(f"frames ({len(frames)}): marquee + Ctrl+G + title, innermost first")
            with ops.section("frames (group+title)"):
                B.make_frames(tree)
            step("sheet setting: new lines start orthogonal (right-click the sheet -> 表示)")
            with ops.section("lines setting"):
                B.set_new_lines_orthogonal()
            step(f"lines ({n_edges}): drag from the box handle, 14/41 end on a frame's title")
            with ops.section("edges (draw)"):
                made = B.make_edges(tree, n_edges)
            step(f"line labels ({n_elabels})")
            with ops.section("edge labels"):
                n_lab = B.label_edges(made, n_elabels)
            B.badges_inline = args.style in ("bar", "preset")
            step("card styles (6 looks, applied to multi-selections; state badges on the same selection)")
            with ops.section("cards style"):
                B.style_cards(cards) if args.style in ("legacy", "legacy-ms") else B.style_cards_new(cards, args.style)
            step("label styles (transparent, no border)")
            with ops.section("labels style"):
                B.style_labels(labels) if args.style in ("legacy", "legacy-ms") else B.style_labels_new(labels)
            step("frame colours / dashes")
            with ops.section("frames style"):
                B.style_frames(frames) if args.style == "legacy" else B.style_frames_ms_legacy(frames) if args.style == "legacy-ms" else B.style_frames_new(frames)
            step("line colours / dashes / widths")
            with ops.section("edges style"):
                n_ecol = B.style_edges(made) if args.style in ("legacy", "legacy-ms") else B.style_edges_new(made)
            B.click_empty()
            n_tweak = 24 if args.scale == "full" else 3
            step(f"hand-routed lines ({n_tweak}): end dropped off the middle of the side + a segment dragged sideways (waypoints)")
            with ops.section("lines hand-routed"):
                B.tweak_routes(made, n_tweak)
            n_icons = TARGET["icons"] if args.scale == "full" else 3
            step(f"icons ({n_icons}): palette -> drag onto the sheet")
            with ops.section("icons"):
                B.make_icons(n_icons, ORIGIN[0] + 40, STRIP_Y + 40)
            n_pills = TARGET["pills"] if args.scale == "full" else 4
            step(f"badges ({n_pills}): right-click a box -> バッジを付ける -> state")
            with ops.section("badges (pills)"):
                if not B.badges_inline:
                    B.make_badges(cards + labels, n_pills)
            step("chevron bands (3) and a branch point")
            with ops.section("bands + branch"):
                B.make_parts(ORIGIN[0] + 60, STRIP_Y + 340)
            step("G1: two empty frames drawn by hand; opaque fill + centred title on a frame")
            with ops.section("frames manual"):
                B.make_manual_frames([(ORIGIN[0] + 860, STRIP_Y + 30, ORIGIN[0] + 1110, STRIP_Y + 200), (ORIGIN[0] + 1170, STRIP_Y + 30, ORIGIN[0] + 1420, STRIP_Y + 200)])
                B.style_frames_g1([t for t in frames[1:2]])  # ends with the click on the empty sheet
            time.sleep(0.5)

            step("checks: counts, Bob, reload, page errors")
            cA = counts(pa)
            wait = time.time() + 6
            while time.time() < wait and counts(pb) != cA:
                time.sleep(0.2)
            cB = counts(pb)
            reload(pa)
            cR = counts(pa)
            F = pa.evaluate(
                r"""() => { const N = VT.app.model.doc.nodes, C = VT.app.model.doc.contents, E = VT.app.model.doc.edges, ids = Object.keys(N), eids = Object.keys(E);
                    const nodeOf = t => ids.filter(i => N[i].type === t).length;
                    const aligned = pts => pts.every((p, i) => i === 0 || Math.abs(p.x - pts[i - 1].x) < 0.01 || Math.abs(p.y - pts[i - 1].y) < 0.01);
                    return {icons: nodeOf('icon'), chevrons: nodeOf('chevron'), junctions: nodeOf('junction'),
                      badges: ids.filter(i => { const c = C[N[i].contentId]; return c && c.badge; }).length,
                      mixed: ids.filter(i => { const c = C[N[i].contentId]; return c && /\*\*[^\n]+\*\*\n\{small gray\}/.test(c.text || ''); }).length,
                      ortho: eids.filter(e => E[e].route === 'ortho').length,
                      aligned: eids.filter(e => E[e].route === 'ortho' && aligned(VT.Geo.edgePoints(VT.app.model, E[e]).pts)).length,
                      waypoints: eids.filter(e => Array.isArray(E[e].waypoints)).length,
                      offmid: eids.filter(e => ['from', 'to'].some(k => E[e][k].t != null && Math.abs(E[e][k].t - 0.5) > 0.05 && 'nesw'.includes(E[e][k].anchor))).length,
                      manual_frames: ids.filter(i => N[i].type === 'group' && N[i].fixed === true).length,
                      opaque: ids.filter(i => N[i].type === 'group' && N[i].fillop === 1).length,
                      centred: ids.filter(i => N[i].type === 'group' && N[i].tpos === 'center').length}; }""")
            print(f"  facts {F}", flush=True)
            pa.screenshot(path=str(OUT / "milestone_aidd_full.png"))
            print("  screenshot:", OUT / "milestone_aidd_full.png", flush=True)
            print(f"  counts Alice {cA}", flush=True)
            hard = []
            if cA["frames"] != len(frames) + 2:  # + the 2 empty frames drawn by hand (G1)
                hard.append(f"frames {cA['frames']} != {len(frames)} + 2 drawn")
            if cA["text"] != len(cards) + len(labels):
                hard.append(f"boxes {cA['text']} != {len(cards) + len(labels)}")
            if args.scale == "full" and cA["max_depth"] < TARGET["max_depth"]:
                hard.append(f"nesting {cA['max_depth']} < 5")
            if cA["edges"] != n_edges:
                hard.append(f"edges {cA['edges']} != {n_edges}")
            if cA["edge_labels"] < n_lab:
                hard.append(f"edge labels {cA['edge_labels']} < {n_lab}")
            if cB != cA:
                hard.append(f"Bob differs {cB} vs {cA}")
            if cR != cA:
                hard.append(f"after reload differs {cR} vs {cA}")
            if F["ortho"] != n_edges:
                hard.append(f"orthogonal lines {F['ortho']} != {n_edges}")
            hard += B.miss  # a menu item / bar button the driver could not find must not silently lower the count
            hard += B.verify(cards, labels, frames)
            if errors:
                hard.append(f"page errors: {errors[:3]}")

            # ---------------- requirement rows
            opsum = ops.summary()
            rows = []

            def row(name, target, built, slice_, ok, note=""):
                v, s = verdict(ok, built, target, slice_, probes)
                rows.append({"element": name, "target": target, "built": built, "status": v, "waits_for": s, "note": note})

            row("frames, nested 5 deep (auto-fit, tint)", TARGET["frames"], cA["frames"] - 2, "G1", cA["frames"] == len(frames) + 2 and (args.scale != "full" or cA["max_depth"] >= 5))
            rows[-1]["note"] = "built with Ctrl+G; sizes are auto (not manual)"
            row("frame manual size / empty frame survives / opaque fill / title look", 2, F["manual_frames"], "G1", F["manual_frames"] >= 2 and F["opaque"] >= 1 and F["centred"] >= 1,
                f"drawn empty frames {F['manual_frames']}, opaque fill {F['opaque']}, centred title {F['centred']}")
            row("cards (fill, border, width 1/4, size 12/14, bold, dashed)", TARGET["cards"], nA["cards"], "S1", cA["text"] >= nA["cards"], "widths 1.5/2/2.5 and sizes 9-13 need S1")
            row("text labels (transparent, no border)", TARGET["labels"], nA["labels"], "K1", cA["text"] >= nA["cards"] + nA["labels"])
            row("icon nodes (SVG image + caption below)", TARGET["icons"], F["icons"], "I1", F["icons"] >= n_icons)
            row("pill badges (corner / inline, move with parent)", TARGET["pills"], F["badges"], "K2", F["badges"] >= n_pills)
            row("mixed text in one node (bold + small grey line)", 58, F["mixed"], "K2", F["mixed"] >= nA["cards"], "the 27 cards; the reference has 58 such nodes (cards + icon captions)")
            row("chevron bands", TARGET["bands"], F["chevrons"], "K1", F["chevrons"] >= 3)
            row("branch point", TARGET["branch"], F["junctions"], "K1", F["junctions"] >= 1)
            row("lines (straight)", TARGET["edges"], cA["edges"], "E1", cA["edges"] == n_edges)
            row("lines orthogonal", TARGET["edges"], F["aligned"], "E1", F["aligned"] >= n_edges, "every line is a polyline of horizontal / vertical segments only (setting 'new lines start orthogonal': 3 operations for all)")
            row("line waypoints", TARGET["edge_waypoints"], F["waypoints"], "E1", F["waypoints"] >= n_tweak)
            row("line ends off the side midpoint", TARGET["edge_offmid"], F["offmid"], "E1", F["offmid"] >= n_tweak)
            row("line labels (midpoint, 14px)", TARGET["edge_labels"], cA["edge_labels"], "E1", cA["edge_labels"] >= n_elabels, "position 0-1 and size 11 need E1")
            row("line colours (hex), dashed, width 1/2/4/6", 11, n_ecol, "S1", n_ecol >= (10 if args.scale == "full" else 3), "widths 1.5/2 and arbitrary dash patterns need S1")
            row("[ops saver] copy/paste of nodes (Ctrl+C / Ctrl+V)", None, 1 if probes["C1"][0] else 0, "C1", probes["C1"][0])
            row("[ops saver] duplicate (Ctrl+Shift+Enter, right-click 複製)", None, 1 if probes["C1d"][0] else 0, "C1", probes["C1d"][0])
            row("[ops saver] style presets / format copy / colour book / style bar", None, 1 if probes["S1"][0] else 0, "S1", probes["S1"][0] and args.style != "legacy")
            row("[ops saver] Tab = child node", None, 0, "Kb1", False)
            for r in rows[-4:]:
                r["info_only"] = True

            ok_rows = [r for r in rows if r["status"] == "OK" and not r.get("info_only")]
            red_rows = [r for r in rows if r["status"] != "OK" and not r.get("info_only")]
            by = opsum["by_category"]
            total = opsum["total"]

            def cat(prefix):
                return sum(v for k, v in by.items() if k.startswith(prefix))
            plan_extra = 0  # every element type of the reference now has a driver (badges / icons / bands / branch / orthogonal / waypoints are measured, not estimated)
            appearance = sum(by.get(k, 0) for k in ("cards style", "labels style", "frames style", "edges style"))
            report.update({"facts": F, "style_mode": args.style, "appearance_ops": appearance, "counts": cA, "rows": rows, "ops": opsum, "budget": args.budget, "probes": {k: v[0] for k, v in probes.items()},
                           "hard_failures": hard, "elapsed_s": round(time.time() - t0)})
            # ---------------- print
            print("\n=== MILESTONE M1 REPORT ===")
            print(f"{'element':<62}{'target':>7}{'built':>7}  status")
            for r in rows:
                print(f"{r['element']:<62}{str(r['target']):>7}{r['built']:>7}  {r['status']}{(' [' + r['waits_for'] + ']') if r['waits_for'] else ''}{('  ' + r['note']) if r['note'] else ''}")
            print("\noperations by category (measured, real mouse/keyboard):")
            for k, v in sorted(by.items(), key=lambda kv: -kv[1]):
                print(f"  {k:<28}{v:>6}")
            print(f"  {'TOTAL':<28}{total:>6}   (budget {args.budget}; by kind {opsum['by_kind']})")
            n_c, n_f, n_e, n_l = nA["cards"], nA["frames"], n_edges, nA["labels"]
            print("\nplan estimate vs measured, operations per element (plan section 3.1 'today' column):")
            print(f"  card  : plan {PLAN_NOW_PER['cards']:.1f} (single) .. measured {cat('cards')/max(1, n_c):.1f} per card (incl. create 2 + multi-select)")
            print(f"  label : plan {PLAN_NOW_PER['labels']:.1f}  measured {(by.get('labels style', 0))/max(1, n_l) + 2:.1f} per label (create + share of style)")
            print(f"  frame : plan {PLAN_NOW_PER['frames']:.1f}  measured {cat('frames')/max(1, n_f):.1f} per frame (marquee, Ctrl+G, title, colour, dash)")
            print(f"  line  : plan {PLAN_NOW_PER['edges']:.1f}  measured {(cat('edges') + by.get('edge labels', 0))/max(1, n_e):.1f} per line (draw + label + style share)")
            print(f"\nbudget: measured {total} of {args.budget} ({'within' if total <= args.budget else 'OVER'} budget); every element type is measured (no estimate added)")
            print(f"\nprobes (slice landed?): " + ", ".join(f"{k}={'YES' if v[0] else 'no'}" for k, v in probes.items()))
            if args.ref_svg:
                info = real_mode(args.ref_svg)
                report["real_mode"] = info
                print("\nREAL MODE (numbers only):", json.dumps(info, ensure_ascii=False))
            if opsum["menu_overlaps"]:
                B.warn.append(f"{opsum['menu_overlaps']} menu clicks were blocked by an overlapping parent menu (submenu near the window bottom): app finding")
            report["warnings"] = B.warn
            if B.warn:
                print("\nWARN (not failures):")
                for w in B.warn:
                    print("  -", w)
            if hard:
                print("\nERRORS in what the script could build:")
                for h in hard:
                    print("  -", h)
            n_ok_kinds = len(ok_rows)
            first = (f"見た目の操作 {appearance} / 全体 {total} 操作 (style={args.style}・予算 {args.budget}・全要素種別を実測) / "
                     f"緑 {n_ok_kinds} 種別・赤 {len(red_rows)}")
            print(f"appearance operations (cards + labels + frames + lines styling): {appearance} of {total} ({100 * appearance / max(1, total):.0f} %), style mode '{args.style}'")
            report["headline"] = first
            for nm in (f"milestone_aidd_report_{args.style}_{args.scale}.json", "milestone_aidd_report.json"):
                Path(OUT / nm).write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
            print("\nHEADLINE:", first)
            return 1 if hard else 0
        finally:
            if browser:
                browser.close()
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--scale", choices=["full", "small"], default="full")
    ap.add_argument("--ref-svg", help="local reference SVG (internal; never committed). Real mode: numbers only")
    ap.add_argument("--budget", type=int, default=700)
    ap.add_argument("--style", choices=["legacy", "legacy-ms", "bar", "preset"], default="preset",
                    help="how the looks are applied: legacy = right-click menus + OS colour dialog (the M0 baseline); bar = style bar + colour book; preset = also the built-in meaning looks")
    a = ap.parse_args()
    sys.exit(run(a))
