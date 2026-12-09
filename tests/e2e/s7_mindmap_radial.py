"""Stage 7 E2E: the mind map (マインドマップ) layout is a clean radial picture around the central topic.

A typical map (root, 5-8 first-level topics, 2-4 children each, some grandchildren; boxes of unequal size) is built in
3 sizes (20 / 60 / 150 boxes), grouped, and マインドマップ is pressed on the real toolbar with the root selected.
Asserted on the boxes the page really holds:
  * no two boxes overlap
  * every depth sits on one circle around the root (same distance), and deeper = further out
  * the branches fan out: the subtrees of siblings take separate angular ranges (they do not interleave)
  * no two branches (lines) cross
  * pressing マインドマップ again (and free -> マインドマップ) gives exactly the same picture (deterministic)
  * a root with only 1 or 2 children is not lopsided: the grandchildren stay in a fan on the child's side
Screenshots go to tests/e2e/out/s7_mm_*.png.

Run: .venv\\Scripts\\python tests/e2e/s7_mindmap_radial.py
"""
import math
import shutil
import sys
import tempfile

from playwright.sync_api import sync_playwright

from host import Host, join
from mm_lib import build_map, fit, press_radial, snapshot
from stage1_smoke import OUT, check, step

errors = []
VIEW = {"width": 1600, "height": 1000}
TWO_PI = 2 * math.pi


def shot(page, name):
    p = OUT / f"s7_mm_{name}.png"
    page.screenshot(path=str(p))
    print("  screenshot:", p, flush=True)


def overlaps(rects, pad=0.5):
    ids = sorted(rects)
    bad = []
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            ra, rb = rects[a], rects[b]
            if ra["x"] < rb["x"] + rb["w"] - pad and rb["x"] < ra["x"] + ra["w"] - pad and ra["y"] < rb["y"] + rb["h"] - pad and rb["y"] < ra["y"] + ra["h"] - pad:
                bad.append((a, b))
    return bad


def center(r):
    return (r["x"] + r["w"] / 2, r["y"] + r["h"] / 2)


def tree_of(edges, root):
    kids = {}
    for a, b in edges:
        kids.setdefault(a, []).append(b)
    depth, parent, order = {root: 0}, {}, [root]
    for n in order:
        for c in kids.get(n, []):
            depth[c] = depth[n] + 1
            parent[c] = n
            order.append(c)
    return kids, depth, parent, order


def cross(p1, p2, p3, p4):
    def o(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    d1, d2, d3, d4 = o(p3, p4, p1), o(p3, p4, p2), o(p1, p2, p3), o(p1, p2, p4)
    return d1 * d2 < -1e-9 and d3 * d4 < -1e-9


def seg_hits_rect(p, q, r, shrink=1.0):
    """Does the segment p-q pass through the interior of rect r (Liang-Barsky)?"""
    x0, x1, y0, y1 = r["x"] + shrink, r["x"] + r["w"] - shrink, r["y"] + shrink, r["y"] + r["h"] - shrink
    t0, t1 = 0.0, 1.0
    dx, dy = q[0] - p[0], q[1] - p[1]
    for pp, qq in ((-dx, p[0] - x0), (dx, x1 - p[0]), (-dy, p[1] - y0), (dy, y1 - p[1])):
        if abs(pp) < 1e-12:
            if qq < 0:
                return False
        else:
            t = qq / pp
            if pp < 0:
                t0 = max(t0, t)
            else:
                t1 = min(t1, t)
            if t0 > t1:
                return False
    return True


def analyse(snap, root):
    """Distances, angles (clockwise from the top), sibling-subtree ranges, line crossings of the picture."""
    rects, edges = snap["rects"], snap["edges"]
    kids, depth, parent, order = tree_of(edges, root)
    rc = center(rects[root])
    dist, ang = {}, {}
    for n in order:
        c = center(rects[n])
        dist[n] = math.hypot(c[0] - rc[0], c[1] - rc[1])
        ang[n] = math.atan2(c[0] - rc[0], -(c[1] - rc[1])) % TWO_PI
    maxd = max(depth.values())
    ring = {d: [dist[n] for n in order if depth[n] == d] for d in range(1, maxd + 1)}
    # subtree angle ranges relative to the subtree root's own angle
    desc = {}
    for n in reversed(order):
        desc[n] = [n] + [x for c in kids.get(n, []) for x in desc[c]]

    def rel(a, b):
        d = (a - b) % TWO_PI
        return d - TWO_PI if d > math.pi else d

    interleave = []
    for p in order:
        ks = sorted(kids.get(p, []), key=lambda k: ang[k])
        if len(ks) < 2:
            continue
        spans = []
        for k in ks:
            offs = [rel(ang[x], ang[k]) for x in desc[k]]
            spans.append((ang[k] + min(offs), ang[k] + max(offs)))
        for i in range(len(ks)):
            hi = spans[i][1]
            lo = spans[(i + 1) % len(ks)][0] + (TWO_PI if i + 1 == len(ks) else 0)
            if hi > lo + 1e-6:
                interleave.append((p, ks[i], ks[(i + 1) % len(ks)]))
    # lines = the straight segments between box centres (that is how the lines are drawn, clipped at the box edges)
    segs = [(a, b, center(rects[a]), center(rects[b])) for a, b in edges if a in rects and b in rects]
    crossings = []
    for i in range(len(segs)):
        for j in range(i + 1, len(segs)):
            a, b, p1, p2 = segs[i]
            c, d, p3, p4 = segs[j]
            if len({a, b, c, d}) < 4:
                continue
            if cross(p1, p2, p3, p4):
                crossings.append((a, b, c, d))
    through = []
    for a, b, p1, p2 in segs:
        for n, r in rects.items():
            if n not in (a, b) and seg_hits_rect(p1, p2, r):
                through.append((a, b, n))
    return {"dist": dist, "ang": ang, "ring": ring, "maxd": maxd, "depth": depth, "interleave": interleave, "crossings": crossings, "through": through, "kids": kids, "parent": parent}


def same(a, b, tol=0.01):
    return all(abs(a[k][f] - b[k][f]) <= tol for k in a for f in ("x", "y", "w", "h"))


def run():
    tmp = tempfile.mkdtemp(prefix="vthink-s7mm-")
    host = Host(tmp).start()
    ok = False
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
            for total, first in ((20, 6), (60, 7), (150, 8)):
                step(f"a map of {total} boxes ({first} first-level topics, 2-4 children each) is grouped and マインドマップ is pressed with the root selected")
                ctx = browser.new_context(viewport=VIEW)
                page = ctx.new_page()
                page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
                page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
                join(page, host.sheet_url(f"mm{total}"), "Alice")
                r = build_map(page, total, first)
                gid, root = r["gid"], r["root"]
                check(len(r["depthOf"]) == total, f"{total} boxes were drawn")
                press_radial(page, root)
                snap = snapshot(page, gid)
                check(len(snap["rects"]) == total, "all boxes are in the group")
                a = analyse(snap, root)
                check(not overlaps(snap["rects"]), f"{total}: no two boxes overlap")
                for d, ds in a["ring"].items():
                    check(max(ds) - min(ds) < 2.0, f"{total}: depth {d} is one circle (distances {min(ds):.1f}..{max(ds):.1f})")
                means = [sum(a["ring"][d]) / len(a["ring"][d]) for d in range(1, a["maxd"] + 1)]
                check(all(means[i] < means[i + 1] for i in range(len(means) - 1)) and means[0] > 0, f"{total}: deeper = further out {[round(m) for m in means]}")
                check(not a["interleave"], f"{total}: sibling branches take separate angular ranges {a['interleave'][:3]}")
                check(not a["crossings"], f"{total}: no two branches cross {a['crossings'][:3]}")
                check(not a["through"], f"{total}: no branch runs through another box {a['through'][:3]}")
                # the root is the middle of the picture
                xs = [x for rr in snap["rects"].values() for x in (rr["x"], rr["x"] + rr["w"])]
                ys = [y for rr in snap["rects"].values() for y in (rr["y"], rr["y"] + rr["h"])]
                rc = center(snap["rects"][root])
                check(abs(rc[0] - (min(xs) + max(xs)) / 2) < 0.2 * (max(xs) - min(xs)) and abs(rc[1] - (min(ys) + max(ys)) / 2) < 0.2 * (max(ys) - min(ys)), f"{total}: the central topic sits in the middle of the picture")
                fit(page)
                shot(page, f"{total}")
                step(f"{total}: pressing マインドマップ again, and 自由 -> マインドマップ, gives the same picture")
                press_radial(page, root)
                check(same(snapshot(page, gid)["rects"], snap["rects"]), f"{total}: pressed again -> identical")
                page.evaluate("id => { VT.app.sel.only('node', id); VT.app.requestRender(); }", root)
                page.click('#layout-bar button[data-layout="free"]')
                page.wait_for_function("() => !VT.app.model.anim")
                press_radial(page, root)
                check(same(snapshot(page, gid)["rects"], snap["rects"], 0.5), f"{total}: free -> マインドマップ -> identical")
                ctx.close()

            for nkids in (1, 2):
                step(f"a root with only {nkids} child(ren) (+3 grandchildren each) is not lopsided")
                ctx = browser.new_context(viewport=VIEW)
                page = ctx.new_page()
                page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
                join(page, host.sheet_url(f"mmf{nkids}"), "Alice")
                r = build_map(page, 1 + nkids * 4, nkids)
                gid, root = r["gid"], r["root"]
                press_radial(page, root)
                snap = snapshot(page, gid)
                a = analyse(snap, root)
                check(not overlaps(snap["rects"]), f"{nkids}: no overlaps")
                check(not a["crossings"] and not a["through"], f"{nkids}: no crossings")
                check(not a["interleave"], f"{nkids}: separate fans")
                for k in a["kids"][root]:
                    for g in a["kids"].get(k, []):
                        off = (a["ang"][g] - a["ang"][k] + math.pi) % TWO_PI - math.pi
                        check(abs(off) <= math.radians(80), f"{nkids}: grandchild stays in the fan of its parent ({math.degrees(off):.0f} deg off)")
                xs = [x for rr in snap["rects"].values() for x in (rr["x"], rr["x"] + rr["w"])]
                ys = [y for rr in snap["rects"].values() for y in (rr["y"], rr["y"] + rr["h"])]
                rc = center(snap["rects"][root])
                w, h = max(xs) - min(xs), max(ys) - min(ys)
                if nkids == 2:  # two topics go to opposite sides: the root stays in the middle of the picture
                    check(abs(rc[0] - (min(xs) + max(xs)) / 2) < 0.3 * w and abs(rc[1] - (min(ys) + max(ys)) / 2) < 0.3 * h, f"{nkids}: the root is in the middle ({rc[0] - min(xs):.0f}/{w:.0f}, {rc[1] - min(ys):.0f}/{h:.0f})")
                else:  # one topic: the map grows to one side, nothing wraps round behind the root
                    kid = a["kids"][root][0]
                    check(all(abs((a["ang"][n] - a["ang"][kid] + math.pi) % TWO_PI - math.pi) < math.radians(90) for n in a["ang"] if n != root), "1: everything lies on the side of the topic")
                fit(page)
                shot(page, f"few_{nkids}")
                ctx.close()
            check(not errors, f"no page errors {errors[:3]}")
            ok = True
        finally:
            host.stop()
            shutil.rmtree(tmp, ignore_errors=True)
    print("PASS s7_mindmap_radial" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(run())
