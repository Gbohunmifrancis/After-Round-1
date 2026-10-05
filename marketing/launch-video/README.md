# After Round 1: 30-second launch trailer

![Poster](poster.jpg)

| File | What |
| --- | --- |
| `after-round-1-launch-30s-vertical.mp4` | 1080×1920, 30 fps, H.264 + AAC, 30.0 s. TikTok, Reels, WhatsApp Status, Shorts. |
| `after-round-1-launch-30s-landscape.mp4` | 1920×1080, same edit: the phone on the brand background, captions beside it. YouTube, X, the website. |
| `poster.jpg` | 1080×1920 end-card frame (cover image for the vertical upload). |
| `thumbnail.jpg` | 1280×720 end-card frame (YouTube thumbnail). |
| `contact-sheet.jpg` | One frame per second of the vertical cut, for review. |

Every phone shot is the real web app (production build) talking to the real API, recorded at 390×844 CSS px and device scale 3.
The hook, the captions, the transitions and the end card are motion graphics made from the game's own brand: its fonts
(Luckiest Guy, Lilita One, Nunito), colours, adire pattern, kente strip, clay hand renders, logo and app icon. The music and
every sound effect are synthesized with the game's own WebAudio instruments (`frontend/src/duel/sound-kit.js`,
`sound-lib.js`): no samples, no licensed music.

## The edit (110 BPM, cuts on the beat)

| Time | Beat | Caption | Picture |
| --- | --- | --- | --- |
| 0.00–1.64 | 0–3 | SAME GAMES. / BIGGER VIBES. | Kente wipe on navy, the splash's clay hands slam on beats 1 and 2 |
| 1.64–2.73 | 3–5 | AFTER ROUND 1 | The real loading screen slams in under the logo: its hands slam, the total pops, it fades into Home |
| 2.73–7.09 | 5–13 | CALL YOUR NUMBER. | Story match vs Kpàtá: the 3D table, 7 tapped, scroll, Lock Number |
| 7.09–10.91 | 13–20 | COUNT WHAT THEY CAN'T PLAY. | The Oracle's Whisper and the finger picker → the drop, the count, WIN, confetti |
| 10.91–15.27 | 20–28 | LOSE? TAKE THE SLAP. | The slap duel: needle, a Perfect press, PAH!, coins move |
| 15.27–19.64 | 28–36 | FACE THE GODS. SAVE YOUR CLAN. | Clan banners → the journey map → Kpàtá's entrance |
| 19.64–22.91 | 36–42 | COLLECT HERITAGE HANDS. | Shop hands with needle chips → day 7 unlocks Mai Gadi Sule |
| 22.91–26.18 | 42–48 | PLAY YOUR PEOPLE. CLIMB THE YARD. | Who's around (online, in a match) → the live leaderboard |
| 26.18–30.00 | 48–55 | LAUNCHING SOON · afterround1.tech · Play free · Guests welcome | End card with the fist icon and a pulsing CTA |

Captions and the end card keep out of the top 12%, the bottom 20% and the right 15% of the vertical frame (platform UI); the vertical layout is centred a little left for that reason. The phone footage itself runs into the bottom band (it is picture, not text).

## Re-render

Everything lives in `tools/`. You need Docker, the .NET 10 SDK, Node 22, ffmpeg, and the Playwright Chromium build in
`/opt/pw-browsers` (or change the path in `tools/browser.mjs`).

```bash
cd marketing/launch-video && npm install

# 1. The app, on a scratch database (never your dev data):
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d postgres redis      # from the repo root
#    API on :5098 (Development), with the settings the slow frame-by-frame capture needs:
ASPNETCORE_ENVIRONMENT=Development Cors__Origins__0=http://127.0.0.1:3098 \
ConnectionStrings__Postgres="Host=localhost;Port=5432;Database=ar1_launchvideo;Username=afterround1;Password=afterround1" \
ConnectionStrings__Redis="localhost:6379,defaultDatabase=9" \
Auth__AccessTokenMinutes=600 SignalR__ClientTimeoutSeconds=3600 Story__MindDelayScale=0.35 \
  dotnet run --project backend/src/AfterRound1.Api --no-launch-profile --urls http://127.0.0.1:5098
#    Web: a production build pointed at that API, served on :3098
cd frontend && NEXT_PUBLIC_API_URL=http://127.0.0.1:5098 npx next build
cp -r public .next/standalone/ && cp -r .next/static .next/standalone/.next/ && PORT=3098 HOSTNAME=127.0.0.1 node .next/standalone/server.js

# 2. Data: a cast that really plays matches, a hero two levels into Story Mode with gifted hands, a rookie for the clan choice.
node tools/seed.mjs
tools/prime-streak.sh            # day 6 of the hero's daily streak; then restart the API (it keeps players in memory)

# 3. Footage (→ .work/footage), 4. soundtrack + composite + encode (→ this folder)
node tools/record.mjs streak splash story clans shop players leaderboard match
node tools/compose.mjs
```

`node tools/record.mjs shop` re-takes one shot; `node tools/compose.mjs --frames 0,90,450` renders stills of chosen frames
into `.work/stills`; `--only vertical` encodes one format. The edit itself (cut points, in-points, framing, sound cues) is
`tools/timeline.mjs`. After a UI change, re-record the affected shots and check the in-points there (each recording also
writes `.work/footage/<shot>.json` with the frame of every tap). The streak shot can be taken once per priming (it claims
the day-7 reward), so run `prime-streak.sh` and restart the API before re-taking it.

## How the footage is recorded

Software WebGL renders a 1170×2532 frame in about a second, so the browser runs on **virtual time** (`tools/timeshim.js`,
injected before the app loads): `Date`, `performance.now`, timers, `requestAnimationFrame` and every CSS animation and
transition only move when the recorder steps them, 1/30 s per frame. Animations come out perfectly smooth whatever the render
speed.

The server cannot be slowed down, so the match and the duel are recorded as a **delayed replay of a live session**
(`record.mjs`, `recordMatch`). The match page opens and freezes; socket messages and API responses from then on are held and
stamped with their real arrival time. An actor plays the whole match through the REST API in real time (target, lock,
fingers, lock, and the duel press timed to the exact millisecond the needle crosses the green, which is what makes the
Perfect real) and snapshots the match every 50 ms. Knowing how every round ended, the recorder then replays the session on
the page at its true pace, makes each of the actor's moves as a real touch on the same virtual beat, and drops the page's
duplicate hub call for that move (the server already has it). What you see is the server's real session, frame for frame.

Development-only settings used for the capture (none of them change the game): long access tokens and socket timeouts (the
frozen page must not be signed out), and faster story-bot reaction times (`Story:MindDelayScale`). The streak is primed in the
scratch database because there is no way to fake six past days through the API; the claim itself is made in the app.
