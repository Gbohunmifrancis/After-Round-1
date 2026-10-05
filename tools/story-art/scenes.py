"""Region backgrounds (1600x900): painted sky/far layers + sculpted clay props, Lagos-night palette."""
import math
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from sculpt import Sculpt, M, clay, glaze, metal, wood, cloth, bez, hexc, smoothstep, ramp, fbm, F32
from figures import shade_hex, mix_hex
from gods import glyph_pts, spiral
from paint import Paint, Mask

W, H = 1600, 900


def props(fn, light=None, ss=1, seed=0):
    S = Sculpt(W, H, ss, seed=seed)
    fn(S)
    kw = dict(key=(-0.3, -0.55, 0.75), key_col="#ffd9a8", key_i=0.85, fill_col="#7f8fff", fill_i=0.25, rim_col="#8fb4ff", rim_i=0.5,
              sky="#3a4a8a", ground="#5a3a2a", amb_i=0.45, shadow=0.6)
    kw.update(light or {})
    return S.render(**kw)


def contact_shadow(P, im, k=0.55, dy=8, blur=10):
    a = np.asarray(im, F32)[..., 3] / 255
    sh = ndi.gaussian_filter(ndi.shift(a, (dy, 0), order=1), blur)
    P.img *= (1 - k * np.clip(sh - a, 0, 1))[..., None]


def string_lights(P, pts_a, pts_b, sag, n, cols, k=1.0):
    m = Mask(P.W, P.H)
    (x0, y0), (x1, y1) = pts_a, pts_b
    xs = np.linspace(x0, x1, 80)
    ys = y0 + (y1 - y0) * (xs - x0) / (x1 - x0) + sag * (1 - ((xs - x0) / (x1 - x0) * 2 - 1) ** 2)
    m.line(list(zip(xs, ys)), 1.6)
    P.fill(m.a(), "#1a1208", op=0.9)
    for i in range(n):
        t = (i + 0.5) / n
        bx = x0 + (x1 - x0) * t
        by = y0 + (y1 - y0) * t + sag * (1 - (2 * t - 1) ** 2) + 5
        c = cols[i % len(cols)]
        P.glow(bx, by, 18, c, 0.55 * k)
        P.glow(bx, by, 5, "#fff6d8", 1.2 * k)


def stall(S, x, y, w, h, awn, goods, seed=0, b=120):
    """A market stall: posts, a striped sloping awning, a table with heaps of goods."""
    P = S.pen
    rng = np.random.default_rng(seed)
    for px in (x + 10, x + w - 10):
        S.put(S.snake([(px, y), (px, y - h)], 6), wood("#5a3418"), base=b + 10)
    # table
    S.put(S.inflate(P().rect(x - 5, y - 0.38 * h, x + w + 5, y - 0.3 * h, r=4).a(), 6, 10), wood("#8a5a2e"), base=b + 20)
    S.put(S.inflate(P().rect(x + 4, y - 0.3 * h, x + w - 4, y).a(), 8, 6), cloth(awn[1], grain=0.5), base=b + 12)
    # heaps of produce
    for gx in np.linspace(x + 0.15 * w, x + 0.85 * w, max(2, int(w / 60))):
        c = goods[int(rng.integers(0, len(goods)))]
        for k in range(14):
            a = rng.uniform(math.pi, 2 * math.pi); r = rng.uniform(0, 1)
            px, py = gx + 0.11 * w * r * math.cos(a), y - 0.38 * h - 6 + 0.1 * w * r * math.sin(a) * 0.7
            S.put(S.dome(px, py, 7, 7, 7), glaze(c, spec=0.5, shine=40), base=b + 30)
    # awning: a sloping striped cloth
    top, bot = y - h - 10, y - h + 0.28 * h
    aw = P().poly([(x - 20, bot), (x + 0.1 * w, top), (x + 0.9 * w, top), (x + w + 20, bot)]).a(1)
    tex = np.zeros(S.A.shape, F32)
    band = ((S.X - x) // 22).astype(int) % 2
    tex[band == 0] = hexc(awn[0]); tex[band == 1] = hexc(awn[2])
    S.put(S.inflate(aw, 10, 12), cloth(tex, grain=0.4), base=b + 40)
    for k in range(int((w + 40) / 22)):
        sx = x - 20 + k * 22
        S.put(S.dome(sx + 11, bot + 2, 11, 9, 8), cloth(awn[k % 2 * 2]), base=b + 40)


def market_gate():
    P = Paint(W, H, seed=1)
    hz = 600
    P.img = P.vgrad(["#090d26", "#131a44", "#2a2560", "#7a3a5a", "#d0703a"], 0, hz)
    P.stars(220, 380, k=0.9)
    P.glow(1330, 150, 34, "#fff1c8", 1.0, p=6); P.glow(1330, 150, 140, "#7a8ad8", 0.25)
    # far city skyline with lit windows
    m = P.M(); win = P.M()
    rng = np.random.default_rng(3)
    x = -10
    while x < W:
        w = rng.uniform(30, 80); h = rng.uniform(25, 110)
        m.rect(x, hz - h, x + w, hz + 10)
        for wy in np.arange(hz - h + 8, hz - 4, 12):
            for wx in np.arange(x + 6, x + w - 6, 11):
                if rng.random() < 0.3: win.rect(wx, wy, wx + 3, wy + 4)
        x += w + rng.uniform(-6, 10)
    P.silhouette(m.a(), "#1a1d44", "#2a2650")
    P.add(win.a(), "#ffcf6a", 0.9)
    P.fog(hz - 140, hz, "#c0603a", 0.35)
    # ground
    g = P.M().rect(0, hz, W, H).a()
    P.fill(g, P.vgrad(["#6a3a2a", "#3a2220", "#1a1220"], hz, H), tex=0.1)
    for k in range(-6, 7):
        r = P.M().line([(800 + k * 18, hz + 20), (800 + k * 170, H + 20)], 2).a()
        P.add(r, "#ffb070", 0.05)
    # warm light through the gate
    P.glow(800, 560, 170, "#ffb050", 0.9)
    P.glow(800, 560, 60, "#fff0c0", 0.6)

    def build(S):
        Pm = S.pen
        mud = clay("#9a5a32", grain=0.7, mottle=0.12)
        mud2 = clay("#b06a3a", grain=0.7, mottle=0.12)
        # walls either side, with rounded merlons
        for x0, x1 in ((0, 660), (940, W)):
            S.put(S.inflate(Pm().rect(x0, 440, x1, 690).a(), 18, 40), mud, base=10)
            for mx in np.arange(x0 + 20, x1, 54):
                S.put(S.dome(mx, 440, 20, 26, 26), mud, base=40)
            for tx in np.arange(x0 + 40, x1 - 20, 54):
                tri = Pm().poly([(tx - 12, 520), (tx, 500), (tx + 12, 520)]).a()
                S.put((tri * 5, tri), None, mode="sub")
        # towers and the arch
        for tx in (600, 1000):
            S.put(S.inflate(Pm().rect(tx - 95, 270, tx + 95, 700).a(), 30, 70), mud2, base=10)
            S.put(S.dome(tx, 272, 100, 30, 40), mud2, base=60)
            for k, dx in enumerate((-62, 0, 62)):
                hgt = 70 if dx == 0 else 48
                cone = Pm().poly([(tx + dx - 18, 262), (tx + dx, 262 - hgt), (tx + dx + 18, 262)]).a()
                S.put(S.inflate(cone, 9, 16), mud2, base=80)
                S.put(S.dome(tx + dx, 262 - hgt, 7, 7, 7), metal("#d9a441"), base=95)
            for row in range(4):
                for k in range(4):
                    cx_, cy_ = tx - 60 + k * 40, 330 + row * 80
                    dd = Pm().poly([(cx_, cy_ - 14), (cx_ + 14, cy_), (cx_, cy_ + 14), (cx_ - 14, cy_)]).a()
                    S.put((dd * 6, dd), None, mode="sub")
        lint = Pm().rect(680, 300, 920, 700).a()
        arch = Pm().rect(690, 460, 910, 700).a() + Pm().ellipse(800, 460, 110, 120).a()
        S.put(S.inflate(np.clip(lint - np.clip(arch, 0, 1), 0, 1), 24, 60), mud, base=10)
        S.cut(np.clip(arch, 0, 1) * (S.Z < 30))
        # lintel band: painted triangles and an invented gecko relief
        band = Pm().rect(690, 310, 910, 345).a()
        S.paint(band, clay("#f6c744", grain=0.5))
        for k in range(10):
            t = Pm().poly([(695 + k * 22, 345), (706 + k * 22, 312), (717 + k * 22, 345)]).a()
            S.paint(t, clay("#2e8b57" if k % 2 else "#f05d4e"))
        gk = Pm().ellipse(800, 380, 18, 13).a()
        body = Pm().line(bez((800, 380), (830, 395), (850, 372)) + spiral(858, 360, 12, 3, 120, -200, 12), 9).a()
        legs = Pm()
        for sx in (-1, 1):
            legs.line([(790, 380), (790 + sx * 14, 366)], 5).line([(808, 386), (808 + sx * 14, 400)], 5)
        g = np.clip(gk + body + legs.a() + Pm().ellipse(778, 378, 11, 9).a(), 0, 1)
        S.put(S.inflate(g, 5, 7), clay("#3f9e45"), mode="add")
        # stalls
        stall(S, 60, 760, 260, 230, ("#f05d4e", "#7a3a1a", "#fff1d0"), ["#e0301e", "#f6a01a", "#2e8b57"], seed=1)
        stall(S, 330, 720, 200, 190, ("#0e9f6e", "#5a3418", "#f6c744"), ["#f6c744", "#e0301e", "#a8662e"], seed=2)
        stall(S, 1070, 720, 200, 190, ("#3b4ba8", "#5a3418", "#f4ebd0"), ["#d8432b", "#f6c744", "#5a3418"], seed=3)
        stall(S, 1290, 760, 260, 230, ("#f6c744", "#7a3a1a", "#b2443a"), ["#e0301e", "#2e8b57", "#f6a01a"], seed=4)
    im = props(build, dict(key_col="#ffc890", key_i=0.6, rim_col="#7a8ad8", amb_i=0.4, sky="#2a3470"))
    contact_shadow(P, im)
    P.over(im)
    P.glow(800, 600, 260, "#ff9a40", 0.18)
    string_lights(P, (180, 520), (520, 330), 60, 9, ["#f6c744", "#f05d4e", "#0e9f6e"])
    string_lights(P, (1080, 330), (1420, 520), 60, 9, ["#f6c744", "#f05d4e", "#0e9f6e"])
    string_lights(P, (690, 300), (910, 300), 35, 6, ["#f6c744", "#f05d4e"])
    for lx, ly in ((200, 610), (1400, 610), (470, 580), (1130, 580)):
        P.glow(lx, ly, 60, "#ffb050", 0.35)
    P.fog(H - 220, H, "#0b0e24", 0.55)
    P.vignette(0.4); P.grain(0.012)
    return P.image()


def mangrove(P, side, seed, col="#0c0a24", rim="#c07ad8"):
    """A mangrove clump at one side: a two-tone canopy, trunks, and stilt roots arching down into the water."""
    rng = np.random.default_rng(seed)
    x0 = 0 if side < 0 else W
    m = P.M(); hi = P.M()
    for _ in range(24):
        cx = x0 - side * rng.uniform(-40, 340); cy = rng.uniform(-40, 230)
        rx, ry = rng.uniform(70, 140), rng.uniform(45, 90)
        m.ellipse(cx, cy, rx, ry)
        hi.ellipse(cx - 0.2 * rx * side, cy - 0.3 * ry, rx * 0.7, ry * 0.55)
    for k in range(6):
        bx = x0 - side * (60 + k * 52 + rng.uniform(-10, 10))
        ty = 470 + rng.uniform(-20, 40)
        m.line([(bx, 150), (bx + side * 10, ty)], 16 - k)
        for j in range(5):
            d = rng.uniform(40, 130) * (1 if j % 2 else -1)
            ey = 560 + rng.uniform(-10, 70)
            m.line(bez((bx, ty - rng.uniform(0, 90)), (bx + d * 0.9, ty - 60), (bx + d, ey)), 5)
    a = m.a()
    P.silhouette(a, col, rim=rim, rim_k=0.5, rim_dir=(side * 1, -1))
    P.fill(hi.a(6) * a, "#1e1648", op=0.8)
    return a


def dusk_creek():
    P = Paint(W, H, seed=2)
    hz = 520
    P.img = P.vgrad(["#120f3a", "#3a2470", "#8a3a78", "#e0705a", "#ffc070"], 0, hz)
    P.stars(80, 200, k=0.6)
    # the setting sun
    sx, sy, sr = 1010, 505, 92
    sun = P.M().circle(sx, sy, sr).a()
    P.fill(sun, P.vgrad(["#fff0b0", "#ffb050", "#f06a4a"], sy - sr, sy + sr), tex=0.0)
    P.glow(sx, sy, 330, "#ff9050", 0.45); P.glow(sx, sy, 140, "#ffd090", 0.35)
    # far shore with stilt houses
    shore = P.M().poly(P.ridge(hz - 6, 8, (90, 40, 15), 4))
    houses = P.M(); win = P.M()
    rng = np.random.default_rng(5)
    for hx in (120, 230, 330, 470, 560, 1330, 1450):
        w = rng.uniform(60, 90); h = rng.uniform(30, 45); base = hz - 8
        houses.rect(hx, base - h - 14, hx + w, base - 14)
        houses.poly([(hx - 10, base - h - 14), (hx + w / 2, base - h - 44), (hx + w + 10, base - h - 14)])
        for lx in np.linspace(hx + 6, hx + w - 6, 4): houses.rect(lx - 2, base - 16, lx + 2, base + 4)
        win.rect(hx + w * 0.3, base - h + 2, hx + w * 0.3 + 8, base - h + 12)
    P.silhouette(np.clip(shore.a() + houses.a(), 0, 1), "#2a1a4a", "#20163e")
    P.add(win.a(1), "#ffc060", 1.0)
    # water
    wm = P.M().rect(0, hz, W, H).a()
    P.fill(wm, P.vgrad(["#8a4a7a", "#3a2a6a", "#16163e", "#0b0d26"], hz, H), tex=0.04)
    # sun column reflection and ripples
    rip = P.M(); col = P.M()
    for k in range(70):
        y = hz + 6 + (k ** 1.35) * 1.6
        if y > H: break
        w = sr * (1.1 - 0.4 * k / 70) * rng.uniform(0.5, 1.2)
        col.rect(sx - w + rng.uniform(-20, 20), y, sx + w + rng.uniform(-20, 20), y + 1.5 + k * 0.05)
    for _ in range(260):
        x, y = rng.uniform(0, W), rng.uniform(hz + 10, H)
        l = rng.uniform(10, 50) * (y - hz) / 300
        rip.line([(x, y), (x + l, y)], 1.0 + (y - hz) / 300)
    P.add(col.a(0.6) * smoothstep(H, hz, P.Y), "#ffb070", 0.8)
    P.add(rip.a(0.4), "#c890d8", 0.18)
    # mid-water canoe with a standing ferryman, and its reflection
    cm = P.M()
    cm.poly(bez((480, 640), (600, 668), (720, 640)) + bez((720, 640), (600, 652), (480, 640)))
    cm.line([(600, 646), (600, 586)], 9).circle(600, 576, 10)
    cm.line([(600, 600), (640, 610)], 5).line([(560, 560), (660, 700)], 3)
    a = cm.a()
    P.fill(a, "#120c2a")
    refl = ndi.shift(np.flipud(a), (-(H - 2 * 652), 0), order=1)
    P.fill(refl * 0.35 * (P.Y > 652), "#120c2a")
    # mangroves left and right
    mangrove(P, -1, 3); mangrove(P, 1, 7)

    def build(S):
        Pm = S.pen
        # a moored canoe and posts in the foreground
        hull = Pm().poly(bez((180, 820), (420, 880), (660, 815)) + bez((660, 815), (420, 835), (180, 820))).a(1.5)
        S.put(S.inflate(hull, 16, 26), wood("#6a3a1a", grain=0.6), base=20)
        S.put(S.bump(420, 832, 220, 10, 6), None, mode="sub")
        for k in range(5):
            S.paint(Pm().line([(240 + k * 85, 826 + 6 * math.sin(k)), (262 + k * 85, 834)], 6).a() * (S.alpha > 0.5), clay(["#f08a5d", "#f6c744", "#2aa3a3"][k % 3]))
        for px, top in ((1300, 600), (1380, 640), (1460, 590)):
            S.put(S.snake([(px, 900), (px, top)], 14), wood("#4a2a14", grain=0.6), base=20)
            S.put(S.dome(px, top, 15, 8, 8), wood("#5a3418"), base=34)
        S.put(S.snake(bez((1300, 640), (1340, 680), (1380, 670)) + bez((1380, 670), (1420, 690), (1460, 630))[1:], 3), clay("#d8c090"), base=40)
    im = props(build, dict(key=(0.5, -0.4, 0.6), key_col="#ffb080", key_i=1.1, rim_col="#c79bff", rim_i=0.9, sky="#6a5ab0", amb_i=0.6))
    P.over(im)
    P.glow(1460, 572, 40, "#ffb050", 0.6); P.glow(1460, 572, 8, "#fff0c0", 1.0)
    for _ in range(40):
        P.glow(rng.uniform(80, W - 80), rng.uniform(300, 760), rng.uniform(4, 9), "#d8ff8a", 0.35)
    P.fog(hz - 40, hz + 30, "#c06a8a", 0.25, m=np.exp(-((P.Y - hz) / 30) ** 2))
    P.vignette(0.45); P.grain(0.01)
    return P.image()


def forge_hills():
    P = Paint(W, H, seed=3)
    hz = 520
    P.img = P.vgrad(["#0b0920", "#22102e", "#4a1626", "#a8441c", "#e0802a"], 0, hz + 40)
    P.stars(110, 260, k=0.6)
    rng = np.random.default_rng(4)
    kilns = ((330, 585, 70), (790, 610, 90), (1230, 590, 76))
    for i, (y, amp, cells, col, rim) in enumerate([(hz - 60, 60, (260, 120, 50), "#4a1e2a", "#ffa040"), (hz + 20, 50, (300, 110, 40), "#2c1220", "#ff8a30")]):
        P.silhouette(P.M().poly(P.ridge(y, amp, cells, 10 + i)).a(), col, shade_hex(col, 0.6), rim=rim, rim_k=0.35)
        if i == 0:
            P.fog(y - 80, y + 60, "#a8441c", 0.25)
    for kx, ky, r in kilns:  # smoke
        for k in range(16):
            y = ky - r - k * 26; x = kx + 0.25 * r + 30 * math.sin(k * 0.5) + k * 7
            P.glow(x, y, 26 + k * 5, "#3a2438", 0.22)

    def build_kilns(S):
        Pm = S.pen
        kiln = clay("#8a4a2a", grain=0.7, mottle=0.1)
        for (kx, ky, r) in kilns:
            S.put(S.dome(kx, ky, r, r * 1.1, r * 0.9), kiln, base=10)
            S.put(S.snake([(kx + 0.2 * r, ky - 0.6 * r), (kx + 0.25 * r, ky - 1.5 * r)], 0.18 * r), kiln, base=40)
            mouth = Pm().ellipse(kx, ky + 0.45 * r, 0.32 * r, 0.42 * r).a() * (S.Y < ky + 0.75 * r)
            S.put(S.inflate(mouth, 0.15 * r, 0.3 * r), clay("#ffcf6a"), mode="sub")
            S.glow(mouth, "#ffb040", 1.4)
            for k in range(6):
                a = math.radians(200 + k * 28)
                S.put(S.bump(kx + 0.85 * r * math.cos(a), ky + 0.85 * r * math.sin(a) + 0.2 * r, 0.12 * r, 0.12 * r, 0.06 * r), clay("#c06a3a"), mode="add")
    light = dict(key=(0.1, -0.2, 0.7), key_col="#ff9a50", key_i=0.75, rim_col="#ffb050", rim_i=0.8, sky="#5a2a3a", ground="#3a1a10", amb_i=0.35)
    P.over(props(build_kilns, light))
    for kx, ky, r in kilns:
        P.glow(kx, ky + 0.4 * r, 1.8 * r, "#ff8a30", 0.35)
    # the near hill hides the kilns' feet
    near = P.M().poly(P.ridge(hz + 170, 40, (380, 150, 60), 12)).a()
    P.silhouette(near, "#1e0c14", "#120810", rim="#ffb050", rim_k=0.4)
    # sparks rising from each kiln mouth in loose plumes
    sp = P.M()
    for kx, ky, r in kilns:
        for _ in range(110):
            t = rng.uniform(0, 1) ** 0.7
            y = ky - t * 520; x = kx + rng.normal(0, 18 + 120 * t) + 60 * t
            l = rng.uniform(3, 10)
            sp.line([(x, y), (x - 1, y + l)], rng.uniform(1.0, 2.0))
    a = sp.a()
    P.add(a, "#ffc060", 1.0); P.add(ndi.gaussian_filter(a, 3), "#ff8a30", 1.6)

    def build_anvil(S):
        Pm = S.pen
        S.put(S.inflate(Pm().rect(1230, 760, 1430, 900, r=20).a(), 30, 50), wood("#4a2a14", grain=0.7), base=60)
        for k in range(4):
            S.put(S.bump(1330, 762, 90 - k * 22, 14 - k * 3, 2), None, mode="sub")
        anv = Pm().poly([(1240, 690), (1440, 690), (1470, 700), (1420, 720), (1390, 720), (1370, 760), (1300, 760), (1290, 720), (1250, 720)]).a(1)
        anv = np.clip(anv + Pm().poly([(1240, 690), (1170, 700), (1240, 712)]).a(1), 0, 1)
        S.put(S.inflate(anv, 12, 30), metal("#5a606c", spec=0.6, mottle=0.1), base=120)
        S.put(S.snake([(1490, 880), (1430, 650)], 9), wood("#8a5a2e"), base=150)
        S.put(S.inflate(Pm().rect(1395, 620, 1465, 655, r=6).a(), 10, 18), metal("#5a606c"), base=160)
    im = props(build_anvil, light)
    contact_shadow(P, im, k=0.4)
    P.over(im)
    P.glow(1330, 700, 120, "#ffb050", 0.25)
    P.fog(H - 200, H, "#0b0710", 0.5)
    P.vignette(0.45); P.grain(0.012)
    return P.image()


def harmattan_court():
    P = Paint(W, H, seed=4)
    hz = 560
    P.img = P.vgrad(["#6a5a7a", "#b8907a", "#e2c098", "#f0dcb4"], 0, hz)
    P.glow(1160, 220, 75, "#fffaf0", 1.2, p=8); P.glow(1160, 220, 320, "#fff0d0", 0.35)
    P.silhouette(P.M().poly(P.ridge(hz - 30, 20, (220, 90, 30), 21)).a(), "#d8b48a", "#cfa87a")
    P.fog(0, hz, "#ecd2a8", 0.2)

    def build(S):
        Pm = S.pen
        wall = clay("#c9a25c", grain=0.8, mottle=0.12)
        wall2 = clay("#b58a4a", grain=0.8, mottle=0.12)
        # back wall with rounded pinnacles and triangle vents
        S.put(S.inflate(Pm().rect(120, 330, 1480, 700).a(), 20, 40), wall2, base=10)
        for x in np.arange(150, 1480, 70):
            S.put(S.dome(x, 330, 18, 46, 30), wall2, base=40)
        for x in np.arange(190, 1440, 70):
            t = Pm().poly([(x - 14, 470), (x, 444), (x + 14, 470)]).a()
            S.put((t * 10, t), clay("#5a3a1e"), mode="sub")
        # arches in the back wall
        for ax in (330, 1270):
            arch = np.clip(Pm().rect(ax - 70, 520, ax + 70, 700).a() + Pm().ellipse(ax, 520, 70, 70).a(), 0, 1)
            S.put((arch * 24, arch), clay("#4a2e16"), mode="sub")
        # central portal with the judge's dais
        S.put(S.inflate(Pm().rect(620, 240, 980, 720).a(), 30, 70), wall, base=10)
        S.put(S.dome(800, 240, 180, 60, 60), wall, base=60)
        for k, dx in enumerate((-120, -60, 0, 60, 120)):
            S.put(S.dome(800 + dx, 196 - (20 if dx == 0 else 0), 16, 38, 26), wall, base=90)
        door = np.clip(Pm().rect(700, 430, 900, 720).a() + Pm().ellipse(800, 430, 100, 110).a(), 0, 1)
        S.put((door * 50, door), clay("#3a2410"), mode="sub")
        # bronze eye above the portal (the Witness is watching)
        ey = Pm().poly(bez((740, 300), (800, 260), (860, 300)) + bez((860, 300), (800, 340), (740, 300))).a()
        S.put(S.inflate(ey, 6, 10), metal("#b9813e"), mode="add")
        S.put(S.bump(800, 300, 16, 16, 8), glaze("#2fc4b4", spec=0.9, shine=120), mode="add")
        # dais steps and the empty white stool
        for k in range(3):
            S.put(S.inflate(Pm().rect(640 - k * 40, 690 + k * 26, 960 + k * 40, 720 + k * 26).a(), 8, 14), clay("#e8d8b8", grain=0.6), base=90 + k * 14)
        S.put(S.inflate(Pm().poly([(740, 690), (860, 690), (840, 610), (760, 610)]).a(1), 14, 22), clay("#f3ecdc"), base=140)
        S.put(S.inflate(Pm().rect(735, 596, 865, 614, r=8).a(), 8, 14), metal("#b9813e"), base=160)
        # cloth hangings on posts
        for px in (520, 1080):
            S.put(S.snake([(px, 760), (px, 250)], 12), wood("#6a4520"), base=110)
            S.put(S.dome(px, 248, 16, 16, 16), metal("#b9813e"), base=120)
            hang = Pm().poly([(px + 10, 280), (px + 90, 280), (px + 90, 560), (px + 50, 530), (px + 10, 560)]).a(1)
            tex = np.zeros(S.A.shape, F32); tex[...] = hexc("#f3ecdc")
            tex[((S.Y - 280) // 34).astype(int) % 3 == 1] = hexc("#2a9d94")
            S.put(S.inflate(hang, 10, 12), cloth(tex), base=120)
        # dust drifts on the floor
        for k in range(4):
            S.put(S.dome(200 + k * 400, 880, 260, 30, 10), clay("#c9a272", grain=0.6), base=40)
    im = props(build, dict(key=(0.45, -0.6, 0.65), key_col="#fff0d8", key_i=0.85, rim_col="#fff0c8", rim_i=0.4, sky="#c8b0a0", ground="#a07850", amb_i=0.5, shadow=0.5))
    floor = P.M().rect(0, 700, W, H).a()
    P.fill(floor, P.vgrad(["#d8b48a", "#a8804e"], 700, H), tex=0.08)
    contact_shadow(P, im, k=0.3, dy=14, blur=16)
    P.over(im)
    # dust haze and drifting streaks
    P.fog(150, 700, "#f0dcb4", 0.18)
    dm = P.M(); rng = np.random.default_rng(9)
    for _ in range(40):
        x, y = rng.uniform(-100, W), rng.uniform(100, 850)
        dm.line([(x, y), (x + rng.uniform(150, 400), y - rng.uniform(10, 60))], rng.uniform(4, 14))
    P.add(dm.a(12), "#fff0d0", 0.12)
    for _ in range(500):
        x, y = rng.uniform(0, W), rng.uniform(0, H)
        P.glow(x, y, rng.uniform(0.8, 1.8), "#fff4dc", 0.25)
    P.vignette(0.35); P.grain(0.01)
    return P.image()


def hall_of_numbers():
    P = Paint(W, H, seed=5)
    hz = 430; vx = 800
    P.img = P.vgrad(["#04061a", "#0a1034", "#141c4c", "#0a0e2a"], 0, H)
    P.stars(260, 700, k=0.7, col="#e8ecff")
    # the great count-disc far away
    rr = 230
    ring = np.clip(P.M().circle(vx, 300, rr).a() - P.M().circle(vx, 300, rr - 6).a(), 0, 1)
    P.add(ring, "#f6c744", 0.7); P.add(ndi.gaussian_filter(ring, 6), "#f6c744", 1.4)
    P.glow(vx, 300, rr, "#2a3a8a", 0.4)
    for k in range(10):
        a = math.radians(-90 + k * 36)
        gx, gy = vx + (rr - 45) * math.cos(a), 300 + (rr - 45) * math.sin(a)
        n = k % 5 + 1
        g = P.M()
        pts = glyph_pts(n, gx, gy, 16, rot=a)
        for x, y in pts: g.circle(x, y, 3.2)
        if n > 1: g.line(pts + ([pts[0]] if n == 4 else []), 1.2, caps=False)
        P.add(g.a(), "#ffd86a", 1.0); P.add(ndi.gaussian_filter(g.a(), 3), "#ffb030", 1.2)
    # floor with converging lines
    fl = P.M().rect(0, hz + 120, W, H).a()
    P.fill(fl, P.vgrad(["#0a0e2a", "#121a44", "#080a20"], hz + 120, H), tex=0.05)
    lines = P.M()
    for k in range(-14, 15):
        lines.line([(vx + k * 20, hz + 120), (vx + k * 260, H + 40)], 1.5)
    for j in range(1, 12):
        y = hz + 120 + (H - hz - 120) * (j / 12) ** 1.8
        lines.line([(0, y), (W, y)], 1.2)
    P.add(lines.a() * smoothstep(hz + 120, H, P.Y), "#8fa6ff", 0.18)

    def build(S):
        Pm = S.pen
        stone = clay("#2a3466", grain=0.5, mottle=0.08, spec=0.3, shine=30)
        for d in range(5, -1, -1):
            sc = 1 / (1 + 0.55 * d)
            for side in (-1, 1):
                x = vx + side * (180 + 720 * sc)
                top, bot, w = hz - 470 * sc, hz + 120 + 360 * sc, 70 * sc
                b = 40 + 240 * sc
                S.put(S.inflate(Pm().rect(x - w, top, x + w, bot).a(1), w * 0.8, w * 0.9), stone, base=b)
                S.put(S.inflate(Pm().rect(x - w * 1.35, top - 30 * sc, x + w * 1.35, top + 10 * sc, r=6 * sc).a(1), 10 * sc, 20 * sc), stone, base=b + 10 * sc)
                S.put(S.inflate(Pm().rect(x - w * 1.3, bot - 26 * sc, x + w * 1.3, bot + 6 * sc, r=6 * sc).a(1), 10 * sc, 20 * sc), stone, base=b + 10 * sc)
                for j in range(5):
                    n = (j + d) % 5 + 1
                    for px, py in glyph_pts(n, x, top + (80 + j * 70) * sc, 16 * sc):
                        m = Pm().circle(px, py, 4.5 * sc).a()
                        S.put((m * 3 * sc, m), metal("#f6c744"), mode="sub")
                        S.glow(m, "#ffd86a", 0.9 * (0.4 + 0.6 * sc))
    im = props(build, dict(key=(0.0, -0.5, 0.8), key_col="#a8b8ff", key_i=0.55, rim_col="#f6c744", rim_i=0.45, sky="#2a3a7a", ground="#10142e", amb_i=0.45))
    P.over(im)
    # floating constellations
    rng = np.random.default_rng(12)
    for _ in range(18):
        gx, gy, r = rng.uniform(200, 1400), rng.uniform(60, 640), rng.uniform(10, 26)
        if abs(gx - vx) < 260 and abs(gy - 300) < 260: continue
        n = int(rng.integers(1, 6)); pts = glyph_pts(n, gx, gy, r, rot=rng.uniform(0, 6.28))
        g = P.M()
        for x, y in pts: g.circle(x, y, 2.6)
        if n > 1: g.line(pts + ([pts[0]] if n == 4 else []), 1.0, caps=False)
        P.add(g.a(), "#ffe08a", 1.0); P.add(ndi.gaussian_filter(g.a(), 2.5), "#ffb030", 1.0)
    P.fog(hz + 60, H, "#1a2458", 0.25, m=np.exp(-((P.Y - (hz + 200)) / 120) ** 2))
    P.vignette(0.5); P.grain(0.01)
    return P.image()


def council():
    P = Paint(W, H, seed=6)
    P.img = P.vgrad(["#05061a", "#0e1440", "#1a1f52", "#0a0d26"], 0, H)
    P.stars(320, 560, k=0.8, col="#e8ecff")
    # an arch of glyph constellations overhead
    for k in range(17):
        a = math.radians(190 + k * 10)
        gx, gy = 800 + 760 * math.cos(a), 760 + 640 * math.sin(a)
        pts = glyph_pts(k % 5 + 1, gx, gy, 14, rot=a)
        g = P.M()
        for x, y in pts: g.circle(x, y, 3)
        if len(pts) > 1: g.line(pts, 1.2, caps=False)
        P.add(g.a(), "#ffe08a", 1.0); P.add(ndi.gaussian_filter(g.a(), 3), "#ffb030", 1.1)
    # five beams of god-light onto the seats
    seats = [(470, 560, "#7cff8a"), (650, 520, "#c79bff"), (950, 520, "#ffcf6a"), (1130, 560, "#6fe8d8")]
    for sx, sy, c in seats:
        beam = P.M().poly([(sx - 30, 0), (sx + 30, 0), (sx + 110, sy + 40), (sx - 110, sy + 40)]).a(18)
        P.add(beam * smoothstep(0, sy, P.Y), c, 0.22)
    P.glow(800, 980, 300, "#f6c744", 0.2)

    def build(S):
        Pm = S.pen
        # back seats (four gods)
        for (sx, sy, c), mat in zip(seats, (clay("#3f9e45"), glaze("#5a4fb8"), metal("#e8b030"), clay("#ece2cc"))):
            back = Pm().poly(bez((sx - 70, sy + 70), (sx - 80, sy - 120), (sx, sy - 150)) + bez((sx, sy - 150), (sx + 80, sy - 120), (sx + 70, sy + 70))).a(1.5)
            S.put(S.inflate(back, 26, 40), mat, base=20)
            S.put(S.dome(sx, sy - 70, 22, 22, 14), metal("#f6c744"), base="surf")
        # the round table carved from a fallen star
        top = Pm().ellipse(800, 690, 430, 120).a()
        S.put(S.inflate(Pm().ellipse(800, 730, 400, 120).a(), 40, 60), clay("#1c2050", grain=0.5), base=60)
        S.put(S.inflate(top, 30, 40), clay("#2c3268", grain=0.4, spec=0.4, shine=40), base=110)
        rng = np.random.default_rng(3)
        cracks = Pm()
        for _ in range(9):
            x, y = 800 + rng.uniform(-60, 60), 690 + rng.uniform(-20, 20)
            pts = [(x, y)]; a = rng.uniform(0, 6.28)
            for _ in range(8):
                a += rng.uniform(-0.6, 0.6); x += 40 * math.cos(a); y += 12 * math.sin(a); pts.append((x, y))
            cracks.line(pts, 3)
        cm = cracks.a() * top
        S.put((cm * 4, cm), clay("#ffd86a"), mode="sub")
        S.glow(cm, "#ffcf4a", 1.3)
        # the player's seat, empty, at the front
        front = Pm().poly(bez((690, 900), (680, 770), (800, 760)) + bez((800, 760), (920, 770), (910, 900))).a(1.5)
        S.put(S.inflate(front, 30, 50), wood("#6a3a18", grain=0.6), base=200)
        S.put(S.dome(800, 820, 30, 30, 18), metal("#f6c744"), base="surf")
    im = props(build, dict(key=(0.0, -0.8, 0.6), key_col="#d8e0ff", key_i=0.7, rim_col="#f6c744", rim_i=0.5, sky="#2a3470", ground="#2a1a3a", amb_i=0.45))
    P.over(im)
    P.glow(800, 690, 380, "#f6c744", 0.12)
    P.vignette(0.5); P.grain(0.01)
    return P.image()


SCENES = {"market-gate": market_gate, "dusk-creek": dusk_creek, "forge-hills": forge_hills, "harmattan-court": harmattan_court,
          "hall-of-numbers": hall_of_numbers, "council": council}
