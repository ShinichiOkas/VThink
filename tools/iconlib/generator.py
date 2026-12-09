import math, os, json
from shapely.geometry import Point, Polygon, LineString, box, MultiPolygon
from shapely.ops import unary_union
from shapely import affinity

Q = 24
def C(x, y, r): return Point(x, y).buffer(r, quad_segs=Q)
def E(x, y, rx, ry): return affinity.translate(affinity.scale(C(0, 0, 1), rx, ry), x, y)
def R(x, y, w, h, r=0):
    if r <= 0: return box(x, y, x + w, y + h)
    r = min(r, w / 2 - 0.01, h / 2 - 0.01)
    return box(x + r, y + r, x + w - r, y + h - r).buffer(r, quad_segs=Q)
def P(*pts): return Polygon(pts)
CAP = {'round': 1, 'flat': 2, 'square': 3}
JOIN = {'round': 1, 'mitre': 2, 'bevel': 3}
def L(pts, w, cap='round', join='round'):
    return LineString(pts).buffer(w / 2, quad_segs=Q, cap_style=CAP[cap], join_style=JOIN[join], mitre_limit=4)
def arcpts(cx, cy, r, a0, a1, n=64, ry=None):
    ry = r if ry is None else ry
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), cy + ry * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]
def A(cx, cy, r, a0, a1, w, cap='round', ry=None): return L(arcpts(cx, cy, r, a0, a1, ry=ry), w, cap)
def ring(x, y, r, w): return C(x, y, r + w / 2) - C(x, y, r - w / 2)
def U(*g): return unary_union([x for x in g if x is not None])
def gap(base, top, g=4): return base - top.buffer(g, quad_segs=Q)
def over(base, top, g=4): return U(gap(base, top, g), top)
def T(g, dx=0, dy=0): return affinity.translate(g, dx, dy)
def S(g, s, ox=48, oy=48): return affinity.scale(g, s, s, origin=(ox, oy))
def Rot(g, a, ox=48, oy=48): return affinity.rotate(g, a, origin=(ox, oy))
def arrowhead(tip, ang, size):
    a = math.radians(ang)
    bx, by = tip[0] - size * math.cos(a), tip[1] - size * math.sin(a)
    px, py = -math.sin(a) * size * 0.75, math.cos(a) * size * 0.75
    return P(tip, (bx + px, by + py), (bx - px, by - py))
def arrow(p0, p1, w, head):
    ang = math.degrees(math.atan2(p1[1] - p0[1], p1[0] - p0[0]))
    a = math.radians(ang)
    e = (p1[0] - head * 0.8 * math.cos(a), p1[1] - head * 0.8 * math.sin(a))
    return U(L([p0, e], w, 'flat'), arrowhead(p1, ang, head))
def arc_arrow(cx, cy, r, a0, a1, w, head):
    sgn = 1 if a1 > a0 else -1
    back = math.degrees(head * 0.7 / r) * sgn
    tip = (cx + r * math.cos(math.radians(a1)), cy + r * math.sin(math.radians(a1)))
    return U(A(cx, cy, r, a0, a1 - back, w, 'flat'), arrowhead(tip, a1 + 90 * sgn, head))
def sparkle(cx, cy, r, k=2.6):
    pts = []
    for i in range(240):
        t = 2 * math.pi * i / 240
        c, s = math.cos(t), math.sin(t)
        pts.append((cx + r * math.copysign(abs(c) ** k, c), cy + r * math.copysign(abs(s) ** k, s)))
    return Polygon(pts)

# ---------- people system ----------
def person(cx=48, cy=0, s=1.0):
    g = U(C(48, 27, 17), R(14, 52, 68, 50, 26) & box(0, 0, 96, 88))
    g = S(g, s, 48, 88)
    return T(g, cx - 48, cy)
BC = (70, 70); BR = 20
def badge(base, glyph, bc=BC, br=BR):
    disc = C(bc[0], bc[1], br)
    return U(base - C(bc[0], bc[1], br + 4), disc - glyph(bc[0], bc[1]))
def badged(glyph): return badge(person(40), glyph)

def g_plus(x, y): return U(R(x - 2.5, y - 10, 5, 20, 1), R(x - 10, y - 2.5, 20, 5, 1))
def g_check(x, y): return L([(x - 9, y), (x - 3, y + 6), (x + 9, y - 7)], 5)
def g_bag(x, y): return U(R(x - 10, y - 5, 20, 16, 2), A(x, y - 5, 5.5, 180, 360, 3.5))
def g_building(x, y):
    b = R(x - 8, y - 12, 16, 24, 1.5)
    for dx in (-3.5, 3.5):
        for dy in (-7, -1):
            b = b - R(x + dx - 2, y + dy - 2, 4, 4)
    return b - R(x - 2.5, y + 5, 5, 7)
def g_code(x, y): return U(L([(x - 5, y - 8), (x - 12, y), (x - 5, y + 8)], 3.6), L([(x + 5, y - 8), (x + 12, y), (x + 5, y + 8)], 3.6), L([(x + 2.5, y - 10), (x - 2.5, y + 10)], 3.4))
def g_case(x, y): return U(R(x - 11, y - 5, 22, 15, 2.5) - R(x - 11, y, 22, 1.6), A(x, y - 5, 5, 180, 360, 3.2, 'flat') | L([(x - 5, y - 5), (x - 5, y - 4)], 3.2) | L([(x + 5, y - 5), (x + 5, y - 4)], 3.2))
def g_box(x, y): return R(x - 10, y - 9, 20, 18, 1.5) - R(x - 2, y - 9, 4, 7) - L([(x + 2, y + 5), (x + 6, y + 5)], 2.2)
def g_play(x, y): return P((x - 6, y - 9), (x + 9, y), (x - 6, y + 9))
def g_pad(x, y):
    p = U(R(x - 12, y - 6, 24, 11, 5.5), C(x - 7, y + 5, 4.5), C(x + 7, y + 5, 4.5))
    return p - U(R(x - 9.8, y - 1.6, 6, 1.8), R(x - 7.7, y - 3.7, 1.8, 6)) - C(x + 6, y - 2, 1.4) - C(x + 9, y + 1, 1.4)
def g_flask(x, y): return U(P((x - 3.5, y - 11), (x + 3.5, y - 11), (x + 3.5, y - 3), (x + 11, y + 10), (x - 11, y + 10), (x - 3.5, y - 3)))
def g_chart(x, y): return U(R(x - 10, y + 1, 5, 9), R(x - 2.5, y - 5, 5, 15), R(x + 5, y - 10, 5, 20))
def g_spark(x, y): return U(sparkle(x - 2, y + 2, 11), sparkle(x + 8, y - 8, 4.5))
def shield_shape(cx, cy, w, h):
    pts = [(cx, cy - h / 2), (cx + w / 2, cy - h / 2 + h * 0.15)]
    for i in range(1, 21):
        t = i / 20
        x = cx + w / 2 * (1 - t ** 1.6)
        y = cy - h / 2 + h * 0.15 + (h * 0.85) * (t ** 0.8)
        pts.append((x, y))
    pts += [(2 * cx - x, y) for (x, y) in reversed(pts[2:-1])]
    pts += [(cx - w / 2, cy - h / 2 + h * 0.15)]
    return Polygon(pts).buffer(0)
def g_shield(x, y): return shield_shape(x, y, 20, 24) - L([(x - 4.5, y), (x - 1, y + 3.5), (x + 5, y - 3)], 2.6)
def g_bubble(x, y): return U(R(x - 11, y - 9, 22, 15, 4), P((x - 6, y + 5), (x - 6, y + 11), (x + 1, y + 5)))
def g_loop(x, y): return U(A(x, y, 8, 200, 340, 3.5, 'flat'), arrowhead((x + 9.5, y + 1), 80, 6), A(x, y, 8, 20, 160, 3.5, 'flat'), arrowhead((x - 9.5, y - 1), 260, 6))
def g_heart(x, y):
    return U(C(x - 4.5, y - 3, 5.5), C(x + 4.5, y - 3, 5.5), P((x - 9.8, y - 1.2), (x + 9.8, y - 1.2), (x, y + 10)))
def g_wrench(x, y):
    w = U(L([(x - 7, y + 7), (x + 3, y - 3)], 5), C(x + 5, y - 5, 7))
    return w - P((x + 5, y - 5), (x + 8, y - 15), (x + 15, y - 8))
def g_globe(x, y): return ring(x, y, 9, 2.6) | E(x, y, 4, 9).exterior.buffer(1.3) | L([(x - 10, y), (x + 10, y)], 2.6) | L([(x, y - 10), (x, y + 10)], 2.6)

def g_up(x, y): return U(L([(x - 10, y + 7), (x - 3, y), (x + 2, y + 4), (x + 8, y - 3)], 3.4), P((x + 11, y - 7), (x + 11, y + 1), (x + 3, y - 7)))
def g_cross(x, y): return U(R(x - 3.5, y - 10, 7, 20, 1), R(x - 10, y - 3.5, 20, 7, 1))
def g_id(x, y): return R(x - 10, y - 8, 20, 16, 2.5) - C(x - 4, y - 1, 3) - R(x - 8, y + 3, 8, 3, 1.4) - R(x + 2, y - 3, 6, 2.4) - R(x + 2, y + 2, 6, 2.4)
def g_cap(x, y): return U(P((x, y - 9), (x + 12, y - 3), (x, y + 3), (x - 12, y - 3)), P((x - 7, y), (x + 7, y), (x + 7, y + 7), (x - 7, y + 7)).buffer(1) - P((x, y - 9), (x + 12, y - 3), (x, y + 3), (x - 12, y - 3)).buffer(1.5), L([(x + 10, y - 3), (x + 10, y + 7)], 2))
def team3():
    back = U(person(22, -6, 0.72), person(74, -6, 0.72))
    return over(back, person(48, 2, 0.86), 4)
def pair():
    return over(person(64, -4, 0.8), person(34, 4, 0.8), 4)
def family():
    adults = U(person(26, -4, 0.78), person(70, -4, 0.78))
    return over(adults, person(48, 4, 0.52), 4)
def operator():
    p = person(48)
    band = A(48, 27, 23, 200, 340, 5)
    cups = U(R(20, 20, 9, 17, 4), R(67, 20, 9, 17, 4))
    mic = U(L(arcpts(48, 27, 19, 20, 75), 3.5), C(46, 46.5, 3.8))
    top = U(band, cups, mic)
    return over(p, top, 3)
def access():
    fig = U(C(48, 22, 7), L([(26, 38), (70, 38)], 7), L([(48, 36), (48, 58)], 8, 'flat'), L([(48, 56), (36, 78)], 7), L([(48, 56), (60, 78)], 7))
    return U(ring(48, 48, 42, 5), fig)
def human_ai():
    rb = robot(0.62, 70, 40)
    return over(person(30, 6, 0.74), rb, 4) if False else U(person(28, 6, 0.74), rb - person(28, 6, 0.74).buffer(4))
def robot(s=1.0, cx=48, cy=48):
    head = R(18, 32, 60, 46, 14)
    head = head - C(36, 54, 6.5) - C(60, 54, 6.5) - R(38, 66, 20, 4.5, 2)
    ears = U(R(9, 46, 7, 18, 3), R(80, 46, 7, 18, 3))
    ant = U(L([(48, 30), (48, 17)], 4.5), C(48, 13, 6))
    g = U(head, ears, ant)
    return T(S(g, s, 48, 48), cx - 48, cy - 48)
def human_loop():
    p = person(48, 10, 0.6)
    loop = U(arc_arrow(48, 46, 38, 200, 335, 6, 14), arc_arrow(48, 46, 38, 20, 155, 6, 14))
    return U(p, loop - p.buffer(4))

def letter_A(x, y, h, w): return U(L([(x - h * 0.33, y + h / 2), (x, y - h / 2), (x + h * 0.33, y + h / 2)], w, 'flat', 'mitre'), L([(x - h * 0.18, y + h * 0.18), (x + h * 0.18, y + h * 0.18)], w * 0.85, 'flat')) & box(0, y - h / 2 - 1, 96, y + h / 2)
def letter_I(x, y, h, w): return L([(x, y - h / 2), (x, y + h / 2)], w, 'flat')
def ai_chip():
    body = R(22, 22, 52, 52, 7)
    body = body - letter_A(42, 48, 24, 5.5) - letter_I(58, 48, 24, 5.5)
    pins = []
    for k in (34, 48, 62):
        pins += [L([(k, 8), (k, 18)], 5), L([(k, 78), (k, 88)], 5), L([(8, k), (18, k)], 5), L([(78, k), (88, k)], 5)]
    return U(body, *pins)
def neural():
    Lx = [(16, y) for y in (22, 48, 74)]; M = [(48, y) for y in (14, 37, 59, 82)]; Rx = [(80, y) for y in (34, 62)]
    lines = [L([a, b], 2.6) for a in Lx for b in M] + [L([a, b], 2.6) for a in M for b in Rx]
    nodes = [C(x, y, 7) for (x, y) in Lx + M + Rx]
    return over(U(*lines), U(*nodes), 2.2)
def gen_ai(): return U(sparkle(40, 56, 34), sparkle(76, 20, 13), sparkle(78, 58, 7))
def chat_ai():
    b = U(R(8, 12, 80, 58, 14), P((22, 66), (20, 86), (44, 66)))
    return b - sparkle(48, 41, 18)
def layers():
    d = P((48, 10), (88, 30), (48, 50), (8, 30))
    b1 = T(d, 0, 18) - T(d, 0, 0).buffer(4.5, join_style=2)
    b2 = T(d, 0, 36) - T(d, 0, 18).buffer(4.5, join_style=2)
    return U(d, b1, b2)
def prompt():
    w = R(8, 14, 80, 68, 9)
    return w - L([(22, 36), (36, 48), (22, 60)], 6) - R(44, 56, 26, 6, 1.5)
def embedding():
    axes = L([(12, 10), (12, 84), (88, 84)], 5)
    pts = [(30, 30, 5), (40, 22, 4), (38, 36, 3.5), (28, 42, 3.5),
           (64, 56, 5), (74, 48, 4), (72, 64, 3.5), (58, 66, 3.5), (80, 62, 3), (60, 22, 3), (34, 66, 3)]
    return U(axes, *[C(x, y, r) for x, y, r in pts])
def database():
    g = U(E(48, 22, 30, 11), box(18, 22, 78, 74), E(48, 74, 30, 11))
    for yy in (22, 41, 58):
        g = g - L(arcpts(48, yy, 30, 0, 180, ry=11), 3.6, 'square')
    return g
def server():
    g = None
    for i, y in enumerate((10, 38, 66)):
        u = R(12, y, 72, 22, 5) - C(24, y + 11, 3.5) - C(35, y + 11, 3.5) - R(50, y + 9, 24, 4, 2)
        g = U(g, u)
    return g
def edge_ai():
    chip = R(30, 48, 36, 36, 5) - R(39, 57, 18, 18, 2)
    pins = [L([(k, 42), (k, 47)], 4) for k in (38, 48, 58)] + [L([(k, 85), (k, 90)], 4) for k in (38, 48, 58)] + [L([(24, k), (29, k)], 4) for k in (57, 66, 75)] + [L([(67, k), (72, k)], 4) for k in (57, 66, 75)]
    waves = U(A(48, 38, 11, 220, 320, 5), A(48, 38, 21, 222, 318, 5), A(48, 38, 31, 224, 316, 5))
    return U(chip, *pins, waves - box(0, 36, 96, 96), C(48, 36, 4.5))
def eye_shape(cx, cy, w, h):
    d = (w * w / 4 - h * h / 4) / h
    r = d + h / 2
    return C(cx, cy - d, r) & C(cx, cy + d, r)
def vision_ai():
    corners = U(L([(10, 28), (10, 10), (28, 10)], 6), L([(68, 10), (86, 10), (86, 28)], 6), L([(10, 68), (10, 86), (28, 86)], 6), L([(68, 86), (86, 86), (86, 68)], 6))
    eye = eye_shape(48, 48, 60, 32) - C(48, 48, 12) | C(48, 48, 6.5)
    return U(corners, eye)
def voice():
    hs = [14, 28, 46, 64, 40, 56, 30, 18]
    xs = [13 + i * 10 for i in range(8)]
    return U(*[L([(x, 48 - h / 2), (x, 48 + h / 2)], 6.5) for x, h in zip(xs, hs)])
def scales():
    post = U(L([(48, 16), (48, 80)], 6, 'flat'), R(26, 78, 44, 8, 3), C(48, 14, 5.5))
    beam = L([(14, 24), (82, 24)], 5)
    def pan(x):
        bowl = (C(x, 56, 15) & box(0, 56, 96, 96)) | R(x - 15, 54, 30, 4, 0)
        str_ = U(L([(x, 24), (x - 13, 55)], 2.6), L([(x, 24), (x + 13, 55)], 2.6))
        return U(bowl, str_)
    return U(post, beam, pan(20), pan(76))
def shield_lock():
    s = shield_shape(48, 50, 70, 82)
    lock = U(R(36, 46, 24, 20, 3), A(48, 46, 8, 180, 360, 5, 'flat'), L([(40, 46), (40, 47)], 5, 'flat'), L([(56, 46), (56, 47)], 5, 'flat'))
    return s - lock | (C(48, 55, 2.8) | R(46.8, 55, 2.4, 6))
def robot_arm():
    base = R(14, 80, 44, 8, 3)
    j1, j2, j3 = (36, 68), (22, 40), (58, 22)
    pedestal = R(26, 66, 20, 16, 3)
    segs = U(L([j1, j2], 11), L([j2, j3], 9))
    joints = U(C(*j1, 8), C(*j2, 8), C(*j3, 7.5))
    arm = over(segs, joints, 2.5)
    head = Rot(U(R(66, 16, 8, 12, 2), L([(74, 18), (84, 14), (88, 20)], 4.5), L([(74, 26), (84, 30), (88, 24)], 4.5)), 30, 70, 22)
    head = T(head, 2, 4)
    return U(base, pedestal - C(*j1, 10.5), arm, gap(head, joints, 2.5))

def analytics():
    bars = U(R(10, 50, 12, 36, 2), R(28, 30, 12, 56, 2), R(46, 14, 12, 40, 2))
    mag = U(ring(62, 60, 15, 7), L([(73, 71), (86, 84)], 9))
    return over(bars, mag | C(62, 60, 11.5), 4) - C(62, 60, 11.5)
def cloud(): return U(C(32, 56, 17), C(54, 42, 24), C(74, 58, 14), R(15, 56, 73, 26, 13))
def cloud_ai(): return cloud() - sparkle(50, 58, 15)
def connector():
    prongs = U(R(35, 8, 7, 20, 2.5), R(54, 8, 7, 20, 2.5))
    body = U(R(26, 26, 44, 26, 6), P((30, 48), (66, 48), (56, 66), (40, 66)).buffer(3).buffer(-3))
    cable = L([(48, 64), (48, 90)], 8, 'flat')
    return U(prongs, body, cable)

def workflow():
    a = R(4, 39, 18, 18, 3.5); b = C(48, 48, 10); c = P((82, 38), (92, 48), (82, 58), (72, 48))
    return U(a, b, c, arrow((31, 48), (35, 48), 4, 9) if False else None, L([(30, 48), (30, 48)], 1) if False else None,
             arrow((25, 48), (35, 48), 4, 8), arrow((61, 48), (69, 48), 4, 8))

def doc(x=14, y=8, w=56, h=76, f=16):
    return P((x, y), (x + w - f, y), (x + w, y + f), (x + w, y + h), (x, y + h)).buffer(3, quad_segs=Q).buffer(-3, quad_segs=Q)
def doc_search():
    d = doc() - P((54, 4), (54, 24), (74, 24)).buffer(1.8) | P((56, 8), (56, 22), (70, 22))
    for yy in (36, 48, 60):
        d = d - R(24, yy, 34 if yy != 60 else 18, 5, 2)
    mag = U(ring(64, 64, 13, 7), L([(73, 73), (86, 86)], 9))
    return over(d, mag | C(64, 64, 9.5), 4) - C(64, 64, 9.5)
def knowledge_graph():
    pts = [(18, 22), (52, 14), (80, 34), (40, 48), (16, 72), (62, 76), (84, 70)]
    edges = [(0, 1), (1, 2), (0, 3), (1, 3), (3, 4), (3, 5), (2, 5), (5, 6), (4, 5)]
    lines = U(*[L([pts[a], pts[b]], 3) for a, b in edges])
    nodes = U(*[C(x, y, 8 if i == 3 else 6) for i, (x, y) in enumerate(pts)])
    return over(lines, nodes, 2.5)
def agent_task():
    r = robot(0.66, 36, 42)
    chk = U(C(72, 70, 18) - L([(64, 70), (70, 76), (80, 64)], 5))
    return U(r - C(72, 70, 22), chk)

# ---------- electronics ----------
def frame(x, y, w, h, r, t): return R(x, y, w, h, r) - R(x + t, y + t, w - 2 * t, h - 2 * t, max(r - t, 1))
def tv(): return U(frame(6, 14, 84, 54, 5, 6), L([(26, 70), (20, 84)], 5), L([(70, 70), (76, 84)], 5))
def monitor(): return U(frame(8, 12, 80, 54, 5, 6), R(42, 66, 12, 12), R(26, 78, 44, 7, 3))
def smartphone(): return R(26, 6, 44, 84, 9) - R(31, 15, 34, 62, 2) - R(42, 81, 12, 3.5, 1.7)
def camera():
    body = U(R(8, 30, 80, 50, 8), R(16, 18, 30, 16, 4), R(62, 24, 14, 8, 2))
    body = body - C(54, 56, 19) | C(54, 56, 12)
    return body - C(54, 56, 6.5) | (C(54, 56, 12) - C(54, 56, 6.5)) - C(20, 42, 3)
def video_cam():
    b = R(6, 26, 60, 44, 8) - C(22, 48, 6)
    return U(b, P((70, 40), (90, 28), (90, 68), (70, 56)).buffer(2).buffer(-2))
def lens():
    g = U(R(10, 32, 12, 32, 2), R(24, 24, 40, 48, 4), R(66, 16, 18, 64, 4))
    for x in (36, 42, 48):
        g = g - R(x, 24, 2.6, 48)
    return g
def speaker():
    g = R(22, 6, 52, 84, 9) - C(48, 60, 17) - C(48, 27, 8.5)
    return U(g, C(48, 60, 9), C(48, 27, 3.5))
def microphone():
    cap = R(34, 6, 28, 46, 14)
    for yy in (18, 26, 34):
        cap = cap - R(34, yy, 10, 3)
    yoke = A(48, 38, 22, 0, 180, 5)
    return U(cap, yoke, L([(48, 60), (48, 82)], 5, 'flat'), R(30, 80, 36, 7, 3))
def gamepad():
    p = U(R(6, 26, 84, 36, 18), C(24, 62, 17), C(72, 62, 17))
    p = p - R(16, 43, 20, 6, 1.5) - R(23, 36, 6, 20, 1.5)
    for (x, y) in ((70, 38), (79, 46), (61, 46), (70, 54)):
        p = p - C(x, y, 4)
    return p
def image_sensor():
    g = R(18, 18, 60, 60, 6) - R(28, 28, 40, 40, 2)
    pix = [R(31 + i * 9, 31 + j * 9, 7, 7, 0.8) for i in range(4) for j in range(4)]
    pins = []
    for k in (30, 42, 54, 66):
        pins += [L([(k, 8), (k, 16)], 4), L([(k, 80), (k, 88)], 4), L([(8, k), (16, k)], 4), L([(80, k), (88, k)], 4)]
    return U(g, *pix, *pins)
def wafer():
    w = C(48, 48, 40) - box(0, 84, 96, 96)
    for v in range(-36, 40, 12):
        w = w - L([(48 + v, 0), (48 + v, 96)], 2.8, 'flat') - L([(0, 48 + v), (96, 48 + v)], 2.8, 'flat')
    return w | (ring(48, 48, 40, 0.01) if False else None) if False else U(w - C(48, 48, 36).exterior.buffer(0) if False else w, (C(48, 48, 40) - C(48, 48, 35)) - box(0, 84, 96, 96), R(28.6, 81, 38.8, 4))
def drone():
    body = R(36, 38, 24, 20, 6)
    rot = [(20, 22), (76, 22), (20, 74), (76, 74)]
    arms = U(*[L([(48, 48), p], 5) for p in rot])
    rotors = U(*[ring(x, y, 12, 4) | C(x, y, 4) for x, y in rot])
    return U(over(arms, body, 0), rotors)
def car():
    b = U(R(6, 46, 84, 22, 8), P((22, 48), (32, 26), (64, 26), (78, 48)).buffer(3).buffer(-3))
    b = b - P((32, 44), (38, 31), (47, 31), (47, 44)) - P((51, 44), (51, 31), (61, 31), (70, 44))
    for x in (26, 70):
        b = b - C(x, 68, 14) | (C(x, 68, 9) - C(x, 68, 3.5))
    return b
def watch():
    face = R(26, 24, 44, 48, 11)
    straps = U(R(34, 6, 28, 22, 4), R(34, 68, 28, 22, 4))
    crown = R(70, 40, 6, 12, 2)
    f = face - R(32, 30, 32, 36, 6)
    f = U(f, L([(48, 48), (48, 38)], 3.5), L([(48, 48), (55, 52)], 3.5))
    return U(gap(straps, face, 3), f, crown)
def antenna():
    t = U(L([(48, 40), (34, 88)], 5), L([(48, 40), (62, 88)], 5), L([(39, 70), (57, 70)], 4), C(48, 33, 6.5))
    w = U(A(48, 33, 15, 140, 220, 5), A(48, 33, 15, -40, 40, 5), A(48, 33, 27, 145, 215, 5), A(48, 33, 27, -35, 35, 5))
    return U(t, w)
def battery():
    b = frame(8, 28, 70, 40, 7, 6) | R(80, 38, 8, 20, 3)
    return U(b, R(19, 39, 12, 18, 2), R(35, 39, 12, 18, 2), R(51, 39, 12, 18, 2))
def wireless():
    return U(C(48, 74, 7), A(48, 74, 20, 225, 315, 6.5), A(48, 74, 36, 225, 315, 6.5), A(48, 74, 52, 228, 312, 6.5))
def music():
    heads = U(Rot(E(26, 74, 11, 8), -20, 26, 74), Rot(E(70, 64, 11, 8), -20, 70, 64))
    stems = U(L([(35, 72), (35, 22)], 5, 'flat'), L([(79, 62), (79, 12)], 5, 'flat'))
    beam = P((32.5, 18), (81.5, 8), (81.5, 20), (32.5, 30))
    return U(heads, stems, beam)
def clapper():
    board = R(12, 44, 72, 42, 4)
    top = P((12, 34), (82, 20), (84, 30), (14, 44)).buffer(0)
    for k in range(4):
        x = 22 + k * 16
        top = top - P((x, 18), (x + 7, 18), (x + 1, 48), (x - 6, 48))
    strip = R(12, 44, 72, 10) - U(*[P((18 + k * 16, 44), (25 + k * 16, 44), (19 + k * 16, 54), (12 + k * 16, 54)) for k in range(5)])
    return U(board - R(12, 44, 72, 13), gap(strip, board - R(12, 44, 72, 13), 0), top - board.buffer(3)) if False else U(board - R(12, 50, 72, 4), gap(top, board, 3))
def earbuds():
    def bud(x, flip=1):
        head = C(x, 34, 15)
        stem = L([(x + 6 * flip, 40), (x + 9 * flip, 78)], 9)
        return U(head, stem) - C(x - 4 * flip, 32, 5)
    return U(bud(28, 1), bud(68, 1))
def projector():
    b = R(8, 30, 80, 40, 8) - C(30, 50, 13) | C(30, 50, 7)
    b = b - R(52, 42, 26, 4, 2) - R(52, 52, 18, 4, 2)
    return U(b, R(16, 70, 10, 8, 2), R(70, 70, 10, 8, 2))
def vr():
    h = R(10, 28, 76, 40, 14)
    h = h - (C(48, 74, 12)) - R(18, 36, 60, 12, 5)
    side = U(R(2, 40, 8, 14, 3), R(86, 40, 8, 14, 3))
    return U(h, side)

def building():
    b = R(22, 8, 52, 80, 3)
    for i in range(3):
        for j in range(5):
            b = b - R(30 + i * 13, 16 + j * 11, 8, 6, 1)
    return b - R(42, 72, 12, 16)
def government():
    roof = P((48, 8), (88, 28), (8, 28))
    roof = roof - P((48, 15), (72, 25), (24, 25))
    beam = R(12, 32, 72, 6)
    cols = U(*[R(x, 42, 8, 32) for x in (17, 33, 55, 71)])
    base = U(R(10, 76, 76, 6), R(6, 84, 84, 6))
    return U(roof, beam, cols, base)
def factory():
    g = P((8, 88), (8, 46), (30, 32), (30, 46), (52, 32), (52, 46), (66, 36), (66, 12), (80, 12), (80, 88))
    for x in (18, 36, 54):
        g = g - R(x, 60, 10, 10, 1)
    return g - R(68, 66, 8, 22)
def store():
    aw = R(10, 12, 76, 14, 3)
    sc = U(*[C(17.6 + i * 15.2, 28, 7.6) & box(0, 26, 96, 40) for i in range(5)]) | R(10, 24, 76, 4)
    bld = R(16, 42, 64, 44, 0) - R(24, 50, 22, 18, 2) - R(54, 56, 18, 30, 2)
    return U(aw, sc, bld)
def handshake_link():
    a = Rot(frame(10, 36, 46, 24, 12, 7), -40, 33, 48)
    b = Rot(frame(40, 36, 46, 24, 12, 7), -40, 63, 48)
    cut = Rot(R(40, 40, 16, 16), 0, 48, 48)
    return U(a - b.buffer(3) | (a & b), b) if False else U(gap(a, b & box(0, 0, 51, 96), 2.5) | (a & box(48, 0, 96, 96)) - b.buffer(2.5), b - (a & box(0, 0, 48, 96)).buffer(2.5))
def ecosystem():
    sats = [(48 + 34 * math.cos(math.radians(a)), 48 + 34 * math.sin(math.radians(a))) for a in range(-90, 270, 60)]
    spokes = U(*[L([(48, 48), p], 4) for p in sats])
    nodes = U(C(48, 48, 14), *[C(x, y, 9) for x, y in sats])
    return over(spokes, nodes, 3)
def target():
    t = U(ring(44, 52, 34, 7), ring(44, 52, 20, 7), C(44, 52, 7))
    arr = U(L([(44, 52), (78, 18)], 5, 'flat'), P((72, 8), (80, 8), (80, 16), (88, 16), (88, 24), (80, 24), (72, 16)) if False else P((72, 24), (72, 12), (80, 4), (80, 16), (92, 16), (84, 24)))
    return over(t, arr, 3)
def rocket():
    body = E(48, 42, 14, 34) & box(0, 0, 96, 70)
    body = body - C(48, 34, 6)
    fins = U(P((34, 50), (22, 72), (36, 68)), P((62, 50), (74, 72), (60, 68)))
    flame = P((41, 72), (48, 90), (55, 72))
    g = U(body, gap(fins, body, 0), gap(flame, body, 3))
    return Rot(g, 40, 48, 48)
def flag():
    return U(L([(22, 8), (22, 90)], 6), P((26, 12), (80, 12), (68, 30), (80, 48), (26, 48)))
def milestones():
    line = L([(6, 66), (90, 66)], 5)
    ds = U(*[Rot(R(x - 7, 59, 14, 14, 2), 45, x, 66) for x in (18, 42)])
    pin = U(C(70, 36, 15), P((58, 45), (82, 45), (70, 62))) - C(70, 36, 6)
    mk = Rot(R(63, 59, 14, 14, 2), 45, 70, 66)
    return U(over(line, U(ds, mk), 3), pin)

def bulb():
    g = U(C(48, 38, 28), P((34, 56), (62, 56), (58, 70), (38, 70)))
    g = g - L([(40, 44), (44, 50), (48, 42), (52, 50), (56, 44)], 3.6) - L([(44, 50), (44, 62)], 3.4) - L([(52, 50), (52, 62)], 3.4)
    return U(g, R(37, 73, 22, 6, 2.5), R(40, 82, 16, 6, 2.5))
def warning():
    t = P((48, 10), (90, 84), (6, 84)).buffer(4, quad_segs=Q).buffer(-4, quad_segs=Q)
    return t - R(44.5, 36, 7, 26, 3) - C(48, 71, 4.5)
def gauge():
    arc = A(48, 62, 34, 180, 360, 12, 'flat')
    ticks = arc - U(*[Rot(R(47, 22, 2, 18), a, 48, 62) for a in (-60, -30, 0, 30, 60)])
    needle = U(L([(48, 62), (72, 36)], 6), C(48, 62, 9))
    return U(gap(ticks, needle, 3), needle, R(12, 78, 72, 6, 3) if False else None)
def globe():
    o = ring(48, 48, 38, 5.5)
    m = U(E(48, 48, 16, 38).exterior.buffer(2.6), L([(48, 10), (48, 86)], 5), L([(10, 48), (86, 48)], 5))
    lat = U(L(arcpts(48, 48, 33, 0, 360, ry=0.001), 0.1), L([(15, 30), (81, 30)], 5), L([(15, 66), (81, 66)], 5)) & C(48, 48, 38)
    return U(o, m & C(48, 48, 38), lat)
def puzzle():
    g = U(R(14, 26, 56, 56, 5), C(42, 24, 10), C(72, 54, 10)) - C(14, 54, 10)
    return g
def investment():
    coins = U(*[R(8, y, 48, 12, 6) for y in (74, 58, 42)])
    coins = U(*[R(8, y, 48, 12, 6) - R(8, y - 4, 48, 4) if False else R(8, y, 48, 12, 6) for y in (74, 58, 42)])
    up = arrow((76, 86), (76, 10), 8, 22)
    return U(coins, up)

def calendar():
    c = R(10, 16, 76, 70, 8) - R(16, 34, 64, 46, 2)
    cells = U(*[R(22 + i * 15, 40 + j * 13, 9, 8, 1.5) for i in range(4) for j in range(3)])
    rings = U(L([(30, 8), (30, 22)], 6), L([(66, 8), (66, 22)], 6))
    return U(gap(c, rings, 2.5), rings, cells)
def document():
    d = doc(18, 8, 60, 80, 18)
    d = d - P((60, 4), (60, 30), (84, 30)).buffer(1.8) | P((62, 8), (62, 26), (76, 26))
    for yy, w in ((40, 40), (52, 40), (64, 26)):
        d = d - R(28, yy, w, 5, 2)
    return d
def lock():
    b = R(16, 42, 64, 46, 7) - C(48, 60, 6) - R(45, 60, 6, 14, 2)
    sh = A(48, 42, 18, 180, 360, 8, 'flat') | L([(30, 42), (30, 44)], 8, 'flat') | L([(66, 42), (66, 44)], 8, 'flat')
    return U(b, sh)
def pin():
    return U(C(48, 36, 28), P((24, 50), (72, 50), (48, 90))).buffer(0) - C(48, 36, 11)
def truck():
    cargo = R(4, 22, 54, 46, 3)
    cab = P((62, 34), (78, 34), (90, 50), (90, 68), (62, 68)).buffer(2).buffer(-2) - P((67, 39), (76, 39), (84, 50), (67, 50))
    g = U(cargo, cab)
    for x in (20, 76):
        g = g - C(x, 70, 12) | (C(x, 70, 8) - C(x, 70, 3))
    return g
def package():
    h = P((48, 8), (86, 27), (86, 69), (48, 88), (10, 69), (10, 27))
    h = h - L([(48, 46), (48, 92)], 4) - L([(48, 46), (8, 26)], 4) - L([(48, 46), (88, 26)], 4)
    return h - P((27, 18), (65, 37), (65, 48), (58, 51), (58, 41), (20, 22))
def decision():
    stem = L([(48, 90), (48, 52)], 7, 'flat')
    left = U(L([(48, 54), (22, 28)], 7), arrowhead((14, 20), 225, 18))
    right = U(L([(48, 54), (74, 28)], 7), arrowhead((82, 20), -45, 18))
    return U(stem, left, right)
def exchange():
    return U(arrow((10, 32), (86, 32), 7, 18), arrow((86, 64), (10, 64), 7, 18))
def cycle():
    return U(arc_arrow(48, 48, 34, 195, 340, 7, 20), arc_arrow(48, 48, 34, 15, 160, 7, 20))

def shield_check():
    return shield_shape(48, 50, 70, 82) - L([(32, 50), (44, 62), (66, 38)], 8)
def presentation_board():
    s = frame(10, 12, 76, 50, 2, 5) | R(6, 10, 84, 6, 2)
    st = U(L([(48, 62), (48, 70)], 5), L([(48, 66), (30, 90)], 5), L([(48, 66), (66, 90)], 5))
    bars = U(R(24, 40, 8, 14), R(38, 32, 8, 22), R(52, 24, 8, 30), R(66, 36, 8, 18) if False else None)
    return U(s, st, bars)
def roadmap():
    path = L([(14, 84), (14, 62), (48, 62), (48, 40), (78, 40)], 6)
    dots = U(C(14, 84, 7.5), C(48, 62, 7.5), C(48, 40, 7.5))
    flg = U(L([(80, 44), (80, 8)], 5, 'flat'), P((80, 8), (94, 8), (90, 15), (94, 22), (80, 22)) if False else P((82.5, 8), (94, 8), (90, 15), (94, 22), (82.5, 22)))
    return U(over(path, dots, 2.5), flg)

ICONS = [
 # stakeholders
 ('people', 'person', '人物（汎用・性別中立）', person()),
 ('people', 'consumer', 'コンシューマ／個人顧客', badged(g_bag)),
 ('people', 'b2b-customer', 'B2B顧客／法人', badged(g_building)),
 ('people', 'operator', 'オペレーター／サポート', operator()),
 ('people', 'developer', '開発者／エンジニア', badged(g_code)),
 ('people', 'executive', '経営層／意思決定者', badged(g_case)),
 ('people', 'supplier', 'サプライヤー／ベンダー', badged(g_box)),
 ('people', 'creator', 'クリエイター', badged(g_play)),
 ('people', 'gamer', 'ゲーマー／プレイヤー', badged(g_pad)),
 ('people', 'researcher', '研究者', badged(g_flask)),
 ('people', 'analyst', 'アナリスト／データサイエンティスト', badged(g_chart)),
 ('people', 'ai-augmented-worker', 'AI活用ワーカー', badged(g_spark)),
 ('people', 'partner', 'パートナー／グローバル', badged(g_globe)),
 ('people', 'investor', '投資家／株主', badged(g_up)),
 ('people', 'employee', '社員／従業員', badged(g_id)),
 ('people', 'learner', '学習者／教育', badged(g_cap)),
 ('people', 'healthcare', '医療／ヘルスケア', badged(g_cross)),
 ('people', 'fan', 'ファン／ロイヤル顧客', badged(g_heart)),
 ('people', 'service-engineer', '保守・フィールドエンジニア', badged(g_wrench)),
 ('people', 'user-privacy', 'ユーザー保護／プライバシー', badged(g_shield)),
 ('people', 'customer-voice', '顧客の声／フィードバック', badged(g_bubble)),
 ('people', 'user-add', 'ユーザー追加／獲得', badged(g_plus)),
 ('people', 'user-verified', '承認済みユーザー', badged(g_check)),
 ('people', 'human-in-the-loop', 'ヒューマン・イン・ザ・ループ', human_loop()),
 ('people', 'pair', '2者／対話', pair()),
 ('people', 'team', 'チーム／組織', team3()),
 ('people', 'family', '家族／世帯', family()),
 ('people', 'accessibility', 'アクセシビリティ', access()),
 ('people', 'human-ai', '人とAIの協働', human_ai()),
 # AI
 ('ai', 'ai-chip', 'AIチップ／AI処理', ai_chip()),
 ('ai', 'neural-network', 'ニューラルネットワーク', neural()),
 ('ai', 'generative-ai', '生成AI', gen_ai()),
 ('ai', 'chat-ai', '対話AI／LLM', chat_ai()),
 ('ai', 'ai-agent', 'AIエージェント', robot()),
 ('ai', 'agent-task', 'エージェントによるタスク完了', agent_task()),
 ('ai', 'foundation-model', '基盤モデル／プラットフォーム層', layers()),
 ('ai', 'prompt', 'プロンプト／コマンド', prompt()),
 ('ai', 'embedding', '埋め込み／クラスタ', embedding()),
 ('ai', 'knowledge-graph', 'ナレッジグラフ', knowledge_graph()),
 ('ai', 'dataset', 'データセット／DB', database()),
 ('ai', 'server', 'サーバー／計算基盤', server()),
 ('ai', 'cloud', 'クラウド', cloud()),
 ('ai', 'cloud-ai', 'クラウドAI', cloud_ai()),
 ('ai', 'edge-ai', 'エッジAI', edge_ai()),
 ('ai', 'vision-ai', '画像認識／センシング', vision_ai()),
 ('ai', 'voice-ai', '音声AI／音声認識', voice()),
 ('ai', 'responsible-ai', '責任あるAI／倫理', scales()),
 ('ai', 'data-security', 'データ保護／セキュリティ', shield_lock()),
 ('ai', 'robot-arm', 'ロボティクス／自動化', robot_arm()),
 ('ai', 'analytics', '分析／インサイト', analytics()),
 ('ai', 'workflow', 'ワークフロー／パイプライン', workflow()),
 ('ai', 'doc-search', '文書検索／RAG', doc_search()),
 ('ai', 'api', 'API／接続', connector()),
 # electronics
 ('device', 'tv', 'テレビ', tv()),
 ('device', 'monitor', 'モニター／ディスプレイ', monitor()),
 ('device', 'smartphone', 'スマートフォン', smartphone()),
 ('device', 'camera', 'カメラ（ミラーレス）', camera()),
 ('device', 'lens', '交換レンズ', lens()),
 ('device', 'video-camera', 'ビデオカメラ／映像制作', video_cam()),
 ('device', 'image-sensor', 'イメージセンサー', image_sensor()),
 ('device', 'wafer', '半導体ウェハー', wafer()),
 ('device', 'speaker', 'スピーカー', speaker()),
 ('device', 'microphone', 'マイク', microphone()),
 ('device', 'earbuds', 'ワイヤレスイヤホン', earbuds()),
 ('device', 'gamepad', 'ゲームコントローラー', gamepad()),
 ('device', 'xr-headset', 'XRヘッドセット', vr()),
 ('device', 'projector', 'プロジェクター', projector()),
 ('device', 'smartwatch', 'ウェアラブル', watch()),
 ('device', 'drone', 'ドローン', drone()),
 ('device', 'car', 'モビリティ／EV', car()),
 ('device', 'antenna', '通信／5G', antenna()),
 ('device', 'wireless', 'ワイヤレス／IoT', wireless()),
 ('device', 'battery', 'バッテリー／電力', battery()),
 ('device', 'music', '音楽', music()),
 ('device', 'film', '映画／映像コンテンツ', clapper()),
 # business
 ('biz', 'enterprise', '企業／本社', building()),
 ('biz', 'government', '行政／規制当局', government()),
 ('biz', 'factory', '工場／製造', factory()),
 ('biz', 'store', '店舗／リテール', store()),
 ('biz', 'logistics', '物流', truck()),
 ('biz', 'product', '製品／パッケージ', package()),
 ('biz', 'alliance', '提携／連携', handshake_link()),
 ('biz', 'ecosystem', 'エコシステム', ecosystem()),
 ('biz', 'exchange', '相互の価値交換', exchange()),
 ('biz', 'cycle', '循環／継続改善', cycle()),
 ('biz', 'decision', '分岐／意思決定', decision()),
 ('biz', 'target', '目標／ターゲット', target()),
 ('biz', 'roadmap', 'ロードマップ', roadmap()),
 ('biz', 'milestone', 'マイルストーン', milestones()),
 ('biz', 'flag', '達成／旗', flag()),
 ('biz', 'launch', 'ローンチ／立ち上げ', rocket()),
 ('biz', 'idea', 'アイデア', bulb()),
 ('biz', 'risk', 'リスク／注意', warning()),
 ('biz', 'kpi', 'KPI／パフォーマンス', gauge()),
 ('biz', 'investment', '投資／成長', investment()),
 ('biz', 'global', 'グローバル', globe()),
 ('biz', 'integration', '統合／組み合わせ', puzzle()),
 ('biz', 'compliance', 'コンプライアンス／安全', shield_check()),
 ('biz', 'security', 'セキュリティ／機密', lock()),
 ('biz', 'location', '拠点／ロケーション', pin()),
 ('biz', 'schedule', 'スケジュール', calendar()),
 ('biz', 'report', 'レポート／文書', document()),
 ('biz', 'presentation', 'プレゼン／報告', presentation_board()),
]

# ---------- daily life ----------
def wave(x, y0, y1, amp=3, w=4):
    return L([(x + amp * math.sin((y - y0) / (y1 - y0) * 2 * math.pi), y) for y in [y0 + (y1 - y0) * i / 30 for i in range(31)]], w)
def zz(x, y, s, w=3):
    return L([(x, y), (x + s, y), (x, y + s), (x + s, y + s)], w, 'square', 'mitre')
def l_alarm():
    face = U(ring(48, 54, 28, 7), L([(48, 54), (48, 38)], 5), L([(48, 54), (60, 60)], 5))
    bells = U(C(20, 22, 13), C(76, 22, 13)) - C(48, 54, 36)
    feet = U(L([(30, 76), (22, 88)], 6), L([(66, 76), (74, 88)], 6))
    return U(face, bells, gap(feet, C(48, 54, 31.5), 0))
def l_sunrise():
    sun = C(48, 64, 20) & box(0, 0, 96, 58)
    rays = U(*[Rot(L([(48, 30), (48, 18)], 5), a, 48, 64) for a in (-70, -35, 0, 35, 70)])
    return U(sun, rays, L([(8, 68), (88, 68)], 6), L([(26, 80), (70, 80)], 6))
def l_sleep():
    frame_ = U(L([(10, 30), (10, 88)], 7, 'flat'), R(10, 64, 78, 12, 2), L([(84, 76), (84, 88)], 7, 'flat'))
    head = C(26, 52, 9)
    blanket = R(40, 46, 48, 20, 6)
    z = U(zz(56, 14, 10), zz(72, 26, 7, 2.6))
    return U(frame_, head, gap(blanket, frame_, 0), z)
def l_night():
    moon = C(44, 52, 32) - C(62, 38, 27)
    return U(moon, sparkle(70, 62, 9), sparkle(80, 30, 6), sparkle(56, 14, 5))
def l_bath():
    tub = U(R(6, 50, 84, 8, 3), (R(12, 40, 72, 40, 14) & box(0, 58, 96, 96)))
    tub = gap(tub, R(6, 50, 84, 8, 3), 0)
    tub = U(R(6, 50, 84, 8, 3), R(12, 60, 72, 20, 10) & box(0, 60, 96, 96) | R(12, 60, 72, 8))
    feet = U(L([(24, 82), (20, 90)], 5), L([(72, 82), (76, 90)], 5))
    head = C(38, 36, 10)
    bub = U(C(62, 40, 6), C(74, 30, 4.5), C(68, 18, 3.5))
    tap = L([(12, 48), (12, 18), (24, 18), (24, 24)], 5)
    return U(tub, feet, head, bub, tap)
def l_shower():
    pipe = L([(18, 90), (18, 14), (46, 14), (46, 22)], 6)
    head = P((34, 22), (58, 22), (66, 36), (26, 36)).buffer(2).buffer(-2)
    drops = U(*[L([(x, y), (x + dx, y + 10)], 4) for x, y, dx in ((32, 46, -3), (46, 46, 0), (60, 46, 3), (28, 64, -3), (46, 64, 0), (64, 64, 3), (40, 80, -1), (54, 80, 1))])
    return U(pipe, head, drops)
def l_dress():
    return P((32, 14), (42, 14), (48, 22), (54, 14), (64, 14), (90, 32), (80, 48), (70, 42), (70, 86), (26, 86), (26, 42), (16, 48), (6, 32)).buffer(3).buffer(-3)
def l_meal():
    plate = U(ring(50, 50, 22, 5), C(50, 50, 13))
    fork = U(L([(14, 40), (14, 86)], 5), L([(8, 12), (8, 30)], 3.6), L([(14, 12), (14, 30)], 3.6), L([(20, 12), (20, 30)], 3.6), R(5.5, 28, 17, 8, 4) | (C(14, 34, 8.5) & box(0, 30, 96, 96)))
    knife = U(P((84, 12), (90, 20), (90, 52), (82, 52), (82, 14)).buffer(1), L([(86, 52), (86, 86)], 6))
    return U(plate, fork, knife)
def l_washoku():
    rim = R(8, 48, 80, 6, 3)
    bowl = C(48, 50, 34) & box(0, 54, 80 + 16, 80)
    foot = R(36, 82, 24, 6, 2)
    rice = C(44, 50, 20) & box(0, 0, 96, 44)
    sticks = U(L([(56, 40), (90, 12)], 4.5), L([(62, 42), (94, 20)], 4.5))
    return U(rim, gap(bowl, rim, 0), foot, gap(rice, sticks, 3), sticks)

def l_cook():
    body = R(16, 46, 64, 38, 10) | R(16, 46, 64, 12)
    lid = R(10, 36, 76, 6, 3)
    knob = R(40, 28, 16, 6, 2)
    handles = U(L([(6, 54), (16, 54)], 6), L([(80, 54), (90, 54)], 6))
    steam = U(wave(28, 6, 26), wave(68, 6, 26))
    return U(body, lid, knob, handles, steam)
def l_home():
    h = P((48, 8), (90, 44), (80, 44), (80, 88), (16, 88), (16, 44), (6, 44)).buffer(1.5).buffer(-1.5)
    return h - R(40, 60, 16, 28, 2) - R(60, 54, 10, 10, 1)
def sofa_shape():
    back = R(18, 28, 60, 30, 8)
    arms = U(R(6, 44, 16, 32, 6), R(74, 44, 16, 32, 6))
    seat = R(22, 58, 52, 18, 4)
    legs = U(L([(14, 76), (14, 86)], 6), L([(82, 76), (82, 86)], 6))
    return U(gap(back, U(arms, seat), 3), arms, gap(seat, arms, 3), legs)
def l_relax(): return sofa_shape()
def l_living():
    tv = U(frame(22, 4, 52, 32, 3, 5), L([(48, 36), (48, 40)], 4))
    sofa = T(S(sofa_shape(), 0.62, 48, 88), 0, 2)
    return U(tv, sofa)
def l_commute():
    body = R(20, 8, 56, 68, 12) - R(28, 18, 40, 24, 4) - C(33, 58, 5) - C(63, 58, 5) - R(40, 54, 16, 6, 2)
    legs = U(L([(30, 78), (20, 90)], 5), L([(66, 78), (76, 90)], 5))
    return U(body, legs)
def l_drive():
    return U(ring(48, 48, 36, 8), C(48, 54, 10), L([(14, 44), (48, 54), (82, 44)], 8), L([(48, 54), (48, 82)], 8))
def l_run():
    return U(C(62, 14, 8.5), L([(58, 28), (46, 54)], 9), L([(56, 32), (42, 42), (30, 36)], 7), L([(56, 32), (68, 44), (80, 38)], 7),
             L([(46, 54), (60, 68), (54, 88)], 8), L([(46, 54), (34, 70), (16, 70)], 8))
def l_fitness():
    g = U(L([(22, 48), (74, 48)], 6), R(22, 24, 10, 48, 3), R(10, 32, 10, 32, 3), R(64, 24, 10, 48, 3), R(76, 32, 10, 32, 3))
    return Rot(g, 35, 48, 48)
def l_shopping():
    basket = P((24, 24), (88, 24), (80, 58), (30, 58))
    basket = basket - R(44, 24, 3.5, 34) - R(60, 24, 3.5, 34) - R(20, 39, 70, 3.5)
    handle = L([(6, 14), (16, 14), (30, 68), (82, 68)], 5)
    return U(basket, handle, C(36, 82, 6.5), C(74, 82, 6.5))
def l_wfh():
    p = person(48, -10, 0.66)
    lap = R(20, 48, 56, 34, 4) - C(48, 65, 4)
    base = L([(10, 86), (86, 86)], 5)
    return U(gap(p, lap, 4), lap, base)
def l_read():
    left = P((8, 22), (24, 18), (45, 24), (45, 84), (24, 78), (8, 82))
    right = affinity.scale(left, -1, 1, origin=(48, 48))
    lines = U(*[L([(16, y), (36, y + 2)], 3) for y in (34, 46, 58)])
    return U(left - lines, right - affinity.scale(lines, -1, 1, origin=(48, 48)))
def l_listen():
    p = person(48)
    band = A(48, 27, 23, 200, 340, 5)
    cups = U(R(19, 18, 10, 20, 4.5), R(67, 18, 10, 20, 4.5))
    return over(p, U(band, cups), 3)
def l_videocall():
    fr = frame(6, 10, 84, 60, 5, 5)
    p = T(S(person(48), 0.5, 48, 88), 0, -23)
    return U(fr, p, R(40, 70, 16, 8), R(26, 78, 44, 6, 3))
def l_laundry():
    b = R(16, 6, 64, 84, 8) - R(16, 24, 64, 3) - C(28, 15, 3) - C(38, 15, 3) - R(52, 13, 18, 4, 2)
    b = b - ring(48, 58, 19, 4)
    return b - wave(48, 48, 68, 0, 0.1) if False else b - L([(36, 60 + 3 * math.sin(0))] + [(36 + i, 60 + 3 * math.sin(i / 24 * 2 * math.pi)) for i in range(25)], 3)
def l_clean():
    handle = L([(78, 8), (52, 48)], 6)
    head = P((40, 44), (62, 56), (50, 88), (10, 72)).buffer(2).buffer(-2)
    head = head - U(*[L([(48 - k * 9, 56 - k * 5 + 8), (40 - k * 9 - 4, 84 - k * 4)], 3) for k in range(1, 4)])
    band = P((40, 44), (62, 56), (58, 64), (36, 52))
    return U(handle, gap(head, band, 2.5), band)
def l_childcare():
    hood = C(44, 40, 30) & box(0, 0, 44, 40)
    basket = (C(44, 44, 30) & box(0, 44, 96, 96)) | R(14, 44, 60, 4)
    handle = L([(74, 46), (80, 20), (90, 20)], 5)
    wheels = U(C(26, 84, 7), C(62, 84, 7))
    return U(hood, basket, handle, gap(wheels, basket, 0))
def l_pet():
    pad = U(E(48, 66, 22, 17), E(48, 56, 15, 12))
    toes = U(Rot(E(22, 42, 8, 11), 20, 22, 42), E(38, 24, 8.5, 11.5), E(58, 24, 8.5, 11.5), Rot(E(74, 42, 8, 11), -20, 74, 42))
    return U(pad, toes)
def l_travel():
    body = R(14, 30, 68, 54, 8) - R(30, 30, 4, 54) - R(62, 30, 4, 54)
    handle = frame(34, 12, 28, 22, 6, 6) - box(0, 30, 96, 96)
    return U(body, handle, C(26, 88, 4), C(70, 88, 4))
def l_health():
    heart = U(C(31, 36, 21), C(65, 36, 21), P((12.5, 46), (83.5, 46), (48, 86))).buffer(2).buffer(-2)
    pulse = L([(0, 52), (26, 52), (34, 38), (46, 66), (56, 44), (62, 52), (96, 52)], 5)
    return heart - pulse
def l_park():
    crown = U(C(48, 32, 22), C(30, 46, 16), C(66, 46, 16))
    trunk = U(R(44, 54, 8, 34), L([(48, 70), (60, 60)], 5))
    return U(gap(crown, trunk, 0), trunk & box(0, 58, 96, 96) | R(44, 54, 8, 34), L([(26, 88), (70, 88)], 5))
def glass(x):
    cup = (C(x, 28, 14) & box(0, 28, 96, 96)) | R(x - 14, 10, 28, 18)
    return U(cup - R(x - 14, 20, 28, 3), L([(x, 40), (x, 70)], 4.5), L([(x - 11, 72), (x + 11, 72)], 5))

def l_cheers():
    a = Rot(glass(23), 9, 23, 72)
    b = Rot(glass(73), -9, 73, 72)
    return U(gap(a, b, 3), b, sparkle(48, 8, 6))

def l_photo():
    fr = frame(8, 16, 80, 64, 6, 6)
    mt = P((14, 74), (38, 44), (52, 60), (62, 50), (82, 74))
    return U(fr, mt, C(66, 32, 7))

# ---------- business domains ----------
def aperture(cx, cy, r, w=2.6):
    cuts = []
    for k in range(6):
        t = math.radians(k * 60 + 15)
        p = (cx + r * math.cos(t), cy + r * math.sin(t))
        d = t + math.radians(120)
        q = (p[0] + r * 1.25 * math.cos(d), p[1] + r * 1.25 * math.sin(d))
        cuts.append(L([p, q], w, 'flat'))
    return U(*cuts)
def d_game():
    body = U(R(10, 26, 76, 30, 15), Rot(E(24, 58, 12, 22), 22, 24, 58), Rot(E(72, 58, 12, 22), -22, 72, 58))
    body = body - R(18, 38, 18, 6, 1.5) - R(24, 32, 6, 18, 1.5)
    for (x, y) in ((70, 33), (78, 41), (62, 41), (70, 49)):
        body = body - C(x, y, 3.6)
    for x in (38, 58):
        body = body - C(x, 56, 6.5) | C(x, 56, 3.5)
    return body
def d_cloud_game():
    sil = U(R(10, 26, 76, 30, 15), Rot(E(24, 58, 12, 22), 22, 24, 58), Rot(E(72, 58, 12, 22), -22, 72, 58))
    f = lambda g: T(S(g, 0.5, 48, 48), 2, 12)
    detail = U(R(18, 38, 18, 6, 1.5), R(24, 32, 6, 18, 1.5), *[C(x, y, 3.6) for (x, y) in ((70, 33), (78, 41), (62, 41), (70, 49))])
    return U(cloud() - f(sil), f(detail.buffer(1.5)))

def d_music():
    disc = C(40, 56, 34) - ring(40, 56, 27, 2.2) - ring(40, 56, 21, 2.2) - ring(40, 56, 13, 3) - C(40, 56, 3)
    note = U(Rot(E(72, 40, 9, 7), -20, 72, 40), L([(80, 38), (80, 8)], 5, 'flat'), L([(80, 9), (90, 18), (88, 28)], 4.5))
    return U(gap(disc, note, 4), note)
def d_live():
    stage = R(6, 72, 84, 14, 3)
    perf = T(S(person(48), 0.5, 48, 88), 0, -18)
    lamps = U(Rot(R(6, 6, 16, 10, 3), 35, 14, 11), Rot(R(74, 6, 16, 10, 3), -35, 82, 11))
    rays = U(L([(24, 22), (34, 34)], 4), L([(20, 26), (24, 40)], 4), L([(72, 22), (62, 34)], 4), L([(76, 26), (72, 40)], 4))
    return U(stage, gap(perf, stage, 3), lamps, rays)
def d_movie():
    reel = C(40, 42, 32) - C(40, 42, 4)
    for k in range(5):
        t = math.radians(k * 72 - 90)
        reel = reel - C(40 + 17 * math.cos(t), 42 + 17 * math.sin(t), 7)
    strip = R(44, 68, 50, 18, 2)
    for x in (52, 64, 76, 88):
        strip = strip - R(x - 3, 71, 6, 4, 1) - R(x - 3, 79, 6, 4, 1)
    return U(reel, gap(strip, reel, 3))

def d_animation():
    s_ = R(4, 22, 88, 52, 4)
    for x in range(10, 92, 10):
        s_ = s_ - R(x - 2, 25, 4, 5, 1) - R(x - 2, 66, 4, 5, 1)
    balls = []
    for i, (x, by) in enumerate(((19, 40), (48, 56), (77, 44))):
        s_ = s_ - R(x - 12, 33, 24, 30, 2)
        balls.append(C(x, by, 6))
    return U(s_, *balls, R(7, 59, 82, 0.01) if False else None) | U(*[R(x - 12, 60, 24, 3) for x in (19, 48, 77)])
def d_streaming():
    play = P((38, 30), (64, 48), (38, 66)).buffer(4, quad_segs=Q)
    waves = U(A(48, 48, 26, 140, 220, 5.5), A(48, 48, 26, -40, 40, 5.5), A(48, 48, 40, 145, 215, 5.5), A(48, 48, 40, -35, 35, 5.5))
    return U(play, waves)
def d_tv():
    scr = R(6, 12, 84, 56, 5) - R(12, 18, 72, 44, 2)
    pic = U(P((16, 58), (36, 32), (50, 48), (60, 40), (80, 58)), C(70, 28, 6))
    return U(scr, pic, R(40, 70, 16, 6), R(24, 78, 48, 6, 3))
def d_sound():
    spk = P((10, 36), (26, 36), (46, 18), (46, 78), (26, 60), (10, 60)).buffer(2).buffer(-2)
    waves = U(A(48, 48, 14, -45, 45, 6), A(48, 48, 27, -45, 45, 6), A(48, 48, 40, -45, 45, 6))
    return U(spk, waves)
def d_headphones():
    band = A(48, 50, 34, 180, 360, 7, 'flat')
    cups = U(R(8, 46, 20, 36, 8), R(68, 46, 20, 36, 8))
    pads = U(R(26, 52, 6, 24, 2), R(64, 52, 6, 24, 2))
    return U(band, cups, pads)
def d_immersive():
    p = T(S(person(48), 0.6, 48, 88), 0, -4)
    arcs = U(*[A(48, 54, r, a0, a1, 5.5) for r in (32, 44) for (a0, a1) in ((145, 215), (-35, 35))])
    return U(p, arcs)

def d_camera():
    body = U(R(6, 28, 84, 52, 8), R(14, 18, 26, 14, 3), R(64, 22, 14, 8, 2))
    body = body - C(54, 54, 22) | (C(54, 54, 17) - aperture(54, 54, 17)) - C(54, 54, 3) - R(28, 28, 3, 52)
    return body
def d_broadcast():
    body = R(16, 24, 44, 26, 5)
    lens = R(62, 28, 24, 18, 3)
    vf = U(R(18, 12, 22, 10, 2), L([(44, 18), (58, 18), (58, 22)], 4))
    legs = U(L([(38, 54), (22, 90)], 5), L([(38, 54), (38, 90)], 5), L([(38, 54), (54, 90)], 5), R(28, 50, 20, 6, 2))
    return U(body, lens, vf, gap(legs, body, 0))
def d_vprod():
    wall = R(4, 6, 88, 50, 3) - P((10, 50), (34, 22), (48, 38), (60, 28), (86, 50)) - C(72, 20, 5)
    cam = U(R(30, 64, 26, 14, 3), R(57, 67, 9, 8, 1.5))
    legs = U(L([(42, 78), (32, 92)], 4), L([(42, 78), (52, 92)], 4))
    return U(wall, cam, legs)
def d_sensing():
    chip = R(16, 16, 64, 64, 7) - C(48, 48, 22)
    pins = []
    for k in (30, 42, 54, 66):
        pins += [L([(k, 6), (k, 14)], 4), L([(k, 82), (k, 90)], 4), L([(6, k), (14, k)], 4), L([(82, k), (90, k)], 4)]
    ap = C(48, 48, 18) - aperture(48, 48, 18)
    return U(chip, ap, *pins)
def car_front():
    b = U(R(14, 48, 68, 26, 8), P((24, 50), (32, 30), (64, 30), (72, 50)).buffer(3).buffer(-3))
    b = b - P((32, 46), (37, 35), (59, 35), (64, 46)) - R(20, 56, 12, 6, 3) - R(64, 56, 12, 6, 3) - R(38, 62, 20, 4, 2)
    return U(b, R(16, 74, 12, 10, 2), R(68, 74, 12, 10, 2))
def d_auto_sensing():
    c = T(car_front(), 0, 6)
    arcs = U(A(48, 30, 14, 215, 325, 5), A(48, 30, 25, 220, 320, 5))
    return U(c, arcs - box(0, 32, 96, 96))
def d_mobility():
    return badge(T(S(car(), 0.9, 48, 48), -6, 6), lambda x, y: P((x + 3, y - 12), (x - 7, y + 2), (x - 1, y + 2), (x - 3, y + 12), (x + 7, y - 2), (x + 1, y - 2)), (72, 24), 18)
def d_mobile():
    ph = R(18, 10, 38, 76, 8) - R(23, 18, 28, 58, 2)
    waves = U(A(56, 30, 14, -60, 20, 5), A(56, 30, 26, -55, 15, 5))
    return U(ph, waves - R(18, 10, 40, 76, 8).buffer(3))
def d_stadium():
    bowl = U(E(48, 56, 42, 20), box(6, 56, 90, 66), E(48, 66, 42, 20)) - E(48, 56, 30, 12)
    field = E(48, 56, 25, 9.5) - L([(48, 44), (48, 68)], 2.2) - ring(48, 56, 4, 2)
    poles = U(L([(10, 14), (10, 44)], 4), L([(86, 14), (86, 44)], 4), R(2, 6, 16, 9, 2), R(78, 6, 16, 9, 2))
    return U(bowl, field, gap(poles, bowl, 2.5))
def d_tracking():
    ball = C(70, 32, 13) - A(52, 20, 16, -10, 70, 2.6) - A(88, 44, 16, 170, 250, 2.6)
    trail = U(*[C(8 + i * 9.5, 84 - 34 * math.sin(i / 6 * math.pi * 0.62) - i * 2, 3.2 - i * 0.1) for i in range(6)])
    ret = U(L([(50, 20), (50, 12), (58, 12)], 4), L([(82, 12), (90, 12), (90, 20)], 4), L([(50, 44), (50, 52), (58, 52)], 4), L([(82, 52), (90, 52), (90, 44)], 4))
    return U(ball, trail, ret)
def d_insurance():
    can = (C(48, 42, 38) & box(0, 0, 96, 42))
    for x in (22, 48, 74):
        can = can - C(x, 44, 7)
    tip = L([(48, 4), (48, 0)], 4)
    fam = U(T(S(person(48), 0.48, 48, 88), -14, 0), T(S(person(48), 0.36, 48, 88), 16, 0))
    return U(can, fam)
def d_payment():
    card = R(6, 20, 84, 54, 7) - R(6, 30, 84, 9) - R(16, 50, 14, 11, 2)
    wav = U(A(60, 56, 7, -50, 50, 3.6), A(60, 56, 14, -45, 45, 3.6))
    return card - wav

def d_savings():
    body = U(E(46, 56, 32, 24), R(72, 48, 12, 14, 4), P((26, 38), (32, 22), (42, 34)))
    body = body - R(38, 38, 16, 4, 2) - C(62, 48, 3)
    legs = U(R(24, 72, 10, 14, 3), R(56, 72, 10, 14, 3))
    coin = ring(46, 16, 8, 4) if False else C(46, 16, 9) - R(44, 10, 4, 12, 2)
    return U(body, legs, gap(coin, body, 0))
def leaf(cx, cy, l, w, ang):
    d = (l * l / 4 - w * w / 4) / w
    r = d + w / 2
    g = C(cx, cy - d, r) & C(cx, cy + d, r)
    return Rot(g, ang, cx, cy)
def d_asset():
    coins = U(R(16, 76, 64, 12, 6), R(20, 62, 56, 12, 6))
    stem = L([(48, 60), (48, 30)], 5, 'flat')
    leaves = U(leaf(30, 30, 34, 16, -30), leaf(66, 22, 38, 18, 30))
    return U(coins, stem, leaves)
def d_medical():
    base = R(12, 82, 64, 6, 3)
    arm = L([(64, 82), (64, 46), (52, 30)], 9)
    tube = Rot(U(R(28, 12, 16, 42, 4), R(30, 4, 12, 10, 2)), -28, 36, 33)
    stage = R(18, 64, 46, 6, 2)
    obj = R(36, 52, 8, 8, 1)
    return U(base, arm, gap(tube, arm, 3), stage, obj)
def d_robot_pet():
    body = R(14, 38, 54, 26, 12)
    head = R(58, 16, 32, 24, 9) - C(80, 28, 4)
    ear = P((60, 18), (64, 4), (72, 16))
    legs = U(*[R(x - 4, 66, 8, 18, 2) | R(x - 5, 82, 11, 6, 2.5) for x in (22, 34, 50, 62)])
    tail = L([(16, 42), (6, 30)], 5)
    return U(gap(body, head, 3), head, ear, legs, tail)

def d_themepark():
    wheel = U(ring(48, 38, 28, 4.5), *[Rot(L([(48, 38), (48, 10)], 2.6), a, 48, 38) for a in range(0, 360, 45)], C(48, 38, 5))
    gond = U(*[C(48 + 30 * math.cos(math.radians(a)), 38 + 30 * math.sin(math.radians(a)), 5.5) for a in range(0, 360, 45)])
    frame_ = U(L([(48, 38), (28, 86)], 5), L([(48, 38), (68, 86)], 5), L([(14, 88), (82, 88)], 5))
    return U(gap(wheel, gond, 2), gond, gap(frame_, gond, 2))
def d_satellite():
    body = R(38, 36, 20, 24, 3)
    pan = lambda x: R(x, 38, 26, 20, 1) - R(x + 12, 38, 2, 20) - R(x, 47, 26, 2)
    link = U(L([(32, 48), (38, 48)], 3.5), L([(58, 48), (64, 48)], 3.5))
    g = Rot(U(body, pan(6), pan(64), link), -35, 48, 46)
    sig = U(A(48, 46, 26, 22, 68, 4.5), A(48, 46, 38, 25, 65, 4.5))
    return U(g, sig)

DOMAIN = [
 ('domain', 'game', 'ゲーム', d_game()),
 ('domain', 'cloud-gaming', 'クラウドゲーム／ネットワークサービス', d_cloud_game()),
 ('domain', 'music', '音楽', d_music()),
 ('domain', 'live-entertainment', 'ライブエンタテインメント', d_live()),
 ('domain', 'movie', '映画', d_movie()),
 ('domain', 'animation', 'アニメーション', d_animation()),
 ('domain', 'streaming', '配信／ストリーミング', d_streaming()),
 ('domain', 'tv-home', 'テレビ／ホームエンタテインメント', d_tv()),
 ('domain', 'sound', 'サウンド／オーディオ', d_sound()),
 ('domain', 'headphones', 'ヘッドホン', d_headphones()),
 ('domain', 'immersive-audio', '立体音響', d_immersive()),
 ('domain', 'imaging', 'カメラ／イメージング', d_camera()),
 ('domain', 'broadcast', '放送・業務用映像', d_broadcast()),
 ('domain', 'virtual-production', 'バーチャルプロダクション', d_vprod()),
 ('domain', 'mobile', 'モバイル／通信', d_mobile()),
 ('domain', 'sensing', 'イメージング＆センシング', d_sensing()),
 ('domain', 'automotive-sensing', '車載センシング', d_auto_sensing()),
 ('domain', 'mobility', 'モビリティ／EV', d_mobility()),
 ('domain', 'sports-venue', 'スポーツエンタテインメント', d_stadium()),
 ('domain', 'sports-tracking', 'スポーツ判定・トラッキング', d_tracking()),
 ('domain', 'location-entertainment', 'ロケーションエンタテインメント', d_themepark()),
 ('domain', 'robotics', 'エンタテインメントロボット', d_robot_pet()),
 ('domain', 'medical', 'メディカル', d_medical()),
 ('domain', 'space', '宇宙／衛星', d_satellite()),
 ('domain', 'insurance', '保険', d_insurance()),
 ('domain', 'banking', '銀行／預金', d_savings()),
 ('domain', 'payment', '決済', d_payment()),
 ('domain', 'asset-management', '資産形成', d_asset()),
]
ICONS += DOMAIN
ICONS += [
 ('life', 'wake-up', '起床／目覚まし', l_alarm()),
 ('life', 'morning', '朝／日の出', l_sunrise()),
 ('life', 'dressing', '身支度／着替え', l_dress()),
 ('life', 'meal', '食事', l_meal()),
 ('life', 'washoku', 'ごはん／和食', l_washoku()),
 ('life', 'cooking', '料理', l_cook()),
 ('life', 'commute', '通勤・通学', l_commute()),
 ('life', 'drive', '運転／ドライブ', l_drive()),
 ('life', 'work-from-home', '在宅ワーク', l_wfh()),
 ('life', 'video-call', 'ビデオ通話', l_videocall()),
 ('life', 'reading', '読書／学習', l_read()),
 ('life', 'listening', '音楽を聴く', l_listen()),
 ('life', 'shopping', '買い物', l_shopping()),
 ('life', 'running', 'ランニング／運動', l_run()),
 ('life', 'fitness', 'フィットネス', l_fitness()),
 ('life', 'park', '公園／アウトドア', l_park()),
 ('life', 'travel', '旅行', l_travel()),
 ('life', 'photo', '写真／思い出', l_photo()),
 ('life', 'socializing', '乾杯／交流', l_cheers()),
 ('life', 'home', '自宅', l_home()),
 ('life', 'relax', 'くつろぎ', l_relax()),
 ('life', 'tv-time', 'テレビ視聴', l_living()),
 ('life', 'laundry', '洗濯', l_laundry()),
 ('life', 'cleaning', '掃除', l_clean()),
 ('life', 'childcare', '子育て', l_childcare()),
 ('life', 'pet', 'ペット', l_pet()),
 ('life', 'health', '健康', l_health()),
 ('life', 'bath', '入浴', l_bath()),
 ('life', 'shower', 'シャワー', l_shower()),
 ('life', 'night', '夜', l_night()),
 ('life', 'sleep', '睡眠', l_sleep()),
]

def to_path(g):
    from shapely import make_valid
    g = g if g.is_valid else make_valid(g)
    polys = [g] if isinstance(g, Polygon) else list(getattr(g, 'geoms', []))
    out = []
    for p in polys:
        if not isinstance(p, Polygon) or p.is_empty: continue
        p = p.simplify(0.05)
        for ringc in [p.exterior] + list(p.interiors):
            cs = list(ringc.coords)[:-1]
            out.append('M' + ' L'.join(f'{x:.2f} {y:.2f}' for x, y in cs) + 'Z')
    return ''.join(out)

if __name__ == '__main__':
    od = '/mnt/user-data/outputs/icons/svg'
    os.makedirs(od, exist_ok=True)
    meta = []
    for i, (cat, name, ja, g) in enumerate(ICONS):
        d = to_path(g)
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96"><path fill="#000000" fill-rule="evenodd" d="{d}"/></svg>'
        fn = f'{cat}_{name}.svg'
        open(os.path.join(od, fn), 'w').write(svg)
        meta.append({'file': fn, 'cat': cat, 'name': name, 'ja': ja})
    json.dump(meta, open('/home/claude/icons/meta.json', 'w'), ensure_ascii=False, indent=1)
    print(len(meta))
