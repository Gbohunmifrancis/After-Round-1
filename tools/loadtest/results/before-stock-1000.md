# Load test: before-1000

Started 2026-10-05 09:05 UTC against `http://localhost:5099/`. 1000 users, ramp 50/s (20 s), 120 s steady state, 30% playing computer matches (first to 3, Chill), mean think time 10 s, live topics: not supported by this server (all broadcasts go to everyone).

## Summary

| | |
| --- | --- |
| Guest sessions created | 1000 (failed: 359) |
| Lobby hub connections established / failed | 641 / 0 |
| Peak concurrent lobby connections | 641 |
| Peak users in a match | 191 |
| Matches started / finished / unfinished | 191 / 0 / 0 |
| Match hub connect failures | 1 |
| Requests (REST + hub invocations) | 11,639, steady-state 81.9/s |
| Errors (incl. rejected game actions) | 2,232 |
| Match events received | 3,143 |
| Lobby broadcast events received (all users) | 163,646 (46.7 MB of JSON) |
| API CPU in steady state (100% = 1 core) | mean 29%, max 86% |
| API memory (RSS) | max 498 MB |
| postgres container | CPU mean 11% / max 56%, memory max 277 MB |
| redis container | CPU mean 2% / max 5%, memory max 6 MB |

## Latency (ms)

| Operation | Count | p50 | p95 | p99 | max | errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| POST /auth/guest | 1,000 | 214.6 | 30003.0 | 30004.0 | 30009 | 359 |
| GET /leaderboards | 623 | 47.6 | 30001.8 | 30003.3 | 30009 | 126 |
| GET /matches/{id} | 1,018 | 1.4 | 30000.8 | 30002.7 | 30005 | 212 |
| GET /me | 1,798 | 18.5 | 30001.0 | 30003.2 | 30016 | 291 |
| GET /me/matches | 316 | 34.7 | 26200.6 | 30002.4 | 30004 | 38 |
| GET /players/directory | 1,960 | 112.7 | 29999.6 | 30002.7 | 30006 | 230 |
| GET /rooms | 1,482 | 9.8 | 15516.9 | 29999.4 | 30003 | 27 |
| GET /story | 456 | 56.4 | 30001.5 | 30003.6 | 30022 | 87 |
| GET /story/clans/board | 456 | 69.6 | 29999.4 | 30002.5 | 30004 | 66 |
| POST /matches/computer | 249 | 306.1 | 30001.7 | 30004.7 | 30006 | 58 |
| POST /rounds/{id}/finger | 168 | 0.6 | 4.3 | 23798.3 | 24436 | 12 |
| POST /rounds/{id}/lock | 306 | 2.5 | 17.4 | 7497.9 | 30000 | 3 |
| POST /rounds/{id}/target | 161 | 2.0 | 9.4 | 28147.2 | 30001 | 11 |
| hub lobby.Heartbeat | 641 | 10998.3 | 17976.8 | 18002.6 | 18998 | 641 |
| hub lobby.Watch | 62 | 29738.4 | 36743.3 | 37377.1 | 37377 | 62 |
| hub match.JoinMatch | 191 | 62.7 | 307.2 | 481.1 | 36003 | 1 |
| hub match.LockSelections | 373 | 1.8 | 176.9 | 527.8 | 30724 | 2 |
| hub match.SelectFingerValue | 159 | 0.8 | 234.0 | 29457.5 | 30169 | 2 |
| hub match.SelectTarget | 220 | 2.5 | 328.0 | 29380.8 | 29954 | 4 |
| connect lobby hub | 641 | 82.1 | 378.0 | 463.7 | 570 |  |
| connect match hub | 191 | 33.3 | 449.1 | 635.0 | 637 |  |
| event lobby PresenceChanged | 163,646 | 80.6 | 303.0 | 366.7 | 6283 |  |
| event match (any) | 3,143 | 1.6 | 128.1 | 280.8 | 5538 |  |

`event …` rows are delivery latency: client receive time minus the server's `serverTime` stamp (meaningful when the generator and the API share a clock, as here).

## Lobby broadcasts received

| Type | Events | MB |
| --- | ---: | ---: |
| PresenceChanged | 163,646 | 46.66 |

## Errors by code

| What | Count |
| --- | ---: |
| hub lobby.Heartbeat → TimeoutException | 641 |
| lobby closed: TimeoutException | 641 |
| POST /auth/guest → timeout | 359 |
| GET /me → timeout | 291 |
| GET /players/directory → timeout | 230 |
| GET /matches/{id} → timeout | 212 |
| GET /leaderboards → timeout | 106 |
| GET /story → timeout | 84 |
| GET /story/clans/board → timeout | 65 |
| hub lobby.Watch → TimeoutException | 62 |
| POST /matches/computer → timeout | 58 |
| GET /me/matches → timeout | 38 |
| GET /rooms → timeout | 27 |
| GET /leaderboards → 500 INTERNAL_ERROR | 20 |
| POST /rounds/{id}/finger → 409 WRONG_PHASE | 10 |
| POST /rounds/{id}/target → 409 WRONG_PHASE | 7 |
| hub match.SelectTarget → TimeoutException | 4 |
| POST /rounds/{id}/lock → timeout | 3 |
| POST /rounds/{id}/target → 409 ALREADY_LOCKED | 3 |
| GET /story → 500 INTERNAL_ERROR | 3 |
| hub match.LockSelections → TimeoutException | 2 |
| hub match.SelectFingerValue → TimeoutException | 2 |
| POST /rounds/{id}/finger → 409 ALREADY_LOCKED | 2 |
| hub match.JoinMatch → TimeoutException | 1 |
| POST /rounds/{id}/target → timeout | 1 |
| GET /story/clans/board → 500 INTERNAL_ERROR | 1 |
| connect match: TimeoutException | 1 |

## Timeline

| t (s) | users | lobby conns | in match | req/s | errors so far | API CPU % | API RSS MB | server |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 5 | 358 | 349 | 64 | 149.5 | 0 |  | 257 | postgres=38%/141MB redis=2%/5MB |
| 12 | 641 | 641 | 117 | 227.9 | 0 | 159 | 295 | postgres=22%/196MB redis=1%/6MB |
| 20 | 641 | 641 | 117 | 60.0 | 0 | 113 | 334 | postgres=1%/239MB redis=1%/6MB |
| 30 | 641 | 641 | 117 | 2.9 | 0 | 50 | 347 | postgres=0%/274MB redis=1%/6MB |
| 40 | 641 | 641 | 117 | 0.0 | 514 | 3 | 348 | postgres=4%/274MB redis=1%/6MB |
| 50 | 641 | 641 | 117 | 133.5 | 1534 | 17 | 360 | postgres=2%/261MB redis=1%/6MB |
| 60 | 641 | 641 | 117 | 24.5 | 1744 | 9 | 372 | postgres=4%/260MB redis=1%/6MB |
| 70 | 641 | 641 | 117 | 33.9 | 2061 | 1 | 373 | postgres=2%/260MB redis=1%/6MB |
| 80 | 641 | 641 | 117 | 74.2 | 2158 | 45 | 447 | postgres=9%/265MB redis=1%/6MB |
| 90 | 641 | 641 | 117 | 35.5 | 2159 | 18 | 454 | postgres=0%/265MB redis=1%/5MB |
| 100 | 641 | 641 | 117 | 0.1 | 2163 | 1 | 456 | postgres=1%/265MB redis=4%/6MB |
| 110 | 641 | 641 | 174 | 54.4 | 2217 | 18 | 466 | postgres=56%/268MB redis=2%/6MB |
| 118 | 641 | 641 | 189 | 208.9 | 2231 | 86 | 498 | postgres=12%/275MB redis=5%/6MB |
| 124 | 641 | 641 | 190 | 174.5 | 2232 | 45 | 497 | postgres=5%/276MB redis=2%/6MB |
| 131 | 641 | 641 | 191 | 167.1 | 2232 | 44 | 375 | postgres=5%/277MB redis=2%/6MB |
| 138 | 641 | 641 | 191 | 155.3 | 2232 | 40 | 360 | postgres=10%/277MB redis=4%/6MB |
