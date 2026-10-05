"""The five gods: 1024x1024 sculpted busts. Each builder returns (image, meta)."""
import math
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from sculpt import fade_bottom, Sculpt, M, clay, glaze, metal, wood, cloth, bez, hexc, smoothstep, fbm, ramp, F32
from figures import head, eye, nose, mouth, brow, bust, collar, hand, disc, shade_hex, mix_hex

SIZE = 1024


def glyph_pts(n, cx, cy, r, rot=0.0):
    """Invented 'count glyphs': n dots arranged as a little constellation (1..5), used for the god of numbers."""
    if n == 1: P = [(0, 0)]
    elif n == 2: P = [(-0.6, 0.3), (0.6, -0.3)]
    elif n == 3: P = [(-0.7, 0.5), (0, -0.6), (0.7, 0.5)]
    elif n == 4: P = [(-0.6, -0.6), (0.6, -0.6), (0.6, 0.6), (-0.6, 0.6)]
    else: P = [(-0.65, -0.65), (0.65, -0.65), (0, 0), (-0.65, 0.65), (0.65, 0.65)]
    c, s = math.cos(rot), math.sin(rot)
    return [(cx + r * (px * c - py * s), cy + r * (px * s + py * c)) for px, py in P]


# ======================================================================= Sarkin Yatsu
def sarkin_yatsu(ss=2):
    S = Sculpt(SIZE, SIZE, ss, seed=3)
    P = S.pen
    skin = clay("#7a4428")
    robe = cloth("#c9962f")
    gold = metal("#e8b030")
    cx, cy, u = 512, 470, 190
    # halo of rays (crown of the sun behind him)
    rays = P()
    for k in range(10):
        a = math.radians(-180 + k * 20 + 10)
        rays.poly([(cx + 300 * math.cos(a - 0.09), cy - 40 + 300 * math.sin(a - 0.09)), (cx + 470 * math.cos(a), cy - 40 + 470 * math.sin(a)),
                   (cx + 300 * math.cos(a + 0.09), cy - 40 + 300 * math.sin(a + 0.09))])
    rm = rays.a() * smoothstep(cy + 160, cy + 60, S.Y)
    S.put(S.inflate(rm, 14, 10), metal("#c88a1e", spec=0.6), base=0)
    ring = np.clip(P().circle(cx, cy - 40, 330).a() - P().circle(cx, cy - 40, 296).a(), 0, 1) * smoothstep(cy + 160, cy + 60, S.Y)
    S.put(S.inflate(ring, 17, 16), gold, base=0)
    # robe + shoulders
    bust(S, cx, cy, u, skin, robe, shoulder_w=2.05, shoulder_y=2.1, base=20)
    # embroidered yoke: invented interlocking knot band
    for r in (1.18, 1.32):
        collar(S, cx, cy + 1.25 * u, 0.62 * u * r, 0.45 * u * r, 14, metal("#f0c040", spec=0.6, grain=0.2), a0=10, a1=170)
    for k in range(7):
        a = math.radians(25 + k * 21.7)
        px, py = cx + 0.78 * u * math.cos(a), cy + 1.25 * u + 0.56 * u * math.sin(a)
        S.put(S.bump(px, py, 13, 13, 9), glaze("#2e8b57" if k % 2 else "#d8432b", spec=0.8, shine=120), mode="add")
    # robe folds, a maroon under-robe at the neck and a chest medallion of five gold "fingers"
    for k in (-3, -2, -1, 1, 2, 3):
        pts = bez((cx + k * 0.42 * u, cy + 1.75 * u), (cx + k * 0.55 * u, cy + 2.3 * u), (cx + k * 0.62 * u, cy + 3.0 * u))
        S.put(S.snake(pts, np.interp(np.linspace(0, 1, len(pts)), [0, 0.2, 1], [0.04 * u, 0.11 * u, 0.12 * u]), flat=0.45), None, mode="add")
    vm = P().poly([(cx - 0.5 * u, cy + 1.45 * u), (cx + 0.5 * u, cy + 1.45 * u), (cx, cy + 2.15 * u)]).a(1.2)
    S.put(S.inflate(vm, 0.08 * u, 0.04 * u), cloth("#7a1f2a"), mode="add")
    mc = (cx, cy + 2.35 * u)
    for k in range(5):
        a = math.radians(-90 + (k - 2) * 34)
        pts = [(mc[0] + 0.12 * u * math.cos(a), mc[1] + 0.12 * u * math.sin(a)), (mc[0] + 0.42 * u * math.cos(a), mc[1] + 0.42 * u * math.sin(a))]
        S.put(S.inflate(P().line(pts, 0.13 * u).a(), 0.065 * u, 0.07 * u), gold, mode="add")
    S.put(S.bump(*mc, 0.2 * u, 0.2 * u, 0.1 * u), gold, mode="add")
    S.put(S.bump(*mc, 0.1 * u, 0.1 * u, 0.08 * u), glaze("#d8432b", spec=0.9, shine=140), mode="add")
    hd = head(S, cx, cy, u, skin, jaw=1.08, cheeks=1.6, base=40)
    # beard: a full, curly beard framing the jaw (a crescent under the cheeks)
    bm = np.clip(P().ellipse(cx, cy + 0.6 * u, 0.97 * u, 0.86 * u).a() - P().ellipse(cx, cy + 0.12 * u, 0.86 * u, 0.62 * u).a(3), 0, 1)
    beard = clay("#3a2414", grain=0.9, sss=0.15)
    S.put(S.inflate(bm, 0.22 * u, 0.2 * u), beard, mode="add")
    rng = np.random.default_rng(5)
    for _ in range(170):
        a = rng.uniform(-0.2, math.pi + 0.2); rr = rng.uniform(0.55, 1.0)
        px, py = cx + 0.92 * u * rr * math.cos(a), cy + 0.56 * u + 0.82 * u * rr * math.sin(a)
        if bm[int(py * ss), int(px * ss)] > 0.5:
            S.put(S.bump(px, py, 16, 16, 8), beard, mode="add")
    # face features
    for sx in (-1, 1):
        eye(S, cx + sx * hd["eye_dx"], hd["eye_y"], 0.2 * u, 0.18 * u, skin, iris="#5a2e10", lid=0.2, low=0.1, tilt=0.0, look=(0, -0.2))
        brow(S, bez((cx + sx * 0.12 * u, hd["eye_y"] - 0.34 * u), (cx + sx * 0.36 * u, hd["eye_y"] - 0.6 * u), (cx + sx * 0.64 * u, hd["eye_y"] - 0.36 * u)), 0.13 * u, beard)
    nose(S, cx, hd["nose_y"], u, skin, wide=1.25)
    # moustache
    for sx in (-1, 1):
        pts = bez((cx + sx * 0.04 * u, hd["nose_y"] + 0.15 * u), (cx + sx * 0.38 * u, hd["nose_y"] + 0.1 * u), (cx + sx * 0.56 * u, hd["nose_y"] + 0.36 * u))
        brow(S, pts, 0.15 * u, beard, h=0.08 * u)
    mouth(S, cx, hd["mouth_y"] + 0.04 * u, 0.4 * u, skin, kind="open", openness=0.75, lip="#5a2a1a")
    # turban: a big wrapped dome with crossing folds, and a gold crown band
    tcol = cloth("#f1e4c4", grain=0.4)
    S.put(S.dome(cx, cy - 0.78 * u, 1.18 * u, 0.88 * u, 0.9 * u), tcol, base=60, k=0.1 * u)
    S.put(S.bump(cx, cy - 1.3 * u, 0.62 * u, 0.42 * u, 0.6 * u), tcol, mode="add")
    for k in range(5):
        y0 = cy - 0.35 * u - k * 0.26 * u
        pts = bez((cx - 1.15 * u + k * 0.1 * u, y0 + 0.2 * u), (cx, y0 - 0.25 * u - k * 0.05 * u), (cx + 1.15 * u - k * 0.1 * u, y0 - 0.15 * u))
        m = P().line(pts, 0.2 * u).a() * P().ellipse(cx, cy - 0.78 * u, 1.18 * u, 0.88 * u).a()
        S.put(S.inflate(m, 0.1 * u, 0.06 * u), cloth("#e7d3a6" if k % 2 else "#f4e9cf"), mode="add")
    # ochre stripe on the wrap
    m = P().line(bez((cx - 0.9 * u, cy - 1.0 * u), (cx, cy - 1.45 * u), (cx + 0.95 * u, cy - 0.9 * u)), 0.08 * u).a() * P().ellipse(cx, cy - 0.78 * u, 1.18 * u, 0.88 * u).a()
    S.paint(m, cloth("#c06a1e"))
    band = P().line(bez((cx - 1.08 * u, cy - 0.32 * u), (cx, cy - 0.62 * u), (cx + 1.08 * u, cy - 0.32 * u)), 0.2 * u).a()
    S.put(S.inflate(band, 0.1 * u, 0.1 * u), gold, mode="add")
    # crown points on the band
    for k in range(-2, 3):
        bx = cx + k * 0.4 * u
        by = cy - 0.55 * u + abs(k) ** 1.6 * 0.05 * u
        tri = P().poly([(bx - 0.15 * u, by), (bx, by - (0.5 - abs(k) * 0.08) * u), (bx + 0.15 * u, by)]).a()
        S.put(S.inflate(tri, 0.06 * u, 0.12 * u), gold, mode="add")
        S.put(S.bump(bx, by - (0.5 - abs(k) * 0.08) * u, 0.06 * u, 0.06 * u, 0.06 * u), glaze("#d8432b", spec=0.9, shine=140), mode="add")
    S.put(S.bump(cx, cy - 0.5 * u, 0.13 * u, 0.15 * u, 0.12 * u), glaze("#2e8b57", spec=0.9, shine=140), mode="add")
    # hands: a ring on every finger but one (his right pinky is reserved for you)
    for sx in (-1, 1):
        rings = (0, 1, 2, 3, 4) if sx < 0 else (0, 1, 2, 3)
        hand(S, cx + sx * 1.62 * u, cy + 1.3 * u, 0.42 * u, angle=sx * 12, skin=skin, spread=1.15, rings=rings, ring_mat=gold,
             gem="#d8432b", base=150, mirror=sx < 0)
        # sleeve: from the wrist down into the robe
        sl = P().line([(cx + sx * 1.6 * u, cy + 1.45 * u), (cx + sx * 1.52 * u, cy + 2.2 * u), (cx + sx * 1.3 * u, cy + 3.0 * u)], 0.62 * u).a(1.5)
        S.put(S.inflate(sl, 0.3 * u, 0.3 * u), robe, base=110)
        collar(S, cx + sx * 1.6 * u, cy + 1.42 * u, 0.3 * u, 0.1 * u, 12, gold, a0=0, a1=180)
    img = S.render(rim_col="#ffcf6a", rim_i=0.6)
    return img, dict(avatar=(512, 450, 330), palette=["#c9962f", "#e8b030", "#f1e4c4", "#7a4428", "#d8432b"], accent="#e8b030")


def spiral(cx, cy, r0, r1, a0, a1, n=40):
    return [(cx + (r0 + (r1 - r0) * t) * math.cos(math.radians(a0 + (a1 - a0) * t)),
             cy + (r0 + (r1 - r0) * t) * math.sin(math.radians(a0 + (a1 - a0) * t))) for t in np.linspace(0, 1, n)]


def stripes_by(S, w, t, mats, freq):
    """Paint alternating bands along a snake's parameter t."""
    k = (np.floor(t * freq).astype(int)) % len(mats)
    for i, m in enumerate(mats):
        if m is not None:
            S.paint(w * (k == i), m)


# ======================================================================= Kpata
def kpata(ss=2):
    S = Sculpt(SIZE, SIZE, ss, seed=11)
    P = S.pen
    skin = clay("#3f9e45", sss=0.5)
    dark = clay("#2a7436", sss=0.45)
    fresh = clay("#a8de5a", sss=0.55)
    ochre = clay("#e8a530", sss=0.4)
    cream = clay("#ecd98a", sss=0.5)
    cx, cy, u = 512, 540, 195
    # the tail: from behind his left shoulder, up and over his head, ending in a curl. The last stretch is new
    # (it grew back after his last lie): lighter, smooth, with a ring where it joined.
    path = bez((cx - 1.25 * u, cy + 2.4 * u), (cx - 2.2 * u, cy + 0.8 * u), (cx - 1.9 * u, cy - 1.0 * u), (cx - 0.9 * u, cy - 1.95 * u), n=30)
    path += bez((cx - 0.9 * u, cy - 1.95 * u), (cx + 0.2 * u, cy - 2.5 * u), (cx + 1.2 * u, cy - 2.1 * u), n=16)[1:]
    path += spiral(cx + 1.32 * u, cy - 1.42 * u, 0.62 * u, 0.06 * u, -110, 250, n=46)[1:]
    radii = np.interp(np.linspace(0, 1, len(path)), [0, 0.4, 0.75, 1], [0.36 * u, 0.28 * u, 0.17 * u, 0.05 * u])
    zt = S.snake(path, radii, flat=0.8); T = S.last_t
    w = S.put(zt, skin, base=0)
    stripes_by(S, w * (T < 0.62), T, [None, dark], 26)
    S.paint(w * smoothstep(0.6, 0.64, T), fresh)
    ring = np.exp(-((T - 0.62) / 0.006) ** 2) * w
    S.put((ring * 0.05 * u, ring), clay("#1c4a24"), mode="sub")
    rng = np.random.default_rng(2)
    for tt in np.linspace(0.05, 0.55, 9):
        i = int(tt * (len(path) - 1)); px, py = path[i]
        S.put(S.bump(px + rng.uniform(-8, 8), py + rng.uniform(-8, 8), 0.07 * u, 0.07 * u, 0.04 * u), ochre, mode="add")
    # shoulders in a striped market wrap
    bust(S, cx, cy, u, skin, cloth("#f05d4e"), shoulder_w=1.55, shoulder_y=2.15, base=30)
    for k in range(6):
        pts = bez((cx - 1.5 * u, cy + (1.85 + 0.17 * k) * u), (cx, cy + (1.55 + 0.2 * k) * u), (cx + 1.5 * u, cy + (1.85 + 0.17 * k) * u))
        m = P().line(pts, 0.07 * u).a() * P().ellipse(cx, cy + 2.15 * u, 1.55 * u, 1.05 * u).a()
        S.paint(m, cloth(["#f6c744", "#11603a", "#fff1d0"][k % 3]))
    # head: wide skull, round snout, bulging eye turrets
    S.put(S.dome(cx, cy - 0.08 * u, 1.24 * u, 0.9 * u, 0.85 * u), skin, base=60)
    S.put(S.dome(cx, cy + 0.32 * u, 1.04 * u, 0.62 * u, 0.88 * u), skin, base=60, k=0.12 * u)
    S.paint(P().ellipse(cx, cy + 0.74 * u, 0.62 * u, 0.2 * u).a(10), cream)
    for sx in (-1, 1):
        S.put(S.dome(cx + sx * 0.72 * u, cy - 0.55 * u, 0.44 * u, 0.42 * u, 1.05 * u), skin, base=60, k=0.1 * u)
    spots = [(-0.25, -0.62, 0.075), (0.0, -0.72, 0.06), (0.22, -0.6, 0.08), (-0.08, -0.48, 0.05), (0.1, -0.4, 0.045),
             (-1.02, -0.05, 0.06), (-0.92, 0.12, 0.045), (-1.08, 0.2, 0.04), (1.0, -0.08, 0.06), (1.08, 0.1, 0.045), (0.92, 0.16, 0.04),
             (-0.45, -0.95, 0.04), (0.42, -0.98, 0.04)]
    for dx, dy, r in spots:
        S.put(S.bump(cx + dx * u, cy + dy * u, r * u, r * u, 0.035 * u), ochre, mode="add")
    # eyes: his left one half-lidded and sly, the other winking
    eye(S, cx - 0.72 * u, cy - 0.58 * u, 0.3 * u, 0.3 * u, skin, iris="#f2b632", pupil="#120a02", slit=True, lid=0.46, low=0.14,
        tilt=0.35, look=(0.35, 0.0), iris_r=0.78, lash="#1c4a24")
    eye(S, cx + 0.72 * u, cy - 0.56 * u, 0.3 * u, 0.28 * u, skin, closed="happy", lash="#1c4a24")
    brow(S, bez((cx - 1.02 * u, cy - 0.88 * u), (cx - 0.7 * u, cy - 1.02 * u), (cx - 0.4 * u, cy - 0.92 * u)), 0.09 * u, dark)
    brow(S, bez((cx + 0.42 * u, cy - 0.98 * u), (cx + 0.7 * u, cy - 1.08 * u), (cx + 1.0 * u, cy - 0.94 * u)), 0.09 * u, dark)
    for sx in (-1, 1):
        S.put(S.bump(cx + sx * 0.2 * u, cy + 0.02 * u, 0.05 * u, 0.035 * u, 0.06 * u), clay("#14361a"), mode="sub")
    # the grin: wide, lopsided, a little tongue at the corner
    mouth(S, cx + 0.04 * u, cy + 0.38 * u, 0.86 * u, skin, kind="grin", asym=0.22, lip="#2f8a3c", teeth=True, tongue=False)
    tg = S.snake(bez((cx + 0.7 * u, cy + 0.3 * u), (cx + 0.95 * u, cy + 0.42 * u), (cx + 1.08 * u, cy + 0.3 * u), n=12),
                 np.linspace(0.08 * u, 0.05 * u, 12), flat=0.6)
    S.put(tg, clay("#f05d6e", spec=0.5, shine=50), mode="max", base="surf")
    # a gecko hand by his cheek, toe pads spread
    hand(S, cx + 1.42 * u, cy + 1.32 * u, 0.3 * u, angle=18, skin=skin, spread=1.45, pads=True, base=200)
    sl = P().line([(cx + 1.42 * u, cy + 1.4 * u), (cx + 1.3 * u, cy + 2.2 * u), (cx + 1.0 * u, cy + 2.8 * u)], 0.42 * u).a(1.5)
    S.put(S.inflate(sl, 0.21 * u, 0.21 * u), skin, base=150)
    img = S.render(rim_col="#b8ff7a", rim_i=0.55, sky="#4f6a9a")
    return img, dict(avatar=(512, 470, 330), palette=["#3f9e45", "#a8de5a", "#e8a530", "#f05d4e", "#ecd98a"], accent="#a8de5a")


# ======================================================================= Irole
def irole(ss=2):
    S = Sculpt(SIZE, SIZE, ss, seed=21)
    P = S.pen
    face = glaze("#3b3a9a", spec=0.45, shine=60, sss=0.35, grain=0.08)
    violet = glaze("#7a4fb0", spec=0.4, shine=50)
    teal = glaze("#2aa3a3", spec=0.45, shine=60)
    foam = glaze("#eef2ff", spec=0.5, shine=60)
    gold = metal("#f2bd45")
    cx, cy, u = 512, 520, 165
    # the dusk sun behind her, sinking into the tide
    sun_c, sun_r = (cx, cy - 0.55 * u), 2.4 * u
    tex = ramp(np.clip((S.Y - (sun_c[1] - sun_r)) / (2 * sun_r), 0, 1), ["#ffd36a", "#f6a04a", "#f05d4e", "#b03a6a", "#4a2a7a"])
    sm = P().circle(*sun_c, sun_r).a()
    S.put(S.inflate(sm, 0.5 * u, 0.12 * u), glaze(tex, spec=0.25, shine=20, sss=0.0), base=0)
    S.glow(sm * smoothstep(sun_c[1] + 0.6 * sun_r, sun_c[1] - sun_r, S.Y), "#ff9a50", 0.22)
    for k in range(5):
        yy = sun_c[1] + 0.25 * sun_r + k * 0.16 * sun_r
        pts = [(x, yy + 0.05 * u * math.sin(x / 38.0 + k)) for x in np.linspace(cx - sun_r, cx + sun_r, 60)]
        m = P().line(pts, (0.05 + 0.02 * k) * u * 1.6).a() * sm
        S.paint(m, glaze("#2c2f7c", spec=0.35, shine=40))
        S.put((m * 0.04 * u, m), None, mode="sub")
    # shoulders: a violet wrap with wave lines and a broad teal collar of scallops
    bust(S, cx, cy, u, face, violet, shoulder_w=2.25, shoulder_y=2.45, base=40)
    for k in range(4):
        y0 = cy + (2.15 + 0.22 * k) * u
        pts = [(x, y0 + 0.06 * u * math.sin((x - cx) / (0.18 * u))) for x in np.linspace(cx - 2.2 * u, cx + 2.2 * u, 120)]
        m = P().line(pts, 0.06 * u).a() * P().ellipse(cx, cy + 2.45 * u, 2.25 * u, 1.05 * u).a()
        S.put((m * 0.03 * u, m), glaze("#b48ae0"), mode="add")
    for k in range(9):
        a = math.radians(20 + k * 17.5)
        px, py = cx + 0.95 * u * math.cos(a), cy + 1.45 * u + 0.62 * u * math.sin(a)
        S.put(S.dome(px, py, 0.2 * u, 0.2 * u, 0.12 * u), teal, base="surf")
        S.put(S.bump(px, py + 0.04 * u, 0.08 * u, 0.08 * u, 0.05 * u), gold, mode="add")
    hd = head(S, cx, cy, u * 0.92, face, jaw=0.82, long=1.12, cheeks=1.2, base=70, chin=1.05)
    v = u * 0.92
    # serene closed eyes with long lashes, three gold drops under each
    for sx in (-1, 1):
        eye(S, cx + sx * hd["eye_dx"], hd["eye_y"] + 0.04 * v, 0.24 * v, 0.17 * v, face, closed="line", tilt=-0.15 * sx, lash="#120c2a")
        brow(S, bez((cx + sx * 0.14 * v, hd["eye_y"] - 0.28 * v), (cx + sx * 0.38 * v, hd["eye_y"] - 0.4 * v), (cx + sx * 0.62 * v, hd["eye_y"] - 0.26 * v)), 0.06 * v, glaze("#16143a"))
        for j in range(3):
            S.put(S.bump(cx + sx * (0.28 + 0.1 * j) * v, hd["eye_y"] + (0.3 + 0.05 * (j == 1)) * v, 0.035 * v, 0.045 * v, 0.03 * v), gold, mode="add")
    nose(S, cx, hd["nose_y"], v, face, wide=0.9, long=1.1)
    mouth(S, cx, hd["mouth_y"], 0.28 * v, face, kind="closed", lip="#f08a5d")
    lipc = glaze("#f08a5d", spec=0.55, shine=70, sss=0.3)
    for sx in (-1, 1):
        S.put(S.bump(cx + sx * 0.1 * v, hd["mouth_y"] - 0.02 * v, 0.14 * v, 0.06 * v, 0.05 * v, rot=sx * 0.15), lipc, mode="add")
    S.put(S.bump(cx, hd["mouth_y"] + 0.09 * v, 0.2 * v, 0.08 * v, 0.06 * v), lipc, mode="add")
    S.put(S.snake(bez((cx - 0.24 * v, hd["mouth_y"] + 0.01 * v), (cx, hd["mouth_y"] + 0.06 * v), (cx + 0.24 * v, hd["mouth_y"] + 0.01 * v), n=20), 0.012 * v), None, mode="sub")
    # crown of curling waves rising from a gold band; the crests carry foam
    for k, (dx, hgt, sz, sign) in enumerate([(-1.05, 0.95, 0.8, -1), (-0.55, 1.45, 0.95, -1), (0.0, 1.9, 1.1, 1), (0.55, 1.45, 0.95, 1), (1.05, 0.95, 0.8, 1)]):
        bx, by = cx + dx * u, cy - 0.78 * u
        top = (bx + sign * 0.15 * u, by - hgt * u)
        path = bez((bx - sign * 0.1 * u, by + 0.2 * u), (bx - sign * 0.25 * u, by - 0.6 * hgt * u), top, n=20)
        path += spiral(top[0] + sign * 0.26 * sz * u, top[1] + 0.05 * u, 0.28 * sz * u, 0.05 * u, 180 if sign > 0 else 0, 180 + sign * 300 if sign > 0 else -300, n=26)[1:]
        r = np.interp(np.linspace(0, 1, len(path)), [0, 0.45, 1], [0.26 * sz * u, 0.17 * sz * u, 0.04 * u])
        z = S.snake(path, r, flat=0.9); T = S.last_t
        tex = ramp(np.clip(T, 0, 1), ["#2c2f7c", "#5a4fb8", "#2aa3a3", "#9fe6e0"])
        w = S.put(z, glaze(tex, spec=0.5, shine=60), base=60 + (2 - abs(k - 2)) * 6)
        S.paint(w * smoothstep(0.72, 0.85, T), foam)
    S.put(S.dome(cx, cy - 0.62 * u, 1.05 * u, 0.62 * u, 0.7 * u), violet, base=70)
    band = P().line(bez((cx - 1.0 * u, cy - 0.42 * u), (cx, cy - 0.78 * u), (cx + 1.0 * u, cy - 0.42 * u)), 0.15 * u).a()
    S.put(S.inflate(band, 0.075 * u, 0.08 * u), gold, mode="add")
    for k in range(-4, 5):
        t = (k + 4) / 8
        bx = cx - 0.85 * u + 1.7 * u * t
        by = cy - 0.42 * u - 0.36 * u * (1 - (2 * t - 1) ** 2) * 0.95 + 0.08 * u
        drop = 0.1 * u if k % 2 == 0 else 0.06 * u
        S.put(S.bump(bx, by + drop, 0.045 * u, 0.06 * u, 0.06 * u), glaze("#bfe9ff", spec=0.95, shine=160, sss=0.0), mode="add")
    # drop earrings
    for sx in (-1, 1):
        ex, ey = cx + sx * 0.93 * v, cy + 0.35 * v
        S.put(S.snake([(ex, ey), (ex, ey + 0.3 * u)], 0.025 * u), gold, base="surf")
        S.put(S.dome(ex, ey + 0.4 * u, 0.09 * u, 0.12 * u, 0.1 * u), glaze("#f08a5d", spec=0.9, shine=120), base="surf")
    img = S.render(rim_col="#c79bff", rim_i=0.7, key_col="#ffe2c8", sky="#5a5aa8", fill_col="#ff9a7a", fill_i=0.3)
    return img, dict(avatar=(512, 470, 300), palette=["#3b3a9a", "#7a4fb0", "#f08a5d", "#2aa3a3", "#f2bd45"], accent="#c79bff")


# ======================================================================= Eleri Meta
def eleri_meta(ss=2):
    S = Sculpt(SIZE, SIZE, ss, seed=31)
    P = S.pen
    face = clay("#ece2cc", sss=0.25, grain=0.25, spec=0.1)
    bronze = metal("#b9813e", grain=0.25, mottle=0.08)
    dbronze = metal("#7a4f24")
    robe = cloth("#f3ecdc")
    cx, cy, u = 512, 520, 160
    # halo: a bronze ring with three studs
    ring = np.clip(P().circle(cx, cy - 0.6 * u, 2.45 * u).a() - P().circle(cx, cy - 0.6 * u, 2.3 * u).a(), 0, 1)
    S.put(S.inflate(ring, 0.07 * u, 0.06 * u), bronze, base=0)
    for a in (-150, -90, -30):
        px, py = cx + 2.38 * u * math.cos(math.radians(a)), cy - 0.6 * u + 2.38 * u * math.sin(math.radians(a))
        S.put(S.dome(px, py, 0.2 * u, 0.13 * u, 0.12 * u), bronze, base=0)
        S.put(S.bump(px, py, 0.08 * u, 0.08 * u, 0.06 * u), glaze("#2c2f7c", spec=0.9, shine=120), mode="add")
    # tall crest: three rounded bronze blades
    for dx, hgt, wdt in ((-0.62, 1.55, 0.38), (0.62, 1.55, 0.38), (0.0, 2.25, 0.46)):
        bx = cx + dx * u
        blade = P().poly(bez((bx - wdt * u, cy - 0.6 * u), (bx - wdt * 1.4 * u, cy - (0.6 + hgt * 0.7) * u), (bx, cy - (0.6 + hgt) * u)) +
                         bez((bx, cy - (0.6 + hgt) * u), (bx + wdt * 1.4 * u, cy - (0.6 + hgt * 0.7) * u), (bx + wdt * u, cy - 0.6 * u))).a(1.5)
        S.put(S.inflate(blade, 0.18 * u, 0.2 * u), bronze, base=40)
        for j in range(1, 4):
            m = P().line(bez((bx, cy - 0.75 * u), (bx + (j - 2) * 0.2 * wdt * u, cy - (0.6 + hgt * 0.5) * u), (bx, cy - (0.6 + hgt * 0.92) * u)), 0.03 * u).a() * blade
            if j == 2: S.put((m * 0.025 * u, m), dbronze, mode="sub")
        S.put(S.bump(bx, cy - (0.6 + hgt * 0.62) * u, 0.1 * u, 0.13 * u, 0.06 * u), glaze("#f6e9c8", spec=0.6), mode="add")
    # shoulders: a white robe with a bronze pectoral; a veil falls from the crest to the shoulders
    bust(S, cx, cy, u, face, robe, shoulder_w=2.05, shoulder_y=2.45, neck=False, base=30)
    for sx in (-1, 1):
        vl = P().poly(bez((cx + sx * 0.7 * u, cy - 0.7 * u), (cx + sx * 1.35 * u, cy + 0.2 * u), (cx + sx * 1.7 * u, cy + 1.9 * u)) +
                      [(cx + sx * 0.75 * u, cy + 1.9 * u), (cx + sx * 0.6 * u, cy + 0.4 * u)]).a(2)
        S.put(S.inflate(vl, 0.3 * u, 0.32 * u), robe, base=50)
        edge = bez((cx + sx * 0.72 * u, cy - 0.6 * u), (cx + sx * 1.33 * u, cy + 0.25 * u), (cx + sx * 1.66 * u, cy + 1.85 * u), n=30)
        S.put(S.snake(edge, 0.045 * u), bronze, base="surf")
        for j in range(4):
            m = P().line(bez((cx + sx * (0.85 + 0.12 * j) * u, cy - 0.2 * u + j * 0.1 * u), (cx + sx * (1.0 + 0.15 * j) * u, cy + 0.6 * u), (cx + sx * (1.0 + 0.14 * j) * u, cy + 1.8 * u)), 0.08 * u).a(1.5) * vl
            S.put(S.inflate(m, 0.04 * u, 0.025 * u), None, mode="add")
    pect = P().poly(bez((cx - 1.2 * u, cy + 1.75 * u), (cx, cy + 1.45 * u), (cx + 1.2 * u, cy + 1.75 * u)) +
                    bez((cx + 1.2 * u, cy + 1.75 * u), (cx + 0.7 * u, cy + 2.65 * u), (cx, cy + 2.75 * u)) +
                    bez((cx, cy + 2.75 * u), (cx - 0.7 * u, cy + 2.65 * u), (cx - 1.2 * u, cy + 1.75 * u))).a(1.5)
    S.put(S.inflate(pect, 0.12 * u, 0.1 * u), bronze, mode="add")
    for k in range(3):
        m = P().arc(cx, cy + 1.2 * u, (0.9 + 0.22 * k) * u, (0.75 + 0.25 * k) * u, 30, 150, 0.045 * u).a() * pect
        S.put((m * 0.03 * u, m), dbronze, mode="sub")
    for k in range(5):
        a = math.radians(55 + k * 17.5)
        S.put(S.bump(cx + 0.95 * u * math.cos(a), cy + 1.35 * u + 1.05 * u * math.sin(a), 0.06 * u, 0.06 * u, 0.05 * u), glaze("#2fc4b4", spec=0.9, shine=140), mode="add")
    S.put(S.dome(cx, cy + 1.2 * u, 0.4 * u, 0.9 * u, 0.7 * u), face, base=40)
    # long white face
    hd = head(S, cx, cy, u, face, jaw=0.78, long=1.32, cheeks=0.8, base=60, ears=False)
    # stacked bronze neck rings below the chin
    for k in range(4):
        yy = cy + (1.5 + 0.15 * k) * u
        rr = 0.42 + 0.03 * k
        S.put(S.snake(bez((cx - rr * u, yy - 0.06 * u), (cx, yy + 0.07 * u), (cx + rr * u, yy - 0.06 * u), n=16), 0.075 * u), bronze, base="surf")
    for sx in (-1, 1):
        eye(S, cx + sx * hd["eye_dx"], hd["eye_y"] + 0.1 * u, 0.22 * u, 0.14 * u, face, closed="line", lash="#3a2410")
        for j in (-1, 1):
            xx = cx + sx * (hd["eye_dx"] + j * 0.06 * u)
            m = P().line([(xx, hd["eye_y"] + 0.3 * u), (xx, hd["eye_y"] + 0.62 * u)], 0.035 * u).a()
            S.put((m * 0.02 * u, m), dbronze, mode="add")
    nose(S, cx, hd["nose_y"] + 0.08 * u, u, face, wide=0.8, long=1.25)
    mouth(S, cx, hd["mouth_y"] + 0.12 * u, 0.22 * u, face, kind="flat", lip="#c9a98a")
    # bronze brow band, and the third eye open above it
    band = P().line(bez((cx - 0.92 * u, hd["eye_y"] - 0.42 * u), (cx, hd["eye_y"] - 0.55 * u), (cx + 0.92 * u, hd["eye_y"] - 0.42 * u)), 0.11 * u).a()
    S.put(S.inflate(band, 0.055 * u, 0.05 * u), bronze, mode="add")
    ex, ey = cx, hd["eye_y"] - 1.0 * u
    lens = P().poly(bez((ex, ey - 0.36 * u), (ex + 0.36 * u, ey), (ex, ey + 0.36 * u)) + bez((ex, ey + 0.36 * u), (ex - 0.36 * u, ey), (ex, ey - 0.36 * u))).a()
    S.put(S.inflate(lens * 0 + P().poly(bez((ex, ey - 0.5 * u), (ex + 0.5 * u, ey), (ex, ey + 0.5 * u)) + bez((ex, ey + 0.5 * u), (ex - 0.5 * u, ey), (ex, ey - 0.5 * u))).a(), 0.1 * u, 0.09 * u), bronze, mode="add")
    S.put(S.bump(ex, ey, 0.2 * u, 0.33 * u, 0.07 * u), None, mode="sub")
    w = S.put(S.bump(ex, ey, 0.19 * u, 0.32 * u, 0.13 * u), glaze("#fbf3e2", spec=0.8, shine=120), mode="add")
    S.paint(w * P().ellipse(ex, ey, 0.14 * u, 0.18 * u).a(), glaze("#2fc4b4", spec=0.9, shine=140))
    S.paint(w * P().ellipse(ex, ey, 0.05 * u, 0.15 * u).a(), glaze("#0a1418", spec=0.9, shine=140))
    S.glow(w * P().ellipse(ex, ey, 0.15 * u, 0.2 * u).a(2), "#5ff0d8", 0.7)
    S.glow(P().ellipse(ex - 0.04 * u, ey - 0.06 * u, 0.025 * u, 0.025 * u).a(), "#ffffff", 1.0)
    img = S.render(rim_col="#6fe8d8", rim_i=0.6, key_col="#fff4e4", sky="#56609a", ground="#7a5636")
    return img, dict(avatar=(512, 420, 320), palette=["#ece2cc", "#b9813e", "#7a4f24", "#2fc4b4", "#f3ecdc"], accent="#2fc4b4")


# ======================================================================= Nna Onuogu
def nna_onuogu(ss=2):
    S = Sculpt(SIZE, SIZE, ss, seed=41)
    P = S.pen
    night = wood("#1a2048", spec=0.35, shine=40, grain=0.3, mottle=0.1)
    deep = wood("#10142e", spec=0.3, shine=30)
    silver = clay("#c9d1ef", sss=0.3, grain=0.5)
    gold = metal("#f2c14a")
    cx, cy, u = 512, 470, 175
    rng = np.random.default_rng(9)
    # halo: a disc of night sky, studded with count-glyph constellations, rimmed in gold
    hc, hr = (cx, cy - 0.15 * u), 2.75 * u
    hm = P().circle(*hc, hr).a()
    S.put(S.inflate(hm, 0.3 * u, 0.1 * u), wood("#141a3e", spec=0.2, grain=0.2), base=0)
    rim = np.clip(P().circle(*hc, hr).a() - P().circle(*hc, hr - 0.12 * u).a(), 0, 1)
    S.put(S.inflate(rim, 0.06 * u, 0.07 * u), gold, mode="add")
    stars = P()
    for _ in range(220):
        a = rng.uniform(0, 2 * math.pi); r = hr * math.sqrt(rng.uniform(0.15, 0.93))
        stars.circle(hc[0] + r * math.cos(a), hc[1] + r * math.sin(a), rng.uniform(1.0, 2.6))
    S.glow(stars.a(0.4) * hm, "#dfe6ff", 0.8)
    for k in range(15):
        a = math.radians(-90 + k * 24)
        n = k % 5 + 1
        gx, gy = hc[0] + (hr - 0.42 * u) * math.cos(a), hc[1] + (hr - 0.42 * u) * math.sin(a)
        pts = glyph_pts(n, gx, gy, 0.2 * u, rot=a)
        if n > 1:
            order = pts if n != 4 else pts + [pts[0]]
            lm = P().line(order, 2.6, caps=False).a(0.5)
            S.glow(lm, "#f6c744", 0.45)
        for px, py in pts:
            dm = P().circle(px, py, 0.045 * u).a()
            S.put(S.bump(px, py, 0.05 * u, 0.05 * u, 0.04 * u), gold, mode="add")
            S.glow(dm, "#ffd86a", 0.9)
    halo_E = S.E.copy(); S.E[:] = 0
    # robe of night
    bust(S, cx, cy, u, night, deep, shoulder_w=2.3, shoulder_y=2.35, base=30)
    hd = head(S, cx, cy, u, night, jaw=1.0, long=1.15, cheeks=1.3, base=60)
    # a tall rounded cap of night with gold count-dots
    S.put(S.dome(cx, cy - 0.85 * u, 0.98 * u, 0.85 * u, 0.85 * u), deep, base=70, k=0.08 * u)
    capband = P().line(bez((cx - 0.98 * u, cy - 0.5 * u), (cx, cy - 0.72 * u), (cx + 0.98 * u, cy - 0.5 * u)), 0.13 * u).a()
    S.put(S.inflate(capband, 0.065 * u, 0.06 * u), gold, mode="add")
    for n, (gx, gy) in zip((1, 2, 3, 4, 5), [(cx - 0.6 * u, cy - 0.95 * u), (cx - 0.3 * u, cy - 1.28 * u), (cx, cy - 1.42 * u), (cx + 0.3 * u, cy - 1.28 * u), (cx + 0.6 * u, cy - 0.95 * u)]):
        for px, py in glyph_pts(n, gx, gy, 0.07 * u):
            S.put(S.bump(px, py, 0.025 * u, 0.025 * u, 0.025 * u), gold, mode="add")
            S.glow(P().circle(px, py, 0.02 * u).a(), "#ffd86a", 0.6)
    # gentle closed eyes, light leaking from them
    for sx in (-1, 1):
        ex, ey = cx + sx * hd["eye_dx"], hd["eye_y"] + 0.05 * u
        eye(S, ex, ey, 0.22 * u, 0.17 * u, night, closed="happy", lash="#f6c744")
        S.glow(P().line(bez((ex - 0.2 * u, ey + 0.04 * u), (ex, ey - 0.12 * u), (ex + 0.2 * u, ey + 0.04 * u)), 0.035 * u).a(), "#ffcf4a", 1.0)
        brow(S, bez((cx + sx * 0.14 * u, hd["eye_y"] - 0.3 * u), (cx + sx * 0.4 * u, hd["eye_y"] - 0.42 * u), (cx + sx * 0.7 * u, hd["eye_y"] - 0.2 * u)), 0.1 * u, silver)
    # forehead: the five-count glyph, glowing
    for px, py in glyph_pts(5, cx, hd["eye_y"] - 0.38 * u, 0.09 * u, rot=math.pi / 4):
        S.put(S.bump(px, py, 0.03 * u, 0.03 * u, 0.025 * u), gold, mode="add")
        S.glow(P().circle(px, py, 0.025 * u).a(), "#ffd86a", 0.9)
    nose(S, cx, hd["nose_y"], u, night, wide=1.15)
    # a gentle smile, then a long silver beard of flowing strands below it
    mouth(S, cx, hd["mouth_y"] - 0.04 * u, 0.3 * u, night, kind="closed", lip="#2a3060")
    bw = np.zeros_like(S.alpha)
    for i in range(21):
        t = i / 20
        x0 = cx + (t - 0.5) * 1.6 * u
        y0 = cy + 0.3 * u + 0.62 * u * (1 - (2 * t - 1) ** 2) + 0.05 * u * (i % 2)
        sway = (t - 0.5) * 0.5 * u
        L = (2.0 - 1.0 * abs(2 * t - 1) ** 1.5) * u
        pts = bez((x0, y0), (x0 + sway * 0.3, y0 + L * 0.4), (x0 + sway, y0 + L * 0.75), (x0 + sway * 0.7 + 0.1 * u * math.sin(i), y0 + L), n=24)
        r = np.interp(np.linspace(0, 1, 24), [0, 0.7, 1], [0.1 * u, 0.085 * u, 0.025 * u])
        bw = np.maximum(bw, S.put(S.snake(pts, r, flat=0.8), silver, base=215 + 12 * (1 - abs(2 * t - 1)), k=0.02 * u))
    for sx in (-1, 1):  # moustache, curling up at the ends
        pts = bez((cx + sx * 0.04 * u, hd["nose_y"] + 0.16 * u), (cx + sx * 0.45 * u, hd["nose_y"] + 0.3 * u), (cx + sx * 0.66 * u, hd["nose_y"] - 0.02 * u), n=20)
        bw = np.maximum(bw, S.put(S.snake(pts, np.linspace(0.1 * u, 0.04 * u, 20), flat=0.8), silver, base=240))
    # counting beads in the beard
    for k, (bx, by) in enumerate([(cx - 0.32 * u, cy + 1.75 * u), (cx, cy + 2.0 * u), (cx + 0.32 * u, cy + 1.75 * u)]):
        S.put(S.dome(bx, by, 0.09 * u, 0.09 * u, 0.09 * u), gold, base="surf")
    # stars on the robe (not on the beard)
    for _ in range(70):
        px, py = rng.uniform(cx - 2.2 * u, cx + 2.2 * u), rng.uniform(cy + 1.6 * u, SIZE)
        S.glow(P().circle(px, py, rng.uniform(1.2, 2.4)).a(0.4) * (S.alpha > 0.5) * (bw < 0.05), "#e8ecff", 0.7)
    S.E += halo_E * (S.Z < 0.2 * u)[..., None]
    img = S.render(rim_col="#8fa6ff", rim_i=0.8, key_col="#e8ecff", key_i=0.95, sky="#4a5aa0", ground="#2a2040", amb_i=0.5)
    return img, dict(avatar=(512, 450, 330), palette=["#1a2048", "#10142e", "#f2c14a", "#c9d1ef", "#8fa6ff"], accent="#f6c744")


GODS = {
    "irole": irole,
    "eleri-meta": eleri_meta,
    "nna-onuogu": nna_onuogu,
    "kpata": kpata,
    "sarkin-yatsu": sarkin_yatsu,
}
