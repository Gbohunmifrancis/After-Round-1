"""The QR code for https://afterround1.tech (used by the WhatsApp square and the flyers).

    python3 tools/qr.py                 # → .build/qr.svg (modules only, no quiet zone: the templates add a white card)
    python3 tools/qr.py --check a.png   # decode every QR in the given renders (OpenCV) and fail if one doesn't read

Error correction H (30%) leaves room for the small AR1 badge the templates lay over the centre.
"""
import sys
from pathlib import Path

URL = "https://afterround1.tech"
KIT = Path(__file__).resolve().parents[1]
BUILD = KIT / ".build"


def make() -> Path:
    import segno

    qr = segno.make(URL, error="h", boost_error=False)
    out = BUILD / "qr.svg"
    BUILD.mkdir(exist_ok=True)
    qr.save(out, kind="svg", scale=1, border=0, dark="#0a0e22", light=None, xmldecl=False, svgclass=None, lineclass=None, omitsize=True)
    print(f"qr: {out} (version {qr.version}, {qr.symbol_size(border=0)[0]} modules, error {qr.error})")
    return out


def check(paths) -> bool:
    """Decode each render with two OpenCV detectors at a few scales; pass when at least two of the attempts read the URL
    and none reads anything else."""
    import cv2

    ok = True
    dets = {"classic": cv2.QRCodeDetector(), "aruco": cv2.QRCodeDetectorAruco()}
    for p in paths:
        img = cv2.imread(str(p))
        reads = []
        for name, det in dets.items():
            for scale in (1.0, 0.75, 0.5):
                im = img if scale == 1 else cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
                data = det.detectAndDecode(im)[0]
                reads.append(f"{name}@{scale}:{'url' if data == URL else (data or '-')}")
        good = sum(r.endswith(":url") for r in reads) >= 2 and all(r.endswith((":url", ":-")) for r in reads)
        ok &= good
        print(f"{'OK  ' if good else 'FAIL'} {p}: {' '.join(reads)}")
    return ok


if __name__ == "__main__":
    if "--check" in sys.argv:
        sys.exit(0 if check(sys.argv[sys.argv.index("--check") + 1:]) else 1)
    make()
