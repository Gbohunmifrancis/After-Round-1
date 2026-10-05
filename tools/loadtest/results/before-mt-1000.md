# Load test: before-mt-1000

Started 2026-10-05 09:18 UTC against `http://localhost:5099/`. 1000 users, ramp 50/s (20 s), 120 s steady state, 30% playing computer matches (first to 3, Chill), mean think time 10 s, live topics: not supported by this server (all broadcasts go to everyone).

## Summary

| | |
| --- | --- |
| Guest sessions created | 1000 (failed: 0) |
| Lobby hub connections established / failed | 1000 / 0 |
| Peak concurrent lobby connections | 1000 |
| Peak users in a match | 305 |
| Matches started / finished / unfinished | 313 / 9 / 0 |
| Match hub connect failures | 0 |
| Requests (REST + hub invocations) | 39,255, steady-state 294.0/s |
| Errors (incl. rejected game actions) | 0 |
| Match events received | 38,088 |
| Lobby broadcast events received (all users) | 577,123 (167.3 MB of JSON) |
| API CPU in steady state (100% = 1 core) | mean 110%, max 219% |
| API memory (RSS) | max 540 MB |
| postgres container | CPU mean 11% / max 34%, memory max 295 MB |
| redis container | CPU mean 4% / max 8%, memory max 6 MB |

## Latency (ms)

| Operation | Count | p50 | p95 | p99 | max | errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| POST /auth/guest | 1,000 | 97.8 | 6764.9 | 7445.3 | 7549 | 0 |
| GET /leaderboards | 1,860 | 3.9 | 168.8 | 2869.9 | 6298 | 0 |
| GET /matches/{id} | 4,124 | 0.7 | 27.3 | 1149.4 | 4255 | 0 |
| GET /me | 5,000 | 0.7 | 100.4 | 1370.7 | 2191 | 0 |
| GET /me/matches | 957 | 4.4 | 123.4 | 2562.8 | 5367 | 0 |
| GET /players/directory | 5,453 | 14.8 | 6802.3 | 10011.8 | 14293 | 0 |
| GET /rooms | 4,043 | 0.6 | 180.4 | 1214.9 | 2265 | 0 |
| GET /story | 1,415 | 4.5 | 131.7 | 3391.1 | 5900 | 0 |
| GET /story/clans/board | 1,415 | 4.0 | 108.7 | 434.8 | 6407 | 0 |
| POST /matches/computer | 313 | 86.5 | 1847.1 | 7459.3 | 8542 | 0 |
| hub lobby.Heartbeat | 3,904 | 0.6 | 5.5 | 23.1 | 207 | 0 |
| hub match.JoinMatch | 313 | 22.1 | 135.5 | 287.0 | 366 | 0 |
| hub match.LockSelections | 4,724 | 1.8 | 14.7 | 176.4 | 6278 | 0 |
| hub match.PressGauge | 10 | 1.9 | 6.1 | 6.1 | 6 | 0 |
| hub match.SelectFingerValue | 2,325 | 0.6 | 9.4 | 181.5 | 2866 | 0 |
| hub match.SelectTarget | 2,399 | 2.2 | 25.5 | 126.9 | 6228 | 0 |
| connect lobby hub | 1,000 | 54.7 | 324.5 | 455.2 | 1066 |  |
| connect match hub | 313 | 20.9 | 131.5 | 317.0 | 400 |  |
| event lobby LeaderboardUpdated | 27,000 | 20.7 | 69.0 | 100.0 | 129 |  |
| event lobby PresenceChanged | 550,123 | 85.2 | 1114.1 | 1857.6 | 4324 |  |
| event match (any) | 38,088 | 1.4 | 12.8 | 123.7 | 5341 |  |

`event …` rows are delivery latency: client receive time minus the server's `serverTime` stamp (meaningful when the generator and the API share a clock, as here).

## Lobby broadcasts received

| Type | Events | MB |
| --- | ---: | ---: |
| PresenceChanged | 550,123 | 157.64 |
| LeaderboardUpdated | 27,000 | 9.64 |

## Errors by code

None.

## Timeline

| t (s) | users | lobby conns | in match | req/s | errors so far | API CPU % | API RSS MB | server |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 5 | 361 | 360 | 67 | 148.8 | 0 |  | 258 | postgres=34%/123MB redis=8%/6MB |
| 12 | 723 | 718 | 129 | 241.3 | 0 | 165 | 299 | postgres=28%/125MB redis=2%/6MB |
| 20 | 904 | 904 | 140 | 198.2 | 0 | 202 | 410 | postgres=4%/273MB redis=1%/6MB |
| 28 | 1000 | 1000 | 249 | 194.9 | 0 | 219 | 501 | postgres=9%/287MB redis=2%/6MB |
| 36 | 1000 | 1000 | 293 | 345.4 | 0 | 203 | 540 | postgres=12%/290MB redis=7%/6MB |
| 43 | 1000 | 1000 | 295 | 302.2 | 0 | 138 | 366 | postgres=5%/291MB redis=3%/6MB |
| 50 | 1000 | 1000 | 302 | 312.7 | 0 | 101 | 359 | postgres=6%/291MB redis=7%/6MB |
| 57 | 1000 | 1000 | 305 | 269.4 | 0 | 91 | 354 | postgres=10%/292MB redis=3%/6MB |
| 64 | 1000 | 1000 | 305 | 289.4 | 0 | 87 | 358 | postgres=10%/292MB redis=3%/6MB |
| 71 | 1000 | 1000 | 305 | 322.4 | 0 | 92 | 363 | postgres=17%/292MB redis=3%/6MB |
| 78 | 1000 | 1000 | 305 | 319.6 | 0 | 101 | 388 | postgres=12%/293MB redis=3%/6MB |
| 85 | 1000 | 1000 | 305 | 257.0 | 0 | 86 | 375 | postgres=7%/294MB redis=3%/6MB |
| 92 | 1000 | 1000 | 305 | 292.4 | 0 | 95 | 370 | postgres=12%/294MB redis=3%/6MB |
| 99 | 1000 | 1000 | 305 | 304.6 | 0 | 90 | 367 | postgres=6%/294MB redis=3%/6MB |
| 106 | 1000 | 1000 | 304 | 310.1 | 0 | 97 | 371 | postgres=8%/294MB redis=6%/6MB |
| 113 | 1000 | 1000 | 305 | 293.6 | 0 | 102 | 393 | postgres=10%/294MB redis=3%/6MB |
| 120 | 1000 | 1000 | 305 | 272.6 | 0 | 81 | 384 | postgres=7%/294MB redis=3%/6MB |
| 127 | 1000 | 1000 | 303 | 315.6 | 0 | 95 | 401 | postgres=5%/295MB redis=3%/6MB |
| 134 | 1000 | 1000 | 304 | 301.6 | 0 | 88 | 393 | postgres=9%/295MB redis=3%/6MB |
