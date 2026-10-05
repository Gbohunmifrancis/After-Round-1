"""Heralds (and the clan elder): 512x512 busts in one shared, simpler style.

Every herald is the same sculpted clay bust (head, eyes, nose, mouth, shoulders) with a headwear and a prop that
says who they are, dressed in their god's palette. A small medallion on the chest carries their god's sign: they
are champions of fallen clans, bound to serve that god.
"""
import math
import numpy as np
from sculpt import fade_bottom, Sculpt, M, clay, glaze, metal, wood, cloth, bez, hexc, smoothstep, ramp, F32
from figures import head, eye, nose, mouth, brow, bust, collar, hand, shade_hex, mix_hex
from gods import glyph_pts, spiral

SIZE = 512

GOD_PAL = {
    "god-kpata": dict(main="#2f8f42", second="#f05d4e", accent="#f6c744", rim="#b8ff7a", sign="tail"),
    "god-irole": dict(main="#3b3a9a", second="#7a4fb0", accent="#f08a5d", rim="#c79bff", sign="sun"),
    "god-sarkin-yatsu": dict(main="#c9962f", second="#7a1f2a", accent="#e8b030", rim="#ffcf6a", sign="ring"),
    "god-eleri-meta": dict(main="#efe6d2", second="#b9813e", accent="#2fc4b4", rim="#6fe8d8", sign="eye"),
    "god-nna-onuogu": dict(main="#1c2456", second="#10142e", accent="#f6c744", rim="#8fa6ff", sign="count"),
    None: dict(main="#8a5a32", second="#efe2c4", accent="#e0a24a", rim="#ffd9a0", sign=None),
}

SKIN = {"deep": "#5a3220", "brown": "#7a4428", "warm": "#8e5434", "light": "#a0663e"}


def sign(S, kind, x, y, r, pal):
    """The god's sign on a small gold medallion (all invented marks)."""
    P = S.pen
    S.put(S.dome(x, y, r, r, 0.45 * r), metal("#e9b440"), base="surf")
    S.put(S.bump(x, y, 0.8 * r, 0.8 * r, 0.12 * r), None, mode="sub")
    c = glaze(pal["second"] if kind != "count" else "#10142e", spec=0.7, shine=90)
    if kind == "tail":
        m = P().line(spiral(x, y, 0.55 * r, 0.1 * r, -90, 400, 30), 0.16 * r).a()
    elif kind == "sun":
        m = np.clip(P().circle(x, y - 0.1 * r, 0.42 * r).a() * smoothstep(y + 0.08 * r, y, S.Y) + P().line([(x - 0.55 * r, y + 0.25 * r), (x + 0.55 * r, y + 0.25 * r)], 0.12 * r).a(), 0, 1)
    elif kind == "ring":
        m = np.clip(P().circle(x, y, 0.5 * r).a() - P().circle(x, y, 0.3 * r).a(), 0, 1)
    elif kind == "eye":
        m = P().poly(bez((x - 0.6 * r, y), (x, y - 0.6 * r), (x + 0.6 * r, y)) + bez((x + 0.6 * r, y), (x, y + 0.6 * r), (x - 0.6 * r, y))).a()
        m = np.clip(m - P().circle(x, y, 0.16 * r).a(), 0, 1)
    else:
        m = np.zeros_like(S.alpha)
        for px, py in glyph_pts(5, x, y, 0.4 * r):
            m = np.maximum(m, P().circle(px, py, 0.12 * r).a())
        S.glow(m, "#ffd86a", 0.6)
    S.put((m * 0.12 * r, m), c, mode="add")


def base_bust(S, cx, cy, u, skin, robe, pal, medallion=True, shoulder_w=1.95):
    bust(S, cx, cy, u, skin, robe, shoulder_w=shoulder_w, shoulder_y=2.2, base=20)
    collar(S, cx, cy + 1.3 * u, 0.6 * u, 0.42 * u, 0.13 * u, cloth(pal["accent"]), a0=15, a1=165)
    if medallion and pal["sign"]:
        S.put(S.snake(bez((cx - 0.42 * u, cy + 1.35 * u), (cx, cy + 1.95 * u), (cx + 0.42 * u, cy + 1.35 * u), n=20), 0.03 * u), metal("#e9b440"), base="surf")
        sign(S, pal["sign"], cx, cy + 1.95 * u, 0.24 * u, pal)


def face(S, cx, cy, u, skin, expr, hair="#1a0f0a", fem=False, kid=False, **kw):
    hd = head(S, cx, cy, u, skin, base=40, **kw)
    e = dict(lid=0.25, low=0.1, look=(0, 0), tilt=0.0, iris="#4a2a14", closed=None) | expr.get("eyes", {})
    for sx in (-1, 1):
        tilt = e["tilt"] * sx
        er = 0.265 if kid else 0.245
        eye(S, cx + sx * hd["eye_dx"] * 1.04, hd["eye_y"], er * u, (er - 0.01) * u, skin, iris=e["iris"], lid=max(0.06, e["lid"] - 0.1), low=max(0.0, e["low"] - 0.04), look=e["look"],
            tilt=tilt, closed=(e["closed"] if not isinstance(e["closed"], tuple) else e["closed"][(sx + 1) // 2]))
        b = expr.get("brow", (0.0, 0.0))  # (raise, angle)
        y0 = hd["eye_y"] - (0.34 + b[0]) * u
        brow(S, bez((cx + sx * 0.14 * u, y0 + b[1] * u), (cx + sx * 0.38 * u, y0 - 0.12 * u), (cx + sx * 0.62 * u, y0 + 0.03 * u - b[1] * 0.4 * u)),
             0.09 * u, clay(hair, grain=0.6))
        if fem and not (e["closed"]):
            # lashes flicking out at the outer corner
            ex = cx + sx * hd["eye_dx"]
            for j in range(2):
                pts = bez((ex + sx * 0.17 * u, hd["eye_y"] - (0.1 + 0.06 * j) * u), (ex + sx * 0.25 * u, hd["eye_y"] - (0.15 + 0.07 * j) * u), (ex + sx * 0.3 * u, hd["eye_y"] - (0.12 + 0.1 * j) * u), n=10)
                S.put(S.snake(pts, np.linspace(0.025 * u, 0.008 * u, 10)), clay("#140a06"), base="surf")
    nose(S, cx, hd["nose_y"], u, skin, wide=expr.get("nose", 0.9 if fem else 1.0))
    mk = expr.get("mouth", "smile")
    mouth(S, cx, hd["mouth_y"], expr.get("mw", 0.36) * u, skin, kind=mk, asym=expr.get("asym", 0.0), openness=expr.get("open", 0.55),
          tongue=mk in ("open",), lip=("#7a2e2a" if fem else None))
    if fem:
        S.put(S.bump(cx, hd["mouth_y"] + 0.1 * u, 0.24 * u, 0.08 * u, 0.04 * u), clay("#7a2e2a"), mode="add")
    return hd


def curls(S, cx, cy, rx, ry, u, color, n=60, seed=1, top_only=True):
    rng = np.random.default_rng(seed)
    m = clay(color, grain=0.8, sss=0.2)
    S.put(S.bump(cx, cy, rx, ry, 0.12 * u), m, mode="add")
    for _ in range(n):
        a = rng.uniform(math.pi, 2 * math.pi) if top_only else rng.uniform(0, 2 * math.pi)
        rr = math.sqrt(rng.uniform(0, 1))
        S.put(S.bump(cx + rx * rr * math.cos(a), cy + ry * rr * math.sin(a), 0.1 * u, 0.1 * u, 0.06 * u), m, mode="add")


def cap(S, cx, cy, u, mat, band=None, tilt=0.0, h=1.0, base=60):
    S.put(S.dome(cx + tilt * u, cy - 0.78 * u, 1.0 * u, 0.55 * u * h, 0.75 * u), mat, base=base + 0.3 * u, k=0.05 * u)
    if band:
        b = S.pen().line(bez((cx - 0.98 * u + tilt * u, cy - 0.68 * u + tilt * 0.3 * u), (cx + tilt * u, cy - 0.5 * u), (cx + 0.98 * u + tilt * u, cy - 0.68 * u - tilt * 0.3 * u)), 0.14 * u).a()
        S.put(S.inflate(b, 0.07 * u, 0.06 * u), band, mode="add")


def headwrap(S, cx, cy, u, mat, knot=True, big=1.0, stripes=None):
    S.put(S.dome(cx, cy - 0.62 * u, 1.08 * u, 0.78 * u * big, 0.95 * u), mat, base=60, k=0.08 * u)
    for k in range(4):
        y0 = cy - 0.35 * u - k * 0.22 * u * big
        pts = bez((cx - 1.05 * u, y0 + 0.1 * u), (cx, y0 - 0.3 * u), (cx + 1.05 * u, y0 + 0.05 * u))
        m = S.pen().line(pts, 0.14 * u).a() * S.pen().ellipse(cx, cy - 0.62 * u, 1.08 * u, 0.78 * u * big).a()
        S.put(S.inflate(m, 0.07 * u, 0.04 * u), cloth(stripes[k % len(stripes)]) if stripes else None, mode="add")
    if knot:
        for a, sc in ((-35, 1.0), (35, 1.0), (0, 0.8)):
            ar = math.radians(a - 90)
            S.put(S.dome(cx + 0.45 * u * math.cos(ar) * 0.9, cy - (1.15 + 0.25 * sc) * u * big + 0.4 * u * abs(math.sin(math.radians(a))),
                         0.36 * u * sc, 0.22 * u * sc, 0.4 * u, rot=math.radians(a)), mat, base=60 + 0.5 * u)


# ----------------------------------------------------------------------------- the heralds
def dimeji(S, pal):
    cx, cy, u = 256, 222, 96
    skin = clay(SKIN["warm"])
    base_bust(S, cx, cy, u, skin, cloth(pal["main"]), pal)
    face(S, cx, cy, u, skin, dict(eyes=dict(lid=0.12, low=0.12, look=(0.3, -0.1)), brow=(0.06, 0.03), mouth="smile", mw=0.42, open=0.8), jaw=0.92, cheeks=1.5, kid=True)
    curls(S, cx, cy - 0.7 * u, 0.95 * u, 0.5 * u, u, "#1a0f0a", seed=3)
    cap(S, cx, cy - 0.12 * u, u * 0.9, cloth(pal["second"]), band=cloth(pal["accent"]), tilt=0.35, h=0.8, base=75)
    # talking drum under his arm: an hourglass with lacing, and a hooked stick
    dx, dy = cx - 1.05 * u, cy + 1.95 * u
    rot = math.radians(-20)
    def R(x, y): return (dx + x * math.cos(rot) - y * math.sin(rot), dy + x * math.sin(rot) + y * math.cos(rot))
    body = S.pen().poly([R(-0.95 * u, -0.48 * u), R(0, -0.24 * u), R(0.95 * u, -0.48 * u), R(0.95 * u, 0.48 * u), R(0, 0.24 * u), R(-0.95 * u, 0.48 * u)]).a(1.5)
    S.put(S.inflate(body, 0.22 * u, 0.3 * u), wood("#a8662e"), base=150)
    for k in range(-6, 7):
        m = S.pen().line([R(-0.92 * u, k * 0.075 * u), R(0.92 * u, -k * 0.075 * u)], 0.025 * u).a() * body
        S.put((m * 0.02 * u, m), clay("#f4e6c8"), mode="add")
    for sx in (-1, 1):
        S.put(S.snake([R(sx * 0.95 * u, -0.52 * u), R(sx * 0.95 * u, 0.52 * u)], 0.09 * u), clay(pal["second"]), base="surf")
    stick = bez(R(2.1 * u, 1.1 * u), R(1.7 * u, 0.1 * u), R(1.08 * u, 0.0), n=16)
    S.put(S.snake(stick, np.linspace(0.06 * u, 0.08 * u, 16)), wood("#6a3a18"), base=200)


def iya_bisi(S, pal):
    cx, cy, u = 256, 236, 90
    skin = clay(SKIN["brown"])
    base_bust(S, cx, cy, u, skin, cloth(pal["main"]), pal, shoulder_w=2.05)
    face(S, cx, cy, u, skin, dict(eyes=dict(lid=0.36, low=0.18, look=(-0.25, 0)), brow=(0.0, -0.04), mouth="smirk", mw=0.36), jaw=1.05, cheeks=2.0, fem=True)
    # gele: a tall folded headtie
    gel = cloth(pal["second"])
    S.put(S.dome(cx, cy - 0.6 * u, 1.1 * u, 0.7 * u, 0.9 * u), gel, base=60)
    for k, a in enumerate((-58, -30, 0, 30, 58)):
        ar = math.radians(a)
        px, py = cx + 0.75 * u * math.sin(ar), cy - 1.05 * u - 0.55 * u * math.cos(ar)
        S.put(S.dome(px, py, 0.32 * u, 0.62 * u, 0.6 * u, rot=ar), cloth(pal["second"] if k % 2 else shade_hex(pal["second"], 0.85)), base=70 + 0.4 * u + (2 - abs(k - 2)) * 4)
        m = S.pen().line([(px - 0.3 * u * math.cos(ar), py - 0.3 * u * math.sin(ar)), (px + 0.3 * u * math.cos(ar), py + 0.3 * u * math.sin(ar))], 0.05 * u).a()
    stripe = S.pen().line(bez((cx - 1.05 * u, cy - 0.45 * u), (cx, cy - 0.75 * u), (cx + 1.05 * u, cy - 0.45 * u)), 0.12 * u).a()
    S.put(S.inflate(stripe, 0.06 * u, 0.05 * u), cloth(pal["accent"]), mode="add")
    for sx in (-1, 1):
        S.put(S.dome(cx + sx * 0.98 * u, cy + 0.42 * u, 0.1 * u, 0.1 * u, 0.1 * u), metal("#f0c040"), base="surf")
    # a tray of peppers held at her chest
    tx, ty = cx, cy + 2.35 * u
    tray = S.pen().ellipse(tx, ty, 1.55 * u, 0.42 * u).a()
    S.put(S.inflate(tray, 0.12 * u, 0.18 * u), wood("#b07a3a"), base=150)
    S.put(S.bump(tx, ty - 0.03 * u, 1.38 * u, 0.32 * u, 0.06 * u), None, mode="sub")
    rng = np.random.default_rng(4)
    for k in range(40):
        a = rng.uniform(0, 2 * math.pi); rr = math.sqrt(rng.uniform(0, 1))
        px, py = tx + 1.15 * u * rr * math.cos(a), ty - 0.3 * u + 0.35 * u * rr * math.sin(a) - 0.25 * u * (1 - rr)
        S.put(S.dome(px, py, 0.13 * u, 0.11 * u, 0.12 * u), glaze("#e0301e" if k % 3 else "#f6a01a", spec=0.7, shine=80), base="surf")


def tamuno(S, pal):
    cx, cy, u = 256, 222, 96
    skin = clay(SKIN["deep"])
    base_bust(S, cx, cy, u, skin, cloth(pal["main"]), pal)
    # the paddle, behind his shoulder
    pad = bez((cx - 2.2 * u, cy + 3.0 * u), (cx + 0.3 * u, cy + 0.6 * u), (cx + 1.9 * u, cy - 1.7 * u), n=20)
    S.put(S.snake(pad, 0.09 * u), wood("#8a5a2e"), base=20)
    blade = S.pen().ellipse(cx + 2.05 * u, cy - 2.05 * u, 0.32 * u, 0.62 * u).a()
    bl = S.pen().poly([(cx + 1.7 * u, cy - 1.4 * u), (cx + 2.5 * u, cy - 2.3 * u), (cx + 2.3 * u, cy - 2.7 * u), (cx + 1.5 * u, cy - 1.8 * u)]).a(2)
    S.put(S.inflate(np.maximum(bl, 0), 0.15 * u, 0.12 * u), wood("#a8703a"), base=20)
    face(S, cx, cy, u, skin, dict(eyes=dict(lid=0.4, low=0.12, look=(0, 0.1)), brow=(-0.02, 0.0), mouth="closed", mw=0.34), jaw=1.05)
    # stubble beard
    bm = np.clip(S.pen().ellipse(cx, cy + 0.6 * u, 0.86 * u, 0.62 * u).a() - S.pen().ellipse(cx, cy + 0.2 * u, 0.82 * u, 0.6 * u).a(3), 0, 1)
    S.put(S.inflate(bm, 0.1 * u, 0.05 * u), clay("#24140c", grain=1.0), mode="add")
    # wide woven hat
    brim = S.pen().ellipse(cx, cy - 0.68 * u, 1.75 * u, 0.42 * u).a()
    S.put(S.inflate(brim, 0.2 * u, 0.22 * u), cloth("#d9b56a", grain=0.8), base=120)
    cone = S.pen().poly([(cx - 0.95 * u, cy - 0.68 * u), (cx, cy - 1.75 * u), (cx + 0.95 * u, cy - 0.68 * u)]).a(2)
    S.put(S.inflate(cone, 0.4 * u, 0.5 * u), cloth("#e2c17a", grain=0.8), base=150)
    for k in range(1, 6):
        m = S.pen().ellipse(cx, cy - 0.68 * u, 1.75 * u * k / 6, 0.42 * u * k / 6).a() - S.pen().ellipse(cx, cy - 0.68 * u, 1.75 * u * k / 6 - 2, 0.42 * u * k / 6 - 1).a()
        S.put((np.clip(m, 0, 1) * 0.03 * u, np.clip(m, 0, 1)), None, mode="sub")
    band = S.pen().line([(cx - 0.82 * u, cy - 0.86 * u), (cx + 0.82 * u, cy - 0.86 * u)], 0.16 * u).a() * cone
    S.put(S.inflate(band, 0.08 * u, 0.05 * u), cloth(pal["second"]), mode="add")


def ebiere(S, pal):
    cx, cy, u = 256, 222, 96
    skin = clay(SKIN["warm"])
    base_bust(S, cx, cy, u, skin, cloth(pal["second"]), pal)
    face(S, cx, cy, u, skin, dict(eyes=dict(lid=0.22, low=0.12, look=(0.3, 0)), brow=(0.04, 0.0), mouth="smile", mw=0.34, open=0.5, asym=0.08), jaw=0.88, fem=True)
    headwrap(S, cx, cy, u, cloth(pal["main"]), stripes=["#5a58c0", pal["main"]])
    for sx in (-1, 1):
        S.put(S.dome(cx + sx * 0.98 * u, cy + 0.4 * u, 0.08 * u, 0.12 * u, 0.08 * u), glaze(pal["accent"], spec=0.9, shine=120), base="surf")
    # a net over her shoulder, with floats
    netm = S.pen().poly([(cx - 2.0 * u, cy + 1.7 * u), (cx - 0.3 * u, cy + 1.35 * u), (cx + 0.6 * u, cy + 3.2 * u), (cx - 2.0 * u, cy + 3.2 * u)]).a(2)
    grid = np.zeros_like(netm)
    P = S.pen()
    for k in range(-12, 14):
        P.line([(cx - 2.4 * u + k * 0.24 * u, cy + 1.2 * u), (cx - 1.0 * u + k * 0.24 * u, cy + 3.4 * u)], 0.045 * u)
        P.line([(cx + 0.8 * u + k * 0.24 * u, cy + 1.2 * u), (cx - 0.6 * u + k * 0.24 * u, cy + 3.4 * u)], 0.045 * u)
    g = P.a() * netm
    S.put(S.inflate(g, 0.03 * u, 0.04 * u), clay("#d8e6e0", grain=0.5), base="surf")
    for px, py in ((cx - 1.6 * u, cy + 1.85 * u), (cx - 0.9 * u, cy + 1.62 * u), (cx - 0.25 * u, cy + 1.75 * u)):
        S.put(S.dome(px, py, 0.13 * u, 0.13 * u, 0.13 * u), glaze(pal["accent"], spec=0.8, shine=90), base="surf")
    # a silver fish
    fx, fy = cx + 1.25 * u, cy + 2.45 * u
    fb = S.pen().ellipse(fx, fy, 0.62 * u, 0.26 * u).a()
    tail = S.pen().poly([(fx + 0.5 * u, fy), (fx + 0.95 * u, fy - 0.3 * u), (fx + 0.88 * u, fy + 0.3 * u)]).a(1.5)
    S.put(S.inflate(np.maximum(fb, tail), 0.2 * u, 0.18 * u), glaze("#9fc6d0", spec=0.8, shine=90), base=170)
    S.put(S.bump(fx - 0.38 * u, fy - 0.05 * u, 0.07 * u, 0.07 * u, 0.04 * u), glaze("#101010"), mode="add")


def garba(S, pal):
    cx, cy, u = 256, 222, 96
    skin = clay(SKIN["deep"])
    base_bust(S, cx, cy, u, skin, cloth(pal["second"]), pal, shoulder_w=2.25)
    face(S, cx, cy, u, skin, dict(eyes=dict(lid=0.3, low=0.18, look=(0, 0)), brow=(-0.02, 0.08), mouth="grin", mw=0.42, asym=0.12), jaw=1.18, cheeks=1.6)
    cap(S, cx, cy + 0.12 * u, u * 0.85, cloth(pal["main"]), band=metal(pal["accent"]), h=0.65, base=70)
    # leather apron
    ap = S.pen().poly([(cx - 0.9 * u, cy + 1.55 * u), (cx + 0.9 * u, cy + 1.55 * u), (cx + 1.2 * u, cy + 3.2 * u), (cx - 1.2 * u, cy + 3.2 * u)]).a(2)
    S.put(S.inflate(ap, 0.15 * u, 0.1 * u), clay("#5a3418", grain=0.6), base="surf")
    # bellows: two round leather bags with wooden pumping sticks, sparks rising
    for sx in (-1, 1):
        bx, by = cx + sx * 0.75 * u, cy + 2.6 * u
        S.put(S.dome(bx, by, 0.62 * u, 0.5 * u, 0.55 * u), clay("#7a4a24", grain=0.7), base=170)
        for k in range(3):
            m = S.pen().arc(bx, by, (0.25 + 0.15 * k) * u, (0.2 + 0.12 * k) * u, 200, 340, 0.04 * u).a()
            S.put((m * 0.03 * u, m), None, mode="sub")
        S.put(S.snake([(bx, by - 0.2 * u), (bx + sx * 0.2 * u, by - 1.0 * u)], 0.07 * u), wood("#a8703a"), base=230)
        S.put(S.dome(bx + sx * 0.2 * u, by - 1.05 * u, 0.11 * u, 0.11 * u, 0.1 * u), wood("#8a5a2e"), base=240)
    rng = np.random.default_rng(8)
    P = S.pen()
    for _ in range(26):
        x, y = rng.uniform(cx - 2.2 * u, cx + 2.2 * u), rng.uniform(cy + 0.9 * u, cy + 2.4 * u)
        if abs(x - cx) < 1.1 * u: continue
        P.circle(x, y, rng.uniform(0.02, 0.05) * u)
    S.glow(P.a(0.5), "#ffb040", 1.2)


def hauwa(S, pal):
    cx, cy, u = 256, 222, 96
    skin = clay(SKIN["brown"])
    # hammer on her shoulder (behind the head)
    S.put(S.snake([(cx + 0.6 * u, cy + 2.5 * u), (cx + 1.7 * u, cy - 1.3 * u)], 0.1 * u), wood("#8a5a2e"), base=40)
    hh = S.pen().poly([(cx + 1.1 * u, cy - 1.15 * u), (cx + 2.15 * u, cy - 1.55 * u), (cx + 2.3 * u, cy - 1.15 * u), (cx + 1.25 * u, cy - 0.75 * u)]).a(1.5)
    S.put(S.inflate(hh, 0.18 * u, 0.25 * u), metal("#8c96a6", spec=0.7), base=60)
    base_bust(S, cx, cy, u, skin, cloth(pal["main"]), pal)
    face(S, cx, cy, u, skin, dict(eyes=dict(lid=0.3, low=0.16, look=(-0.2, 0)), brow=(-0.04, 0.1), mouth="closed", mw=0.32, asym=0.15), jaw=0.92, fem=True)
    headwrap(S, cx, cy, u, cloth(pal["second"]), knot=True, stripes=[pal["accent"], pal["second"]])
    for sx in (-1, 1):
        S.put(S.snake(spiral(cx + sx * 0.98 * u, cy + 0.55 * u, 0.14 * u, 0.14 * u, 0, 360, 30), 0.025 * u), metal("#f0c040"), base="surf")


def obinna(S, pal):
    cx, cy, u = 256, 222, 96
    skin = clay(SKIN["warm"])
    base_bust(S, cx, cy, u, skin, cloth(pal["main"]), pal)
    face(S, cx, cy, u, skin, dict(eyes=dict(lid=0.26, low=0.12, look=(0.2, 0.3)), brow=(0.06, -0.04), mouth="smile", mw=0.3, open=0.45), jaw=0.95)
    cap(S, cx, cy - 0.05 * u, u * 0.92, cloth(pal["second"]), band=cloth(pal["accent"]), h=0.9)
    # round spectacles
    gold = metal("#e0b048")
    for sx in (-1, 1):
        ring = S.pen().circle(cx + sx * 0.37 * u, cy - 0.04 * u, 0.27 * u).a() - S.pen().circle(cx + sx * 0.37 * u, cy - 0.04 * u, 0.22 * u).a()
        S.put(S.inflate(np.clip(ring, 0, 1), 0.025 * u, 0.04 * u), gold, base="surf")
    S.put(S.snake(bez((cx - 0.12 * u, cy - 0.06 * u), (cx, cy - 0.14 * u), (cx + 0.12 * u, cy - 0.06 * u), n=8), 0.025 * u), gold, base="surf")
    # reed pen behind the ear
    S.put(S.snake([(cx + 0.7 * u, cy - 0.65 * u), (cx + 1.35 * u, cy + 0.35 * u)], np.array([0.05, 0.03]) * u), wood("#d8b070"), base=130)
    # an open record book held up
    bx, by = cx, cy + 2.45 * u
    for sx in (-1, 1):
        pg = S.pen().poly([(bx, by - 0.45 * u), (bx + sx * 1.25 * u, by - 0.6 * u), (bx + sx * 1.3 * u, by + 0.55 * u), (bx, by + 0.6 * u)]).a(1.5)
        S.put(S.inflate(pg, 0.1 * u, 0.12 * u), clay("#f6ecd2", grain=0.3), base=170)
        for j in range(4):
            yy = by - 0.3 * u + j * 0.22 * u
            for t in range(j + 2):
                xx = bx + sx * (0.25 + 0.14 * t) * u
                m = S.pen().line([(xx, yy - 0.07 * u), (xx, yy + 0.07 * u)], 0.03 * u).a()
                S.paint(m * pg, clay("#3a2a1a"))
    S.put(S.snake([(bx, by - 0.5 * u), (bx, by + 0.65 * u)], 0.06 * u), cloth(pal["second"]), base="surf")


def adaeze(S, pal):
    cx, cy, u = 256, 222, 96
    skin = clay(SKIN["deep"])
    base_bust(S, cx, cy, u, skin, cloth(pal["main"]), pal)
    face(S, cx, cy, u, skin, dict(eyes=dict(lid=0.34, low=0.14, look=(0, 0)), brow=(0.0, 0.0), mouth="closed", mw=0.3), jaw=0.88, fem=True)
    # braided crown: rows of braids up into a high bun with bronze beads
    hair = clay("#1a0f0a", grain=0.7)
    S.put(S.dome(cx, cy - 0.55 * u, 1.04 * u, 0.72 * u, 0.95 * u), hair, base=60, k=0.06 * u)
    for k in range(-4, 5):
        pts = bez((cx + k * 0.22 * u, cy - 0.38 * u), (cx + k * 0.2 * u, cy - 0.9 * u), (cx + k * 0.05 * u, cy - 1.25 * u), n=14)
        S.put(S.snake(pts, 0.08 * u, flat=0.6), hair, base="surf")
    S.put(S.dome(cx, cy - 1.5 * u, 0.5 * u, 0.42 * u, 0.6 * u), hair, base=110)
    for k in range(7):
        a = math.radians(-180 + k * 30)
        S.put(S.dome(cx + 0.48 * u * math.cos(a), cy - 1.5 * u + 0.4 * u * math.sin(a), 0.07 * u, 0.07 * u, 0.07 * u), metal(pal["second"]), base="surf")
    # the scales, held up in front: beam, chains, pans (one tipping)
    bz = metal(pal["second"])
    sx0, sy0 = cx, cy + 1.75 * u
    S.put(S.snake([(sx0, sy0 + 1.4 * u), (sx0, sy0 - 0.15 * u)], 0.07 * u), bz, base=190)
    beam = [(sx0 - 1.5 * u, sy0 + 0.12 * u), (sx0 + 1.5 * u, sy0 - 0.12 * u)]
    S.put(S.snake(beam, 0.06 * u), bz, base=200)
    S.put(S.dome(sx0, sy0 - 0.15 * u, 0.13 * u, 0.13 * u, 0.12 * u), glaze(pal["accent"], spec=0.9, shine=120), base=200)
    for (px, py), drop in zip(beam, (0.95, 0.75)):
        S.put(S.snake([(px, py), (px - 0.38 * u, py + drop * u)], 0.02 * u), bz, base=195)
        S.put(S.snake([(px, py), (px + 0.38 * u, py + drop * u)], 0.02 * u), bz, base=195)
        pan = S.pen().poly(bez((px - 0.5 * u, py + drop * u), (px, py + (drop + 0.45) * u), (px + 0.5 * u, py + drop * u))).a(1.2)
        S.put(S.inflate(pan, 0.08 * u, 0.1 * u), bz, base=200)


def twin_counters(S, pal):
    u = 70
    for k, (cx, cy) in enumerate(((160, 250), (352, 250))):
        skin = clay(SKIN["warm"])
        bust(S, cx, cy, u, skin, cloth(pal["main"]), shoulder_w=1.85, shoulder_y=2.25, base=20)
        face(S, cx, cy, u, skin, dict(eyes=dict(lid=0.2, low=0.1, look=(0.45 if k == 0 else -0.45, 0)), brow=(0.05, 0.0), mouth="smile", mw=0.34, open=0.45, asym=0.15 if k == 0 else -0.15), jaw=0.9, kid=True)
        cap(S, cx, cy, u, cloth(pal["second"]), band=metal(pal["accent"]), h=1.0)
        for n, (gx, gy) in zip((1, 2) if k == 0 else (3, 4), ((cx - 0.4 * u, cy - 1.0 * u), (cx + 0.4 * u, cy - 1.0 * u))):
            for px, py in glyph_pts(n, gx, gy, 0.12 * u):
                S.put(S.bump(px, py, 0.05 * u, 0.05 * u, 0.04 * u), metal(pal["accent"]), mode="add")
                S.glow(S.pen().circle(px, py, 0.04 * u).a(), "#ffd86a", 0.7)
        collar(S, cx, cy + 1.32 * u, 0.62 * u, 0.42 * u, 0.13 * u, cloth("#c9d1ef"), a0=15, a1=165)
    # one string of counting beads hung across both of them
    pts = bez((70, 360), (256, 520), (442, 360), n=60)
    for i, (px, py) in enumerate(pts[::4]):
        S.put(S.dome(px, py, 11, 11, 11), metal(pal["accent"]) if i % 5 else glaze("#f05d4e", spec=0.9, shine=120), base=150)
    sign(S, pal["sign"], 256, 470, 22, pal)


def ore(S, pal):
    cx, cy, u = 256, 222, 96
    skin = clay(SKIN["brown"])
    # hood of the robe behind his head
    S.put(S.dome(cx, cy - 0.1 * u, 1.45 * u, 1.55 * u, 0.6 * u), cloth(pal["second"]), base=20)
    base_bust(S, cx, cy, u, skin, cloth(pal["main"]), pal, shoulder_w=2.15)
    rim = bez((cx - 1.15 * u, cy + 1.5 * u), (cx - 1.75 * u, cy - 1.9 * u), (cx + 1.75 * u, cy - 1.9 * u), (cx + 1.15 * u, cy + 1.5 * u), n=50)
    S.put(S.snake(rim, np.interp(np.linspace(0, 1, 50), [0, 0.5, 1], [0.3 * u, 0.2 * u, 0.3 * u]), flat=0.7), cloth(pal["main"]), base=40)
    face(S, cx, cy, u, skin, dict(eyes=dict(lid=0.42, low=0.16, look=(0, 0.1)), brow=(-0.06, 0.04), mouth="flat", mw=0.32), jaw=1.1, cheeks=0.8)
    curls(S, cx, cy - 0.72 * u, 0.98 * u, 0.42 * u, u, "#2a2a30", n=50, seed=6)
    # headband of the champion and a scar across the brow
    b = S.pen().line(bez((cx - 1.0 * u, cy - 0.5 * u), (cx, cy - 0.66 * u), (cx + 1.0 * u, cy - 0.5 * u)), 0.15 * u).a()
    S.put(S.inflate(b, 0.075 * u, 0.06 * u), metal(pal["accent"]), mode="add")
    sc = S.pen().line([(cx + 0.18 * u, cy - 0.42 * u), (cx + 0.55 * u, cy + 0.12 * u)], 0.045 * u).a()
    S.put((sc * 0.03 * u, sc), clay("#4a2416"), mode="sub")
    S.put(S.bump(cx - 0.62 * u, cy + 0.42 * u, 0.12 * u, 0.04 * u, 0.0), None, mode="add")
    # his slapping hand, raised, faintly glowing
    T = hand(S, cx + 1.45 * u, cy + 1.75 * u, 0.36 * u, angle=10, skin=skin, spread=0.9, base=210)
    sl = S.pen().line([(cx + 1.45 * u, cy + 1.8 * u), (cx + 1.3 * u, cy + 3.2 * u)], 0.55 * u).a(1.5)
    S.put(S.inflate(sl, 0.27 * u, 0.27 * u), cloth(pal["main"]), base=160)
    hm = np.clip(S.alpha - 0, 0, 1) * S.pen().ellipse(cx + 1.6 * u, cy + 1.0 * u, 0.8 * u, 0.95 * u).a(6)
    S.glow(hm * (S.Z > 200), pal["accent"], 0.12)


def elder(S, pal):
    cx, cy, u = 256, 222, 96
    skin = clay(SKIN["warm"])
    # walking staff, its carved head by his shoulder
    S.put(S.snake([(cx - 1.65 * u, cy + 3.2 * u), (cx - 1.55 * u, cy - 0.6 * u)], 0.1 * u), wood("#6a3a18"), base=20)
    S.put(S.dome(cx - 1.55 * u, cy - 0.75 * u, 0.22 * u, 0.26 * u, 0.25 * u), wood("#8a5a2e"), base=20)
    S.put(S.snake(spiral(cx - 1.55 * u, cy - 0.75 * u, 0.12 * u, 0.03 * u, 0, 600, 30), 0.03 * u), None, mode="max", base="surf", paint=False)
    base_bust(S, cx, cy, u, skin, cloth(pal["second"]), pal, medallion=False)
    # a woven strip (stole) over the shoulders
    for sx in (-1, 1):
        st = bez((cx + sx * 0.45 * u, cy + 1.25 * u), (cx + sx * 0.7 * u, cy + 2.0 * u), (cx + sx * 0.7 * u, cy + 3.2 * u), n=20)
        S.put(S.snake(st, 0.28 * u, flat=0.4), cloth(pal["main"]), base="surf")
        for j in range(8):
            y = cy + (1.5 + 0.22 * j) * u
            m = S.pen().line([(cx + sx * 0.4 * u, y), (cx + sx * 1.0 * u, y)], 0.06 * u).a() * (S.Z > 0)
            S.paint(m * S.pen().line(st, 0.5 * u).a(), cloth(pal["accent"] if j % 2 else "#f4ead2"))
    face(S, cx, cy, u, skin, dict(eyes=dict(lid=0.4, low=0.22, look=(0, 0.05)), brow=(0.04, -0.05), mouth="smile", mw=0.32, open=0.4), hair="#e8e2d6", jaw=1.0, cheeks=1.4)
    # white hair at the temples, short white beard
    white = clay("#ece6da", grain=0.9)
    for sx in (-1, 1):
        curls(S, cx + sx * 0.82 * u, cy - 0.15 * u, 0.22 * u, 0.4 * u, u, "#ece6da", n=14, seed=2 + sx, top_only=False)
    bm = np.clip(S.pen().ellipse(cx, cy + 0.65 * u, 0.82 * u, 0.62 * u).a() - S.pen().ellipse(cx, cy + 0.25 * u, 0.8 * u, 0.62 * u).a(3), 0, 1)
    S.put(S.inflate(bm, 0.14 * u, 0.12 * u), white, mode="add")
    for sx in (-1, 1):
        brow(S, bez((cx + sx * 0.05 * u, cy + 0.48 * u), (cx + sx * 0.3 * u, cy + 0.45 * u), (cx + sx * 0.46 * u, cy + 0.62 * u)), 0.1 * u, white)
    cap(S, cx, cy - 0.05 * u, u * 0.95, cloth(pal["main"]), band=cloth(pal["accent"]), h=0.7)
    # wrinkle lines at the eye corners
    for sx in (-1, 1):
        for j in range(2):
            m = S.pen().line([(cx + sx * 0.62 * u, cy - 0.02 * u + j * 0.08 * u), (cx + sx * 0.75 * u, cy - 0.06 * u + j * 0.14 * u)], 0.025 * u).a()
            S.put((m * 0.015 * u, m), None, mode="sub")


HERALDS = {
    "herald-dimeji": ("god-kpata", dimeji, (256, 205, 150)),
    "herald-iya-bisi": ("god-kpata", iya_bisi, (256, 200, 150)),
    "herald-tamuno": ("god-irole", tamuno, (256, 205, 150)),
    "herald-ebiere": ("god-irole", ebiere, (256, 205, 145)),
    "herald-garba": ("god-sarkin-yatsu", garba, (256, 215, 150)),
    "herald-hauwa": ("god-sarkin-yatsu", hauwa, (256, 210, 145)),
    "herald-obinna": ("god-eleri-meta", obinna, (256, 215, 145)),
    "herald-adaeze": ("god-eleri-meta", adaeze, (256, 200, 155)),
    "herald-twin-counters": ("god-nna-onuogu", twin_counters, (256, 250, 200)),
    "herald-ore": ("god-nna-onuogu", ore, (256, 215, 150)),
    "elder": (None, elder, (256, 215, 150)),
}


def build(key, ss=2):
    god, fn, crop = HERALDS[key]
    pal = GOD_PAL[god]
    S = Sculpt(SIZE, SIZE, ss, seed=abs(hash(key)) % 1000)
    fn(S, pal)
    img = fade_bottom(S.render(rim_col=pal["rim"], rim_i=0.6, amb_i=0.52, exposure=1.12, key=(-0.4, -0.55, 0.72)), 0.9, 1.0)
    return img, dict(god=god, avatar=crop, palette=[pal["main"], pal["second"], pal["accent"]], accent=pal["accent"])
