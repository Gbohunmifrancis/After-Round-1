"""A small painterly 2D toolkit for the region scenes and the journey map: masks drawn supersampled with PIL,
vertical gradients, painterly noise, additive glows, fog bands, stars and rim-lit silhouettes. Sculpted props
(rendered with sculpt.py) are composited on top for depth and to match the clay characters."""
import math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as ndi
from sculpt import hexc, ramp, fbm, smoothstep, bez, F32

SS = 2


class Mask:
    def __init__(self, W, H):
        self.W, self.H = W, H
        self.im = Image.new("L", (W * SS, H * SS), 0); self.d = ImageDraw.Draw(self.im)

    def _p(self, pts): return [(x * SS, y * SS) for x, y in pts]

    def poly(self, pts, fill=255): self.d.polygon(self._p(pts), fill=fill); return self

    def ellipse(self, cx, cy, rx, ry, fill=255):
        self.d.ellipse(((cx - rx) * SS, (cy - ry) * SS, (cx + rx) * SS, (cy + ry) * SS), fill=fill); return self

    def circle(self, cx, cy, r, fill=255): return self.ellipse(cx, cy, r, r, fill)

    def rect(self, x0, y0, x1, y1, fill=255, r=0):
        if r: self.d.rounded_rectangle((x0 * SS, y0 * SS, x1 * SS, y1 * SS), r * SS, fill=fill)
        else: self.d.rectangle((x0 * SS, y0 * SS, x1 * SS, y1 * SS), fill=fill)
        return self

    def line(self, pts, width, fill=255, caps=True):
        P = self._p(pts); self.d.line(P, fill=fill, width=max(1, int(width * SS)), joint="curve")
        if caps:
            r = width * SS / 2
            for x, y in (P[0], P[-1]): self.d.ellipse((x - r, y - r, x + r, y + r), fill=fill)
        return self

    def a(self, blur=0.0):
        im = self.im.resize((self.W, self.H), Image.BOX)
        if blur: im = im.filter(ImageFilter.GaussianBlur(blur))
        return np.asarray(im, F32) / 255


class Paint:
    def __init__(self, W, H, seed=0):
        self.W, self.H = W, H
        self.img = np.zeros((H, W, 3), F32)
        self.alpha = np.ones((H, W), F32)
        yy, xx = np.mgrid[0:H, 0:W].astype(F32)
        self.X, self.Y = xx + 0.5, yy + 0.5
        self.rng = np.random.default_rng(seed)

    def M(self): return Mask(self.W, self.H)

    def vgrad(self, stops, y0=0, y1=None, x=None):
        y1 = self.H if y1 is None else y1
        t = np.clip((self.Y - y0) / max(1, (y1 - y0)), 0, 1)
        return ramp(t, stops)

    def tex(self, base, amount=0.06, cells=(120, 40, 12, 4), seed=None):
        """Painterly variation: multiply a colour (or colour array) by smooth noise."""
        rng = np.random.default_rng(seed) if seed is not None else self.rng
        n = fbm((self.H, self.W), rng, cells=cells)
        col = base if isinstance(base, np.ndarray) else np.broadcast_to(hexc(base), (self.H, self.W, 3))
        return col * (1 + amount * n)[..., None]

    def fill(self, m, col, op=1.0, tex=0.05):
        if isinstance(col, str): col = self.tex(col, tex)
        m = np.clip(m * op, 0, 1)[..., None]
        self.img = self.img * (1 - m) + col * m

    def add(self, m, col, k=1.0):
        self.img = self.img + np.clip(m, 0, None)[..., None] * hexc(col)[None, None] * k

    def glow(self, x, y, r, col, k=1.0, p=2.0):
        d = np.hypot(self.X - x, self.Y - y) / r
        self.add(np.exp(-d ** p * 2.2), col, k)

    def fog(self, y0, y1, col, k=0.5, m=None):
        t = smoothstep(y0, y1, self.Y) if y1 > y0 else 1 - smoothstep(y1, y0, self.Y)
        t = t * k * (1 if m is None else m)
        self.img = self.img * (1 - t[..., None]) + hexc(col)[None, None] * t[..., None]

    def stars(self, n, y_max, col="#fff6e0", k=1.0, sizes=(0.6, 1.8), x0=0, x1=None):
        x1 = x1 or self.W
        m = self.M()
        for _ in range(n):
            x, y = self.rng.uniform(x0, x1), self.rng.uniform(0, y_max) ** 1.0
            m.circle(x, y, self.rng.uniform(*sizes))
        a = m.a()
        self.add(a * (1 - smoothstep(y_max * 0.5, y_max, self.Y)), col, k)
        self.add(ndi.gaussian_filter(a, 2.5) * (1 - smoothstep(y_max * 0.5, y_max, self.Y)), col, 0.8 * k)

    def silhouette(self, m, top, bottom=None, rim=None, rim_k=0.6, rim_dir=(-1, -1), tex=0.08):
        """A layer with a vertical gradient and a light rim along its lit edge."""
        col = top if isinstance(top, np.ndarray) else (self.vgrad([top, bottom], *self._extent(m)) if bottom else top)
        self.fill(m, col if isinstance(col, np.ndarray) and col.ndim == 3 else col, tex=tex)
        if rim:
            dx, dy = rim_dir
            sh = ndi.shift(m, (-dy * 2.5, -dx * 2.5), order=1, mode="nearest")
            edge = np.clip(m - sh, 0, 1)
            self.add(ndi.gaussian_filter(edge, 0.8), rim, rim_k)

    def _extent(self, m):
        ys = np.where(m.max(1) > 0.5)[0]
        return (float(ys.min()), float(ys.max())) if len(ys) else (0, self.H)

    def ridge(self, y, amp, cells, seed, x0=0, x1=None):
        """A hill/ridge line as a polygon (bottom-closed)."""
        x1 = x1 or self.W
        rng = np.random.default_rng(seed)
        xs = np.linspace(x0 - 20, x1 + 20, 200)
        n = np.zeros_like(xs)
        for c, a in zip(cells, (1, 0.5, 0.25, 0.12)):
            ph = rng.uniform(0, 6.28); n += a * np.sin(xs / c + ph) + a * 0.5 * np.sin(xs / (c * 0.37) + ph * 2)
        ys = y - amp * n / 1.5
        return [(float(a), float(b)) for a, b in zip(xs, ys)] + [(x1 + 20, self.H + 10), (x0 - 20, self.H + 10)]

    def over(self, im, x=0, y=0):
        """Composite an RGBA PIL image (e.g. a sculpted prop)."""
        a = np.asarray(im, F32) / 255
        h, w = a.shape[:2]
        x0, y0 = max(0, x), max(0, y); x1, y1 = min(self.W, x + w), min(self.H, y + h)
        if x1 <= x0 or y1 <= y0: return
        sub = a[y0 - y:y1 - y, x0 - x:x1 - x]
        al = sub[..., 3:4]
        self.img[y0:y1, x0:x1] = self.img[y0:y1, x0:x1] * (1 - al) + sub[..., :3] * al

    def grain(self, k=0.025):
        self.img = self.img + (self.rng.standard_normal(self.img.shape[:2]).astype(F32) * k)[..., None]

    def vignette(self, k=0.35):
        d = np.hypot((self.X - self.W / 2) / (self.W / 2), (self.Y - self.H / 2) / (self.H / 2))
        self.img = self.img * (1 - k * smoothstep(0.6, 1.45, d))[..., None]

    def image(self):
        c = np.clip(self.img, 0, None)
        c = c / (1 + 0.25 * np.clip(c - 0.9, 0, None))
        return Image.fromarray((np.clip(c, 0, 1) * 255 + 0.5).astype(np.uint8), "RGB")
