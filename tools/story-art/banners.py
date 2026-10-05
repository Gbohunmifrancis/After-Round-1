"""Clan banners (512x768, a cloth hanging from a carved pole) and emblem medallions (128x128).

The emblems are invented for the game: a dye pot, a pouring crucible, a palm and calabash, a wind-swept sun,
a canoe on the tide and a split kola nut on a road.
"""
import math
import numpy as np
from PIL import Image
from sculpt import Sculpt, M, clay, glaze, metal, wood, cloth, bez, hexc, smoothstep, ramp, fbm, F32
from figures import shade_hex, mix_hex
from gods import spiral

CLANS = [
    dict(id="clan-indigo", name="Indigo Clan", color="#3B4BA8", light="#cfe0ff", trim=["#f4ebd0", "#1d2766", "#8fb0f5"], emblem="pot"),
    dict(id="clan-bronze", name="Bronze Clan", color="#B07A3A", light="#ffe8b0", trim=["#3a1d0a", "#f6c744", "#d8432b"], emblem="crucible"),
    dict(id="clan-palmwine", name="Palm-Wine Clan", color="#2E8B57", light="#f4ebd0", trim=["#f6c744", "#123d26", "#f05d4e"], emblem="palm"),
    dict(id="clan-harmattan", name="Harmattan Clan", color="#C9A25C", light="#fff4d8", trim=["#7a4a1a", "#f4ebd0", "#b2443a"], emblem="wind"),
    dict(id="clan-creek", name="Creek Clan", color="#1F8A8A", light="#e0fff8", trim=["#0d3d40", "#f6c744", "#f4ebd0"], emblem="canoe"),
    dict(id="clan-kola", name="Kola Clan", color="#B2443A", light="#fff0dc", trim=["#3a0d0a", "#f6c744", "#2e8b57"], emblem="kola"),
]


def emblem_mask(S, kind, cx, cy, r):
    """The emblem as a soft mask (drawn in the canvas' coordinates), radius r."""
    P = S.pen()
    if kind == "pot":
        P.ellipse(cx, cy + 0.25 * r, 0.62 * r, 0.5 * r)
        P.rect(cx - 0.3 * r, cy - 0.3 * r, cx + 0.3 * r, cy - 0.05 * r)
        P.rect(cx - 0.42 * r, cy - 0.38 * r, cx + 0.42 * r, cy - 0.24 * r, r=0.05 * r)
        for k, dx in enumerate((-0.32, 0, 0.32)):
            y = cy - (0.62 + 0.12 * (k == 1)) * r
            P.circle(cx + dx * r, y, 0.1 * r)
            P.poly([(cx + dx * r - 0.1 * r, y), (cx + dx * r, y - 0.24 * r), (cx + dx * r + 0.1 * r, y)])
        m = P.a()
        hole = S.pen().ellipse(cx, cy + 0.3 * r, 0.32 * r, 0.24 * r).a() - S.pen().ellipse(cx, cy + 0.3 * r, 0.2 * r, 0.13 * r).a()
        return np.clip(m - np.clip(hole, 0, 1), 0, 1)
    if kind == "crucible":
        a = math.radians(-30)
        def R(x, y): return (cx - 0.15 * r + x * math.cos(a) - y * math.sin(a), cy - 0.25 * r + x * math.sin(a) + y * math.cos(a))
        P.poly([R(-0.45 * r, -0.3 * r), R(0.45 * r, -0.3 * r), R(0.35 * r, 0.3 * r), R(-0.35 * r, 0.3 * r)])
        P.line([R(-0.45 * r, 0.0), R(-0.85 * r, 0.05 * r)], 0.14 * r)
        sx, sy = R(0.48 * r, -0.28 * r)
        P.line(bez((sx, sy), (sx + 0.2 * r, sy + 0.1 * r), (cx + 0.38 * r, cy + 0.5 * r)), 0.1 * r)
        P.circle(cx + 0.38 * r, cy + 0.62 * r, 0.14 * r)
        P.rect(cx - 0.75 * r, cy + 0.72 * r, cx + 0.75 * r, cy + 0.86 * r, r=0.05 * r)
        return P.a()
    if kind == "palm":
        P.line(bez((cx + 0.05 * r, cy + 0.85 * r), (cx - 0.1 * r, cy + 0.1 * r), (cx + 0.1 * r, cy - 0.45 * r)), 0.12 * r)
        for a, L in ((-160, 0.6), (-125, 0.65), (-90, 0.5), (-55, 0.65), (-20, 0.6)):
            ar = math.radians(a)
            tip = (cx + 0.1 * r + L * r * math.cos(ar), cy - 0.45 * r + L * r * math.sin(ar) + 0.25 * r * abs(math.cos(ar)))
            mid = (cx + 0.1 * r + 0.5 * L * r * math.cos(ar), cy - 0.45 * r + 0.5 * L * r * math.sin(ar) - 0.08 * r)
            pts = bez((cx + 0.1 * r, cy - 0.45 * r), mid, tip, n=16)
            for i, (px, py) in enumerate(pts):
                P.circle(px, py, 0.1 * r * (1 - i / 18))
        P.ellipse(cx + 0.45 * r, cy + 0.5 * r, 0.24 * r, 0.26 * r)
        P.rect(cx + 0.4 * r, cy + 0.12 * r, cx + 0.5 * r, cy + 0.3 * r)
        return P.a()
    if kind == "wind":
        P.circle(cx + 0.25 * r, cy - 0.25 * r, 0.42 * r)
        m = P.a()
        cut = S.pen()
        for k, y in enumerate((-0.15, 0.2, 0.55)):
            cut.line([(cx - 0.9 * r, cy + y * r), (cx + 0.9 * r, cy + y * r)], 0.16 * r)
        m = np.clip(m - cut.a(), 0, 1)
        W = S.pen()
        for k, (y, x1) in enumerate(((-0.15, 0.45), (0.2, 0.7), (0.55, 0.3))):
            W.line([(cx - 0.8 * r, cy + y * r), (cx + x1 * r, cy + y * r)] + spiral(cx + x1 * r, cy + (y - 0.13) * r, 0.13 * r, 0.04 * r, 90, -200, 16)[1:], 0.09 * r)
        return np.clip(m + W.a(), 0, 1)
    if kind == "canoe":
        P.poly(bez((cx - 0.85 * r, cy + 0.0), (cx, cy + 0.55 * r), (cx + 0.85 * r, cy + 0.0)) + bez((cx + 0.85 * r, cy), (cx, cy + 0.22 * r), (cx - 0.85 * r, cy)))
        P.line([(cx - 0.05 * r, cy + 0.1 * r), (cx + 0.35 * r, cy - 0.75 * r)], 0.08 * r)
        P.poly([(cx + 0.33 * r, cy - 0.8 * r), (cx + 0.5 * r, cy - 0.75 * r), (cx + 0.38 * r, cy - 0.45 * r)])
        for k, y in enumerate((0.48, 0.72)):
            P.line([(x, cy + y * r + 0.06 * r * math.sin((x - cx) / (0.12 * r) + k)) for x in np.linspace(cx - 0.8 * r, cx + 0.8 * r, 40)], 0.08 * r)
        return P.a()
    if kind == "kola":
        P.ellipse(cx, cy - 0.15 * r, 0.55 * r, 0.5 * r)
        m = P.a()
        g = S.pen().line([(cx, cy - 0.68 * r), (cx, cy + 0.38 * r)], 0.07 * r).line(bez((cx - 0.56 * r, cy - 0.25 * r), (cx, cy - 0.05 * r), (cx + 0.56 * r, cy - 0.25 * r)), 0.07 * r).a()
        m = np.clip(m - g, 0, 1)
        R = S.pen()
        R.poly([(cx - 0.75 * r, cy + 0.85 * r), (cx - 0.15 * r, cy + 0.45 * r), (cx - 0.05 * r, cy + 0.45 * r), (cx - 0.5 * r, cy + 0.85 * r)])
        R.poly([(cx + 0.75 * r, cy + 0.85 * r), (cx + 0.15 * r, cy + 0.45 * r), (cx + 0.05 * r, cy + 0.45 * r), (cx + 0.5 * r, cy + 0.85 * r)])
        R.rect(cx - 0.03 * r, cy + 0.55 * r, cx + 0.03 * r, cy + 0.65 * r)
        return np.clip(m + R.a(), 0, 1)
    raise ValueError(kind)


def woven_strip(S, x0, x1, y0, y1, cols, block=26):
    """An invented strip-weave: alternating blocks with thin stripes (painted, with a little relief)."""
    tex = np.zeros(S.A.shape, F32)
    yb = ((S.Y - y0) // block).astype(int)
    for i, c in enumerate(cols):
        tex[(yb % len(cols)) == i] = hexc(c)
    thin = ((S.Y - y0) % block) < 3
    tex[thin] = hexc(cols[0]) * 0.5
    # a zigzag in every other block
    zz = np.abs(((S.X - x0) / (x1 - x0) * 2 % 1) - 0.5) * block
    mark = (yb % 2 == 1) & (np.abs(((S.Y - y0) % block) - block / 2 - (zz - block / 4) * 0.6) < 2.2)
    tex[mark] = hexc("#fff4dc")
    m = S.pen().rect(x0, y0, x1, y1).a(0.5)
    return m, tex


def banner(c, ss=2):
    W, H = 512, 768
    S = Sculpt(W, H, ss, seed=hash(c["id"]) % 997)
    P = S.pen
    col = c["color"]
    x0, x1, top, bot = 86, 426, 92, 700
    # cloth outline: swallow-tailed bottom
    outline = [(x0, top), (x1, top), (x1, bot), (x1 - 40, bot - 6), ((x0 + x1) / 2, bot - 90), (x0 + 40, bot - 6), (x0, bot)]
    cm = P().poly(outline).a(1.0)
    # folds: soft vertical waves that fan out towards the bottom, plus sag between the loops
    t = np.clip((S.Y - top) / (bot - top), 0, 1)
    folds = 7 * np.sin((S.X - 256) / (34 + 14 * t) + 0.6) * (0.35 + 0.65 * t) + 3 * np.sin((S.X - 256) / 13.0) * t
    z, m, sl = S.inflate(cm, 22, 26)
    S.put((z + folds[sl] * m + 12, m, sl), cloth(col, grain=0.6, mottle=0.06), base=0)
    # woven borders down both sides and across the top
    for bx0, bx1 in ((x0 + 10, x0 + 44), (x1 - 44, x1 - 10)):
        sm, tex = woven_strip(S, bx0, bx1, top + 40, bot - 20, c["trim"])
        sm = sm * cm * smoothstep(bot - 30, bot - 60, S.Y + 0 * S.X)
        S.paint(sm, cloth(tex, grain=0.8))
        S.put((sm * 2.5, sm), None, mode="add")
    hm = P().rect(x0, top + 6, x1, top + 34).a() * cm
    S.paint(hm, cloth(c["trim"][1]))
    for k in range(int((x1 - x0) / 22)):
        S.paint(P().poly([(x0 + 6 + k * 22, top + 34), (x0 + 17 + k * 22, top + 46), (x0 + 28 + k * 22, top + 34)]).a() * cm, cloth(c["trim"][1]))
    # cloth loops over the pole
    for lx in np.linspace(x0 + 30, x1 - 30, 5):
        S.put(S.dome(lx, top - 8, 18, 30, 24), cloth(shade_hex(col, 0.8), grain=0.6), base=8)
    # medallion with the emblem
    mx, my, mr = 256, 340, 112
    S.put(S.inflate(P().circle(mx, my, mr + 12).a(), 8, 10), metal("#e8b23a"), base="surf")
    S.put(S.inflate(P().circle(mx, my, mr).a(), 30, 12), cloth(c["light"], grain=0.5), base="surf")
    em = emblem_mask(S, c["emblem"], mx, my, mr * 0.82)
    S.put(S.inflate(em, 5, 7), clay(shade_hex(col, 0.75), sss=0.2, spec=0.3), mode="add")
    # rows of resist dots under the medallion (adire feel, invented arrangement)
    for row in range(3):
        for k in range(7 - row):
            px = 256 + (k - (6 - row) / 2) * 34
            py = 500 + row * 34
            d = P().circle(px, py, 7).a() * cm
            S.paint(d, cloth(c["light"]))
            S.put((d * 1.2, d), None, mode="add")
    # tassels on the tails
    for tx, ty in ((x0 + 8, bot), (x1 - 8, bot), ((x0 + x1) / 2 - 12, bot - 90), ((x0 + x1) / 2 + 12, bot - 90)):
        S.put(S.snake([(tx, ty - 6), (tx, ty + 30)], np.array([5, 9.0])), cloth(c["trim"][1]), base="surf")
        S.put(S.dome(tx, ty - 6, 9, 9, 9), metal("#e8b23a"), base="surf")
    # the pole: carved wood with gold finials, on top of everything
    S.put(S.snake([(46, top - 14), (466, top - 14)], 15), wood("#6a3a18", grain=0.5), base=40)
    for k in range(12):
        x = 70 + k * 34
        g = P().line([(x, top - 28), (x + 8, top)], 3).a() * P().rect(40, top - 30, 472, top + 2).a()
        S.put((g * 2, g), None, mode="sub")
    for fx in (40, 472):
        S.put(S.dome(fx, top - 14, 24, 24, 24), metal("#e8b23a"), base=40)
        S.put(S.dome(fx + (12 if fx > 256 else -12), top - 14, 12, 12, 14), metal("#f6c744"), base=50)
    S.put(S.snake([(256, top - 28), (256, 14)], 4), clay("#2a1a10"), base=30)
    S.put(S.dome(256, 14, 10, 10, 8), metal("#e8b23a"), base=30)
    return S.render(rim_col=mix_hex(col, "#ffffff", 0.5), rim_i=0.5, key=(-0.45, -0.7, 0.62))


def emblem(c, ss=3):
    N = 128
    S = Sculpt(N, N, ss, seed=3)
    P = S.pen
    S.put(S.inflate(P().circle(64, 64, 60).a(), 6, 9), metal("#e8b23a"), base=0)
    S.put(S.inflate(P().circle(64, 64, 52).a(), 14, 7), clay(c["color"], sss=0.25, grain=0.3), base="surf")
    em = emblem_mask(S, c["emblem"], 64, 64, 40)
    S.put(S.inflate(em, 2.5, 4), clay(c["light"], sss=0.2, spec=0.3), mode="add")
    return S.render(rim_col="#ffffff", rim_i=0.35)
