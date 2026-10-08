"""Import a generated asset pack (PNG/JPEG masters, MP3, MP4) into the app as runtime-sized files.

    python tools/brand/import_pack.py "<pack folder>"            # writes frontend/public/assets/generated/** and the app icons
    python tools/brand/import_pack.py "<pack folder>" --sheet X  # also a contact sheet of the character avatars at X

Masters stay out of git; only optimised WebP derivatives (and the audio/video as delivered) are written:
- characters/<key>.webp (portrait, max 768 px) and <key>-avatar.webp (256 px round head crop: full-body cut-outs are cropped to
  the head, square busts to the face)
- avatars/avatar-13..17.webp (player avatars, 256 px)
- hands/<key>.webp (max 640 px, transparent)
- locations/<key>.webp (1600 px wide) and <key>-thumb.webp (480 px)
- music/, sfx/, video/ (copied)
- brand/ar1-tile.webp and brand/ar1-lockup.webp (the in-app logo)
- the PWA icons (any + maskable), apple-icon, icon and the social share card from the AR1 brand mark
"""
import os, shutil, sys
import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
PUBLIC = os.path.join(ROOT, "frontend", "public")
OUT = os.path.join(PUBLIC, "assets", "generated")

CHARACTERS = ["madam-koi-koi", "sukur-iron", "oyin-oracle", "aunty-algorithm", "oga-orbit", "pepper-palm", "danfo-conductor-ade",
              "market-strategist-bisi", "campus-captain-chuka", "textile-artist-amaka", "river-guide-yusuf", "adaeze-needle", "baba-drum",
              "market-mama", "plateau-ghost", "river-queen"]
AVATARS = {"avatar-13": "avatar-sade", "avatar-14": "avatar-chidi", "avatar-15": "avatar-zainab", "avatar-16": "avatar-tomi", "avatar-17": "avatar-emeka"}
HANDS = ["iron-palm", "echo-palm", "solar-palm", "mirror-palm", "thunderclap-palm", "whisper-palm", "anchor-palm", "gold-thread-palm",
         "echo-bronze", "river-glass", "cocoa-clutch", "plateau-frost", "carnival-flare"]
LOCATIONS = ["lagos-night-rooftop", "yard-game-day", "owambe-gold-hall", "abuja-zuma-rock", "abeokuta-olumo-rock", "kano-city-gate",
             "calabar-carnival-street", "lagos-lagoon-boardwalk", "benin-city-bronze-court", "ibadan-cocoa-hill", "enugu-udu-hills",
             "jos-plateau-night", "port-harcourt-riverside"]
MUSIC = ["lagos-night-beat", "yard-chant", "owambe-finale", "ade-danfo-conductor-theme", "bisi-market-strategist-theme",
         "chuka-campus-captain-theme", "amaka-textile-artist-theme", "yusuf-river-guide-theme"]
SFX = ["palm-impact", "dodge-thump"]
VIDEO = ["realistic-slap-hit", "realistic-slap-dodge"]
ICON = "WhatsApp Image 2026-10-06 at 7.06.25 PM.jpeg"      # the rounded AR1 app icon (1024)
SHARE = "WhatsApp Image 2026-10-06 at 7.06.26 PM (1).jpeg"  # AR1 on the indigo pattern (1280x640)
POSTER = "WhatsApp Image 2026-10-06 at 7.06.26 PM.jpeg"     # AR1 + AFTER ROUND 1 + tagline (1280 square)


def save(im, *parts, q=82):
    path = os.path.join(OUT, *parts)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path, "WEBP", quality=q, method=6)
    return path


def fit(im, size):
    im = im.copy()
    im.thumbnail((size, size), Image.LANCZOS)
    return im


def round_avatar(face, bg=("#1c2a5e", "#0b1030")):
    """256 px circle: a soft indigo disc behind the (possibly transparent) face crop."""
    N = 256
    face = face.convert("RGBA").resize((N, N), Image.LANCZOS)
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
    t = np.clip(np.hypot(xx - N / 2, yy - N * 0.42) / (N * 0.7), 0, 1)[..., None]
    c0 = np.array([int(bg[0][i:i + 2], 16) for i in (1, 3, 5)], np.float32)
    c1 = np.array([int(bg[1][i:i + 2], 16) for i in (1, 3, 5)], np.float32)
    disc = Image.fromarray(np.dstack([(c0 * (1 - t) + c1 * t).astype(np.uint8), np.full((N, N), 255, np.uint8)]), "RGBA")
    disc.alpha_composite(face)
    m = Image.new("L", (N * 4, N * 4), 0)
    ImageDraw.Draw(m).ellipse((0, 0, N * 4 - 1, N * 4 - 1), fill=255)
    disc.putalpha(m.resize((N, N), Image.LANCZOS))
    return disc


# Figures whose raised hand, headwrap or floating props sit above the face: the face centre and crop size by hand (fractions).
FACE = {
    "sukur-iron": (0.465, 0.135, 0.22),
    "oyin-oracle": (0.525, 0.175, 0.2),
    "plateau-ghost": (0.495, 0.16, 0.19),
    "river-queen": (0.47, 0.15, 0.18),
}


def head_crop(im, key=None):
    """The head of a character: for a transparent full-body cut-out, the top of the figure; for a square bust, the face."""
    if key in FACE:
        W, H = im.size
        fx, fy, fs = FACE[key]
        cx, cy, side = int(fx * W), int(fy * H), int(fs * H)
    elif im.mode == "RGBA" and im.getchannel("A").getextrema()[0] < 250:
        a = np.asarray(im.getchannel("A")) > 40
        ys, xs = np.where(a)
        y0, y1 = ys.min(), ys.max()
        h = y1 - y0
        band = a[y0:int(y0 + 0.16 * h)]
        cols = np.where(band.any(0))[0]
        cx = int((cols.min() + cols.max()) / 2)
        side = int(0.24 * h)
        cy = int(y0 + 0.10 * h)
    else:
        W, H = im.size
        cx, cy, side = W // 2, int(0.37 * H), int(0.6 * H)
    box = (cx - side // 2, cy - side // 2, cx + side // 2, cy + side // 2)
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.alpha_composite(im.convert("RGBA").crop(box))
    return canvas


def icons(src):
    im = Image.open(src).convert("RGB")
    W = im.size[0]
    # "any" icons: the rounded tile with its dark corners made transparent
    mask = Image.new("L", (W * 2, W * 2), 0)
    ImageDraw.Draw(mask).rounded_rectangle((8, 8, W * 2 - 8, W * 2 - 8), radius=int(W * 0.44), fill=255)
    tile = im.convert("RGBA")
    tile.putalpha(mask.resize((W, W), Image.LANCZOS))
    # maskable: the art inside the gold frame, full bleed (the AR1 mark sits inside the 80 % safe zone)
    inner = im.crop((int(W * 0.045), int(W * 0.045), int(W * 0.955), int(W * 0.955))).convert("RGBA")
    out = {
        os.path.join(PUBLIC, "icons", "icon-192.png"): tile.resize((192, 192), Image.LANCZOS),
        os.path.join(PUBLIC, "icons", "icon-512.png"): tile.resize((512, 512), Image.LANCZOS),
        os.path.join(PUBLIC, "icons", "icon-maskable-192.png"): inner.resize((192, 192), Image.LANCZOS),
        os.path.join(PUBLIC, "icons", "icon-maskable-512.png"): inner.resize((512, 512), Image.LANCZOS),
        os.path.join(ROOT, "frontend", "src", "app", "icon.png"): tile.resize((192, 192), Image.LANCZOS),
        os.path.join(ROOT, "frontend", "src", "app", "apple-icon.png"): inner.convert("RGB").resize((180, 180), Image.LANCZOS),
    }
    for path, img in out.items():
        img.save(path, "PNG", optimize=True)
    ico = tile.resize((64, 64), Image.LANCZOS)
    ico.save(os.path.join(ROOT, "frontend", "src", "app", "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])


def brand(icon_src, poster_src):
    """In-app logos: the rounded AR1 tile (assets/brand/ar1-tile.webp) and the full lockup cut from the poster with its
    pattern faded out at the edges, so it sits on any indigo screen (assets/brand/ar1-lockup.webp)."""
    out = os.path.join(PUBLIC, "assets", "brand")
    os.makedirs(out, exist_ok=True)
    tile = Image.open(os.path.join(PUBLIC, "icons", "icon-512.png")).convert("RGBA")
    tile.resize((256, 256), Image.LANCZOS).save(os.path.join(out, "ar1-tile.webp"), "WEBP", quality=88, method=6)
    im = Image.open(poster_src).convert("RGB").crop((60, 230, 1220, 1030))
    W, H = im.size
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    d = np.maximum(np.abs(xx - W / 2) / (W / 2), np.abs(yy - H / 2) / (H / 2))
    alpha = (np.clip((1 - d) / 0.12, 0, 1) * 255).astype(np.uint8)
    lockup = im.convert("RGBA")
    lockup.putalpha(Image.fromarray(alpha, "L"))
    lockup.resize((720, int(720 * H / W)), Image.LANCZOS).save(os.path.join(out, "ar1-lockup.webp"), "WEBP", quality=86, method=6)


def main():
    pack = sys.argv[1]
    sheet_dir = sys.argv[sys.argv.index("--sheet") + 1] if "--sheet" in sys.argv else None
    P = lambda name: os.path.join(pack, name)
    avatars = []
    for key in CHARACTERS:
        im = Image.open(P(f"{key}.png"))
        save(fit(im.convert("RGBA"), 768), "characters", f"{key}.webp")
        av = round_avatar(head_crop(im, key))
        save(av, "characters", f"{key}-avatar.webp")
        avatars.append((key, av))
    for aid, key in AVATARS.items():
        im = Image.open(P(f"{key}.png")).convert("RGB").resize((256, 256), Image.LANCZOS)
        im.save(os.path.join(PUBLIC, "assets", "avatars", f"{aid}.webp"), "WEBP", quality=84, method=6)
    for key in HANDS:
        save(fit(Image.open(P(f"{key}.png")).convert("RGBA"), 640), "hands", f"{key}.webp", q=84)
    for key in LOCATIONS:
        im = Image.open(P(f"{key}.png")).convert("RGB")
        save(im.resize((1600, 900), Image.LANCZOS), "locations", f"{key}.webp", q=78)
        save(im.resize((480, 270), Image.LANCZOS), "locations", f"{key}-thumb.webp", q=78)
    for folder, names, ext in (("music", MUSIC, "mp3"), ("sfx", SFX, "mp3"), ("video", VIDEO, "mp4")):
        os.makedirs(os.path.join(OUT, folder), exist_ok=True)
        for n in names:
            shutil.copyfile(P(f"{n}.{ext}"), os.path.join(OUT, folder, f"{n}.{ext}"))
    icons(P(ICON))
    brand(P(ICON), P(POSTER))
    share = Image.open(P(SHARE)).convert("RGB").resize((1200, 600), Image.LANCZOS)
    share.save(os.path.join(ROOT, "frontend", "src", "app", "opengraph-image.jpg"), "JPEG", quality=86)
    share.save(os.path.join(ROOT, "frontend", "src", "app", "twitter-image.jpg"), "JPEG", quality=86)
    if sheet_dir:
        os.makedirs(sheet_dir, exist_ok=True)
        S = 140
        sheet = Image.new("RGBA", (S * 8, S * 2 + 10), (20, 24, 48, 255))
        for i, (_, av) in enumerate(avatars):
            sheet.alpha_composite(av.resize((S - 10, S - 10)), ((i % 8) * S + 5, (i // 8) * S + 5))
        sheet.convert("RGB").save(os.path.join(sheet_dir, "avatars.png"))
    print("imported", len(CHARACTERS), "characters,", len(HANDS), "hands,", len(LOCATIONS), "locations")


if __name__ == "__main__":
    main()
