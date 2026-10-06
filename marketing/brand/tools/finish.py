"""Second half of tools/render.mjs: downsample the 2× captures and finish the PDFs.

    python3 tools/finish.py .build/finish.json

Rasters: Lanczos to the target size (premultiplied, so transparent edges stay clean), then PNG or JPEG (4:4:4 chroma so
small text stays crisp) with the DPI recorded. Print rasters can be trimmed (bleed removed). PDFs: the TrimBox and
BleedBox are set so a printer's RIP knows where to cut, plus a title.
"""
import json
import sys
from pathlib import Path

from PIL import Image

MM_PT = 72 / 25.4


def raster(j):
    im = Image.open(j["raw"])
    im = im.convert("RGBA") if j["alpha"] else im.convert("RGB")
    W, H = j.get("w"), j.get("h")
    if j.get("mm"):  # print: target pixels from millimetres at the job's dpi
        W, H = round(j["mm"][0] / 25.4 * j["dpi"]), round(j["mm"][1] / 25.4 * j["dpi"])
    if im.mode == "RGBA":
        im = im.convert("RGBa").resize((W, H), Image.LANCZOS, reducing_gap=3.0).convert("RGBA")
    else:
        im = im.resize((W, H), Image.LANCZOS, reducing_gap=3.0)
    if j.get("trim"):  # remove the bleed (mm) on every side
        b = j["trim"] / 25.4 * j["dpi"]
        tw, th = round((j["mm"][0] - 2 * j["trim"]) / 25.4 * j["dpi"]), round((j["mm"][1] - 2 * j["trim"]) / 25.4 * j["dpi"])
        x0, y0 = round(b), round(b)
        im = im.crop((x0, y0, x0 + tw, y0 + th))
    out = Path(j["out"])
    out.parent.mkdir(parents=True, exist_ok=True)
    dpi = (j["dpi"], j["dpi"])
    if j.get("quantize"):
        # 256-colour PNG via libimagequant (the pngquant engine): about a third of the size; its fine dither is
        # invisible in print and at normal viewing sizes. Used for the 300 dpi flyer rasters and the brand sheet.
        import imagequant

        im = imagequant.quantize_pil_image(im.convert("RGBA"), dithering_level=1.0, max_quality=98, min_quality=80)
        im.save(out, optimize=True, dpi=dpi)
    elif j["fmt"] == "jpg":
        im.convert("RGB").save(out, quality=j["quality"], subsampling=0, optimize=True, progressive=True, dpi=dpi)
    else:
        im.save(out, optimize=True, dpi=dpi)
    print(f"  {out.relative_to(out.parents[2]) if len(out.parents) > 2 else out}  {im.size[0]}×{im.size[1]}  {out.stat().st_size / 1024:.0f} KB")


def rgb(cs) -> bool:
    import pikepdf

    if cs == "/DeviceRGB":
        return True
    return isinstance(cs, pikepdf.Array) and str(cs[0]) == "/ICCBased" and int(cs[1].get("/N", 0)) == 3


def shrink_images(doc, max_px):
    """Keep the PDFs light: embedded RGB JPEGs wider than max_px are resampled (the phone screens are 1170 px; 600 px is
    still >400 dpi where the flyers place them), and big opaque lossless images are re-encoded as JPEG q90 when that is smaller.
    Soft-masked layers and the masks themselves stay lossless."""
    import io

    import pikepdf
    from pikepdf import PdfImage

    images = [o for o in doc.objects if isinstance(o, pikepdf.Stream) and o.get("/Subtype") == "/Image"]
    masks = {o.SMask.objgen for o in images if "/SMask" in o}
    for img in images:
        if img.objgen in masks:  # alpha masks stay lossless
            continue
        filt = img.get("/Filter")
        w, h = int(img.Width), int(img.Height)
        if not rgb(img.get("/ColorSpace")):  # greyscale streams are soft masks (some live in ExtGState groups)
            continue
        if filt == "/DCTDecode" and w > max_px:
            im = Image.open(io.BytesIO(img.read_raw_bytes())).convert("RGB")
            im = im.resize((max_px, round(h * max_px / w)), Image.LANCZOS)
        elif filt == "/FlateDecode" and "/SMask" not in img and w * h > 250_000 and rgb(img.get("/ColorSpace")) and int(img.get("/BitsPerComponent", 8)) == 8:
            # opaque colour planes only: re-encoding a soft-masked layer (Chromium's shadow and glow patches) shows seams
            im = PdfImage(img).as_pil_image().convert("RGB")
        else:
            continue
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=90, optimize=True)
        if filt == "/FlateDecode" and len(buf.getvalue()) >= len(img.read_raw_bytes()) * 0.8:
            continue  # flat layers compress better losslessly
        img.write(buf.getvalue(), filter=pikepdf.Name.DCTDecode)
        if "/DecodeParms" in img:
            del img.DecodeParms
        img.Width, img.Height = im.width, im.height


def pdf(j):
    import pikepdf

    p = Path(j["pdf"])
    with pikepdf.open(p, allow_overwriting_input=True) as doc:
        shrink_images(doc, j.get("maxImagePx", 900))
        b = j["bleedMm"] * MM_PT
        for page in doc.pages:
            x0, y0, x1, y1 = [float(v) for v in page.MediaBox]
            if b:
                # Chromium rounds the page to whole pixels (a few tenths of a mm over); centre an exact trim (A4/A5) in it,
                # the bleed 3 mm around that, and crop the page to the bleed.
                tw, th = (j["mm"][0] - 2 * j["bleedMm"]) * MM_PT, (j["mm"][1] - 2 * j["bleedMm"]) * MM_PT
                cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
                trim = [cx - tw / 2, cy - th / 2, cx + tw / 2, cy + th / 2]
                bleed = [trim[0] - b, trim[1] - b, trim[2] + b, trim[3] + b]
                page.TrimBox = pikepdf.Array([round(v, 3) for v in trim])
                page.BleedBox = pikepdf.Array([round(v, 3) for v in bleed])
                page.MediaBox = pikepdf.Array([round(v, 3) for v in bleed])
                page.CropBox = pikepdf.Array([round(v, 3) for v in bleed])
        doc.docinfo["/Title"] = j["title"]
        doc.docinfo["/Author"] = "After Round 1"
        doc.save(p)
    print(f"  {p.name}  {j['mm'][0]}×{j['mm'][1]} mm (bleed {j['bleedMm']} mm)  {p.stat().st_size / 1024:.0f} KB")


def main():
    for j in json.loads(Path(sys.argv[1]).read_text()):
        pdf(j) if "pdf" in j else raster(j)


if __name__ == "__main__":
    main()
