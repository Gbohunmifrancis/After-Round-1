# Analytics, gifts and take-backs, the 7-day streak, admin presence

Admin dashboard: **Analytics** (`/admin/analytics`) and **Players** (`/admin/players`). Code: `backend/src/AfterRound1.Api/Analytics/`,
`Economy/ItemGrantService.cs`, `Economy/StreakRewards.cs`, `Economy/NoticeService.cs`, `Endpoints/AdminOpsEndpoints.cs`.

## Principles

* **PostgreSQL is the source of truth.** Every figure is an exact count over durable rows. Nothing is sampled or estimated except
  concurrency, which can only be observed, so it is sampled once a minute.
* **A person is a player id.** A guest who signs up keeps their id (the upgrade happens in place), so they stay one person. Several
  sessions, tabs or devices on one day are one row in `player_activity_days`.
* **Bots never count** (they never connect and are filtered by `players.is_bot`). **Admins are left out** unless the page's
  *Include admins* switch is on. Their current role decides. A row whose player was deleted (a guest removed by the 30-day sweeper)
  still counts as the person who was there.
* **Lagos Life players are counted from their matches alone.** Vatar forbids tracking the players of its worlds ([vatar.md](vatar.md)), so
  nothing is recorded about their days, sittings, devices or browsers. A day on which one of them finished a match is their active day
  everywhere below (`AnalyticsReportService.ActivityDays`). Somebody who only looked in is not counted.
* **Days are calendar days in `Calendar:TimeZone`** (default `Africa/Lagos`, UTC+1 all year). PostgreSQL buckets days with the same
  zone (`AT TIME ZONE`). The daily chest and the 7-day streak use the same calendar.
* **No O(N) work per request.** Activity is recorded with O(1) work per request: an in-memory "already recorded today" check, then a
  batched insert every 5 s. Reports are indexed range scans, cached 60 s per (range, admins) key. The Players tab reads the shared
  presence snapshot.

## What is recorded

| Table | Key | Written |
| --- | --- | --- |
| `player_activity_days` | `(player_id, day)` | Sign-up and guest creation (same transaction as the player row). Then any activity: `/me`, token refresh, lobby connect, heartbeats. Batched every `Analytics:FlushIntervalSeconds` (5) with `ON CONFLICT DO NOTHING` |
| `analytics_players` | `player_id` | How each person arrived: `created_at`, `started_as_guest`, `signed_up_at` (direct sign-up: the creation instant; upgraded guest: the upgrade). Written in the player's insert / upgrade transaction. The sweeper doesn't delete it, so "guests created" stays exact after guests are removed |
| `player_sessions` | `id` | From the first lobby connection (any tab or device) to the last disconnect. A reconnect within `Analytics:SessionCoalesceSeconds` (300) continues the session. `last_seen_at` is refreshed each minute while the session is open. A session left open by a crash is closed at its `last_seen_at` on the next start |
| `online_samples` | `at` (minute) | Once a minute: people with a lobby connection (bots and admins excluded) and how many of them are in a live match |
| `item_grants` | `id`, unique `idempotency_key` | Admin gifts and take-backs, and the streak unlock |
| `player_notices` | `id` | In-app notices: gifts, take-backs, coins granted or removed, the streak unlock |

Already durable, read as they are: `match_records` / `match_participants` (matches, duels, top players), `ledger_entries` (economy),
`payment_orders` (revenue, refunds), `story_level_progress` (funnel), `device_sightings` (distinct devices, when present).
The migration `AddAnalyticsGiftsStreak` backfills `analytics_players` and `player_activity_days` from those tables (creation, sign-up,
last sign-in and last seen, finished matches, daily claims, purchases, story play). New indexes: `ledger_entries(timestamp)`,
`match_participants(ended_at)`, `payment_orders(fulfilled_at)` and `(refunded_at)`.

## Metric definitions

| Metric | Definition |
| --- | --- |
| **DAU** (day D) | Distinct people with an activity row on D |
| **WAU / MAU** (day D) | Distinct people active in the 7 / 30 days ending on D (D-6..D, D-29..D). Computed in one pass: a row keeps its player in the window until day+7 (day+30) or their next active day, whichever comes first. Those intervals never overlap per player, so a running sum is the exact distinct count. Tested against a brute-force count |
| **Active people** | Distinct people active on at least one day in the range |
| **Stickiness** | DAU ÷ MAU for each day, averaged over the range |
| **New people** | People whose `analytics_players.created_at` falls in the range, split into **guests** (started as a guest) and **accounts** (signed up directly). An upgraded guest counts once, as a guest |
| **Guest sign-ups** (per day) | Upgraded guests by the day they signed up |
| **Guest → account** | Of the guests created in the range, the share who have signed up since |
| **Retention D1 / D7 / D30** | For people who first arrived on day D: the share with an activity row on exactly D+1 / D+7 / D+30. Blank until that day has come |
| **Online now** | People with a lobby connection right now (bots, admins excluded), and how many are seated in a live match |
| **Peak online** | The highest per-minute sample in a day / the range |
| **Matches by mode** | Finished matches (completed or abandoned) by the day they ended, with at least one counted person at the table: *Story* (story rulesets), *Ranked*, *Group*, *vs computer*, *1v1* |
| **Session length** | `ended_at` (or `last_seen_at` while open) minus `started_at`. Sessions grouped by start day; average and median |
| **Story funnel** | People with a `story_level_progress` row (reached) and a first clear (cleared) per level, all time; cleared in the range is also listed |
| **Economy** | Game Coin ledger rows by day and reason. **Earned**: `reward_*`, `daily_reward`, `story_first_clear`, `starter_grant`. **Spent**: `shop_purchase`, `premium_username`, auction captures. **Bought**: `coin_purchase`. **Gifted / taken back**: `admin_adjustment` credits / debits. **Duel won / lost**: `slap_win` / `slap_loss`. **Reversed**: refunds, chargebacks, dispute freezes. Holds and releases are temporary and left out |
| **Revenue** | Web orders by `fulfilled_at` day (amount as charged, per currency); refunds by `refunded_at` day. Google Play purchases by the day credited (Google's listed price). Lagos Life pay-sheet sales by the day credited (amount paid, before Vatar's 30% share; sandbox purchases left out) |
| **Platforms** | Which app people used (`player_platform_days`) and sat down at a match from (`match_platforms`): web, Android, iOS, and **Lagos Life**. Lagos Life is decided by the account (`players.vatar_id`) and counted from finished matches: those tables hold no rows for these players. Web only / mobile only / both leave Lagos Life players out |
| **Lagos Life** (KPI) | Lagos Life players who finished a match in the range, and Lagos Life accounts created in the range (also shown as their own series under **New people**, where they are part of *accounts*) |
| **Slap duels** | Duels in finished matches (length of `match_records.duels`), and the coins people won and lost in them (ledger) |
| **Top players** | The 25 people with the most finished matches in the range: wins, Round Points and coins from those matches, active days |
| **Distinct devices** | Distinct `device_id`s in `device_sightings` (sign-up, guest start, sign-in) in the range, if that table exists |

Every chart has a table view and a CSV export. `GET /api/v1/admin/analytics/report?from=yyyy-MM-dd&to=yyyy-MM-dd&admins=false` returns all of it
(the last 30 days by default; at most `Analytics:MaxRangeDays`, 366).

**Limits.** Activity is written in 5-second batches: a crash can lose that last batch of "seen today" rows. The player's next request
records the day again. Concurrency is per-minute sampling, so a spike shorter than a minute can be missed. Days are stored in the calendar
that was configured when they were written, so changing `Calendar:TimeZone` applies from then on. The backfill assumed Africa/Lagos.
Sessions and samples assume one API instance (as the rest of presence does).

## Gifts and take-backs

`POST /api/v1/admin/players/{id}/items {itemId, reason, idempotencyKey}` gifts a hand skin, outfit, character, room theme or chant pack.
Story-only and streak-only items can be gifted.
`POST /api/v1/admin/players/{id}/items/{itemId}/take-back {reason, idempotencyKey}` removes one from the inventory. If it was equipped,
the player goes back to the default of that kind (no character, for characters). Coins paid for it are not refunded. Starter items
(`DefaultOwned`) can't be taken back (`DEFAULT_ITEM`). A gift of something owned is `ALREADY_OWNED`. A take-back of something not owned is `NOT_OWNED`.
A repeated `idempotencyKey` returns the first result (`replayed: true`). The same key on a different request is `IDEMPOTENCY_KEY_REUSED`.
Each change writes an `item_grants` row, an `admin_audit` entry (`item.gift`, `item.take_back`) and a player notice, in one transaction.

`POST /api/v1/admin/players/{id}/coins {amount, reason, idempotencyKey}` (grant or deduct, through the ledger) now takes an idempotency
key too and sends a notice. `GET /api/v1/admin/players/{id}` returns the player with their inventory and item history.

**Notices.** `GET /api/v1/me/notices` (unseen, oldest first) and `POST /api/v1/me/notices/ack {ids}`. The app shows them once when it
opens ("You received …", "… was removed"), then acknowledges them.

## The 7-day streak character: Mai Gadi Sule

* **Streak**: consecutive calendar days in `Calendar:TimeZone` with a daily-chest claim. Claiming on the day after your last claim adds
  one; missing a calendar day starts again at 1 (the status shows 0 until you claim). One claim per calendar day.
* **Unlock**: the claim that makes the streak reach 7 grants the character whose catalog `unlock` is `daily-streak-7`, in the same
  transaction as the coins. It happens once per player, ever: the grant is keyed `streak-unlock:{player}:{item}` in `item_grants`, so
  a later streak (even after an admin took the character back) grants nothing.
* **Not for sale**: `POST /shop/purchase` answers `NOT_FOR_SALE`. The shop's Characters tab shows it locked, with "Earn it with a
  7-day streak". The daily chest and the profile show "Day N of 7" and a celebration on unlock.
* **Perk: Steady Breath** (`PowerKind.SteadyBreath`): passive, your own slap-duel needle sweeps 10% slower in every duel (`DuelConfig.SteadyBreathFactor = 1.10`).
  It never runs out, and every duel announces it like other powers. It works in casual rooms only, like all powers. It doesn't stack with Slow Needle
  (35%, paid hands), which wins. Paid characters carry much stronger powers (Third Eye, Shapeshift, Iron Palm, Coin Leech).
* **Art**: `frontend/public/assets/characters/mai-gadi.webp` (512) and `mai-gadi-avatar.webp` (256), from
  `python3 tools/story-art/streak.py` (the story-art clay pipeline).

## Admin presence (Players tab)

Each person's status comes from the in-memory `PresenceService`: **Online** (lobby connected or seen in the last 90 s), **In match**,
**Spectating** (escaped an elimination table), **Offline**. Last seen comes from the cached player (`players.last_seen_at`; written to
PostgreSQL in batches, at most once a minute per player). The page shows it as relative time plus the exact time in the admin's time zone.
`GET /api/v1/admin/players?status=&role=&sort=&q=` filters by status (`online`, `Online`, `InMatch`, `Spectating`, `Offline`) and role
(`humans`, `player`, `guest`, `admin`, `bot`). It sorts by `status` (default), `lastSeen`, `lastSeenAsc` or `name`. Each filtered,
sorted list is built once per presence snapshot (`Presence:DirectoryCacheMs`, 2 s) and shared by every admin poll. The page refreshes
every 15 s. The player detail links to `/admin/moderation?player=<id>`.
