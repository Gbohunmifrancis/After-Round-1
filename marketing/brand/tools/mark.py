"""The AR1 monogram geometry, shared by the 3D render and the flat vector files.

    python3 tools/mark.py          # → .build/ar1-layout.json (+ preview) and the flat vector logos in logo/vector/

The letters are Luckiest Guy's own outlines (the font the in-app `.title-3d.gold` mark uses), set with the tracking below.
The keyline is the letters' union grown by KEYLINE (round joins) and closed by CLOSE, so small notches fill in: one
emerald silhouette behind the gold, the premium version of the in-app mark's dark-green text stroke. It keeps the mark
readable on light backgrounds and at small sizes.
"""
import json
from pathlib import Path

from fontTools.pens.basePen import BasePen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from shapely.geometry import MultiPolygon, Polygon
from shapely.affinity import translate
from shapely.ops import unary_union

KIT = Path(__file__).resolve().parents[1]
BUILD = KIT / ".build"
TEXT = "AR1"
TRACKING = [0.075, 0.07]  # gap after A, after R (em), between the glyph outlines
KEYLINE = 0.105  # how far the emerald keyline reaches past the letters (em)
CLOSE = 0.16  # morphological closing of the keyline (em): fills slots narrower than about twice this


class FlattenPen(BasePen):
    """Glyph contours as point lists (quadratic/cubic curves subdivided)."""

    def __init__(self, glyphset, steps=24):
        super().__init__(glyphset)
        self.contours, self.cur, self.steps = [], [], steps

    def _moveTo(self, p):
        self.cur = [p]

    def _lineTo(self, p):
        self.cur.append(p)

    def _qCurveToOne(self, c, p):
        p0 = self.cur[-1]
        for i in range(1, self.steps + 1):
            t = i / self.steps
            self.cur.append(((1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * c[0] + t * t * p[0], (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * c[1] + t * t * p[1]))

    def _curveToOne(self, c1, c2, p):
        p0 = self.cur[-1]
        for i in range(1, self.steps + 1):
            t = i / self.steps
            a, b, c, d = (1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3
            self.cur.append((a * p0[0] + b * c1[0] + c * c2[0] + d * p[0], a * p0[1] + b * c1[1] + c * c2[1] + d * p[1]))

    def _closePath(self):
        if len(self.cur) > 2:
            self.contours.append(self.cur)
        self.cur = []

    _endPath = _closePath


def font():
    return TTFont(BUILD / "luckiest-guy.ttf")


def glyph_polygon(f, ch):
    gs = f.getGlyphSet()
    pen = FlattenPen(gs)
    gs[f.getBestCmap()[ord(ch)]].draw(pen)
    shape = Polygon()
    for c in pen.contours:
        shape = shape.symmetric_difference(Polygon(c).buffer(0))  # even-odd: counters punch holes
    return shape


def layout():
    """Letter origins (font units) so the outlines sit TRACKING apart, plus the letter and keyline shapes."""
    f = font()
    upm = f["head"].unitsPerEm
    letters, polys, x = [], [], 0.0
    for i, ch in enumerate(TEXT):
        poly = glyph_polygon(f, ch)
        minx, _, maxx, _ = poly.bounds
        ox = x - minx
        letters.append({"ch": ch, "x": ox})
        polys.append(translate(poly, ox, 0))
        x = ox + maxx + (TRACKING[i] * upm if i < len(TRACKING) else 0)
    union = unary_union(polys)
    k, c = KEYLINE * upm, CLOSE * upm
    keyline = union.buffer(k + c, quad_segs=48).buffer(-c, quad_segs=48)
    return {"upm": upm, "letters": letters, "glyphs": polys, "union": union, "keyline": keyline}


def rings(geom, upm):
    geoms = geom.geoms if isinstance(geom, MultiPolygon) else [geom]
    out = []
    for g in geoms:
        g = g.simplify(0.6)
        out.append({"outer": [[round(x / upm, 5), round(y / upm, 5)] for x, y in g.exterior.coords[:-1]],
                    "holes": [[[round(x / upm, 5), round(y / upm, 5)] for x, y in r.coords[:-1]] for r in g.interiors]})
    return out


# Flat colours for print, embroidery and merch (the in-app mark's face and stroke, plus the brand gold).
FLAT = {
    "2colour": {"letters": "#FFD34D", "keyline": "#0B5B3F"},
    "gold": {"letters": "#F6C744"},
    "white": {"letters": "#FFFFFF"},
    "black": {"letters": "#000000"},
}


def svg_paths(L, pad, frame):
    """Exact glyph outlines (TrueType quadratic Béziers, straight from the font) and the keyline, in SVG coordinates,
    framed on `frame` (a shapely geometry: the keyline for the 2-colour logo, the letters for the 1-colour ones)."""
    f = font()
    gs = f.getGlyphSet()
    cmap = f.getBestCmap()
    minx, miny, maxx, maxy = frame.bounds
    letters = []
    for l in L["letters"]:
        pen = SVGPathPen(gs, ntos=lambda v: f"{v:.1f}".rstrip("0").rstrip("."))
        # font units, y up → SVG, y down, with the keyline's corner at (pad, pad)
        gs[cmap[ord(l["ch"])]].draw(TransformPen(pen, (1, 0, 0, -1, l["x"] - minx + pad, maxy + pad)))
        letters.append(pen.getCommands())
    key = []
    geoms = L["keyline"].geoms if isinstance(L["keyline"], MultiPolygon) else [L["keyline"]]
    for g in geoms:
        g = g.simplify(0.8)
        for ring in [g.exterior, *g.interiors]:
            pts = [(x - minx + pad, maxy - y + pad) for x, y in ring.coords[:-1]]
            key.append("M" + " L".join(f"{x:.1f} {y:.1f}" for x, y in pts) + " Z")
    return letters, " ".join(key), (maxx - minx + 2 * pad, maxy - miny + 2 * pad)


def write_svgs(L):
    out = KIT / "logo/vector"
    out.mkdir(parents=True, exist_ok=True)
    pad = 0.04 * L["upm"]
    for name, c in FLAT.items():
        letters, key, (w, h) = svg_paths(L, pad, L["keyline"] if "keyline" in c else L["union"])
        body = []
        if "keyline" in c:
            body.append(f'<path fill="{c["keyline"]}" fill-rule="evenodd" d="{key}"/>')
        body.append(f'<path fill="{c["letters"]}" d="{" ".join(letters)}"/>')
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.0f} {h:.0f}" width="{w / 4:.0f}" height="{h / 4:.0f}">'
               f'<title>After Round 1: AR1 monogram ({name})</title>{"".join(body)}</svg>\n')
        (out / f"ar1-{name}.svg").write_text(svg)
        print("vector:", out / f"ar1-{name}.svg")


def main():
    L = layout()
    upm = L["upm"]
    minx, miny, maxx, maxy = L["keyline"].bounds
    data = {
        "text": TEXT,
        "upm": upm,
        "letters": [{"ch": l["ch"], "x": l["x"] / upm} for l in L["letters"]],
        "keyline": rings(L["keyline"], upm),
        "bounds": [minx / upm, miny / upm, maxx / upm, maxy / upm],
        "letterBounds": [v / upm for v in L["union"].bounds],
    }
    (BUILD / "ar1-layout.json").write_text(json.dumps(data))
    # quick 2D preview
    from PIL import Image, ImageDraw

    s = 0.5
    W, H = int((maxx - minx) * s) + 40, int((maxy - miny) * s) + 40
    im = Image.new("RGB", (W, H), (10, 14, 34))
    d = ImageDraw.Draw(im)
    tr = lambda pts: [((x - minx) * s + 20, (maxy - y) * s + 20) for x, y in pts]
    for geom, fill in ((L["keyline"], (11, 91, 63)), (L["union"], (255, 211, 77))):
        for g in geom.geoms if isinstance(geom, MultiPolygon) else [geom]:
            d.polygon(tr(g.exterior.coords), fill=fill)
            for r in g.interiors:
                d.polygon(tr(r.coords), fill=(10, 14, 34) if fill == (11, 91, 63) else (11, 91, 63))
    im.save(BUILD / "ar1-layout.png")
    write_svgs(L)
    print("layout:", BUILD / "ar1-layout.json", data["bounds"])


if __name__ == "__main__":
    main()
