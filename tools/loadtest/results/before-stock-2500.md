# Load test: before-stock-2500

Started 2026-10-05 09:24 UTC against `http://localhost:5099/`. 2500 users, ramp 50/s (50 s), 120 s steady state, 30% playing computer matches (first to 3, Chill), mean think time 10 s, live topics: not supported by this server (all broadcasts go to everyone).

## Summary

| | |
| --- | --- |
| Guest sessions created | 2500 (failed: 1823) |
| Lobby hub connections established / failed | 639 / 0 |
| Peak concurrent lobby connections | 633 |
| Peak users in a match | 184 |
| Matches started / finished / unfinished | 193 / 4 / 0 |
| Match hub connect failures | 2 |
| Requests (REST + hub invocations) | 21,208, steady-state 149.0/s |
| Errors (incl. rejected game actions) | 3,087 |
| Match events received | 8,343 |
| Lobby broadcast events received (all users) | 166,047 (47.6 MB of JSON) |
| API CPU in steady state (100% = 1 core) | mean 41%, max 92% |
| API memory (RSS) | max 447 MB |
| postgres container | CPU mean 6% / max 34%, memory max 293 MB |
| redis container | CPU mean 2% / max 5%, memory max 6 MB |

## Latency (ms)

| Operation | Count | p50 | p95 | p99 | max | errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| POST /auth/guest | 2,500 | 30000.0 | 30003.1 | 30004.9 | 30041 | 1823 |
| GET /leaderboards | 1,027 | 3.8 | 30000.0 | 30003.1 | 30014 | 71 |
| GET /matches/{id} | 2,067 | 0.7 | 27092.9 | 30001.5 | 30003 | 101 |
| GET /me | 2,852 | 0.7 | 29999.7 | 30002.3 | 30012 | 187 |
| GET /me/matches | 546 | 4.3 | 20721.0 | 30000.7 | 30004 | 15 |
| GET /players/directory | 3,117 | 8.3 | 28652.2 | 30002.1 | 30019 | 143 |
| GET /rooms | 2,306 | 0.6 | 931.7 | 30000.0 | 30011 | 34 |
| GET /story | 823 | 4.2 | 29999.8 | 30002.8 | 30005 | 50 |
| GET /story/clans/board | 823 | 3.7 | 24557.5 | 30001.9 | 30006 | 30 |
| POST /matches/computer | 208 | 54.3 | 30000.0 | 30001.8 | 30003 | 15 |
| POST /matches/{id}/duel/press | 1 | 7.5 | 7.5 | 7.5 | 8 | 0 |
| POST /rounds/{id}/finger | 463 | 0.6 | 5.4 | 5231.8 | 5649 | 9 |
| POST /rounds/{id}/lock | 903 | 2.5 | 19.6 | 532.3 | 678 | 1 |
| POST /rounds/{id}/target | 459 | 2.1 | 4405.6 | 5192.2 | 5888 | 10 |
| hub lobby.Heartbeat | 842 | 3932.4 | 10994.2 | 11002.6 | 11982 | 530 |
| hub lobby.Watch | 29 | 29510.8 | 30181.4 | 30454.7 | 30455 | 29 |
| hub match.JoinMatch | 185 | 21.7 | 252.1 | 754.1 | 1406 | 0 |
| hub match.LockSelections | 1,012 | 1.7 | 28.3 | 798.3 | 38368 | 7 |
| hub match.PressGauge | 1 | 1.5 | 1.5 | 1.5 | 2 | 0 |
| hub match.SelectFingerValue | 492 | 0.7 | 5.4 | 29604.4 | 30219 | 13 |
| hub match.SelectTarget | 552 | 2.2 | 482.1 | 29574.3 | 30206 | 19 |
| connect lobby hub | 639 | 62.9 | 1204.0 | 1270.3 | 65640 |  |
| connect match hub | 185 | 14.5 | 213.0 | 297.7 | 65788 |  |
| event lobby LeaderboardUpdated | 1,872 | 3.0 | 49.8 | 53.5 | 72 |  |
| event lobby PresenceChanged | 164,175 | 48.8 | 395.8 | 671.1 | 1315 |  |
| event match (any) | 8,343 | 1.3 | 31.7 | 566.8 | 8540 |  |

`event …` rows are delivery latency: client receive time minus the server's `serverTime` stamp (meaningful when the generator and the API share a clock, as here).

## Lobby broadcasts received

| Type | Events | MB |
| --- | ---: | ---: |
| PresenceChanged | 164,175 | 46.93 |
| LeaderboardUpdated | 1,872 | 0.67 |

## Errors by code

| What | Count |
| --- | ---: |
| POST /auth/guest → timeout | 1,823 |
| hub lobby.Heartbeat → TimeoutException | 529 |
| lobby closed: TimeoutException | 529 |
| GET /me → timeout | 187 |
| GET /players/directory → timeout | 143 |
| GET /matches/{id} → timeout | 101 |
| GET /leaderboards → timeout | 71 |
| GET /story → timeout | 50 |
| GET /rooms → timeout | 34 |
| GET /story/clans/board → timeout | 30 |
| hub lobby.Watch → TimeoutException | 29 |
| hub match.SelectTarget → TimeoutException | 19 |
| POST /matches/computer → timeout | 15 |
| GET /me/matches → timeout | 15 |
| hub match.SelectFingerValue → TimeoutException | 13 |
| hub match.LockSelections → TimeoutException | 7 |
| POST /rounds/{id}/target → 409 WRONG_PHASE | 6 |
| POST /rounds/{id}/finger → 409 WRONG_PHASE | 5 |
| POST /rounds/{id}/target → 409 ALREADY_LOCKED | 4 |
| POST /rounds/{id}/finger → 409 STALE_ACTION | 2 |
| connect match: AggregateException | 2 |
| POST /rounds/{id}/finger → 409 ALREADY_LOCKED | 2 |
| hub lobby.Heartbeat → TaskCanceledException | 1 |
| POST /rounds/{id}/lock → 409 FINGER_OUT_OF_RANGE | 1 |

## Timeline

| t (s) | users | lobby conns | in match | req/s | errors so far | API CPU % | API RSS MB | server |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 5 | 349 | 349 | 64 | 149.7 | 0 |  | 261 | postgres=34%/178MB redis=2%/6MB |
| 12 | 574 | 535 | 112 | 197.3 | 0 | 138 | 295 | postgres=0%/179MB redis=1%/6MB |
| 20 | 574 | 535 | 112 | 21.4 | 0 | 80 | 319 | postgres=0%/211MB redis=1%/6MB |
| 30 | 574 | 531 | 108 | 6.6 | 1 | 31 | 326 | postgres=2%/238MB redis=1%/6MB |
| 40 | 574 | 529 | 106 | 0.1 | 896 | 14 | 332 | postgres=2%/261MB redis=1%/6MB |
| 50 | 574 | 529 | 106 | 127.0 | 1620 | 17 | 338 | postgres=0%/254MB redis=1%/6MB |
| 60 | 574 | 529 | 106 | 63.7 | 2188 | 1 | 338 | postgres=0%/254MB redis=1%/6MB |
| 70 | 574 | 529 | 106 | 53.8 | 2839 | 1 | 341 | postgres=8%/255MB redis=1%/6MB |
| 80 | 677 | 633 | 164 | 167.5 | 3083 | 54 | 439 | postgres=11%/287MB redis=2%/6MB |
| 87 | 677 | 633 | 178 | 181.9 | 3087 | 92 | 447 | postgres=9%/289MB redis=2%/6MB |
| 94 | 677 | 633 | 180 | 152.7 | 3087 | 48 | 350 | postgres=5%/290MB redis=2%/6MB |
| 101 | 677 | 633 | 182 | 162.7 | 3087 | 41 | 321 | postgres=3%/290MB redis=2%/6MB |
| 108 | 677 | 633 | 184 | 154.0 | 3087 | 43 | 318 | postgres=7%/291MB redis=1%/6MB |
| 115 | 677 | 633 | 184 | 159.4 | 3087 | 37 | 321 | postgres=5%/292MB redis=2%/6MB |
| 122 | 677 | 633 | 184 | 178.2 | 3087 | 45 | 320 | postgres=10%/292MB redis=2%/6MB |
| 129 | 677 | 633 | 184 | 151.5 | 3087 | 39 | 316 | postgres=4%/292MB redis=2%/6MB |
| 136 | 677 | 633 | 183 | 166.0 | 3087 | 43 | 315 | postgres=9%/292MB redis=5%/6MB |
| 143 | 677 | 633 | 183 | 166.7 | 3087 | 44 | 318 | postgres=4%/293MB redis=2%/6MB |
| 151 | 677 | 633 | 183 | 172.7 | 3087 | 46 | 317 | postgres=4%/293MB redis=4%/6MB |
| 158 | 677 | 633 | 183 | 145.2 | 3087 | 42 | 321 | postgres=7%/293MB redis=2%/6MB |
| 165 | 677 | 633 | 183 | 159.6 | 3087 | 42 | 320 | postgres=6%/293MB redis=2%/6MB |
