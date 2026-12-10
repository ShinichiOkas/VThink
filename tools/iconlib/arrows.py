"""The "矢印" (arrow) category of the bundled icons: PowerPoint-style block arrows, drawn by VThink (not from the icon library).

Same conventions as the library (web/icons/README.md): 96x96 grid, drawing area about 6..90, ONE filled path (#000000,
evenodd), M/L/Z only. Every arrow is a single non-self-intersecting outline (evenodd would punch holes in overlaps); the
striped arrow's bars are separate, non-overlapping outlines.

A PLACED arrow is not drawn from these files: web/js/arrowshapes.js builds the same outlines from the box's w x h (a long arrow has a
long shaft and the same head). At a square box it must give exactly these files (tests/e2e/s7_arrow_stretch.py compares them), so a
change of geometry here goes into arrowshapes.js too.

Writes web/icons/svg/arrow_<name>.svg and puts the arrows (in PowerPoint's order, with their Japanese names) into
web/icons/catalog.json, with the category {"id": "arrow", "label": "矢印", "bare": true} ("bare": placed without a label
under it, like a PowerPoint block arrow). Run it last, after tools/make-icon-catalog.ps1 and tools/iconlib/merge_ja.py:
    .venv\\Scripts\\python tools/iconlib/arrows.py
"""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SVG_DIR = ROOT / "web" / "icons" / "svg"
CATALOG = ROOT / "web" / "icons" / "catalog.json"


def arc(cx, cy, r, a0, a1, n):
    """Points on a circle from angle a0 to a1 (degrees, screen coordinates: 0 = right, 90 = down), both ends included."""
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


def flip_x(pts): return [(96 - x, y) for x, y in pts]
def to_up(pts): return [(y, 96 - x) for x, y in pts]        # a right-pointing shape turned to point up
def to_down(pts): return [(96 - y, x) for x, y in pts]      # ... turned to point down


# a right arrow: shaft 24 high, head 60 high and 34 long (PowerPoint's default proportions)
RIGHT = [(6, 36), (56, 36), (56, 18), (90, 48), (56, 78), (56, 60), (6, 60)]
LEFT_RIGHT = [(6, 48), (32, 18), (32, 36), (64, 36), (64, 18), (90, 48), (64, 78), (64, 60), (32, 60), (32, 78)]
QUAD = [(48, 6), (65, 26), (55, 26), (55, 41), (70, 41), (70, 31), (90, 48), (70, 65), (70, 55), (55, 55), (55, 70), (65, 70),
        (48, 90), (31, 70), (41, 70), (41, 55), (26, 55), (26, 65), (6, 48), (26, 31), (26, 41), (41, 41), (41, 26), (31, 26)]
NOTCHED = [(6, 36), (56, 36), (56, 18), (90, 48), (56, 78), (56, 60), (6, 60), (16, 48)]
CHEVRON = [(8, 18), (62, 18), (88, 48), (62, 78), (8, 78), (34, 48)]
PENTAGON = [(8, 18), (62, 18), (88, 48), (62, 78), (8, 78)]
STRIPED = [[(6, 36), (10, 36), (10, 60), (6, 60)], [(14, 36), (22, 36), (22, 60), (14, 60)],
           [(26, 36), (58, 36), (58, 18), (90, 48), (58, 78), (58, 60), (26, 60)]]


def u_turn():
    """Up the left leg, over the top, down the right leg into a head pointing down (PowerPoint's U-turn arrow)."""
    cx, cy, ro, ri = 44, 42, 34, 16
    return ([(10, 90)] + arc(cx, cy, ro, 180, 360, 24) + [(78, 58), (89, 58), (69, 88), (49, 58), (60, 58)]
            + arc(cx, cy, ri, 360, 180, 12) + [(28, 90)])


def bent():
    """Up the left leg, a rounded outer corner, then right into the head (PowerPoint's bent arrow)."""
    return [(10, 90)] + arc(30, 50, 20, 180, 270, 10) + [(62, 30), (62, 12), (90, 40), (62, 68), (62, 50), (30, 50), (30, 90)]


def circular():
    """A thick ring of about 270 degrees, clockwise, ending in a head (PowerPoint's circular arrow)."""
    cx, cy, ro, ri, a0, a1 = 48, 49, 37, 21, 150, 405   # starts lower left, runs over the top and down the right
    mid, hw, hl = (ro + ri) / 2, 17, 22
    end = math.radians(a1)
    bx, by = cx + mid * math.cos(end), cy + mid * math.sin(end)          # the head's base centre, on the ring's middle
    rx, ry = math.cos(end), math.sin(end)                                # radial direction there
    tx, ty = -math.sin(end), math.cos(end)                               # clockwise tangent there
    head = [(bx + rx * hw, by + ry * hw), (bx + tx * hl, by + ty * hl), (bx - rx * hw, by - ry * hw)]
    return arc(cx, cy, ro, a0, a1, 40) + head + arc(cx, cy, ri, a1, a0, 30)


# (name, Japanese name, outlines) in PowerPoint's order ("ブロック矢印")
ARROWS = [
    ("right", "右矢印", [RIGHT]),
    ("left", "左矢印", [flip_x(RIGHT)]),
    ("up", "上矢印", [to_up(RIGHT)]),
    ("down", "下矢印", [to_down(RIGHT)]),
    ("left-right", "左右矢印", [LEFT_RIGHT]),
    ("up-down", "上下矢印", [to_up(LEFT_RIGHT)]),
    ("quad", "四方向矢印", [QUAD]),
    ("u-turn", "Uターン矢印", [u_turn()]),
    ("bent", "屈折矢印", [bent()]),
    ("circular", "環状矢印", [circular()]),
    ("striped-right", "ストライプ矢印", STRIPED),
    ("notched-right", "V字形矢印", [NOTCHED]),
    ("pentagon", "ホームベース", [PENTAGON]),
    ("chevron", "山形", [CHEVRON]),
]


def path_d(outlines):
    return "".join("M" + " L".join(f"{x:.2f} {y:.2f}" for x, y in pts) + "Z" for pts in outlines)


def main():
    entries = []
    for name, ja, outlines in ARROWS:
        for pts in outlines:
            for x, y in pts:
                assert 4 <= x <= 92 and 4 <= y <= 92, (name, x, y)
        fn = f"arrow_{name}.svg"
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96"><path fill="#000000" fill-rule="evenodd" d="{path_d(outlines)}"/></svg>'
        (SVG_DIR / fn).write_text(svg, encoding="utf-8", newline="")
        entries.append({"id": f"arrow_{name}", "category": "arrow", "name": name, "file": fn, "ja": ja})
    cat = json.loads(CATALOG.read_text(encoding="utf-8-sig"))
    # the arrows go where tools/make-icon-catalog.ps1 sorts them (by file name), in PowerPoint's order among themselves
    icons = [ic for ic in cat["icons"] if ic["category"] != "arrow"]
    at = next((i for i, ic in enumerate(icons) if ic["file"] > "arrow_"), len(icons))
    cat["icons"] = icons[:at] + entries + icons[at:]
    cats = [c for c in cat["categories"] if c["id"] != "arrow"]
    at = next((i for i, c in enumerate(cats) if c["id"] > "arrow"), len(cats))
    cat["categories"] = cats[:at] + [{"id": "arrow", "label": "矢印", "bare": True}] + cats[at:]
    CATALOG.write_text(json.dumps(cat, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"{len(entries)} arrows; catalog: {len(cat['icons'])} icons, {len(cat['categories'])} categories")


if __name__ == "__main__":
    main()
