"""One image with every file in the kit, for review: marketing/brand/contact-sheet.jpg.

    python3 tools/contact_sheet.py

Thumbnails are grouped by folder and labelled with the file name and its pixel size; transparent files sit on a
checkerboard so their edges show. PDFs are represented by their PNG twins.
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

KIT = Path(__file__).resolve().parents[1]
OUT = KIT / "contact-sheet.jpg"
SECTIONS = [
    ("Logo: 3D AR1, lockups, app icons, vectors, brand sheet", ["logo"]),
    ("Social: feed 1080×1080, portrait 1080×1350", ["social/feed-1080x1080", "social/feed-1080x1350"]),
    ("Social: stories / status / TikTok covers 1080×1920", ["social/story-1080x1920"]),
    ("Social: banners, Open Graph, WhatsApp", ["social/banners", "social"]),
    ("Flyers: A4, A5 (300 dpi, trimmed) and digital", ["flyers"]),
]
W = 3600
ROW_H = 360
PAD = 26
BG = (10, 14, 34)
INK = (244, 235, 208)
GOLD = (246, 199, 68)
MUTED = (154, 163, 199)


def font(name, size):
    return ImageFont.truetype(str(KIT / ".build" / f"{name}.ttf"), size)


def checker(size, s=16):
    im = Image.new("RGB", size, (200, 200, 205))
    d = ImageDraw.Draw(im)
    for y in range(0, size[1], s):
        for x in range((y // s) % 2 * s, size[0], 2 * s):
            d.rectangle((x, y, x + s - 1, y + s - 1), fill=(235, 235, 240))
    return im


def files(folder):
    d = KIT / folder
    exts = {".png", ".jpg", ".svg"}
    return sorted(p for p in d.iterdir() if p.is_file() and p.suffix in exts) if d.exists() else []


def thumb(p, h):
    if p.suffix == ".svg":
        return None
    im = Image.open(p)
    size = im.size
    im.thumbnail((int(h * 3.2), h), Image.LANCZOS)
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA")
        base = checker(im.size)
        base.paste(im, (0, 0), im)
        im = base
    return im.convert("RGB"), size


def main():
    title_f, label_f, small_f = font("luckiest-guy", 64), font("nunito", 22), font("nunito", 19)
    blocks = []
    for title, folders in SECTIONS:
        items = []
        for f in folders:
            for sub in [f] + ([] if f != "logo" else ["logo/lockup", "logo/app-icon"]):
                for p in files(sub):
                    t = thumb(p, ROW_H)
                    if t:
                        items.append((p, *t))
        if folders == ["logo"] and (KIT / ".build/vectors-preview.png").exists():
            im = Image.open(KIT / ".build/vectors-preview.png").convert("RGB")
            im.thumbnail((int(ROW_H * 3.6), ROW_H), Image.LANCZOS)
            items.append((Path("logo/vector/ar1-{2colour,gold,white,black}.svg"), im, ("vector", "")))
        blocks.append((title, items))
    # flow layout
    placed, y = [], 150
    for title, items in blocks:
        placed.append(("title", title, (PAD, y)))
        y += 90
        x, row_h = PAD, 0
        for p, im, size in items:
            h = ROW_H if im.height >= ROW_H * 0.6 else im.height
            if x + im.width > W - PAD:
                x, y = PAD, y + row_h + 70
                row_h = 0
            placed.append(("img", (p, im, size), (x, y)))
            x += im.width + PAD
            row_h = max(row_h, im.height)
        y += row_h + 90
    sheet = Image.new("RGB", (W, y + 40), BG)
    d = ImageDraw.Draw(sheet)
    d.rectangle((0, 0, W, 14), fill=GOLD)
    d.text((PAD, 44), "After Round 1 · brand kit contact sheet", font=title_f, fill=GOLD)
    for kind, v, (x, yy) in placed:
        if kind == "title":
            d.text((x, yy), v, font=font("lilita-one", 46), fill=INK)
            continue
        p, im, size = v
        sheet.paste(im, (x, yy))
        d.rectangle((x - 1, yy - 1, x + im.width, yy + im.height), outline=(60, 70, 120))
        name = p.name
        while d.textlength(name, font=small_f) > im.width and len(name) > 8:
            name = name[:-2]
        if name != p.name:
            name = name[:-1] + "…"
        d.text((x, yy + im.height + 8), name, font=small_f, fill=INK)
        meta = "SVG, 4 colourways" if size[0] == "vector" else f"{size[0]}×{size[1]} · {p.stat().st_size / 1024:.0f} KB"
        d.text((x, yy + im.height + 34), meta, font=small_f, fill=MUTED)
    sheet.save(OUT, quality=86, optimize=True, progressive=True)
    print("contact sheet:", OUT, sheet.size, f"{OUT.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
