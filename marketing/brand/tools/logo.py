"""Builds the 3D AR1 monogram PNGs.

    python3 tools/logo.py            # fonts → layout → 3D render (10240×5120, tiled) → logo/ar1-3d-*.png
    python3 tools/logo.py --no-render  # reuse the last render in .build/ar1-master

The render settings live in tools/ar1-3d.json (lighting, materials, bevel); the geometry in tools/mark.py (tracking).
Every export is a 2:1 transparent canvas with the mark centred at 91% of the width and a soft contact shadow.
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fonts  # noqa: E402
import mark  # noqa: E402

KIT = Path(__file__).resolve().parents[1]
BUILD = KIT / ".build"
OUT = KIT / "logo"
MASTER_W, MASTER_H = 10240, 5120
SIZES = [4096, 2048, 1024, 512]
MARK_SHARE = 0.91


def premul_resize(im: Image.Image, size) -> Image.Image:
    """Resize RGBA without dark fringes (resample in premultiplied space)."""
    return im.convert("RGBa").resize(size, Image.LANCZOS, reducing_gap=3.0).convert("RGBA")


def render() -> None:
    fonts.unpack()
    fonts.typeface()
    mark.main()
    opts = (KIT / "tools/ar1-3d.json").read_text()
    subprocess.run(["node", str(KIT / "tools/render-logo.mjs"), "--w", str(MASTER_W), "--h", str(MASTER_H), "--tile", "2048",
                    "--out", str(BUILD / "ar1-master"), "--opts", opts], check=True, cwd=KIT)


def stitch() -> Image.Image:
    d = BUILD / "ar1-master"
    m = json.loads((d / "tiles.json").read_text())
    im = Image.new("RGBA", (m["W"], m["H"]))
    for t in m["tiles"]:
        im.paste(Image.open(d / t["file"]), (t["x"], t["y"]))
    return im.crop(im.getchannel("A").getbbox())


def shadow(alpha: Image.Image, scale: float) -> Image.Image:
    """A soft drop shadow plus a tighter contact shadow, from the mark's own silhouette."""
    a = np.asarray(alpha, dtype=np.float32) / 255
    out = np.zeros_like(a)
    for blur, dy, k in ((26 * scale, 30 * scale, 0.42), (7 * scale, 9 * scale, 0.30)):
        layer = Image.fromarray((a * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(blur))
        layer = np.asarray(layer, dtype=np.float32) / 255
        shifted = np.zeros_like(layer)
        dyi = int(round(dy))
        shifted[dyi:, :] = layer[: layer.shape[0] - dyi, :]
        out = 1 - (1 - out) * (1 - shifted * k)
    sh = np.zeros((*a.shape, 4), dtype=np.uint8)
    sh[..., 0:3] = (4, 8, 20)
    sh[..., 3] = (out * 255).astype(np.uint8)
    return Image.fromarray(sh, "RGBA")


def compose(markimg: Image.Image, W: int) -> Image.Image:
    H = W // 2
    mw = int(W * MARK_SHARE)
    mh = round(markimg.height * mw / markimg.width)
    m = premul_resize(markimg, (mw, mh))
    canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    x, y = (W - mw) // 2, (H - mh) // 2 - int(H * 0.01)
    full = Image.new("L", (W, H), 0)
    full.paste(m.getchannel("A"), (x, y))
    canvas.alpha_composite(shadow(full, W / 4096))
    canvas.alpha_composite(m, (x, y))
    return canvas


def main() -> None:
    if "--no-render" not in sys.argv:
        render()
    OUT.mkdir(exist_ok=True)
    m = stitch()
    big = compose(m, SIZES[0])
    for W in SIZES:
        im = big if W == SIZES[0] else premul_resize(big, (W, W // 2))
        if W <= 1024:
            im = im.filter(ImageFilter.UnsharpMask(radius=0.8, percent=60, threshold=2))
        im.save(OUT / f"ar1-3d-{W}.png", optimize=True)
        print("logo:", OUT / f"ar1-3d-{W}.png", im.size)
    # the bare mark (no shadow, tight crop) for templates that place it themselves
    tight = premul_resize(m, (3000, round(m.height * 3000 / m.width)))
    tight.save(BUILD / "ar1-mark-tight.png")
    # a lighter copy for print layouts (1600 px is ~360 dpi at the A4 flyer's 112 mm)
    premul_resize(m, (1600, round(m.height * 1600 / m.width))).save(BUILD / "ar1-mark-print.png", optimize=True)


if __name__ == "__main__":
    main()
