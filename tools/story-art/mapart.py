"""The journey map (1200x2400 portrait): a winding road from the Market Gate (bottom) up to the Council of the
Count (top), through the five regions, with stone pads for the 16 level nodes. Node positions are returned
normalised (x/W, y/H) for the manifest; the region bands are painted around the nodes so they always agree."""
import math
import numpy as np
from scipy import ndimage as ndi
from sculpt import Sculpt, clay, glaze, metal, wood, cloth, bez, hexc, smoothstep, ramp, fbm, F32
from figures import shade_hex
from gods import glyph_pts
from paint import Paint

W, H = 1200, 2400
REGIONS = ["market-gate", "dusk-creek", "forge-hills", "harmattan-court", "hall-of-numbers", "council"]
GROUND = {
    "market-gate": ["#7a4a2e", "#5a3422"],
    "dusk-creek": ["#3a2c6e", "#251c52"],
    "forge-hills": ["#4a1e22", "#2e1218"],
    "harmattan-court": ["#c9a066", "#a87e4a"],
    "hall-of-numbers": ["#141c48", "#0c1234"],
    "council": ["#0b0f30", "#060820"],
}

CTRL = [(600, 2370), (330, 2260), (420, 2110), (860, 2040), (900, 1890), (520, 1800), (300, 1670), (500, 1550), (880, 1480),
        (870, 1320), (440, 1250), (300, 1110), (660, 1030), (900, 900), (600, 790), (300, 690), (420, 560), (840, 500),
        (800, 370), (600, 250)]


def catmull(pts, n=24):
    P = [pts[0]] + list(pts) + [pts[-1]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = map(np.array, (P[i - 1], P[i], P[i + 1], P[i + 2]))
        for t in np.linspace(0, 1, n, endpoint=False):
            t2, t3 = t * t, t * t * t
            out.append(tuple(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)))
    out.append(tuple(pts[-1]))
    return out


def nodes_on(path):
    pts = np.array(path); seg = np.hypot(*np.diff(pts, axis=0).T); cum = np.concatenate([[0], np.cumsum(seg)])
    out = []
    # 15 duel nodes evenly along the road (3 per region), the finale at the road's end
    for k in range(15):
        s = cum[-1] * (0.035 + 0.885 * k / 14 + (0.012 * ((k % 3) - 1)))
        i = np.searchsorted(cum, s)
        out.append(tuple(map(float, pts[min(i, len(pts) - 1)])))
    out.append(tuple(map(float, pts[-1])))
    return out


def build():
    path = catmull(CTRL)
    nodes = nodes_on(path)
    # region boundaries: between the 3rd and 4th node of each pair of chapters
    bounds = [H]
    for k in range(5):
        a, b = nodes[3 * k + 2], nodes[min(3 * k + 3, 15)]
        bounds.append((a[1] + b[1]) / 2)
    bounds.append(0)
    P = Paint(W, H, seed=8)
    rng = np.random.default_rng(4)
    # ground bands with soft transitions
    weights = []
    for i in range(6):
        lo, hi = bounds[i + 1], bounds[i]
        w = smoothstep(lo - 60, lo + 60, P.Y) * (1 - smoothstep(hi - 60, hi + 60, P.Y))
        weights.append(w)
    tot = sum(weights) + 1e-6
    img = np.zeros_like(P.img)
    for i, r in enumerate(REGIONS):
        lo, hi = bounds[i + 1], bounds[i]
        g = P.tex(P.vgrad(GROUND[r], lo, hi), 0.12, seed=i)
        img += g * (weights[i] / tot)[..., None]
    P.img = img
    band = {r: (bounds[i + 1], bounds[i]) for i, r in enumerate(REGIONS)}
    # --- region dressing (painted)
    lo, hi = band["dusk-creek"]
    water = P.M()
    pts_l = [(x, lo + 60 + 25 * math.sin(x / 90)) for x in np.linspace(-10, W + 10, 60)]
    pts_h = [(x, hi - 60 + 25 * math.sin(x / 110 + 1)) for x in np.linspace(W + 10, -10, 60)]
    water.poly(pts_l + pts_h)
    wa = water.a(3)
    P.fill(wa, P.vgrad(["#4a3a9a", "#2a2a7a", "#3a2a80"], lo, hi), tex=0.05)
    rip = P.M()
    for _ in range(160):
        x, y = rng.uniform(0, W), rng.uniform(lo + 70, hi - 70)
        rip.line([(x, y), (x + rng.uniform(15, 50), y)], 2)
    P.add(rip.a() * wa, "#a8a0ff", 0.25)
    P.glow(980, (lo + hi) / 2, 160, "#f08a5d", 0.25)
    lo, hi = band["harmattan-court"]
    dm = P.M()
    for _ in range(30):
        x, y = rng.uniform(-100, W), rng.uniform(lo, hi)
        dm.line([(x, y), (x + rng.uniform(150, 400), y - rng.uniform(10, 50))], rng.uniform(6, 16))
    P.add(dm.a(10), "#fff0d0", 0.15)
    for r in ("hall-of-numbers", "council"):
        lo, hi = band[r]
        sm = P.M()
        for _ in range(260 if r == "council" else 120):
            sm.circle(rng.uniform(0, W), rng.uniform(max(0, lo - 40), hi), rng.uniform(0.8, 2.2))
        a = sm.a() * (1 - smoothstep(hi - 80, hi + 40, P.Y))
        P.add(a, "#e8ecff", 0.9); P.add(ndi.gaussian_filter(a, 2), "#e8ecff", 0.6)
    lo, hi = band["hall-of-numbers"]
    grid = P.M()
    for x in np.arange(0, W, 80): grid.line([(x, lo), (x, hi)], 1.5)
    for y in np.arange(lo, hi, 80): grid.line([(0, y), (W, y)], 1.5)
    P.add(grid.a() * smoothstep(lo, lo + 80, P.Y) * (1 - smoothstep(hi - 80, hi, P.Y)), "#8fa6ff", 0.12)
    for _ in range(16):
        gx, gy = rng.uniform(60, W - 60), rng.uniform(lo + 40, hi - 40)
        n = int(rng.integers(1, 6)); pts = glyph_pts(n, gx, gy, rng.uniform(10, 20), rot=rng.uniform(0, 6))
        g = P.M()
        for x, y in pts: g.circle(x, y, 3)
        if n > 1: g.line(pts, 1.2, caps=False)
        P.add(g.a(), "#ffd86a", 1.0); P.add(ndi.gaussian_filter(g.a(), 3), "#ffb030", 1.0)
    lo, hi = band["council"]
    for k in range(13):
        a = math.radians(180 + k * 15)
        gx, gy = 600 + 520 * math.cos(a), 300 + 260 * math.sin(a)
        pts = glyph_pts(k % 5 + 1, gx, gy, 12, rot=a)
        g = P.M()
        for x, y in pts: g.circle(x, y, 3)
        if len(pts) > 1: g.line(pts, 1.2, caps=False)
        P.add(g.a(), "#ffe08a", 1.0); P.add(ndi.gaussian_filter(g.a(), 3), "#ffb030", 1.0)
    # --- the road (sand), planks where it crosses water
    road = P.M().line(path, 60).a(1)
    edge = P.M().line(path, 74).a(1)
    P.fill(edge, "#2a1a12", op=0.55)
    P.fill(road, P.vgrad(["#e2c08a", "#d8b07a", "#c99a62"], 0, H), tex=0.1)
    lo, hi = band["dusk-creek"]
    plank = P.M()
    pts = np.array(path)
    for i in range(0, len(pts) - 1, 2):
        (x0, y0), (x1, y1) = pts[i], pts[i + 1]
        if not (lo + 40 < y0 < hi - 40): continue
        dx, dy = x1 - x0, y1 - y0; L = math.hypot(dx, dy) + 1e-6; nx, ny = -dy / L, dx / L
        plank.line([(x0 + nx * 34, y0 + ny * 34), (x0 - nx * 34, y0 - ny * 34)], 9)
    pa = plank.a()
    P.fill(np.clip(road * 1.2, 0, 1) * smoothstep(lo + 30, lo + 60, P.Y) * (1 - smoothstep(hi - 60, hi - 30, P.Y)), "#5a3a22", op=1.0)
    P.fill(pa, "#a8703a", op=1.0, tex=0.15)
    dash = P.M()
    for i in range(0, len(pts) - 1, 3):
        x, y = pts[i]
        dash.circle(x + rng.uniform(-14, 14), y + rng.uniform(-14, 14), rng.uniform(3, 6))
    P.fill(dash.a() * road * (1 - (pa > 0.01)), "#a88050", op=0.6)

    # --- sculpted dressing and node pads
    def dress(S):
        Pm = S.pen
        def far_from_road(x, y, r):
            d = min(math.hypot(x - px, y - py) for px, py in path[::3])
            return d > r + 50
        def scatter(lo_, hi_, n, fn, r):
            tries = 0; placed = 0
            while placed < n and tries < n * 30:
                tries += 1
                x, y = rng.uniform(40, W - 40), rng.uniform(lo_ + 50, hi_ - 50)
                if far_from_road(x, y, r): fn(x, y); placed += 1
        lo, hi = band["market-gate"]
        def stall(x, y):
            c = ["#f05d4e", "#0e9f6e", "#f6c744", "#3b4ba8"][int(rng.integers(0, 4))]
            S.put(S.inflate(Pm().rect(x - 30, y - 8, x + 30, y + 22, r=4).a(), 8, 14), wood("#8a5a2e"), base=4)
            roof = Pm().poly([(x - 40, y - 2), (x - 26, y - 34), (x + 26, y - 34), (x + 40, y - 2)]).a()
            tex = np.zeros(S.A.shape, F32); tex[...] = hexc(c); tex[((S.X - x) // 10).astype(int) % 2 == 0] = hexc("#fff1d0")
            S.put(S.inflate(roof, 8, 12), cloth(tex), base=20)
        scatter(lo, hi, 10, stall, 40)
        gx, gy = 900, hi - 230
        for tx in (gx - 70, gx + 70):
            S.put(S.inflate(Pm().rect(tx - 34, gy - 120, tx + 34, gy + 20).a(), 14, 30), clay("#b06a3a", grain=0.6), base=10)
            S.put(S.dome(tx, gy - 120, 36, 14, 18), clay("#b06a3a"), base=36)
        lint = Pm().rect(gx - 70, gy - 100, gx + 70, gy + 20).a() - np.clip(Pm().rect(gx - 36, gy - 50, gx + 36, gy + 20).a() + Pm().ellipse(gx, gy - 50, 36, 36).a(), 0, 1)
        S.put(S.inflate(np.clip(lint, 0, 1), 12, 26), clay("#9a5a32", grain=0.6), base=10)
        lo, hi = band["dusk-creek"]
        def mangrove(x, y):
            for k in range(5):
                S.put(S.dome(x + rng.uniform(-30, 30), y + rng.uniform(-20, 20), rng.uniform(26, 40), rng.uniform(20, 30), 24), clay("#1e5a4a", grain=0.6), base=10)
        scatter(lo, hi, 8, mangrove, 50)
        def canoe(x, y):
            hull = Pm().poly(bez((x - 50, y), (x, y + 18), (x + 50, y)) + bez((x + 50, y), (x, y + 6), (x - 50, y))).a(1)
            S.put(S.inflate(hull, 6, 10), wood("#6a3a1a"), base=4)
        scatter(lo, hi, 3, canoe, 50)
        lo, hi = band["forge-hills"]
        def hill(x, y):
            w = rng.uniform(70, 110); h = rng.uniform(90, 140)
            pk = Pm().poly([(x - w, y + 30), (x - 0.15 * w, y - h), (x + 0.2 * w, y - h + 8), (x + w, y + 30)]).a(2)
            S.put(S.inflate(pk, 0.5 * w, 0.8 * w), clay("#7a4232", grain=0.6, mottle=0.12), base=0)
            S.paint(pk * smoothstep(y - h + 40, y - h + 10, S.Y), clay("#c06a3a"))
        scatter(lo, hi, 6, hill, 100)
        def kiln(x, y):
            S.put(S.dome(x, y, 30, 34, 30), clay("#9a5230", grain=0.6), base=10)
            m = Pm().ellipse(x, y + 12, 11, 14).a()
            S.put((m * 10, m), clay("#ffcf6a"), mode="sub"); S.glow(m, "#ffa030", 1.5)
        scatter(lo, hi, 5, kiln, 40)
        lo, hi = band["harmattan-court"]
        def wall(x, y):
            w = rng.uniform(70, 140)
            S.put(S.inflate(Pm().rect(x - w, y - 24, x + w, y + 10).a(), 10, 22), clay("#d8b47a", grain=0.6), base=6)
            for mx in np.arange(x - w + 12, x + w, 24):
                S.put(S.dome(mx, y - 24, 8, 14, 10), clay("#d8b47a"), base=24)
        scatter(lo, hi, 5, wall, 140)
        def dune(x, y):
            S.put(S.dome(x, y, rng.uniform(90, 140), rng.uniform(26, 40), 20), clay("#e2c08a", grain=0.6), base=0)
        scatter(lo, hi, 5, dune, 120)
        lo, hi = band["hall-of-numbers"]
        def pillar(x, y):
            S.put(S.inflate(Pm().rect(x - 16, y - 80, x + 16, y + 10).a(), 12, 16), clay("#2a3466", grain=0.4), base=10)
            S.put(S.inflate(Pm().rect(x - 24, y - 92, x + 24, y - 76, r=4).a(), 6, 10), clay("#3a4686"), base=20)
            for px, py in glyph_pts(int(rng.integers(1, 6)), x, y - 40, 8):
                m = Pm().circle(px, py, 2.5).a(); S.glow(m, "#ffd86a", 1.0)
        scatter(lo, hi, 9, pillar, 40)
        # the council table at the road's end
        tx, ty = nodes[-1]
        S.put(S.inflate(Pm().ellipse(tx, ty + 6, 120, 52).a(), 20, 30), clay("#1c2050", grain=0.4), base=4)
        S.put(S.inflate(Pm().ellipse(tx, ty, 116, 46).a(), 14, 20), clay("#2c3268", spec=0.4), base=22)
        for k, c in enumerate(("#3f9e45", "#5a4fb8", "#e8b030", "#ece2cc")):
            a = math.radians(200 + k * 47)
            S.put(S.dome(tx + 150 * math.cos(a), ty + 66 * math.sin(a) - 10, 22, 30, 26), clay(c), base=10)
        # node pads
        for i, (x, y) in enumerate(nodes[:-1]):
            S.put(S.inflate(Pm().circle(x, y, 46).a(), 12, 14), clay("#efe2c4", grain=0.5), base=12)
            S.put(S.bump(x, y, 36, 36, 3), clay("#d9c49a"), mode="sub")
    S = Sculpt(W, H, 1, seed=2)
    dress(S)
    im = S.render(key=(-0.4, -0.6, 0.7), key_col="#ffe8c8", key_i=0.85, rim_col="#9fb4ff", rim_i=0.4, sky="#4a5aa0", ground="#3a2a2a", amb_i=0.5, shadow=0.7)
    a = np.asarray(im, F32)[..., 3] / 255
    sh = ndi.gaussian_filter(ndi.shift(a, (10, 6), order=1), 8)
    P.img *= (1 - 0.45 * np.clip(sh - a, 0, 1))[..., None]
    P.over(im)
    P.glow(nodes[-1][0], nodes[-1][1], 220, "#f6c744", 0.18)
    P.vignette(0.3); P.grain(0.01)
    norm = [(round(x / W, 4), round(y / H, 4)) for x, y in nodes]
    regions = {r: [round(band[r][0] / H, 4), round(band[r][1] / H, 4)] for r in REGIONS}
    return P.image(), norm, regions
