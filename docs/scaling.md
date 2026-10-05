# Scaling: ~10,000 concurrent players on one server

The target for launch is about 10k concurrent players. Live matches, lobby rooms, challenges, the matchmaking queue, presence and the hot
player/balance caches live in the API process (see [`persistence.md`](persistence.md)), so the plan is to **scale up**: one strong EC2
instance runs the whole compose stack.

```
players ──TLS──► Caddy ──HTTP/1.1 keep-alive + WebSockets──► API (one .NET process) ──► PostgreSQL (system of record)
                                                               │                  └──► Redis (leaderboard sorted sets)
                                                               └─ in memory: live matches, rooms, challenges, presence, player/balance caches
```

Each player holds **one** lobby-hub WebSocket for the whole session (shared by every page) plus one match-hub WebSocket while in a
match, so 10k players is roughly 10–13k WebSockets on Caddy and on the API.

## What was fixed

| Problem (before) | Fix | Knob |
| --- | --- | --- |
| Presence pushed to **every** lobby connection on every connect, disconnect and match end: 10k players arriving = ~100M messages | Lobby **topics**: a page joins `presence` while it shows "who's around" (`LobbyHub.Watch`/`Unwatch`). Changes are coalesced into one `PresenceBatch` per second (most recent rows + exact online count), nothing is built when nobody watches | `Presence__BroadcastIntervalMs` (1000), `Presence__MaxBatchRows` (20) |
| Three top-100 leaderboards pushed to everyone after every match (~300 MB per push at 10k) | `leaderboard:{scope}` topic per tab; a scope is pushed only when it changed and someone watches it | `Leaderboard__PushIntervalMs` (2000) |
| Clan board pushed to everyone after every story match, with a `GROUP BY` over all story players each time | `clanboard` topic, debounced, only when changed; member counts cached (invalidated on clan choice) | same |
| Directory / presence status scanned every match for every player (players × matches per request) | Per-player match index in the orchestrator; directory served from a snapshot rebuilt at most every 2 s; `/players/online` shares one scan per second | `Presence__DirectoryCacheMs` (2000) |
| **Thread-pool stall**: DB calls are synchronous; on Linux a synchronous socket read completes through the thread pool, so a burst of blocked requests froze the API for ~30 s (all pooled connections "idle in transaction") — reproduced at 1,000 players | Thread-pool minimum raised to max(256, 32 × cores); Npgsql pool capped below PostgreSQL's limit | `Threading__MinThreads`, `Database__MaxPoolSize` (90) |
| Match ticker advanced every match serially; one match waiting on the DB held up all of them | Matches ticked in parallel (one per core), no allocation when no bot is due | `Game__TickParallelism` (0 = cores) |
| Finished matches were never removed from memory | Dropped 10 min after they end (durable record stays in PostgreSQL) | `Game__FinishedMatchRetentionMinutes` (10) |
| One `UPDATE players` task per player per minute for last-seen | One batched statement every 5 s | — |
| One lobby connection **per page** (reconnect on every navigation) | One shared connection per session in the web client | — |
| Redis SignalR backplane on by default: a Redis round trip for every match event on a single node | Opt-in | `SignalR__RedisBackplane` (false) |
| Auth limit 20/min per IP (CGNAT puts many Nigerian mobile users behind one IP) | 120/min per address, IPv6 grouped by /64; plus 10 sign-ins/min per account from any address (lockout unchanged) | `Auth__PermitPerMinute`, `Auth__LoginPermitPerMinutePerAccount` |
| `/health` ran a DB query per call | Dependency checks cached 5 s; `?stats=true` adds CPU, memory, connections, live matches, ticker cost when enabled | `Health__Stats` (false) |

## Measured

Tool: [`tools/loadtest`](../tools/loadtest) (guest session, one lobby connection, page views with think time and their live topics, 30%
of users playing computer matches to the end over the match hub, slap duels included). Reports: [`tools/loadtest/results`](../tools/loadtest/results).

**Environment, honestly:** a 4-vCPU / 16 GB sandbox, the API in Release with Production settings (`dotnet` directly, no Caddy, no TLS),
PostgreSQL 17 and Redis 7 in Docker on the same box, and the load generator **on the same 4 cores**. Ramp 50 users/s, 120 s steady
state, mean think time 10 s, first-to-3 matches against the Chill bot. "Before" is the code before these changes (`3084772`); "before +
threads" is the same code with `Threading__MinThreads=400`, to show the fan-out cost separately from the stall.

| Users | Build | Sessions created | Errors | Steady req/s | API CPU (cores) | API RSS | Lobby broadcasts received | p95 guest sign-in | p95 directory | p95 hub action |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | before | 641 / 1,000 | 2,232 | 82 | 0.29 (stalled) | 498 MB | 164k (47 MB) | 30 s (timeout) | 30 s | 328 ms |
| 1,000 | before + threads | 1,000 | 0 | 294 | 1.10 | 540 MB | 577k (167 MB) | 6.8 s | 6.8 s | 26 ms |
| 2,500 | before | 677 / 2,500 | 3,087 | 149 | 0.41 | 447 MB | 166k (48 MB) | 30 s | 29 s | 482 ms |
| 2,500 | before + threads | 1,309 / 2,500 | 4,055 | 129 | 0.71 | 765 MB | 756k (218 MB) | 30 s | 30 s | 189 ms |
| 5,000 | before + threads | 1,870 / 5,000 (run cut off at 190 s) | >10,900 | 10–290 | erratic | 880 MB | — | timeouts | timeouts | — |
| 1,000 | **after** | 1,000 | 0 | 430 | 0.33 | 387 MB | 9k (19 MB) | 41 ms | 1.5 ms | 1.2 ms |
| 2,500 | **after** | 2,500 | 0 | 1,061 | 0.60 | 632 MB | 74k (134 MB) | 24 ms | 2.1 ms | 2.8 ms |
| 5,000 | **after** | 5,000 | 1 ¹ | 2,120 | 1.03 | 1,139 MB | 310k (576 MB) | 41 ms | 6.2 ms | 12 ms |

¹ one heartbeat cancelled at shutdown. At 5,000 users after the fix: 6,490 hub connections, ~1,490 live matches, 1,688 matches started,
215 finished with slap duels in the window, match-event delivery p95 25 ms, ticker pass over all matches 15–40 ms (of a 250 ms period),
PostgreSQL 0.2–0.5 core, Redis negligible. The "after" lobby volume is higher per run than "before" because before most sessions never
got in. At 1,000 users, where both versions completed: 577k → 9k lobby events (64× fewer, 167 → 19 MB), and leaderboard pushes 27,000 → 1,243.

**What the sandbox could not show:** 10k concurrent (the generator competes with the API for the same 4 cores, so runs above 5,000
were not attempted), Caddy/TLS cost, real network latency and mobile reconnect storms, multi-hour memory behaviour, and PostgreSQL on its own disk.
Numbers above 5,000 are extrapolation.

## Capacity and instance size

From the 2,500 and 5,000 runs the API costs **~0.2 vCPU per 1,000 players** at this traffic mix (≈0.42 requests/s per player plus
match play) and **~0.2 GB RSS per 1,000** (GC heap included). Linear to 10k: **~2.1 vCPU and ~2.5 GB for the API**, ~0.6 vCPU for
PostgreSQL, plus Caddy (TLS + 12k proxied WebSockets, estimate ~0.5–1 vCPU), plus bursts (ramps ran ~20% above steady state).

**Recommendation: c7i.2xlarge (8 vCPU, 16 GB)** for 10k concurrent. It should run at roughly 40–50% CPU at 10k, which leaves ~2× headroom
for spikes, reconnect storms after a deploy and slower-than-measured traffic. A c7i.xlarge would hold 10k only at full tilt; don't.
Move to c7i.4xlarge (16 vCPU, 32 GB) before ~20k, or when sustained CPU passes ~60%. Use gp3 storage (3,000 IOPS baseline is enough;
the write path is ~1 small transaction per round action), and budget egress: at 10k the lobby pushes are ~5–6 MB/s (WebSocket frames are
not compressed by Caddy); raise `Presence__BroadcastIntervalMs` to 2000 to halve it.

Watch in production: `/health?stats=true` (with `Health__Stats=true`, ideally only reachable internally): `cpuPercent`, `workingSetMb`,
`threadPoolQueue` (should stay ~0), `tickMs`/`tickMaxMs` (should stay well under 250), `hubConnections`, `liveMatches`.

## Production settings (compose / `.env`)

| Setting | Value | Why |
| --- | --- | --- |
| `Database__MaxPoolSize` | 100 | Pool size (app default 90 for a stock PostgreSQL); with `max_connections=200` there is room for backups, psql and migrations |
| PostgreSQL `max_connections` | 200 | Above the pool, with headroom |
| PostgreSQL memory (16 GB box shared with the API) | `shared_buffers=2GB`, `effective_cache_size=6GB`, `work_mem=8MB`, `maintenance_work_mem=256MB`, `max_wal_size=2GB`, `checkpoint_completion_target=0.9`, `random_page_cost=1.1`, `wal_compression=on` | Small, write-heavy OLTP; keep `synchronous_commit=on` (money) |
| `Threading__MinThreads` | 256 (the default; leave unset) | Never set it below 256: lower values bring back the stall |
| `Auth__PermitPerMinute` / `Auth__LoginPermitPerMinutePerAccount` | 120 / 10 (defaults) | CGNAT-friendly; raise the first for load tests only |
| `SignalR__RedisBackplane` | false (default) | Single node |
| `Health__Stats` | false on the public endpoint | Reveals load figures |
| `ulimits.nofile` for `api` and `caddy` | 65536 | 12k WebSockets = 12k sockets on the API and 24k on Caddy (default container limit is often 1024–65536) |
| `ASPNETCORE_FORWARDEDHEADERS_ENABLED` | true (already) | Rate limits by the real client address behind Caddy |

No minimum pool size is needed (Npgsql opens connections on demand); the app has no setting for it. All other knobs are in the "What was
fixed" table; their defaults are what was measured.

## Running the load test

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d postgres redis
cd backend/src/AfterRound1.Api && dotnet build -c Release
ASPNETCORE_ENVIRONMENT=Production AUTH_SECRET=$(openssl rand -base64 48) \
  ConnectionStrings__Postgres="Host=localhost;Database=ar1_load;Username=afterround1;Password=afterround1" ConnectionStrings__Redis=localhost:6379 \
  Redis__KeyPrefix=load: Auth__PermitPerMinute=1000000 Health__Stats=true \
  dotnet bin/Release/net10.0/AfterRound1.Api.dll --urls http://localhost:5099 &
dotnet run -c Release --project tools/loadtest -- --url http://localhost:5099 --users 2500 --ramp 50 --duration 120 --play 30 \
  --server-pid $! --docker after-round-1-postgres-1,after-round-1-redis-1 --label after-2500 --out tools/loadtest/results/after-2500.md
```

Against the real server, run the generator from one or more separate machines (one process drove 5,000 users here, sharing 4 vCPU with the API)
and temporarily raise `Auth__PermitPerMinute` for the generators' addresses.

## Beyond one node

The single node is a deliberate first step. To go past what one instance holds (or to survive losing it), in order:

1. **Managed data first.** Move PostgreSQL to RDS (Multi-AZ, automated backups, PITR) and Redis to ElastiCache. The API already takes
   `DATABASE_URL`/`REDIS_URL`; nothing else changes. This also frees the instance's CPU and memory for the API.
2. **Shared caches.** Players, balances, catalog, inventory and orders are cached per process (written through PostgreSQL first, so
   correct, but another instance would not see changes). For several instances: invalidate via Redis pub/sub or read balances/players from
   PostgreSQL/Redis on the hot paths. Money is already safe across instances (row locks, unique idempotency keys).
3. **Match affinity / game-server split.** Live matches, rooms, challenges and the matchmaking queue are in-process. Either route every
   request and socket of a match to its owner (sticky sessions keyed by match/room, `SignalR__RedisBackplane=true` for cross-node pushes),
   or split a stateless API tier (auth, shop, leaderboards, directory) from game servers that own matches, with a small registry
   (match/room → server) in Redis and matchmaking assigning matches to servers.
4. **Presence and topics across nodes.** Presence becomes a Redis structure (connection counts per player with expiry), and topic pushes
   go through the backplane (`LiveTopics` already publishes unconditionally when the backplane is on).
5. **Asynchronous database access** on the hot paths (rewards, ledger) would remove the thread-pool sensitivity entirely; today it is
   handled with a high thread-pool minimum.
