# Load test: before-mt-2500

Started 2026-10-05 09:21 UTC against `http://localhost:5099/`. 2500 users, ramp 50/s (50 s), 120 s steady state, 30% playing computer matches (first to 3, Chill), mean think time 10 s, live topics: not supported by this server (all broadcasts go to everyone).

## Summary

| | |
| --- | --- |
| Guest sessions created | 2500 (failed: 1191) |
| Lobby hub connections established / failed | 1193 / 25 |
| Peak concurrent lobby connections | 1179 |
| Peak users in a match | 336 |
| Matches started / finished / unfinished | 351 / 0 / 0 |
| Match hub connect failures | 8 |
| Requests (REST + hub invocations) | 20,145, steady-state 128.6/s |
| Errors (incl. rejected game actions) | 4,055 |
| Match events received | 4,429 |
| Lobby broadcast events received (all users) | 755,813 (217.6 MB of JSON) |
| API CPU in steady state (100% = 1 core) | mean 71%, max 189% |
| API memory (RSS) | max 765 MB |
| postgres container | CPU mean 15% / max 139%, memory max 292 MB |
| redis container | CPU mean 1% / max 6%, memory max 6 MB |

## Latency (ms)

| Operation | Count | p50 | p95 | p99 | max | errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| POST /auth/guest | 2,500 | 24490.7 | 30003.1 | 30004.4 | 30196 | 1191 |
| GET /leaderboards | 977 | 10667.2 | 30003.0 | 30005.9 | 30047 | 388 |
| GET /matches/{id} | 1,580 | 2890.3 | 25503.6 | 27536.3 | 30004 | 11 |
| GET /me | 3,095 | 1430.9 | 30000.2 | 30002.9 | 30065 | 217 |
| GET /me/matches | 504 | 1099.2 | 28371.8 | 30002.3 | 30004 | 117 |
| GET /players/directory | 3,063 | 6544.5 | 29997.7 | 30002.3 | 30021 | 156 |
| GET /rooms | 2,398 | 757.1 | 21886.7 | 30001.6 | 30004 | 54 |
| GET /story | 734 | 2289.6 | 30001.0 | 30003.9 | 30065 | 163 |
| GET /story/clans/board | 734 | 1050.7 | 30003.2 | 30053.2 | 30054 | 289 |
| POST /matches/computer | 602 | 541.1 | 30003.1 | 30009.9 | 30022 | 251 |
| POST /rounds/{id}/finger | 112 | 1.1 | 839.5 | 3226.3 | 29997 | 1 |
| POST /rounds/{id}/lock | 253 | 3.7 | 49.6 | 26305.2 | 29999 | 5 |
| POST /rounds/{id}/target | 167 | 3.4 | 3602.9 | 18762.1 | 29998 | 25 |
| hub lobby.Heartbeat | 1,967 | 9372.8 | 19568.7 | 37920.1 | 56424 | 1111 |
| hub lobby.Watch | 61 | 9009.3 | 12272.4 | 21724.5 | 21724 | 61 |
| hub match.JoinMatch | 337 | 13.0 | 311.0 | 30999.3 | 31001 | 8 |
| hub match.LockSelections | 527 | 4.6 | 170.2 | 425.7 | 33161 | 0 |
| hub match.SelectFingerValue | 217 | 1.7 | 150.5 | 27822.2 | 32834 | 3 |
| hub match.SelectTarget | 317 | 7.4 | 189.0 | 29687.4 | 32851 | 4 |
| connect lobby hub | 1,193 | 89.7 | 33659.1 | 33768.1 | 34292 |  |
| connect match hub | 337 | 12.9 | 503.5 | 1441.9 | 33769 |  |
| event lobby LeaderboardUpdated | 1,296 | 3.2 | 8.5 | 9.9 | 10 |  |
| event lobby PresenceChanged | 754,517 | 246.8 | 6195.7 | 6830.6 | 21697 |  |
| event match (any) | 4,429 | 3.3 | 96.6 | 296.8 | 33169 |  |

`event …` rows are delivery latency: client receive time minus the server's `serverTime` stamp (meaningful when the generator and the API share a clock, as here).

## Lobby broadcasts received

| Type | Events | MB |
| --- | ---: | ---: |
| PresenceChanged | 754,517 | 217.17 |
| LeaderboardUpdated | 1,296 | 0.46 |

## Errors by code

| What | Count |
| --- | ---: |
| POST /auth/guest → timeout | 972 |
| hub lobby.Heartbeat → TimeoutException | 757 |
| lobby closed: TimeoutException | 757 |
| lobby closed: HubException | 349 |
| hub lobby.Heartbeat → HubException | 348 |
| GET /leaderboards → timeout | 268 |
| POST /matches/computer → timeout | 251 |
| GET /story/clans/board → timeout | 237 |
| POST /auth/guest → 500 INTERNAL_ERROR | 219 |
| GET /me → timeout | 217 |
| GET /players/directory → timeout | 156 |
| GET /leaderboards → 500 INTERNAL_ERROR | 120 |
| GET /me/matches → 500 INTERNAL_ERROR | 93 |
| GET /story → 500 INTERNAL_ERROR | 92 |
| GET /story → timeout | 71 |
| GET /rooms → timeout | 54 |
| GET /story/clans/board → 500 INTERNAL_ERROR | 52 |
| hub lobby.Watch → TimeoutException | 29 |
| hub lobby.Watch → HubException | 28 |
| connect lobby: AggregateException | 25 |
| GET /me/matches → timeout | 24 |
| POST /rounds/{id}/target → 409 WRONG_PHASE | 11 |
| GET /matches/{id} → timeout | 11 |
| POST /rounds/{id}/target → 409 ALREADY_LOCKED | 9 |
| connect match: TimeoutException | 8 |
| hub match.JoinMatch → TimeoutException | 8 |
| hub lobby.Heartbeat → TaskCanceledException | 5 |
| hub lobby.Watch → InvalidOperationException | 4 |
| POST /rounds/{id}/target → 409 TARGET_ALREADY_SELECTED | 4 |
| POST /rounds/{id}/lock → 500 INTERNAL_ERROR | 4 |
| hub match.SelectFingerValue → TimeoutException | 2 |
| hub match.SelectTarget → TimeoutException | 2 |
| hub match.SelectTarget → HubException | 2 |
| hub lobby.Heartbeat → InvalidOperationException | 1 |
| hub match.SelectFingerValue → HubException | 1 |
| lobby closed: InvalidOperationException | 1 |
| POST /rounds/{id}/lock → timeout | 1 |
| POST /rounds/{id}/finger → timeout | 1 |
| POST /rounds/{id}/target → timeout | 1 |

## Timeline

| t (s) | users | lobby conns | in match | req/s | errors so far | API CPU % | API RSS MB | server |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 5 | 356 | 356 | 64 | 150.8 | 0 |  | 260 | postgres=29%/129MB redis=5%/6MB |
| 12 | 708 | 705 | 130 | 243.2 | 0 | 161 | 297 | postgres=24%/129MB redis=2%/6MB |
| 19 | 966 | 966 | 145 | 200.5 | 0 | 189 | 380 | postgres=31%/205MB redis=1%/6MB |
| 27 | 966 | 966 | 145 | 86.6 | 0 | 222 | 473 | postgres=0%/274MB redis=1%/6MB |
| 37 | 966 | 966 | 145 | 27.9 | 8 | 80 | 487 | postgres=0%/274MB redis=1%/6MB |
| 47 | 1308 | 1121 | 167 | 10.0 | 603 | 11 | 490 | postgres=10%/286MB redis=1%/6MB |
| 57 | 1309 | 1121 | 167 | 221.7 | 720 | 64 | 539 | postgres=0%/286MB redis=1%/6MB |
| 67 | 1309 | 1113 | 157 | 34.2 | 1277 | 5 | 547 | postgres=0%/286MB redis=1%/6MB |
| 77 | 1309 | 1109 | 153 | 61.3 | 3002 | 4 | 548 | postgres=0%/286MB redis=1%/6MB |
| 87 | 1309 | 1179 | 153 | 229.4 | 3255 | 83 | 680 | postgres=12%/267MB redis=1%/6MB |
| 95 | 1309 | 1179 | 153 | 160.8 | 3287 | 75 | 683 | postgres=3%/267MB redis=1%/6MB |
| 105 | 1309 | 1179 | 153 | 4.1 | 3316 | 5 | 683 | postgres=3%/267MB redis=1%/6MB |
| 115 | 1309 | 1179 | 153 | 10.8 | 3520 | 4 | 686 | postgres=0%/263MB redis=1%/6MB |
| 123 | 1309 | 1179 | 153 | 184.9 | 3688 | 136 | 752 | postgres=0%/263MB redis=1%/6MB |
| 133 | 1309 | 1179 | 153 | 7.1 | 3800 | 7 | 749 | postgres=0%/263MB redis=1%/6MB |
| 143 | 1309 | 1179 | 153 | 53.0 | 3958 | 22 | 765 | postgres=139%/239MB redis=1%/6MB |
| 153 | 1309 | 1179 | 270 | 193.6 | 4049 | 134 | 764 | postgres=17%/286MB redis=2%/6MB |
| 160 | 1309 | 1179 | 317 | 256.4 | 4054 | 188 | 686 | postgres=16%/289MB redis=3%/6MB |
| 167 | 1309 | 1179 | 336 | 253.9 | 4055 | 189 | 675 | postgres=7%/292MB redis=6%/6MB |
