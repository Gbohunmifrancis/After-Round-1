# After Round 1 — backend

.NET 10 solution: `AfterRound1.Rules` (pure, deterministic rules engine), `AfterRound1.Api` (Web API + SignalR hubs + in-memory services), and xunit tests.

```bash
dotnet test                                          # 42 tests
cd src/AfterRound1.Api && dotnet run                 # http://localhost:5080 (OpenAPI at /openapi/v1.json)
```

Configuration lives in `src/AfterRound1.Api/appsettings.json` (sections: Auth, Admin, Game, Rewards, Auction, Bachs, Cors). Every value can be overridden with environment variables, e.g. `Bachs__ApiKey`, `Bachs__UseFake=false`, `Admin__ApiKey`.
