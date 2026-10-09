"""Joins the eight Play Store phone screenshots into one preview of how the panorama reads in the store's carousel.

    python3 tools/playstore_preview.py            # screenshots/phone → preview-panorama.jpg
    python3 tools/playstore_preview.py overlap    # screenshots/phone-overlap → preview-panorama-overlap.jpg

→ marketing/play-store/preview-panorama[-overlap].jpg: the eight panels in order with the store's small gaps and rounded corners,
on the Play Store's dark background. A review image only; upload the files in screenshots/phone.
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

KIT = Path(__file__).resolve().parents[1]
PLAY = KIT.parent / "play-store"
VARIANT = sys.argv[1] if len(sys.argv) > 1 else ""
SHOTS = sorted((PLAY / f"screenshots/phone{'-' + VARIANT if VARIANT else ''}").glob("0*.jpg"))

H = 960  # each panel at half size
GAP, PAD, R = 18, 48, 26


def main() -> None:
    if len(SHOTS) != 8:
        raise SystemExit(f"expected 8 screenshots, found {len(SHOTS)}: run `node tools/render.mjs play-store` first")
    w = round(H * 1080 / 1920)
    out = Image.new("RGB", (PAD * 2 + w * 8 + GAP * 7, PAD * 2 + H), (19, 19, 20))
    mask = Image.new("L", (w * 4, H * 4), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, w * 4 - 1, H * 4 - 1), R * 4, fill=255)
    mask = mask.resize((w, H), Image.LANCZOS)
    for i, f in enumerate(SHOTS):
        im = Image.open(f).convert("RGB").resize((w, H), Image.LANCZOS)
        out.paste(im, (PAD + i * (w + GAP), PAD), mask)
    dest = PLAY / f"preview-panorama{'-' + VARIANT if VARIANT else ''}.jpg"
    out.save(dest, quality=88, optimize=True, progressive=True)
    print("preview:", dest, out.size)


if __name__ == "__main__":
    main()
