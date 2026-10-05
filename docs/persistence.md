# Persistence: PostgreSQL, Redis and the in-memory caches

After Round 1 keeps its durable data in **PostgreSQL** (EF Core 10 + Npgsql) and its real-time leaderboards in **Redis** sorted sets. The services
still read hot data from in-process caches (`Infrastructure/InMemoryStore.cs`), but the database is always written first and the caches are loaded
from it at startup. A restart loses nothing but live matches and lobbies.

```
            ┌────────────── API instance ──────────────┐
request ──▶ │ service ─▶ Db.Tx(...) ─▶ PostgreSQL (commit) │ ──▶ cache updated / restored on rollback
            │                 └─ after commit ─▶ Redis ZADD GT (leaderboards), SignalR pushes
            └──────────────────────────────────────────┘
startup: migrate ─▶ seed ─▶ load caches ─▶ ensure bot players ─▶ release stale holds ─▶ bootstrap admins ─▶ rebuild missing Redis boards
```

## Running it

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d postgres redis          # Postgres 17 on :5432, Redis 7 on :6379 (named volumes)
cd backend/src/AfterRound1.Api && dotnet run # Development: connects to the compose containers, migrates, seeds
```

Connection settings (first one set wins):

| What | Settings |
| --- | --- |
| PostgreSQL | `ConnectionStrings:Postgres` (`ConnectionStrings__Postgres`, key=value or `postgres://` URL), else `DATABASE_URL` (`postgres://user:pass@host:5432/db?sslmode=require`) |
| Redis | `ConnectionStrings:Redis` (`host:port,...`), else `REDIS_URL` (`redis://[:pass@]host:port[/db]`, `rediss://` for TLS). Optional: without it leaderboards are served from PostgreSQL. The SignalR backplane over it is opt-in (`SignalR:RedisBackplane=true`, only for several API instances) |
| Migrations | applied at startup unless `Database:MigrateOnStartup=false` (`Database__MigrateOnStartup`) |
| Redis key prefix | `Redis:KeyPrefix` (default `ar1:`), also the SignalR channel prefix |

`appsettings.Development.json` points at the compose containers (`afterround1` / `afterround1` on localhost).

## Schema

All names are snake_case; enums are stored as strings; structured values are `jsonb`. Timestamps are `timestamptz` (UTC).
The model is `Persistence/GameDbContext.cs`; migrations are in `Persistence/Migrations/`.

| Table | Key | What it holds | Notes |
| --- | --- | --- | --- |
| `players` | `id` | Accounts, guests and bot players: profile, email (+ `email_normalized`, `email_verified_at`, `email_feature_updates`), password hash, suspension (`suspended_at`/`_until`/`_reason`/`_by`), `role` (`player`/`admin`/`guest`; guests have no email, username or password), lockout counters, username (+ look-alike `username_skeleton`), win/loss/streak, slap stats (incl. `slap_lost_today`, `bot_win_day`, `bot_won_today`), equipped items, `character_id` / `bot_difficulty` for bots, daily reward streak | Unique: `username`, `username_skeleton`, `email_normalized`, `character_id` (bots). Bots have stable ids `bot_{characterId}`. Index `(role, last_seen_at)` for the guest sweeper |
| `balances` | `player_id` | Round Points, Game Coins available and held | `CHECK` all ≥ 0. Only `EconomyService` writes it, in the same transaction as the ledger row |
| `ledger_entries` | `id` | Immutable money journal (credit, debit, hold, release, capture) with before/after balances | **Unique `idempotency_key`**. `seq` identity for ordering. `CHECK amount > 0` |
| `credit_holds` | `id` | Auction holds (`Active`/`Released`/`Captured`) | Active holds older than 10 min are released by `StaleHoldSweeper` (their match died with a restart) |
| `catalog_items` | `id` | Hands, characters, skins, rooms, chants, sounds, coin packs: prices, tier, power/guard, `powers` (jsonb), `assets` map (jsonb), bot difficulty | Seeded from `CatalogSeed` on first start (missing ids only; admin edits are never overwritten) |
| `inventory_items` | `(player_id, item_id)` | What each player owns | |
| `uploaded_assets` | `id` | Records of admin uploads (the files live on disk under `Content:UploadsPath`; mount a volume) | |
| `reserved_usernames` | `key` (skeleton) | System / game / celebrity names, price, for-sale flag, owner once bought | Seeded once (marker in `app_settings`) |
| `admin_audit` | `id` (identity) | Every admin action: actor `@username`, action, target, detail | |
| `payment_orders` | `id` | Bachs orders and their whole lifecycle (checkout, refund, dispute, coins granted/reversed/frozen/debt), `metadata` jsonb | Unique `(player_id, idempotency_key)`, unique `checkout_id` |
| `processed_webhooks` | `event_id` | One row per Bachs event id, outcome, delivery count | **Primary key = event id**: an event is processed once across all instances |
| `refresh_tokens` | `id` | SHA-256 of each refresh token, family id, expiry, used/revoked timestamps | Unique `token_hash` |
| `match_records` | `id` | Finished matches: ruleset, mode, outcome, seats, full result (winners, standings, scores, rewards, duels) and per-round results with replay hashes (jsonb) | Written when a match completes or is abandoned |
| `match_participants` | `(match_id, player_id)` | One row per seat: placement, won, Round Points / coins earned | Index `(player_id, ended_at)` for "my matches" |
| `leaderboard_scores` | `(board, period, member)` | Durable score per leaderboard period (`weekly:2026-W41`, `season:2026-S4`, `all-time:all`) | Bumped in the same transaction as the event that earned it; Redis is the index over it |
| `app_settings` | `key` | Admin feature flags, seed markers | |
| `email_outbox` | `id` | Every email: recipient, template, rendered subject/HTML/text, headers (jsonb), status (`Pending`/`Sending`/`Sent`/`Failed`), attempts, next attempt, last error | **Unique `idempotency_key`**; index `(status, next_attempt_at)` for the worker. Bodies with a one-time code are wiped after sending. See [`accounts-email.md`](accounts-email.md) |
| `email_templates` | `key` | Admin edits of the branded templates (blank = the default in code) | |
| `email_campaigns` | `id` | Feature updates sent from the dashboard (content, audience, recipients); deliveries are outbox rows with its id | |
| `one_time_codes` | `id` | Verification / reset codes: HMAC of the code, expiry, attempts, consumed / invalidated | Index `(player_id, purpose, created_at)` |
| `auth_throttles` | `key` | Counters for sign-in backoff and code-resend cooldowns (emails hashed in the key) | |
| `device_sightings` | `id` (identity) | Sign-ups, guests, upgrades and sign-ins: device id, fingerprint hash, IP, IP key and network, user agent | Indexes on device, IP key, network, fingerprint. Also read by analytics |
| `story_players` | `player_id` | Story Mode: clan, prologue seen, clan saved, story completed, match count, `finger_history` (jsonb `OpponentHistory`, shared by every mind) | Index `clan_id` (clan board member counts) |
| `story_level_progress` | `(player_id, level_id)` | Per player and level: attempts, wins, losses, best stars, best score / finale place, first clear (time, match) | Index `level_id` (admin stats) |
| `story_level_overrides` | `level_id` | Admin tuning of a story level: mind, score to win, timers, hints, whispers, powers (jsonb), enabled; null = the script's value | Row removed when every override is cleared |
| `player_activity_days` | `(player_id, day)` | One row per person per calendar day (Calendar:TimeZone) they used the app | Natural key = counted once per day. Batched writes. See [`analytics.md`](analytics.md) |
| `analytics_players` | `player_id` | How each person arrived (guest or account) and when they signed up | Kept when the sweeper removes a guest |
| `player_sessions` | `id` | Play sessions: first lobby connect to last disconnect, reconnects within 5 min coalesced | Index `started_at` |
| `online_samples` | `at` | People online and in a match, one sample per minute | |
| `item_grants` | `id` | Admin gifts / take-backs and the 7-day streak unlock | **Unique `idempotency_key`** |
| `player_notices` | `id` | In-app notices shown the next time the player opens the app | Partial index on unseen |
| `__ef_migrations_history` | | EF Core migration history | |

## Guests: the upgrade path and the retention sweeper

A guest (`POST /api/v1/auth/guest`) is an ordinary `players` row with `role = 'guest'` and no email, username or password. Everything a guest
earns is written exactly like an account's: ledger and balance, inventory, story rows, match history, refresh tokens. Two differences:

* **Leaderboards.** `EconomyService` and `StoryService` don't call `LeaderboardStore.AddScore` for guests, and the player board's ledger
  rebuild skips them, so guests never get a `leaderboard_scores` row or a Redis entry. A guest's own "me" row is computed from the ledger
  (`ZCOUNT` of higher scores + 1).
* **Sign-up upgrades in place** (`AccountService.Register` with the guest's access token). One transaction, under the player lock: the row gets
  its email, username (+ skeleton), password hash, terms timestamp and role `player`; nothing else moves, so the id and every row keyed by it
  carry over. In the same transaction the guest's Round Point credits are added to the boards (grouped by the periods each credit fell in) and
  their story stars to their clan. The endpoint then revokes the guest's refresh tokens (`signed_up`) and issues a new pair. A unique violation
  (email or username taken meanwhile) rolls everything back, cache included (`PlayerRepository.UpdateIdentity`).

**Retention.** `Auth/GuestSweeper.cs` runs 30 s after startup and then every `Auth:GuestSweepMinutes` (60). It deletes guests whose
`last_seen_at` (and cached last-seen) is older than `Auth:GuestRetentionDays` (30). Last-seen moves on `/me`, token refresh, hub connects and
heartbeats. Each guest is deleted in its own transaction after re-reading the row `FOR UPDATE` (a guest who signed up or came back meanwhile
is skipped). The tables have no foreign keys to `players` (only `match_participants → match_records`), so the sweeper deletes explicitly, in
this order: match records that only this guest and bots played in (their participants cascade), the guest's other `match_participants` seats
(shared match records stay for the other players), `refresh_tokens`, `credit_holds`, `ledger_entries`, `balances`, `inventory_items`,
`story_level_progress`, `story_players`, `leaderboard_scores` (+ Redis, defensively), then `players`. Caches are cleared after the commit.

Money safety: guests can't create payment orders, buy usernames or bid, so normally none exist. A guest that has a `payment_orders` row, owns a
reserved username or has an active credit hold is **kept** and logged, never deleted. Coins a guest won from accounts in slap duels leave the
economy with the guest; coins accounts won from guests stay with those accounts (their ledger rows are untouched).

## What is durable and what stays in memory

| Durable (PostgreSQL first, cached in memory) | Durable, read from PostgreSQL (no cache) | In memory only (lost on restart, by design) |
| --- | --- | --- |
| players + username/email indexes, balances, catalog, inventory, payment orders, reserved usernames, bot ids | ledger, credit holds, processed webhooks, uploaded-asset records, refresh tokens, match history, admin audit, leaderboard scores, settings, story progress and level overrides | live match state (`MatchOrchestrator`), lobby rooms and room codes, challenges, the matchmaking queue, presence (who is connected) |

Live matches keep their per-round state in memory for speed. Everything a match produces that matters later is written as it happens:
Round Point and coin rewards and slap-duel transfers go to the ledger immediately, player stats at match end, and the result to `match_records`.
If the process dies mid-match, the match is gone but nothing already earned is lost; auction holds it left behind are refunded by the sweeper.

Rooms and challenges are short-lived invitations (minutes); players create a new one after a restart.

## How writes work (`Persistence/Db.cs`)

* `db.Tx(ctx => ...)` runs work in a transaction and commits. **Nested `Tx` calls join the open one** (same connection), so for example a Bachs
  webhook records the event id, updates the order, posts ledger entries and grants inventory as one unit.
* Services change cached objects only after the row is written inside the open transaction, and register `db.OnRollback(...)` to put the cache
  back if the transaction fails. `db.AfterCommit(...)` runs side effects (Redis, pushes) only once the data is durable.
* `db.LockPlayer(id)` takes the in-process player lock and holds it until the transaction ends (multi-player work: `db.LockPlayers(a, b)`, in id
  order). Money writes additionally lock the `balances` row `FOR UPDATE`, which serialises writers on other API instances too.
* `PlayerRepository.Update(player, p => ...)` is the way to change a player (snapshot, change, write, restore on rollback).
* Database calls are synchronous (the services were synchronous and run under locks). On Linux a synchronous socket read is completed
  through the thread pool, so `Threading:MinThreads` (default max(256, 32 x cores)) keeps enough threads that a burst of blocked calls can't
  starve the completions they wait for, and the Npgsql pool is capped by `Database:MaxPoolSize` (default 90, below PostgreSQL's 100
  connections) unless the connection string sets `Maximum Pool Size`. See [`docs/scaling.md`](scaling.md).

### Money correctness

* `EconomyService.Post` locks the balance row, checks the idempotency key, writes the new balance and the ledger row in one transaction. The
  unique index on `idempotency_key` is the final guard: a concurrent duplicate (even from another instance) returns the existing entry and never
  posts twice. Balances can't go negative (`CHECK`).
* `EconomyService.Transfer` moves coins between two players atomically (slap duels).
* Holds, releases and captures are keyed (`hold:…`, `release:{holdId}`, `capture:{holdId}`) and transactional.
* Payments: the order is inserted before the customer is redirected; fulfilment happens only on a verified webhook, keyed `fulfil:{orderId}` in
  the ledger, guarded by the order status, inside the same transaction as the processed-event row. Redelivery after a restart is a duplicate.

## Leaderboards (`Leaderboards/LeaderboardStore.cs`)

* One Redis sorted set per board and period: `{prefix}lb:{board}:{scope}:{label}`, e.g. `ar1:lb:players:weekly:2026-W41`. Weekly sets expire two
  weeks after the week ends, season sets 60 days after; all-time never.
* When Round Points are credited, `EconomyService` calls `LeaderboardStore.AddScore("players", playerId, points, at)` inside the ledger transaction:
  `leaderboard_scores` is bumped in PostgreSQL and, after commit, Redis gets the new **absolute** total with `ZADD GT` (scores only grow, so a late
  or repeated write can never lower or double count).
* Reads: `ZREVRANGE … WITHSCORES` for the top N and `ZREVRANK` + `ZSCORE` for the caller's own rank; names and stats come from the player cache.
* A missing set (first start, Redis flushed, new week) is rebuilt from PostgreSQL at startup and on first read. The player board recomputes from
  the ledger itself (Round Point credits in the period). If Redis is down, reads fall back to `leaderboard_scores` and the boards are recomputed
  once it is back.
* After matches `LeaderboardPublisher` pushes a board (the full `LeaderboardView`) as `LeaderboardUpdated` to the lobby-hub topic
  `leaderboard:{scope}`, i.e. only to clients looking at that tab, at most every `Leaderboard:PushIntervalMs` (2 s) and only when it changed.

### Adding a board (for example clans)

```csharp
// Wherever clan points are earned, inside the same transaction as the change that earns them:
db.Tx(_ =>
{
    // ... write the clan's match result ...
    boards.AddScore("clans", clan.Id, points, clock.UtcNow);   // LeaderboardStore, injected
});

// Reading (top 50 of this week, plus the caller's clan):
var page = boards.Read("clans", "weekly", 50, myClanId);  // page.Top: (Rank, Member, Score); page.Member: the clan's own rank or null
```

That is all: the Redis keys, expiry, rebuild and PostgreSQL fallback come for free (the default rebuild source is `leaderboard_scores`). Only if a
board must be recomputed from some other table, register a source once at startup:
`boards.RegisterSource("clans", (ctx, period) => /* (member, score) rows for period.Start..period.End */)`.

## Adding a new entity + migration

Example: a story-mode progress table.

1. **Entity.** Add a class (in `Persistence/Rows.cs` or next to the feature):

   ```csharp
   public sealed class StoryProgress
   {
       public required string PlayerId { get; init; }
       public int Level { get; set; }
       public string? ClanId { get; set; }
       public DateTimeOffset UpdatedAt { get; set; }
   }
   ```

2. **Map it** in `GameDbContext`: a `DbSet` and a block in `OnModelCreating` (table name, key, lengths, indexes; enums are converted in
   `ConfigureConventions`, add new enum types there; structured values use `HasColumnType("jsonb")` with the `JsonConverter`/`JsonComparer`
   helpers):

   ```csharp
   public DbSet<StoryProgress> StoryProgress => Set<StoryProgress>();
   // OnModelCreating:
   m.Entity<StoryProgress>(b =>
   {
       b.ToTable("story_progress");
       b.HasKey(x => x.PlayerId);
       b.Property(x => x.PlayerId).HasMaxLength(64);
       b.HasIndex(x => x.ClanId);
   });
   ```

3. **Migration.** From `backend/`:

   ```bash
   dotnet tool restore                                   # dotnet-ef from the tool manifest (backend/dotnet-tools.json)
   dotnet ef migrations add AddStoryProgress --project src/AfterRound1.Api --output-dir Persistence/Migrations
   ```

   Review the generated `*_AddStoryProgress.cs`, commit it with the model snapshot. It is applied automatically at the next startup (or run
   `dotnet ef database update --project src/AfterRound1.Api`, which reads `ConnectionStrings__Postgres` / `DATABASE_URL`, default the compose
   database). `dotnet ef migrations script` produces SQL for a DBA.

4. **Write through `Db`.** Inject `Db` and write inside `Tx`; join money or player changes in the same transaction when they belong together:

   ```csharp
   _db.Tx(ctx =>
   {
       _db.LockPlayer(playerId);
       var row = ctx.StoryProgress.FirstOrDefault(x => x.PlayerId == playerId); // no-tracking by default
       if (row is null)
       {
           row = new StoryProgress { PlayerId = playerId, Level = 1, UpdatedAt = _clock.UtcNow };
           ctx.StoryProgress.Add(row);
       }
       else
       {
           row.Level++;
           row.UpdatedAt = _clock.UtcNow;
           ctx.StoryProgress.Update(row);
       }
       _economy.Post(playerId, Currency.GameCoins, 50, "story_level", "story", $"{row.Level}", $"story:{playerId}:{row.Level}"); // joins
   });
   ```

   Queries are `AsNoTracking` by default (`ctx.X.Where(...)` returns detached objects): use `Add`/`Update`/`Remove` explicitly. Read-only queries
   can use `_db.Read(ctx => ...)`.

5. **Cache only if it is hot.** Most new tables need no cache. If one does, load it in `DataBootstrapper.LoadCaches`, update it after the write and
   register `_db.OnRollback(...)` to undo the cache change.

6. **Tests.** Integration tests run against real PostgreSQL and Redis (`AppFactory` gives each test class its own database and key prefix). To check
   durability, start a second `SharedDataFactory` on `first.DatabaseName` (see `PersistenceTests.Everything_durable_survives_an_api_restart`).

## Tests

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d postgres redis
cd backend && dotnet test
# other servers: TEST_POSTGRES="Host=...;Port=...;Username=...;Password=..." TEST_REDIS="host:port" dotnet test
```

Each test class creates its own database (`ar1_test_<class>_<guid>`, migrated by the app at startup) and Redis key prefix (`test:<guid>:`), and drops
them when it finishes, so classes run in parallel. CI runs the same tests with Postgres and Redis service containers.

## Operations

* **Backups:** the `pgdata` volume (or your managed Postgres) is the only state that matters. Redis can be lost; it is rebuilt.
* **Uploads:** mount a persistent volume at `Content:UploadsPath` (`/app/data/uploads` in the container).
* **Several API instances:** money, orders, webhooks, usernames and refresh tokens are safe (row locks, unique constraints, transactions). Live
  matches, rooms and challenges live in the instance that created them, so route a player's requests to one instance (sticky sessions) and enable
  the Redis backplane (`SignalR__RedisBackplane=true`) for hub messages. The production plan is one instance; see [`docs/scaling.md`](scaling.md). The player/order caches are per instance; an order created elsewhere is
  looked up in the database when a webhook needs it.
