"""Slap Duel guard pose, re-posed from the original clay renders and resurfaced as the BACK of the hand.

The owner's reference: the hand held out sideways like a blade, fingers straight and pressed together pointing
at the slapper, thumb lying along the top, and the BACK of the hand towards the camera. Two hands pressed palm
to palm look exactly the same from the side, with the far hand's thumb peeking above.

Geometry (`Poser.geometry()`, cached in $HAND_RENDERS/guard-layers): `hand-5.png` (open palm) is transposed
(fingers point left, thumb on top), the fingers and thumb are cut out and rotated about their bases so they lie
parallel, then each finger is sheared about its root so it lies along and touches its neighbour (the owner's
blade, CFG["press"]). The thumb tucks behind the hand, and the back of the hand gets one smooth top edge that runs
tangentially into the index finger. The layers still carry the palm-side surface of the render.

Surface (`Poser.surface()`, the dorsal pass): the palm shading is thrown away and the back of the hand is relit
from the layer silhouettes, in the same clay material:
  1. a height field: rounded finger cylinders, a flatter, gently domed back of the hand (no thenar mound), the
     MCP knuckle row with valleys between the finger bases, extensor tendons fanning from the wrist to each
     knuckle, oval knuckle patches of broken curved wrinkles over the PIP joints (smaller ones over the DIP
     joints) where the palm creases were, and long nail plates with cuticles sunk in their folds;
  2. shaded with a clay BRDF (wrap diffuse, broad satin specular, a little rim, cavity occlusion) under the
     renders' own lighting, fitted on their finger cylinders;
  3. coloured through a luminance -> RGB ramp taken from the render's own skin, darker and richer for the dorsal
     skin, with darker knuckle skin; nails take the fist render's nail colour, capped below the skin highlights
     so they never become the brightest spots on the metal skins;
  4. the render's own fine pore grain (palm creases cut out) goes back on top, the render's wrist shading is
     kept next to the cuff, and the cuff textile is copied untouched.
Every skin pixel stays inside gen.py's skin HSV window (seg.masks: hue 4-38, saturation 0.18-0.78, value
0.08-0.82), so the armory recipes still separate skin and cuff; all relief is carried by luminance so it
survives the metal ramps (owambe-gold, benin-bronze, sukur-iron). The main settings are in CFG.

    HAND_RENDERS=/path/to/renders python3 duel_pose.py      # writes $HAND_RENDERS/hand-guard.png (+ previews)

Output `hand-guard.png` is stored the same way as the other renders (fingers up, cuff at the bottom) so the
skin recipes in gen.py apply unchanged; gen.py transposes it back for the duel sprites.
"""
import json
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as ndi

RENDERS = os.environ.get("HAND_RENDERS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "renders"))

CFG = dict(
    press=True,          # geometry: lay each finger along its neighbour (the owner's blade); False keeps the fan
    overlap=5,           # ... overlapping it by this many px
    albedo=0.90,         # dorsal skin albedo relative to the palm render (lower = darker back of the hand)
    falloff=0.15,        # how much the light falls off from the fingertips to the wrist
    relief=1.0,          # gain on the sculpted detail (knuckles, wrinkles, tendons)
    tendon=7.5,          # extensor tendon ridge height (px)
    knuckle_dark=1.0,    # gain on the darker knuckle skin (MCP row, PIP and DIP patches)
    nail_len=1.75,       # nail length in finger radii (kept clear of the end joint)
    grain=1.0,           # gain on the render's own pore grain
    seed=20261004,
)

CUFF_X = 1385  # first column of the Ankara cuff in the horizontal layout
KNUCKLE_X = 760  # the MCP knuckle row of the middle finger, horizontal layout
GEOMETRY_VERSION = 2  # bump when geometry() changes, so cached layers are rebuilt
LAYER_NAMES = ("thumb", "body", "index", "middle", "ring", "pinky")
FINGERS = ("index", "middle", "ring", "pinky")  # top to bottom; the index is in front
LUMA = np.array([0.299, 0.587, 0.114], np.float32)


# ---------------------------------------------------------------------------------------------- small helpers
def arr(im):
    return np.asarray(im).astype(np.float32) / 255


def img(a):
    return Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA")


def alpha(im):
    return arr(im)[..., 3]


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def smax(a, b, k):
    """Smooth maximum (blend width k)."""
    return np.maximum(a, b) + k * np.log1p(np.exp(-np.abs(a - b) / k))


def prof(t, p=2.0):
    """Rounded cross-section: 0 at the edge, 1 from depth 1 inward (circle for p=2)."""
    t = np.clip(t, 0, 1)
    return (1 - (1 - t) ** p) ** (1 / p)


def blur(a, s, mode="reflect"):
    """Gaussian blur; wide kernels run on a down-sampled copy (same result to the eye, far cheaper)."""
    if s < 12:
        return ndi.gaussian_filter(a, s, mode=mode)
    k = int(s // 6)
    Hh, Ww = a.shape
    small = np.asarray(Image.fromarray(a.astype(np.float32), "F").resize(((Ww + k - 1) // k, (Hh + k - 1) // k), Image.BOX))
    small = ndi.gaussian_filter(small, s / k, mode=mode)
    return np.asarray(Image.fromarray(small, "F").resize((Ww, Hh), Image.BILINEAR))


def hsv_of(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mx, mn = rgb.max(-1), rgb.min(-1)
    d = mx - mn + 1e-6
    h = np.where(mx == r, ((g - b) / d) % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) * 60
    return h, d / (mx + 1e-6), mx


def bbox(m, pad, shape=None):
    """(y0, y1, x0, x1) of a mask's True pixels, padded and clipped."""
    Hh, Ww = shape or m.shape
    ys, xs = np.where(m)
    return max(0, ys.min() - pad), min(Hh, ys.max() + pad + 1), max(0, xs.min() - pad), min(Ww, xs.max() + pad + 1)


def masked_blur(x, m, s):
    """Gaussian blur of x (H, W, C) using only the pixels inside m."""
    mf = m.astype(np.float32)
    den = np.maximum(ndi.gaussian_filter(mf, s), 1e-4)
    return np.stack([ndi.gaussian_filter(x[..., c] * mf, s) for c in range(x.shape[-1])], -1) / den[..., None]


def fill_out(rgb, m):
    """Replace pixels outside m by their nearest inside pixel (so filters near the silhouette see skin)."""
    idx = ndi.distance_transform_edt(~m, return_distances=False, return_indices=True)
    return rgb[idx[0], idx[1]]


# ---------------------------------------------------------------------------------------------- finger pressing
def extents(a):
    """Top and bottom row of a mask per column, and which columns have any pixel."""
    has = a.any(0)
    top = np.where(has, a.argmax(0), -1)
    bot = np.where(has, a.shape[0] - 1 - a[::-1].argmax(0), -1)
    return top, bot, has


def shear(rgba, dy):
    """out(x, y) = in(x, y - dy[x]): a per-column vertical shift (premultiplied, bicubic)."""
    H = rgba.shape[0]
    cols = np.where(np.abs(dy) > 0.01)[0]
    if not len(cols):
        return rgba
    x0, x1 = cols.min(), cols.max() + 1
    rows = np.where(rgba[:, x0:x1, 3].any(1))[0]
    if not len(rows):
        return rgba
    m = int(np.ceil(np.abs(dy).max())) + 6
    y0, y1 = max(0, rows.min() - m), min(H, rows.max() + m + 1)
    pm = rgba[:, x0:x1].copy()
    pm[..., :3] *= pm[..., 3:4]
    yy, xx = np.mgrid[y0:y1, 0:x1 - x0].astype(np.float32)
    sy = yy - dy[x0:x1][None, :]
    out = np.stack([ndi.map_coordinates(pm[..., c], [sy, xx], order=3, mode="constant") for c in range(4)], -1)
    out[..., 3] = np.clip(out[..., 3], 0, 1)
    out[..., :3] = np.clip(out[..., :3] / np.maximum(out[..., 3:4], 1e-4), 0, 1)
    res = rgba.copy()
    res[:, x0:x1, 3] = 0
    res[y0:y1, x0:x1] = out
    return res


def lie_along(moving, ref, above, overlap, x_max):
    """Shear finger `moving` (RGBA float) so it lies along `ref` and overlaps it by `overlap` px, from its tip back
    to where the two already meet; the root is not moved. `above`: moving lies above ref."""
    am, ar = moving[..., 3] > 0.5, ref[..., 3] > 0.5
    tm, bm, hm = extents(am)
    tr, br, hr = extents(ar)
    gap = (tr - bm) if above else (tm - br)
    xs = np.arange(am.shape[1])
    if not (hm.any() and hr.any()):
        return moving
    tip = max(xs[hm].min(), xs[hr].min())
    sel = hm & hr & (xs > tip + 70) & (xs < x_max)
    if sel.sum() < 30:
        return moving
    k, c = np.polyfit(xs[sel], gap[sel], 1)
    if k > -0.01:  # the gap does not close towards the root: nothing to lay along
        return moving
    touch = -overlap
    xp = (touch - c) / k  # where the two already meet
    z = (c + k * xs) - touch
    w = 30.0
    z = 0.5 * (z + np.sqrt(z * z + w * w)) - 0.5 * w  # soft max(z, 0)
    z[xs > xp + 120] = 0
    return shear(moving, z if above else -z)


# ---------------------------------------------------------------------------------------------- the poser
class Poser:
    # Landmarks on the transposed hand-5 render (fingers pointing left, thumb at the top), 1920 px space.
    WEB = dict(TI=(870, 700), IM=(660, 905), MR=(667, 1118), RP=(767, 1313))  # webs between digits
    WRIST_TOP = ((1360, 646), (1060, 600))  # the back of the hand's top edge at the cuff, and its tangent point

    def __init__(self):
        self.src = Image.open(os.path.join(RENDERS, "hand-5.png")).convert("RGBA").transpose(Image.TRANSPOSE)
        self.W, self.H = self.src.size
        P = self.WEB
        self.polys = dict(
            index=[(0, 540), (740, 560), (792, 700), (760, 820), P["IM"], (0, 893)],
            middle=[(0, 893), P["IM"], (730, 1010), P["MR"], (0, 1150)],
            ring=[(0, 1150), P["MR"], (790, 1210), P["RP"], (600, 1385), (500, 1405), (0, 1430)],
            pinky=[(0, 1430), (500, 1405), (600, 1385), P["RP"], (820, 1420), (800, 1750), (0, 1750)],
            thumb=[(560, 60), (1600, 60), (1600, 560), (1330, 660), (1150, 700), P["TI"], (760, 600)],
        )

    # ------------------------------------------------------------------ geometry helpers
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

    def top_edge(self, index):
        """The back of the hand's top edge from the index finger to the wrist: a cubic that leaves the index
        finger's top edge tangentially and meets the wrist's top edge with its tangent. Returns (xs, ys)."""
        ia = alpha(index) > 0.5
        top, _, has = extents(ia)
        x0 = KNUCKLE_X - 120
        cols = np.arange(x0 - 60, x0 + 1)
        cols = cols[has[cols]]
        k0, b0 = np.polyfit(cols, top[cols], 1)
        y0 = k0 * x0 + b0
        (x3, y3), (xc, yc) = self.WRIST_TOP
        k3 = (y3 - yc) / (x3 - xc)
        xs = np.arange(x0, x3 + 1, dtype=np.float64)
        s = (xs - x0) / (x3 - x0)
        h00, h10, h01, h11 = 2 * s ** 3 - 3 * s ** 2 + 1, s ** 3 - 2 * s ** 2 + s, -2 * s ** 3 + 3 * s ** 2, s ** 3 - s ** 2
        ys = h00 * y0 + h10 * (x3 - x0) * k0 + h01 * y3 + h11 * (x3 - x0) * k3
        return xs, ys

    # ------------------------------------------------------------------ build
    def geometry(self):
        """Re-posed layers (horizontal: fingers left, thumb on top, cuff right), surfaces still as rendered (palm side)."""
        W, H = self.W, self.H
        middle = self.place(self.layer(self.polys["middle"]), (700, 1010), 0)
        index = self.press("index", (765, 800), middle, "above", 120, 560, angle=-3.0)
        ring = self.press("ring", (730, 1215), middle, "below", 160, 560, angles=np.arange(-16, 4, 0.5))
        pinky = self.press("pinky", (800, 1420), ring, "below", 420, 640, angles=np.arange(-30, 0, 0.5))
        if CFG["press"]:
            # the owner's blade: each finger lies along its neighbour from the tip back to where they meet
            m, ov, xm = arr(middle), CFG["overlap"], KNUCKLE_X - 200
            i_ = lie_along(arr(index), m, True, ov, xm)
            r_ = lie_along(arr(ring), m, False, ov, xm)
            p_ = lie_along(arr(pinky), r_, False, ov, xm)
            index, ring, pinky = img(i_), img(r_), img(p_)

        # the back of the hand: the render without its fingers, under one smooth top edge (the thumb shows above it)
        cut = Image.new("L", (W, H), 0)
        dr = ImageDraw.Draw(cut)
        shifted = lambda poly, dx: [(x - dx if x > 560 else x, y) for x, y in poly]  # keep finger stumps under the cut
        for n in ("index", "middle", "ring"):
            dr.polygon(shifted(self.polys[n], 90), fill=255)
        dr.polygon(self.polys["pinky"], fill=255)
        ex, ey = self.top_edge(index)
        top = Image.new("L", (W, H), 0)
        ImageDraw.Draw(top).polygon([(ex[0] - 40, 600), (560, 60), (1600, 60), (1600, 560), (ex[-1], ey[-1]), (ex[0], ey[0])], fill=255)
        top = np.asarray(top.filter(ImageFilter.GaussianBlur(1.5))).astype(np.float32) / 255
        xa, xb = int(ex[0]), int(ex[-1]) + 1
        top[:, xa:xb] = smoothstep(-1.2, 1.2, ey[None, :] - np.arange(H, dtype=np.float32)[:, None])  # exact, anti-aliased
        body = arr(self.src)
        body[..., 3] *= (1 - np.asarray(cut).astype(np.float32) / 255) * (1 - top)
        # under the new edge, close what is left of the web between the old thumb and the index finger: every
        # background pocket enclosed by the edge, the back of the hand and the index finger (colour from nearest skin)
        solid = (body[..., 3] > 0.5) | (alpha(index) > 0.5)
        under = np.zeros((H, W), bool)
        under[:, xa:xb] = np.arange(H)[:, None] > ey[None, :] - 4
        hole = ndi.binary_fill_holes(solid | (top > 0.5)) & ~solid & (top <= 0.5) & under
        if hole.any():
            hole = ndi.binary_dilation(hole, iterations=2) & (body[..., 3] < 0.99) & under  # (and their soft rims)
            y0, y1, x0, x1 = bbox(hole | (body[..., 3] > 0.5), 4)
            src = body[y0:y1, x0:x1, 3] > 0.9
            body[y0:y1, x0:x1, :3] = np.where(hole[y0:y1, x0:x1, None], fill_out(body[y0:y1, x0:x1, :3], src), body[y0:y1, x0:x1, :3])
            body[..., 3] = np.maximum(body[..., 3], hole * (1 - top))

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
        meta = {"version": GEOMETRY_VERSION, "cuffX": CUFF_X, "knuckleX": KNUCKLE_X, "light": "top-left", "fingers": {}}
        for n in FINGERS:
            a = alpha(layers[n]) > 0.5
            xs = np.where(a.any(0))[0]
            tip = int(xs.min())
            prof_ = []
            for x in range(tip + 40, KNUCKLE_X - 60, 20):
                col = np.where(a[:, x])[0]
                if len(col):
                    prof_.append([x, round((col.min() + col.max()) / 2, 1), int(col.max() - col.min())])
            meta["fingers"][n] = {"tipX": tip, "profile": prof_}  # [x, centreY, thickness] samples along the finger
        ta = alpha(layers["thumb"]) > 0.5
        meta["thumb"] = {"tipX": int(np.where(ta.any(0))[0].min())}
        return meta

    def surface(self, layers, meta=None):
        """The dorsal pass: the back of the hand relit from the layer silhouettes (see the module docstring)."""
        return dorsal(layers, meta or self.describe(layers), self.src)

    def build(self, surface=None):
        layers, meta = self.geometry()
        return (surface or self.surface)(layers, meta)


# ---------------------------------------------------------------------------------------------- dorsal pass: material
# Lighting fitted on the render's own finger cylinders (horizontal layout): key from the fingertip side, slightly
# from below, ~46 deg up; brightness falls off towards the wrist like the render's light (CFG["falloff"]).
LIGHT = dict(az=-197.0, el=46.0, wrap=0.3, kd=0.383, ka=0.046, ks=0.173, sp=9.0, ks2=0.07, sp2=40.0, kr=0.02)
PLATE_R = 110.0   # rounding of the sides of the back of the hand (px)
DOME = 90.0       # smooth doming of the back of the hand towards its middle (px)
WEB = 70.0        # depth of the valleys between the finger bases (px)
DROP = 40.0       # how far the back of the hand dips from the knuckles to the webs (px)
RISE = 40.0       # fingers rise this much from mid-finger to the knuckle (px)
LINE_W = 4.0      # knuckle wrinkle groove half-width (px)
NAIL_ALB = 1.30   # nail plate albedo relative to the dorsal skin
NAIL_RGB = np.array([181, 120, 94], np.float32) / 255   # the clay thumbnail of the fist render (pink-beige)
FREE_RGB = np.array([238, 196, 158], np.float32) / 255  # the nail's paler free edge
L_FLOOR = 0.058   # darkest skin luminance (HSV value ~0.09, inside seg.masks' window)


def fine_edt(soft, up=4, pad=8):
    """Distance to the 0.5 contour of a soft mask, computed on an up-sampled grid so pixel staircases on
    slanted edges do not ripple the shading."""
    Hh, Ww = soft.shape
    ys, xs = np.where(soft > 0.02)
    if not len(ys):
        return np.zeros((Hh, Ww), np.float32)
    y0, y1 = max(0, ys.min() - pad), min(Hh, ys.max() + pad + 1)
    x0, x1 = max(0, xs.min() - pad), min(Ww, xs.max() + pad + 1)
    crop = Image.fromarray(soft[y0:y1, x0:x1].astype(np.float32), "F")
    big = np.asarray(crop.resize(((x1 - x0) * up, (y1 - y0) * up), Image.BILINEAR)) > 0.5
    d = ndi.distance_transform_edt(big).astype(np.float32) / up
    out = np.zeros((Hh, Ww), np.float32)
    out[y0:y1, x0:x1] = d.reshape(y1 - y0, up, x1 - x0, up).mean((1, 3))
    return out


def skin_ramp(src):
    """Luminance -> RGB table from the render's own skin (shadows deep and saturated, highlights paler)."""
    a = arr(src)
    rgb = a[..., :3]
    h, s, v = hsv_of(rgb)
    sk = (a[..., 3] > 0.99) & (h >= 6) & (h <= 30) & (s >= 0.25) & (s <= 0.75) & (v >= 0.1) & (v <= 0.82)
    L = rgb @ LUMA
    Ls, cs = L[sk], rgb[sk]
    bins = np.linspace(0.0, 1.0, 201)
    idx = np.clip(np.digitize(Ls, bins) - 1, 0, 199)
    cnt = np.bincount(idx, minlength=200).astype(np.float32)
    tab = np.stack([np.bincount(idx, cs[:, c], minlength=200) for c in range(3)], -1)
    ok = cnt > 30
    centres = (bins[:-1] + bins[1:]) / 2
    xs, ys = centres[ok], tab[ok] / cnt[ok][:, None]
    ys = np.stack([ndi.gaussian_filter1d(ys[:, c], 2, mode="nearest") for c in range(3)], -1)
    return xs, ys


def apply_ramp(Lv, ramp):
    """Colour for shaded luminance. A soft floor keeps the deepest crevices inside the skin HSV range that
    seg.masks() uses (value >= 0.08), so the cuff/skin split of the armory recipes is unaffected."""
    Lv = smax(Lv, L_FLOOR, 0.008)
    xs, ys = ramp
    lo = xs[0]
    out = np.stack([np.interp(Lv, xs, ys[:, c]) for c in range(3)], -1)
    below = Lv < lo  # darker than any render pixel: scale the darkest colour down
    out[below] = ys[0] * (Lv[below] / lo)[:, None]
    return out


def clamp_skin(rgb):
    """Safety net on the final skin colours: inside seg.masks' skin window (hue 4-38, saturation 0.18-0.78,
    value 0.08-0.82) with a margin, highlights rolled off with a soft knee instead of a hard clip."""
    h, s, v = hsv_of(rgb)
    h2 = np.where(h > 180, 7.0, np.clip(h, 7.0, 34.0))
    s2 = np.clip(s, 0.22, 0.74)
    knee = 0.70
    v2 = np.where(v > knee, knee + (0.80 - knee) * np.tanh((v - knee) / (0.80 - knee)), v)
    v2 = np.maximum(v2, 0.10)
    hh = h2 / 60.0  # hue 0-60: red is the max channel, blue the min, green in between
    C = v2 * s2
    X = C * (1 - np.abs(hh % 2 - 1))
    m0 = v2 - C
    return np.stack([v2, X + m0, m0], -1)


def cuff_mask(body, cuff_x, xx):
    """Textile = not strictly skin, right of the cuff column; its left edge is a smooth curve (the cuff rim).
    Returns (mask, edge column per row)."""
    Hh, Ww = body.shape[:2]
    cand = np.zeros((Hh, Ww), bool)
    h, s, v = hsv_of(body[:, cuff_x:, :3])
    strict = (h >= 7) & (h <= 30) & (s >= 0.38) & (s <= 0.86) & (v >= 0.1) & (v <= 0.62)
    cand[:, cuff_x:] = (body[:, cuff_x:, 3] > 0.5) & ~strict
    cand = ndi.binary_closing(ndi.binary_opening(cand, iterations=2), iterations=3)
    has = cand.any(1)
    first = np.where(has, cand.argmax(1), Ww).astype(np.float32)
    rows = np.where(has & (first < cuff_x + 160))[0]
    if len(rows) < 8:  # no textile found near the cuff column: fall back to the column itself
        edge = np.full(Hh, float(cuff_x), np.float32)
    else:
        ys = np.arange(Hh, dtype=np.float32)
        fm = ndi.median_filter(first[rows], 15)
        edge = np.polyval(np.polyfit(rows, fm, 2), ys)
        edge[rows] = np.minimum(edge[rows], fm + 2)
        edge = np.maximum(edge, cuff_x)
    return (xx >= edge[:, None] - 1) & (body[..., 3] > 0.02), edge


def render_grain(rgb, m, avoid, rng, below=None):
    """The render's own fine pore grain as relative luminance. Palm-side marks are cut out and refilled from skin
    a little way off (random offsets, not tiled): the flexion creases across the fingers, the palm lines, the
    fingertip whorls (`avoid`) and the edges between the layers; pixels the render never had (m False) too."""
    L = rgb @ LUMA
    mf = m.astype(np.float32)
    lo = ndi.gaussian_filter(L * mf, 1.5) / np.maximum(ndi.gaussian_filter(mf, 1.5), 1e-3)
    g = np.where(m, L / np.maximum(lo, 1e-3) - 1, 0)
    Lb = ndi.gaussian_filter(L, 1.2)
    across = np.maximum(ndi.grey_closing(Lb, size=(1, 21)) - Lb, Lb - ndi.grey_opening(Lb, size=(1, 21)))  # creases
    along = np.maximum(ndi.grey_closing(Lb, size=(21, 1)) - Lb, Lb - ndi.grey_opening(Lb, size=(21, 1)))  # finger edges
    Lb2 = ndi.gaussian_filter(L, 2)
    lines = ndi.grey_closing(Lb2, size=(15, 15)) - Lb2  # palm lines, any direction
    score = np.maximum.reduce([ndi.gaussian_filter(across, (7, 1)), ndi.gaussian_filter(along, (1, 7)), ndi.gaussian_filter(lines, 2)])
    bad = np.clip(ndi.gaussian_filter(ndi.maximum_filter((score > 0.012).astype(np.float32), 7), 2) * 1.5, 0, 1)
    bad = np.maximum.reduce([bad, avoid.astype(np.float32), 1 - ndi.gaussian_filter(ndi.binary_erosion(m, iterations=3).astype(np.float32), 1.5)])
    # candidates: along the fingers towards the root (for the fingertips), and short random hops
    cands = [(int(rng.integers(-25, 26)), -int(rng.integers(110, 190))) for _ in range(4)]
    cands += [tuple(int(v) for v in rng.integers(24, 72, 2) * rng.choice([-1, 1], 2)) for _ in range(8)]
    cands += [(-int(rng.integers(150, 260)), int(rng.integers(-60, 61))) for _ in range(4)]  # from further down
    best_g, best_c = np.zeros_like(g), np.ones_like(bad)
    for i, sh in enumerate(cands):
        g2, c2 = np.roll(g, sh, axis=(0, 1)), np.roll(bad, sh, axis=(0, 1))
        if below is not None and i < len(cands) - 4:
            c2 = np.maximum(c2, below)  # these pixels only take grain from further down
        better = c2 < best_c - 0.05
        best_g = np.where(better, g2, best_g)
        best_c = np.where(better, c2, best_c)
    out = g * (1 - bad) + best_g * bad * (1 - best_c)
    return np.clip(out, -0.25, 0.25)


# ---------------------------------------------------------------------------------------------- dorsal pass: shapes
class Frame:
    """Local frame of a digit inside a window: u along its axis from the tip, w across it (down positive), radius R."""

    def __init__(self, tip, direction, R):
        d = np.asarray(direction, np.float64)
        self.d = d / np.linalg.norm(d)
        self.T = np.asarray(tip, np.float64)
        self.R = R

    def at(self, u):
        """Absolute point on the axis."""
        return self.T + self.d * u

    def uw(self, yy, xx):
        u = (xx - self.T[0]) * self.d[0] + (yy - self.T[1]) * self.d[1]
        w = -(xx - self.T[0]) * self.d[1] + (yy - self.T[1]) * self.d[0]
        return u.astype(np.float32), w.astype(np.float32)


class Finger(Frame):
    """Axis, radius, knuckle and joints of one re-posed finger (absolute coordinates; arrays in the window)."""

    def __init__(self, name, a, info, mcp, y_off):
        self.name = name
        self.alpha = a[..., 3]
        self.mask = self.alpha > 0.5
        pr = np.array(info["profile"], np.float32)
        self.profile = pr
        self.tip_x = float(info["tipX"])
        shaft = pr[pr[:, 0] > self.tip_x + 90]
        if len(shaft) < 3:
            shaft = pr
        k, b = np.polyfit(shaft[:, 0], shaft[:, 1], 1)
        self.slope, self.icpt = k, b
        self.cos = 1 / np.sqrt(1 + k * k)
        self.mcp = mcp
        super().__init__((self.tip_x, k * self.tip_x + b), (1.0, k), float(np.median(shaft[:, 2])) / 2 * self.cos)
        self.dip, self.pip = self.joints(a[..., :3] @ LUMA, pr, y_off)

    def cy(self, x):
        return self.slope * x + self.icpt

    def joints(self, lum, pr, y_off):
        """Palm flexion creases mark the joints; the back-of-hand knuckle wrinkles sit over the same joints."""
        xs = np.arange(int(self.tip_x) + 30, min(int(pr[-1, 0]), lum.shape[1] - 1))
        ys = np.arange(lum.shape[0], dtype=np.float32)[:, None] + y_off
        band = (np.abs(ys - self.cy(xs)[None, :]) < self.R * 0.5) & self.mask[:, xs]  # the finger's middle band
        n = band.sum(0)
        vals = np.where(n > 0, (lum[:, xs] * band).sum(0) / np.maximum(n, 1), np.nan)
        ok = ~np.isnan(vals)
        u = (xs - self.tip_x) / (self.mcp - self.tip_x)
        if ok.sum() > 10:
            vals = np.interp(xs, xs[ok], vals[ok])
            hp = vals - ndi.gaussian_filter1d(vals, 25)
        else:
            hp = np.zeros(len(xs))

        def pick(lo, hi, frac):
            sel = (u > lo) & (u < hi)
            if sel.sum() > 5 and hp[sel].min() < -0.03:
                return float(xs[sel][np.argmin(hp[sel])])
            return self.tip_x + frac * (self.mcp - self.tip_x)

        dip = pick(0.18, 0.42, 0.30)
        pip = pick(0.45, 0.72, 0.58)
        return (dip - self.tip_x) / self.cos, (pip - self.tip_x) / self.cos  # as u (along the axis)


def thumb_frame(mask, y_off):
    """The thumb's distal part: tip = leftmost point, axis from the principal direction of its first 320 px."""
    ys, xs = np.where(mask)
    ys = ys + y_off
    tip_x = xs.min()
    sel = xs < tip_x + 320
    px, py = xs[sel].astype(np.float64), ys[sel].astype(np.float64)
    cx, cy = px.mean(), py.mean()
    ev, evec = np.linalg.eigh(np.cov(np.stack([px - cx, py - cy])))
    d = evec[:, np.argmax(ev)]
    if d[0] < 0:
        d = -d
    tip = np.array([tip_x, cy + (tip_x - cx) * d[1] / d[0]])  # on the axis line at the leftmost column
    w = -(px - tip[0]) * d[1] + (py - tip[1]) * d[0]
    u = (px - tip[0]) * d[0] + (py - tip[1]) * d[1]
    band = (u > 120) & (u < 200)
    R = (w[band].max() - w[band].min()) / 2 if band.any() else 85.0
    return Frame(tip, d, R)


def nail_relief(u, w, mask, R, a0, a1, hw, wc=0.0):
    """A long nail plate on the distal phalanx from a0 (just inside the tip) to the cuticle at a1 (finger frame,
    px): an oblong with rounded corners, the free end following the fingertip, the cuticle edge curved towards the
    root. Returns coverage, relief (a plate standing a little proud, a groove in the proximal and lateral folds, a
    soft lip of skin over the cuticle, a fine shadow under the free edge), the free-edge weight and the plate area."""
    w = w - wc * R
    b = hw * R
    wn = np.minimum(np.abs(w) / b, 2)
    uc = a1 - 0.22 * R * np.minimum(wn, 1) ** 2  # cuticle curve
    su = (u - a0) / np.maximum(uc - a0, 1) * 2 - 1  # -1 at the free edge .. +1 at the cuticle
    sd = (np.abs(su) ** np.where(su < 0, 2.6, 6.0) + wn ** 3) ** (1 / 3)  # < 1 inside
    m = mask.astype(np.float32)
    cover = (1 - smoothstep(0.94, 1.0, sd)) * m
    inside = (1 - smoothstep(0.93, 1.03, sd)) * m
    plate = (1.2 + 0.4 * np.clip(1 - wn ** 2, 0, 1)) * inside
    fold = np.exp(-((sd - 1.04) / 0.045) ** 2) * (0.45 + 0.55 * smoothstep(-0.6, -0.2, su))
    lip = np.exp(-(((u - uc - 0.16 * R) / (0.10 * R)) ** 2)) * (1 - smoothstep(0.85, 1.15, wn))
    free = (1 - smoothstep(-0.86, -0.68, su)) * cover
    return cover, (plate - 1.8 * fold + 1.4 * lip) * m, free, inside


def knuckle_wrinkles(du, w, a, b, rings, rng, depth=1.0):
    """Wrinkles of a finger knuckle seen from the back: concentric oval arcs, strongest where they run across the
    finger and fading where they would run along it, broken at random, plus a short central crease across the
    finger. Returns (relief in px, line strength 0..1)."""
    x, y = du / a, w / b
    re = np.sqrt(x * x + y * y) + 0.03 * np.sin(5.0 * y + rng.uniform(0, 6))
    th = np.arctan2(y, x)
    side = np.abs(np.cos(th)) ** 0.7  # across the finger
    lines = np.zeros_like(du)
    for k in rings:
        width = LINE_W / (a * (0.8 + 0.4 * k))
        brk = smoothstep(-0.3, 0.4, np.sin(th * 3 + rng.uniform(0, 6.3)))  # broken arcs
        lines = np.maximum(lines, np.exp(-((re - k) / width) ** 2) * side * (0.45 + 0.55 * brk))
    crease = np.exp(-((du + 0.08 * a * np.sin(2.4 * y)) / LINE_W) ** 2) * (1 - smoothstep(0.25, 0.55, np.abs(y)))
    lines = np.maximum(lines, crease)
    return -depth * lines, lines


def knuckle_columns(meta, centre_y):
    """MCP knuckle column per finger: an arc through the middle finger's knuckle (meta knuckleX), further back
    for fingers further from it (the knuckle row of a relaxed hand)."""
    kx = meta.get("knuckleX", KNUCKLE_X)
    cm = centre_y["middle"]
    return {n: kx + 10 + 4.5e-4 * (cy - cm) ** 2 for n, cy in centre_y.items()}


# ---------------------------------------------------------------------------------------------- dorsal pass
def dorsal(layers, meta, src):
    rng = np.random.default_rng(CFG["seed"])
    W, H = layers["body"].size
    full = {k: arr(layers[k]) for k in LAYER_NAMES}
    # work on the rows the hand occupies (absolute coordinates in yy/xx, window indices in the arrays)
    rows = np.where(np.max([full[k][..., 3].max(1) for k in full], axis=0) > 0)[0]
    Y0, Y1 = max(0, rows.min() - 40), min(H, rows.max() + 41)
    A = {k: v[Y0:Y1] for k, v in full.items()}
    Hh = Y1 - Y0
    yy, xx = np.mgrid[Y0:Y1, 0:W].astype(np.float32)
    xr = xx[:1]  # one row of x: things that depend on x only broadcast from it
    cuff_x = meta.get("cuffX", CUFF_X)
    kx_mid = meta.get("knuckleX", KNUCKLE_X)
    relief, kd = CFG["relief"], CFG["knuckle_dark"]

    def box(cx, cy, rx, ry):
        """Window slices of an axis-aligned box around an absolute point."""
        y0, y1 = int(max(Y0, cy - ry)) - Y0, int(min(Y1, cy + ry + 1)) - Y0
        x0, x1 = int(max(0, cx - rx)), int(min(W, cx + rx + 1))
        return slice(max(y0, 0), max(y1, 0)), slice(x0, max(x1, x0))

    body = A["body"]
    body_m = body[..., 3] > 0.5
    a_fing = 1 - np.prod([1 - A[n][..., 3] for n in FINGERS], axis=0)
    a_hand = 1 - (1 - body[..., 3]) * (1 - a_fing)
    hand_m = a_hand > 0.5

    # ------------------------------------------------------------ cuff (the render's textile, kept as is)
    cuff, cuff_edge = cuff_mask(body, int(cuff_x), xx)
    edge_col = cuff_edge[:, None]

    # ------------------------------------------------------------ fingers
    centre = {n: float(np.interp(kx_mid - 60, *np.array(meta["fingers"][n]["profile"])[:, :2].T)) for n in FINGERS}
    mcps = knuckle_columns(meta, centre)
    fingers = [Finger(n, A[n], meta["fingers"][n], mcps[n], Y0) for n in FINGERS]
    plate_x0, plate_x1 = kx_mid - 215, kx_mid + 140  # the back of the hand's hidden left end, and its plate columns

    # ------------------------------------------------------------ big forms
    # the back of the hand: one plate under the finger bases too (its hidden left edge must not shade), rounded at
    # its sides, gently domed, dipping towards the knuckles so the fingers rise out of it
    fm = np.zeros((Hh, W), bool)
    for f in fingers:
        fm |= f.mask
    cols = (body_m | fm) & (xx > plate_x0) & (xx < plate_x1)
    ys = np.arange(Hh)[:, None]
    top = np.where(cols.any(0), np.where(cols, ys, Hh).min(0), Hh)
    bot = np.where(cols.any(0), np.where(cols, ys, -1).max(0), -1)
    fill = (ys >= top[None, :]) & (ys <= bot[None, :]) & (xx > plate_x0)
    plate = np.maximum(body[..., 3], fill.astype(np.float32))
    Dp = np.minimum(fine_edt(plate, up=2), 420)
    wd = smoothstep(8, 60, Dp)  # exact near the silhouette (crisp rim), smoothed inside (no medial-axis creases)
    Dp = blur(Dp, 3) * (1 - wd) + blur(Dp, 22) * wd
    hand_part = plate * (1 - smoothstep(cuff_x - 120, cuff_x + 60, xr))
    G = blur(hand_part, 110, mode="constant")
    Hb = PLATE_R * prof(Dp / PLATE_R) + DOME * G / G.max()
    Hb -= DROP * (1 - smoothstep(plate_x0 + 20, kx_mid + 120, xr)) ** 1.5
    # valleys between the finger bases: the plate sinks where no finger lies, so the creases between the fingers
    # run on to the webs instead of the fingers looking joined
    xv = kx_mid + 40
    cover = np.zeros((Hh, xv), np.float32)
    for f in fingers:
        _, w = f.uw(yy[:, :xv], xx[:, :xv])
        cover = np.maximum(cover, np.exp(-(w / (0.92 * f.R)) ** 8))
    Hb[:, :xv] -= WEB * (1 - cover) * (1 - smoothstep(plate_x0 + 40, kx_mid + 30, xr[:, :xv])) ** 1.2
    Hall = smax(Hb, 0.0, 10.0)
    for f in fingers:
        last = f.profile[-1]
        fy0, fy1, _, _ = bbox(f.mask, int(f.R) + 40)
        fx1 = int(min(W, f.mcp + 240))
        sl = (slice(fy0, fy1), slice(0, fx1))
        X, Y = xx[sl], yy[sl]
        band = (X > last[0] - 30) & (X < f.mcp + 220) & (np.abs(Y - f.cy(X)) < f.R / f.cos)
        soft = np.maximum(f.alpha[sl], band * a_hand[sl])  # carried on to the knuckle, inside the hand's outline
        D = fine_edt(soft, up=3)
        Dout = ndi.distance_transform_edt(soft <= 0.5).astype(np.float32)
        # the finger rises gently from its tip to the level of the back of the hand at the knuckle
        rise = RISE * smoothstep(f.tip_x + 0.35 * (f.mcp - f.tip_x), f.mcp + 40, X[:1])
        fade = 1 - smoothstep(f.mcp - 40, f.mcp + 160, X[:1])
        hf = (f.R + 6 + rise) * prof(D / f.R) * fade - 3.0 * Dout  # falls away outside: smax leaves the rest alone
        hf = ndi.gaussian_filter(hf, (1.0, 7.0))  # along the (nearly horizontal) finger: no distance-transform ripples
        Hall[sl] = smax(Hall[sl], hf, 10.0)
    Hall = ndi.gaussian_filter(Hall, 1.2)

    # ------------------------------------------------------------ relief
    feat = np.zeros((Hh, W), np.float32)   # relief added on top of the big forms
    dark = np.ones((Hh, W), np.float32)    # albedo multiplier (knuckle skin)
    nail = np.zeros((Hh, W), np.float32)   # nail plate coverage
    free = np.zeros((Hh, W), np.float32)
    # the wrist: where the tendons gather, in the middle of the hand's rows a little before the cuff
    wx = cuff_x - 95
    wcol = np.where(a_hand[:, int(wx)] > 0.5)[0]
    wy = (wcol.min() + wcol.max()) / 2 + Y0 if len(wcol) else (Y0 + Y1) / 2
    for i, f in enumerate(fingers):
        R = f.R
        # MCP knuckle bump + darker knuckle skin
        um = (f.mcp - f.tip_x) / f.cos
        sl = box(*f.at(um), 260, 1.4 * R)
        u, w = f.uw(yy[sl], xx[sl])
        feat[sl] += relief * (18 - 2 * i) * np.exp(-(((u - um) / 55.0) ** 2 + (w / (0.5 * R)) ** 2))
        dark[sl] *= 1 - kd * 0.20 * np.exp(-(((u - um) / 80.0) ** 2 + (w / (0.65 * R)) ** 2))
        # extensor tendon: from the knuckle towards the wrist, fanning in
        p0 = np.array([f.mcp + 30, f.cy(f.mcp)])
        p1 = np.array([wx, wy + (f.cy(f.mcp) - wy) * 0.42])
        sl = box((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, abs(p1[0] - p0[0]) / 2 + 90, abs(p1[1] - p0[1]) / 2 + 90)
        X, Y = xx[sl], yy[sl]
        seg = p1 - p0
        t = np.clip(((X - p0[0]) * seg[0] + (Y - p0[1]) * seg[1]) / (seg @ seg), 0, 1)
        dist = np.hypot(X - (p0[0] + t * seg[0]), Y - (p0[1] + t * seg[1]))
        env = smoothstep(0.0, 0.2, t) * (1 - smoothstep(0.65, 1.0, t))
        feat[sl] += relief * CFG["tendon"] * np.exp(-(dist / 30.0) ** 2) * env * (1.0, 1.0, 0.9, 0.7)[i]
        # knuckle patches over the PIP and DIP joints (the owner's photo: dark wrinkled ovals): a low bulge,
        # darker skin, and broken concentric oval wrinkles around a short central crease
        pip_u, pip_s = f.pip, 1.0
        if f.name == "pinky":  # where the little finger meets the hand its oval reads as a smudge: out and smaller
            pip_u, pip_s = min(f.pip, 0.48 * um), 0.8
        for uj, a_, b_, rings, dk, bump, depth in ((pip_u, 0.58 * R * pip_s, 0.78 * R * pip_s, (0.34, 0.62, 0.90), 0.50, 4.0, 0.85),
                                                   (f.dip, 0.38 * R, 0.52 * R, (0.48, 0.88), 0.28, 2.5, 0.6)):
            r = 1.8 * max(a_, b_)
            sl = box(*f.at(uj), r, r)
            u, w = f.uw(yy[sl], xx[sl])
            rel, ln = knuckle_wrinkles(u - uj, w, a_, b_, rings, rng, depth=depth)
            re2 = ((u - uj) / a_) ** 2 + (w / b_) ** 2
            patch = np.exp(-(re2 * 1.3) ** 1.6)  # flat-topped oval
            feat[sl] += relief * (bump * np.exp(-re2 * 1.4) + rel)
            dark[sl] *= (1 - kd * 0.10 * ln) * (1 - kd * dk * patch)
        # a long nail plate on the distal phalanx (kept clear of the end joint), proportions a little per finger
        ln_k, wd_k = {"index": (1.0, 1.0), "middle": (1.05, 1.02), "ring": (0.97, 0.98), "pinky": (0.9, 0.95)}[f.name]
        a1 = min(CFG["nail_len"] * ln_k * R, f.dip - 0.42 * R)
        sl = box(*f.at(0.8 * R), 2.2 * R, 1.6 * R)
        u, w = f.uw(yy[sl], xx[sl])
        inner = ndi.gaussian_filter(ndi.binary_erosion(f.mask[sl], iterations=6).astype(np.float32), 1.0)
        cov, rel, fr_, ins = nail_relief(u, w, inner, R, 0.10 * R, a1, 0.60 * wd_k)
        nail[sl] = np.maximum(nail[sl], cov)
        free[sl] = np.maximum(free[sl], fr_)
        # the plate keeps the finger's cylinder instead of following the rounded fingertip: a flat, oblong nail
        # (its highlight a streak along it, not a spot) whose free edge stands a little above the tip
        lift = 0.2 * R * np.tanh(np.clip((R + 6) * prof(1 - np.abs(w) / R) - Hall[sl], 0, None) / (0.2 * R))
        feat[sl] += rel + lift * ins
    Hs = Hall + feat

    # ------------------------------------------------------------ shading
    az, el = np.radians(LIGHT["az"]), np.radians(LIGHT["el"])
    lv = np.array([np.cos(el) * np.cos(az), np.cos(el) * np.sin(az), np.sin(el)], np.float32)
    hv = lv + np.array([0, 0, 1], np.float32)
    hv /= np.linalg.norm(hv)

    def normals(Hf):
        gy, gx = np.gradient(Hf)
        nz = 1 / np.sqrt(gx * gx + gy * gy + 1)
        return -gx * nz, -gy * nz, nz

    def shade(N, fall, ks_mul=1.0, sp_mul=1.0):
        nx, ny, nz = N
        P = LIGHT
        d = np.clip((nx * lv[0] + ny * lv[1] + nz * lv[2] + P["wrap"]) / (1 + P["wrap"]), 0, 1)
        lnh = np.log(np.clip(nx * hv[0] + ny * hv[1] + nz * hv[2], 1e-6, 1))
        rim = (1 - nz) ** 3
        diff = (P["ka"] + P["kd"] * d + P["kr"] * rim) * fall
        spec = ks_mul * (P["ks"] * np.exp(lnh * (P["sp"] * sp_mul)) * fall + P["ks2"] * np.exp(lnh * (P["sp2"] * sp_mul)))
        return diff, spec

    def occlusion(Hf):
        cav = np.clip(ndi.gaussian_filter(Hf, 10) - Hf, 0, None)
        cav2 = np.clip(blur(Hf, 32) - Hf, 0, None)
        return np.exp(-0.035 * cav - 0.012 * cav2)

    ramp = skin_ramp(src)
    fall = np.broadcast_to(1 + CFG["falloff"] * ((kx_mid - 360) - xr) / 1000, (Hh, W))  # the render's light falls off to the wrist
    N = normals(Hs)
    diff, spec = shade(N, fall)
    ao = occlusion(Hs)
    ao *= 1 - 0.30 * np.exp(-ndi.distance_transform_edt(~cuff) / 20.0)  # the cuff shades the wrist a little
    Lskin = np.clip(diff * CFG["albedo"] * dark * ao + spec * ao, 0.02, 0.66)

    # the render's own wrist next to the cuff, along the cuff's curved rim: its shading (the narrowing into the
    # cuff, the cuff's contact shadow) without its pores (those come back with the grain), tone-matched row by row
    # to the relit skin where the band starts so there is no step
    Lr = masked_blur((body[..., :3] @ LUMA)[..., None], body_m & ~cuff, 3)[..., 0]
    e0 = edge_col - 95
    wband = smoothstep(e0, edge_col - 20, xx) * (body_m & ~cuff)
    probe = (np.abs(xx - e0 + 10) < 10) & body_m & ~cuff
    n_ = probe.sum(1)
    k_row = np.where(n_ > 3, (Lskin * probe).sum(1) / np.maximum((Lr * probe).sum(1), 1e-3), np.nan)
    ok = ~np.isnan(k_row)
    if ok.sum() > 20:
        k_row = np.interp(np.arange(Hh), np.where(ok)[0], ndi.gaussian_filter1d(k_row[ok], 12, mode="nearest"))
        Lskin = Lskin * (1 - wband) + np.clip(Lr * k_row[:, None], 0.02, 0.66) * wband

    # the render's own fine pore grain (palm creases, lines and fingertip whorls cut out) on all skin
    pal = np.zeros((Hh, W, 3), np.float32)
    pa = np.zeros((Hh, W), np.float32)
    for k_ in ("thumb", "body", "pinky", "ring", "middle", "index"):  # the palm render as the layers sit
        a_ = A[k_][..., 3]
        pal = pal * (1 - a_[..., None]) + A[k_][..., :3] * a_[..., None]
        pa = pa * (1 - a_) + a_
    ta = A["thumb"][..., 3]
    tf = thumb_frame(ta > 0.5, Y0)
    avoid = np.zeros((Hh, W), bool)
    for fr_ in fingers + [tf]:
        sl = box(*fr_.at(0.6 * fr_.R), 1.6 * fr_.R, 1.6 * fr_.R)
        u, w = fr_.uw(yy[sl], xx[sl])
        avoid[sl] |= (u < 1.55 * fr_.R) & (np.abs(w) < 1.5 * fr_.R)
    gy0, gy1, gx0, gx1 = bbox(pa > 0.02, 8)
    grain = np.zeros((Hh, W), np.float32)
    real = (pa > 0.9) & ~cuff
    win = (slice(gy0, gy1), slice(gx0, gx1))
    thumb_only = (ta > 0.5) & (body[..., 3] < 0.5)  # the visible thumb: grain from the back of the hand below
    grain[win] = render_grain(pal[win], real[win], avoid[win] | thumb_only[win], rng, below=thumb_only[win].astype(np.float32))
    Lskin = Lskin * (1 + CFG["grain"] * grain * (1 - 0.6 * nail))
    col = np.zeros((Hh, W, 3), np.float32)
    col[a_hand > 0] = apply_ramp(Lskin[a_hand > 0], ramp)

    # nails: the fist render's pink-beige nail, lighter than the skin, satin with a thin gloss streak along the
    # plate, a paler free edge, the render's grain; softly capped at the skin's own highlight level so they never
    # become the brightest spots once the metal skins stretch the luminance
    skin_hi = float(np.quantile(Lskin[hand_m & ~cuff & (nail < 0.05)], 0.93))

    def nail_colour(N_, fall_, occ, fr, g):
        nd, ns = shade(N_, fall_, ks_mul=0.55, sp_mul=0.5)   # broad satin sheen
        _, ns2 = shade(N_, fall_, ks_mul=0.45, sp_mul=3.0)   # thin gloss streak
        Ln = (nd * CFG["albedo"] * NAIL_ALB * (1 + 0.30 * fr) + ns + ns2) * occ * (1 + 0.5 * CFG["grain"] * g)
        knee = 0.82 * skin_hi
        Ln = np.where(Ln > knee, knee + (skin_hi - knee) * np.tanh((Ln - knee) / (skin_hi - knee)), Ln)
        ch = NAIL_RGB / (NAIL_RGB @ LUMA)
        cf = FREE_RGB / (FREE_RGB @ LUMA)
        chroma = ch[None] * (1 - fr[:, None]) + cf[None] * fr[:, None]
        return Ln[:, None] * chroma

    on = (nail > 0) & (a_hand > 0)
    ncol = nail_colour([n[on] for n in N], fall[on], ao[on], free[on], grain[on])
    col[on] = col[on] * (1 - nail[on][:, None]) + ncol * nail[on][:, None]

    # ------------------------------------------------------------ thumb (tucked behind the hand)
    ty0, ty1, tx0, tx1 = bbox(ta > 0.01, 40)
    T = (slice(ty0, ty1), slice(tx0, tx1))  # the thumb's own window
    tat = ta[T]
    Rt = tf.R * 0.95
    u, w = tf.uw(yy[T], xx[T])
    tinner = ndi.gaussian_filter(ndi.binary_erosion(tat > 0.5, iterations=5).astype(np.float32), 1.0)
    tcov, trel, tfree, _ = nail_relief(u, w, tinner, tf.R, 0.08 * tf.R, 1.2 * tf.R, 0.42, wc=-0.38)
    Ht = ndi.gaussian_filter(Rt * prof(fine_edt(tat, up=3) / Rt), (1.2, 6.0)) + trel  # along the thumb: no ripples
    Nt = normals(Ht)
    tdiff, tspec = shade(Nt, fall[T])
    tocc = (1 - 0.55 * blur(body_m.astype(np.float32), 22)[T]) * occlusion(Ht)
    Lt = np.clip((tdiff * CFG["albedo"] + tspec) * tocc, 0.02, 0.66) * (1 + CFG["grain"] * grain[T])
    tc = apply_ramp(Lt, ramp)
    on = tcov > 0
    tc[on] = tc[on] * (1 - tcov[on][:, None]) + nail_colour([n[on] for n in Nt], fall[T][on], tocc[on], tfree[on], grain[T][on]) * tcov[on][:, None]
    tcol = np.zeros((Hh, W, 3), np.float32)
    tcol[T] = tc

    # ------------------------------------------------------------ composite
    sk = (a_hand > 0) & ~cuff
    col[sk] = clamp_skin(col[sk])
    tk = (ta > 0) & (a_hand < 1)
    tcol[tk] = clamp_skin(tcol[tk])
    out = np.zeros((H, W, 4), np.float32)
    o = out[Y0:Y1]
    hand_rgb = np.where(cuff[..., None], body[..., :3], col)  # the textile exactly as rendered
    o[..., :3] = hand_rgb * a_hand[..., None] + tcol * (ta * (1 - a_hand))[..., None]
    o[..., 3] = a_hand + ta * (1 - a_hand)
    o[..., :3] /= np.maximum(o[..., 3:4], 1e-4)
    o[cuff] = body[cuff]
    return img(out)


# ---------------------------------------------------------------------------------------------- cache and previews
def save_layers(layers, meta, d):
    os.makedirs(d, exist_ok=True)
    for k in LAYER_NAMES:
        layers[k].save(os.path.join(d, f"{k}.png"))
    json.dump(meta, open(os.path.join(d, "meta.json"), "w"), indent=1)


def load_layers(d):
    return {k: Image.open(os.path.join(d, f"{k}.png")).convert("RGBA") for k in LAYER_NAMES}, json.load(open(os.path.join(d, "meta.json")))


def cache_is_current(d):
    try:
        return json.load(open(os.path.join(d, "meta.json"))).get("version") == GEOMETRY_VERSION
    except (OSError, ValueError):
        return False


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
    if o.layers or not cache_is_current(cache):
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
