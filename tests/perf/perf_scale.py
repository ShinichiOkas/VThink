"""Scale measurement: how heavy is a sheet of N boxes + N lines (+ groups)?

Not a pass/fail test: it prints numbers (ms) for the things a user does on a big diagram.
  - build:   one batch that adds N boxes (in N/10 groups) and N lines (a third with labels)
  - render:  one full model.rebuild() / app.requestRender()  (there is no viewport culling)
  - reload:  page.reload() until the 2nd load has synced and every box is in the DOM
  - drag:    mouse-drag one box (per pointermove handler time, incl. the synchronous re-render)
  - multi:   marquee-select a block, then drag the selection
  - link:    pull a new line from a box handle (per pointermove)
  - pan/zoom: right-drag pan, wheel zoom
  - bob:     a 2nd client's cost of receiving Alice's drag (rebuild + render per remote update)

Run: .venv\\Scripts\\python tests/perf/perf_scale.py [--port 5274] [--n 100 300 600] [--json out.json]
Uses its own host server (own port, temp --data-dir) like tests/e2e; kills it at the end.
"""
import argparse
import json
import shutil
import statistics
import sys
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "e2e"))
from host import Host, join  # noqa: E402

INSTRUMENT = """
() => {
  const P = window.__perf = { rec: {}, frames: [], raf: 0 };
  const wrap = (obj, name, key) => {
    const f = obj[name];
    obj[name] = function () {
      const t = performance.now();
      const r = f.apply(this, arguments);
      (P.rec[key] = P.rec[key] || []).push(performance.now() - t);
      return r;
    };
  };
  wrap(VT.app, 'requestRender', 'render');
  wrap(VT.app.model, 'rebuild', 'rebuild');
  wrap(VT.app.interaction, 'onMove', 'onMove');
  wrap(VT.app.interaction, 'onWheel', 'onWheel');
  ['renderGroups', 'renderTables', 'renderEdges', 'renderNodes', 'renderLocks', 'renderCursors'].forEach((n) => wrap(VT.View.prototype, n, 'part_' + n));
  P.reset = () => { P.rec = {}; P.frames = []; };
  P.startFrames = () => { const loop = (t) => { P.frames.push(t); P.raf = requestAnimationFrame(loop); }; P.raf = requestAnimationFrame(loop); };
  P.stopFrames = () => { cancelAnimationFrame(P.raf); };
}
"""

BUILD = """
(N) => {
  const app = VT.app, ops = [], per = 10, G = Math.ceil(N / per), cols = 6;
  const ids = [];
  for (let g = 0; g < G; g++) {
    const gid = 'pg' + g, gc = 'pgc' + g, ox = (g % cols) * 900, oy = Math.floor(g / cols) * 330;
    ops.push({ type: 'addNode', content: { id: gc, text: 'グループ ' + g }, node: { id: gid, type: 'group', parentId: 'root', contentId: gc, x: ox, y: oy, w: 800, h: 300 } });
  }
  for (let i = 0; i < N; i++) {
    const g = Math.floor(i / per), k = i % per, ox = (g % cols) * 900 + 16, oy = Math.floor(g / cols) * 330 + 40;
    const text = 'ノード ' + i + (i % 3 === 0 ? '\\nAWS サービス' : '');
    const m = VT.Text.measure(text), cid = 'pc' + i, nid = 'pn' + i;
    ops.push({ type: 'addNode', content: { id: cid, text }, node: { id: nid, type: 'text', parentId: 'pg' + g, contentId: cid, x: ox + (k % 5) * 150, y: oy + Math.floor(k / 5) * 110, w: m.w, h: m.h } });
    ids.push(nid);
  }
  for (let i = 0; i < N; i++) {
    const to = i % 2 ? (i + 1) % N : (i + per * 3 + 1) % N;   // half inside a group, half to a group further on
    ops.push({ type: 'addEdge', edge: { id: 'pe' + i, from: { nodeId: ids[i], anchor: 'auto' }, to: { nodeId: ids[to], anchor: 'auto' }, label: i % 3 === 0 ? 'ラベル ' + i : '', dir: 'forward' } });
  }
  const t = performance.now();
  app.model.apply({ type: 'batch', ops });
  return performance.now() - t;
}
"""

STEADY = """
() => {
  const app = VT.app, out = {};
  const med = (f, n) => { const a = []; for (let i = 0; i < n; i++) { const t = performance.now(); f(); a.push(performance.now() - t); } a.sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
  out.rebuild_ms = med(() => app.model.rebuild(), 15);
  __perf.reset();
  out.render_ms = med(() => { VT.app.requestRender(); }, 15);
  out.render_parts_ms = {};   // where one full render goes (median of 15)
  for (const k in __perf.rec) if (k.startsWith('part_')) { const a = __perf.rec[k].slice().sort((x, y) => x - y); out.render_parts_ms[k.slice(5)] = Math.round(a[Math.floor(a.length / 2)] * 10) / 10; }
  out.dom_elements = document.querySelectorAll('*').length;
  out.svg_nodes = document.querySelectorAll('.node').length;
  out.heap_mb = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
  return out;
}
"""


def stats(xs):
    if not xs:
        return None
    xs = sorted(xs)
    return {"n": len(xs), "p50": round(xs[len(xs) // 2], 2), "p95": round(xs[int(len(xs) * 0.95)], 2), "max": round(xs[-1], 2), "mean": round(statistics.mean(xs), 2)}


def frame_stats(ts):
    if len(ts) < 3:
        return None
    d = [b - a for a, b in zip(ts, ts[1:])]
    return {"frames": len(d), "avg_ms": round(statistics.mean(d), 1), "p95_ms": round(sorted(d)[int(len(d) * 0.95)], 1), "max_ms": round(max(d), 1),
            "fps_avg": round(1000 / statistics.mean(d), 1)}


def screen_center(page, nid):
    return page.evaluate("""id => { const e = document.querySelector(`.node[data-node-id="${id}"] .box`); if (!e) return null;
        const r = e.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", nid)


def gesture(page, bob, fn, label):
    """Run a gesture with Alice (and Bob) instrumented; return handler + frame stats."""
    page.evaluate("() => { __perf.reset(); __perf.startFrames(); }")
    if bob:
        bob.evaluate("() => { __perf.reset(); __perf.startFrames(); }")
    t0 = time.time()
    fn()
    wall = (time.time() - t0) * 1000
    time.sleep(0.15)
    a = page.evaluate("() => { __perf.stopFrames(); return {rec: __perf.rec, frames: __perf.frames}; }")
    res = {"wall_ms": round(wall), "onMove": stats(a["rec"].get("onMove", [])), "onWheel": stats(a["rec"].get("onWheel", [])),
           "render": stats(a["rec"].get("render", [])), "rebuild": stats(a["rec"].get("rebuild", [])), "frames": frame_stats(a["frames"])}
    if bob:
        b = bob.evaluate("() => { __perf.stopFrames(); return {rec: __perf.rec, frames: __perf.frames}; }")
        res["bob_render"] = stats(b["rec"].get("render", []))
        res["bob_rebuild"] = stats(b["rec"].get("rebuild", []))
        res["bob_frames"] = frame_stats(b["frames"])
    return res


def measure(pw, N, port):
    tmp = tempfile.mkdtemp(prefix="vthink-perf-")
    host = Host(tmp, port=port).start()
    url = host.sheet_url("perf")
    browser = pw.chromium.launch()
    out = {"N": N}
    try:
        ca = browser.new_context(viewport={"width": 1400, "height": 800})
        cb = browser.new_context(viewport={"width": 1400, "height": 800})
        pa, pb = ca.new_page(), cb.new_page()
        join(pa, url, "Alice")
        join(pb, url, "Bob")
        pa.evaluate(INSTRUMENT)
        pb.evaluate(INSTRUMENT)
        out["build_ms"] = round(pa.evaluate(BUILD, N), 1)
        pb.wait_for_function("(N) => document.querySelectorAll('.node').length === N", arg=N, timeout=60000)
        out["steady"] = pa.evaluate(STEADY)
        out["steady_bob"] = pb.evaluate(STEADY)

        # reload: time to a fully drawn sheet (server persists shortly after a change)
        time.sleep(2.0)
        t = time.time()
        pa.reload()
        pa.wait_for_function("(N) => window.VT && VT.app && VT.app.synced === true && document.querySelectorAll('.node').length === N", arg=N, timeout=60000)
        out["reload_to_drawn_ms"] = round((time.time() - t) * 1000)
        pa.evaluate(INSTRUMENT)

        # camera: fit everything so the whole sheet is on screen, then work at k=1 on the first groups
        pa.evaluate("() => { VT.app.camera.k = 1; VT.app.camera.x = 40; VT.app.camera.y = 80; VT.app.requestRender(); }")
        c = screen_center(pa, "pn1")

        def drag_one():
            pa.mouse.move(c["x"], c["y"], steps=2)
            pa.mouse.down()
            for i in range(1, 61):
                pa.mouse.move(c["x"] + i * 4, c["y"] + i * 2)
            pa.mouse.up()
        out["drag_one"] = gesture(pa, pb, drag_one, "drag one box (60 moves)")
        pa.keyboard.press("Control+z")

        def marquee():
            pa.mouse.move(20, 70)
            pa.mouse.down()
            for i in range(1, 41):
                pa.mouse.move(20 + i * 20, 70 + i * 9)
            pa.mouse.up()
        out["marquee"] = gesture(pa, None, marquee, "marquee select 40 moves")
        out["marquee_selected"] = pa.evaluate("() => Object.keys(VT.app.ui.selection.nodes).length")

        sel_ids = pa.evaluate("() => Object.keys(VT.app.ui.selection.nodes).filter(i => VT.app.model.doc.nodes[i].type === 'text')")
        if sel_ids:
            c2 = screen_center(pa, sel_ids[0])

            def drag_sel():
                pa.mouse.move(c2["x"], c2["y"], steps=2)
                pa.mouse.down()
                for i in range(1, 41):
                    pa.mouse.move(c2["x"] + i * 3, c2["y"] + i * 3)
                pa.mouse.up()
            out["drag_selection"] = gesture(pa, pb, drag_sel, "drag the marquee selection (40 moves)")
            out["drag_selection_n"] = len(sel_ids)
            pa.keyboard.press("Control+z")
        pa.mouse.click(1380, 780)

        def link():
            h = pa.evaluate("""id => { const r = document.querySelector(`.handle[data-node-id="${id}"][data-anchor="e"]`).getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; }""", "pn2")
            pa.mouse.move(c["x"], c["y"], steps=2)
            pa.mouse.move(h["x"], h["y"], steps=3)
            pa.mouse.down()
            for i in range(1, 41):
                pa.mouse.move(h["x"] + i * 8, h["y"] + i * 4)
            pa.mouse.up()
        out["link_drag"] = gesture(pa, pb, link, "pull a line (40 moves; ends on empty = new box)")
        pa.mouse.click(1380, 780)
        pa.keyboard.press("Escape")

        def pan():
            pa.mouse.move(700, 400)
            pa.mouse.down(button="right")
            for i in range(1, 61):
                pa.mouse.move(700 - i * 6, 400 - i * 3)
            pa.mouse.up(button="right")
        out["pan"] = gesture(pa, None, pan, "right-drag pan (60 moves)")

        def zoom():
            pa.mouse.move(700, 400)
            for i in range(30):
                pa.mouse.wheel(0, -120 if i < 15 else 120)
        out["wheel_zoom"] = gesture(pa, None, zoom, "wheel zoom (30 notches)")

        # zoomed out to see the whole sheet
        pa.evaluate("() => VT.app.fitAll()")

        def pan_far():
            pa.mouse.move(700, 400)
            pa.mouse.down(button="right")
            for i in range(1, 41):
                pa.mouse.move(700 - i * 5, 400 - i * 2)
            pa.mouse.up(button="right")
        out["pan_fit_all"] = gesture(pa, None, pan_far, "pan with the whole sheet in view")
        out["fit_k"] = round(pa.evaluate("() => VT.app.camera.k"), 3)
    finally:
        browser.close()
        host.stop()
        shutil.rmtree(tmp, ignore_errors=True)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=5274)
    ap.add_argument("--n", type=int, nargs="+", default=[100, 300, 600])
    ap.add_argument("--json", default=None)
    a = ap.parse_args()
    results = []
    with sync_playwright() as pw:
        for n in a.n:
            print(f"== N={n} (boxes) + {n} lines + {-(-n // 10)} groups", flush=True)
            r = measure(pw, n, a.port)
            results.append(r)
            print(json.dumps(r, ensure_ascii=False, indent=1), flush=True)
    if a.json:
        Path(a.json).write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
