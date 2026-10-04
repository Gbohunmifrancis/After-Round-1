# Slap Duel preview: build spec

This folder is a **standalone animated preview** of the Slap Duel feature (see `../BUILD.md` §3–§4). It must look and sound
like the After Round 1 app ("Lagos Night Energy"), and it is shown to the product owner **before** the real feature is built.
It ships as one self-contained HTML page (a claude.ai Artifact) plus an MP4 capture.

## 1. The pose (the reason this preview exists)

The product owner rejected the earlier guard art (palms facing up/out) and then also rejected a procedural 3D hand
("not the type of hand that I want; follow the existing patterns of animations"). So:

- **Hands are the app's own clay renders, as sprites**: the same clay hands used everywhere in the app, with the
  same skins and Ankara cuffs. They were re-posed into the owner's guard pose by `tools/armory/duel_pose.py`, and
  skinned per hand by `tools/armory/gen.py --duel-only`.
- **Animation follows the existing app patterns**: `frontend/src/three/TableWorld.ts` (the match reveal) is the
  reference for the scene, the sprite hands, timing, easing, squash and stretch, camera shake, dust bursts, glow,
  blob shadows and confetti. Reuse its numbers and feel; do not invent a different style.

The owner's pose (from a private reference photo, kept out of the repo):
- The hand is held out sideways like a blade.
- Fingers are straight, pressed together and pointing at the slapper.
- The thumb lies along the top.
- The back of the hand faces the camera.

Two hands pressed palm to palm look the same from the side, with the far hand's thumb peeking above.

Sprites per hand skin, in `assets/img/duel/<key>/`:

| file | what | orientation |
|---|---|---|
| `guard-two.webp` | **default guard**: both hands pressed palm to palm, seen from the side | fingers point LEFT, cuff on the right |
| `guard-one.webp` | single hand, exactly the photo | fingers point LEFT, cuff on the right |
| `slap-side.webp` | the slapper's flat hand (back of the hand, fingers together) | fingers point RIGHT, cuff on the left |

`assets.js` exports `DUEL[key] = { guardOne, guardTwo, slapSide }` (URLs) and `DUEL_ANCHORS[key]`. Anchors are
fractions of the sprite (x from left, y from top), so they can be used directly as `THREE.Sprite.center` after the
y flip (`center.y = 1 - y`):
- `wrist`: the hand meets the cuff. Use it as the rotation pivot.
- `strike`: the back of the near hand, the slap target (guard sprites).
- `palm`: the slapper's palm centre (slap-side).
- `top`: the thumbs / top edge. Target for "slap from above".
- `tips`: the fingertips.
- `aspect`: width / height.

Game interpretation (to confirm with the owner, so these are toggles):
- **Guard "two" (default):** both hands pressed together. **Guard "one":** a single hand like the photo.
- **Slap from "side" (default):** the slapper's flat hand winds up (rotates back about the wrist, lifted) and swings
  in to land flat on the back of the near hand (`strike`).
- **Slap from "above":** it comes down on the top edge (`top`).
- **Dodge:** the guard snaps back toward the defender (to the right, slightly down), the slap whiffs through; from
  above it smacks the table.
- **Layout:** side-on across the table centre: the defender's guard on the right (fingers pointing left), the slapper
  on the left (fingers pointing right). The roles don't move when "you" change role; the HUD and name tags say who is who.

## 2. Theme (copy, do not invent)

- **Colours:** in `src/styles.css` `:root` (ink #11162e, deep #0a0e22, green #0e9f6e / glow #2ed38f, yellow #f6c744, coral #f05d4e, cream #f4ebd0, gold #d9a441, soft #fff9ee, muted #9aa3c7, wood #7a4a22 / #a3692f / #4d2c12, blue #38bdf8).
- **Fonts:** Luckiest Guy for display titles, Lilita One for headings and numbers, Nunito for UI, Permanent Marker for accents. They are already `@font-face`d in `src/styles.css`.
- **Look:** the source of truth is the real app:
  - `frontend/src/app/globals.css`: `.panel`, `.wood-panel`, `.wood-tile`, `.plank`, `.btn3d` (yellow, coral, blue, dark, wood), `.title-3d` (gold, green, coral), `.pill`, `.coin`, `.xpbar`, `.kente-strip`, `.adire` background, `.eyebrow`, animations.
  - `frontend/src/components/Hud.tsx`, `ResultScreen.tsx`, `Countdown.tsx`.
- **Concept screens:**
  - `docs/concepts/*.jpg`, especially `10-1v1-reveal.jpg` and `03-group-finger-drop.jpg`.
  - Duel mockups: `docs/slap-duel/mockups/{duel,hit,dodge}.jpg` (layout reference; their hand art is the rejected pose).
- **Hand art:** the clay hands in `frontend/public/assets/hands/hand-0..5.webp` and `frontend/public/assets/armory/`.
  The duel sprites above come from the same renders.
- **3D table look:**
  - `frontend/src/three/TableWorld.ts` and `frontend/src/three/textures.ts`: the procedural wood table, glow, shadow and coin textures. Port what you need; do not import from `frontend/`.
- **Sound look:** `frontend/src/lib/sound.ts` (synthesized afrobeat/highlife: kick, rim, shaker, agogo bell, talking drum, log drum, highlife pluck).

## 3. Files and ownership

```
src/index.html    (lead)   fragment: <title>, import map for three, styles link, <div id="app">, main.js
src/styles.css    (ui)     the base tokens + @font-face are at the top; ui.js owns everything below them
src/main.js       (lead)   boot wiring (read it)
src/bus.js        (lead)   event bus
src/clock.js      (lead)   the ONE clock; capture mode (see §7)
src/rules.js      (lead)   pure duel maths from BUILD.md §4, TIMING beats. Do not edit; ask the lead.
src/director.js   (lead)   duel state machine + demo script; emits every duel:* event
src/assets.js     (lead)   image URLs (IMG, CARDS, DUEL sprites + DUEL_ANCHORS), HANDS stats, TIER_COLORS
src/stage.js      (stage)  three.js table scene (port of TableWorld), sprite hands, choreography, VFX. May add src/stage-*.js.
src/ui.js         (ui)     all DOM: HUD, planks, gauge, buttons, bursts, result panel, setup & controls. May add src/ui-*.js.
src/sound.js      (sound)  WebAudio engine. May add src/sound-*.js.
lab/<name>.html   each agent's own test pages (fragments, same import map as src/index.html)
plans/<name>.json each agent's screenshot plans
shots/            screenshots (git-ignored)
```

**Only edit files you own.** If a contract here is wrong or missing, work around it in your own module, and say so in your final report.

Code style:
- Plain modern JS (ES2020 modules), no TypeScript, no frameworks, no extra npm packages. three.js 0.186.1 is the only library.
- Import three as `import * as THREE from "three"` and addons as `from "three/addons/…"`.
- Keep comments short and useful.

## 4. Contracts

### 4.1 `stage.js`

```js
export class Stage {
  constructor(canvas, { bus, clock })   // builds renderer, scene, table, sprites. Handles DPR + resize (ResizeObserver on canvas).
  ready          // Promise resolved when textures are loaded and the first frame can render
  project(what)  // what: "contact" | "slapper" | "defender" | "coinsFrom"; returns {x, y} in CSS px relative to the canvas, or null
  setSafeArea({ top, bottom })  // optional: fractions of the canvas covered by the HUD (default top 0.22, bottom 0.32)
}
```

**Port TableWorld, then add the duel.** Read `frontend/src/three/TableWorld.ts` and `textures.ts` closely, and port
(to plain JS, driven by `clock`, not rAF or performance.now) everything that gives the match its look:
- renderer settings (ACES, exposure 1.05, sRGB, soft shadows, transparent clear);
- lights: hemisphere, warm key with shadow, green and coral rim point lights, a centre light that pulses on impact;
- the round wooden table (procedural top and side textures, rim torus, ground shadow, blue halo);
- the camera: 54° elevation, distance fitted to the aspect, gentle sway, pointer parallax, decaying random shake;
- dust burst particles (`burst()`), additive glow sprites, blob shadows that shrink as a hand lifts, confetti, fireflies.

The duel actors are `THREE.Sprite`s using the duel textures, with `sprite.center` set to the `wrist` anchor so
rotation pivots at the wrist:
- **Guard:** `guardTwo` or `guardOne` by `config.guard` (swap live), skin from the defender's hand key. Right of the
  centre, fingers pointing at the table centre, about the size of the app's seat sprites (2.3 units tall; tune for
  the phone frame).
- **Slapper:** `slapSide`, left of the centre.
- **Glow** sprite behind each (tier colour) and a **blob shadow** under each.

Choreography: reuse TableWorld's easing and numbers (`easeOut` cubic, `easeIn` cubic, the impact spring
`exp(-k*5)*cos(k*14)`, the Set shiver `sin(el/30)*0.05`, shake 1 decaying at 3.2/s, dust 16–30 particles). Times
come from `rules.js` `TIMING`, and `at` is the clock time at the phase start.
- **setup:** both hands idle on the beat (bob like the seats), the guard held in the pose so the owner sees it immediately.
- **intro (1200ms):** "Ready": both lift with an easeOut over 350ms. "Set": the guard rises into position and holds
  with the shiver. The slapper winds up: it lifts, rotates back about the wrist (fingers toward the sky), and holds
  with the shiver.
- **live (≤2500ms):**
  - Tension: the wind-up creeps back a little more over the window, and both shiver.
  - On `duel:press` for the slapper, a small "cocked" pop (scale 1.08 spring). For the defender, the guard squeezes
    (sx 0.96 spring) and its glow flashes.
- **resolve (1800ms):** beats are dodgeYank 0, swing 60, impact 220, tableHit 290, settle 1050.
  - **Hit:**
    - From 60 to 220ms the slapper swings with an easeIn (rotation and translation, plus 2–3 fading ghost sprites
      trailing it, like the app's slap art) so its `palm` lands on the guard's `strike` (side) or `top` (above), in
      front of the guard.
    - At 220ms: the guard spring-squashes and is tinted red, then eases back. The guard recoils (pushed right and
      down, slight rotation) and wobbles.
    - Shake = 0.5 + intensity. Dust burst at the contact in the slapper's tier colour (count by intensity). The centre
      light pulses.
    - The slapper follows through, then lifts away.
  - **Glancing:** the strike only brushes (lands short, deflects up), with a small squash, shake 0.35 and few particles.
  - **Dodged:**
    - The guard yanks right and down with an easeOut in 150ms and wobbles back.
    - The swing passes through empty air and over-rotates, with ghost trail sprites.
    - With "above", the hand smacks the table at 290ms: dust, shake 0.6, a small squash.
  - **NoSlap:** the wind-up sags slowly and the hand droops back to rest. The guard peeks and relaxes.
  - **settle:** both ease back to their setup idle.
  - The winner's glow: green on the side that won the timing. Confetti only when **you** dodged or landed a Perfect.
- **Cameras** (`config.camera`):
  - `table`: the app's match camera (54°).
  - `close`: lower (about 28°) and closer, framing the two hands across the centre.
  - Both are framed so the action sits in the **free middle band** between the HUD (top ~22%) and the gauge and
    button (bottom ~32%) on portrait, and look good on desktop aspects.
- **Reduced motion** (`config.reducedMotion` / `clock.reducedMotion`): no sway, parallax, shake, confetti or shiver.
  Keep the essential motion (the slap still lands) but shorter.
- **Perf:** DPR capped at 1.75 (as the app), no post-processing.

### 4.2 `ui.js`

```js
export class UI {
  constructor(root, { bus, clock })   // builds ALL DOM inside root, including a <canvas> for the stage
  stageCanvas    // HTMLCanvasElement the Stage renders into (fills the game frame, behind the HUD)
  setProjector(fn)  // fn(what) → {x,y}|null in canvas CSS px; use it to place PAH!/WHIFF! bursts at the contact point
  showNoWebGL(err)  // friendly fallback: the guard sprite + a note
}
```

The UI emits:
- `ui:start`, `ui:press`, `ui:next`, `ui:swap`, `ui:setup`, `ui:demo`, `ui:stopDemo`, `ui:resetCoins`.
- `ui:config` with a patch of any `DEFAULT_CONFIG` key from `director.js`.

It listens to every `duel:*` event.

Screens (portrait 390×844 first; it must also look great at desktop sizes):
- **Game frame:** phone-shaped. Full screen below 700px wide. On wide screens it is centred at 9:19.5, with height `min(100dvh - 32px, 900px)`, rounded and glowing, over the `.adire` background.
- **Controls column:** at ≥ 960px, a "Preview controls" column (wood/panel style) sits beside the frame with every config toggle. Below 960px the same controls live in a bottom sheet opened by a ⚙ button in the HUD.
- **HUD (top):**
  - Your avatar with coins (`.coin` + Lilita digits; animate on `duel:wallet`), a round chip (e.g. "Round 3 · You lost"), the opponent avatar with name, and a sound toggle.
  - Under the HUD, a **wooden plank title** (`.plank` + `.title-3d`): defender "Hold your hands out…", slapper "Oya, slap am!". Below it a one-line instruction: "Dodge when the needle hits the green" or "Slap when the needle hits the green".
  - Name tags near the hands: hand name + tier colour + Power (slapper) or Guard (defender) value.
- **Gauge (bottom):**
  - A wide bar with zones Weak | Good | Great | Perfect | Great | Good | Weak, centred on `spec.zoneCenter` with band widths from `rules.js` CONFIG.
  - A white needle at `gaugePosition(clock.now(), spec.startsAt, spec.periodMs)`, smooth with no CSS transition lag.
  - Below it, a thin read-only bar with the opponent's needle (same position, dimmer), their press marker once they press, and the time left.
  - During intro the gauge is armed but dim, with a "Get ready…" 3-2-1 feel. On your press, freeze a marker at your position with your rating.
- **Action button:**
  - One huge `.btn3d`: coral **SLAP!** or blue **DODGE!**.
  - It works by tap, Space, Enter, and tapping the gauge.
  - It is disabled outside live. It shows "Wait for it…" on `duel:early`.
- **Resolve:**
  - The PAH! burst (`IMG.impactPah`) pops at the projected contact point with a scale-stamp, on the impact beat with kind "hit". A smaller "pap" for "glance". The WHIFF! swoosh (`IMG.dodgeWhiff`) for "whiff".
  - The rating stamp image (`IMG.rating[rating]`) stamps in on the `stamp` beat. "Frozen" has no image: render a CSS stamp in the same style.
  - On `coins`, a coral coin-loss chip "−24" flies off the payer's coins (CSS chip; `IMG.coinLoss` is a reference only). In Practice it reads "Practice · would be −24".
  - A red edge flash and a light HUD shake on a hit (not with reduced motion).
- **Result panel:**
  - Bottom sheet in `.panel` style. Title by outcome: PAH! Slap landed / Glancing blow / WHIFF! Dodged / No slap.
  - Two timing rows (slapper and defender: accuracy %, rating chip, and a mini bar showing where they pressed against the zone).
  - **The formula with the real numbers:** `20 × 0.96 × 1.42 ÷ 1.12 = 24 coins`, plus the cap line if `money.limitedBy`, and "Burned, not paid to the winner".
  - The match "Slap record" row.
  - Buttons: `Next round ›` (yellow), `Swap roles` (blue), `Setup` (dark).
  - During the demo, show "Demo 2/4 · Defender dodges" and auto-advance (the director does it).
- **Setup (phase setup):**
  - A compact card over the lower part of the frame. Keep the upper half clear so the 3D pose is visible.
  - Eyebrow "Preview · Slap Duel" and title "Slap Duel".
  - One line: "Loser holds their hands out. Winner slaps. Both race the gauge."
  - Big buttons: **Start duel** (yellow) and **Watch demo** (blue).
  - Quick chips for You are (Defender/Slapper) and Guard (Two hands/One hand).
- **Preview controls (all config):**
  - Segmented controls for youAre, guard (Two hands / One hand), slapFrom (Side / Above), camera (Table / Close), bot (Chill / Sharp / Oga) and stakes (Stakes / Practice).
  - Hand pickers for your hand and their hand: a horizontal row of the 8 card thumbnails with name, tier and P/G.
  - Toggles for sound, music and reduced motion, plus "Reset coins".
  - Every control works mid-duel; visual ones apply live.
- **Accessibility:**
  - Real buttons, visible focus rings, `aria-live` announcements for outcome and coins, and `prefers-reduced-motion` respected (and the toggle).
  - Touch targets ≥ 44px; no horizontal scroll at 390px; safe-area padding.

### 4.3 `sound.js`

```js
export const sound = {
  attach({ bus, clock })   // subscribe to bus events and play sounds; also listens to duel:config for sound/music toggles
  unlock()                 // create/resume AudioContext; call on first pointerdown/keydown (attach installs listeners)
  play(name, opts)         // public for the UI (e.g. "tap", "toggle")
  renderOffline(durationMs) // → Promise<AudioBuffer>: re-renders everything played so far (logged with clock times) in an OfflineAudioContext
  toWav(audioBuffer)        // → ArrayBuffer (16-bit PCM WAV)
}
```

- Everything is synthesized with WebAudio (no files).
- Music: a tense afrobeat duel loop (≈112 BPM: kick, shaker, agogo bell, talking-drum fills, log-drum bass) that ducks on impacts. In setup and result, a calmer groove.
- SFX:
  - intro talking-drum roll and "ready" hit; gauge needle ticks at each sweep end (subtle); your press "lock" (slapper: leather creak/whip load; defender: tense knock); rising tension riser during live.
  - swing whoosh; **PAH!** slap (meaty: skin smack transient + body thump + short room; intensity scales level and brightness); glancing "pap"; WHIFF! air swoosh + "womp"; table thud.
  - rating stingers (Perfect, Great, Good, Weak, Frozen); coin-loss jingle (descending); result win and lose stingers; UI tap and toggle.
- Every sound is a function `(ctx, dest, when, opts)` so the same code runs live and offline.
- Capture: in capture mode (`clock.capture`), do not play live audio. Log `{t: clock.now(), name, opts}` for every sound and music bar so `renderOffline` can rebuild the soundtrack exactly.

## 5. Bus events (all synchronous)

| Event | Payload |
|---|---|
| `duel:config` | full config object (see `DEFAULT_CONFIG` in director.js) |
| `duel:phase` | `{ phase, at, spec, config, result, money, demo, record? }` |
| `duel:press` | `{ role: "slapper"\|"defender", who: "you"\|"opp", at, score: {position, accuracy, rating, pressedAt} }` |
| `duel:early` | `{}`: you pressed during the intro |
| `duel:resolved` | `{ spec, result, money }` |
| `duel:beat` | `{ name: dodgeYank\|swing\|impact\|tableHit\|stamp\|coins\|settle, outcome, intensity, slapFrom, kind?, rating?, role?, amount?, wouldDebit?, youPay? }` |
| `duel:wallet` | `{ balance, delta, lostToday, record }` |
| `duel:demoDone` | `{}` |
| `ui:*` | see §4.3 |

Object shapes:
- `spec` = `{ id, round, you, startsAt, periodMs, windowMs, zoneCenter, slapper:{who,name,avatar,hand,handName,tier,power,guard}, defender:{…}, stakes, balanceBefore }`.
- `result` = `rules.resolveDuel(...)`.
- `money` = `{ raw, rounded, debit, wouldDebit, limitedBy, stakes, youPay, formula:{base,intensity,power,guard} }`.

## 6. Quality bar

- **Theme:** it must look like a screenshot of the real After Round 1 app, with chunky 3D buttons, wood planks, gold display type and kente accents. Never a generic dark dashboard.
- **Feel:** like the app's reveal: anticipation, overshoot, squash and stretch, and settle. Nothing linear. Reuse TableWorld's easing.
- **No layout bugs:** no overlaps, clipped text or horizontal scroll at 390×844, 430×932, 768×1024 or 1440×900.
- **Console:** no errors or warnings.
- **Speed:** 60fps on a mid phone; it must also run in swiftshader for screenshots.
- **Capture:** it must work in capture mode (`#capture`). Nothing may depend on `performance.now()`, `Date.now()` or `setTimeout` for animation; use `clock`.

## 7. Tooling

```
npm run dev                      # http://127.0.0.1:4321/ → src/index.html (lab pages at /lab/<name>.html)
node tools/shot.mjs --page /lab/hand-a.html --plan plans/hand-a.json --out shots/hand-a/s   # deterministic screenshots
node tools/shot.mjs --page /src/index.html --at 0,1500,4000 --out shots/app                 # quick multi-shot
node tools/build.mjs             # dist/after-round-1-slap-duel.html (self-contained)
node tools/rules.test.mjs        # rules checks
```

- `shot.mjs` opens the page with `#capture`, waits for `window.__previewReady === true`, and steps time with `window.__advance(ms)`.
- Plan steps:
  - `{at, shot}`: `at` is absolute virtual ms since load.
  - `{after: ms}`: relative advance.
  - `{until: "resolve", plus: 220}`: advance until `window.__director.phase` matches, then `plus` more ms. Use this
    to land exactly on beats, since press times vary.
  - `{eval}` and `{click}`: run code or click.
  - `{size: [w, h]}`: resize.
- Default viewport is 390×844 at DPR 2; pass `--w --h --dpr` to change it.
- Scripted outcomes: `window.__director.startDuel({ slapper: 0.97, defender: 0.5 })` forces exact accuracies (`null` =
  no press). For example, Hit = `{slapper: .95, defender: .5}`, Dodged = `{slapper: .6, defender: .93}`,
  Glancing = `{slapper: .74, defender: .745}`, NoSlap = `{slapper: null, defender: .7}`.
  `__director.runDemo()` plays all four.
- **Look at your screenshots** with the Read tool. That is the only way to judge visuals.
- swiftshader is slow, so prefer `--dpr 1` while iterating.
- Every lab page must set `window.__previewReady = true` when ready and use `clock` for all animation.
- Run tools from `docs/slap-duel/preview/`. Each shot run starts its own server on a random port, so agents never collide.
