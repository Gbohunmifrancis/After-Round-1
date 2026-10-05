"""Reusable sculpted parts: heads, eyes, noses, mouths, brows, hands (with rings), busts and props.

All sizes are relative to `u`, half the head's width, so the same recipe works for a 1024 god or a 512 herald.
"""
import math
import numpy as np
from sculpt import Sculpt, M, clay, glaze, metal, wood, cloth, bez, hexc, smoothstep, mix, F32


# ------------------------------------------------------------------ faces
def head(S, cx, cy, u, skin, jaw=1.0, long=1.0, cheeks=1.0, ears=True, base=0.0, chin=1.0):
    """Skull + jaw + cheeks (+ ears). Returns feature anchors."""
    if ears:
        for sx in (-1, 1):
            S.put(S.dome(cx + sx * 0.97 * u, cy + 0.08 * u, 0.2 * u, 0.28 * u, 0.42 * u), skin, base=base)
            S.put(S.bump(cx + sx * 0.99 * u, cy + 0.08 * u, 0.09 * u, 0.15 * u, 0.06 * u), None, mode="sub")
    S.put(S.dome(cx, cy - 0.08 * u * long, u, 1.1 * u * long, 0.92 * u), skin, base=base)
    S.put(S.dome(cx, cy + 0.42 * u * long, 0.84 * u * jaw, 0.72 * u * long * chin, 0.86 * u), skin, base=base, k=0.12 * u)
    for sx in (-1, 1):
        S.put(S.bump(cx + sx * 0.5 * u, cy + 0.34 * u * long, 0.32 * u, 0.26 * u, 0.07 * u * cheeks), skin, mode="add")
    S.put(S.bump(cx, cy - 0.24 * u * long, 0.74 * u, 0.15 * u, 0.045 * u), skin, mode="add")
    return dict(eye_y=cy - 0.04 * u * long, eye_dx=0.37 * u, nose_y=cy + 0.33 * u * long, mouth_y=cy + 0.64 * u * long)


def eye(S, x, y, rx, ry, skin, iris="#4a2a14", look=(0.0, 0.0), lid=0.28, low=0.08, tilt=0.0, closed=None,
        lash="#1a0c06", pupil="#080402", sclera="#fbf3e6", slit=False, glint=1.0, iris_r=0.64, socket=True):
    """A glossy eyeball in a socket with upper and lower lids. closed: None | 'line' | 'happy' (^) | 'sad'."""
    P = S.pen
    if socket:
        S.put(S.bump(x, y, rx * 1.3, ry * 1.35, 0.4 * ry), None, mode="sub")
    if closed:
        S.put(S.bump(x, y, rx * 1.12, ry * 1.1, 0.45 * ry), skin, mode="add")
        if closed == "happy":
            pts = bez((x - rx, y + 0.25 * ry), (x, y - 0.75 * ry), (x + rx, y + 0.25 * ry))
        elif closed == "sad":
            pts = bez((x - rx, y - 0.1 * ry), (x, y + 0.45 * ry), (x + rx, y - 0.1 * ry))
        else:
            pts = bez((x - rx, y - 0.05 * ry + tilt * ry), (x, y + 0.42 * ry), (x + rx, y - 0.05 * ry - tilt * ry))
        m = P().line(pts, 0.2 * ry).a()
        S.put((m * 0.1 * ry, m), M(lash, spec=0.3, shine=30, sss=0.1), mode="add")
        S.put(S.inflate(P().line(pts, 0.5 * ry).a(), 0.25 * ry, 0.12 * ry), None, mode="add")
        return
    w = S.put(S.bump(x, y, rx, ry, 0.62 * ry), glaze(sclera, spec=0.7, shine=90, sss=0.25), mode="add")
    ix, iy = x + look[0] * rx * 0.35, y + look[1] * ry * 0.3
    ir = iris_r * ry
    S.paint(w * P().ellipse(ix, iy, ir, ir).a(), glaze(iris, spec=0.75, shine=110))
    # a lighter ring in the iris for depth
    S.paint(w * P().ellipse(ix + 0.1 * ir, iy + 0.18 * ir, 0.62 * ir, 0.55 * ir).a(1.2) * 0.45, glaze(mix_hex(iris, "#ffe2a0", 0.35)))
    if slit:
        S.paint(w * P().ellipse(ix, iy, 0.16 * ir, 0.9 * ir).a(), glaze(pupil, spec=0.8, shine=120))
    else:
        S.paint(w * P().ellipse(ix, iy, 0.5 * ir, 0.5 * ir).a(), glaze(pupil, spec=0.8, shine=120))
    if glint:
        g = P().ellipse(ix - 0.38 * ir, iy - 0.38 * ir, 0.2 * ir, 0.2 * ir).a()
        S.glow(g * w, "#ffffff", 0.9 * glint)
        g2 = P().ellipse(ix + 0.35 * ir, iy + 0.3 * ir, 0.08 * ir, 0.08 * ir).a()
        S.glow(g2 * w, "#ffffff", 0.6 * glint)
    # upper lid
    if lid > 0:
        top = lambda X: y - ry * 1.1 + 2.2 * ry * lid + tilt * (X - x) / rx * ry * 0.5 + 0.18 * ry * ((X - x) / rx) ** 2
        yy = top(S.X)
        m = P().ellipse(x, y, rx * 1.16, ry * 1.2).a() * smoothstep(0.4, -0.4, S.Y - yy)
        S.put(S.inflate(m, 0.28 * ry, 0.42 * ry), skin, mode="add")
        xs = np.linspace(x - rx * 1.02, x + rx * 1.02, 30)
        edge = [(float(a), float(top(a)) + 0.02 * ry) for a in xs]
        lm = P().line(edge, 0.16 * ry).a() * P().ellipse(x, y, rx * 1.12, ry * 1.25).a()
        S.put((lm * 0.06 * ry, lm), M(lash, spec=0.3, shine=30, sss=0.05), mode="add")
    if low > 0:
        bot = lambda X: y + ry * 1.1 - 2.2 * ry * low - 0.15 * ry * ((X - x) / rx) ** 2
        m = P().ellipse(x, y, rx * 1.16, ry * 1.2).a() * smoothstep(-0.4, 0.4, S.Y - bot(S.X))
        S.put(S.inflate(m, 0.22 * ry, 0.28 * ry), skin, mode="add")


def mix_hex(a, b, t):
    c = hexc(a) + (hexc(b) - hexc(a)) * t
    return "#%02x%02x%02x" % tuple(int(v * 255) for v in c)


def shade_hex(a, k):
    c = np.clip(hexc(a) * k, 0, 1)
    return "#%02x%02x%02x" % tuple(int(v * 255) for v in c)


def nose(S, x, y, u, skin, wide=1.0, long=1.0):
    S.put(S.bump(x, y - 0.2 * u * long, 0.1 * u, 0.3 * u * long, 0.08 * u), skin, mode="add")
    S.put(S.bump(x, y, 0.14 * u * wide, 0.12 * u, 0.12 * u), skin, mode="add")
    for sx in (-1, 1):
        S.put(S.bump(x + sx * 0.13 * u * wide, y + 0.03 * u, 0.085 * u, 0.075 * u, 0.07 * u), skin, mode="add")
        S.put(S.bump(x + sx * 0.07 * u * wide, y + 0.075 * u, 0.04 * u, 0.026 * u, 0.05 * u), clay(shade_hex(skin["color"], 0.45)), mode="sub")


def mouth(S, x, y, w, skin, kind="smile", lip=None, teeth=True, tongue=True, asym=0.0, openness=0.6):
    """kind: smile | grin | open | closed | smirk | flat."""
    P = S.pen
    inner = clay("#3d0d0c", sss=0.2, spec=0.3, shine=30)
    lipc = clay(lip or shade_hex(skin["color"], 0.82))
    if kind in ("closed", "flat", "smirk"):
        if kind == "closed":
            pts = bez((x - w, y - 0.05 * w), (x, y + 0.22 * w), (x + w, y - 0.05 * w - asym * w))
        elif kind == "flat":
            pts = bez((x - w, y), (x, y + 0.04 * w), (x + w, y))
        else:
            pts = bez((x - w, y + 0.05 * w), (x + 0.1 * w, y + 0.18 * w), (x + w, y - 0.32 * w))
        S.put(S.bump(x, y + 0.2 * w, 0.75 * w, 0.22 * w, 0.06 * w), lipc, mode="add")
        m = P().line(pts, 0.1 * w).a()
        S.put((m * 0.06 * w, m), clay(shade_hex(skin["color"], 0.4)), mode="sub")
        for px, py in (pts[0], pts[-1]):
            S.put(S.bump(px, py, 0.08 * w, 0.08 * w, 0.03 * w), None, mode="sub")
        return
    if kind == "open":
        up = bez((x - w, y), (x, y - 0.25 * w), (x + w, y))
        lo = bez((x + w, y), (x, y + 1.5 * w * openness), (x - w, y))
    elif kind == "grin":
        up = bez((x - w, y - 0.15 * w), (x, y + 0.12 * w), (x + w, y - 0.15 * w - asym * w))
        lo = bez((x + w, y - 0.15 * w - asym * w), (x + 0.1 * w, y + 0.75 * w), (x - w, y - 0.15 * w))
    else:  # smile
        up = bez((x - w, y - 0.08 * w), (x, y + 0.12 * w), (x + w, y - 0.08 * w - asym * w))
        lo = bez((x + w, y - 0.08 * w - asym * w), (x, y + 0.95 * w * openness), (x - w, y - 0.08 * w))
    poly = up + lo
    m = P().poly(poly).a()
    S.put(S.inflate(m, 0.18 * w, 0.16 * w), inner, mode="sub")
    if teeth:
        ty = np.interp(S.X, [p[0] for p in up], [p[1] for p in up]) if up[0][0] < up[-1][0] else None
        band = smoothstep(0.24 * w, 0.18 * w, S.Y - ty) if ty is not None else 0
        tw = m * band
        S.put((tw * 0.1 * w, tw), glaze("#fbf4e6", spec=0.5, shine=60), mode="add")
    if tongue:
        cy = max(p[1] for p in lo) - 0.2 * w * openness
        t = m * P().ellipse(x + 0.1 * w, cy, 0.5 * w, 0.32 * w * max(openness, 0.5)).a()
        S.put((t * 0.08 * w, t), clay("#c8434a", spec=0.4, shine=40), mode="add")
    # lower lip and corners
    lip_pts = [(px, py + 0.1 * w) for px, py in lo[4:-4]]
    lm = P().line(lip_pts, 0.2 * w).a() * (1 - m)
    S.put(S.inflate(lm, 0.1 * w, 0.06 * w), lipc, mode="add")
    for px, py in (up[0], up[-1]):
        S.put(S.bump(px - 0.04 * w * np.sign(x - px), py, 0.12 * w, 0.12 * w, 0.04 * w), None, mode="sub")


def brow(S, pts, width, mat, h=None):
    """A smooth ridge along a curve (analytic tube, so no polyline joints show)."""
    hh = h if h is not None else width * 0.35
    n = len(pts)
    r = np.interp(np.linspace(0, 1, n), [0, 0.15, 0.85, 1], [0.6, 1, 1, 0.6]) * width / 2
    S.put(S.snake(pts, r, flat=hh / (width / 2)), mat, mode="add")


# ------------------------------------------------------------------ bodies
def bust(S, cx, cy, u, skin, robe, neck=True, shoulder_w=1.9, shoulder_y=2.15, base=0.0):
    S.put(S.dome(cx, cy + shoulder_y * u, shoulder_w * u, 1.05 * u, 0.85 * u), robe, base=base)
    if neck:
        S.put(S.dome(cx, cy + 1.05 * u, 0.42 * u, 0.62 * u, 0.78 * u), skin, base=base, k=0.06 * u)


def collar(S, cx, cy, rx, ry, width, mat, a0=15, a1=165, h=None):
    pts = [(cx + rx * math.cos(math.radians(a)), cy + ry * math.sin(math.radians(a))) for a in np.linspace(a0, a1, 48)]
    S.put(S.snake(pts, width / 2, flat=(h if h else width * 0.4) / (width / 2)), mat, mode="add")


def hand(S, x, y, s, angle=0.0, skin=None, spread=1.0, rings=(), ring_mat=None, gem="#d8432b", base=60.0, mirror=False,
         fingers=(1, 1, 1, 1, 1), pads=False, curl=None):
    """An open hand, palm towards the viewer, wrist at (x, y) pointing down, rotated by `angle` (deg, + = clockwise).
    s = palm half-width. rings: finger indices (0 thumb .. 4 pinky) that wear a ring. fingers: 1 up, 0 folded."""
    a = math.radians(angle)
    ca, sa = math.cos(a), math.sin(a)
    mx = -1 if mirror else 1

    def T(px, py):  # local (x right, y up from wrist) -> canvas
        px *= mx
        return (x + px * ca + py * sa, y - (py * ca - px * sa))

    P = S.pen
    # palm
    pc = T(0, 1.15 * s)
    palm = np.maximum(P().ellipse(*T(0, 0.55 * s), 0.66 * s, 0.66 * s).a(1),
                      P().ellipse(*T(0.02 * s, 1.35 * s), 0.98 * s, 0.85 * s).a(1))
    fm = np.zeros_like(palm)
    lens = [0.95, 1.35, 1.5, 1.38, 1.05]
    roots = [(-0.95, 1.0), (-0.62, 1.95), (-0.2, 2.05), (0.24, 2.0), (0.64, 1.82)]
    angs = [-58, -14, -3, 8, 22]
    tips = []
    for i in range(5):
        if not fingers[i]:
            tips.append(None); continue
        rx, ry = roots[i]
        ang = math.radians(angs[i] * spread)
        L = lens[i] * s
        if i == 0:
            mid = (rx * s - 0.35 * L, ry * s + 0.35 * L)
            tip = (mid[0] + math.sin(ang - 0.3) * 0.7 * L, mid[1] + math.cos(ang - 0.3) * 0.7 * L)
            pts = [T(rx * s + 0.3 * s, ry * s - 0.4 * s), T(rx * s, ry * s), T(*mid), T(*tip)]
        else:
            tip = (rx * s + math.sin(ang) * L, ry * s + math.cos(ang) * L)
            pts = [T(rx * s - math.sin(ang) * 0.4 * s, ry * s - math.cos(ang) * 0.4 * s), T(*tip)]
        wdt = (0.44 if i in (1, 2, 3) else 0.42) * s * (0.92 if i == 4 else 1.0)
        fm = np.maximum(fm, P().line(pts, wdt).a(1.0))
        tips.append((pts, wdt, ang))
    whole = np.maximum(palm, fm)
    S.put(S.inflate(whole, 0.24 * s, 0.26 * s), skin, base=base)
    S.put(S.bump(*pc, 0.75 * s, 0.8 * s, 0.14 * s, rot=-a * mx), skin, mode="add")
    # knuckle creases and nail/pads
    for i, t in enumerate(tips):
        if t is None: continue
        pts, wdt, ang = t
        (x0, y0), (x1, y1) = pts[-2], pts[-1]
        dx, dy = x1 - x0, y1 - y0; d = math.hypot(dx, dy); ux, uy = dx / d, dy / d
        for frac in ((0.55,) if i == 0 else (0.42, 0.7)):
            px, py = x1 - ux * d * (1 - frac) * 0.9, y1 - uy * d * (1 - frac) * 0.9
            cr = [(px - uy * wdt * 0.3, py + ux * wdt * 0.3), (px + uy * wdt * 0.3, py - ux * wdt * 0.3)]
            m = P().line(cr, wdt * 0.09).a(0.8)
            S.put((m * 0.025 * s, m), None, mode="sub")
        if pads:
            tx, ty = x1 - ux * wdt * 0.15, y1 - uy * wdt * 0.15
            S.put(S.bump(tx, ty, wdt * 0.62, wdt * 0.62, 0.12 * s), skin, mode="add")
        if i in rings:
            rf = 0.24 if i == 0 else 0.3
            px, py = x0 + dx * (rf if i else 0.3), y0 + dy * (rf if i else 0.3)
            px, py = (x0 + dx * 0.32, y0 + dy * 0.32) if i else (pts[2][0] + (x1 - pts[2][0]) * 0.1, pts[2][1] + (y1 - pts[2][1]) * 0.1)
            band = [(px - uy * wdt * 0.62, py + ux * wdt * 0.62), (px + uy * wdt * 0.62, py - ux * wdt * 0.62)]
            m = P().line(band, wdt * 0.36).a(0.8)
            S.put(S.inflate(m, wdt * 0.18, wdt * 0.2), ring_mat, mode="add")
            if gem:
                g = S.dome(px + ux * wdt * 0.02, py + uy * wdt * 0.02, wdt * 0.2, wdt * 0.2, wdt * 0.18)
                S.put(g, glaze(gem, spec=0.9, shine=140), mode="add")
    return T


def disc(S, cx, cy, r, mat, h=8.0, rim=None, base=0.0):
    S.put(S.inflate(S.pen().circle(cx, cy, r).a(), h * 1.5, h), mat, base=base)
    if rim:
        m = S.pen().circle(cx, cy, r).a() - S.pen().circle(cx, cy, r - rim).a()
        S.put(S.inflate(np.clip(m, 0, 1), rim / 2, rim * 0.4), None, mode="add")
