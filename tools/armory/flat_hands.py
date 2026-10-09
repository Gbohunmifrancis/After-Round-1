"""
The match table's hands: the owner's six palm-down hand photos (tools/armory/flat-hands/flat-0..5.webp, fingers 0-5, grey cuff) cut off
their white background, with each hand skin's cuff fabric put on the cuff, written as frontend/public/assets/armory/<key>/flat-<n>.webp;
plus each pose's soft drop shadow (its outline, blurred) as frontend/public/assets/hands/flat-shadow-<n>.webp, shared by every skin.

    python tools/armory/flat_hands.py              # every armory skin (and the shadows)
    python tools/armory/flat_hands.py ankara        # one
    python tools/armory/flat_hands.py --shadows     # the shadows only
    python tools/armory/flat_hands.py --duel        # only the slap duel sprites (duel-guard / duel-slap / duel-swing.webp)

The hands lie flat on the 3D table (frontend/src/three/flatHand.ts). Every pose shares one canvas with the wrist at the same spot (bottom
centre), so a hand doesn't jump when its fingers change. Each skin's cuff is cut from its
fingers-0 render (same 384 px framing for every skin), and its recipe from gen.py / extend_pack.py (skin material: gold, bronze,
indigo...; overlay: henna, Uli lines, foil...; bangles) is applied to the photo, so a hand on the table looks like the skin in the shop.
The photos stop just under the wrist, so the cuff is carried on down in the same fabric, shaded round like a sleeve end.
FLAT_OUT=<dir> writes there instead (a preview that leaves the game's files alone).
"""
import os
import sys
import zlib
from pathlib import Path
import numpy as np
from scipy import ndimage
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
import extend_pack  # noqa: E402  (also gives gen its pack cuff textiles)
import gen  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
ARMORY = ROOT / "frontend" / "public" / "assets" / "armory"
OUT = Path(os.environ.get("FLAT_OUT", ARMORY))  # set to a scratch folder to preview without touching the game's files
RECIPES = {h["key"]: h for h in gen.HANDS + extend_pack.PACK}
SRC = Path(__file__).resolve().parent / "flat-hands"
CUFF_BOX = (140, 312, 244, 372)  # the cuff band in a skin's 384 px fingers-0 render
OUT_H = 640  # output height (px)
WORK = gen.N  # the skin recipes (gen.py) work on 1024 px images
CANVAS = (800, 1147)  # shared canvas at WORK scale: wrist at the bottom centre


def cut(path: Path):
    """The hand (warm skin) and its grey knit cuff, off the white background and its soft grey shadow."""
    rgb = np.asarray(Image.open(path).convert("RGB")).astype(np.float32)
    mn = rgb.min(axis=2)
    sat = rgb.max(axis=2) - mn
    h, w = mn.shape
    grey = (sat < 22) & (mn > 95) & (mn < 215)
    rows = grey.sum(axis=1) > w * 0.12
    top = h
    for y in range(h - 1, int(h * 0.55), -1):
        if rows[y]:
            top = y
        elif top - y > 12:
            break
    in_cuff = np.arange(h)[:, None] >= top
    skin_a = np.clip((sat - 9) / 12, 0, 1) * np.clip((246 - mn) / 18, 0, 1)
    cuff_a = np.clip((236 - mn) / 14, 0, 1)
    a = np.where(in_cuff, np.maximum(cuff_a * (sat < 30), skin_a), skin_a)
    a = np.asarray(Image.fromarray((a * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(0.8))).astype(np.float32) / 255
    # Solid inside: dark creases and shadowed skin have little colour and would otherwise turn see-through. Keep the hand's own outline
    # (the largest piece), fill it, make everything a few pixels inside it fully opaque, and feather only its edge.
    lab, count = ndimage.label(a > 0.5)
    if count:
        body = lab == (np.argmax(np.bincount(lab.ravel())[1:]) + 1)
        solid = ndimage.binary_fill_holes(body)
        inner = ndimage.binary_erosion(solid, iterations=3)
        near = ndimage.binary_dilation(solid, iterations=2)
        a = np.where(inner, 1.0, np.where(near, a, 0.0)).astype(np.float32)
    col =np.clip((rgb - (1 - a)[..., None] * 255) / np.maximum(a, 1e-3)[..., None], 0, 255)
    cuff = Image.fromarray((grey & in_cuff).astype(np.uint8) * 255).filter(ImageFilter.MedianFilter(9)).filter(ImageFilter.GaussianBlur(1.2))
    cuff = np.minimum(np.asarray(cuff).astype(np.float32) / 255, a)
    # down to the recipes' working size
    size = (WORK, WORK)
    col = np.asarray(Image.fromarray(col.astype(np.uint8)).resize(size, Image.LANCZOS)).astype(np.float32)
    a = np.asarray(Image.fromarray((a * 255).astype(np.uint8)).resize(size, Image.LANCZOS)).astype(np.float32) / 255
    cuff = np.asarray(Image.fromarray((cuff * 255).astype(np.uint8)).resize(size, Image.LANCZOS)).astype(np.float32) / 255
    return col, a, cuff


def textile(skin: str) -> Image.Image:
    return Image.open(ARMORY / skin / "fingers-0.webp").convert("RGB").crop(CUFF_BOX)


def tiled(tex: Image.Image, width: int, size) -> np.ndarray:
    """The textile at about three repeats across `width`, tiled to `size`."""
    s = max(1e-3, width / 3 / tex.width)
    t = tex.resize((max(1, int(tex.width * s)), max(1, int(tex.height * s))), Image.LANCZOS)
    out = Image.new("RGB", size)
    for y in range(0, size[1], t.height):
        for x in range(0, size[0], t.width):
            out.paste(t, (x, y))
    return np.asarray(out).astype(np.float32)


# On a real photo the shop renders' stamped all-over prints (Ankara dots, Adire circles, sparkle specks, embers, glyph rows...) read
# as a skin condition, so the photo hands keep only the hand-drawn styles (henna, uli lines) and wear each material as a tint over
# the real skin, strongest where the skin *is* the material (gold, bronze), lightest where it is a dye (indigo).
PHOTO_OVERLAYS = {"lalle", "uli"}
MATERIAL_MIX = {"gold": 0.85, "bronze": 0.8, "chalk": 0.6, "iron": 0.6, "terracotta": 0.55, "danfo": 0.55, "ebony": 0.6, "indigo": 0.4}


def dress(col, a, cuff, tex, spec=None, n=0):
    """The skin's look on the photo: its recipe's skin material (as a tint) and hand-drawn overlay (gen.py), its cuff textile, its bangles."""
    skin = (a > 0.5) & (cuff < 0.5)
    rows = np.nonzero(cuff.max(axis=1) > 0.5)[0]
    cuff_top = int(rows.min()) if len(rows) else int(WORK * 0.9)
    rng = np.random.default_rng(zlib.crc32(f"{spec['key']}:{n}".encode()) if spec else 0)
    if spec:
        rgb = col / 255
        k = MATERIAL_MIX.get(spec["skin"], 1.0)
        rgb = rgb * (1 - k) + gen.skin_material(spec["skin"], rgb, skin, rng) * k
        if spec.get("overlay") in PHOTO_OVERLAYS:
            rgb = gen.overlay(spec.get("overlay"), rgb, skin, cuff_top, rng)
        col = np.clip(rgb, 0, 1) * 255
    ys, xs = np.nonzero(cuff > 0.5)
    if len(xs):
        lum = col.mean(axis=2)
        shade = np.clip(lum / max(float(np.median(lum[cuff > 0.5])), 1), 0.45, 1.35)[..., None]
        painted = np.clip(tiled(tex, int(xs.max() - xs.min()), (a.shape[1], a.shape[0])) * shade, 0, 255)
        col = col * (1 - cuff[..., None]) + painted * cuff[..., None]
    rgba = np.dstack([col / 255, a])
    if spec and spec.get("bangles"):
        rgba = gen.bangles(spec["bangles"], rgba, skin, cuff_top)
        rgba[..., 3] = a
    img = Image.fromarray((np.clip(rgba, 0, 1) * 255).astype(np.uint8), "RGBA")
    return img.crop(img.getbbox())


def deepen(img: Image.Image, tex: Image.Image, extra=0.17) -> Image.Image:
    """Carry the cuff on below the photo's edge in the same fabric, rounded like a sleeve end."""
    w, h = img.size
    xs = np.nonzero(np.asarray(img.split()[3])[h - 3] > 128)[0]
    if len(xs) == 0:
        return img
    x0, x1 = int(xs.min()), int(xs.max())
    cw, add = x1 - x0, int(h * extra)
    arr = tiled(tex, cw, (cw, add + 6))
    t = np.abs(np.linspace(-1, 1, cw))[None, :, None]
    arr = arr * (1 - 0.55 * t**2.4)
    arr[:6] *= 0.7
    band = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).convert("RGBA")
    m = Image.new("L", band.size, 0)
    ImageDraw.Draw(m).rounded_rectangle((0, -40, cw - 1, add + 5), radius=max(6, cw // 14), fill=255)
    band.putalpha(m)
    out = Image.new("RGBA", (w, h + add), (0, 0, 0, 0))
    out.alpha_composite(img)
    out.alpha_composite(band, (x0, h - 6))
    return out


def place(img: Image.Image) -> Image.Image:
    """On the shared canvas: the cuff's bottom edge centred on the canvas's bottom edge."""
    w, h = img.size
    xs = np.nonzero(np.asarray(img.split()[3])[h - 2] > 128)[0]
    mid = int((xs.min() + xs.max()) / 2) if len(xs) else w // 2
    canvas = Image.new("RGBA", CANVAS, (0, 0, 0, 0))
    canvas.alpha_composite(img, (CANVAS[0] // 2 - mid, CANVAS[1] - h))
    return canvas.resize((int(CANVAS[0] * OUT_H / CANVAS[1]), OUT_H), Image.LANCZOS)


def shadows(cut_poses) -> None:
    """The soft shadow each pose casts on the wood: its outline (cuff included) in black, blurred, on the same canvas."""
    out = ROOT / "frontend" / "public" / "assets" / "hands"
    tex = Image.new("RGB", (8, 8), (128, 128, 128))
    for n, (col, a, cuff) in cut_poses.items():
        hand = place(deepen(dress(col, a, cuff, tex), tex))
        shadow = Image.new("RGBA", hand.size, (0, 0, 0, 0))
        shadow.putalpha(hand.split()[3].filter(ImageFilter.GaussianBlur(12)))
        shadow.save(out / f"flat-shadow-{n}.webp", quality=80, method=6)


# The slap duel's sprites (components/SlapDuel.tsx), seen from above like the table: the defender's two hands pressed together, the
# slapper's hand flat, and the same hand mid-swing (motion blur).
DUEL_POSES = {"guard": "duel-guard.webp", "slap": "duel-slap.webp", "swing": "duel-swing.webp"}


def main(keys: list[str]) -> None:
    duel_only = keys[:1] == ["--duel"]
    keys = [k for k in keys if k != "--duel"]
    cut_poses = {} if duel_only else {n: cut(SRC / f"flat-{n}.webp") for n in range(6)}
    duel_poses = {name: cut(SRC / f) for name, f in DUEL_POSES.items()}
    if OUT == ARMORY and not duel_only:
        shadows(cut_poses)
    if keys == ["--shadows"]:
        return
    skins = keys or sorted(p.name for p in ARMORY.iterdir() if (p / "fingers-0.webp").exists())
    for skin in skins:
        tex = textile(skin)
        recipe = RECIPES.get(skin)
        (OUT / skin).mkdir(parents=True, exist_ok=True)
        for n, (col, a, cuff) in cut_poses.items():
            place(deepen(dress(col, a, cuff, tex, recipe, n), tex)).save(OUT / skin / f"flat-{n}.webp", quality=86, method=6)
        for name, (col, a, cuff) in duel_poses.items():
            im = dress(col, a, cuff, tex, recipe, 5)
            im = im.resize((int(im.width * OUT_H / im.height), OUT_H), Image.LANCZOS)
            im.save(OUT / skin / f"duel-{name}.webp", quality=86, method=6)
        print(skin)


if __name__ == "__main__":
    main(sys.argv[1:])
