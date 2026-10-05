"""Mai Gadi Sule, the 7-day streak character: a 512 portrait and a 256 avatar in the Story Mode clay style.

    python3 tools/story-art/streak.py               # writes frontend/public/assets/characters/mai-gadi(.webp|-avatar.webp)
    python3 tools/story-art/streak.py --sheet DIR   # also a review sheet next to existing characters

The gate watchman who never missed a night: the same sculpted bust as the heralds (heralds.face / base_bust), a tall embroidered
cap, a night blanket over the shoulders, a glowing lantern, his whistle on a cord, and a medallion with seven studs (seven days).
Calm, half-closed eyes: Steady Breath.
"""
import argparse, math, os, sys
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from sculpt import Sculpt, fade_bottom, clay, glaze, metal, wood, cloth, bez  # noqa: E402
from figures import collar, shade_hex  # noqa: E402
from heralds import face, SKIN, bust  # noqa: E402
import build  # noqa: E402

OUT = os.path.join(HERE, "..", "..", "frontend", "public", "assets", "characters")
PAL = dict(main="#1f6b4f", second="#22325e", accent="#e8a53a", rim="#9fe8c8")


def mai_gadi(S):
    cx, cy, u = 256, 214, 94
    skin = clay(SKIN["deep"])
    # watchman's staff behind the shoulder
    S.put(S.snake([(cx - 1.9 * u, cy + 3.2 * u), (cx - 1.45 * u, cy - 1.15 * u)], 0.085 * u), wood("#6a3a18"), base=20)
    S.put(S.dome(cx - 1.44 * u, cy - 1.22 * u, 0.16 * u, 0.16 * u, 0.16 * u), metal("#b88a3a"), base=20)
    # kaftan and a striped night blanket draped over both shoulders
    bust(S, cx, cy, u, skin, cloth(PAL["main"]), shoulder_w=2.1, shoulder_y=2.2, base=20)
    for sx in (-1, 1):
        pts = bez((cx + sx * 0.55 * u, cy + 1.25 * u), (cx + sx * 1.45 * u, cy + 1.45 * u), (cx + sx * 1.6 * u, cy + 3.3 * u), n=24)
        S.put(S.snake(pts, 0.42 * u, flat=0.5), cloth(PAL["second"], grain=0.7), base="surf")
        for j in range(5):
            y = cy + (1.6 + 0.34 * j) * u
            m = S.pen().line([(cx + sx * 1.0 * u, y), (cx + sx * 2.2 * u, y + 0.1 * u)], 0.07 * u).a() * S.pen().line(pts, 0.8 * u).a()
            S.paint(m, cloth(PAL["accent"] if j % 2 else "#e9e1cf"))
    collar(S, cx, cy + 1.3 * u, 0.58 * u, 0.4 * u, 0.12 * u, cloth("#e9e1cf"), a0=15, a1=165)
    # medallion with seven studs: seven days at his post
    S.put(S.snake(bez((cx - 0.4 * u, cy + 1.35 * u), (cx, cy + 1.95 * u), (cx + 0.4 * u, cy + 1.35 * u), n=20), 0.03 * u), metal("#e9b440"), base="surf")
    mx, my, r = cx, cy + 1.97 * u, 0.27 * u
    S.put(S.dome(mx, my, r, r, 0.45 * r), metal("#e9b440"), base="surf")
    for k in range(7):
        a = -math.pi / 2 + k * 2 * math.pi / 7
        px, py = mx + 0.62 * r * math.cos(a), my + 0.62 * r * math.sin(a)
        S.put(S.bump(px, py, 0.13 * r, 0.13 * r, 0.1 * r), glaze("#1f6b4f", spec=0.8, shine=110), mode="add")
    S.glow(S.pen().circle(mx, my, 0.16 * r).a(), "#ffd86a", 0.6)
    # the face: calm, eyes half closed, a small knowing smile
    face(S, cx, cy, u, skin, dict(eyes=dict(lid=0.58, low=0.2, look=(0, 0.15)), brow=(-0.02, -0.03), mouth="smile", mw=0.3, open=0.3), jaw=1.05, cheeks=1.3)
    # short beard with grey in it
    bm = np.clip(S.pen().ellipse(cx, cy + 0.66 * u, 0.84 * u, 0.6 * u).a() - S.pen().ellipse(cx, cy + 0.24 * u, 0.82 * u, 0.62 * u).a(3), 0, 1)
    S.put(S.inflate(bm, 0.12 * u, 0.08 * u), clay("#3a3430", grain=1.0), mode="add")
    rng = np.random.default_rng(7)
    for _ in range(40):
        x, y = rng.uniform(cx - 0.65 * u, cx + 0.65 * u), rng.uniform(cy + 0.66 * u, cy + 0.98 * u)
        S.paint(S.pen().line([(x, y), (x + 0.03 * u, y + 0.06 * u)], 0.014 * u).a() * (bm > 0.5), clay("#8f8780"))
    # tall embroidered cap (hula) with a band of zigzags
    cap = S.pen().poly([(cx - 0.98 * u, cy - 0.5 * u), (cx - 0.82 * u, cy - 1.75 * u), (cx + 0.82 * u, cy - 1.75 * u), (cx + 0.98 * u, cy - 0.5 * u)]).a(2)
    S.put(S.inflate(cap, 0.45 * u, 0.6 * u), cloth("#efe6d2", grain=0.6), base=70)
    S.put(S.dome(cx, cy - 1.72 * u, 0.82 * u, 0.2 * u, 0.3 * u), cloth("#efe6d2", grain=0.6), base=70 + 0.45 * u)
    zig = [(cx - 0.9 * u + k * 0.15 * u, cy - (0.95 if k % 2 else 1.15) * u) for k in range(13)]
    m = S.pen().line(zig, 0.06 * u).a() * cap
    S.put((m * 0.04 * u, m), cloth(PAL["main"]), mode="add")
    zig2 = [(cx - 0.86 * u + k * 0.143 * u, cy - (1.35 if k % 2 else 1.5) * u) for k in range(13)]
    m = S.pen().line(zig2, 0.05 * u).a() * cap
    S.put((m * 0.04 * u, m), cloth(PAL["accent"]), mode="add")
    # whistle on a cord
    S.put(S.snake(bez((cx + 0.35 * u, cy + 1.35 * u), (cx + 0.75 * u, cy + 1.9 * u), (cx + 0.95 * u, cy + 2.35 * u), n=16), 0.022 * u), clay("#c23a2a"), base="surf")
    S.put(S.dome(cx + 1.0 * u, cy + 2.45 * u, 0.2 * u, 0.12 * u, 0.12 * u, rot=0.5), metal("#c9ced8", spec=0.8), base="surf")
    # the lantern, held up at the right: frame, glass, flame
    lx, ly = cx + 1.65 * u, cy + 1.9 * u
    S.put(S.snake([(lx, ly - 0.95 * u), (lx, ly - 0.62 * u)], 0.04 * u), metal("#2a2a2a"), base=210)
    S.put(S.snake(bez((lx - 0.28 * u, ly - 0.62 * u), (lx, ly - 1.05 * u), (lx + 0.28 * u, ly - 0.62 * u), n=16), 0.035 * u), metal("#3a3a3a"), base=210)
    body = S.pen().poly([(lx - 0.36 * u, ly - 0.55 * u), (lx + 0.36 * u, ly - 0.55 * u), (lx + 0.3 * u, ly + 0.45 * u), (lx - 0.3 * u, ly + 0.45 * u)]).a(1.5)
    S.put(S.inflate(body, 0.2 * u, 0.25 * u), glaze("#ffd27a", spec=0.9, shine=140), base=200)
    S.glow(S.pen().ellipse(lx, ly, 0.16 * u, 0.28 * u).a(3), "#ffb030", 1.6)
    S.glow(S.pen().ellipse(lx, ly - 0.05 * u, 0.55 * u, 0.7 * u).a(12) * 0.35, "#ff9a20", 1.0)
    for sx in (-1, 1):
        S.put(S.snake([(lx + sx * 0.36 * u, ly - 0.55 * u), (lx + sx * 0.3 * u, ly + 0.45 * u)], 0.045 * u), metal("#2f2f2f"), base=240)
    S.put(S.dome(lx, ly - 0.58 * u, 0.42 * u, 0.1 * u, 0.12 * u), metal("#2f2f2f"), base=240)
    S.put(S.dome(lx, ly + 0.48 * u, 0.38 * u, 0.1 * u, 0.12 * u), metal("#2f2f2f"), base=240)
    # his hand around the handle base
    S.put(S.dome(lx - 0.05 * u, ly + 0.68 * u, 0.3 * u, 0.22 * u, 0.3 * u), skin, base=230)


def build_portrait(ss=2):
    S = Sculpt(512, 512, ss, seed=77)
    mai_gadi(S)
    img = fade_bottom(S.render(rim_col=PAL["rim"], rim_i=0.6, amb_i=0.52, exposure=1.12, key=(-0.4, -0.55, 0.72)), 0.9, 1.0)
    bg = (build.mixhex(PAL["main"], "#11162e", 0.35), build.mixhex(PAL["main"], "#05071a", 0.8))
    av = build.avatar(img, (250, 200, 150), bg)
    return img, av


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sheet", default=None)
    args = ap.parse_args()
    img, av = build_portrait()
    os.makedirs(OUT, exist_ok=True)
    img.save(os.path.join(OUT, "mai-gadi.webp"), "WEBP", quality=82, method=6)
    av.save(os.path.join(OUT, "mai-gadi-avatar.webp"), "WEBP", quality=82, method=6)
    print("wrote", os.path.join(OUT, "mai-gadi.webp"), "and mai-gadi-avatar.webp")
    if args.sheet:
        os.makedirs(args.sheet, exist_ok=True)
        ink = (17, 22, 46, 255)
        assets = os.path.join(HERE, "..", "..", "frontend", "public", "assets")
        others = ["characters/kechi.webp", "characters/baba-byte.webp", "story/portraits/herald-garba.webp", "story/portraits/elder.webp"]
        items = [Image.open(os.path.join(assets, p)).convert("RGBA") for p in others] + [img]
        S = 320
        sheet = Image.new("RGBA", (S * len(items), S + 140), ink)
        for i, it in enumerate(items):
            t = it.copy(); t.thumbnail((S - 12, S - 12), Image.LANCZOS)
            sheet.alpha_composite(t, (i * S + (S - t.width) // 2, (S - t.height) // 2))
        avs = [Image.open(os.path.join(assets, p)).convert("RGBA") for p in ("avatars/avatar-3.webp", "story/portraits/herald-garba-avatar.webp", "story/portraits/elder-avatar.webp")] + [av]
        for i, a in enumerate(avs):
            sheet.alpha_composite(a.resize((96, 96), Image.LANCZOS), (20 + i * 120, S + 22))
        sheet.convert("RGB").save(os.path.join(args.sheet, "mai-gadi-sheet.png"))


if __name__ == "__main__":
    main()
