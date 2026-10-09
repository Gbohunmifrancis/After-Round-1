"""
Cut-outs for the app: character portraits and shop hand art without the backgrounds they were rendered on, so they sit on the app's
own scenes instead of showing as boxes with edges.

Run with a Python that has rembg (pip install "rembg[cpu]"). Writes RGBA WebP to mobile/assets/cutouts/<same path as in the web's
public folder>; tools/mobile/sync_assets.py copies those over the bundled originals. Scenes (locations, backgrounds, story regions,
avatars in circles, the win/lose cards) are left as they are.
"""
from pathlib import Path
import sys
from PIL import Image, ImageFilter
from rembg import new_session, remove

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "frontend" / "public"
OUT = ROOT / "mobile" / "assets" / "cutouts"
PATTERNS = ["assets/characters/*.webp", "assets/generated/characters/*.webp", "assets/shop/hand-*.webp"]
KEEP = {"win-card.webp", "lose-card.webp"}
# Art cut from mockups with UI baked in: keep only this top fraction (drops the price card / "Online" badge) before cutting out.
TOP = {"hand-ankara-palm.webp": 0.69, "hand-gold-palm.webp": 0.69, "tunde-rockz.webp": 0.84}


# isnet loses fingers against a same-coloured background on these; u2net with alpha matting keeps them.
U2NET = {"tunde-rockz.webp"}


def opaque(im: Image.Image) -> bool:
    return im.mode not in ("RGBA", "LA", "PA") and "transparency" not in im.info


def main() -> None:
    session = new_session("isnet-general-use")
    u2net = new_session("u2net")
    only = set(sys.argv[1:])
    for pattern in PATTERNS:
        for src in sorted(SRC.glob(pattern)):
            if src.name in KEEP or src.name.endswith("-avatar.webp") or (only and src.name not in only):
                continue
            im = Image.open(src)
            if not opaque(im):
                continue
            if src.name in TOP:
                im = im.crop((0, 0, im.width, round(im.height * TOP[src.name])))
            if src.name in U2NET:
                cut = remove(im.convert("RGB"), session=u2net, post_process_mask=True, alpha_matting=True)
            else:
                cut = remove(im.convert("RGB"), session=session, post_process_mask=True)
            # Soften the edge a touch so it doesn't look clipped on dark scenes.
            alpha = cut.getchannel("A").filter(ImageFilter.GaussianBlur(0.6))
            cut.putalpha(alpha)
            box = alpha.point(lambda v: 255 if v > 8 else 0).getbbox()
            if box:
                cut = cut.crop(box)
            dst = OUT / src.relative_to(SRC)
            dst.parent.mkdir(parents=True, exist_ok=True)
            cut.save(dst, "WEBP", quality=88, method=6)
            print("cut", dst.relative_to(ROOT).as_posix(), cut.size)


if __name__ == "__main__":
    main()
