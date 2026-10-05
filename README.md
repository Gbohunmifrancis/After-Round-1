# After Round 1

**Same games. Bigger vibes.** A Nigerian-inspired social finger-count game: everybody picks a target number, everybody lays 0–5 fingers, the total is counted on the beat, and whoever called it takes the round.

This repository is the first playable vertical slice described in the product documents under [`docs/`](docs): a server-authoritative .NET 10 backend with a pure rules engine, real-time SignalR match play, a ledger-based economy with an optional number-reservation auction, computer opponents, a Bachs.io payment adapter, admin analytics, and a mobile-first Next.js client styled on the **Lagos Night Energy** theme.

| Area | Status |
| --- | --- |
| Rules engine (feasibility, zero/fist, no-repeat, board 0–5×players, elimination, slap-duel engine, powers, auction resolution, replay hashes) | ✅ 57 unit tests |
| Match orchestrator (server-timed phases, reconnect grace, abandonment, bots, rewards) | ✅ |
| 1v1 challenge, quick match, computer fallback, group rooms with codes | ✅ |
| Economy ledger: Round Points vs Game Coins, holds, refunds, idempotency | ✅ |
| Number reservation auction with explainable pricing, ranked kill-switch | ✅ |
| Shop, inventory, equip; weekly / season / all-time leaderboards | ✅ |
| Bachs.io hosted checkout, signed + idempotent webhook fulfilment, refunds, disputes, reconciliation | ✅ (real client when `BACHS_API_KEY` is set; fake client otherwise) |
| Elimination group rooms, end-of-match Slap Duel (coins from loser to slapper), prize scaled by room weight | ✅ |
| Diabolical characters and hands with powers (casual only, every use announced) | ✅ |
| Bots as named characters; player directory with online status; invites; live leaderboard with bots | ✅ |
| Unique usernames: system names blocked, game words and celebrity names premium | ✅ |
| Admin dashboard at `/admin` (catalog, uploads, bots, usernames, players, flags, orders, audit), analytics, replay | ✅ |
| Next.js screens: login/sign-up, home, play, challenge, room, match, shop, leaderboard, profile, checkout | ✅ |
| Accounts: username + password (PBKDF2), guest play, guest-to-account upgrade that keeps progress, rate-limited auth | ✅ |
| Gamification: XP levels from lifetime Round Points, level-up celebration, 7-day daily reward chest, confetti, 3D buttons | ✅ |
| three.js: 3D wooden match table with tappable number tokens and hand-slam reveal, 3D lobby backdrop | ✅ |
| Sound: synthesized afrobeat/highlife music loops and ~20 game sound effects, no audio files | ✅ |
| Persistence | In-memory (PostgreSQL + Redis are the next step, see below) |

## Run it

Prerequisites: .NET 10 SDK, Node 22+.

```bash
# backend — http://localhost:5080
cd backend && dotnet test && cd src/AfterRound1.Api && dotnet run

# frontend — http://localhost:3000
cd frontend && npm install && npm run dev
```

Open http://localhost:3000 on a phone-sized viewport. Sign up, or jump in as a guest, and you start with 300 Game Coins. **Play Now → Play computer** gives a full match against *Baba Byte*; **Create Room** + add computer players gives a group table; **Challenge** lets two browsers play each other (share the link).

**Admin dashboard:** open http://localhost:3000/admin and sign in with the admin key (`dev-admin-key` by default, `ADMIN_API_KEY` in production) or with a player account whose username is listed in `ADMIN_USERNAMES` (comma-separated). From there admins add and edit hands, characters (a character with a difficulty is a bot), skins, rooms, chants, sounds and coin packs; upload images and audio (type checked from the bytes, no SVG); rename bots; manage reserved and premium usernames; grant coins; flip flags; refund orders; and read the audit log. Every admin route under `/api/v1/admin` accepts the same two credentials.

## How a round works (the rules we shipped)

* Finger values are **0–5**; zero is a closed fist and is included in every feasibility calculation.
* A player **cannot repeat their previous finger value** (per player, not global). If a ruleset ever leaves no legal value the engine allows the full set and records `no_repeat_exception`.
* Targets run from **0 to 5 × the players at the table**: two players 0–10, five players 0–25. The board shrinks as players escape. (Last-digit mapping, 1–10, is still implemented for variants.)
* The server computes the **feasible target set** from the active roster and each player's legal fingers (set-based reachability, no Cartesian enumeration) and publishes a versioned `RuleSnapshot`. Every target carries one of `reachable | selected | reserved | disabled_by_rule | temporarily_unavailable` with copy such as *Not possible with 2 players*.
* Targets are **unique per round**. The server rejects infeasible, taken, reserved or stale submissions with stable codes (`TARGET_NOT_FEASIBLE`, `TARGET_ALREADY_SELECTED`, `FINGER_VALUE_REPEATED`, `STALE_ACTION`, …) even if a modified client sends them.
* Phases per round: **target selection (20s, auction runs alongside) → finger selection (15s) → reveal (7s)**. Deadlines are server time; players who do not lock get a legal random choice and the round records `auto_selected`.
* **1v1**: first to N round wins (3 / 5 / 10, default 5), optional win-by-two. **Group** (elimination, default): whoever hits the total escapes and spectates; play continues until one player is left. Fixed rounds are still available (`format: "rounds"`). Disconnecting past the reconnect grace (30s) forfeits a 1v1 and removes you from a group table.
* **Slap Duel**: slaps only come from losing. At the end of a match the winner (in a group, the first to escape) slaps every loser, last place first, in a timing duel. In Stakes rooms between people the slapper takes the coins from the loser (capped per duel and per day, with a protected floor); Practice and bot duels move no coins. The win prize scales with the room: each human opponent counts 1, each bot ½.
* **Powers** (casual rooms only, off in ranked, every use announced): Third Eye, Shapeshift, Iron Palm, Double Slap, Coin Leech, Slow Needle. They come with diabolical characters and hands. Details in [`docs/slap-duel/BUILD.md`](docs/slap-duel/BUILD.md) §0.
* Every round result carries the ruleset id/version and a SHA-256 `resultHash`; admin replay shows inputs, auctions and events.

## Look, feel and sound

* **Art.** Everything in `frontend/public/assets` was cut from the generated concept art in `docs/concepts` and the five clay-hand renders. The zero/fist hand was composited from the one-finger render. Hand skins tint the same renders, in CSS and in three.js.
* **Fonts.** Self-hosted from `src/app/fonts`: Luckiest Guy (titles), Lilita One (headings and numbers), Nunito (UI), Permanent Marker (street-sign accents).
* **3D table.** `src/three/TableWorld.ts` renders a procedurally textured wooden board with ten number tokens you tap directly. Taken, locked and in-auction states show on the tokens. At the reveal, every hand lifts on "Ready", rises on "Set", and slams down on "Drop" with camera shake and dust. The total then counts up hand by hand and winners glow, with confetti. Without WebGL the 2D wheel and board are used instead.
* **Sound.** `src/lib/sound.ts` synthesizes everything with WebAudio: kick, rim, shaker, agogo bell, talking drum, amapiano-style log drum and a highlife pluck. These play a lobby loop and a faster match loop, plus effects for taps, locks, coins, countdown ticks, the slam, count-up, win, lose, level-up and the chest. Music, effects, volume and reduced motion are in Settings.

## Economy and fairness

* **Round Points** are earned only through play (match entry +10, round hit +50, match win +100, 3-win streak +75) and drive the leaderboards. They are never sold.
* **Game Coins** are earned (+5 entry, +10 hit, +50 win) or bought, and spend on cosmetics and the optional auction. Every change is an immutable ledger entry with an idempotency key; the client never holds an authoritative balance.
* **Reservation auction** (casual only, hard-disabled in ranked and by an admin flag): each reachable target opens with an explainable price (likelihood of the total, feasible-target count, live demand, caps) and a reason code (`RARE_TOTAL`, `POPULAR`, `HIGH_DEMAND`, …). Bids hold credits; a raise holds only the delta; losers are refunded on settlement; the winner's number is locked for the round. Spend is capped per round.
* **Bots** use the same `RuleSnapshot` and the same validation path as humans. Difficulty (Chill / Sharp / Oga) changes decision quality only, never the rules, and is seedable for tests.

## Payments (Bachs.io)

`PaymentService` persists an order, then creates a Bachs hosted checkout (`POST /v1/checkout-sessions` with a `pricing` block, `reference` = order id, `Idempotency-Key: order_{id}`, retried with jitter on 5xx and timeouts). It fulfils **only** on a verified webhook:

* **Verification:** `X-Bachs-Signature-V2` with any matching `v1`, so the current and previous secrets both work during a rotation. The legacy header pair is a fallback. Raw-body HMAC-SHA256, ±300 s tolerance.
* **Fulfilment:** deduplicated on the event `id`, with the amount and currency checked against the order. Underpayments and mismatches go to review, never to fulfilment.
* **Refunds and disputes:** `refund.paid` and lost disputes reverse the coins without ever making a balance negative. Open disputes freeze them.

The return page reads `?checkout_id=` and shows "processing" until the webhook lands. Admins can list orders, read the webhook log and issue refunds under `/api/v1/admin`.

**Modes.** With no API key (local dev) a fake client sends you to `/checkout/sandbox`, which signs and delivers the webhook itself, so the whole path runs without credentials. Set `BACHS_API_KEY` (and `BACHS_WEBHOOK_SECRET`) as GitHub or host secrets and the real client is used automatically. The key prefix picks sandbox or production, and a live key with the dev webhook secret refuses to start.

**Setup.** See [`docs/bachs-integration-notes.md`](docs/bachs-integration-notes.md) for:
* the secrets to set and how they reach the container (`backend/Dockerfile`, `.github/workflows/deploy-api.yml`);
* the webhook URL to register (`/api/v1/webhooks/bachs`), the events and key scopes;
* the sandbox smoke workflow;
* the go-live checklist. Durable storage comes first.

## Slap Duel & Hand Armory

The build document is [`docs/slap-duel/BUILD.md`](docs/slap-duel/BUILD.md); §0 records the owner's decisions, which the code follows. The loser holds both hands out pressed together, back of the hand facing out; both players race a timing gauge to land or dodge the slap; heritage hands from all six geopolitical zones change the coin stakes. The 15 generated hands (fingers 0–5, guard poses, slap, card), FX sprites and `manifest.json` are in `frontend/public/assets/armory/`; the generator is in `tools/armory/`. **Legal:** Stakes duels move purchased currency between players on the outcome of a timing contest. Get Nigerian legal sign-off and an 18+ gate before enabling Stakes in production; until then set rooms to Practice or turn `SlapDuelEnabled` off.

## Usernames

Unique, 3–20 characters, case-insensitive, and checked on a look-alike skeleton (`j0hn_doe` = `johndoe`). System names can never be taken. Game words (5,000 coins) and Nigerian and international celebrity names (25,000 coins) are premium; registered players buy them from their profile. Admins add, reprice or take names off sale. Selling real people's names carries personality-rights and trademark risk; keep celebrity names off sale until legal review.

## Layout

```
backend/
  src/AfterRound1.Rules      pure, deterministic rules engine + bot policy (no I/O)
  src/AfterRound1.Api        minimal API, SignalR hubs (Lobby/Match/Auction), orchestrator, economy, auction, payments, admin
  tests/                     xunit: rules (57) and API integration (85: bot and elimination matches, slap-duel coins, powers, usernames, admin, Bachs)
frontend/                    Next.js 16 App Router, TypeScript strict, Tailwind v4, @microsoft/signalr, zustand
docs/                        BRD, TRD, design system, wireframes, game modes & number economy, Bachs notes, concept screens
```

Real-time contract: hubs at `/hubs/lobby`, `/hubs/match`, `/hubs/auction` (JWT via `access_token`). Every event is a `GameEvent { type, sequence, serverTime, matchId, roundIndex, rulesetId, rulesetVersion, payload }`; clients drop stale sequences, and the REST mirror (`/api/v1/rounds/{matchId}:{round}/target|finger|lock`, `/api/v1/auctions/{id}/bids`) keeps polling clients fully functional.

## What is deliberately not in this slice

* **Durable storage.** State is in-memory behind one `InMemoryStore` so PostgreSQL (ledger, orders, matches) and Redis (SignalR backplane, presence, locks) can replace it without touching services. Restarting the API clears everything.
* **Password reset by email** (the email is collected but no mailer is wired), friends lists and the friends leaderboard, moderation tooling, camera gesture mode, 3D hand assets (a rigged 3D hand model (the table uses the clay renders as camera-facing sprites), and a commissioned chant recording (music is synthesized).
* **A verified live Bachs purchase.** The real client follows the public docs and OpenAPI spec and is unit-tested against a stub, but no real sandbox checkout has been run from CI yet. The smoke workflow does that once a sandbox key is configured. Open questions are listed in the Bachs notes.
