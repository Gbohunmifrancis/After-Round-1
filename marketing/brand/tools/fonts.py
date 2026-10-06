"""Font prep for the brand kit.

    python3 tools/fonts.py

1. Unpacks the game's WOFF2 web fonts (frontend/src/app/fonts) to TTF in .build/ (used by Pillow and the vector tracer).
2. Converts Luckiest Guy to a three.js typeface JSON (.build/luckiest-guy.typeface.json) so the 3D logo is extruded from the
   real glyph outlines with TextGeometry. The JSON follows the facetype.js layout that three's FontLoader reads:
   per glyph `ha` (advance), `x_min`, `x_max` and `o`, a string of m/l/q/b commands where `q x y cx cy` puts the end point
   before the control point.
"""
import json
from pathlib import Path

from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont

HERE = Path(__file__).resolve().parent
KIT = HERE.parent
ROOT = KIT.parents[1]
FONTS = ROOT / "frontend/src/app/fonts"
BUILD = KIT / ".build"
NAMES = ["luckiest-guy", "lilita-one", "nunito", "permanent-marker"]


def fmt(v: float) -> str:
    return str(round(v, 2)).rstrip("0").rstrip(".") if v != int(v) else str(int(v))


class TypefacePen(BasePen):
    """Records a glyph as facetype.js outline commands (BasePen splits TrueType's implied on-curve points for us)."""

    def __init__(self, glyphset):
        super().__init__(glyphset)
        self.cmds: list[str] = []

    def _moveTo(self, p):
        self.cmds += ["m", fmt(p[0]), fmt(p[1])]

    def _lineTo(self, p):
        self.cmds += ["l", fmt(p[0]), fmt(p[1])]

    def _qCurveToOne(self, c, p):
        self.cmds += ["q", fmt(p[0]), fmt(p[1]), fmt(c[0]), fmt(c[1])]

    def _curveToOne(self, c1, c2, p):
        self.cmds += ["b", fmt(p[0]), fmt(p[1]), fmt(c1[0]), fmt(c1[1]), fmt(c2[0]), fmt(c2[1])]

    def _closePath(self):
        pass


def unpack() -> None:
    BUILD.mkdir(exist_ok=True)
    for n in NAMES:
        out = BUILD / f"{n}.ttf"
        if out.exists() and out.stat().st_mtime > (FONTS / f"{n}.woff2").stat().st_mtime:
            continue
        f = TTFont(FONTS / f"{n}.woff2")
        f.flavor = None
        f.save(out)


def typeface(name: str = "luckiest-guy") -> Path:
    f = TTFont(BUILD / f"{name}.ttf")
    gs = f.getGlyphSet()
    cmap = f.getBestCmap()
    hmtx = f["hmtx"]
    glyphs = {}
    for code, gname in cmap.items():
        if code > 0x2FF:
            continue
        pen = TypefacePen(gs)
        gs[gname].draw(pen)
        g = f["glyf"][gname] if "glyf" in f else None
        x_min = getattr(g, "xMin", 0) or 0
        x_max = getattr(g, "xMax", 0) or 0
        glyphs[chr(code)] = {"ha": hmtx[gname][0], "x_min": x_min, "x_max": x_max, "o": " ".join(pen.cmds)}
    head, hhea, post = f["head"], f["hhea"], f["post"]
    data = {
        "glyphs": glyphs,
        "familyName": f["name"].getDebugName(1),
        "ascender": hhea.ascent,
        "descender": hhea.descent,
        "underlinePosition": post.underlinePosition,
        "underlineThickness": post.underlineThickness,
        "boundingBox": {"xMin": head.xMin, "yMin": head.yMin, "xMax": head.xMax, "yMax": head.yMax},
        "resolution": head.unitsPerEm,
        "original_font_information": {"format": 0, "fontFamily": f["name"].getDebugName(1), "license": "SIL Open Font License 1.1"},
        "cssFontWeight": "normal",
        "cssFontStyle": "normal",
    }
    out = BUILD / f"{name}.typeface.json"
    out.write_text(json.dumps(data, separators=(",", ":")))
    return out


if __name__ == "__main__":
    unpack()
    print("typeface:", typeface())
