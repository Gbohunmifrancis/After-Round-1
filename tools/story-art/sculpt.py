"""A small 2.5D sculpting + relighting engine for the Story Mode art.

Everything is a height field (like tools/armory/duel_pose.py): shapes are drawn as masks and *inflated* into
rounded clay forms (distance transform -> circular profile), or added as analytic domes, then stacked, embossed or
carved. Each pixel also carries a material (albedo, specular, shininess, metalness, subsurface, emission).
`render()` derives normals from the height field and shades it: a warm key light with heightfield cast shadows,
a cool fill, a coloured rim light, a sky/ground ambient, multi-scale cavity occlusion, wrap + red-shifted
subsurface for clay, Blinn-Phong highlights and an environment reflection for metals, plus bloom for glows.

Coordinates are in output pixels; the canvas renders at `ss`x and box-downsamples for clean edges.
"""
import math
import numpy as np
from scipy import ndimage as ndi
from PIL import Image, ImageDraw, ImageFont

F32 = np.float32


def hexc(h):
    if isinstance(h, (tuple, list, np.ndarray)):
        return np.asarray(h, F32)
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], F32) / 255


def mix(a, b, t):
    return a + (b - a) * t


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def ramp(L, stops):
    cols = np.stack([hexc(s) for s in stops]); xs = np.linspace(0, 1, len(stops))
    out = np.empty(np.shape(L) + (3,), F32)
    for c in range(3):
        out[..., c] = np.interp(L, xs, cols[:, c])
    return out


def fbm(shape, rng, cells=(96, 32, 10, 3), amps=(1.0, 0.5, 0.25, 0.12)):
    """Smooth fractal noise, roughly in [-1, 1]."""
    h, w = shape
    out = np.zeros(shape, F32)
    for cell, amp in zip(cells, amps):
        gh, gw = max(2, h // cell + 3), max(2, w // cell + 3)
        g = rng.standard_normal((gh, gw)).astype(F32)
        up = np.asarray(Image.fromarray(g, "F").resize((gw * cell, gh * cell), Image.BICUBIC))
        out += amp * up[cell:cell + h, cell:cell + w]
    return out / sum(amps)


def M(color, spec=0.22, shine=22.0, metal=0.0, sss=0.35, grain=0.0, mottle=0.0):
    """A material. `color` is a hex string or an (h, w, 3) albedo texture at the canvas' internal resolution."""
    return dict(color=color, spec=spec, shine=shine, metal=metal, sss=sss, grain=grain, mottle=mottle)


# ready-made materials
def clay(c, **k):
    return M(c, **({"spec": 0.16, "shine": 14, "sss": 0.45, "grain": 0.35, "mottle": 0.05} | k))


def glaze(c, **k):
    return M(c, **({"spec": 0.55, "shine": 70, "sss": 0.2, "grain": 0.05} | k))


def metal(c, **k):
    return M(c, **({"spec": 0.85, "shine": 48, "metal": 1.0, "sss": 0.0, "grain": 0.12, "mottle": 0.06} | k))


def wood(c, **k):
    return M(c, **({"spec": 0.25, "shine": 26, "sss": 0.1, "grain": 0.25, "mottle": 0.12} | k))


def cloth(c, **k):
    return M(c, **({"spec": 0.06, "shine": 8, "sss": 0.25, "grain": 0.5, "mottle": 0.04} | k))


class Pen:
    """PIL drawing at the canvas' internal resolution, in output-pixel coordinates."""

    def __init__(self, cv):
        self.cv = cv
        self.im = Image.new("L", (cv.w, cv.h), 0)
        self.d = ImageDraw.Draw(self.im)

    def _p(self, pts):
        s = self.cv.s
        return [(x * s, y * s) for x, y in pts]

    def ellipse(self, cx, cy, rx, ry, fill=255):
        s = self.cv.s; self.d.ellipse(((cx - rx) * s, (cy - ry) * s, (cx + rx) * s, (cy + ry) * s), fill=fill); return self

    def circle(self, cx, cy, r, fill=255):
        return self.ellipse(cx, cy, r, r, fill)

    def poly(self, pts, fill=255):
        self.d.polygon(self._p(pts), fill=fill); return self

    def rect(self, x0, y0, x1, y1, fill=255, r=0):
        s = self.cv.s
        if r: self.d.rounded_rectangle((x0 * s, y0 * s, x1 * s, y1 * s), r * s, fill=fill)
        else: self.d.rectangle((x0 * s, y0 * s, x1 * s, y1 * s), fill=fill)
        return self

    def line(self, pts, width, fill=255, caps=True):
        s = self.cv.s; P = self._p(pts)
        self.d.line(P, fill=fill, width=max(1, int(round(width * s))), joint="curve")
        if caps:
            r = width * s / 2
            for x, y in (P[0], P[-1]):
                self.d.ellipse((x - r, y - r, x + r, y + r), fill=fill)
        return self

    def arc(self, cx, cy, rx, ry, a0, a1, width, fill=255, n=64):
        pts = [(cx + rx * math.cos(math.radians(a)), cy + ry * math.sin(math.radians(a))) for a in np.linspace(a0, a1, n)]
        return self.line(pts, width, fill)

    def text(self, x, y, txt, font, fill=255, anchor="mm"):
        f = font.font_variant(size=int(font.size * self.cv.s))
        self.d.text((x * self.cv.s, y * self.cv.s), txt, font=f, fill=fill, anchor=anchor); return self

    def a(self, soft=0.6):
        m = np.asarray(self.im, F32) / 255
        return ndi.gaussian_filter(m, soft * self.cv.s / 2) if soft else m


def bez(p0, p1, p2, p3=None, n=40):
    """Quadratic (3 points) or cubic (4 points) Bezier as a point list."""
    t = np.linspace(0, 1, n)[:, None]
    p0, p1, p2 = np.array(p0, F32), np.array(p1, F32), np.array(p2, F32)
    if p3 is None:
        pts = (1 - t) ** 2 * p0 + 2 * (1 - t) * t * p1 + t * t * p2
    else:
        p3 = np.array(p3, F32)
        pts = (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t * t * p2 + t ** 3 * p3
    return [tuple(map(float, q)) for q in pts]


class Sculpt:
    def __init__(self, W, H, ss=2, seed=0):
        self.W, self.H, self.s = W, H, ss
        self.w, self.h = W * ss, H * ss
        sh = (self.h, self.w)
        self.Z = np.zeros(sh, F32)
        self.A = np.zeros(sh + (3,), F32)
        self.spec = np.zeros(sh, F32); self.shine = np.full(sh, 20, F32); self.metal = np.zeros(sh, F32)
        self.sss = np.zeros(sh, F32); self.grain = np.zeros(sh, F32); self.mottle = np.zeros(sh, F32)
        self.E = np.zeros(sh + (3,), F32)
        self.alpha = np.zeros(sh, F32)
        yy, xx = np.mgrid[0:self.h, 0:self.w].astype(F32)
        self.X = (xx + 0.5) / ss; self.Y = (yy + 0.5) / ss
        self.rng = np.random.default_rng(seed)

    # ------------------------------------------------------------------ shape generators -> (height, coverage)
    def pen(self):
        return Pen(self)

    def _sl(self, x0, y0, x1, y1):
        s = self.s
        return (slice(max(0, int(y0 * s) - 2), max(0, min(self.h, int(math.ceil(y1 * s)) + 2))),
                slice(max(0, int(x0 * s) - 2), max(0, min(self.w, int(math.ceil(x1 * s)) + 2))))

    def dome(self, cx, cy, rx, ry, h, rot=0.0, p=0.5):
        r = max(rx, ry); sl = self._sl(cx - r, cy - r, cx + r, cy + r)
        c, s = math.cos(rot), math.sin(rot)
        dx, dy = self.X[sl] - cx, self.Y[sl] - cy
        u = (dx * c + dy * s) / rx; v = (-dx * s + dy * c) / ry
        q = 1 - u * u - v * v
        cov = np.clip(q * min(rx, ry) * self.s / 2 + 0.5, 0, 1)
        return h * np.clip(q, 0, None) ** p, cov, sl

    def bump(self, cx, cy, rx, ry, h, rot=0.0, p=1.6):
        """A relief bump with a smooth (zero-slope) edge, for embossing/carving onto a surface."""
        r = max(rx, ry); sl = self._sl(cx - r, cy - r, cx + r, cy + r)
        c, s = math.cos(rot), math.sin(rot)
        dx, dy = self.X[sl] - cx, self.Y[sl] - cy
        u = (dx * c + dy * s) / rx; v = (-dx * s + dy * c) / ry
        q = np.clip(1 - u * u - v * v, 0, None)
        return h * q ** p, (q > 0).astype(F32), sl

    def inflate(self, m, r=None, h=None, p=0.5, soft=1.0):
        """Mask -> rounded form. r = edge radius (None: dome over the whole shape); h = height (default r)."""
        ys, xs = np.where(m > 0.004)
        if len(ys) == 0:
            sl = (slice(0, 1), slice(0, 1)); return np.zeros((1, 1), F32), m[sl], sl
        pad = int(3 * (soft * self.s / 2 + 0.06 * (r or 50) * self.s)) + 4
        sl = (slice(max(0, ys.min() - pad), min(self.h, ys.max() + pad + 1)), slice(max(0, xs.min() - pad), min(self.w, xs.max() + pad + 1)))
        mc = m[sl]
        d = ndi.distance_transform_edt(np.pad(mc > 0.5, 1)).astype(F32)[1:-1, 1:-1] / self.s
        R = r if r is not None else max(1e-3, float(d.max()))
        t = np.clip(d / R, 0, 1)
        z = (h if h is not None else R) * (1 - (1 - t) ** 2) ** p
        if soft: z = ndi.gaussian_filter(z, soft * self.s / 2 + 0.06 * R * self.s, mode="constant")
        return z, mc, sl

    def snake(self, pts, radii, flat=1.0):
        """A tapered round tube along a polyline (analytic). radii: one per point (or a number).
        Returns (height, coverage, slice); self.last_t holds the arc-length parameter 0..1 of the nearest centre point."""
        pts = np.asarray(pts, F32)
        rad = np.broadcast_to(np.asarray(radii, F32), (len(pts),))
        seg = np.hypot(*np.diff(pts, axis=0).T); cum = np.concatenate([[0], np.cumsum(seg)]); tot = cum[-1] + 1e-6
        x0, x1 = pts[:, 0].min() - rad.max() - 2, pts[:, 0].max() + rad.max() + 2
        y0, y1 = pts[:, 1].min() - rad.max() - 2, pts[:, 1].max() + rad.max() + 2
        s = self.s
        sl = self._sl(x0, y0, x1, y1)
        X, Y = self.X[sl], self.Y[sl]
        z = np.zeros_like(X); t = np.zeros_like(X); c = np.zeros_like(X)
        for i in range(len(pts) - 1):
            ax, ay = pts[i]; bx, by = pts[i + 1]
            dx, dy = bx - ax, by - ay; L2 = dx * dx + dy * dy + 1e-9
            u = np.clip(((X - ax) * dx + (Y - ay) * dy) / L2, 0, 1)
            dist = np.hypot(X - ax - u * dx, Y - ay - u * dy)
            r = rad[i] + (rad[i + 1] - rad[i]) * u
            hh = np.sqrt(np.clip(r * r - dist * dist, 0, None)) * flat
            better = hh > z
            z = np.where(better, hh, z); t = np.where(better, (cum[i] + u * seg[i]) / tot, t)
            c = np.maximum(c, np.clip((r - dist) * s + 0.5, 0, 1))
        T = np.zeros_like(self.X); T[sl] = t
        self.last_t = T
        return z, c, sl

    def tube(self, pts, width, h=None, soft=0.6):
        m = self.pen().line(pts, width).a(soft)
        return self.inflate(m, width / 2, h)

    # ------------------------------------------------------------------ composition
    def put(self, zm, mat, mode="max", base=0.0, k=0.0, paint=True):
        """mode 'max': stack a form standing on `base` (number, full-size array, or 'surf' = the current surface);
        'add': emboss onto the surface; 'sub': carve into it. Returns the full-size paint weight."""
        if len(zm) == 3: z, m, sl = zm
        else: (z, m), sl = zm, (slice(None), slice(None))
        Zs = self.Z[sl]
        if isinstance(base, str): base = Zs.copy()
        elif isinstance(base, np.ndarray) and base.shape == self.Z.shape: base = base[sl]
        if mode == "max":
            tgt = base + z
            if k > 0:
                hh = np.clip(0.5 + 0.5 * (tgt - Zs) / k, 0, 1)
                new = mix(Zs, tgt, hh) + k * hh * (1 - hh)
            else:
                new = np.maximum(Zs, tgt)
            wv = m * smoothstep(-0.3, 0.6, tgt - Zs)
            self.Z[sl] = Zs + m * (new - Zs)
            self.alpha[sl] = np.maximum(self.alpha[sl], m)
        elif mode == "add":
            self.Z[sl] = Zs + z * m
            wv = m * smoothstep(0.0, 0.5, z)
            self.alpha[sl] = np.maximum(self.alpha[sl], wv)
        elif mode == "sub":
            self.Z[sl] = Zs - z * m
            wv = m * smoothstep(0.0, 0.5, z)
        else:
            raise ValueError(mode)
        if paint and mat is not None:
            self.paint(wv, mat, sl)
        full = np.zeros_like(self.Z); full[sl] = wv
        return full

    def paint(self, w, mat, sl=None):
        if sl is None:
            ys, xs = np.where(w > 1e-4)
            if len(ys) == 0: return
            sl = (slice(ys.min(), ys.max() + 1), slice(xs.min(), xs.max() + 1)); w = w[sl]
        w = np.clip(w, 0, 1)
        col = mat["color"]
        col = col[sl] if isinstance(col, np.ndarray) and col.ndim == 3 else hexc(col)[None, None, :]
        A = self.A[sl]; A += w[..., None] * (col - A)
        for k in ("spec", "shine", "metal", "sss", "grain", "mottle"):
            arr = getattr(self, k)[sl]; arr += w * (mat[k] - arr)

    def glow(self, w, color, strength=1.0):
        self.E = self.E + np.clip(w, 0, 1)[..., None] * hexc(color)[None, None, :] * strength

    def cut(self, m):
        """Remove coverage (holes in the silhouette)."""
        self.alpha = self.alpha * (1 - np.clip(m, 0, 1))

    # ------------------------------------------------------------------ shading
    def render(self, key=(-0.5, -0.62, 0.6), key_col="#fff1dc", key_i=1.05, fill=(0.75, 0.05, 0.65), fill_col="#9fb4ff",
               fill_i=0.28, rim_dir=(0.8, -0.45), rim_col="#7fd8ff", rim_i=0.55, sky="#5a6aa8", ground="#6a4630", amb_i=0.42,
               shadow=0.75, ao=1.0, bloom=1.0, sss_col="#ff5a2a", bump=1.0, exposure=1.0):
        s = self.s; rng = np.random.default_rng(7)
        Z = self.Z.copy()
        # surface grain (clay pores / cloth weave) and albedo mottle
        if self.grain.max() > 0:
            Z += self.grain * fbm(Z.shape, rng, cells=(6 * s, 2 * s), amps=(1.0, 0.6)) * 0.35 * bump
        Z = ndi.gaussian_filter(Z, 0.55 * s)
        A = self.A.copy()
        if self.mottle.max() > 0:
            A *= (1 + self.mottle * fbm(Z.shape, rng, cells=(40 * s, 12 * s, 4 * s)) * 1.6)[..., None]
        gy, gx = np.gradient(Z * s)
        nz = 1 / np.sqrt(gx * gx + gy * gy + 1); nx = -gx * nz; ny = -gy * nz

        def unit(v):
            v = np.array(v, F32); return v / np.linalg.norm(v)
        L = unit(key); Fd = unit(fill)
        ndl = nx * L[0] + ny * L[1] + nz * L[2]
        wrap = 0.35
        diff = np.clip((ndl + wrap) / (1 + wrap), 0, 1)
        # heightfield cast shadow towards the key light
        sh = np.ones_like(Z)
        if shadow > 0:
            lxy = np.array([L[0], L[1]]); ln = np.linalg.norm(lxy); dx, dy = lxy / ln; tanel = L[2] / ln
            Zi = Z * s
            occ = np.zeros_like(Z)
            t = 1.5
            while t < 60 * s:
                ox, oy = int(round(dx * t)), int(round(dy * t))
                sh_ = np.full_like(Zi, -1e9)
                ys0, ys1 = max(0, -oy), min(Zi.shape[0], Zi.shape[0] - oy)
                xs0, xs1 = max(0, -ox), min(Zi.shape[1], Zi.shape[1] - ox)
                sh_[ys0:ys1, xs0:xs1] = Zi[ys0 + oy:ys1 + oy, xs0 + ox:xs1 + ox]
                occ = np.maximum(occ, (sh_ - Zi - t * tanel - 0.8 * s) / (0.12 * t + 3.0 * s))
                t *= 1.18
            sh = 1 - shadow * np.clip(occ, 0, 1)
            sh = ndi.gaussian_filter(sh, 0.8 * s)
        # cavity occlusion at three scales (internal px)
        Zi = Z * s
        cav = 0
        for sig, wgt in ((3, 0.05), (12, 0.02), (40, 0.008)):
            cav = cav + wgt * np.clip(ndi.gaussian_filter(Zi, sig * s / 2) - Zi, 0, None) / s
        AO = np.exp(-cav * 3.0 * ao)
        ndf = np.clip(nx * Fd[0] + ny * Fd[1] + nz * Fd[2], 0, 1)
        up = np.clip(-ny * 0.5 + 0.5, 0, 1)
        amb = hexc(ground)[None, None] * (1 - up)[..., None] + hexc(sky)[None, None] * up[..., None]
        rd = np.array(rim_dir, F32); rd /= np.linalg.norm(rd)
        rim = (1 - nz) ** 2.2 * np.clip(nx * rd[0] + ny * rd[1], 0, 1)
        # subsurface: a warm band at the terminator, mostly on clay
        sss = self.sss * np.exp(-((ndl - 0.05) / 0.28) ** 2) * 0.55
        light = (amb * amb_i * AO[..., None]
                 + hexc(key_col)[None, None] * (key_i * diff * sh)[..., None]
                 + hexc(fill_col)[None, None] * (fill_i * ndf * AO)[..., None])
        dielectric = A * light + (A * hexc(sss_col)[None, None] * 1.4) * (sss * AO)[..., None]
        # specular (Blinn) + environment reflection for metals
        H = unit(L + np.array([0, 0, 1], F32))
        ndh = np.clip(nx * H[0] + ny * H[1] + nz * H[2], 1e-6, 1)
        spec = self.spec * np.exp(np.log(ndh) * self.shine) * sh * AO
        # reflection of the view ray: r = 2(n.v)n - v with v = (0,0,1)
        ry = 2 * nz * ny
        rz = 2 * nz * nz - 1
        env_t = np.clip(-ry * 0.5 + 0.5, 0, 1)
        env = ramp(env_t, ["#1a1020", "#4a3020", "#c09060", "#fff0c8", "#fffaf0"]) * (0.55 + 0.45 * np.clip(rz, 0, 1))[..., None]
        metallic = A * (env * 1.1 * AO[..., None] + hexc(key_col)[None, None] * (0.35 * diff * sh)[..., None]) + A * (spec * 2.2)[..., None]
        col = dielectric * (1 - self.metal[..., None]) + metallic * self.metal[..., None]
        col = col + (spec * (1 - self.metal))[..., None] * hexc(key_col)[None, None]
        col = col + hexc(rim_col)[None, None] * (rim * rim_i * (0.6 + 0.4 * self.metal))[..., None]
        col = col * exposure + self.E
        # bloom from emission
        a = self.alpha.copy()
        if bloom and self.E.max() > 0:
            g = np.zeros_like(self.E)
            for sig, wgt in ((6, 0.6), (20, 0.5), (50, 0.35)):
                for c in range(3):
                    g[..., c] += wgt * ndi.gaussian_filter(self.E[..., c], sig * s / 2)
            g *= bloom
            ga = np.clip(g.max(-1) * 1.2, 0, 1)
            col = col * a[..., None] + g  # premultiplied
            a = np.clip(a + ga * (1 - a), 0, 1)
            col = col / np.maximum(a, 1e-4)[..., None]
        return finish(col, a, s)


def fade_bottom(img, start=0.86, end=1.0):
    """Busts fade out at the bottom edge instead of ending in a hard cut."""
    a = np.asarray(img, F32).copy(); H = a.shape[0]
    y = np.linspace(0, 1, H)[:, None]
    a[..., 3] *= 1 - smoothstep(start, end, y)
    return Image.fromarray(a.astype(np.uint8), "RGBA")


def finish(col, a, s):
    """Tone-map, premultiply, box-downsample by s, return an RGBA PIL image."""
    col = np.clip(col, 0, None)
    col = col / (1 + 0.18 * np.clip(col - 0.85, 0, None))  # soft shoulder
    col = np.clip(col, 0, 1)
    pm = np.concatenate([col * a[..., None], a[..., None]], -1)
    h, w = a.shape
    pm = pm.reshape(h // s, s, w // s, s, 4).mean((1, 3))
    out = pm[..., :3] / np.maximum(pm[..., 3:], 1e-5)
    rgba = np.concatenate([np.clip(out, 0, 1), pm[..., 3:]], -1)
    return Image.fromarray((rgba * 255 + 0.5).astype(np.uint8), "RGBA")


_fonts = {}


def font(name, size):
    """The app's own woff2 fonts, converted in memory (as tools/armory/gen.py does)."""
    import io, os
    if name not in _fonts:
        from fontTools.ttLib import TTFont
        here = os.path.dirname(os.path.abspath(__file__))
        f = TTFont(os.path.join(here, "..", "..", "frontend", "src", "app", "fonts", name + ".woff2")); f.flavor = None
        buf = io.BytesIO(); f.save(buf); _fonts[name] = buf.getvalue()
    return ImageFont.truetype(io.BytesIO(_fonts[name]), size)
