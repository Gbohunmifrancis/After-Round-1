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
| Accounts for everyone (players and admins): email + password sign-up and sign-in, JWT access tokens (30 min) + rotating refresh tokens with reuse detection, lockout after 5 failed sign-ins, admin role in the token, rate-limited auth. No guest play | ✅ |
| Gamification: XP levels from lifetime Round Points, level-up celebration, 7-day daily reward chest, confetti, 3D buttons | ✅ |
| three.js: 3D wooden match table with tappable number tokens and hand-slam reveal, 3D lobby backdrop | ✅ |
| Sound: synthesized afrobeat/highlife music loops and ~20 game sound effects, no audio files | ✅ |
| Story mode "Count of the Gods": 5 gods, 10 heralds, 6 clans, 16 levels of rising opponent AI, Oracle's Whisper hints, live clan board | ✅ |
| Persistence: PostgreSQL system of record (EF Core migrations, transactional ledger with unique idempotency keys, orders, webhook dedup, match history); Redis sorted-set leaderboards and SignalR backplane. See [`docs/persistence.md`](docs/persistence.md) | ✅ |

## Run it

Prerequisites: .NET 10 SDK, Node 22+, Docker.

```bash
# 1. databases: PostgreSQL 17 (:5432) and Redis 7 (:6379), with named volumes
docker compose up -d postgres redis

# 2. backend: http://localhost:5080 (applies migrations and seeds on start; Development connects to the compose containers)
cd backend && dotnet test && cd src/AfterRound1.Api && dotnet run

# 3. frontend: http://localhost:3000
cd frontend && npm install && npm run dev
```

Ports busy? Set `POSTGRES_PORT` / `REDIS_PORT` in `.env` (copy `.env.example`) and point the API at them with `ConnectionStrings__Postgres` / `ConnectionStrings__Redis`. Everything in containers instead: `docker compose --profile app up -d --build` (api on :5080, web on :3000; set `AUTH_SECRET` and the admin variables in `.env` first).

Open http://localhost:3000 on a phone-sized viewport and **create an account** (email, password, username, display name); you start with 300 Game Coins. Every page and every API and hub call needs a signed-in account; signed-out visitors (including people opening a challenge link) are sent to `/login?next=…`. **Play Now → Play computer** gives a full match against *Baba Byte*; **Create Room** + add computer players gives a group table; **Challenge** lets two browsers play each other (share the link).

**Admin dashboard:** admins sign in at http://localhost:3000/admin with the same email + password as the game; only accounts with the `admin` role get in. In Development the API creates `admin@afterround1.local` / `change-me-dev-admin` at startup (`appsettings.Development.json`); in production `ADMIN_EMAIL` + `ADMIN_PASSWORD` create (or promote) the bootstrap admin, and accounts listed in `ADMIN_EMAILS` are promoted when they sign up. Admins promote and demote players from **Players** (audited; nobody can demote themself). From there admins also add and edit hands, characters (a character with a difficulty is a bot), skins, rooms, chants, sounds and coin packs; upload images and audio (type checked from the bytes, no SVG); rename bots; manage reserved and premium usernames; grant coins; flip flags; refund orders; and read the audit log. Every route under `/api/v1/admin` requires an access token with `role=admin`.

### Production configuration

Secrets come from the host's secret store as environment variables (never baked into images). See [`.env.example`](.env.example) for every variable.

| Variable | Required | What |
| --- | --- | --- |
| `DATABASE_URL` or `ConnectionStrings__Postgres` | yes | PostgreSQL (`postgres://user:pass@host:5432/db?sslmode=require` or an Npgsql connection string). Migrations run at startup unless `Database__MigrateOnStartup=false` |
| `REDIS_URL` or `ConnectionStrings__Redis` | recommended | Redis for the real-time leaderboards and the SignalR backplane (`redis://`, `rediss://` for TLS). Without it, leaderboards are read from PostgreSQL and SignalR is single-instance |
| `AUTH_SECRET` | yes | HS256 signing key for access tokens, 32+ random characters (`openssl rand -base64 48`). The API refuses to start outside Development without it |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | first deploy | Bootstrap admin account (created if missing; an existing account is promoted and keeps its password). Optional `ADMIN_USERNAME` (default `admin`) |
| `ADMIN_EMAILS` | optional | Comma-separated emails promoted to admin when they sign up |
| `BACHS_API_KEY`, `BACHS_WEBHOOK_SECRET`, `BACHS_WEBHOOK_SECRET_PREVIOUS` | for payments | Bachs.io (fake client when no key); see [the Bachs notes](docs/bachs-integration-notes.md) |
| `Bachs__SuccessUrl`, `Bachs__CancelUrl`, `Cors__Origins__0` | yes | The web app's URLs |
| `NEXT_PUBLIC_API_URL` | web build | Where browsers reach the API (build argument of `frontend/Dockerfile`) |

Mount a persistent volume at `/app/data/uploads` for admin uploads.

## How a round works (the rules we shipped)

* Finger values are **0–5**; zero is a closed fist and is included in every feasibility calculation.
* A player **cannot repeat their previous finger value** (per player, not global). If a ruleset ever leaves no legal value the engine allows the full set and records `no_repeat_exception`.
* Targets run from **0 to 5 × the players at the table**: two players 0–10, five players 0–25. The board shrinks as players escape. (Last-digit mapping, 1–10, is still implemented for variants.)
* The server computes the **feasible target set** from the active roster and each player's legal fingers (set-based reachability, no Cartesian enumeration) and publishes a versioned `RuleSnapshot`. Every target carries one of `reachable | selected | reserved | disabled_by_rule | temporarily_unavailable` with copy such as *Not possible with 2 players*.
* Targets are **unique per round**. The server rejects infeasible, taken, reserved or stale submissions with stable codes (`TARGET_NOT_FEASIBLE`, `TARGET_ALREADY_SELECTED`, `FINGER_VALUE_REPEATED`, `STALE_ACTION`, …) even if a modified client sends them.
* Phases per round: **target selection (20s, auction runs alongside) → finger selection (15s) → reveal (7s)**. Deadlines are server time; players who do not lock get a legal random choice and the round records `auto_selected`.
* **1v1**: first to N round wins (3 / 5 / 10, default 5), optional win-by-two. **Group** (elimination, default): whoever hits the total escapes and spectates; play continues until one player is left. Fixed rounds are still available (`format: "rounds"`). Disconnecting past the reconnect grace (30s) forfeits a 1v1 and removes you from a group table.
* **Slap Duel**: slaps only come from losing. At the end of a match the winner (in a group, the first to escape) slaps every loser, last place first, in a timing duel. Duels are played for coins (Stakes) by default, against people and bots alike: the slapper takes the coins from the loser, capped per duel and per day, with a protected floor. Bots pay from a house purse, and a player's winnings from bots are capped per day so bots can't be farmed. Practice (no coins) is an opt-in room setting. The win prize scales with the room: each human opponent counts 1, each bot ½.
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

## Story mode: Count of the Gods

Five original gods come down to earth to run a finger-count tournament, and every clan must send a champion; a clan whose champion falls is "counted into silence". The player picks one of six clans and climbs 16 levels: two heralds and then the god in each of five chapters, and a finale at one table with four gods. Each opponent is an AI "mind" that reads the player harder than the last: random, then habits, then the player's favourite fingers, then their rhythms, then mixed strategies that can't be exploited, and every mind obeys the same no-repeat rule as the player. The **Oracle's Whisper** panel teaches the mind game: the finger the opponent can't play, and for each of your fingers the finger they'd need for your number and the risk of handing them theirs; it fades from full help to a few whispers to none. First clears pay coins, beaten gods join your roster as playable characters, and winning the finale saves your clan and grants its hand. Admins tune any level (mind, score to win, timers, hints) from the dashboard's Story tab.

Design: [`docs/story-mode.md`](docs/story-mode.md) · script: `backend/src/AfterRound1.Api/Story/StoryScript.json` · AI and balance: [`docs/story-mode-minds.md`](docs/story-mode-minds.md), [`docs/story-mode-balance.md`](docs/story-mode-balance.md) · API: [`docs/story-api.md`](docs/story-api.md) · art: `frontend/public/assets/story/` (rebuild with `python3 tools/story-art/build.py`).

## Slap Duel & Hand Armory

The build document is [`docs/slap-duel/BUILD.md`](docs/slap-duel/BUILD.md); §0 records the owner's decisions, which the code follows. The loser holds both hands out pressed together, back of the hand facing out; both players race a timing gauge to land or dodge the slap; heritage hands from all six geopolitical zones change the coin stakes. The 15 generated hands (fingers 0–5, guard poses, slap, card), FX sprites and `manifest.json` are in `frontend/public/assets/armory/`; the generator is in `tools/armory/`.

## Usernames

Unique, 3–20 characters, case-insensitive, and checked on a look-alike skeleton (`j0hn_doe` = `johndoe`). System names can never be taken. Game words (5,000 coins) and Nigerian and international celebrity names (25,000 coins) are premium; registered players buy them from their profile. All premium names are on sale by default; admins can add, reprice or take names off sale.

## Layout

```
backend/
  src/AfterRound1.Rules      pure, deterministic rules engine + bot policy (no I/O)
  src/AfterRound1.Api        minimal API, SignalR hubs (Lobby/Match/Auction), orchestrator, economy, auction, payments, admin,
                             Persistence/ (EF Core context, migrations, unit of work), Leaderboards/ (Redis sorted sets)
  tests/                     xunit: rules and API integration on real PostgreSQL + Redis (accounts, tokens, persistence across restarts,
                             ledger idempotency, leaderboards, bot and elimination matches, slap-duel coins, powers, usernames, admin, Bachs)
frontend/                    Next.js 16 App Router, TypeScript strict, Tailwind v4, @microsoft/signalr, zustand
docs/                        BRD, TRD, design system, wireframes, game modes & number economy, Bachs notes, persistence, concept screens
docker-compose.yml           postgres + redis (dev default); api + web behind the "app" profile
```

Real-time contract: hubs at `/hubs/lobby`, `/hubs/match`, `/hubs/auction` (access JWT via `access_token`; the client's `accessTokenFactory` always hands over a fresh one). Every event is a `GameEvent { type, sequence, serverTime, matchId, roundIndex, rulesetId, rulesetVersion, payload }`; clients drop stale sequences, and the REST mirror (`/api/v1/rounds/{matchId}:{round}/target|finger|lock`, `/api/v1/auctions/{id}/bids`) keeps polling clients fully functional.

## What is deliberately not in this slice

* **Durable live matches.** Accounts, coins, the ledger, orders, inventory, catalog, usernames and match results are in PostgreSQL and survive restarts; a match in progress, lobby rooms, challenges, the matchmaking queue and presence stay in memory, so a restart ends live matches (anything already earned is kept, open auction holds are refunded). See [`docs/persistence.md`](docs/persistence.md).
* **Password reset and email verification** (accounts sign in by email, but no mailer is wired yet), friends lists and the friends leaderboard, moderation tooling, camera gesture mode, 3D hand assets (a rigged 3D hand model (the table uses the clay renders as camera-facing sprites), and a commissioned chant recording (music is synthesized).
* **A verified live Bachs purchase.** The real client follows the public docs and OpenAPI spec and is unit-tested against a stub, but no real sandbox checkout has been run from CI yet. The smoke workflow does that once a sandbox key is configured. Open questions are listed in the Bachs notes.
