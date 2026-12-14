"""The "感情" (emotion) category of the bundled icons: faces, hands and marks, drawn by VThink (not from the icon library).

Same conventions as the library (web/icons/README.md): 96x96 grid, drawing area about 6..90, ONE filled path (#000000,
evenodd), M/L/Z only. Nothing is merged here (no shapely): the outlines of one icon never cross each other, they are either
side by side or nested. A face is a disc, its eyes and mouth are holes in the disc, a pupil or a tongue is an island in a hole.
Features are at least 6 units thick, so a face still reads at the palette's 44 px.

Writes web/icons/svg/emotion_<name>.svg and puts the icons (in the order of EMOTIONS, with their Japanese names and the extra
search words `kw`) into web/icons/catalog.json, with the category {"id": "emotion", "label": "感情", "bare": true} ("bare":
placed without a label under it, like the arrows: the picture says it). Run it last, after tools/iconlib/arrows.py:
    .venv\\Scripts\\python tools/iconlib/emotions.py
"""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SVG_DIR = ROOT / "web" / "icons" / "svg"
CATALOG = ROOT / "web" / "icons" / "catalog.json"


# ---------- outlines (lists of points) ----------
def arc(cx, cy, r, a0, a1, n=24, ry=None):
    """Points from angle a0 to a1 (degrees, screen coordinates: 0 = right, 90 = down), both ends included."""
    ry = r if ry is None else ry
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), cy + ry * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


def disc(cx, cy, r, ry=None, n=48): return arc(cx, cy, r, 0, 360, n, ry)[:-1]


def stroke(pts, w):
    """The outline of an open line of width w with round ends. The line must bend gently (more than w / 2 of radius)."""
    h, left, right = w / 2, [], []
    for i, (x, y) in enumerate(pts):
        (x0, y0), (x1, y1) = pts[max(i - 1, 0)], pts[min(i + 1, len(pts) - 1)]
        a = math.atan2(y1 - y0, x1 - x0)
        left.append((x + h * math.sin(a), y - h * math.cos(a)))
        right.append((x - h * math.sin(a), y + h * math.cos(a)))
        if i == 0:
            first = math.degrees(a)
    last = math.degrees(a)
    return left + arc(*pts[-1], h, last - 90, last + 90, 10)[1:-1] + right[::-1] + arc(*pts[0], h, first + 90, first + 270, 10)[1:-1]


def rounded(corners):
    """A polygon [(x, y, r)] with each corner rounded by radius r (0 = sharp)."""
    out, n = [], len(corners)
    for i, (x, y, r) in enumerate(corners):
        (xa, ya, _), (xb, yb, _) = corners[i - 1], corners[(i + 1) % n]
        a, b = math.atan2(ya - y, xa - x), math.atan2(yb - y, xb - x)
        half = abs((b - a + math.pi) % (2 * math.pi) - math.pi) / 2
        if r <= 0 or half > 1.55:
            out.append((x, y))
            continue
        t = r / math.tan(half)                                       # from the corner to where the rounding starts
        p0, p1 = (x + t * math.cos(a), y + t * math.sin(a)), (x + t * math.cos(b), y + t * math.sin(b))
        mid, d = math.atan2(math.sin(a) + math.sin(b), math.cos(a) + math.cos(b)), r / math.sin(half)
        cx, cy = x + d * math.cos(mid), y + d * math.sin(mid)
        a0, a1 = math.atan2(p0[1] - cy, p0[0] - cx), math.atan2(p1[1] - cy, p1[0] - cx)
        sweep = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
        out += arc(cx, cy, r, math.degrees(a0), math.degrees(a0 + sweep), 8)
    return out


def below(pts, p, q):
    """The part of a convex outline below the line p -> q (p left of q)."""
    def side(a): return (q[0] - p[0]) * (a[1] - p[1]) - (q[1] - p[1]) * (a[0] - p[0])
    out = []
    for a, b in zip(pts, pts[1:] + pts[:1]):
        sa, sb = side(a), side(b)
        if sa >= 0:
            out.append(a)
        if (sa >= 0) != (sb >= 0):
            t = sa / (sa - sb)
            out.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])))
    return out


def flip_x(pts): return [(96 - x, y) for x, y in pts]
def flip_y(pts): return [(x, 96 - y) for x, y in pts]
def both(pts): return [pts, flip_x(pts)]                             # the same on the left and on the right


def turn(pts, deg, ox=48, oy=48):
    c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    return [(ox + (x - ox) * c - (y - oy) * s, oy + (x - ox) * s + (y - oy) * c) for x, y in pts]


def scale(pts, k, cx, cy):
    """The drawing made k times as big and moved so that (48, 48) comes to (cx, cy)."""
    return [(cx + (x - 48) * k, cy + (y - 48) * k) for x, y in pts]


def heart(cx, cy, w):
    """A heart of width w centred at (cx, cy)."""
    pts = []
    for i in range(72):
        t = 2 * math.pi * i / 72
        pts.append((16 * math.sin(t) ** 3, -(13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)) - 2.5))
    return [(cx + x * w / 32, cy + y * w / 32) for x, y in pts]


def drop(cx, cy, r):
    """A tear: a round bottom of radius r at (cx, cy), a point 2.3 r above."""
    return [(cx, cy - 2.3 * r)] + arc(cx, cy, r, -26, 206, 24)


# ---------- faces ----------
HEAD = disc(48, 48, 41, n=96)
DOTS = both(disc(33, 41, 5.5, 6.5))                                  # plain open eyes
HAPPY = both(stroke(arc(32, 44, 8.5, 195, 345), 6.5))                # closed, arched up
SHUT = both(stroke(arc(32, 37, 8.5, 20, 160), 6.5))                  # closed, hanging down
FROWN = stroke(arc(48, 79, 17, 212, 328), 6.5)
WORRY = both(stroke([(23, 33), (38, 25)], 6))                        # brows up in the middle


def cross(cx, cy, r, w):
    """An X of arm length r and line width w, as one outline."""
    h = w / 2
    plus = [(h, -r), (h, -h), (r, -h), (r, h), (h, h), (h, r), (-h, r), (-h, h), (-r, h), (-r, -h), (-h, -h), (-h, -r)]
    return turn([(cx + x, cy + y) for x, y in plus], 45, cx, cy)


def laugh(): return [HEAD, *HAPPY, rounded([(23, 53, 3), (73, 53, 3), *[(x, y, 0) for x, y in arc(48, 54, 23, 25, 155, 20)]])]
def smile(): return [HEAD, *DOTS, stroke(arc(48, 45, 23, 25, 155), 6.5)]


def angry():
    eye = below(disc(32, 43, 10), (20, 33), (44, 46))                # round eyes cut by a brow falling to the nose
    brow = stroke([(20, 25), (41, 36)], 7)
    return [HEAD, *both(brow), *both(eye), FROWN]


def sad(): return [HEAD, *WORRY, *both(disc(33, 45, 5.5, 6)), FROWN]


def cry():
    stream = rounded([(22, 52, 3), (31, 52, 3), (31, 77, 4), (22, 71, 4)])
    return [HEAD, *SHUT, *both(stream), disc(48, 67, 9, 7.5)]


def surprised(): return [HEAD, *both(disc(32, 39, 8, 9)), *both(disc(32, 39, 3.5)), disc(48, 69, 9, 11)]


def troubled():
    mouth = [(31 + i, 68 + 3.6 * math.sin(i / 34 * 4 * math.pi)) for i in range(35)]
    return [HEAD, *both(stroke([(26, 34), (39, 28)], 6)), *both(disc(34, 46, 5)), stroke(mouth, 6), drop(77.5, 48, 6)]


def wink(): return [HEAD, DOTS[0], HAPPY[1], stroke(arc(48, 45, 23, 25, 155), 6.5)]
def love(): return [HEAD, *both(heart(31, 39, 22)), stroke(arc(48, 45, 24, 30, 150), 6.5)]


def cool():
    glasses = rounded([(13, 30, 2), (83, 30, 2), (81, 45, 9), (54, 45, 7), (50, 37, 1), (46, 37, 1), (42, 45, 7), (15, 45, 9)])
    return [HEAD, glasses, stroke(arc(46, 46, 22, 25, 120), 6.5)]


def dizzy(): return [HEAD, *both(cross(32, 39, 11, 6.5)), disc(48, 68, 10, 8)]
def neutral(): return [HEAD, *DOTS, stroke([(32, 66), (64, 66)], 6.5)]


def thinking():
    """A smaller face looking up at the bubbles of a thought."""
    face = [HEAD, *both(disc(33, 38, 10)), disc(37, 33, 5), disc(67, 33, 5), stroke([(38, 70), (60, 66)], 7.5)]
    return [scale(o, 0.79, 39, 57) for o in face] + [disc(72, 31, 4), disc(81, 15, 8.5)]


def sleepy():
    face = [HEAD, *both(stroke(arc(32, 37, 8.5, 20, 160), 7.5)), disc(48, 69, 7.5)]
    z = [(0, 0), (20, 0), (20, 5), (8.5, 15), (20, 15), (20, 21), (0, 21), (0, 16), (11.5, 6), (0, 6)]
    return [scale(o, 0.8, 39, 57) for o in face] + [[(70 + x, 7 + y) for x, y in z]]


# ---------- hands and marks ----------
def thumbs_up():
    """A fist with the thumb up: the cuff, a gap, and the hand with four round finger ends on the right."""
    hand = [(27, 45, 2), (41, 27, 8), (44, 8, 5), (56, 9, 8), (58, 24, 10), (54, 37, 3)]
    outline = rounded(hand + [(60, 37, 0), (60, 85, 0), (38, 85, 4), (27, 79, 3)])
    at = next(i for i, p in enumerate(outline) if p == (60, 37))
    fingers = [p for x, y in ((80, 43), (83, 55), (80, 67), (75, 79)) for p in arc(x, y, 6, -90, 90, 12)]
    outline[at:at + 2] = fingers
    return [rounded([(7, 43, 3), (22, 43, 3), (22, 86, 3), (7, 86, 3)]), outline]


def thumbs_down(): return [flip_y(o) for o in thumbs_up()]


def broken_heart():
    whole = heart(48, 49, 84)
    crack = [(48, 0), (48, 29), (40, 39), (55, 51), (43, 65), (48, 78), (48, 96)]   # top to bottom
    def at(y):
        for (xa, ya), (xb, yb) in zip(crack, crack[1:]):
            if ya <= y <= yb:
                return xa + (xb - xa) * (y - ya) / (yb - ya)
    def half(s):                                                     # s = -1 the left half, 1 the right one
        edge = [p for p in whole if s * (p[0] - at(p[1])) > 3.2]
        # the points of one side run round the heart; start at the one after the gap
        i = next((i for i in range(len(edge)) if math.dist(edge[i - 1], edge[i]) > 12), 0)
        edge = edge[i:] + edge[:i]
        inner = [(x + s * 3.2, y) for x, y in crack[1:-1]]
        return edge + (inner[::-1] if edge[-1][1] > edge[0][1] else inner)
    return [half(-1), half(1)]


def clap():
    """Two open hands one over the other, pointing up left, with the sound at the upper right. The hand behind shows only
    where the front one (and a gap round it) leaves it free: three finger ends and its outer finger."""
    tips = ((24, 33), (33, 27), (42, 28), (51, 34))                  # the front fingers (x, y of the round end), drawn upright first
    front = []
    for x, y in tips:
        front += [(x - 3.7, 56)] + arc(x, y, 3.7, 180, 360, 12) + [(x + 3.7, 56)]
    front += rounded([(54.7, 56, 0), (54.7, 88, 12), (30, 88, 12), (6, 58, 5), (12, 51, 4), (20.3, 60, 1), (20.3, 56, 0)])
    behind = [stroke([(x, y), (x, y + n)], 7.4) for x, y, n in ((37, 11, 3), (46, 11, 4), (55, 16, 5))]
    behind.append(rounded([(59, 24, 4.1), (67.6, 24, 4.1), (67.6, 72, 5), (59, 82, 2)]))
    hands = [scale(turn(o, -28), 0.88, 47, 52) for o in [front, *behind]]
    return hands + [stroke(ln, 5.5) for ln in ([(62, 10), (59, 19)], [(77, 15), (70, 23)], [(86, 28), (77, 31)])]


def anger_mark(): return [o for s in both(stroke(arc(9, 9, 28, 8, 82), 9)) for o in (s, flip_y(s))]


# (name, Japanese name, extra search words, outlines) in the order of the palette
EMOTIONS = [
    ("laugh", "笑っている", "笑い 笑う 笑顔 喜び 嬉しい うれしい 楽しい 爆笑", laugh()),
    ("angry", "怒っている", "怒り 怒る おこ 激怒 不満 ムカつく", angry()),
    ("thumbs-up", "いいね", "イイネ 良い よい 賛成 ok グッド good like 親指", thumbs_up()),
    ("thumbs-down", "ダメだね", "だめ 駄目 悪い よくない 反対 ng バッド bad dislike 親指", thumbs_down()),
    ("smile", "にこにこ", "笑顔 笑い 微笑み ほほえみ 満足 喜び 嬉しい うれしい", smile()),
    ("sad", "悲しい", "かなしい 悲しみ 落ち込む 残念 がっかり", sad()),
    ("cry", "泣いている", "泣く 涙 号泣 悲しい", cry()),
    ("surprised", "驚き", "おどろき 驚く びっくり ビックリ", surprised()),
    ("troubled", "困った", "こまった 困る 焦り 汗 不安 心配", troubled()),
    ("thinking", "考え中", "考える かんがえ 思考 悩み 悩む 検討", thinking()),
    ("wink", "ウインク", "ウィンク 笑顔 よろしく", wink()),
    ("love", "大好き", "好き 目がハート 気に入った 愛", love()),
    ("cool", "得意げ", "クール サングラス かっこいい 自信 余裕", cool()),
    ("sleepy", "眠い", "ねむい 眠っている 寝る 退屈 疲れ", sleepy()),
    ("dizzy", "お手上げ", "目が回る 混乱 限界 ショック 疲れ", dizzy()),
    ("neutral", "無表情", "真顔 普通 ふつう どちらでもない 微妙", neutral()),
    ("heart", "ハート", "好き 愛 love 気に入った", [heart(48, 49, 84)]),
    ("broken-heart", "ハートブレイク", "失恋 がっかり 割れたハート 嫌い 残念", broken_heart()),
    ("clap", "拍手", "はくしゅ 称賛 すごい おめでとう パチパチ", clap()),
    ("anger-mark", "怒りマーク", "怒り 怒る イライラ ムカつく", anger_mark()),
]


def path_d(outlines):
    return "".join("M" + " L".join(f"{x:.2f} {y:.2f}" for x, y in pts) + "Z" for pts in outlines)


def main():
    entries = []
    for name, ja, kw, outlines in EMOTIONS:
        for pts in outlines:
            for x, y in pts:
                assert 4 <= x <= 92 and 4 <= y <= 92, (name, x, y)
        fn = f"emotion_{name}.svg"
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96"><path fill="#000000" fill-rule="evenodd" d="{path_d(outlines)}"/></svg>'
        (SVG_DIR / fn).write_text(svg, encoding="utf-8", newline="")
        entries.append({"id": f"emotion_{name}", "category": "emotion", "name": name, "file": fn, "ja": ja, "kw": kw})
    cat = json.loads(CATALOG.read_text(encoding="utf-8-sig"))
    # where tools/make-icon-catalog.ps1 sorts them (by file name), in the order of EMOTIONS among themselves
    icons = [ic for ic in cat["icons"] if ic["category"] != "emotion"]
    at = next((i for i, ic in enumerate(icons) if ic["file"] > "emotion_"), len(icons))
    cat["icons"] = icons[:at] + entries + icons[at:]
    cats = [c for c in cat["categories"] if c["id"] != "emotion"]
    at = next((i for i, c in enumerate(cats) if c["id"] > "emotion"), len(cats))
    cat["categories"] = cats[:at] + [{"id": "emotion", "label": "感情", "bare": True}] + cats[at:]
    CATALOG.write_text(json.dumps(cat, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"{len(entries)} emotions; catalog: {len(cat['icons'])} icons, {len(cat['categories'])} categories")


if __name__ == "__main__":
    main()
