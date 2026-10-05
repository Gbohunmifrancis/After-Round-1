# Load test: after-1000

Started 2026-10-05 09:33 UTC against `http://localhost:5099/`. 1000 users, ramp 50/s (20 s), 120 s steady state, 30% playing computer matches (first to 3, Chill), mean think time 10 s, live topics: joined per page.

## Summary

| | |
| --- | --- |
| Guest sessions created | 1000 (failed: 0) |
| Lobby hub connections established / failed | 1000 / 0 |
| Peak concurrent lobby connections | 1000 |
| Peak users in a match | 305 |
| Matches started / finished / unfinished | 310 / 9 / 1 |
| Match hub connect failures | 0 |
| Requests (REST + hub invocations) | 59,179, steady-state 429.8/s |
| Errors (incl. rejected game actions) | 0 |
| Match events received | 41,393 |
| Lobby broadcast events received (all users) | 9,025 (18.8 MB of JSON) |
| API CPU in steady state (100% = 1 core) | mean 33%, max 109% |
| API memory (RSS) | max 387 MB |
| postgres container | CPU mean 8% / max 25%, memory max 128 MB |
| redis container | CPU mean 1% / max 4%, memory max 6 MB |

## Latency (ms)

| Operation | Count | p50 | p95 | p99 | max | errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| POST /auth/guest | 1,000 | 10.8 | 41.3 | 216.3 | 391 | 0 |
| GET /leaderboards | 1,959 | 2.3 | 4.8 | 14.2 | 136 | 0 |
| GET /matches/{id} | 4,343 | 0.6 | 1.7 | 14.7 | 65 | 0 |
| GET /me | 5,254 | 0.4 | 1.1 | 3.7 | 135 | 0 |
| GET /me/matches | 1,007 | 2.7 | 5.3 | 27.8 | 146 | 0 |
| GET /players/directory | 5,735 | 0.6 | 1.5 | 3.4 | 68 | 0 |
| GET /rooms | 4,247 | 0.3 | 0.9 | 2.5 | 36 | 0 |
| GET /story | 1,497 | 2.8 | 5.7 | 22.8 | 139 | 0 |
| GET /story/clans/board | 1,497 | 1.9 | 4.6 | 9.9 | 56 | 0 |
| POST /matches/computer | 310 | 11.9 | 26.8 | 99.2 | 218 | 0 |
| POST /matches/{id}/leave | 1 | 54.1 | 54.1 | 54.1 | 54 | 0 |
| hub lobby.Heartbeat | 4,000 | 0.3 | 0.8 | 2.6 | 136 | 0 |
| hub lobby.Unwatch | 9,191 | 0.4 | 14.2 | 22.0 | 137 | 0 |
| hub lobby.Watch | 9,191 | 0.3 | 0.8 | 2.4 | 39 | 0 |
| hub match.JoinMatch | 310 | 0.6 | 2.6 | 6.1 | 24 | 0 |
| hub match.LockSelections | 5,125 | 0.5 | 0.9 | 2.4 | 136 | 0 |
| hub match.PressGauge | 10 | 0.5 | 1.2 | 1.2 | 1 | 0 |
| hub match.SelectFingerValue | 2,525 | 0.4 | 0.8 | 2.6 | 136 | 0 |
| hub match.SelectTarget | 2,600 | 0.6 | 1.2 | 3.8 | 137 | 0 |
| connect lobby hub | 1,000 | 2.4 | 16.4 | 203.1 | 204 |  |
| connect match hub | 310 | 2.3 | 8.9 | 21.3 | 35 |  |
| event lobby LeaderboardUpdated | 1,243 | 3.2 | 4.7 | 21.6 | 22 |  |
| event lobby PresenceBatch | 7,782 | 8.8 | 32.1 | 56.2 | 60 |  |
| event match (any) | 41,393 | 0.6 | 2.9 | 12.1 | 62 |  |

`event …` rows are delivery latency: client receive time minus the server's `serverTime` stamp (meaningful when the generator and the API share a clock, as here).

## Lobby broadcasts received

| Type | Events | MB |
| --- | ---: | ---: |
| PresenceBatch | 7,782 | 18.40 |
| LeaderboardUpdated | 1,243 | 0.44 |

## Errors by code

None.

## Timeline

| t (s) | users | lobby conns | in match | req/s | errors so far | API CPU % | API RSS MB | server |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 5 | 303 | 303 | 54 | 201.6 | 0 | 99 | 238 | conns=288 matches=37 tick=0.1ms gc=63MB tp=45/0 postgres=24%/124MB redis=1%/6MB |
| 11 | 655 | 655 | 141 | 359.7 | 0 | 111 | 278 | conns=670 matches=117 tick=1.1ms gc=68MB tp=45/1 postgres=20%/125MB redis=1%/6MB |
| 18 | 1000 | 1000 | 244 | 501.7 | 0 | 126 | 309 | conns=1119 matches=213 tick=3ms gc=60MB tp=45/0 postgres=25%/125MB redis=1%/6MB |
| 25 | 1000 | 1000 | 288 | 477.4 | 0 | 109 | 326 | conns=1285 matches=285 tick=2.4ms gc=112MB tp=24/0 postgres=5%/125MB redis=1%/6MB |
| 32 | 1000 | 1000 | 293 | 421.2 | 0 | 32 | 330 | conns=1293 matches=293 tick=13.3ms gc=120MB tp=22/0 postgres=7%/125MB redis=4%/6MB |
| 39 | 1000 | 1000 | 298 | 426.5 | 0 | 31 | 335 | conns=1298 matches=298 tick=1.6ms gc=124MB tp=22/0 postgres=4%/125MB redis=1%/6MB |
| 46 | 1000 | 1000 | 303 | 440.7 | 0 | 27 | 339 | conns=1302 matches=302 tick=9.7ms gc=130MB tp=22/0 postgres=5%/125MB redis=3%/6MB |
| 53 | 1000 | 1000 | 304 | 415.8 | 0 | 29 | 339 | conns=1303 matches=303 tick=6.2ms gc=136MB tp=19/0 postgres=9%/125MB redis=1%/6MB |
| 60 | 1000 | 1000 | 305 | 410.7 | 0 | 29 | 347 | conns=1305 matches=305 tick=11.7ms gc=85MB tp=19/0 postgres=6%/125MB redis=1%/6MB |
| 67 | 1000 | 1000 | 305 | 459.6 | 0 | 30 | 348 | conns=1305 matches=305 tick=11.2ms gc=95MB tp=21/0 postgres=4%/125MB redis=3%/6MB |
| 74 | 1000 | 1000 | 304 | 434.1 | 0 | 37 | 354 | conns=1304 matches=304 tick=8.4ms gc=107MB tp=21/0 postgres=5%/126MB redis=1%/6MB |
| 81 | 1000 | 1000 | 305 | 417.3 | 0 | 28 | 358 | conns=1305 matches=305 tick=12.7ms gc=113MB tp=21/0 postgres=6%/126MB redis=1%/6MB |
| 89 | 1000 | 1000 | 305 | 406.2 | 0 | 29 | 363 | conns=1304 matches=304 tick=5.2ms gc=122MB tp=21/0 postgres=4%/126MB redis=1%/6MB |
| 96 | 1000 | 1000 | 304 | 417.2 | 0 | 27 | 367 | conns=1304 matches=304 tick=15.4ms gc=127MB tp=21/0 postgres=4%/127MB redis=1%/6MB |
| 103 | 1000 | 1000 | 304 | 442.5 | 0 | 27 | 367 | conns=1304 matches=304 tick=0.9ms gc=136MB tp=19/0 postgres=6%/126MB redis=1%/6MB |
| 110 | 1000 | 1000 | 304 | 453.8 | 0 | 29 | 371 | conns=1304 matches=304 tick=5.5ms gc=145MB tp=19/0 postgres=5%/126MB redis=1%/6MB |
| 117 | 1000 | 1000 | 305 | 409.0 | 0 | 27 | 371 | conns=1305 matches=305 tick=1.7ms gc=156MB tp=19/0 postgres=5%/127MB redis=1%/6MB |
| 124 | 1000 | 1000 | 304 | 406.8 | 0 | 26 | 375 | conns=1304 matches=304 tick=10.8ms gc=163MB tp=19/0 postgres=5%/127MB redis=1%/6MB |
| 131 | 1000 | 1000 | 304 | 440.8 | 0 | 27 | 383 | conns=1304 matches=304 tick=1.4ms gc=117MB tp=19/0 postgres=3%/127MB redis=1%/5MB |
| 138 | 1000 | 1000 | 301 | 426.3 | 0 | 26 | 387 | conns=1302 matches=302 tick=8ms gc=126MB tp=20/0 postgres=5%/128MB redis=4%/6MB |
