"""Full pose sets for the generated hand pack (fingers 0-5, slap and guard poses, duel sprites, shop card).

    HAND_RENDERS=/path/to/renders python3 extend_pack.py            # all 13 pack hands
    HAND_RENDERS=/path/to/renders python3 extend_pack.py iron-palm  # one

Each pack hand came as one showcase render (frontend/public/assets/generated/hands). This builds the rest the same way gen.py builds
the heritage hands: the shared clay hand with a skin finish, a cuff textile and jewellery chosen to match the showcase (iron-blue shield
cuff, emerald with gold thread, frost, lightning…). Writes frontend/public/assets/armory/<key>/ and merges manifest.json and
duel-anchors.json (the 15 heritage hands are left as they are).

No original renders at hand? The classic hand's own poses are the base renders recoloured: rebuild hand-0..5.png and hand-guard.png from
armory/classic/fingers-<n>.webp and guard-one.webp (upscaled, bottom-aligned on a 1920 canvas) and point HAND_RENDERS at them.
"""
import json, math, os, sys
import numpy as np
from PIL import Image, ImageDraw

import gen
from gen import OUT, hexc, ramp

# ----------------------------------------------------------------------------- new cuff textiles
_base_cuff = gen.cuff_pattern


def cuff_pattern(kind, w, h, rng):
    img = Image.new("RGB", (w, h)); d = ImageDraw.Draw(img)
    if kind == "shield":  # iron-blue shield band with silver rivets
        d.rectangle((0, 0, w, h), fill="#2c4a7a")
        d.rectangle((0, h // 2 - 10, w, h // 2 + 10), fill="#9fb3c8")
        for cx in range(20, w, 44):
            for cy in (h // 4, 3 * h // 4):
                d.ellipse((cx - 8, cy - 8, cx + 8, cy + 8), fill="#d9e3ee", outline="#1b2c48", width=3)
    elif kind == "echo":  # red and ivory geometric diamonds
        d.rectangle((0, 0, w, h), fill="#b3261e")
        s = 40
        for cx in range(0, w + s, s):
            d.polygon([(cx, h // 2 - 22), (cx + 20, h // 2), (cx, h // 2 + 22), (cx - 20, h // 2)], fill="#f4ecd8", outline="#3a0d06", width=3)
        for y in (6, h - 12): d.rectangle((0, y, w, y + 6), fill="#f4ecd8")
    elif kind == "solar":  # gold sunburst
        d.rectangle((0, 0, w, h), fill="#b07f12")
        for cx in range(30, w, 70):
            for k in range(12):
                a = k * math.pi / 6
                d.line((cx, h // 2, cx + 24 * math.cos(a), h // 2 + 24 * math.sin(a)), fill="#ffe27a", width=4)
            d.ellipse((cx - 9, h // 2 - 9, cx + 9, h // 2 + 9), fill="#fff3c4")
        for y in (4, h - 10): d.rectangle((0, y, w, y + 6), fill="#ffe27a")
    elif kind == "mirror":  # indigo mirror tiles with reflected arcs
        d.rectangle((0, 0, w, h), fill="#1c2b7a")
        s = 36
        for cx in range(0, w + s, s):
            d.polygon([(cx, 8), (cx + s // 2, h // 2), (cx, h - 8), (cx - s // 2, h // 2)], outline="#9fb4ff", width=3)
            d.arc((cx - 12, h // 2 - 12, cx + 12, h // 2 + 12), 200, 340, fill="#e6eeff", width=3)
    elif kind == "lightning":  # cobalt with gold bolts
        d.rectangle((0, 0, w, h), fill="#1e3aa8")
        for x in range(10, w, 60):
            pts = [(x, 6), (x + 16, h // 2 - 6), (x + 6, h // 2 - 2), (x + 22, h - 6)]
            d.line(pts, fill="#ffd34d", width=6)
        for y in (2, h - 8): d.rectangle((0, y, w, y + 6), fill="#ffd34d")
    elif kind == "waves":  # teal with concentric eye waves
        d.rectangle((0, 0, w, h), fill="#0f6e6e")
        for cx in range(30, w, 64):
            for r in (8, 16, 24):
                d.ellipse((cx - r, h // 2 - r * 0.6, cx + r, h // 2 + r * 0.6), outline="#bff2e8", width=3)
            d.ellipse((cx - 4, h // 2 - 4, cx + 4, h // 2 + 4), fill="#0b2e3a")
    elif kind == "anchor":  # rust iron with a metal band
        arr = ramp(0.4 + 0.3 * rng.random((h, w)), ["#5a2510", "#9a4a22"])
        img = Image.fromarray((arr * 255).astype(np.uint8)); d = ImageDraw.Draw(img)
        d.rectangle((0, h // 2 - 12, w, h // 2 + 12), fill="#5c6670", outline="#2a2f35", width=3)
        for cx in range(24, w, 56): d.ellipse((cx - 6, h // 2 - 6, cx + 6, h // 2 + 6), fill="#c9d1d9")
    elif kind == "goldthread":  # emerald cloth woven with gold
        d.rectangle((0, 0, w, h), fill="#0b6b4a")
        for y in range(6, h, 16): d.line((0, y, w, y), fill="#f6c744", width=3)
        for x in range(0, w, 26): d.line((x, 0, x + 8, h), fill="#ffe9a0", width=2)
    elif kind == "bronze":  # bronze with ripple engravings
        arr = ramp(0.45 + 0.2 * rng.random((h, w)), ["#7a4a1c", "#d9a052"])
        img = Image.fromarray((arr * 255).astype(np.uint8)); d = ImageDraw.Draw(img)
        for cx in range(30, w, 70):
            for r in (10, 20, 30):
                d.arc((cx - r, h // 2 - r, cx + r, h // 2 + r), 0, 360, fill="#4a2a10", width=3)
    elif kind == "glass":  # turquoise water glass with ripples
        yy = np.linspace(0, 1, h)[:, None] * np.ones((1, w))
        arr = ramp(yy, ["#7fe0e0", "#1f8a9a", "#0b3e5a"])
        img = Image.fromarray((arr * 255).astype(np.uint8)); d = ImageDraw.Draw(img)
        for k in range(5):
            y = int(h * (0.2 + 0.15 * k))
            d.line([(x, y + 4 * math.sin(x / 14 + k)) for x in range(0, w, 6)], fill="#e6ffff", width=2)
    elif kind == "cocoa":  # cocoa-brown leather with stitching
        arr = np.full((h, w, 3), hexc("#6b3a1c")); arr *= (0.85 + 0.25 * rng.random((h, w)))[..., None]
        img = Image.fromarray((np.clip(arr, 0, 1) * 255).astype(np.uint8)); d = ImageDraw.Draw(img)
        for y in (10, h - 14):
            for x in range(0, w, 16): d.line((x, y, x + 9, y), fill="#e8c9a0", width=3)
    elif kind == "frost":  # pale highland blue with frost crystals
        d.rectangle((0, 0, w, h), fill="#3a6fa8")
        for _ in range(40):
            x, y = int(rng.integers(0, w)), int(rng.integers(0, h)); r = int(rng.integers(5, 11))
            for k in range(3):
                a = k * math.pi / 3
                d.line((x - r * math.cos(a), y - r * math.sin(a), x + r * math.cos(a), y + r * math.sin(a)), fill="#e8f6ff", width=2)
    elif kind == "carnival":  # carnival triangles in red, green and gold
        d.rectangle((0, 0, w, h), fill="#0e9f6e")
        cols = ["#f05d4e", "#f6c744", "#1a0f0a", "#f05d4e"]
        for i, x in enumerate(range(0, w + 40, 40)):
            d.polygon([(x, h - 6), (x + 20, 8), (x + 40, h - 6)], fill=cols[i % len(cols)])
    else:
        return _base_cuff(kind, w, h, rng)
    return np.asarray(img).astype(np.float32) / 255


gen.cuff_pattern = cuff_pattern

# ----------------------------------------------------------------------------- the pack recipes (stats match Economy/CatalogSeed.cs)
PACK = [
    dict(key="carnival-flare", name="Carnival Flare", region="Calabar", zone="South-South", tier="Rare", power=1.14, guard=1.10, price=2400, skin="natural", cuff="carnival", bangles="coral", blurb="Streamers and drums of the Calabar carnival."),
    dict(key="whisper-palm", name="Whisper Palm", region="Lagos", zone="South-West", tier="Rare", power=1.10, guard=1.14, price=2800, skin="natural", cuff="waves", blurb="Concentric waves on the cuff."),
    dict(key="solar-palm", name="Solar Palm", region="Kano", zone="North-West", tier="Rare", power=1.12, guard=1.14, price=3000, skin="natural", cuff="solar", overlay="foil", bangles="gold", blurb="A gold sunburst for calm timing."),
    dict(key="mirror-palm", name="Mirror Palm", region="Abeokuta", zone="South-West", tier="Rare", power=1.12, guard=1.12, price=3200, skin="natural", cuff="mirror", blurb="An indigo mirror cuff."),
    dict(key="cocoa-clutch", name="Cocoa Clutch", region="Ibadan", zone="South-West", tier="Rare", power=1.10, guard=1.30, price=3400, skin="natural", cuff="cocoa", blurb="A tight cocoa-farm grip."),
    dict(key="iron-palm", name="Iron Palm", region="Jos", zone="North-Central", tier="Epic", power=1.16, guard=1.30, price=4800, skin="natural", cuff="shield", bangles="silver", blurb="An iron-blue shield cuff."),
    dict(key="anchor-palm", name="Anchor Palm", region="Port Harcourt", zone="South-South", tier="Epic", power=1.14, guard=1.36, price=5000, skin="natural", cuff="anchor", blurb="Rust and iron from the wharf."),
    dict(key="echo-palm", name="Echo Palm", region="Lagos", zone="South-West", tier="Epic", power=1.28, guard=1.14, price=5200, skin="natural", cuff="echo", blurb="Rings around the fingertips."),
    dict(key="river-glass", name="River Glass", region="Bayelsa", zone="South-South", tier="Epic", power=1.18, guard=1.24, price=5400, skin="natural", cuff="glass", bangles="silver", blurb="Water-glass ripples."),
    dict(key="echo-bronze", name="Echo Bronze", region="Benin City", zone="South-South", tier="Epic", power=1.30, guard=1.20, price=5600, skin="natural", cuff="bronze", bangles="brass", blurb="Bronze ripple engravings."),
    dict(key="plateau-frost", name="Plateau Frost", region="Jos Plateau", zone="North-Central", tier="Legendary", power=1.24, guard=1.34, price=9000, skin="natural", cuff="frost", overlay="chalk", bangles="silver", blurb="Highland frost."),
    dict(key="thunderclap-palm", name="Thunderclap Palm", region="Abuja", zone="North-Central", tier="Legendary", power=1.40, guard=1.22, price=9500, skin="natural", cuff="lightning", bangles="gold", blurb="Cobalt and lightning."),
    dict(key="gold-thread-palm", name="Gold Thread Palm", region="Akwete, Abia", zone="South-East", tier="Legendary", power=1.30, guard=1.26, price=10000, skin="natural", cuff="goldthread", bangles="gold3", blurb="Emerald cloth woven with gold."),
]


def build(spec):
    d = f"{OUT}/{spec['key']}"
    os.makedirs(d, exist_ok=True)
    opened = None
    for n in range(6):
        im = gen.render(spec, n)
        if n == 5:
            opened = im
        sm = gen.bbox_crop(im, 10); sm.thumbnail((384, 384), Image.LANCZOS)
        canvas = Image.new("RGBA", (384, 384), (0, 0, 0, 0)); canvas.alpha_composite(sm, ((384 - sm.width) // 2, 384 - sm.height))
        canvas.save(f"{d}/fingers-{n}.webp", "WEBP", quality=84, method=6)
    g = gen.guard_pose(opened); g.thumbnail((640, 640), Image.LANCZOS); g.save(f"{d}/guard.webp", "WEBP", quality=84, method=6)
    s = gen.slap_pose(opened); s.thumbnail((560, 560), Image.LANCZOS); s.save(f"{d}/slap.webp", "WEBP", quality=84, method=6)
    gen.card(spec, opened).save(f"{d}/card.webp", "WEBP", quality=84, method=6)
    return gen.duel_sprites(spec, d)


def main():
    keys = set(sys.argv[1:])
    manifest_path, anchors_path = f"{OUT}/manifest.json", f"{OUT}/duel-anchors.json"
    manifest = json.load(open(manifest_path, encoding="utf-8"))
    anchors = json.load(open(anchors_path, encoding="utf-8"))
    for spec in PACK:
        if keys and spec["key"] not in keys:
            continue
        anchors[spec["key"]] = build(spec)
        k = spec["key"]
        entry = {x: v for x, v in spec.items() if x not in ("skin", "cuff", "overlay", "bangles")} | {"assets": {
            "fingers": [f"/assets/armory/{k}/fingers-{n}.webp" for n in range(6)], "slap": f"/assets/armory/{k}/slap.webp",
            "guard": f"/assets/armory/{k}/guard.webp", "card": f"/assets/armory/{k}/card.webp",
            "duel": {"guardOne": f"/assets/armory/{k}/guard-one.webp", "guardTwo": f"/assets/armory/{k}/guard-two.webp",
                     "slapSide": f"/assets/armory/{k}/slap-side.webp", "anchors": anchors[k]}}}
        manifest["hands"] = [h for h in manifest["hands"] if h["key"] != k] + [entry]
        print("built", k, flush=True)
    json.dump(manifest, open(manifest_path, "w", encoding="utf-8"), indent=2)
    json.dump(anchors, open(anchors_path, "w", encoding="utf-8"), indent=1)


if __name__ == "__main__":
    main()
