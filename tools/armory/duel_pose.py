"""Slap Duel guard pose, re-posed from the original clay renders and resurfaced as the BACK of the hand.

The owner's reference: the hand held out sideways like a blade, fingers straight and pressed together pointing
at the slapper, thumb lying along the top, and the BACK of the hand towards the camera. Two hands pressed palm
to palm look exactly the same from the side, with the far hand's thumb peeking above.

Geometry (`Poser.geometry()`, cached in $HAND_RENDERS/guard-layers): `hand-5.png` (open palm) is transposed
(fingers point left, thumb on top), the fingers and thumb are cut out and rotated about their bases so they lie
parallel, then each finger is sheared about its root so it lies along and touches its neighbour (the owner's
blade, CFG["press"]). The thumb tucks behind the hand under a seam that runs tangentially into the index finger.
The outline is the owner's photo, not the palm render's mitten: from where the thumb joins the hand the top edge
slopes smoothly down to the wrist, the bottom edge leaves the little finger along its lower edge and runs gently
up, and both meet the cuff just inside its corners (a sleeve round the wrist, no neck). The cuff's curled corners
are cut at the column where gen.py's seg.masks() starts the cuff, so no textile is left for the skin recipes to
paint as skin. The layers still carry the palm-side surface of the render; geometry() takes about a minute, so its
layers are cached (rebuilt when GEOMETRY_VERSION changes or with --layers).

Surface (`Poser.surface()`, the dorsal pass): the palm shading is thrown away and the back of the hand is relit
from the layer silhouettes, in the same clay material:
  1. a height field: rounded finger cylinders rising evenly to the knuckles, each closed by a round end over its
     MCP knuckle head, so the knuckles stand out as a staggered row of bumps; a flatter, gently domed back of the
     hand (no thenar mound) that rises a little towards the wrist; the creases between the fingers running on from
     their gaps and closing towards the knuckles (no long valleys or finger streaks across the back of the hand);
     faint extensor tendons gathering towards the wrist; knuckle patches over the MCP, PIP and DIP joints (ashy,
     darker ovals holding a loose nest of fine wrinkle arcs, as in the owner's photo); long nail plates with
     cuticles, a pale half-moon and a whiter free edge;
  2. shaded with a clay BRDF (wrap diffuse, broad satin specular, a little rim, cavity occlusion, and the floor
     between the finger bases shaded by the fingers either side) under the renders' own lighting, fitted on their
     finger cylinders;
  3. coloured through a luminance -> RGB ramp taken from the render's own skin, clearly darker for the dorsal skin,
     a little ashier and cooler all over, the knuckle skin darker and ashier still (redder, less saturated); nails
     paler and pinker than the skin with a glossy streak, capped near the skin's own top tones so they never become
     the brightest spots on the metal skins;
  4. the render's own fine pore grain (palm creases cut out, gaps refilled with grain of the same spectrum) goes
     back on top, the render's own shading is kept only in a narrow band at the cuff's rim, and the cuff textile is
     copied untouched.
Every skin pixel stays inside gen.py's skin HSV window (seg.masks: hue 4-38, saturation 0.18-0.78, value
0.08-0.82, with a margin for resampling), so the armory recipes still separate skin and cuff; all relief is
carried by luminance so it survives the metal ramps (owambe-gold, benin-bronze, sukur-iron). The main settings
are in CFG and the constants above the dorsal pass.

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
from scipy.special import ndtri

RENDERS = os.environ.get("HAND_RENDERS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "renders"))

CFG = dict(
    press=True,          # geometry: lay each finger along its neighbour (the owner's blade); False keeps the fan
    overlap=5,           # ... overlapping it by this many px
    albedo=0.70,         # dorsal skin albedo relative to the palm render (lower = darker back of the hand)
    falloff=0.10,        # how much the light falls off from the fingertips to the wrist
    relief=1.0,          # gain on the sculpted detail (knuckles, wrinkles, tendons)
    tendon=4.0,          # extensor tendon ridge height (px)
    knuckle_dark=1.0,    # gain on the darker knuckle skin (MCP row, PIP and DIP patches)
    nail_len=1.75,       # nail length in finger radii (kept clear of the end joint)
    grain=1.0,           # gain on the render's own pore grain
    seed=20261004,
)

CUFF_X = 1385  # first column of the Ankara cuff in the horizontal layout
# the outline from the thumb to the cuff: the top edge leaves the thumb at column top_from (the bottom edge the
# little finger at bottom_from) and meets the wrist
# `end` px right of CUFF_X, `inset` px (top, bottom) inside the cuff's corners, arriving with `slope`
OUTLINE = dict(top_from=880, bottom_from=700, end=15, inset=(16, 12), slope=(0.05, -0.06))
KNUCKLE_X = 760  # the MCP knuckle row of the middle finger, horizontal layout
GEOMETRY_VERSION = 3  # bump when geometry() changes, so cached layers are rebuilt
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


def lin_ramp(x, e0, e1, k=40.0):
    """0 before e0, 1 after e1, straight in between, its corners rounded over about k px (no crease lines)."""
    sp = lambda z: k * np.logaddexp(0, z / k)
    return (sp(x - e0) - sp(x - e1)) / (e1 - e0)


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
    return np.asarray(Image.fromarray(small, "F").resize((Ww, Hh), Image.BICUBIC))  # C1: no grid in the normals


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


def hermite(xs, p0, p1):
    """Cubic from (x0, y0) leaving with slope k0 to (x1, y1) arriving with slope k1, evaluated at xs; straight on
    with the end slopes outside [x0, x1]."""
    (x0, y0, k0), (x1, y1, k1) = p0, p1
    d = x1 - x0
    s = np.clip((xs - x0) / d, 0, 1)
    y = (2 * s ** 3 - 3 * s ** 2 + 1) * y0 + (s ** 3 - 2 * s ** 2 + s) * d * k0 + (3 * s ** 2 - 2 * s ** 3) * y1 + (s ** 3 - s ** 2) * d * k1
    return np.where(xs < x0, y0 + k0 * (xs - x0), np.where(xs > x1, y1 + k1 * (xs - x1), y))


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
    WRIST_TOP = ((1360, 646), (1060, 600))  # where the seam over the thumb heads (end point, tangent point)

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
        """The seam over the tucked thumb (the back of the hand's top edge under it): a cubic that leaves the index
        finger's top edge tangentially, heading for WRIST_TOP; outline() takes over where it meets the outline.
        Returns (xs, ys)."""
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
        ImageDraw.Draw(trim).polygon([(470, pb + 60), (790, pb - 3), (800, pb - 3), (800, H), (470, H)], fill=0)
        xb = OUTLINE["bottom_from"]  # from here on the outline() curve takes over
        keep = np.ones((H, W), np.float32)
        keep[:, :xb] = ndi.gaussian_filter(np.asarray(trim).astype(np.float32) / 255, 3)[:, :xb]
        body[..., 3] *= keep
        t = arr(thumb)
        wrist = self.outline(body, t, pa, (ex, ey))
        layers = dict(thumb=img(t), body=img(body), index=index, middle=middle, ring=ring, pinky=pinky)
        self.cut_cuff_corners(layers, wrist)
        return layers, self.describe(layers)

    def outline(self, body, thumb, pinky, seam):
        """The outline from the thumb to the cuff, as in the owner's photo (in place on the float layers): the top
        edge leaves the thumb's top where the thumb joins the back of the hand and slopes smoothly down to the
        wrist, the bottom edge leaves the little finger's lower edge along it (no notch where the finger meets the
        hand) and runs gently up to the wrist, and both run into the cuff a little
        inside its corners, so the cuff reads as a sleeve round the wrist instead of the hand pinching into a neck.
        Exact anti-aliased edges; where the wrist grows past the render, it takes the colour of the nearest skin."""
        H, W = body.shape[:2]
        xs = np.arange(W, dtype=np.float64)
        yy = np.arange(H, dtype=np.float32)[:, None]
        tex = textile(body, CUFF_X)
        ref = np.where(tex[:, CUFF_X + 40])[0]  # the cuff's top and bottom near its corners
        x1 = CUFF_X + OUTLINE["end"]
        ta = thumb[..., 3] > 0.5
        x0 = OUTLINE["top_from"]
        cols = np.arange(x0 - 60, x0 + 1)
        k0, b0 = np.polyfit(cols, [np.where(ta[:, c])[0].min() for c in cols], 1)
        top = hermite(xs, (x0, k0 * x0 + b0, k0), (x1, ref.min() + OUTLINE["inset"][0], OUTLINE["slope"][0]))
        xb = OUTLINE["bottom_from"]
        cols = np.arange(xb - 24, xb + 1)
        pbot = [np.where(pinky[:, c])[0].max() for c in cols]
        kb, bb = np.polyfit(cols, pbot, 1)
        bot = hermite(xs, (xb, kb * xb + bb, kb), (x1, ref.max() - OUTLINE["inset"][1], OUTLINE["slope"][1]))
        below_top = smoothstep(-1.2, 1.2, yy - top[None, :]).astype(np.float32)
        above_bot = smoothstep(-1.2, 1.2, bot[None, :] - yy).astype(np.float32)
        right_t = (xs >= x0)[None, :]
        right_b = (xs >= xb)[None, :]
        clip = np.where(right_t, below_top, 1) * np.where(right_b, above_bot, 1)
        # where the seam over the thumb (`seam`: the back of the hand's top edge under it) meets the new top edge,
        # the corner is rounded off, so the thumb's crease runs out into the outline instead of ending in a knob
        sx, sy = seam
        s_ = np.interp(xs, sx, sy, left=-1e9, right=-1e9)
        near = (xs >= x0) & (np.abs(s_ - top) < 40)
        soft = smax(s_, top, 6.0)
        clip = clip * np.where(near[None, :], smoothstep(-1.2, 1.2, yy - soft[None, :]), 1).astype(np.float32)
        wrist = below_top * above_bot * ((xs >= 1150) & (xs < CUFF_X + 160))[None, :]
        # under the little finger's base the hand fills down to the new bottom edge
        low = pinky | (body[..., 3] > 0.5)
        has = low.any(0)
        lowest = np.where(has, H - 1 - low[::-1].argmax(0), 0).astype(np.float32)
        under = (yy > lowest[None, :] - 40) & (right_b & (xs < 1150)[None, :] & has[None, :])
        wrist = np.maximum(wrist, above_bot * under)
        a0 = body[..., 3].copy()
        a = np.where(tex, a0, np.maximum(a0 * clip, wrist))  # the textile keeps its own outline
        grown = (a > 0.02) & (a0 < 0.9)
        if grown.any():
            y0, y1, xa, xb = bbox(grown, 6)
            src = (a0[y0:y1, xa:xb] > 0.9) & ~tex[y0:y1, xa:xb]
            body[y0:y1, xa:xb, :3] = np.where(grown[y0:y1, xa:xb, None], fill_out(body[y0:y1, xa:xb, :3], src), body[y0:y1, xa:xb, :3])
        body[..., 3] = a
        thumb[..., 3] *= np.where(right_t, below_top, 1)
        return below_top * above_bot

    def cut_cuff_corners(self, layers, wrist):
        """The render's cuff curls round the wrist at its two left corners. gen.py's seg.masks() starts the cuff at a
        straight column and leaves those curls out, so the skin recipes painted them as skin (pale chips on the
        metal skins). Cut the textile left of the column seg.masks() finds: there the layer is the wrist alone
        (`wrist`: its alpha from outline()), in the colour of the nearest clean skin."""
        x_cut = cuff_start(layers) + 2.5  # clear of the 1024 px row before seg's cuff (no textile blurred into it)
        b = arr(layers["body"])
        r = 9.0  # the cut cuff's corners are rounded a little (seg.masks' opening would leave a sharp tip out)
        xa, xb = CUFF_X - 8, int(np.ceil(x_cut + 3 * r))
        w = b[:, xa:xb]
        xs = np.arange(xa, xb, dtype=np.float32)[None, :]
        keep = smoothstep(x_cut - 0.7, x_cut + 0.7, xs)  # 1: the cuff
        h, s, v = hsv_of(w[..., :3])
        clean = (w[..., 3] > 0.9) & ~textile(b, CUFF_X)[:, xa:xb] & (h >= 7) & (h <= 30) & (s >= 0.38) & (v >= 0.1)
        bad = ndi.binary_dilation(~clean, iterations=2) & (keep < 0.99)  # the curls and their rims
        w[..., :3] = np.where(bad[..., None], fill_out(w[..., :3], clean), w[..., :3])
        a = w[..., 3] * keep + wrist[:, xa:xb] * (1 - keep)
        core = ndi.distance_transform_edt(a > 0.5) > r
        opened = np.clip(r + 0.5 - ndi.distance_transform_edt(~core), 0, 1).astype(np.float32)
        corner = (wrist[:, xa:xb] < 0.5) & (xs < x_cut + 3 * r)  # outside the wrist, by the cut
        w[..., 3] = np.where(corner, np.minimum(a, opened), a)
        layers["body"] = img(b)
        # the odd pixel seg.masks()' own opening still shaves off the cuff's corners would keep the render's
        # textile colour under every skin recipe: those take the cuff rim's shadow in a dark skin tone instead
        rim = np.array([58, 33, 22], np.float32) / 255
        for _ in range(6):
            stray = cuff_strays(layers)
            if not stray:
                break
            b = arr(layers["body"])
            for x0, x1, y0, y1 in stray:
                b[y0:y1, x0:x1, :3] = np.where((wrist[y0:y1, x0:x1] < 0.5)[..., None], rim, b[y0:y1, x0:x1, :3])
            layers["body"] = img(b)

    @staticmethod
    def describe(layers):
        """Measurements the surface pass needs: per finger tip x, centre line, thickness; knuckle and cuff columns."""
        meta = {"version": GEOMETRY_VERSION, "cuffX": CUFF_X, "knuckleX": KNUCKLE_X, "light": "top-left", "fingers": {}}
        meta["cuffCut"] = round(cuff_start(layers), 1)  # the textile starts here (see cut_cuff_corners)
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
LIGHT = dict(az=-140.0, el=46.0, wrap=0.3, kd=0.383, ka=0.046, ks=0.173, sp=9.0, ks2=0.07, sp2=40.0, kr=0.02)
PLATE_R = 110.0   # rounding of the sides of the back of the hand (px)
DOME = 60.0       # smooth doming of the back of the hand towards its middle (px)
DIVE = 95.0       # how far the back of the hand sinks away in front of the knuckle row (px)
PLATE_FRONT = 120.0 # the floor hands over from the web to the back of the hand from this far in front of the
PLATE_BACK = 60.0   # ... knuckle row to this far behind it (px)
WEB_AO = 40.0     # the floor between the finger bases is shaded by the fingers either side: exp(-depth / WEB_AO)
TILT = 70.0       # the back of the hand rises this much from the knuckles towards the wrist (px)
KNUCKLE = 12.0    # how far the finger ends (the MCP knuckle heads) stand above the back of the hand (px)
GROW = 0.35       # how far (in finger radii) the sides of neighbouring fingers fill out at the knuckles
GROW_FROM = 170.0 # ... from this far in front of them (px)
RIDGE = 1.6       # ... sinking into it as a low ridge over this many finger radii behind the knuckle
HEAD = 12.0       # each knuckle head: a rounded dome this high (px)
HEAD_R = (0.85, 0.72)  # ... with these half-axes along and across the finger (finger radii)
LINE_W = 2.6      # knuckle wrinkle half-width (px)
# PIP knuckle patch (the DIP gets 0.6 of it): centre lift (px), wrinkle groove depth (px), and albedo changes: darker
# along the wrinkles and in the rim, lighter in the centre
PATCH = dict(lift=3.0, groove=1.0, line=0.22, rim=0.12, light=0.07)
THUMB_IP, THUMB_IP_GAIN = 1.9, 0.6  # the thumb's IP joint (thumb radii from its tip) and its wrinkles' weight
NAIL_ALB = 1.6    # nail plate albedo relative to the dorsal skin
NAIL_RGB = np.array([218, 158, 136], np.float32) / 255   # the nail plate over its bed (pale pink-cream)
FREE_RGB = np.array([230, 204, 180], np.float32) / 255   # the free edge: nearly white, a touch warm
LUNULA_RGB = np.array([214, 176, 162], np.float32) / 255  # the half-moon at the cuticle: paler, less pink
ASH = (-10.0, 0.62)  # ashy knuckle skin (the owner's photo): hue shift (deg) and saturation factor at full weight
DORSAL = (-1.0, 0.78)  # the whole back of the hand: hue shift (deg) and saturation factor (ashier than the palm,
                      # towards the owner's photo, still the app's clay brown)
WRIST_BAND = (40.0, 6.0)  # the render's own wrist shading is kept from this far left of the cuff, fully from that far
L_FLOOR = 0.075   # darkest skin luminance (HSV value ~0.12: inside seg.masks' window even after resampling)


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
    v2 = np.maximum(v2, 0.125)
    hh = h2 / 60.0  # hue 0-60: red is the max channel, blue the min, green in between
    C = v2 * s2
    X = C * (1 - np.abs(hh % 2 - 1))
    m0 = v2 - C
    return np.stack([v2, X + m0, m0], -1)


def textile(body, cuff_x):
    """The cuff textile of a horizontal-layout layer: in each row, everything from the first pixel at or right of
    cuff_x that is not strictly skin (the cuff's rim) to the right."""
    Hh, Ww = body.shape[:2]
    h, s, v = hsv_of(body[:, cuff_x:, :3])
    strict = (h >= 7) & (h <= 30) & (s >= 0.38) & (s <= 0.86) & (v >= 0.1) & (v <= 0.62)
    cand = np.zeros((Hh, Ww), bool)
    cand[:, cuff_x:] = (body[:, cuff_x:, 3] > 0.5) & ~strict
    cand = ndi.binary_closing(ndi.binary_opening(cand, iterations=2), iterations=3)
    first = np.where(cand.any(1), cand.argmax(1), Ww)
    return (np.arange(Ww)[None, :] >= first[:, None]) & (body[..., 3] > 0.02)


def cuff_start(layers):
    """The first column (horizontal layout) of the cuff that gen.py's seg.masks() finds on the composite."""
    import seg
    cuff = seg.masks(composite_1024(layers))[1]
    return float(np.where(cuff.any(1))[0].min()) * layers["body"].size[0] / seg.N


def composite_1024(layers):
    """The layers composited and stored the way gen.py reads hand-guard.png (fingers up, seg.N px), float RGBA."""
    import seg
    W, H = layers["body"].size
    comp = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    for k in ("thumb", "body", "pinky", "ring", "middle", "index"):
        comp.alpha_composite(layers[k])
    return np.asarray(comp.transpose(Image.TRANSPOSE).resize((seg.N, seg.N), Image.LANCZOS)).astype(np.float32) / 255


def cuff_strays(layers):
    """Hand pixels by the cuff that seg.masks() calls neither cuff nor skin (the skin recipes would leave them in the
    render's textile colours): their boxes in the horizontal full-resolution layout, (x0, x1, y0, y1)."""
    import seg
    a = composite_1024(layers)
    hand, cuff, skin, top = seg.masks(a)
    h, s, v = seg.hsv(a[..., :3])
    skinlike = (h >= 4) & (h <= 38) & (s >= 0.18) & (s <= 0.78) & (v >= 0.08) & (v <= 0.82)
    odd = hand & ~cuff & ~skinlike
    odd[:top - 60] = False
    W = layers["body"].size[0]
    k = W / seg.N
    return [(int(r * k) - 2, int((r + 1) * k) + 3, int(c * k) - 2, int((c + 1) * k) + 3) for r, c in zip(*np.where(odd))]


def cuff_mask(body, cuff_x):
    """The cuff textile (see textile()) and its left edge column per row (the layer's width where it has none)."""
    m = textile(body, cuff_x)
    return m, np.where(m.any(1), m.argmax(1), body.shape[1]).astype(np.float32)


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
    # what no candidate could cover (islands where the palm creases were) gets grain synthesised with the same
    # spectrum, so the back of the hand has no smooth, grain-free patches
    syn = synth_grain(g, bad < 0.02, rng)
    out = g * (1 - bad) + best_g * bad * (1 - best_c) + syn * bad * best_c
    # and anywhere the grain is still thin (the render's own smooth spots), top it up from the synthetic grain
    target = g[bad < 0.02].std() if (bad < 0.02).any() else 0.0
    local = np.sqrt(ndi.gaussian_filter(out * out, 6.0))
    thin = np.clip(1 - local / max(0.75 * target, 1e-6), 0, 1) * ndi.gaussian_filter(m.astype(np.float32), 2.0)
    out = out + syn * ndi.gaussian_filter(thin, 4.0)
    return np.clip(out, -0.25, 0.25)


def synth_grain(g, clean, rng, P=64, n=48):
    """Random-phase noise with the power spectrum of the grain g measured on clean P x P patches (so it has the
    render's own pore size and direction), scaled to the clean grain's spread."""
    Hh, Ww = g.shape
    ok = ndi.uniform_filter(clean.astype(np.float32), P, origin=-(P // 2)) > 0.999  # patch with its corner here
    ok[Hh - P:], ok[:, Ww - P:] = False, False
    ys, xs = np.where(ok)
    if len(ys) < 4:
        return np.zeros_like(g)
    pick = rng.choice(len(ys), min(n, len(ys)), replace=False)
    win = np.outer(np.hanning(P), np.hanning(P))
    psd = np.mean([np.abs(np.fft.fft2((g[y:y + P, x:x + P] - g[y:y + P, x:x + P].mean()) * win)) ** 2
                   for y, x in zip(ys[pick], xs[pick])], 0)
    iy = np.round(np.fft.fftfreq(Hh) * P).astype(int) % P
    ix = np.round(np.fft.fftfreq(Ww) * P).astype(int) % P
    amp = np.sqrt(psd)[iy[:, None], ix[None, :]]
    noise = np.fft.ifft2(np.fft.fft2(rng.standard_normal((Hh, Ww))) * amp).real
    return (noise * (g[clean].std() / max(noise.std(), 1e-9))).astype(np.float32)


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
        lo = max(0.45, (dip - self.tip_x) / (self.mcp - self.tip_x) + 0.24)  # a whole middle phalanx behind the DIP
        pip = pick(lo, 0.74, max(0.58, lo + 0.02))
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
    root. Returns coverage, relief (a crowned plate with soft edges, a groove along the cuticle only, and a soft lip
    of skin over the cuticle; no groove along the sides or round the free end), the free-edge weight
    (a whiter band along the free end, crisp on its inner side like the smile line), the lunula weight (a pale
    half-moon at the cuticle) and the plate area."""
    w = w - wc * R
    b = hw * R
    wn = np.minimum(np.abs(w) / b, 2)
    uc = a1 - 0.22 * R * np.minimum(wn, 1) ** 2  # cuticle curve
    su = (u - a0) / np.maximum(uc - a0, 1) * 2 - 1  # -1 at the free edge .. +1 at the cuticle
    sd = (np.abs(su) ** np.where(su < 0, 2.6, 6.0) + wn ** 3) ** (1 / 3)  # < 1 inside
    m = mask.astype(np.float32)
    cover = (1 - smoothstep(0.94, 1.0, sd)) * m
    inside = (1 - smoothstep(0.93, 1.03, sd)) * m
    plate = (0.5 + 0.9 * np.clip(1 - wn ** 2, 0, 1)) * (1 - smoothstep(0.75, 1.02, sd)) * m  # crowned, soft-edged
    fold = np.exp(-((sd - 1.04) / 0.05) ** 2) * smoothstep(0.35, 0.9, su) * (1 - smoothstep(0.7, 1.0, wn))  # cuticle only
    lip = np.exp(-(((u - uc - 0.16 * R) / (0.10 * R)) ** 2)) * (1 - smoothstep(0.85, 1.15, wn))
    edge = su + (1 - np.minimum(wn, 1) ** 3) ** (1 / 2.6)  # 0 on the free end's outline, growing inwards
    free = (1 - smoothstep(0.17, 0.23, edge)) * cover
    L = np.maximum(a1 - a0, 1)
    lun = (1 - smoothstep(0.75, 1.0, np.hypot((u - a1) / (0.27 * L), w / (0.62 * b)))) * inside
    return cover, (plate - 1.2 * fold + 1.4 * lip) * m, free, lun, inside


def knuckle_patch(du, w, a, b, n, rng):
    """A finger knuckle seen from the back (the owner's photo): a slightly raised, lighter centre between soft,
    darker, ashy sides made of curved, broken wrinkle lines that run ACROSS the finger, ( ( | ) ), the patch wider
    than tall. The lines are gentle curves side by side along the finger, the outer ones bowing away from the
    centre, shorter and stronger; they never close round the centre (a closed ring reads as a whorl or an "eye"),
    each with its own length, a soft break here and there and a strength that comes and goes.
    du, w: px from the joint centre along / across the finger; a, b: half-axes (px), b > a; n: lines.
    Returns (wrinkle lines 0..1, rim pigment 0..1, raised centre 0..1)."""
    x, y = du / a, w / b
    th = np.arctan2(y, x)
    wob = 1 + 0.06 * np.sin(2 * th + rng.uniform(0, 6.3)) + 0.04 * np.sin(3 * th + rng.uniform(0, 6.3))
    r = np.hypot(x, y) / wob
    centre = np.clip(1 - (r / 0.6) ** 2, 0, 1) ** 2
    rim = (0.45 + 0.55 * smoothstep(0.25, 0.8, np.abs(x))) * (1 - smoothstep(0.6, 1.12, r))  # soft-edged, ashier at the sides
    lines = np.zeros_like(du)
    ts = np.linspace(-0.92, 0.92, n) + rng.uniform(-0.06, 0.06, n)
    for t in ts:
        yk = y - rng.uniform(-0.08, 0.08)
        bow = 0.6 * np.sign(t) * abs(t) ** 0.8 * rng.uniform(0.8, 1.15)  # outer lines bow away from the centre
        xk = t + bow * yk ** 2 + 0.02 * np.sin(rng.uniform(4, 8) * yk + rng.uniform(0, 6.3))
        line = np.exp(-((x - xk) * a / (LINE_W * rng.uniform(0.75, 1.15))) ** 2)
        reach = np.sqrt(max(1 - 0.75 * t * t, 0.1)) * rng.uniform(0.85, 1.0)  # across the finger, shorter outside
        taper = 1 - smoothstep(0.45 * reach, reach, np.abs(yk))
        brk = 1 - 0.85 * np.exp(-((yk - rng.uniform(-0.7, 0.7)) / 0.12) ** 2) * (rng.random() < 0.6)
        vary = 0.72 + 0.28 * np.sin(rng.uniform(3, 6) * yk + rng.uniform(0, 6.3))
        lines = np.maximum(lines, line * taper * brk * vary * (0.3 + 0.7 * abs(t)))  # the centre lines faint
    return lines, rim, centre


def ashen(rgb, wgt, tone=ASH):
    """Ashier skin, by weight: the same luminance, hue shifted and saturation scaled by `tone` (hue deg, factor);
    by default the knuckle skin (ASH: a little redder and less saturated)."""
    h, s, v = hsv_of(rgb)
    h2 = np.clip(h + tone[0] * wgt, 4.5, 60)
    s2 = s * (1 - (1 - tone[1]) * wgt)
    lo = v * (1 - s2)
    out = np.stack([v, lo + (v - lo) * h2 / 60, lo], -1)  # hue 0-60: red max, blue min
    return out * ((rgb @ LUMA) / np.maximum(out @ LUMA, 1e-4))[..., None]


def knuckle_columns(meta, centre_y):
    """MCP knuckle column per finger: an arc through the middle finger's knuckle (meta knuckleX), further back
    for fingers further from it (the knuckle row of a relaxed hand)."""
    kx = meta.get("knuckleX", KNUCKLE_X)
    cm = centre_y["middle"]
    return {n: kx + 10 + 6.5e-4 * (cy - cm) ** 2 for n, cy in centre_y.items()}


# ---------------------------------------------------------------------------------------------- dorsal pass
def dorsal(layers, meta, src, dbg=None):
    """The dorsal pass (see the module docstring). `dbg`: an optional dict that receives intermediate arrays."""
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
    # two pressed fingers' soft edges leave a hairline of partial alpha between them: the hand is solid there
    shut = ndi.binary_erosion(ndi.binary_closing(a_hand > 0.3, iterations=4), iterations=2)
    a_hand = np.where(shut, 1.0, a_hand).astype(np.float32)
    hand_m = a_hand > 0.5

    # ------------------------------------------------------------ cuff (the render's textile, kept as is)
    cuff, cuff_edge = cuff_mask(body, int(np.ceil(meta.get("cuffCut", cuff_x))))
    edge_col = cuff_edge[:, None]

    # ------------------------------------------------------------ fingers
    centre = {n: float(np.interp(kx_mid - 60, *np.array(meta["fingers"][n]["profile"])[:, :2].T)) for n in FINGERS}
    mcps = knuckle_columns(meta, centre)
    fingers = [Finger(n, A[n], meta["fingers"][n], mcps[n], Y0) for n in FINGERS]
    plate_x0, plate_x1 = kx_mid - 215, kx_mid + 140  # the back of the hand's hidden left end, and its plate columns

    # ------------------------------------------------------------ big forms
    # the back of the hand: one plate under the finger bases too (its hidden left edge must not shade), rounded at
    # its sides, gently domed, rising a little towards the wrist
    fm = np.zeros((Hh, W), bool)
    for f in fingers:
        fm |= f.mask
    cols = (body_m | fm) & (xx > plate_x0) & (xx < plate_x1)
    ys = np.arange(Hh)[:, None]
    top = np.where(cols.any(0), np.where(cols, ys, Hh).min(0), Hh)
    bot = np.where(cols.any(0), np.where(cols, ys, -1).max(0), -1)
    fill = (ys >= top[None, :]) & (ys <= bot[None, :]) & (xx > plate_x0)
    plate = np.maximum(body[..., 3], fill.astype(np.float32))
    # distance to the outline: exact at the rim (crisp), and inside a smooth stand-in read off the blurred
    # silhouette (equal to the distance along straight edges, rounded at corners: no medial-axis creases)
    De = np.minimum(fine_edt(plate, up=2), 420)
    Ds = 40.0 * ndtri(np.clip(blur(plate, 40.0, mode="constant"), 1e-6, 1 - 1e-6))
    wd = smoothstep(6, 40, De)
    Dp = blur(De, 2) * (1 - wd) + np.clip(Ds, 0, 420) * wd
    hand_part = plate * (1 - smoothstep(cuff_x - 120, cuff_x + 60, xr))
    G = blur(hand_part, 110, mode="constant")
    Hb = PLATE_R * prof(Dp / PLATE_R) + DOME * G / G.max()
    Hb += TILT * lin_ramp(xr, kx_mid + 150, cuff_x - 150, 60.0)  # rising evenly towards the wrist (thicker than the hand)
    # the knuckle row, row by row: the arc through the fingers' MCP columns
    rows_c = np.array([f.cy(f.mcp) - Y0 for f in fingers])
    krow = np.interp(np.arange(Hh, dtype=np.float32), rows_c, [f.mcp for f in fingers])[:, None].astype(np.float32)
    level = {f.name: float(Hb[int(round(f.cy(f.mcp) - Y0)), int(round(f.mcp))]) for f in fingers}  # at each knuckle
    # each finger's top: it rises gently from its end joint to stand KNUCKLE above the back of the hand at the knuckle
    xs1 = np.arange(W, dtype=np.float32)
    for f in fingers:
        ta_, tb_ = f.tip_x + 0.1 * (f.mcp - f.tip_x), f.mcp
        f.top = f.R + 6 + max(level[f.name] + KNUCKLE - f.R - 6, 0) * (0.4 * lin_ramp(xs1, ta_, tb_) + 0.6 * smoothstep(ta_, tb_, xs1))
        # behind the knuckle head the finger carries on as a low ridge (its extensor tendon) sinking into the back
        # of the hand, so the head drops gently behind (no round finger end) while the valleys either side stay
        f.top = f.top - (KNUCKLE + 8.0) * smoothstep(tb_, tb_ + RIDGE * f.R, xs1)
    # ... and row by row, between the fingers' centre lines (the height the floor between two of them is seen against)
    rr = np.arange(Hh, dtype=np.float32)
    jj = np.clip(np.searchsorted(rows_c, rr) - 1, 0, len(fingers) - 2)
    tt = np.clip((rr - rows_c[jj]) / (rows_c[jj + 1] - rows_c[jj]), 0, 1)[:, None]
    T_ = np.stack([f.top for f in fingers])
    top_row = T_[jj] * (1 - tt) + T_[jj + 1] * tt
    # in front of the knuckle row the floor between the finger bases sinks (the webs): the creases between the
    # fingers run on from their gaps and close towards the knuckles (shaded by the fingers either side, see WEB_AO);
    # behind the row the back of the hand carries on at the knuckles' level, so the finger ends, each closed by a
    # round end over its knuckle head, stand out as a row of bumps
    tmax = np.full((Hh, W), -1e3, np.float32)  # the highest finger at each pixel (to tell where the floor shows)
    Hf = np.full((Hh, W), -1e3, np.float32)    # the fingers, blended where they touch
    for f in fingers:
        R = f.R
        fy0, fy1, _, _ = bbox(f.mask, int(R) + 40)
        fx1 = int(min(W, f.mcp + (RIDGE + 1.2) * R + 40))
        sl = (slice(fy0, fy1), slice(0, fx1))
        X, Y = xx[sl], yy[sl]
        u, w = f.uw(Y, X)
        # the layer is the finger's own outline up to where the back of the hand starts beside it; further on its
        # edges are the re-posing's cut lines, so there the finger is a straight capsule along its axis, as wide as
        # the finger where its outline ends, closed by a round end over the knuckle head (no long tail behind it)
        near = (np.abs(Y - f.cy(X)) < 0.6 * R) & body_m[sl] & (X > f.tip_x)
        xv = float(X[near].min()) if near.any() else f.mcp - 180
        xc = int(xv - 30)
        col = np.where(f.mask[:, xc])[0]
        cw = ((col.min() + col.max()) / 2 + Y0 - f.cy(xc)) * f.cos if len(col) else 0.0
        Rw = (col.max() - col.min()) / 2 * f.cos if len(col) else R
        ua, ub = (xv - 110 - f.tip_x) / f.cos, (f.mcp + RIDGE * R - f.tip_x) / f.cos
        dc = np.hypot(u - np.clip(u, ua, ub), w - cw)  # a long round end
        caps = np.clip(Rw - dc + 0.5, 0, 1) * a_hand[sl]
        soft = np.maximum(f.alpha[sl] * (1 - smoothstep(xv - 80, xv - 15, X)), caps)
        D = fine_edt(soft, up=3)
        Dout = ndi.distance_transform_edt(soft <= 0.5).astype(np.float32)
        # towards the knuckle row the finger's sides that press on a neighbour fill out (the crease between them
        # grows shallower and fades, staying a crisp V on the way); its free side (the hand's outline) stays round
        i_ = FINGERS.index(f.name)
        side = np.clip(0.5 + w / (0.6 * R), 0, 1) * (i_ < len(FINGERS) - 1) + np.clip(0.5 - w / (0.6 * R), 0, 1) * (i_ > 0)
        D = D + GROW * R * smoothstep(f.mcp - GROW_FROM, f.mcp, X) * side
        hf = f.top[None, :fx1] * prof(D / R) - 3.0 * Dout  # falls away outside: smax leaves the rest alone
        hf = ndi.gaussian_filter(hf, (1.0, 5.0))  # along the (nearly horizontal) finger: no distance-transform ripples
        Hf[sl] = smax(Hf[sl], hf, 4.0)
        tmax[sl] = np.maximum(tmax[sl], hf)
    # the floor between the fingers: the back of the hand, sinking away in front of the knuckle row (there the
    # crease between two fingers is their own V, see GROW) and reaching the knuckles' level just behind it, so the
    # valleys between the knuckle heads close a little way behind them
    b = smoothstep(krow - PLATE_FRONT, krow + PLATE_BACK, xx)
    floor_ = smax(Hb - DIVE * (1 - b) ** 2, 0.0, 10.0)
    Hall = smax(floor_, Hf, 4.0)
    Hall = ndi.gaussian_filter(Hall, 1.2)

    # ------------------------------------------------------------ relief
    feat = np.zeros((Hh, W), np.float32)   # relief added on top of the big forms
    dark = np.ones((Hh, W), np.float32)    # albedo multiplier (knuckle skin)
    ash = np.zeros((Hh, W), np.float32)    # ashy knuckle skin weight
    nail = np.zeros((Hh, W), np.float32)   # nail plate coverage
    free = np.zeros((Hh, W), np.float32)
    lun = np.zeros((Hh, W), np.float32)
    nail_up = np.zeros((Hh, W), np.float32)  # the nails' own relief (kept out of the cavity shading: no dark outline)
    # the wrist: where the tendons gather, in the middle of the hand's rows a little before the cuff
    wx = cuff_x - 95
    wcol = np.where(a_hand[:, int(wx)] > 0.5)[0]
    wy = (wcol.min() + wcol.max()) / 2 + Y0 if len(wcol) else (Y0 + Y1) / 2
    fsoft_m = ndi.gaussian_filter(hand_m.astype(np.float32), 6.0)  # inside the hand (a knuckle reaches past its finger)
    for i, f in enumerate(fingers):
        R = f.R
        fsoft = ndi.gaussian_filter(ndi.binary_erosion(f.mask, iterations=4).astype(np.float32), 2.0)  # on this finger
        # MCP knuckle head: a rounder top on the finger's end; its skin darker and ashy, with a few fine wrinkles
        um = (f.mcp - f.tip_x) / f.cos
        sl = box(*f.at(um), 2.0 * R, 1.4 * R)
        u, w = f.uw(yy[sl], xx[sl])
        du = u - um
        dh = du + 0.1 * R
        rh = np.hypot(dh / (HEAD_R[0] * R), w / (HEAD_R[1] * R))  # < 1 on the head
        feat[sl] += relief * HEAD * (1 - 0.08 * i) * np.clip(1 - rh * rh, 0, 1) ** 2  # a rounded dome, soft at its rim
        # its skin: a few faint wrinkles behind the head and a little ash, never a dark blot (that reads as a palm)
        ln, rim, _ = knuckle_patch(du - 0.25 * R, w, 0.6 * R, 0.8 * R, 4, rng)
        ln, rim = ln * 0.4 * fsoft_m[sl], rim * fsoft_m[sl]
        feat[sl] -= relief * 0.2 * ln
        dark[sl] *= 1 - kd * 0.14 * ln
        ash[sl] = np.maximum(ash[sl], 0.3 * rim)
        # extensor tendon: a narrow, low ridge from behind the knuckle towards the wrist, gathering in a little
        p0 = np.array([f.mcp + 0.7 * R, f.cy(f.mcp)])
        p1 = np.array([wx, wy + (f.cy(f.mcp) - wy) * 0.55])
        sl = box((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, abs(p1[0] - p0[0]) / 2 + 80, abs(p1[1] - p0[1]) / 2 + 80)
        X, Y = xx[sl], yy[sl]
        seg = p1 - p0
        t = np.clip(((X - p0[0]) * seg[0] + (Y - p0[1]) * seg[1]) / (seg @ seg), 0, 1)
        dist = np.hypot(X - (p0[0] + t * seg[0]), Y - (p0[1] + t * seg[1]))
        env = smoothstep(0.0, 0.3, t) * (1 - smoothstep(0.4, 0.85, t))
        feat[sl] += relief * CFG["tendon"] * np.exp(-(dist / 24.0) ** 2) * env * (1.0, 1.0, 0.85, 0.6)[i]
        # knuckle patches over the PIP and DIP joints (the owner's photo): a raised, lighter centre in an ashy rim of
        # broken wrinkle lines across the finger; the DIP smaller and fainter
        ps = 0.85 if f.name == "pinky" else 1.0
        for uj, a_, b_, n_, g in ((f.pip, 0.55 * R * ps, 0.8 * R * ps, 9, 1.0), (f.dip, 0.36 * R, 0.58 * R, 6, 0.6)):
            r = 1.3 * max(a_, b_)
            sl = box(*f.at(uj), r, r)
            u, w = f.uw(yy[sl], xx[sl])
            ln, rim, cen = knuckle_patch(u - uj, w, a_, b_, n_, rng)
            on = fsoft[sl]
            ln, rim, cen = ln * on, rim * on, cen * on
            feat[sl] += relief * g * (PATCH["lift"] * cen - PATCH["groove"] * ln)
            dark[sl] *= (1 - kd * g * PATCH["line"] * ln) * (1 - kd * g * PATCH["rim"] * rim) * (1 + g * PATCH["light"] * cen)
            ash[sl] = np.maximum(ash[sl], g * np.maximum(rim, 0.5 * cen))
        # a long nail plate on the distal phalanx (kept clear of the end joint), proportions a little per finger
        ln_k, wd_k = {"index": (1.0, 1.0), "middle": (1.05, 1.02), "ring": (0.97, 0.98), "pinky": (0.9, 0.95)}[f.name]
        a1 = min(CFG["nail_len"] * ln_k * R, f.dip - 0.42 * R)
        sl = box(*f.at(0.8 * R), 2.2 * R, 1.6 * R)
        u, w = f.uw(yy[sl], xx[sl])
        inner = ndi.gaussian_filter(ndi.binary_erosion(f.mask[sl], iterations=6).astype(np.float32), 1.0)
        cov, rel, fr_, lu_, ins = nail_relief(u, w, inner, R, 0.08 * R, a1, 0.62 * wd_k)
        ins_soft = ndi.gaussian_filter(ins, 6.0)
        nail[sl] = np.maximum(nail[sl], cov)
        free[sl] = np.maximum(free[sl], fr_)
        lun[sl] = np.maximum(lun[sl], lu_)
        # the plate keeps the finger's cylinder instead of following the rounded fingertip: a flat, oblong nail
        # (its highlight a streak along it, not a spot) whose free edge stands a little above the tip; smooth, so
        # no crease (and no gloss arc) where the tip starts to round off
        over = (R + 6) * prof(1 - np.abs(w) / R) - Hall[sl]
        lift = 0.2 * R * np.tanh(6.0 * np.logaddexp(0, over / 6.0) / (0.2 * R))
        lift = ndi.gaussian_filter(lift, 4.0) * ins_soft  # rounded off at the plate's edge (no dark outline)
        feat[sl] += rel + lift
        nail_up[sl] += rel + lift
    Hs = Hall + feat
    if dbg is not None:
        dbg.update(Hall=Hall, feat=feat, dark=dark.copy(), ash=ash, Y0=Y0, fingers=fingers)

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

    def crease_occlusion(Hf, L=61, scale=45.0):
        """Grooves running along the hand (between the fingers, between the knuckle heads) are shaded by the
        forms on both sides of them: depth below the lower of the highest points within L px above and below.
        One-sided, so convex edges (the silhouette) are not darkened."""
        up = ndi.maximum_filter1d(Hf, L, axis=0, origin=L // 2)
        dn = ndi.maximum_filter1d(Hf, L, axis=0, origin=-(L // 2))
        depth = ndi.gaussian_filter(np.clip(np.minimum(up, dn) - Hf, 0, None), 4.0)
        return np.exp(-depth / scale)

    ramp = skin_ramp(src)
    fall = np.broadcast_to(1 + CFG["falloff"] * ((kx_mid - 360) - xr) / 1000, (Hh, W))  # the render's light falls off to the wrist
    N = normals(Hs)
    diff, spec = shade(N, fall)
    # the grooves between the finger bases are shaded where the back of the hand fills them (behind the webs, up to
    # the knuckles); in front, between the fingers, the render-like crease lines are dark enough as they are
    zone = smoothstep(krow - GROW_FROM - 80, krow - GROW_FROM, xx) * (1 - smoothstep(krow + 20, krow + 140, xx))
    ao = occlusion(Hs - nail_up) * (1 - (1 - crease_occlusion(Hall)) * zone)
    # where the floor between the finger bases shows (it stands above the fingers either side), it is shaded by
    # how far it lies below their tops: the creases end in dark points, with no glint where the floor rises
    shows = smoothstep(-6.0, 6.0, floor_ - tmax) * (1 - smoothstep(krow + 40, krow + 160, xx)) * (xx > plate_x0)
    shows = ndi.gaussian_filter(shows.astype(np.float32), 3.0)
    ao *= 1 - (1 - np.exp(-np.clip(top_row - floor_, 0, None) / WEB_AO)) * shows
    ao *= 1 - 0.30 * np.exp(-ndi.distance_transform_edt(~cuff) / 20.0)  # the cuff shades the wrist a little
    Lskin = np.clip(diff * CFG["albedo"] * dark * ao + spec * ao, 0.02, 0.66)

    # the render's own wrist next to the cuff, along the cuff's curved rim: its shading (the narrowing into the
    # cuff, the cuff's contact shadow) without its pores (those come back with the grain), tone-matched row by row
    # to the relit skin where the band starts so there is no step
    Lr = masked_blur((body[..., :3] @ LUMA)[..., None], body_m & ~cuff, 3)[..., 0]
    e0 = edge_col - WRIST_BAND[0]
    wband = smoothstep(e0, edge_col - WRIST_BAND[1], xx) * (body_m & ~cuff)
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
    hm = a_hand > 0
    col[hm] = apply_ramp(Lskin[hm], ramp)
    col[hm] = ashen(ashen(col[hm], 1.0, DORSAL), ash[hm])  # dorsal skin a little ashy, the knuckles more

    # nails: paler and pinker than the skin, glossy (a broad satin sheen and a bright streak along the plate), a
    # pale half-moon at the cuticle and a nearly white free edge; their tone is set by chroma and structure rather
    # than by brightness: softly capped at the skin's own highlight level so they never become the brightest
    # spots once the metal skins stretch the luminance (only the thin gloss streak reaches the skin's top tones)
    sk_ = Lskin[hand_m & ~cuff & (nail < 0.05)]
    skin_hi, skin_top = float(np.quantile(sk_, 0.92)), float(np.quantile(sk_, 0.985))

    hv_n = np.array([-0.2, 0.32, 1.0], np.float32)
    hv_n /= np.linalg.norm(hv_n)  # the nails' gloss: a sharper highlight from a light nearer the viewer

    def soft_cap(x, knee, top):
        return np.where(x > knee, knee + (top - knee) * np.tanh((x - knee) / (top - knee)), x)

    def nail_colour(N_, fall_, occ, fr, lu, g):
        nd, ns = shade(N_, fall_, ks_mul=0.5, sp_mul=0.6)   # broad satin sheen
        gl = np.clip(N_[0] * hv_n[0] + N_[1] * hv_n[1] + N_[2] * hv_n[2], 1e-6, 1) ** 110  # glossy streak
        base = soft_cap(nd * CFG["albedo"] * NAIL_ALB * (1 + 0.18 * lu) + ns, 0.7 * skin_hi, 1.02 * skin_hi)
        base = base + fr * (1.06 * skin_top - base) * 0.85  # the free edge: lighter, up to the skin's top tones
        Ln = soft_cap(base + 0.5 * gl * fall_, 0.98 * skin_top, 1.22 * skin_top)
        Ln = Ln * occ * (1 + 0.35 * CFG["grain"] * g)
        ch = NAIL_RGB / (NAIL_RGB @ LUMA)
        cf = FREE_RGB / (FREE_RGB @ LUMA)
        cl = LUNULA_RGB / (LUNULA_RGB @ LUMA)
        chroma = ch[None] * (1 - fr[:, None]) + cf[None] * fr[:, None]
        chroma = chroma * (1 - lu[:, None]) + cl[None] * lu[:, None]
        return Ln[:, None] * chroma

    on = (nail > 0) & (a_hand > 0)
    ncol = nail_colour([n[on] for n in N], fall[on], ao[on], free[on], lun[on], grain[on])
    col[on] = col[on] * (1 - nail[on][:, None]) + ncol * nail[on][:, None]

    # ------------------------------------------------------------ thumb (tucked behind the hand)
    ty0, ty1, tx0, tx1 = bbox(ta > 0.01, 40)
    T = (slice(ty0, ty1), slice(tx0, tx1))  # the thumb's own window
    tat = ta[T]
    Rt = tf.R * 0.95
    u, w = tf.uw(yy[T], xx[T])
    tinner = ndi.gaussian_filter(ndi.binary_erosion(tat > 0.5, iterations=5).astype(np.float32), 1.0)
    tcov, trel, tfree, tlun, _ = nail_relief(u, w, tinner, tf.R, 0.08 * tf.R, 1.2 * tf.R, 0.42, wc=-0.38)
    Ht = ndi.gaussian_filter(Rt * prof(fine_edt(tat, up=3) / Rt), (1.2, 6.0)) + trel  # along the thumb: no ripples
    # faint wrinkles over the thumb's IP joint (on its back, the nail's side), like a finger's DIP but wider
    tln, trim, tcen = knuckle_patch(u - THUMB_IP * tf.R, w + 0.3 * tf.R, 0.4 * tf.R, 0.7 * tf.R, 6, rng)
    ton = tinner * (1 - tcov)
    tln, trim, tcen = tln * ton, trim * ton, tcen * ton
    g = THUMB_IP_GAIN
    Ht = Ht + relief * g * (PATCH["lift"] * tcen - PATCH["groove"] * tln)
    tdark = (1 - kd * g * PATCH["line"] * tln) * (1 - kd * g * PATCH["rim"] * trim) * (1 + g * PATCH["light"] * tcen)
    Nt = normals(Ht)
    tdiff, tspec = shade(Nt, fall[T])
    tocc = (1 - 0.55 * blur(body_m.astype(np.float32), 22)[T]) * occlusion(Ht)
    Lt = np.clip((tdiff * CFG["albedo"] * tdark + tspec) * tocc, 0.02, 0.66) * (1 + CFG["grain"] * grain[T])
    tc = ashen(ashen(apply_ramp(Lt, ramp), 1.0, DORSAL), g * np.maximum(trim, 0.5 * tcen))
    on = tcov > 0
    tc[on] = tc[on] * (1 - tcov[on][:, None]) + nail_colour([n[on] for n in Nt], fall[T][on], tocc[on], tfree[on], tlun[on], grain[T][on]) * tcov[on][:, None]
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
    # the source render's interior alpha has faint specks (a few 1/255 below opaque): the hand is solid inside
    solid = ndi.binary_erosion(o[..., 3] > 0.5, iterations=3) & (o[..., 3] > 0.95) & ~cuff  # (the cuff as rendered)
    o[..., 3] = np.where(solid, 1.0, o[..., 3])
    if dbg is not None:
        dbg.update(Lskin=Lskin, ao=ao, diff=diff, spec=spec, col=col, grain=grain, nail=nail, free=free, lun=lun,
                   skin_hi=skin_hi, skin_top=skin_top)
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


def pair(one, edge=0.018, lift=0.085, dark=0.74):
    """Two hands pressed palm to palm, seen from the side (the owner's photo): the far hand sits right behind the
    near one, so only a thin, crisp edge of it shows along the top and round the fingertips, and its thumb peeks
    clearly above the near thumb (two thumbs on top).

    `one`: the guard sprite (horizontal: fingers left, thumb on top, cuff right). The far hand is the same sprite,
    crisp (no blur, no drop shadow), shaded darker as it sits behind (`dark`) and a little more where the near hand
    meets it (a narrow contact shadow on the far hand only); it sits `edge` (fraction of the sprite's height) up and
    to the left, and the columns over the thumb are lifted a further `lift`, so its thumb clears the near thumb.
    Returns (canvas, (x, y) of the near hand on it)."""
    W, H = one.size
    a = arr(one)
    m = a[..., 3] > 0.5
    xs = np.arange(W, dtype=np.float32)
    has = m.any(0)
    top = np.where(has, m.argmax(0), H).astype(np.float32)
    left, right = int(np.where(has)[0].min()), int(np.where(has)[0].max())
    # the thumb's tip: the first column (from the fingertips) whose top is well above the fingers' top edge (the
    # index finger's, the highest top over the first quarter of the hand)
    y_f = float(top[left:left + int(0.25 * (right - left))].min())
    tip = np.where(has & (top < y_f - 0.06 * H) & (xs > left))[0]
    x_t = float(tip.min()) if len(tip) else left + 0.4 * (right - left)
    e, L = round(edge * H), lift * H
    bump = smoothstep(x_t - 0.01 * H, x_t + 0.05 * H, xs) * (1 - smoothstep(x_t + 0.3 * W, x_t + 0.6 * W, xs))
    pad = int(np.ceil(e + L)) + 2
    far = np.zeros((H + pad, W, 4), np.float32)
    far[pad:] = a
    far = shear(far, -(e + L * bump))  # per column, up
    far[..., :3] *= dark
    canvas_w = W + e
    out = np.zeros((H + pad, canvas_w, 4), np.float32)
    out[:, :W] = far  # the far hand, `e` px left of the near one
    near = np.zeros_like(out)
    near[pad:, e:] = a
    # contact shadow: the far hand darkens a few px from the near hand's outline (on the far hand only)
    d = ndi.distance_transform_edt(near[..., 3] < 0.5).astype(np.float32)
    out[..., :3] *= (1 - 0.45 * np.exp(-d / (0.008 * H)))[..., None]
    na = near[..., 3:4]
    rgb = near[..., :3] * na + out[..., :3] * out[..., 3:4] * (1 - na)
    al = na + out[..., 3:4] * (1 - na)
    res = np.concatenate([rgb / np.maximum(al, 1e-4), al], -1)
    return img(res), (e, pad)


def previews(one, out_dir, tag=""):
    """Full-res PNG, a game-scale sheet (one hand + pair, ~330 px tall) and a 1:2 zoom, on the app's navy."""
    os.makedirs(out_dir, exist_ok=True)
    a = one.getchannel("A").point(lambda v: 255 if v > 12 else 0).getbbox()
    crop = one.crop((a[0] - 30, a[1] - 70, a[2] + 10, a[3] + 20))
    crop.save(os.path.join(out_dir, f"one{tag}.png"))
    p, _ = pair(crop)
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
