# Load test: after-5000

Started 2026-10-05 09:39 UTC against `http://localhost:5099/`. 5000 users, ramp 50/s (100 s), 120 s steady state, 30% playing computer matches (first to 3, Chill), mean think time 10 s, live topics: joined per page.

## Summary

| | |
| --- | --- |
| Guest sessions created | 5000 (failed: 0) |
| Lobby hub connections established / failed | 5000 / 0 |
| Peak concurrent lobby connections | 5000 |
| Peak users in a match | 1493 |
| Matches started / finished / unfinished | 1688 / 215 / 12 |
| Match hub connect failures | 0 |
| Requests (REST + hub invocations) | 378,396, steady-state 2120.1/s |
| Errors (incl. rejected game actions) | 1 |
| Match events received | 264,625 |
| Lobby broadcast events received (all users) | 310,208 (575.5 MB of JSON) |
| API CPU in steady state (100% = 1 core) | mean 103%, max 109% |
| API memory (RSS) | max 1139 MB |
| postgres container | CPU mean 29% / max 54%, memory max 223 MB |
| redis container | CPU mean 2% / max 6%, memory max 6 MB |

## Latency (ms)

| Operation | Count | p50 | p95 | p99 | max | errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| POST /auth/guest | 5,000 | 7.8 | 40.9 | 149.1 | 359 | 0 |
| GET /leaderboards | 12,806 | 2.5 | 15.4 | 48.0 | 297 | 0 |
| GET /matches/{id} | 28,174 | 0.9 | 10.4 | 56.3 | 239 | 0 |
| GET /me | 33,488 | 0.4 | 5.7 | 21.8 | 238 | 0 |
| GET /me/matches | 6,353 | 2.8 | 11.4 | 31.3 | 290 | 0 |
| GET /players/directory | 36,688 | 0.9 | 6.2 | 19.7 | 243 | 0 |
| GET /rooms | 27,135 | 0.3 | 3.4 | 9.7 | 209 | 0 |
| GET /story | 9,527 | 2.9 | 13.4 | 44.2 | 252 | 0 |
| GET /story/clans/board | 9,527 | 2.0 | 10.9 | 31.3 | 230 | 0 |
| POST /matches/computer | 1,688 | 9.2 | 31.9 | 99.0 | 308 | 0 |
| POST /matches/{id}/leave | 12 | 56.9 | 127.8 | 127.8 | 128 | 0 |
| hub lobby.Heartbeat | 26,068 | 0.5 | 9.2 | 57.2 | 252 | 1 |
| hub lobby.Unwatch | 59,021 | 0.6 | 22.6 | 81.6 | 263 | 0 |
| hub lobby.Watch | 59,021 | 0.3 | 4.3 | 13.1 | 247 | 0 |
| hub match.JoinMatch | 1,688 | 0.4 | 2.4 | 4.9 | 25 | 0 |
| hub match.LockSelections | 32,619 | 0.6 | 6.7 | 20.0 | 242 | 0 |
| hub match.PressGauge | 228 | 0.6 | 6.3 | 60.2 | 68 | 0 |
| hub match.SelectFingerValue | 16,124 | 0.5 | 11.6 | 55.7 | 247 | 0 |
| hub match.SelectTarget | 16,495 | 0.7 | 12.1 | 60.4 | 247 | 0 |
| connect lobby hub | 5,000 | 1.5 | 12.6 | 60.8 | 225 |  |
| connect match hub | 1,688 | 1.6 | 9.3 | 46.5 | 158 |  |
| event lobby LeaderboardUpdated | 44,317 | 9.4 | 16.9 | 33.1 | 82 |  |
| event lobby PresenceBatch | 265,891 | 29.0 | 94.8 | 137.9 | 271 |  |
| event match (any) | 264,625 | 1.2 | 24.5 | 72.5 | 316 |  |

`event …` rows are delivery latency: client receive time minus the server's `serverTime` stamp (meaningful when the generator and the API share a clock, as here).

## Lobby broadcasts received

| Type | Events | MB |
| --- | ---: | ---: |
| PresenceBatch | 265,891 | 559.48 |
| LeaderboardUpdated | 44,317 | 16.01 |

## Errors by code

| What | Count |
| --- | ---: |
| hub lobby.Heartbeat → TaskCanceledException | 1 |

## Timeline

| t (s) | users | lobby conns | in match | req/s | errors so far | API CPU % | API RSS MB | server |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 5 | 353 | 353 | 66 | 201.4 | 0 | 95 | 239 | conns=288 matches=37 tick=10.2ms gc=62MB tp=48/0 postgres=23%/123MB redis=1%/5MB |
| 12 | 706 | 706 | 158 | 366.2 | 0 | 107 | 284 | conns=726 matches=128 tick=1.5ms gc=84MB tp=48/0 postgres=23%/123MB redis=1%/5MB |
| 19 | 1058 | 1058 | 265 | 522.7 | 0 | 127 | 314 | conns=1185 matches=229 tick=17.6ms gc=86MB tp=48/0 postgres=23%/124MB redis=1%/5MB |
| 26 | 1410 | 1410 | 358 | 648.7 | 0 | 98 | 340 | conns=1634 matches=326 tick=8.7ms gc=111MB tp=22/1 postgres=26%/123MB redis=1%/6MB |
| 33 | 1761 | 1760 | 464 | 813.1 | 0 | 69 | 365 | conns=2093 matches=433 tick=9.3ms gc=118MB tp=30/0 postgres=26%/124MB redis=4%/5MB |
| 40 | 2064 | 2064 | 552 | 969.8 | 0 | 75 | 386 | conns=2553 matches=540 tick=8.1ms gc=149MB tp=33/0 postgres=28%/124MB redis=1%/5MB |
| 46 | 2418 | 2414 | 662 | 1076.0 | 0 | 81 | 412 | conns=2941 matches=628 tick=8.4ms gc=162MB tp=34/0 postgres=33%/124MB redis=1%/5MB |
| 53 | 2771 | 2771 | 765 | 1223.6 | 0 | 93 | 457 | conns=3399 matches=732 tick=25.8ms gc=174MB tp=43/0 postgres=34%/124MB redis=1%/6MB |
| 60 | 3124 | 3124 | 873 | 1378.9 | 0 | 90 | 513 | conns=3861 matches=840 tick=12.7ms gc=261MB tp=43/1 postgres=32%/124MB redis=2%/5MB |
| 68 | 3476 | 3476 | 972 | 1599.3 | 0 | 105 | 566 | conns=4320 matches=946 tick=17.1ms gc=316MB tp=66/1 postgres=35%/206MB redis=2%/6MB |
| 75 | 3835 | 3835 | 1076 | 1574.1 | 0 | 110 | 632 | conns=4755 matches=1042 tick=16.4ms gc=295MB tp=66/0 postgres=33%/207MB redis=6%/6MB |
| 82 | 4187 | 4187 | 1185 | 1853.4 | 0 | 109 | 622 | conns=5241 matches=1156 tick=21.2ms gc=294MB tp=89/0 postgres=43%/207MB redis=2%/6MB |
| 89 | 4540 | 4540 | 1292 | 1978.1 | 0 | 115 | 731 | conns=5698 matches=1261 tick=4.8ms gc=403MB tp=89/0 postgres=42%/207MB redis=2%/5MB |
| 96 | 4900 | 4900 | 1401 | 2114.2 | 0 | 122 | 769 | conns=6154 matches=1369 tick=28.9ms gc=432MB tp=89/15 postgres=36%/209MB redis=2%/5MB |
| 103 | 5000 | 5000 | 1467 | 2279.0 | 0 | 117 | 783 | conns=6460 matches=1460 tick=26.8ms gc=400MB tp=70/3 postgres=25%/209MB redis=2%/5MB |
| 110 | 5000 | 5000 | 1483 | 2101.5 | 0 | 104 | 817 | conns=6479 matches=1479 tick=24ms gc=405MB tp=70/0 postgres=24%/210MB redis=6%/5MB |
| 117 | 5000 | 5000 | 1487 | 2096.0 | 0 | 97 | 860 | conns=6485 matches=1485 tick=35.9ms gc=624MB tp=44/0 postgres=27%/211MB redis=2%/5MB |
| 124 | 5000 | 5000 | 1489 | 2156.8 | 0 | 105 | 877 | conns=6490 matches=1490 tick=36.4ms gc=526MB tp=44/0 postgres=54%/211MB redis=4%/5MB |
| 131 | 5000 | 5000 | 1492 | 2194.0 | 0 | 104 | 913 | conns=6492 matches=1492 tick=16ms gc=465MB tp=38/0 postgres=24%/212MB redis=2%/6MB |
| 138 | 5000 | 5000 | 1493 | 2123.1 | 0 | 103 | 937 | conns=6487 matches=1487 tick=36.1ms gc=599MB tp=38/0 postgres=28%/214MB redis=2%/6MB |
| 145 | 5000 | 5000 | 1490 | 2114.7 | 0 | 105 | 951 | conns=6487 matches=1487 tick=37.3ms gc=477MB tp=38/2 postgres=23%/214MB redis=2%/5MB |
| 153 | 5000 | 5000 | 1479 | 2135.1 | 0 | 101 | 937 | conns=6483 matches=1483 tick=40.6ms gc=647MB tp=37/0 postgres=31%/217MB redis=2%/5MB |
| 160 | 5000 | 5000 | 1485 | 2120.2 | 0 | 109 | 983 | conns=6488 matches=1488 tick=18.7ms gc=471MB tp=40/2 postgres=26%/217MB redis=2%/5MB |
| 167 | 5000 | 5000 | 1491 | 2073.5 | 0 | 97 | 924 | conns=6491 matches=1491 tick=27.2ms gc=610MB tp=40/3 postgres=26%/218MB redis=5%/5MB |
| 174 | 5000 | 5000 | 1487 | 2111.0 | 0 | 104 | 1009 | conns=6485 matches=1484 tick=62.4ms gc=648MB tp=50/7 postgres=34%/218MB redis=2%/5MB |
| 181 | 5000 | 5000 | 1485 | 2141.6 | 0 | 107 | 1034 | conns=6486 matches=1486 tick=23ms gc=585MB tp=55/0 postgres=21%/219MB redis=4%/6MB |
| 188 | 5000 | 5000 | 1480 | 2127.9 | 0 | 100 | 1056 | conns=6482 matches=1482 tick=40.5ms gc=603MB tp=55/0 postgres=28%/220MB redis=2%/6MB |
| 195 | 5000 | 5000 | 1477 | 2136.2 | 0 | 101 | 1054 | conns=6478 matches=1478 tick=11.1ms gc=741MB tp=55/8 postgres=26%/222MB redis=2%/5MB |
| 201 | 5000 | 5000 | 1481 | 2085.8 | 0 | 103 | 1098 | conns=6478 matches=1478 tick=40ms gc=665MB tp=40/2 postgres=21%/222MB redis=2%/5MB |
| 208 | 5000 | 5000 | 1477 | 2067.8 | 0 | 98 | 1114 | conns=6476 matches=1476 tick=24.7ms gc=802MB tp=40/2 postgres=31%/223MB redis=2%/6MB |
| 215 | 5000 | 5000 | 1474 | 2136.6 | 0 | 105 | 1139 | conns=6475 matches=1475 tick=37.2ms gc=818MB tp=48/0 postgres=24%/223MB redis=2%/5MB |
