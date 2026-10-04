# Hand Armory asset generator

Rebuilds `frontend/public/assets/armory/` (15 heritage hands × fingers 0–5, slap pose, guard pose, shop card, plus FX sprites and `manifest.json`).

```bash
pip install pillow numpy scipy fonttools brotli
HAND_RENDERS=/path/to/renders python3 gen.py            # all hands (~9 min)
HAND_RENDERS=/path/to/renders python3 gen.py benin-bronze  # one hand
```

`HAND_RENDERS` must contain the original 1920×1920 transparent clay-hand renders as `hand-1.png` … `hand-5.png` and the fist composite `hand-0.png`. The renders are kept out of git (≈17 MB). The fist was made by removing the raised index finger from `hand-1` and cloning the middle-finger knuckle into its place.

Each hand in `HANDS` (top of `gen.py`) is a recipe: a skin material (luminance mapped through a colour ramp), a cuff textile drawn procedurally and re-shaded with the original cuff's lighting, optional overlays (henna, Uli lines, resist dots, invented glyphs, embers, patina) and wrist jewellery. Stats and prices in `HANDS` are written to `manifest.json`, which is the source of truth for the catalog seed.
