"""Trims each rendered pile to its pixels (square, 4 % margin) and writes the transparent shop art.

    python3 trim.py <workDir> <shopArtDir> coins_500 coins_1200 …   (one name per tier, in order)
"""
import sys
from pathlib import Path

from PIL import Image

work, shop, names = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3:]
shop.mkdir(parents=True, exist_ok=True)
for i, name in enumerate(names, start=1):
    im = Image.open(work / f"t{i}.png").convert("RGBA")
    box = im.getchannel("A").point(lambda v: 255 if v > 8 else 0).getbbox()
    c = im.crop(box)
    w, h = c.size
    side = max(w, h)
    pad = int(side * 0.04)
    out = Image.new("RGBA", (side + 2 * pad, side + 2 * pad), (0, 0, 0, 0))
    out.alpha_composite(c, ((side + 2 * pad - w) // 2, (side + 2 * pad - h) // 2))
    out.save(work / f"trim-{i}.png")
    art = out.copy()
    art.thumbnail((512, 512), Image.LANCZOS)
    art.save(shop / f"{name}.webp", quality=90, method=6)
    art.save(shop / f"{name}.png", optimize=True)
    print("art:", shop / f"{name}.webp", art.size)
