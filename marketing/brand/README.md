# After Round 1: brand kit (logo pack, social promo set, flyers)

![Contact sheet: every file in the kit](contact-sheet.jpg)

The **AR1** mark from the admin dashboard (`<span class="title-3d gold">AR1</span>`: Luckiest Guy, a gold face, gold then
emerald extrusion, a dark-green stroke) rebuilt as a real 3D object, then used across a launch kit for social media and print.
Everything is generated from the game's own fonts, colours and art and from real screens of the app; nothing here is
stock or AI imagery. The fonts (Luckiest Guy, Lilita One, Nunito, Permanent Marker) are SIL Open Font License, so logo and
merch use is fine.

## What's here

### `logo/`

| File | Size | Use |
| --- | --- | --- |
| `ar1-3d-4096.png`, `-2048`, `-1024`, `-512` | 4096×2048, 2048×1024, 1024×512, 512×256 | The 3D mark, transparent, soft contact shadow. Screens, video, decks. |
| `ar1-3d-on-navy-2048.jpg` | 2048×1024 | The mark on the navy stage (adire pattern, gold glow). |
| `lockup/ar1-lockup-horizontal-for-dark-bg.png` / `-for-light-bg.png` | 3000×1000, transparent | AR1 + AFTER ROUND 1 + "Same games. Bigger vibes." On light grounds AFTER turns navy and the tagline ink. |
| `lockup/ar1-lockup-stacked-for-dark-bg.png` / `-for-light-bg.png` | 2000×2000, transparent | Stacked lockup. |
| `lockup/ar1-lockup-horizontal-on-navy.jpg`, `lockup/ar1-lockup-stacked-on-navy.jpg` | 3000×1000, 2000×2000 | Lockups on the navy stage. |
| `app-icon/ar1-badge-1024.png`, `-512.png` | 1024², 512² | Badge: rounded square, navy gradient, gold ring, kente band. Transparent corners. Profile pictures, web. |
| `app-icon/ar1-ios-1024.png` | 1024² | iOS / App Store icon: full square, opaque, no ring (iOS draws its own corners). |
| `app-icon/ar1-android-foreground-432.png`, `-background-432.png` | 432² each | Android adaptive icon layers (mark inside the 264 px safe circle). |
| `vector/ar1-2colour.svg` | vector | Gold letters on an emerald keyline: print, stickers, embroidery. |
| `vector/ar1-gold.svg`, `ar1-white.svg`, `ar1-black.svg` | vector | One-colour versions (letters only). |
| `brand-sheet.png`, `brand-sheet.pdf` | 3200×2262, A3 landscape | One page: logo variants, clear space and minimum sizes, colours with hex/RGB, fonts, do's and don'ts. |

The SVGs are the font's own outlines (TrueType quadratic Béziers copied straight out of Luckiest Guy by `tools/mark.py`),
not a bitmap trace. The keyline is the letters' union grown by 0.105 em with round joins and closed so small notches fill.

### `social/` (JPEG, quality 90, full-resolution colour)

| File | Size |
| --- | --- |
| `feed-1080x1080/01-hero-launching-soon.jpg`, `01-hero-play-free-now.jpg` | 1080×1080 |
| `feed-1080x1080/02-duel-lose-take-the-slap.jpg` | 1080×1080 |
| `feed-1080x1080/03-story-face-the-gods.jpg` | 1080×1080 |
| `feed-1080x1080/04-hands-collect-heritage-hands.jpg` | 1080×1080 |
| `feed-1080x1350/01-how-to-play.jpg`, `02-daily-chest-mai-gadi-sule.jpg` | 1080×1350 |
| `story-1080x1920/01-launch-launching-soon.jpg`, `01-launch-play-free-now.jpg`, `02-duel-lose-take-the-slap.jpg`, `03-gods-face-the-gods.jpg` | 1080×1920. Text stays out of the top 12% and the bottom 20% (platform UI). |
| `banners/x-twitter-header-1500x500.jpg` | 1500×500, clear of the profile photo (bottom-left) |
| `banners/facebook-cover-1640x624.jpg` | 1640×624, words inside the middle ~1110 px that phones show |
| `banners/youtube-banner-2560x1440.jpg` | 2560×1440, words inside the 1546×423 safe area |
| `banners/linkedin-banner-1584x396.jpg` | 1584×396, clear of the profile photo (left) |
| `og-image-1200x630-launching-soon.jpg`, `og-image-1200x630-play-free-now.jpg` | 1200×630 link preview |
| `whatsapp-1080x1080-launching-soon-qr.jpg` | 1080×1080 with the QR code |

Two call-to-action variants where it matters: **Launching soon** (green chip; the copy says the game is "coming online")
and **Play free now** (coral chip; "now online"). The feature posts carry "Free to play" and the URL, true in both phases.

### `flyers/`

| File | Size |
| --- | --- |
| `after-round-1-flyer-a4-launching-soon.pdf`, `-play-free-now.pdf` | A4 + 3 mm bleed (216×303 mm page; TrimBox 210×297 mm and BleedBox set) |
| `after-round-1-flyer-a4-*-300dpi.png` | 2480×3508 (A4 at 300 dpi, trimmed) |
| `after-round-1-flyer-a5-launching-soon.pdf`, `-play-free-now.pdf` | A5 + 3 mm bleed (154×216 mm page; TrimBox 148×210 mm) |
| `after-round-1-flyer-a5-*-300dpi.png` | 1748×2480 (A5 at 300 dpi, trimmed) |
| `after-round-1-flyer-digital-1080x1350-*.jpg` | 1080×1350 |

Headline ("Call your number. Count what they can't play. Take the slap."), four features (Slap Duel, Count of the Gods,
heritage hands, your people), the perks (free to play, guests welcome, 300 coins to start, daily chest), the URL and a QR
code for `https://afterround1.tech`. The QR codes are generated with `segno` (error correction H, so the small AR1 in the
middle is safe) and every render is decoded with two OpenCV detectors at three scales (`python3 tools/qr.py --check …`).

**Print notes.** The PDFs are the print masters: vector text with the fonts embedded, vector kente and rays, images at
≥400 dpi where placed, 3 mm bleed with an exact A4/A5 TrimBox and the BleedBox set (no crop marks; most printers prefer the
boxes). In the PDFs the 3D headline type uses flat faces (the in-app colours) instead of the metallic gradient of the PNGs,
because Chromium rasterises gradient-clipped text into visible patches in PDFs. They are RGB, as browsers print. The
palette converts predictably to CMYK: navy prints as a rich dark, gold/yellow/coral/cream are in the coated gamut; the two
brightest greens (#2ED38F glow, #0E9F6E) will print a touch duller, so ask for a proof if the green chip matters. The 300 dpi
PNGs are stored as 256-colour PNGs (libimagequant, the pngquant engine) to keep the kit small; the fine dither is invisible in
print and at normal viewing sizes. Use the PDF when you want the full-colour master.

### Real art and screens used
Clay hands (`frontend/public/assets/hands`), armory hand cards and slap art (Benin Bronze, Durbar Royal, Adire Indigo,
Ankara Palm, Classic Palm), the five gods' portraits and Kpàtá, the clan banners, the Count of the Gods logo, the market
gate, Mai Gadi Sule, and eight real app screens in `assets/screens/` (the production web app at 390×844, device scale 3,
picked from the launch trailer's recordings by `tools/screens.py`). Needle speeds on the hand cards come from the game's
own rule (`Rules.HandNeedle`: pricier hands sweep slower).

## How the 3D AR1 is made

1. `tools/fonts.py` unpacks the WOFF2 fonts to TTF and converts Luckiest Guy to a three.js **typeface JSON** (fontTools,
   facetype.js layout).
2. `tools/mark.py` sets "AR1" from the real glyphs (tracking 0.075/0.07 em), and writes the layout, the keyline and the SVGs.
3. `tools/logo3d.html` (three.js 0.186, headless Chromium on SwiftShader) loads the font with `FontLoader` and turns each
   letter into shapes exactly as `TextGeometry` does, then extrudes them with its own bevel builder: a quarter-round bevel
   (0.05 em out, 0.07 em deep, 16 segments) with **analytic normals** (smooth across the bevel and curves, sharp at real
   corners; three's own extrusion is faceted, and re-smoothing it smeared on tight curves), smaller bevels in the counters.
   Materials: `MeshPhysicalMaterial` polished gold (metalness 1, roughness 0.16, bevel 0.12) for the face and bevel, a
   deeper gold band (the in-app #b97d10 layer), then emerald enamel walls (clearcoat). Light: an HDR studio dome built for
   the job (a softbox whose lower edge paints the bright-top / dark-band / warm-bounce sweep across the face, strip lights
   for the vertical bevels, a rim light for the top edges, a floor) through `PMREMGenerator`, plus a key, a fill and an
   under light for the walls; Khronos PBR Neutral tone mapping. The mark leans back 16° under an 18° lens so the walls show
   under the letters, like the in-app extrusion.
4. `tools/render-logo.mjs` renders a 10240×5120 frame in 2048 px tiles (`setViewOffset`, MSAA on), `tools/logo.py`
   stitches them, downsamples in premultiplied alpha (no fringes), adds the contact shadow and writes 4096/2048/1024/512.

All the look lives in `tools/ar1-3d.json` (gold colour, roughness, bevel, tilt, lens, light shape).

## Re-render

You need Node 22, Python 3.11+ and Chromium (Playwright's build in `/opt/pw-browsers`, or set `AR1_CHROME`, or
`npx playwright install chromium`).

```bash
cd marketing/brand
npm install
pip install pillow numpy fonttools brotli shapely segno opencv-python-headless pikepdf imagequant

tools/build.sh                 # everything (≈10 min; the 300 dpi flyers are the slow part)
tools/build.sh social/feed     # only outputs whose path contains a filter (the 3D logo is reused)
python3 tools/logo.py          # only the 3D mark (≈30 s)
python3 tools/screens.py       # re-pick the app screens after re-recording the trailer footage
python3 tools/contact_sheet.py # the review sheet
```

`node tools/render.mjs` prints a warning when any text leaves its canvas or safe zone (`--strict` makes that fail).

## Edit the copy or layouts

- Every design is an HTML page in `templates/` with the game's fonts and colours (`templates/kit.css`, shared components;
  `templates/social/social.css`). Change the words right in the HTML.
- CTA variants: elements marked `data-cta="soon"` or `data-cta="now"` show only in that variant; `tools/jobs.mjs` renders
  each page with `?cta=soon|now`. Other switches are `?v-kind=…` (banner size, flyer size, icon kind) and `?v-layout`/`?v-bg`
  for the lockups.
- Sizes, file names and formats: `tools/jobs.mjs`. Captures are 2× (print: 2× of 300 dpi) and downsampled with Lanczos by
  `tools/finish.py`, which also sets the PDF boxes and keeps the PDFs light.
- Letter spacing and the keyline: `tools/mark.py`. The 3D look: `tools/ar1-3d.json`.

## Using the new logo in the app (not done in this change)

- **Admin header**: `frontend/src/app/admin/_components/AdminShell.tsx` shows the CSS `title-3d gold` "AR1". Copy
  `logo/ar1-3d-512.png` to `frontend/public/brand/` and swap the span for an `<img>` about 20 px tall (keep `alt="AR1"`), or
  keep the CSS version on small screens.
- **App icons**: `tools/brand/icons.py` builds `favicon.ico`, `icon.png`, `apple-icon.png` and the PWA icons from the clay
  fist. To switch to AR1, point it at `logo/app-icon/ar1-ios-1024.png` (apple-icon, full square) and
  `ar1-badge-1024.png` (icon, PWA), and use the Android layers for the maskable icon. The badge reads at 48 px; at 16 px the
  fist (or the flat `vector/ar1-2colour.svg`) stays clearer, so keep a simple favicon.
- **Link previews**: copy one `social/og-image-1200x630-*.jpg` to `frontend/public/og-image.jpg` and add
  `openGraph: { images: ["/og-image.jpg"] }` (and `twitter: { card: "summary_large_image" }`) to the metadata in
  `frontend/src/app/layout.tsx`.

## Layout

```
logo/  social/  flyers/   the deliverables
contact-sheet.jpg         every file, labelled with its size
templates/                the HTML designs (kit.css, kit.js, logo/, social/, flyers/, brand-sheet.html)
tools/                    fonts.py, mark.py, logo3d.html, render-logo.mjs, logo.py, screens.py, qr.py, render.mjs, jobs.mjs, finish.py, contact_sheet.py, build.sh
assets/screens/           the real app screens used in the mockups
.build/, node_modules/    generated, gitignored
```
