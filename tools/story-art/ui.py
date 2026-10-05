"""Story logo ("Count of the Gods", in the style of components/Logo.tsx's .title-3d) and small UI sprites."""
import math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as ndi
from sculpt import Sculpt, clay, glaze, metal, cloth, bez, hexc, smoothstep, font, F32
from gods import glyph_pts

# the extruded layers of .title-3d (cream) and .title-3d.gold in globals.css, top to bottom
CREAM = ("#fff7e0", ["#d9c39a", "#c9ad7c", "#b8975f", "#a07e45", "#7d5f30"], (40, 20, 0, 90))
GOLD = ("#ffd34d", ["#f0b52b", "#d99a1b", "#b97d10", "#0b7d57", "#075c40", "#054330"], (11, 91, 63, 255))
CORAL = ("#ff8a7a", ["#f05d4e", "#c9463a", "#8f2f26"], (92, 26, 20, 255))


def text3d(txt, size, style, step, stroke, angle=0.0, family="luckiest-guy", track=0):
    """Extruded display text like .title-3d: a face, an outline, a stack of offset layers and a soft drop shadow.
    Outlines are grown from the plain glyph mask (stroking the font's overlapping contours leaves holes)."""
    f = font(family, size)
    w = int(sum(f.getlength(ch) for ch in txt) + track * len(txt) + size)
    h = int(size * 1.6 + step * (len(style[1]) + 3))
    pad = 30 + stroke
    glyph = Image.new("L", (w + 2 * pad, h + 2 * pad), 0); d = ImageDraw.Draw(glyph)
    x = pad + size * 0.1
    for ch in txt:
        d.text((x, pad), ch, font=f, fill=255)
        x += f.getlength(ch) + track
    g = np.asarray(glyph, F32) / 255
    yy, xx = np.mgrid[-stroke:stroke + 1, -stroke:stroke + 1]
    outline = ndi.grey_dilation(g, footprint=(xx * xx + yy * yy) <= stroke * stroke)
    def shifted(a, dy):
        return Image.fromarray((np.clip(ndi.shift(a, (dy, 0), order=1), 0, 1) * 255).astype(np.uint8))
    out = Image.new("RGBA", glyph.size, (0, 0, 0, 0))
    n = len(style[1])
    sh = shifted(outline, step * (n + 2)).filter(ImageFilter.GaussianBlur(step * 2))
    out.paste((0, 0, 0, 150), mask=sh.point(lambda v: int(v * 0.6)))
    for i in range(n, 0, -1):
        out.paste(style[1][i - 1], mask=shifted(outline, step * i))
    out.paste(style[2][:3] + (255,), mask=shifted(outline, 0))
    col = np.asarray(Image.new("RGB", glyph.size, style[0]), F32)
    ty = np.arange(glyph.size[1])[:, None, None] / glyph.size[1]
    col = np.clip(col * (1.08 - 0.22 * ty), 0, 255)
    out.paste(Image.fromarray(col.astype(np.uint8)), mask=glyph)
    return out.rotate(angle, resample=Image.BICUBIC, expand=True)


def logo():
    Wd, Hd = 1400, 760
    canvas = Image.new("RGBA", (Wd, Hd), (0, 0, 0, 0))
    count = text3d("COUNT", 230, CREAM, 6, 6, angle=2)
    canvas.alpha_composite(count, ((Wd - count.width) // 2, 10))
    of = text3d("OF THE", 92, CORAL, 4, 5, angle=-1, track=8)
    canvas.alpha_composite(of, ((Wd - of.width) // 2, 255))
    gods = text3d("GODS", 250, GOLD, 7, 9, angle=-1)
    gx, gy = (Wd - gods.width) // 2, 345
    canvas.alpha_composite(gods, (gx, gy))
    # coral swoosh under GODS (as in Logo.tsx) and count-glyph sparks either side of OF THE
    d = ImageDraw.Draw(canvas)
    sw = bez((gx + 110, gy + 292), (gx + 300, gy + 268), (gx + 520, gy + 300), (gx + gods.width - 110, gy + 276), n=60)
    d.line(sw, fill=(143, 47, 38, 255), width=30, joint="curve")
    d.line([(x, y - 6) for x, y in sw], fill=(240, 93, 78, 255), width=24, joint="curve")
    for x, y in (sw[0], sw[-1]):
        d.ellipse((x - 12, y - 18, x + 12, y + 6), fill=(240, 93, 78, 255))
    glow = Image.new("RGBA", canvas.size, (0, 0, 0, 0)); gd = ImageDraw.Draw(glow)
    for cx, n in ((Wd / 2 - of.width / 2 - 70, 3), (Wd / 2 + of.width / 2 + 70, 5)):
        pts = glyph_pts(n, cx, 310, 26, rot=0.3)
        if n > 1: gd.line(pts + [pts[0]], fill=(255, 216, 106, 255), width=4)
        for x, y in pts: gd.ellipse((x - 9, y - 9, x + 9, y + 9), fill=(255, 216, 106, 255))
    canvas.alpha_composite(glow.filter(ImageFilter.GaussianBlur(10)))
    canvas.alpha_composite(glow)
    bb = canvas.getchannel("A").point(lambda v: 255 if v > 4 else 0).getbbox()
    return canvas.crop((bb[0] - 12, bb[1] - 12, bb[2] + 12, bb[3] + 12))


def bubble():
    """A speech-bubble 9-slice: rounded body + tail in the bottom-left corner slice."""
    Wd, Hd = 192, 168
    S = Sculpt(Wd, Hd, 3)
    P = S.pen
    body = P().rect(8, 8, Wd - 8, Hd - 44, r=30).a(0.6)
    tail = P().poly([(30, Hd - 60), (66, Hd - 60), (22, Hd - 10)]).a(0.6)
    m = np.clip(body + tail, 0, 1)
    border = S.inflate(m, 6, 6)
    S.put(border, clay("#11162e", sss=0.0, spec=0.1, grain=0.0), base=0)
    inner = np.clip(P().rect(14, 14, Wd - 14, Hd - 50, r=24).a(0.6) + P().poly([(36, Hd - 60), (58, Hd - 60), (30, Hd - 24)]).a(0.6), 0, 1)
    S.put(S.inflate(inner, 12, 10), M_cream(), base=6)
    im = S.render(key=(-0.3, -0.7, 0.75), key_i=0.9, amb_i=0.55, rim_i=0.0, shadow=0.0, sky="#fff4e0", ground="#d8c8a8")
    return im, dict(slice=dict(top=46, right=46, bottom=70, left=70), size=[Wd, Hd], tail="bottom-left",
                    css="border-image: url(bubble.webp) 46 46 70 70 fill / 46px 46px 70px 70px stretch")


def M_cream():
    return clay("#fff9ee", sss=0.15, spec=0.12, grain=0.0, mottle=0.0)


def star(empty=False):
    N = 128
    S = Sculpt(N, N, 3)
    pts = []
    for i in range(10):
        r = 58 if i % 2 == 0 else 25
        a = -math.pi / 2 + i * math.pi / 5
        pts.append((64 + r * math.cos(a), 68 + r * math.sin(a)))
    m = S.pen().poly(pts).a(1.5)
    if empty:
        S.put(S.inflate(m, 10, 8), clay("#1c2350", sss=0.0, spec=0.3), base=0)
        S.put(S.inflate(S.pen().poly([(64 + (x - 64) * 0.72, 68 + (y - 68) * 0.72) for x, y in pts]).a(1.5), 8, 5), None, mode="sub")
        return S.render(rim_col="#8fa6ff", rim_i=0.6, shadow=0.3)
    S.put(S.inflate(m, 22, 24), metal("#f6c744", grain=0.0, mottle=0.0), base=0)
    S.glow(S.pen().circle(50, 46, 5).a(), "#ffffff", 0.9)
    return S.render(rim_col="#fff0a0", rim_i=0.5, shadow=0.3)


def node(locked=True):
    N = 160
    S = Sculpt(N, N, 3)
    P = S.pen
    S.put(S.inflate(P().circle(80, 80, 74).a(), 10, 14), metal("#c9962f") if not locked else clay("#2a3060", spec=0.3), base=0)
    S.put(S.inflate(P().circle(80, 80, 62).a(), 18, 10), clay("#efe2c4" if not locked else "#3a416e", grain=0.4), base="surf")
    if locked:
        sh = P().arc(80, 70, 22, 24, 180, 360, 10).line([(58, 70), (58, 84)], 10).line([(102, 70), (102, 84)], 10).a()
        S.put(S.inflate(sh, 5, 6), metal("#c9ccd8"), base="surf")
        body = P().rect(48, 78, 112, 124, r=10).a()
        S.put(S.inflate(body, 8, 12), metal("#f6c744"), base="surf")
        hole = P().circle(80, 96, 6).a() + P().poly([(76, 98), (84, 98), (86, 112), (74, 112)]).a()
        S.put((np.clip(hole, 0, 1) * 5, np.clip(hole, 0, 1)), clay("#3a2a10"), mode="sub")
    return S.render(rim_col="#9fb4ff", rim_i=0.5, shadow=0.4)
