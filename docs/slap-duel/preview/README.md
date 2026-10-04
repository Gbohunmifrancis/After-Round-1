# Slap Duel preview

![Slap Duel preview](poster.jpg)

An animated, playable preview of the Slap Duel (see [`../BUILD.md`](../BUILD.md)). It is built to confirm the look before the feature goes into the app.

- **Hands:** the app's own clay hands, re-posed into the owner's guard pose. The hand is held out sideways like a blade, fingers straight and pressed together pointing at the slapper, thumb along the top, and the back of the hand facing out. Two hands pressed palm to palm are the default; one hand is a toggle.
- **Animation:** the same patterns as the match reveal in `frontend/src/three/TableWorld.ts`: the wooden table, camera sway and shake, the lift, set and slam timing, squash and stretch, dust and glow.
- **Rules:** the gauge, ratings, resolution, coin debit and caps come from `src/rules.js`, a line-for-line port of BUILD.md §4 (`node tools/rules.test.mjs`).
- **Sound:** synthesized in the browser, in the app's afrobeat style.

## Run

```bash
cd docs/slap-duel/preview
npm install                 # esbuild, playwright, three (dev only)
npm run dev                 # http://127.0.0.1:4321/
node tools/build.mjs        # dist/after-round-1-slap-duel.html (self-contained page)
node tools/capture.mjs      # dist/slap-duel-preview.mp4 + poster (deterministic frames + offline-rendered audio)
```

Controls in the preview:
- **You are:** defender or slapper.
- **Guard:** two hands or one hand.
- **Slap from:** side or above.
- **Camera:** table or close.
- **Hands:** your hand and the opponent's, from 8 skins.
- **Opponent:** Chill, Sharp or Oga.
- **Coins:** Stakes or Practice.
- **Sound, music and reduced motion.**

**Watch demo** plays a Perfect hit, a dodge, a glancing blow and a Great hit.

## How the guard art is made

`tools/armory/duel_pose.py` builds the pose from the open-palm clay render:
1. It cuts out the fingers and thumb and rotates each finger about its base until they lie parallel and touching.
2. It tucks the thumb along the top.
3. It removes the palm creases, adds knuckle bumps and grafts real nails from the fist render, so the palm view becomes the back of the hand.

`tools/armory/gen.py --duel-only` then applies every armory skin recipe and writes the following for all 15 hands, into `frontend/public/assets/armory/<key>/`:
- `guard-two.webp`
- `guard-one.webp`
- `slap-side.webp`
- `duel-anchors.json`: wrist pivot, strike point, top edge and fingertips.

`node tools/sync-duel.mjs` copies the 8 preview skins here.

## Layout

```
src/        index.html, styles.css, main.js, bus.js, clock.js (capture mode), rules.js, director.js (state machine + demo),
            assets.js, duel-anchors.js, stage.js (three.js table + sprite hands), ui.js (HUD, gauge, panels), sound.js
lab/        per-module test pages
tools/      serve, shot (deterministic screenshots), build, capture, sync-duel, rules/director tests
SPEC.md     the contract the modules were built against
```
