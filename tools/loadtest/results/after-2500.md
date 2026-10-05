# Load test: after-2500

Started 2026-10-05 09:36 UTC against `http://localhost:5099/`. 2500 users, ramp 50/s (50 s), 120 s steady state, 30% playing computer matches (first to 3, Chill), mean think time 10 s, live topics: joined per page.

## Summary

| | |
| --- | --- |
| Guest sessions created | 2500 (failed: 0) |
| Lobby hub connections established / failed | 2500 / 0 |
| Peak concurrent lobby connections | 2500 |
| Peak users in a match | 753 |
| Matches started / finished / unfinished | 813 / 67 / 0 |
| Match hub connect failures | 0 |
| Requests (REST + hub invocations) | 162,841, steady-state 1060.5/s |
| Errors (incl. rejected game actions) | 0 |
| Match events received | 113,542 |
| Lobby broadcast events received (all users) | 74,475 (133.7 MB of JSON) |
| API CPU in steady state (100% = 1 core) | mean 60%, max 65% |
| API memory (RSS) | max 632 MB |
| postgres container | CPU mean 16% / max 33%, memory max 135 MB |
| redis container | CPU mean 1% / max 4%, memory max 6 MB |

## Latency (ms)

| Operation | Count | p50 | p95 | p99 | max | errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| POST /auth/guest | 2,500 | 8.4 | 23.5 | 91.1 | 407 | 0 |
| GET /leaderboards | 5,416 | 2.2 | 6.8 | 20.6 | 114 | 0 |
| GET /matches/{id} | 12,021 | 0.6 | 3.7 | 42.9 | 92 | 0 |
| GET /me | 14,480 | 0.4 | 1.7 | 6.9 | 109 | 0 |
| GET /me/matches | 2,733 | 2.6 | 6.3 | 15.1 | 103 | 0 |
| GET /players/directory | 15,832 | 0.6 | 2.1 | 6.4 | 140 | 0 |
| GET /rooms | 11,747 | 0.3 | 1.2 | 3.5 | 92 | 0 |
| GET /story | 4,113 | 2.7 | 6.2 | 16.7 | 165 | 0 |
| GET /story/clans/board | 4,113 | 1.8 | 5.1 | 10.9 | 107 | 0 |
| POST /matches/computer | 813 | 9.3 | 22.5 | 55.2 | 114 | 0 |
| hub lobby.Heartbeat | 11,007 | 0.3 | 2.1 | 31.5 | 186 | 0 |
| hub lobby.Unwatch | 25,361 | 0.4 | 28.3 | 48.2 | 163 | 0 |
| hub lobby.Watch | 25,361 | 0.3 | 1.2 | 4.0 | 84 | 0 |
| hub match.JoinMatch | 813 | 0.4 | 1.7 | 4.3 | 31 | 0 |
| hub match.LockSelections | 14,020 | 0.4 | 1.9 | 6.6 | 81 | 0 |
| hub match.PressGauge | 73 | 0.5 | 10.7 | 40.4 | 40 | 0 |
| hub match.SelectFingerValue | 6,907 | 0.4 | 2.1 | 29.0 | 146 | 0 |
| hub match.SelectTarget | 7,113 | 0.6 | 2.8 | 38.3 | 145 | 0 |
| connect lobby hub | 2,500 | 1.6 | 7.0 | 226.3 | 230 |  |
| connect match hub | 813 | 1.6 | 5.3 | 17.9 | 93 |  |
| event lobby LeaderboardUpdated | 11,136 | 5.5 | 9.4 | 12.2 | 48 |  |
| event lobby PresenceBatch | 63,339 | 16.5 | 71.2 | 119.7 | 225 |  |
| event match (any) | 113,542 | 0.8 | 12.3 | 50.2 | 203 |  |

`event …` rows are delivery latency: client receive time minus the server's `serverTime` stamp (meaningful when the generator and the API share a clock, as here).

## Lobby broadcasts received

| Type | Events | MB |
| --- | ---: | ---: |
| PresenceBatch | 63,339 | 129.73 |
| LeaderboardUpdated | 11,136 | 4.00 |

## Errors by code

None.

## Timeline

| t (s) | users | lobby conns | in match | req/s | errors so far | API CPU % | API RSS MB | server |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 5 | 353 | 353 | 66 | 201.7 | 0 | 97 | 239 | conns=288 matches=37 tick=0.1ms gc=62MB tp=49/0 postgres=21%/127MB redis=1%/6MB |
| 12 | 705 | 705 | 158 | 371.3 | 0 | 108 | 287 | conns=730 matches=127 tick=0.9ms gc=86MB tp=49/0 postgres=21%/127MB redis=1%/6MB |
| 19 | 1057 | 1057 | 264 | 517.3 | 0 | 130 | 314 | conns=1184 matches=229 tick=5.9ms gc=83MB tp=49/0 postgres=26%/128MB redis=1%/6MB |
| 26 | 1409 | 1409 | 358 | 646.0 | 0 | 116 | 341 | conns=1632 matches=325 tick=9.3ms gc=105MB tp=19/0 postgres=23%/128MB redis=1%/6MB |
| 33 | 1761 | 1761 | 464 | 816.7 | 0 | 73 | 367 | conns=2092 matches=433 tick=11.6ms gc=111MB tp=26/1 postgres=27%/128MB redis=1%/5MB |
| 40 | 2112 | 2112 | 568 | 969.2 | 0 | 74 | 389 | conns=2550 matches=539 tick=7.5ms gc=141MB tp=26/0 postgres=26%/129MB redis=1%/5MB |
| 47 | 2466 | 2466 | 678 | 1087.2 | 0 | 86 | 485 | conns=3008 matches=646 tick=2.3ms gc=184MB tp=31/0 postgres=33%/129MB redis=4%/5MB |
| 54 | 2500 | 2500 | 729 | 1132.5 | 0 | 73 | 498 | conns=3225 matches=725 tick=10.4ms gc=193MB tp=31/0 postgres=15%/129MB redis=2%/5MB |
| 61 | 2500 | 2500 | 741 | 1069.6 | 0 | 61 | 512 | conns=3238 matches=738 tick=14.8ms gc=240MB tp=32/0 postgres=12%/129MB redis=2%/5MB |
| 68 | 2500 | 2500 | 747 | 1077.0 | 0 | 61 | 505 | conns=3246 matches=746 tick=19ms gc=213MB tp=32/0 postgres=11%/130MB redis=1%/5MB |
| 75 | 2500 | 2500 | 749 | 1046.8 | 0 | 55 | 520 | conns=3249 matches=749 tick=16.2ms gc=261MB tp=32/0 postgres=15%/130MB redis=1%/5MB |
| 82 | 2500 | 2500 | 751 | 1034.4 | 0 | 56 | 499 | conns=3251 matches=751 tick=12.9ms gc=216MB tp=30/0 postgres=13%/129MB redis=1%/5MB |
| 89 | 2500 | 2500 | 750 | 1042.0 | 0 | 65 | 532 | conns=3250 matches=750 tick=26.1ms gc=244MB tp=30/0 postgres=13%/130MB redis=1%/5MB |
| 96 | 2500 | 2500 | 752 | 1088.7 | 0 | 61 | 532 | conns=3252 matches=752 tick=18.9ms gc=269MB tp=26/0 postgres=12%/130MB redis=1%/6MB |
| 103 | 2500 | 2500 | 751 | 1068.4 | 0 | 59 | 533 | conns=3252 matches=752 tick=19ms gc=221MB tp=27/7 postgres=13%/131MB redis=1%/6MB |
| 110 | 2500 | 2500 | 753 | 1085.3 | 0 | 59 | 528 | conns=3252 matches=752 tick=6.8ms gc=237MB tp=28/0 postgres=10%/131MB redis=1%/6MB |
| 117 | 2500 | 2500 | 750 | 1028.2 | 0 | 59 | 582 | conns=3250 matches=750 tick=32.3ms gc=346MB tp=28/0 postgres=14%/132MB redis=1%/6MB |
| 124 | 2500 | 2500 | 750 | 1025.4 | 0 | 57 | 588 | conns=3249 matches=749 tick=19.6ms gc=290MB tp=29/0 postgres=12%/132MB redis=1%/5MB |
| 130 | 2500 | 2500 | 750 | 1065.1 | 0 | 59 | 562 | conns=3250 matches=750 tick=12ms gc=274MB tp=29/0 postgres=21%/133MB redis=2%/5MB |
| 137 | 2500 | 2500 | 751 | 1078.3 | 0 | 63 | 564 | conns=3247 matches=747 tick=11.8ms gc=246MB tp=29/0 postgres=13%/133MB redis=1%/5MB |
| 144 | 2500 | 2500 | 748 | 1073.8 | 0 | 63 | 614 | conns=3251 matches=751 tick=20.9ms gc=335MB tp=26/0 postgres=10%/134MB redis=1%/5MB |
| 151 | 2500 | 2500 | 747 | 1033.4 | 0 | 63 | 613 | conns=3246 matches=746 tick=19.8ms gc=299MB tp=26/0 postgres=14%/135MB redis=2%/6MB |
| 158 | 2500 | 2500 | 744 | 1090.0 | 0 | 63 | 591 | conns=3242 matches=742 tick=17.8ms gc=322MB tp=26/0 postgres=11%/135MB redis=2%/5MB |
| 165 | 2500 | 2500 | 749 | 1061.5 | 0 | 61 | 632 | conns=3250 matches=750 tick=10.5ms gc=365MB tp=26/0 postgres=10%/135MB redis=1%/5MB |
