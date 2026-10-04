"""Generate the Slap Duel hand armory from the base clay-hand renders.

Every hand is the same six base renders (fist + 1..5) with a heritage-specific skin
material, a new cuff textile, overlays (henna, uli, glyphs...) and wrist jewellery.
Outputs webp sprites, a slap pose, a guard (joined palms) pose and a shop card.

Slap Duel sprites (guard-one, guard-two, slap-side per hand) use the owner's guard pose: hand held out sideways, fingers pressed
together pointing at the slapper, thumb on top, back of the hand to the camera. Run duel_pose.py first;
it writes hand-guard.png next to the renders, and the same skin recipe is applied to it here.
"""
import json, math, os, random
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from seg import load, masks, N, SRC
SRC_GUARD = SRC["guard"]

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.environ.get("ARMORY_OUT", os.path.join(HERE, "..", "..", "frontend", "public", "assets", "armory"))
FONT_DIR = os.path.join(HERE, "..", "..", "frontend", "src", "app", "fonts")
_fonts = {}
def FONT(name, size):
    """Load the app's woff2 fonts (converted in memory with fontTools)."""
    if name not in _fonts:
        import io
        from fontTools.ttLib import TTFont
        f = TTFont(os.path.join(FONT_DIR, name + ".woff2")); f.flavor = None; buf = io.BytesIO(); f.save(buf); _fonts[name] = buf.getvalue()
    import io
    return ImageFont.truetype(io.BytesIO(_fonts[name]), size)

def hexc(h):
    h = h.lstrip("#"); return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255

def ramp(L, stops):
    """Map luminance [0,1] through colour stops."""
    cols = np.stack([hexc(s) for s in stops]); xs = np.linspace(0, 1, len(stops))
    out = np.empty(L.shape + (3,), np.float32)
    for c in range(3): out[..., c] = np.interp(L, xs, cols[:, c])
    return out

def lum(rgb): return rgb[..., 0] * 0.299 + rgb[..., 1] * 0.587 + rgb[..., 2] * 0.114

# ----------------------------------------------------------------------------- catalogue
TIERS = {
    "Common":    {"color": "#b8c0dc", "rank": 1},
    "Rare":      {"color": "#2ed38f", "rank": 2},
    "Epic":      {"color": "#e0479e", "rank": 3},
    "Legendary": {"color": "#f6c744", "rank": 4},
    "Mythic":    {"color": "#ff8a3d", "rank": 5},
}

HANDS = [
    dict(key="classic", name="Classic Palm", region="Lagos", zone="South-West", tier="Common", power=1.00, guard=1.00, price=0,
         skin="natural", cuff="original", blurb="The hand every Naija child grew up with."),
    dict(key="chalk-dust", name="Chalk Dust", region="School compounds, nationwide", zone="Nationwide", tier="Common", power=1.05, guard=1.05, price=800,
         skin="chalk", cuff="chalk", overlay="chalk", blurb="Fresh from the blackboard at break time."),
    dict(key="tiv-anger", name="Tiv Anger Palm", region="Benue", zone="North-Central", tier="Rare", power=1.10, guard=1.12, price=1800,
         skin="natural", cuff="anger", blurb="Black-and-white Anger cloth stripes of the Tiv."),
    dict(key="akwete", name="Akwete Weaver", region="Abia", zone="South-East", tier="Rare", power=1.12, guard=1.10, price=2000,
         skin="natural", cuff="akwete", bangles="brass", blurb="Hand-loomed Akwete diamonds from the Igbo weavers."),
    dict(key="ankara", name="Ankara Palm", region="Lagos", zone="South-West", tier="Rare", power=1.12, guard=1.12, price=2200,
         skin="natural", cuff="ankara", overlay="ankara", blurb="Wax-print circles from Balogun market."),
    dict(key="danfo-night", name="Danfo Night", region="Lagos", zone="South-West", tier="Rare", power=1.15, guard=1.08, price=2500,
         skin="danfo", cuff="danfo", blurb="Yellow-and-black like a Lagos bus at midnight."),
    dict(key="lalle-henna", name="Lalle Henna", region="Kano", zone="North-West", tier="Epic", power=1.20, guard=1.22, price=4500,
         skin="natural", cuff="riga", overlay="lalle", bangles="silver", blurb="Hausa lalle art: dyed fingertips and palm blooms."),
    dict(key="uli-artist", name="Uli Artist", region="Anambra & Enugu", zone="South-East", tier="Epic", power=1.22, guard=1.20, price=5000,
         skin="natural", cuff="uli", overlay="uli", blurb="Flowing Uli lines painted by Igbo women artists."),
    dict(key="adire-indigo", name="Adire Indigo", region="Abeokuta, Ogun", zone="South-West", tier="Epic", power=1.25, guard=1.18, price=5500,
         skin="indigo", cuff="adire", overlay="adire", blurb="Dipped in the indigo pits of Itoku."),
    dict(key="sukur-iron", name="Sukur Iron", region="Adamawa", zone="North-East", tier="Epic", power=1.18, guard=1.30, price=6000,
         skin="iron", cuff="leather", overlay="embers", blurb="Forged in the ancient furnaces of the Sukur highlands."),
    dict(key="owambe-gold", name="Owambe Gold", region="Lagos parties", zone="South-West", tier="Legendary", power=1.32, guard=1.30, price=9000,
         skin="gold", cuff="gele", overlay="foil", bangles="gold", blurb="Sprayed with money, dripping in gold."),
    dict(key="nok-terracotta", name="Nok Terracotta", region="Plateau & Kaduna", zone="North-Central", tier="Legendary", power=1.28, guard=1.42, price=10000,
         skin="terracotta", cuff="terracotta", overlay="cracks", blurb="Fired clay that has stood for two thousand years."),
    dict(key="durbar-royal", name="Durbar Royal", region="Kano & Katsina", zone="North-West", tier="Legendary", power=1.42, guard=1.28, price=12000,
         skin="natural", cuff="durbar", bangles="gold3", blurb="Rides out with the emir's horsemen at Sallah."),
    dict(key="benin-bronze", name="Benin Bronze", region="Edo", zone="South-South", tier="Mythic", power=1.50, guard=1.50, price=25000,
         skin="bronze", cuff="coral", overlay="verdigris", bangles="coral", blurb="Cast by the royal guild of Igun Street."),
    dict(key="nsibidi-ebony", name="Nsibidi Ebony", region="Cross River", zone="South-South", tier="Mythic", power=1.55, guard=1.45, price=25000,
         skin="ebony", cuff="nsibidi", overlay="glyphs", blurb="Ebony hand glowing with ancestral signs."),
]

# ----------------------------------------------------------------------------- skin materials
def skin_material(kind, rgb, skin, rng):
    if kind == "natural": return rgb
    L = lum(rgb)
    lo, hi = np.percentile(L[skin], 1.5), np.percentile(L[skin], 99.5)
    Ln = np.clip((L - lo) / (hi - lo + 1e-6), 0, 1)
    if kind == "chalk":
        out = ramp(Ln, ["#4c4a4a", "#9b958f", "#d9d3ca", "#fbf8f2"])
    elif kind == "danfo":
        out = ramp(Ln, ["#060403", "#22160f", "#4a3226", "#8a6a55"])
    elif kind == "indigo":
        out = ramp(Ln, ["#070b26", "#16286e", "#3958b8", "#8fb0f5", "#e6eeff"])
    elif kind == "iron":
        out = ramp(Ln ** 0.9, ["#08090b", "#262a30", "#55606d", "#a4b0bd", "#eef4fa"])
    elif kind == "gold":
        out = ramp(Ln ** 0.85, ["#2a1800", "#7a4f06", "#d99a1b", "#f6c744", "#fff6c4"])
    elif kind == "terracotta":
        out = ramp(Ln, ["#2c0f06", "#7a2e14", "#b4552a", "#dd8a57", "#f6c39c"])
        out *= (0.93 + 0.14 * rng.random(Ln.shape))[..., None]
    elif kind == "bronze":
        out = ramp(np.clip(Ln * 1.08 - 0.03, 0, 1) ** 1.1, ["#120802", "#4a2a10", "#9a5f27", "#d9a052", "#ffe8b0", "#fffbe8"])
    elif kind == "ebony":
        out = ramp(Ln, ["#030202", "#140c08", "#2d1d15", "#5a4033", "#a07c66"])
    else:
        raise ValueError(kind)
    return np.where(skin[..., None], out, rgb)

# ----------------------------------------------------------------------------- cuff textiles
def cuff_pattern(kind, w, h, rng):
    """Return an RGB float array (h, w, 3) for the flattened cuff."""
    img = Image.new("RGB", (w, h)); d = ImageDraw.Draw(img)
    yy, xx = np.mgrid[0:h, 0:w]
    if kind == "chalk":
        d.rectangle((0, 0, w, h), fill="#3d8b8a")
        for _ in range(60):
            x, y = rng.integers(0, w), rng.integers(0, h)
            d.line((x, y, x + rng.integers(-30, 30), y + rng.integers(-10, 10)), fill="#e9f3ef", width=2)
    elif kind == "anger":
        arr = np.where(((xx // 14) % 2 == 0) ^ ((yy // 40) % 2 == 0), 0.06, 0.95)
        arr = np.where((yy // 8) % 6 == 0, 0.95 - arr + 0.06, arr)
        return np.repeat(arr[..., None], 3, -1).astype(np.float32)
    elif kind == "akwete":
        d.rectangle((0, 0, w, h), fill="#b3261e")
        s = 46
        for cx in range(-s, w + s, s):
            for cy in range(-s, h + s, s):
                d.polygon([(cx, cy - s // 2), (cx + s // 2, cy), (cx, cy + s // 2), (cx - s // 2, cy)], fill="#f2b632", outline="#1a0f0a", width=4)
                d.polygon([(cx, cy - 10), (cx + 10, cy), (cx, cy + 10), (cx - 10, cy)], fill="#1a0f0a")
        for y in (6, h - 10): d.rectangle((0, y, w, y + 5), fill="#1a0f0a")
    elif kind == "ankara":
        d.rectangle((0, 0, w, h), fill="#0b6b4a")
        for cx in range(0, w + 60, 60):
            for cy in range(0, h + 60, 60):
                o = 30 if (cy // 60) % 2 else 0
                for r, c in ((26, "#f6c744"), (19, "#f05d4e"), (11, "#fff3d6"), (5, "#0b6b4a")):
                    d.ellipse((cx + o - r, cy - r, cx + o + r, cy + r), fill=c)
    elif kind == "danfo":
        d.rectangle((0, 0, w, h), fill="#f6c200")
        for y0 in (int(h * 0.3), int(h * 0.62)): d.rectangle((0, y0, w, y0 + int(h * 0.12)), fill="#0c0c0c")
    elif kind == "riga":
        d.rectangle((0, 0, w, h), fill="#f4ecd8")
        for cx in range(30, w, 70):
            for k in range(3):
                r = 10 + k * 9
                d.arc((cx - r, h // 2 - r, cx + r, h // 2 + r), 200, 520, fill="#127a5a", width=4)
        d.rectangle((0, 4, w, 10), fill="#127a5a"); d.rectangle((0, h - 12, w, h - 6), fill="#127a5a")
    elif kind == "uli":
        d.rectangle((0, 0, w, h), fill="#f1e6cf")
        for x in range(0, w, 36):
            pts = [(x + 10 * math.sin(t / 8), t) for t in range(0, h, 4)]
            d.line(pts, fill="#14100c", width=4)
        for x in range(18, w, 36): d.ellipse((x - 4, h // 2 - 4, x + 4, h // 2 + 4), fill="#14100c")
    elif kind == "adire":
        d.rectangle((0, 0, w, h), fill="#13246b")
        for cx in range(20, w, 48):
            for cy in range(16, h, 40):
                d.ellipse((cx - 14, cy - 14, cx + 14, cy + 14), outline="#cfe0ff", width=3)
                d.ellipse((cx - 4, cy - 4, cx + 4, cy + 4), fill="#cfe0ff")
    elif kind == "leather":
        arr = np.full((h, w, 3), hexc("#5a3418")); arr *= (0.85 + 0.25 * rng.random((h, w)))[..., None]
        img = Image.fromarray((np.clip(arr, 0, 1) * 255).astype(np.uint8)); d = ImageDraw.Draw(img)
        for cx in range(24, w, 52):
            for cy in (h // 3, 2 * h // 3):
                d.ellipse((cx - 9, cy - 9, cx + 9, cy + 9), fill="#9aa4ae", outline="#2e3238", width=3)
                d.ellipse((cx - 4, cy - 6, cx + 1, cy - 1), fill="#eef4fa")
    elif kind == "gele":
        d.rectangle((0, 0, w, h), fill="#4a1942")
        for x in range(-h, w, 34): d.line((x, 0, x + h, h), fill="#f6c744", width=9)
        for x in range(-h, w, 34): d.line((x + 17, 0, x + 17 + h, h), fill="#e0479e", width=3)
    elif kind == "terracotta":
        arr = ramp(0.45 + 0.25 * rng.random((h, w)), ["#7a2e14", "#c66a3c"])
        img = Image.fromarray((arr * 255).astype(np.uint8)); d = ImageDraw.Draw(img)
        for y in range(10, h, 22): d.line((0, y, w, y), fill="#4a1a0a", width=3)
        for x in range(0, w, 30): d.line((x, h // 2 - 8, x + 15, h // 2 + 8), fill="#4a1a0a", width=3)
    elif kind == "durbar":
        d.rectangle((0, 0, w, h), fill="#5b1236")
        d.rectangle((0, 0, w, h // 5), fill="#b3191f"); d.rectangle((0, h - h // 5, w, h), fill="#b3191f")
        for cx in range(0, w + 40, 40):
            d.polygon([(cx, h // 2 - 22), (cx + 18, h // 2), (cx, h // 2 + 22), (cx - 18, h // 2)], outline="#f6c744", width=4)
            d.ellipse((cx - 4, h // 2 - 4, cx + 4, h // 2 + 4), fill="#f6c744")
        d.line((0, h // 5, w, h // 5), fill="#f6c744", width=4); d.line((0, h - h // 5, w, h - h // 5), fill="#f6c744", width=4)
    elif kind == "coral":
        d.rectangle((0, 0, w, h), fill="#3a0d06")
        r = 15
        for row, cy in enumerate(range(r, h + r, 2 * r - 3)):
            for cx in range(r + (row % 2) * r, w + r, 2 * r):
                d.ellipse((cx - r, cy - r, cx + r, cy + r), fill="#d8432b")
                d.ellipse((cx - r + 5, cy - r + 4, cx - 2, cy - 3), fill="#ff9c7a")
    elif kind == "nsibidi":
        d.rectangle((0, 0, w, h), fill="#0d0907")
        glyph_band(d, w, h, rng, "#f6c744", 4)
    else:
        raise ValueError(kind)
    return np.asarray(img).astype(np.float32) / 255

def glyph_band(d, w, h, rng, color, width):
    """Invented abstract glyphs (not real Nsibidi signs)."""
    x = 14
    while x < w - 30:
        s = 26; cy = h // 2; k = rng.integers(0, 5)
        if k == 0: d.arc((x, cy - s // 2, x + s, cy + s // 2), 0, 360, fill=color, width=width); d.line((x + s // 2, cy - s // 2, x + s // 2, cy + s // 2), fill=color, width=width)
        elif k == 1: d.line((x, cy - s // 2, x + s, cy + s // 2), fill=color, width=width); d.line((x, cy + s // 2, x + s, cy - s // 2), fill=color, width=width)
        elif k == 2: d.arc((x, cy - s // 2, x + s, cy + s // 2), 180, 360, fill=color, width=width); d.line((x, cy + 4, x + s, cy + 4), fill=color, width=width)
        elif k == 3: d.rectangle((x + 4, cy - s // 2 + 4, x + s - 4, cy + s // 2 - 4), outline=color, width=width); d.ellipse((x + s // 2 - 3, cy - 3, x + s // 2 + 3, cy + 3), fill=color)
        else: d.line((x, cy, x + s, cy), fill=color, width=width); d.arc((x, cy - s, x + s, cy), 20, 160, fill=color, width=width)
        x += s + 16

def apply_cuff(rgb, cuff, kind, rng):
    if kind == "original" or not cuff.any(): return rgb
    ys, xs = np.where(cuff); y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    pat = cuff_pattern(kind, x1 - x0, y1 - y0, rng)
    L = lum(rgb[y0:y1, x0:x1]); m = cuff[y0:y1, x0:x1]
    shade = np.clip(L / (np.percentile(L[m], 70) + 1e-6), 0.25, 1.35) ** 0.8
    # cylinder shading: darken towards the left/right edges
    u = np.linspace(-1, 1, x1 - x0)[None, :]
    shade = shade * (1 - 0.35 * u ** 4)
    new = np.clip(pat * shade[..., None], 0, 1)
    out = rgb.copy(); region = out[y0:y1, x0:x1]
    region[m] = new[m]; return out

# ----------------------------------------------------------------------------- overlays
def geometry(skin, cuff_top):
    ys, xs = np.where(skin[cuff_top - 280:cuff_top - 60]); palm = (int(xs.mean()), int(ys.mean() + cuff_top - 280))
    top = np.where(skin.any(0), skin.argmax(0), N)
    return palm, top

def overlay(kind, rgb, skin, cuff_top, rng):
    if not kind: return rgb
    palm, top = geometry(skin, cuff_top)
    layer = Image.new("RGBA", (N, N), (0, 0, 0, 0)); d = ImageDraw.Draw(layer)
    px, py = palm
    mode = "over"
    if kind == "chalk":
        for _ in range(900):
            x, y = rng.integers(0, N), rng.integers(0, N); r = rng.integers(1, 3)
            d.ellipse((x - r, y - r, x + r, y + r), fill=(255, 255, 255, int(rng.integers(60, 160))))
    elif kind == "ankara":
        mode = "multiply"
        for cx in range(0, N, 90):
            for cy in range(0, N, 90):
                o = 45 if (cy // 90) % 2 else 0
                for r, c in ((40, (246, 199, 68)), (30, (240, 93, 78)), (18, (14, 159, 110)), (8, (255, 243, 214))):
                    d.ellipse((cx + o - r, cy - r, cx + o + r, cy + r), fill=c + (150,))
    elif kind == "lalle":
        # dyed fingertips + floral bloom on the palm
        tipmask = np.zeros((N, N), bool)
        cols = np.where(top < N)[0]
        for x in cols:
            t = top[x]
            if t < cuff_top - 330: tipmask[t:t + 70, x] = True
        tip = Image.fromarray((tipmask & skin).astype(np.uint8) * 200).filter(ImageFilter.GaussianBlur(6))
        layer.paste((90, 22, 8, 255), mask=tip)
        for k in range(8):
            a = k * math.pi / 4
            ex, ey = px + 46 * math.cos(a), py + 46 * math.sin(a)
            d.ellipse((ex - 22, ey - 12, ex + 22, ey + 12), outline=(110, 30, 10, 220), width=6)
        d.ellipse((px - 18, py - 18, px + 18, py + 18), fill=(110, 30, 10, 230))
        for k in range(14):
            a = k * 2 * math.pi / 14
            d.line((px + 80 * math.cos(a), py + 80 * math.sin(a), px + 100 * math.cos(a), py + 100 * math.sin(a)), fill=(110, 30, 10, 200), width=5)
        for x in range(px - 120, px + 130, 30):
            d.ellipse((x - 5, cuff_top - 70 - 5, x + 5, cuff_top - 70 + 5), fill=(110, 30, 10, 210))
    elif kind == "uli":
        c = (20, 16, 40, 215)
        pts = []
        for t in range(0, 720, 6):
            a = math.radians(t); r = 8 + t * 0.1
            pts.append((px + r * math.cos(a), py + r * math.sin(a)))
        d.line(pts, fill=c, width=6)
        for x in range(px - 160, px + 200, 48):
            line = [(x + 12 * math.sin(y / 22), y) for y in range(120, py - 90, 6)]
            d.line(line, fill=c, width=5)
        for x in range(px - 140, px + 160, 40): d.ellipse((x - 5, cuff_top - 60 - 5, x + 5, cuff_top - 60 + 5), fill=c)
        d.arc((px - 150, py - 30, px + 150, py + 160), 20, 160, fill=c, width=6)
    elif kind == "adire":
        for cx in range(0, N, 70):
            for cy in range(0, N, 70):
                o = 35 if (cy // 70) % 2 else 0
                d.ellipse((cx + o - 20, cy - 20, cx + o + 20, cy + 20), outline=(230, 238, 255, 110), width=4)
                d.ellipse((cx + o - 5, cy - 5, cx + o + 5, cy + 5), fill=(230, 238, 255, 130))
    elif kind == "embers":
        L = lum(rgb); dark = skin & (L < np.percentile(L[skin], 18))
        ys, xs = np.where(dark); idx = rng.choice(len(ys), size=min(260, len(ys)), replace=False)
        for i in idx:
            r = int(rng.integers(2, 5)); d.ellipse((xs[i] - r, ys[i] - r, xs[i] + r, ys[i] + r), fill=(255, int(rng.integers(90, 170)), 30, 230))
        layer = layer.filter(ImageFilter.GaussianBlur(1.2))
    elif kind == "foil":
        for _ in range(500):
            x, y = rng.integers(0, N), rng.integers(0, N); r = rng.integers(1, 4)
            d.ellipse((x - r, y - r, x + r, y + r), fill=(255, 252, 220, int(rng.integers(120, 255))))
    elif kind == "cracks":
        for _ in range(26):
            x, y = float(rng.integers(150, N - 150)), float(rng.integers(100, cuff_top))
            a = rng.random() * math.pi * 2; pts = [(x, y)]
            for _ in range(int(rng.integers(5, 12))):
                a += (rng.random() - 0.5) * 1.2; x += 14 * math.cos(a); y += 14 * math.sin(a); pts.append((x, y))
            d.line(pts, fill=(40, 12, 4, 150), width=2)
    elif kind == "verdigris":
        L = lum(rgb); dark = skin & (L < np.percentile(L[skin], 12))
        ys, xs = np.where(dark); idx = rng.choice(len(ys), size=min(500, len(ys)), replace=False)
        for i in idx:
            r = int(rng.integers(2, 6)); d.ellipse((xs[i] - r, ys[i] - r, xs[i] + r, ys[i] + r), fill=(70, 160, 130, 120))
        layer = layer.filter(ImageFilter.GaussianBlur(2))
    elif kind == "glyphs":
        gl = Image.new("RGBA", (N, N), (0, 0, 0, 0)); gd = ImageDraw.Draw(gl)
        for row in range(4):
            y = py - 150 + row * 85
            band = Image.new("RGBA", (420, 60), (0, 0, 0, 0)); bd = ImageDraw.Draw(band)
            glyph_band(bd, 420, 60, rng, (255, 214, 90, 255), 5)
            gl.alpha_composite(band, (px - 210, y - 30))
        glow = gl.filter(ImageFilter.GaussianBlur(9))
        layer.alpha_composite(glow); layer.alpha_composite(glow); layer.alpha_composite(gl)
    else:
        raise ValueError(kind)
    a = np.asarray(layer).astype(np.float32) / 255
    al = a[..., 3:4] * skin[..., None]
    if mode == "multiply":
        return rgb * (1 - al) + rgb * a[..., :3] * al
    return rgb * (1 - al) + a[..., :3] * al

def bangles(kind, rgba, skin, cuff_top):
    if not kind: return rgba
    img = Image.fromarray((np.clip(rgba, 0, 1) * 255).astype(np.uint8)); d = ImageDraw.Draw(img)
    n = 3 if kind == "gold3" else (1 if kind == "coral" else 2)
    for k in range(n):
        y = cuff_top - 18 - k * 26
        xs = np.where(skin[y])[0]
        if len(xs) < 10: continue
        x0, x1 = xs.min() - 6, xs.max() + 6; eh = 34
        box = (x0, y - eh // 2, x1, y + eh // 2)
        if kind == "coral":
            cnt = 13
            for i in range(cnt):
                t = math.pi * (i + 0.5) / cnt
                cx = (x0 + x1) / 2 + (x1 - x0) / 2 * math.cos(t); cy = y + eh / 2 * math.sin(t)
                d.ellipse((cx - 13, cy - 13, cx + 13, cy + 13), fill=(200, 58, 36), outline=(110, 25, 12), width=2)
                d.ellipse((cx - 8, cy - 9, cx - 1, cy - 2), fill=(255, 168, 140))
            continue
        base, hi, edge = {"gold": ((217, 154, 27), (255, 236, 150), (122, 82, 8)), "gold3": ((217, 154, 27), (255, 236, 150), (122, 82, 8)),
                          "silver": ((170, 178, 190), (250, 252, 255), (80, 86, 96)), "brass": ((181, 136, 52), (240, 210, 130), (100, 70, 20))}[kind]
        d.arc(box, 0, 180, fill=edge, width=16); d.arc(box, 0, 180, fill=base, width=11); d.arc((box[0], box[1] - 3, box[2], box[3] - 3), 20, 160, fill=hi, width=4)
    return np.asarray(img).astype(np.float32) / 255

# ----------------------------------------------------------------------------- per-hand build
_cache = {}
def base(n):
    if n not in _cache:
        a = load(n); hand, cuff, skin, top = masks(a); _cache[n] = (a, hand, cuff, skin, top)
    return _cache[n]

def render(spec, n):
    a, hand, cuff, skin, top = base(n)
    rng = np.random.default_rng(abs(hash((spec["key"], n))) % (2 ** 32))
    rgb = a[..., :3].copy()
    rgb = skin_material(spec["skin"], rgb, skin, rng)
    rgb = overlay(spec.get("overlay"), rgb, skin, top, rng)
    rgb = apply_cuff(rgb, cuff, spec["cuff"], rng)
    rgba = np.concatenate([rgb, a[..., 3:4]], -1)
    rgba = bangles(spec.get("bangles"), rgba, skin, top)
    rgba[..., 3] = a[..., 3]
    return Image.fromarray((np.clip(rgba, 0, 1) * 255).astype(np.uint8), "RGBA")

def bbox_crop(im, pad=12):
    bb = im.getchannel("A").point(lambda v: 255 if v > 8 else 0).getbbox()
    return im.crop((max(0, bb[0] - pad), max(0, bb[1] - pad), min(im.width, bb[2] + pad), min(im.height, bb[3] + pad)))

def guard_pose(open_hand):
    """Both palms held out together (dua / 'beg' pose) waiting to be slapped."""
    h = bbox_crop(open_hand, 4)
    left = h.rotate(7, resample=Image.BICUBIC, expand=True)
    right = h.transpose(Image.FLIP_LEFT_RIGHT).rotate(-7, resample=Image.BICUBIC, expand=True)
    la, ra = np.asarray(left.getchannel("A")) > 30, np.asarray(right.getchannel("A")) > 30
    # pinky edges: rightmost opaque column of left hand in its middle band, leftmost of right
    # pinky edges: widest point of the palm/finger area (cuffs are narrower and may leave a small gap)
    lr = np.where(la[: int(left.height * 0.72)].any(0))[0].max()
    rl = np.where(ra[: int(right.height * 0.72)].any(0))[0].min()
    overlap = 8
    W = lr + (right.width - rl) - overlap
    H = max(left.height, right.height)
    canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    canvas.alpha_composite(right, (lr - rl - overlap, H - right.height))
    canvas.alpha_composite(left, (0, H - left.height))
    return canvas

def slap_pose(open_hand):
    h = bbox_crop(open_hand, 4).rotate(-28, resample=Image.BICUBIC, expand=True)
    W, H = h.width + 220, h.height + 160
    canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    for i, (dx, dy, alpha) in enumerate([(-180, -130, 0.10), (-130, -95, 0.16), (-85, -60, 0.24), (-42, -30, 0.34)]):
        ghost = h.filter(ImageFilter.GaussianBlur(6 - i))
        arr = np.asarray(ghost).astype(np.float32); arr[..., 3] *= alpha
        canvas.alpha_composite(Image.fromarray(arr.astype(np.uint8)), (200 + dx, 150 + dy))
    canvas.alpha_composite(h, (200, 150))
    return canvas

def duel_sprites(spec, out_dir, width=900):
    """guard-one / guard-two (fingers left, cuff right), slap-side (mirrored: fingers right) and their anchors.

    Anchors are fractions of each sprite's width/height: wrist = where the hand meets the cuff (pivot),
    strike = back of the near hand (slap target), top = thumbs / top edge, tips = fingertips."""
    from duel_pose import pair
    full = render(spec, "guard").transpose(Image.TRANSPOSE)  # horizontal: fingers left, thumb on top
    bb = full.getchannel("A").point(lambda v: 255 if v > 8 else 0).getbbox()
    pad = 14
    x0, y0 = max(0, bb[0] - pad), max(0, bb[1] - pad)
    side = full.crop((x0, y0, min(full.width, bb[2] + pad), min(full.height, bb[3] + pad)))
    cuff = base("guard")[2].T  # masks are in the stored (vertical) orientation
    cuff_x = int(np.where(cuff.any(0))[0].min()) - x0
    a = np.asarray(side.getchannel("A")) > 128
    rows = np.where(a[:, : max(1, cuff_x)].any(1))[0]
    mid = (rows.min() + rows.max()) / 2
    tip_x = int(np.where(a.any(0))[0].min())
    two, (ox, oy) = pair(side)  # (ox, oy): where the near hand sits on the pair canvas

    def anchors(im, ox, oy, mirror=False):
        f = lambda x, y: [round((im.width - (x + ox)) / im.width if mirror else (x + ox) / im.width, 4), round((y + oy) / im.height, 4)]
        return {
            "aspect": round(im.width / im.height, 4),
            "wrist": f(cuff_x, mid),
            "strike": f(tip_x + (cuff_x - tip_x) * 0.62, mid - 0.03 * side.height),
            "top": f(tip_x + (cuff_x - tip_x) * 0.55, rows.min() + 0.04 * side.height),
            "tips": f(tip_x, mid),
        }
    meta = {"guardOne": anchors(side, 0, 0), "guardTwo": anchors(two, ox, oy)}
    meta["slapSide"] = anchors(side, 0, 0, mirror=True)
    meta["slapSide"]["palm"] = meta["slapSide"].pop("strike")
    for name, im in (("guard-one", side), ("guard-two", two), ("slap-side", side.transpose(Image.FLIP_LEFT_RIGHT))):
        im = im.copy(); im.thumbnail((width, width), Image.LANCZOS)
        im.save(f"{out_dir}/{name}.webp", "WEBP", quality=86, method=6)
    return meta

# ----------------------------------------------------------------------------- cards
def card(spec, open_hand):
    W, H = 600, 840
    tier = TIERS[spec["tier"]]; tc = tuple(int(v * 255) for v in hexc(tier["color"]))
    bg = Image.new("RGBA", (W, H), (17, 22, 46, 255))
    yy, xx = np.mgrid[0:H, 0:W]
    r = np.sqrt((xx - W / 2) ** 2 + (yy - 360) ** 2)
    glow = np.clip(1 - r / 420, 0, 1) ** 1.6
    base_col = np.array([17, 22, 46], np.float32)
    arr = base_col + glow[..., None] * (np.array(tc, np.float32) * 0.55)
    if tier["rank"] >= 4:  # rays
        ang = np.arctan2(yy - 360, xx - W / 2)
        rays = (np.sin(ang * 16) > 0.55) * np.clip(1 - r / 520, 0, 1) * 40
        arr += rays[..., None]
    bg = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).convert("RGBA")
    d = ImageDraw.Draw(bg)
    # adire diamond texture
    for x in range(0, W, 60):
        for y in range(0, H, 60):
            d.polygon([(x + 30, y + 4), (x + 56, y + 30), (x + 30, y + 56), (x + 4, y + 30)], outline=(255, 255, 255, 14), width=2)
    # hand with tier aura
    hand = bbox_crop(open_hand, 6); hand.thumbnail((430, 470), Image.LANCZOS)
    aura = Image.new("RGBA", hand.size, tc + (0,)); aura.putalpha(hand.getchannel("A").filter(ImageFilter.GaussianBlur(18)).point(lambda v: min(255, int(v * (0.5 + 0.12 * tier["rank"])))))
    hx, hy = (W - hand.width) // 2, 70 + (470 - hand.height) // 2
    bg.alpha_composite(aura, (hx, hy)); bg.alpha_composite(aura, (hx, hy)); bg.alpha_composite(hand, (hx, hy))
    if spec["tier"] == "Mythic":
        sp = np.random.default_rng(5)
        for _ in range(40):
            x, y = sp.integers(40, W - 40), sp.integers(60, 540); s = sp.integers(2, 6)
            d.ellipse((x - s, y - s, x + s, y + s), fill=(255, 230, 150, int(sp.integers(120, 255))))
    # bottom panel
    d.rounded_rectangle((24, 560, W - 24, H - 24), 26, fill=(10, 14, 34, 235), outline=tc + (255,), width=3)
    f_t, f_h, f_s = FONT("luckiest-guy", 50), FONT("lilita-one", 30), FONT("nunito", 22)
    name = spec["name"].upper()
    while f_t.getlength(name) > W - 80: f_t = FONT("luckiest-guy", f_t.size - 2)
    tx = (W - f_t.getlength(name)) / 2
    for k in range(6, 0, -1): d.text((tx, 582 + k), name, font=f_t, fill=(90, 60, 20, 255))
    d.text((tx, 582), name, font=f_t, fill=(255, 247, 224, 255))
    sub = f"{spec['region']} · {spec['zone']}"
    d.text(((W - f_s.getlength(sub)) / 2, 644), sub, font=f_s, fill=(200, 206, 230, 255))
    for i, (label, val, col) in enumerate((("POWER", spec["power"], (240, 93, 78)), ("GUARD", spec["guard"], (46, 211, 143)))):
        y = 690 + i * 46
        d.text((48, y), label, font=f_h, fill=(255, 249, 238, 255))
        d.rounded_rectangle((180, y + 8, 470, y + 30), 11, fill=(30, 36, 70, 255))
        frac = (val - 0.9) / (1.6 - 0.9)
        d.rounded_rectangle((180, y + 8, 180 + int(290 * frac), y + 30), 11, fill=col + (255,))
        d.text((488, y), f"{val:.2f}x", font=f_h, fill=col + (255,))
    # tier ribbon + price
    lab = spec["tier"].upper(); fl = FONT("lilita-one", 30); lw = fl.getlength(lab)
    d.rounded_rectangle(((W - lw) / 2 - 22, 18, (W + lw) / 2 + 22, 66), 22, fill=tc + (255,))
    d.text(((W - lw) / 2, 22), lab, font=fl, fill=(17, 22, 46, 255))
    price = "OWNED" if spec["price"] == 0 else f"{spec['price']:,}"
    fp = FONT("lilita-one", 30); pw = fp.getlength(price)
    d.rounded_rectangle((W - pw - 92, 500, W - 24, 548), 24, fill=(10, 14, 34, 230), outline=(246, 199, 68, 255), width=2)
    if spec["price"]:
        d.ellipse((W - pw - 84, 506, W - pw - 48, 542), fill=(246, 199, 68, 255), outline=(176, 127, 18, 255), width=3)
    d.text((W - pw - 40, 504), price, font=fp, fill=(246, 199, 68, 255))
    # frame
    frame = Image.new("RGBA", (W, H), (0, 0, 0, 0)); fd = ImageDraw.Draw(frame)
    fd.rounded_rectangle((3, 3, W - 4, H - 4), 34, outline=(58, 42, 18, 255), width=8)
    fd.rounded_rectangle((8, 8, W - 9, H - 9), 30, outline=tc + (255,), width=6)
    bg.alpha_composite(frame)
    m = Image.new("L", (W, H), 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, W - 1, H - 1), 36, fill=255)
    bg.putalpha(m)
    return bg

# ----------------------------------------------------------------------------- FX
def fx():
    os.makedirs(f"{OUT}/fx", exist_ok=True)
    # Impact burst
    S = 520; im = Image.new("RGBA", (S, S), (0, 0, 0, 0)); d = ImageDraw.Draw(im); c = S / 2
    def star(rad_out, rad_in, n, rot):
        return [(c + (rad_out if i % 2 == 0 else rad_in) * math.cos(rot + i * math.pi / n), c + (rad_out if i % 2 == 0 else rad_in) * math.sin(rot + i * math.pi / n)) for i in range(2 * n)]
    d.polygon(star(250, 150, 14, 0.1), fill=(240, 93, 78, 255)); d.polygon(star(215, 140, 14, 0.3), fill=(246, 199, 68, 255)); d.polygon(star(160, 110, 12, 0.0), fill=(255, 249, 238, 255))
    f = FONT("luckiest-guy", 120); t = "PAH!"; w = f.getlength(t)
    for k in range(9, 0, -1): d.text((c - w / 2, c - 70 + k), t, font=f, fill=(120, 30, 20, 255))
    d.text((c - w / 2, c - 70), t, font=f, fill=(240, 93, 78, 255), stroke_width=4, stroke_fill=(60, 10, 5, 255))
    im.save(f"{OUT}/fx/impact-pah.webp", "WEBP", quality=88)
    # Dodge whoosh
    im = Image.new("RGBA", (640, 320), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    for k in range(6):
        y = 150 + k * 22; d.arc((40 - k * 10, y - 120, 600 + k * 10, y + 120), 200, 340, fill=(143, 180, 255, 220 - k * 25), width=10 - k)
    f = FONT("luckiest-guy", 92); t = "WHIFF!"; w = f.getlength(t)
    d.text(((640 - w) / 2, 190), t, font=f, fill=(56, 189, 248, 255), stroke_width=5, stroke_fill=(10, 30, 70, 255))
    im.save(f"{OUT}/fx/dodge-whiff.webp", "WEBP", quality=88)
    # Slap rating stamps
    for label, col in (("PERFECT", (46, 211, 143)), ("GREAT", (246, 199, 68)), ("GOOD", (56, 189, 248)), ("WEAK", (154, 163, 199))):
        f = FONT("luckiest-guy", 84); w = int(f.getlength(label)) + 60
        im = Image.new("RGBA", (w, 140), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
        d.rounded_rectangle((6, 10, w - 6, 130), 26, fill=(10, 14, 34, 230), outline=col + (255,), width=7)
        d.text((30, 26), label, font=f, fill=col + (255,))
        im.rotate(-6, resample=Image.BICUBIC, expand=True).save(f"{OUT}/fx/rating-{label.lower()}.webp", "WEBP", quality=88)
    # Coin loss chip
    f = FONT("lilita-one", 64); im = Image.new("RGBA", (300, 110), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.rounded_rectangle((4, 4, 296, 106), 50, fill=(240, 93, 78, 255), outline=(92, 26, 20, 255), width=5)
    d.ellipse((18, 18, 92, 92), fill=(246, 199, 68, 255), outline=(176, 127, 18, 255), width=5)
    d.text((110, 14), "−24", font=f, fill=(255, 249, 238, 255))
    im.save(f"{OUT}/fx/coin-loss.webp", "WEBP", quality=88)

# ----------------------------------------------------------------------------- main
def main():
    os.makedirs(OUT, exist_ok=True)
    manifest = []
    for spec in HANDS:
        d = f"{OUT}/{spec['key']}"; os.makedirs(d, exist_ok=True)
        opened = None
        for n in range(6):
            im = render(spec, n)
            if n == 5: opened = im
            sm = bbox_crop(im, 10); sm.thumbnail((384, 384), Image.LANCZOS)
            canvas = Image.new("RGBA", (384, 384), (0, 0, 0, 0)); canvas.alpha_composite(sm, ((384 - sm.width) // 2, 384 - sm.height))
            canvas.save(f"{d}/fingers-{n}.webp", "WEBP", quality=84, method=6)
        g = guard_pose(opened); g.thumbnail((640, 640), Image.LANCZOS); g.save(f"{d}/guard.webp", "WEBP", quality=84, method=6)
        s = slap_pose(opened); s.thumbnail((560, 560), Image.LANCZOS); s.save(f"{d}/slap.webp", "WEBP", quality=84, method=6)
        c = card(spec, opened); c.save(f"{d}/card.webp", "WEBP", quality=84, method=6)
        duel = duel_sprites(spec, d) if os.path.exists(SRC_GUARD) else None
        manifest.append({k: v for k, v in spec.items() if k not in ("skin", "cuff", "overlay", "bangles")} | {
            "assets": {"fingers": [f"/assets/armory/{spec['key']}/fingers-{n}.webp" for n in range(6)], "slap": f"/assets/armory/{spec['key']}/slap.webp",
                       "guard": f"/assets/armory/{spec['key']}/guard.webp", "card": f"/assets/armory/{spec['key']}/card.webp",
                       **({"duel": {"guardOne": f"/assets/armory/{spec['key']}/guard-one.webp", "guardTwo": f"/assets/armory/{spec['key']}/guard-two.webp",
                                    "slapSide": f"/assets/armory/{spec['key']}/slap-side.webp", "anchors": duel}} if duel else {})}})
        print("built", spec["key"], flush=True)
    fx()
    json.dump({"tiers": TIERS, "hands": manifest}, open(f"{OUT}/manifest.json", "w"), indent=2)

if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1 and sys.argv[1] == "--duel-only":
        keys = set(sys.argv[2:]); out = os.environ.get("DUEL_OUT", OUT)
        res = {}
        for spec in HANDS:
            if keys and spec["key"] not in keys: continue
            d = f"{out}/{spec['key']}"; os.makedirs(d, exist_ok=True); res[spec["key"]] = duel_sprites(spec, d); print("duel", spec["key"], flush=True)
        json.dump(res, open(f"{out}/duel-anchors.json", "w"), indent=1)
        sys.exit(0)
    if len(sys.argv) > 1:
        only = set(sys.argv[1:]); HANDS[:] = [h for h in HANDS if h["key"] in only]
    main()
