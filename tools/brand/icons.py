"""Builds the site icons (favicon.ico, icon.png, apple-icon.png, PWA icons) from the clay fist art.

    python3 tools/brand/icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
FRONT = ROOT / "frontend"
FIST = FRONT / "public/assets/hands/hand-0.webp"
NAVY_TOP, NAVY_BOTTOM = (31, 40, 96), (10, 14, 34)
GOLD, GOLD_DEEP = (255, 200, 61), (190, 120, 20)


def gradient(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            # radial-ish: lighter at the top centre, deep navy at the edges
            dx, dy = (x - size / 2) / size, (y - size * 0.35) / size
            t = min(1.0, (dx * dx + dy * dy) ** 0.5 * 1.6)
            px[x, y] = tuple(int(NAVY_TOP[i] + (NAVY_BOTTOM[i] - NAVY_TOP[i]) * t) for i in range(3)) + (255,)
    return img


def fist_crop() -> Image.Image:
    fist = Image.open(FIST).convert("RGBA")
    l, t, r, b = fist.getchannel("A").point(lambda a: 255 if a > 40 else 0).getbbox()
    # Keep the fist and the top of the kente cuff.
    b = t + int((b - t) * 0.86)
    side = max(r - l, b - t)
    cx, cy = (l + r) // 2, (t + b) // 2
    return fist.crop((cx - side // 2, cy - side // 2, cx + side // 2, cy + side // 2))


def icon(size: int, ring: bool = True, rounded: bool = True, pad: float = 0.12) -> Image.Image:
    s = size * 4  # supersample
    base = gradient(s)
    mask = Image.new("L", (s, s), 0)
    d = ImageDraw.Draw(mask)
    radius = int(s * 0.22) if rounded else 0
    d.rounded_rectangle((0, 0, s - 1, s - 1), radius=radius, fill=255)
    if ring:
        w = max(4, int(s * 0.045))
        rd = ImageDraw.Draw(base)
        rd.rounded_rectangle((w // 2, w // 2, s - 1 - w // 2, s - 1 - w // 2), radius=max(0, radius - w // 2), outline=GOLD_DEEP + (255,), width=w)
        rd.rounded_rectangle((w, w, s - 1 - w, s - 1 - w), radius=max(0, radius - w), outline=GOLD + (255,), width=max(2, w // 2))
    fist = fist_crop()
    inner = int(s * (1 - 2 * pad))
    fist = fist.resize((inner, inner), Image.LANCZOS)
    shadow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    sh = Image.new("RGBA", fist.size, (0, 0, 0, 150))
    shadow.paste(sh, (int(s * pad), int(s * pad + s * 0.03)), fist.getchannel("A"))
    base.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(s * 0.02)))
    base.alpha_composite(fist, (int(s * pad), int(s * pad)))
    out = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    out.paste(base, (0, 0), mask)
    return out.resize((size, size), Image.LANCZOS)


def main() -> None:
    app = FRONT / "src/app"
    icon(192).save(app / "icon.png", optimize=True)
    # iOS draws its own rounded corners and ignores transparency: full square, no ring.
    icon(180, ring=False, rounded=False, pad=0.1).save(app / "apple-icon.png", optimize=True)
    small = [icon(n, ring=n >= 32, pad=0.06 if n < 32 else 0.1) for n in (16, 32, 48)]
    small[2].save(app / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)], append_images=small[:2])
    pwa = FRONT / "public/icons"
    pwa.mkdir(parents=True, exist_ok=True)
    for n in (192, 512):
        icon(n).save(pwa / f"icon-{n}.png", optimize=True)
        # maskable: Android crops to a circle, so keep the fist inside the safe zone and fill the square.
        icon(n, ring=False, rounded=False, pad=0.2).save(pwa / f"icon-maskable-{n}.png", optimize=True)


if __name__ == "__main__":
    main()
