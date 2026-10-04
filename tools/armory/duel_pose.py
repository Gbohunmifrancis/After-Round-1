"""Slap Duel guard pose, re-posed from the original clay renders.

The owner's reference: the hand held out sideways like a blade, fingers straight and pressed together pointing
at the slapper, thumb lying along the top, and the BACK of the hand towards the camera. Two hands pressed palm
to palm look exactly the same from the side, with the far hand's thumb peeking above.

Built from `hand-5.png` (open palm) by transposing it (fingers point left, thumb on top), cutting out the
fingers and thumb, rotating each about its base so the fingers lie parallel and touching, and tucking the
thumb behind the hand. The palm creases are removed, knuckle bumps are added and real nails (cut from the
fist render `hand-1.png`) are grafted onto each fingertip, which turns the palm view into the back of the hand.

    HAND_RENDERS=/path/to/renders python3 duel_pose.py      # writes $HAND_RENDERS/hand-guard.png (+ a preview)

Output `hand-guard.png` is stored the same way as the other renders (fingers up, cuff at the bottom) so the
skin recipes in gen.py apply unchanged; gen.py transposes it back for the duel sprites.
"""
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as ndi

RENDERS = os.environ.get("HAND_RENDERS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "renders"))


def arr(im):
    return np.asarray(im).astype(np.float32) / 255


def img(a):
    return Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8), "RGBA")


def alpha(im):
    return arr(im)[..., 3]


class Poser:
    # Landmarks on the transposed hand-5 render (fingers pointing left, thumb at the top), 1920 px space.
    WEB = dict(TI=(870, 700), IM=(660, 905), MR=(667, 1118), RP=(767, 1313))  # webs between digits

    def __init__(self):
        self.src = Image.open(os.path.join(RENDERS, "hand-5.png")).convert("RGBA").transpose(Image.TRANSPOSE)
        self.W, self.H = self.src.size
        self.fist = arr(Image.open(os.path.join(RENDERS, "hand-1.png")).convert("RGBA"))
        P = self.WEB
        self.polys = dict(
            index=[(0, 540), (740, 560), (792, 700), (760, 820), P["IM"], (0, 893)],
            middle=[(0, 893), P["IM"], (730, 1010), P["MR"], (0, 1150)],
            ring=[(0, 1150), P["MR"], (790, 1210), P["RP"], (600, 1385), (500, 1405), (0, 1430)],
            pinky=[(0, 1430), (500, 1405), (600, 1385), P["RP"], (820, 1420), (800, 1750), (0, 1750)],
            thumb=[(560, 60), (1600, 60), (1600, 560), (1330, 660), (1150, 700), P["TI"], (760, 600)],
        )
        # The back of the hand keeps a domed top edge; the thumb tucks behind it.
        self.body_top = [(560, 60), (1600, 60), (1600, 560)] + self._arc((1360, 646), (1060, 600), (800, 735)) + [(760, 600)]

    # ------------------------------------------------------------------ geometry helpers
    @staticmethod
    def _arc(p0, p1, p2, n=24):
        return [((1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0], (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1])
                for t in (i / n for i in range(n + 1))]

    def layer(self, poly, feather=6):
        m = Image.new("L", (self.W, self.H), 0)
        ImageDraw.Draw(m).polygon(poly, fill=255)
        if feather:
            m = m.filter(ImageFilter.GaussianBlur(feather))
        a = arr(self.src)
        a[..., 3] *= arr(m.convert("RGBA"))[..., 0]
        return img(a)

    def place(self, im, pivot, angle_deg=None, src_tip=None, dst_tip=None, shift=(0, 0)):
        """Rotate about pivot (by angle, or so src_tip points at dst_tip), then translate."""
        px, py = pivot
        if angle_deg is None:
            a = math.atan2(dst_tip[1] - py, dst_tip[0] - px) - math.atan2(src_tip[1] - py, src_tip[0] - px)
        else:
            a = math.radians(angle_deg)
        c, s = math.cos(a), math.sin(a)
        ox, oy = px + shift[0], py + shift[1]
        coeffs = (c, s, px - c * ox - s * oy, -s, c, py + s * ox - c * oy)
        return im.transform((self.W, self.H), Image.AFFINE, coeffs, resample=Image.BICUBIC)

    def gaps(self, upper, lower, x0, x1):
        au, al = alpha(upper)[:, x0:x1] > 0.5, alpha(lower)[:, x0:x1] > 0.5
        ys = np.arange(self.H)[:, None]
        ub = np.where(au.any(0), (au * ys).max(0), -1)
        lt = np.where(al.any(0), np.where(al, ys, self.H).min(0), -1)
        ok = (ub >= 0) & (lt >= 0)
        return (lt - ub)[ok]

    def press(self, name, pivot, neighbour, side, x0, x1, angles=None, angle=None, overlap=5):
        """Rotate a finger to lie parallel to its neighbour (least gap variance), then slide it until they touch."""
        base = self.layer(self.polys[name])
        if angle is None:
            best = None
            for a in angles:
                im = self.place(base, pivot, a)
                g = self.gaps(neighbour, im, x0, x1) if side == "below" else self.gaps(im, neighbour, x0, x1)
                if len(g) > 20 and (best is None or g.std() < best[0]):
                    best = (g.std(), a)
            angle = best[1]
        im = self.place(base, pivot, angle)
        g = self.gaps(neighbour, im, x0, x1) if side == "below" else self.gaps(im, neighbour, x0, x1)
        dy = -(g.min() + overlap) if side == "below" else g.min() + overlap
        return self.place(base, pivot, angle, shift=(0, dy))

    # ------------------------------------------------------------------ surface helpers
    @staticmethod
    def masked_blur(rgb, m, s):
        num = np.stack([ndi.gaussian_filter(rgb[..., c] * m, s) for c in range(3)], -1)
        return num / np.maximum(ndi.gaussian_filter(m, s)[..., None], 1e-4)

    def palm_to_back(self, body, region):
        """Drop palm creases (grey closing + mid-frequency removal) but keep the render's shading and skin grain."""
        a = arr(body)
        rgb, m = a[..., :3], region.astype(np.float32)
        closed = np.stack([ndi.grey_closing(rgb[..., c], size=(9, 9)) for c in range(3)], -1)
        new = self.masked_blur(closed, m, 14) + (rgb - self.masked_blur(rgb, m, 1.4)) * 0.85
        w = ndi.gaussian_filter(m, 6)[..., None]
        a[..., :3] = rgb * (1 - w) + new * w
        return img(a)

    def nail(self, scale, angle_deg):
        """The thumbnail from the fist render, isolated with a soft ellipse, pointing left."""
        crop = self.fist[785:925, 845:1005].copy()
        h, w = crop.shape[:2]
        yy, xx = np.mgrid[0:h, 0:w]
        d = ((xx - 77) / 72) ** 2 + ((yy - 58) / 55) ** 2
        rim = crop[..., :3][(d > 0.85) & (d < 1.15) & (crop[..., 3] > 0.9)].mean(0)
        crop[..., 3] *= np.clip((1.18 - d) / 0.35, 0, 1)
        im = img(crop).rotate(180 + angle_deg, resample=Image.BICUBIC, expand=True)
        return im.resize((max(1, int(im.width * scale)), max(1, int(im.height * scale))), Image.LANCZOS), rim

    def add_nail(self, canvas, finger, scale, inset=16):
        fa = alpha(finger) > 0.5
        ys, xs = np.where(fa)
        tip = xs.min()
        col = np.where(fa[:, tip + 70])[0]
        cy, th = (col.min() + col.max()) / 2, col.max() - col.min()
        n, rim = self.nail(scale, 0)
        c = arr(canvas)
        y0, y1 = int(cy - th * 0.3), int(cy + th * 0.3)
        reg = c[y0:y1, tip + 40:tip + 200]
        target = reg[..., :3][reg[..., 3] > 0.9].mean(0)
        na = arr(n)
        na[..., :3] *= np.clip(target / rim, 0.85, 1.12)[None, None, :]
        canvas.alpha_composite(img(na), (int(tip + inset), int(cy - n.height / 2 - 0.02 * th)))

    # ------------------------------------------------------------------ build
    def geometry(self):
        """Re-posed layers (horizontal: fingers left, thumb on top, cuff right), surfaces still as rendered (palm side)."""
        W, H = self.W, self.H
        cut = Image.new("L", (W, H), 0)
        dr = ImageDraw.Draw(cut)
        shifted = lambda poly, dx: [(x - dx if x > 560 else x, y) for x, y in poly]  # keep finger stumps under the cut
        for n in ("index", "middle", "ring"):
            dr.polygon(shifted(self.polys[n], 90), fill=255)
        dr.polygon(self.polys["pinky"], fill=255)
        top = Image.new("L", (W, H), 0)
        ImageDraw.Draw(top).polygon(self.body_top, fill=255)
        cut = Image.fromarray(np.maximum(np.asarray(cut), np.asarray(top.filter(ImageFilter.GaussianBlur(5)))))
        body = arr(self.src)
        body[..., 3] *= 1 - np.asarray(cut).astype(np.float32) / 255

        middle = self.place(self.layer(self.polys["middle"]), (700, 1010), 0)
        index = self.press("index", (765, 800), middle, "above", 120, 560, angle=-3.0)
        ring = self.press("ring", (730, 1215), middle, "below", 160, 560, angles=np.arange(-16, 4, 0.5))
        pinky = self.press("pinky", (800, 1420), ring, "below", 420, 640, angles=np.arange(-30, 0, 0.5))
        thumb = self.place(self.layer(self.polys["thumb"], 4), (1230, 700), src_tip=(820, 270), dst_tip=(612, 562))
        t = arr(thumb)
        t[..., :3] *= (1 - 0.45 * ndi.gaussian_filter((body[..., 3] > 0.5).astype(np.float32), 22))[..., None]  # tucked-in shadow
        thumb = img(t)
        # trim the hypothenar pad left below the pressed-up little finger
        pa = alpha(pinky) > 0.5
        pb = np.where(pa[:, 790])[0].max() if pa[:, 790].any() else 1450
        trim = Image.new("L", (W, H), 255)
        ImageDraw.Draw(trim).polygon([(470, pb + 60), (790, pb - 3), (900, pb - 6), (1040, pb - 16), (1220, pb - 38), (1395, 1330), (1395, H), (470, H)], fill=0)
        keep = np.ones((H, W), np.float32)
        keep[:, :CUFF_X] = ndi.gaussian_filter(np.asarray(trim).astype(np.float32) / 255, 3)[:, :CUFF_X]
        body[..., 3] *= keep
        layers = dict(thumb=thumb, body=img(body), index=index, middle=middle, ring=ring, pinky=pinky)
        return layers, self.describe(layers)

    @staticmethod
    def describe(layers):
        """Measurements the surface pass needs: per finger tip x, centre line, thickness; knuckle and cuff columns."""
        meta = {"cuffX": CUFF_X, "knuckleX": 760, "light": "top-left", "fingers": {}}
        for n in ("index", "middle", "ring", "pinky"):
            a = alpha(layers[n]) > 0.5
            xs = np.where(a.any(0))[0]
            tip = int(xs.min())
            prof = []
            for x in range(tip + 40, 700, 20):
                col = np.where(a[:, x])[0]
                if len(col):
                    prof.append([x, round((col.min() + col.max()) / 2, 1), int(col.max() - col.min())])
            meta["fingers"][n] = {"tipX": tip, "profile": prof}  # [x, centreY, thickness] samples along the finger
        ta = alpha(layers["thumb"]) > 0.5
        meta["thumb"] = {"tipX": int(np.where(ta.any(0))[0].min())}
        return meta

    def surface(self, layers, meta=None):
        """Default surface pass: palm creases removed, knuckle bumps, grafted nails."""
        W, H = self.W, self.H
        body, thumb = layers["body"], layers["thumb"]
        index, middle, ring, pinky = (layers[k] for k in ("index", "middle", "ring", "pinky"))
        region = alpha(body) > 0.5
        region[:, CUFF_X:] = False
        body = self.palm_to_back(body, region)
        b = arr(body)
        yy, xx = np.mgrid[0:H, 0:W]
        for f in (index, middle, ring, pinky):
            col = np.where(alpha(f)[:, 640] > 0.5)[0]
            if not len(col):
                continue
            cy, th = (col.min() + col.max()) / 2, col.max() - col.min()
            hi = np.exp(-(((xx - 760) / 55.0) ** 2 + ((yy - cy + th * 0.12) / (th * 0.32)) ** 2))
            lo = np.exp(-(((xx - 770) / 70.0) ** 2 + ((yy - cy - th * 0.38) / (th * 0.22)) ** 2))
            b[..., :3] = np.clip(b[..., :3] * (1 + 0.16 * hi[..., None]) - 0.035 * lo[..., None], 0, 1)
        body = img(b)

        canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        canvas.alpha_composite(thumb)
        canvas.alpha_composite(body)
        for f in (pinky, ring, middle, index):
            canvas.alpha_composite(f)
        for f, sc in ((pinky, 0.86), (ring, 0.98), (middle, 1.0), (index, 0.96)):
            self.add_nail(canvas, f, sc)
        self.add_thumbnail(canvas, thumb, (alpha(body) > 0.5) | (alpha(index) > 0.5))
        return canvas  # horizontal: fingers left, thumb on top, cuff on the right

    def add_thumbnail(self, canvas, thumb, covered):
        """Nail on the thumb tip, only where the thumb is not covered by the hand in front."""
        W, H = self.W, self.H
        ta = alpha(thumb) > 0.5
        ys, xs = np.where(ta)
        tx = xs.min()
        col = np.where(ta[:, tx + 60])[0]
        n, rim = self.nail(0.8, -14)
        na = arr(n)
        ref = arr(canvas)[col.min() + 20:col.max() - 20, tx + 60:tx + 160, :3].reshape(-1, 3).mean(0)
        na[..., :3] *= np.clip(ref / rim, 0.85, 1.1)[None, None, :]
        full = np.zeros((H, W, 4), np.float32)
        px, py = tx + 12, col.min() - 4
        full[py:py + na.shape[0], px:px + na.shape[1]] = na[:H - py, :W - px]
        full[..., 3] *= ta & ~covered
        canvas.alpha_composite(img(full))

    def build(self, surface=None):
        layers, meta = self.geometry()
        return (surface or self.surface)(layers, meta)


CUFF_X = 1385  # first column of the Ankara cuff in the horizontal layout
LAYER_NAMES = ("thumb", "body", "index", "middle", "ring", "pinky")


def save_layers(layers, meta, d):
    os.makedirs(d, exist_ok=True)
    for k in LAYER_NAMES:
        layers[k].save(os.path.join(d, f"{k}.png"))
    import json
    json.dump(meta, open(os.path.join(d, "meta.json"), "w"), indent=1)


def load_layers(d):
    import json
    return {k: Image.open(os.path.join(d, f"{k}.png")).convert("RGBA") for k in LAYER_NAMES}, json.load(open(os.path.join(d, "meta.json")))


def pair(one, dx=-10, dy=-52, dark=0.6):
    """Two hands pressed palm to palm, seen from the side: the far hand sits behind, its thumb peeking above."""
    W, H = one.size
    far = arr(one)
    far[..., :3] *= dark
    canvas = Image.new("RGBA", (W + abs(dx), H + abs(dy)), (0, 0, 0, 0))
    canvas.alpha_composite(img(far), (0, 0))
    sh = one.getchannel("A").filter(ImageFilter.GaussianBlur(14)).point(lambda v: int(v * 0.55))
    shadow = Image.new("RGBA", one.size, (10, 6, 20, 0))
    shadow.putalpha(sh)
    canvas.alpha_composite(shadow, (abs(dx) - 6, abs(dy) - 10))
    canvas.alpha_composite(one, (abs(dx), abs(dy)))
    return canvas


def previews(one, out_dir, tag=""):
    """Full-res PNG, a game-scale sheet (one hand + pair, ~330 px tall) and a 1:2 zoom, on the app's navy."""
    os.makedirs(out_dir, exist_ok=True)
    a = one.getchannel("A").point(lambda v: 255 if v > 12 else 0).getbbox()
    crop = one.crop((a[0] - 30, a[1] - 70, a[2] + 10, a[3] + 20))
    crop.save(os.path.join(out_dir, f"one{tag}.png"))
    p = pair(crop, dx=-14, dy=-24, dark=0.58)
    sheet = Image.new("RGBA", (crop.width + p.width + 60, max(crop.height, p.height) + 40), (17, 22, 46, 255))
    sheet.alpha_composite(crop, (10, 30))
    sheet.alpha_composite(p, (crop.width + 40, 10))
    k = 330 / crop.height
    sheet.convert("RGB").resize((int(sheet.width * k), int(sheet.height * k)), Image.LANCZOS).save(os.path.join(out_dir, f"game{tag}.jpg"), quality=92)
    z = Image.new("RGBA", crop.size, (17, 22, 46, 255))
    z.alpha_composite(crop)
    z.convert("RGB").resize((crop.width // 2, crop.height // 2), Image.LANCZOS).save(os.path.join(out_dir, f"zoom{tag}.jpg"), quality=92)


if __name__ == "__main__":
    import argparse
    import importlib
    import sys

    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--layers", action="store_true", help="only compute the re-posed layers into the cache")
    ap.add_argument("--surface", help="python module (on sys.path or in this folder) with surface(layers, meta, poser) -> Image")
    ap.add_argument("--out", default=".", help="where previews go")
    ap.add_argument("--no-write", action="store_true", help="do not write hand-guard.png (previews only)")
    o = ap.parse_args()
    cache = os.path.join(RENDERS, "guard-layers")
    poser = Poser()
    if o.layers or not os.path.exists(os.path.join(cache, "meta.json")):
        layers, meta = poser.geometry()
        save_layers(layers, meta, cache)
        print("cached layers in", cache)
        if o.layers:
            sys.exit(0)
    layers, meta = load_layers(cache)
    if o.surface:
        sys.path.insert(0, os.getcwd())
        one = importlib.import_module(o.surface).surface(layers, meta, poser)
    else:
        one = poser.surface(layers, meta)
    previews(one, o.out)
    if not o.no_write:
        one.transpose(Image.TRANSPOSE).save(os.path.join(RENDERS, "hand-guard.png"))
        print("wrote", os.path.join(RENDERS, "hand-guard.png"))
