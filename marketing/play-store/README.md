# After Round 1: Google Play store listing

![The eight phone screenshots as one panorama](preview-panorama.jpg)

Everything the Play Console's **Main store listing** asks for, built from the game's own art and real screens of the app.
Every screenshot shows a real mobile screen: the production web app talking to the real API, recorded at 390×844 CSS px with
device scale 3 (from the launch trailer's recordings, see `marketing/launch-video/README.md`).

## Upload

| Console field | File | Spec it meets |
| --- | --- | --- |
| App icon | `icon/after-round-1-play-icon-512.png` | 512×512, 32-bit PNG, 257 KB (limit 1 MB). Full square and opaque: Play rounds the corners itself (30 % radius), so the AR1 mark sits inside the keylines and nothing important is in the corners. No added shadow. |
| Feature graphic | `feature-graphic/after-round-1-feature-graphic-1024x500.png` | 1024×500, 24-bit PNG (no alpha). The slap sits near the centre (a promo video's play button and some crops cover the edges). No AR1 mark, because Play asks the feature graphic not to repeat the icon. |
| Phone screenshots | `screenshots/phone/01-…` to `08-…`, **in this order** | 8 × 1080×1920 JPEG (9:16), 650–770 KB each (limit 8 MB). Eight is Play's maximum. |
| App name | After Round 1 | 13 / 30 |
| Short description | see below | ≤ 80 |
| Full description | `full-description.txt` | 2,917 / 4,000 |

**The panorama only works in order.** Each screenshot is one slice of a single 8640×1920 picture. The kente ribbon, the
glows and the art on every seam (clay hands, number tokens, the Benin Bronze slap, Sarkin Yatsu, the hand cards, the coins
and the podium) run from one slice into the next, so the carousel reads as one long scene. Upload them 01 → 08. Each slice
also works alone, since every caption and screen sits wholly inside its own slice.

| # | Caption | Real screen |
| --- | --- | --- |
| 01 | AR1 · Same games. Bigger vibes. | Home |
| 02 | Call your number. | A won round: TOTAL 5, WIN, Kpàtá's excuse |
| 03 | Count what they can't play. | Lay your fingers, with the Oracle's Whisper odds |
| 04 | Lose? Take the slap. | The slap duel: PERFECT, PAH!, LOCKED! 100 % |
| 05 | Face the gods. Save your clan. | Story Mode: Kpàtá, the gecko of small lies |
| 06 | Collect heritage hands. | The hand shop with needle speeds |
| 07 | Show up 7 days in a row. | Day 7: Mai Gadi Sule unlocked |
| 08 | Climb the leaderboard. | The weekly podium |

### Alternative set: overlapping screens (`screenshots/phone-overlap/`)

![The overlapping panorama](preview-panorama-overlap.jpg)

The same eight slices and captions, plus a second row of seven real screens tilted across every join, tucked behind the
main screens. Neighbouring screenshots overlap screen-to-screen and the strip reads as one fan of phones:

| Join | Screen |
| --- | --- |
| 01–02 | Who's around |
| 02–03 | Choose your number |
| 03–04 | Oya, slap am (the needle) |
| 04–05 | Choose your clan |
| 05–06 | The journey map |
| 06–07 | Outfits |
| 07–08 | The ranks |

Each join screen is split between two images on purpose, so this set only makes sense uploaded **in order, 01 → 08**.
Upload one set or the other, not both: Play takes eight phone screenshots at most.

### Checked against Play's preview-asset rules

- **Screenshots:** they show the real in-game experience, with no device frames and no hands tapping a device. Captions cover 9–14 % of each image (the limit is 20 %).
- **Banned wording:** there is no "Download/Install now", no "Best", "#1", "Top", "New" or "Free", no price or promo claims, and nothing time-sensitive (no "launching soon").
- **Icon:** no text other than the AR1 mark, and no badges.

## Text

**Short description** (pick one):

- `The finger-count game you grew up on, now online. Call it, count it, slap it.` (77)
- `Call your number. Count what they can't play. Lose? Take the slap.` (66)

**Full description:** `full-description.txt`. It's plain text with `•` bullets. It mentions no website, payment or
price, so nothing points players off Play to pay.

**Release notes** for the first release (255 / 500):

> Welcome to After Round 1! Call your number, lay your fingers and slap your way up the leaderboard. Story Mode: five gods, six clans, 16 levels. Collect heritage hands, keep a 7-day streak to unlock Mai Gadi Sule, and play your people online or as a guest.

**Store settings:**
- **Category and tags:** App category is **Game → Casual**. Suggested tags: Casual, Multiplayer, Party, Competitive multiplayer, Single player.
- **Contact details:** website https://afterround1.tech, privacy policy https://afterround1.tech/privacy (required) and a support email.

## Before you submit

- **Payments:** Play requires **Google Play Billing** for coins and other digital items bought inside an app installed from Play. The web app's Bachs checkout can't be the purchase flow in the Play build. Use Play Billing there, or hide coin purchases in the Android app.
- **Content rating questionnaire:**
  - The slap duel is mild cartoon violence (hands, no injury).
  - Stakes duels move Game Coins between players. Coins can be bought, but they have no cash value and can't be withdrawn. Answer the gambling questions with that in mind.
  - Players choose usernames and see each other online.
- **Data safety form:** the app collects email, username, a device ID and the IP address (used to stop duplicate accounts), and gameplay activity.
- **Promo video (optional):** upload `marketing/launch-video/after-round-1-launch-30s-landscape.mp4` to YouTube and paste the link. Its end card says "Launching soon", so swap it for "Play now" once you're live.
- **Tablets (optional):** add 7- and 10-inch tablet screenshots (at least 4 each, 9:16 or 16:9, 1080–7680 px) only if you list for tablets. They should show the app on a tablet, so they need a new recording at a tablet size.

## Rebuild

The files are rendered by the brand kit's pipeline (`marketing/brand`):

```bash
cd marketing/brand
python3 tools/screens.py                  # only after re-recording the trailer: re-pick the real screens
node tools/render.mjs play-store          # icon, feature graphic and the 8 screenshots (about 1.5 minutes)
python3 tools/playstore_preview.py        # preview-panorama.jpg
python3 tools/playstore_preview.py overlap   # preview-panorama-overlap.jpg
```

| Piece | Where |
| --- | --- |
| Panorama template | `marketing/brand/templates/playstore/panorama.html`: captions and screens in `PANELS`, ribbon heights in `Y`, seam art below them. `?v-panel=N` shows slice N; `&v-layout=overlap` adds the screens on the joins (`SEAMS`). |
| Layout check | The template reports any caption or screen that leaves its slice, and any caption block over 20 % (`--strict` fails the run). |
| Feature graphic | `templates/playstore/feature.html` |
| Icon | `templates/logo/badge.html?v-kind=play` |
