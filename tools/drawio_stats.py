"""Element inventory of a draw.io diagram (a .drawio file, or an .svg exported with the mxfile in `content`).

Prints numbers only (no texts, no colors per object), so the output is safe to paste into a doc even when the
diagram itself is internal. Used for the milestone "draw a diagram of this level easily" (docs/milestone-aidd-gap.md).

Run: .venv\\Scripts\\python tools/drawio_stats.py <file.svg|file.drawio> [--json out.json]
"""
import argparse
import base64
import collections
import html
import json
import re
import urllib.parse
import xml.etree.ElementTree as ET
import zlib
from pathlib import Path


def load_graph(path):
    s = Path(path).read_text(encoding="utf-8")
    if "<svg" in s[:2000]:
        m = re.search(r'content="([^"]*)"', s)
        s = html.unescape(m.group(1))
    d = re.search(r"<diagram[^>]*>(.*?)</diagram>", s, re.S)
    body = d.group(1) if d else s
    if body.strip().startswith("<mxGraphModel"):
        xml = body
    else:
        xml = urllib.parse.unquote(zlib.decompress(base64.b64decode(body), -15).decode("utf-8"))
    return ET.fromstring(xml)


def style(c):
    d = {}
    for p in (c.get("style") or "").split(";"):
        if "=" in p:
            k, v = p.split("=", 1)
            d[k] = v
        elif p:
            d["_" + p] = "1"
    return d


def box(c):
    g = c.find("mxGeometry")
    x, y, w, h = [float(g.get(k, 0)) for k in ("x", "y", "width", "height")]
    return (x, y, x + w, y + h)


def inside(a, b, tol=2):
    return a[0] >= b[0] - tol and a[1] >= b[1] - tol and a[2] <= b[2] + tol and a[3] <= b[3] + tol


def area(b):
    return (b[2] - b[0]) * (b[3] - b[1])


def analyse(root):
    cells = root.find("root").findall("mxCell")
    V = {c.get("id"): c for c in cells if c.get("vertex") == "1"}
    E = [c for c in cells if c.get("edge") == "1"]
    big = max(V, key=lambda i: area(box(V[i])))  # the page background rectangle
    B = {i: box(c) for i, c in V.items() if i != big}
    out = {"vertices": len(B), "edges": len(E)}
    is_text = lambda i: (V[i].get("style") or "").startswith("text")
    cont = set()
    for i, b in B.items():
        if is_text(i):
            continue
        if any(j != i and inside(b2, b) and area(b2) < area(b) * 0.98 and not is_text(j) for j, b2 in B.items()):
            cont.add(i)
    is_pill = lambda i: style(V[i]).get("arcSize") == "50"

    def children(c):
        return [j for j in B if j != c and inside(B[j], B[c]) and area(B[j]) < area(B[c]) * 0.98]

    # a "card with badges": a box whose only content is pills (status badges) -> a node with a corner badge, not a group
    # (a group-shaped frame, e.g. an AWS group, is always a frame even when its only geometric children are pills:
    #  its title is a separate text cell that sits outside the tolerance)
    is_group_shape = lambda i: style(V[i]).get("shape", "").startswith("mxgraph.aws4.group")
    badge_cards = {c for c in cont if all(is_pill(j) for j in children(c)) and not is_group_shape(c)}
    frames = (cont - badge_cards) | {i for i in B if is_group_shape(i)}
    inner = {}
    for i, b in B.items():
        best = None
        for c in frames:
            if c != i and inside(b, B[c]) and area(B[c]) > area(b) * 1.02 and (best is None or area(B[c]) < area(B[best])):
                best = c
        inner[i] = best
    depth = lambda i: 0 if not inner[i] else 1 + depth(inner[i])
    out["boxes_containing_something"] = len(cont)
    out["frames_with_real_children"] = len(frames)
    out["cards_whose_only_children_are_pills"] = len(badge_cards)
    out["max_frame_nesting_depth"] = max(depth(i) for i in B)
    out["max_children_of_one_frame"] = max(collections.Counter(v for v in inner.values() if v).values())
    # pills that cross the border of ANY other box (a badge sitting on a card's top edge), vs fully inside
    cross = 0
    for i in B:
        if not is_pill(i):
            continue
        for j in B:
            if j != i and not is_pill(j) and not is_text(j) and (B[i][0] < B[j][2] and B[i][2] > B[j][0] and B[i][1] < B[j][3] and B[i][3] > B[j][1]) and not inside(B[i], B[j], 0):
                cross += 1
                break
    out["pills_crossing_a_box_border"] = cross
    kinds = collections.Counter()
    for i in B:
        if i in frames:
            continue
        s = style(V[i])
        if is_text(i):
            kinds["text label"] += 1
        elif s.get("arcSize") == "50":
            kinds["pill"] += 1
        elif "resIcon" in s or s.get("shape", "").startswith("mxgraph.") or "image" in s:
            kinds["icon / image"] += 1
        elif s.get("shape"):
            kinds["other shape: " + s["shape"]] += 1
        else:
            kinds["card"] += 1
    out["leaf_kinds"] = dict(kinds)
    vals = [html.unescape(c.get("value") or "") for c in V.values()]
    plain = lambda v: re.sub(r"<[^>]+>", "", re.sub(r"<br\s*/?>", "\n", v)).replace("\xa0", " ")
    all_vals = [html.unescape(c.get("value") or "") for c in cells if c.get("value")]
    out["text_all_cells"] = {"count": len(all_vals), "chars": sum(len(plain(v).replace("\n", "")) for v in all_vals),
                             "lines": sum(len(plain(v).split("\n")) for v in all_vals)}
    out["text"] = {"with_value": sum(1 for v in vals if v), "multi_line": sum(1 for v in vals if "<br" in v), "bold_run": sum(1 for v in vals if "<b>" in v),
                   "inline_badge_span": sum(1 for v in vals if "<span" in v), "inline_font_run": sum(1 for v in vals if "<font" in v or "font-size" in v)}
    out["font_sizes"] = sorted({int(s.get("fontSize")) for s in map(style, V.values()) if s.get("fontSize")} |
                               {int(m) for v in vals for m in re.findall(r"font-size:\s*(\d+)px", v)})
    out["stroke_widths"] = sorted({float(s["strokeWidth"]) for s in map(style, list(V.values()) + E) if "strokeWidth" in s})
    out["corner_arcsize_values"] = sorted({int(s["arcSize"]) for s in map(style, V.values()) if "arcSize" in s})
    out["dashed_vertices"] = sum(1 for c in V.values() if style(c).get("dashed") == "1")
    out["dash_patterns"] = sorted({style(c).get("dashPattern", "default") for c in list(V.values()) + E if style(c).get("dashed") == "1"})
    cols = lambda keys, cs: {style(c)[k].upper() for c in cs for k in keys if style(c).get(k, "").startswith("#")}
    out["distinct_fill_colors"] = len(cols(["fillColor"], V.values()))
    out["distinct_stroke_colors"] = len(cols(["strokeColor"], list(V.values()) + E))
    out["distinct_edge_colors"] = len(cols(["strokeColor"], E))
    allcols = set()
    for c in cells:
        for k in ("fillColor", "strokeColor", "fontColor", "gradientColor"):
            v = style(c).get(k, "")
            if v.startswith("#"):
                allcols.add(v.upper())
    for v in [html.unescape(c.get("value") or "") for c in cells]:
        allcols.update(m.upper() for m in re.findall(r"#[0-9A-Fa-f]{6}", v))
    out["distinct_colors_everywhere"] = len(allcols)  # fills, strokes, font colors, inline colors
    es = [style(e) for e in E]
    pts = [len(e.findall("mxGeometry/Array/mxPoint")) for e in E]

    def centre(i):
        b = B[i]
        return ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2)

    lens = []
    for e in E:  # centre-to-centre through the waypoints (rough length)
        p = [centre(e.get("source"))] + [(float(m.get("x")), float(m.get("y"))) for m in e.findall("mxGeometry/Array/mxPoint")] + [centre(e.get("target"))]
        lens.append(sum(((p[i][0] - p[i + 1][0]) ** 2 + (p[i][1] - p[i + 1][1]) ** 2) ** 0.5 for i in range(len(p) - 1)))
    lens.sort()
    fan_in = collections.Counter(e.get("target") for e in E)
    fan_out = collections.Counter(e.get("source") for e in E)
    out["edge_length_px_rough"] = {"median": round(lens[len(lens) // 2]), "p90": round(lens[int(len(lens) * 0.9)]), "max": round(lens[-1]),
                                   "over_600": sum(1 for x in lens if x > 600), "over_1000": sum(1 for x in lens if x > 1000)}
    out["boxes_with_2plus_lines_in"] = sum(1 for n in fan_in.values() if n >= 2)
    out["boxes_with_2plus_lines_out"] = sum(1 for n in fan_out.values() if n >= 2)
    out["edge"] = {
        "orthogonal": sum(1 for s in es if s.get("edgeStyle") == "orthogonalEdgeStyle"),
        "with_label": sum(1 for e in E if e.get("value")),
        "dashed": sum(1 for s in es if s.get("dashed") == "1"),
        "with_waypoints": sum(1 for n in pts if n), "waypoints_total": sum(pts), "waypoints_max": max(pts),
        "fixed_exit": sum(1 for s in es if "exitX" in s), "fixed_entry": sum(1 for s in es if "entryX" in s),
        # an end is "off the side midpoint" when its fixed point is not (0,0.5) (1,0.5) (0.5,0) (0.5,1); counted per EDGE (any end)
        "edges_with_an_end_off_side_midpoint": sum(1 for s in es if any(
            (p + "X" in s and p + "Y" in s and (float(s[p + "X"]), float(s[p + "Y"])) not in ((0, 0.5), (1, 0.5), (0.5, 0), (0.5, 1))) for p in ("exit", "entry"))),
        "edges_with_both_ends_off_side_midpoint": sum(1 for s in es if all(
            (p + "X" in s and p + "Y" in s and (float(s[p + "X"]), float(s[p + "Y"])) not in ((0, 0.5), (1, 0.5), (0.5, 0), (0.5, 1))) for p in ("exit", "entry"))),
        "both_end_arrows": sum(1 for s in es if s.get("startArrow", "none") != "none" and s.get("endArrow", "block") != "none"),
        "no_arrow": sum(1 for s in es if s.get("endArrow") == "none"),
        "ending_on_a_frame": sum(1 for e in E if e.get("source") in frames or e.get("target") in frames),
        "ending_on_a_badge_card": sum(1 for e in E if e.get("source") in badge_cards or e.get("target") in badge_cards),
        "between_different_innermost_frames": sum(1 for e in E if inner.get(e.get("source")) != inner.get(e.get("target"))),
    }
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("file")
    ap.add_argument("--json")
    a = ap.parse_args()
    r = analyse(load_graph(a.file))
    print(json.dumps(r, ensure_ascii=False, indent=1))
    if a.json:
        Path(a.json).write_text(json.dumps(r, ensure_ascii=False, indent=1), encoding="utf-8")
