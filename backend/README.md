# After Round 1 — backend

.NET 10 solution: `AfterRound1.Rules` (pure, deterministic rules engine), `AfterRound1.Api` (Web API + SignalR hubs; PostgreSQL via EF Core,
Redis leaderboards), and xunit tests.

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d postgres redis                  # from the repo root
dotnet test                                          # rules + API integration tests (real Postgres and Redis)
cd src/AfterRound1.Api && dotnet run                 # http://localhost:5080 (OpenAPI at /openapi/v1.json)
```

Configuration lives in `src/AfterRound1.Api/appsettings.json` (sections: ConnectionStrings, Database, Redis, Auth, Admin, Game, Rewards, Auction,
Bachs, Cors) and `appsettings.Development.json` (compose connection strings, dev admin). Every value can be overridden with environment variables,
e.g. `ConnectionStrings__Postgres`, `Bachs__UseFake=false`, plus the plain names `DATABASE_URL`, `REDIS_URL`, `AUTH_SECRET`, `ADMIN_EMAIL`,
`ADMIN_PASSWORD`, `ADMIN_EMAILS` and `BACHS_*` (see the repo's `.env.example`).

Schema, caching rules and how to add an entity + migration: [`docs/persistence.md`](../docs/persistence.md). Migrations:

```bash
dotnet tool restore
dotnet ef migrations add <Name> --project src/AfterRound1.Api --output-dir Persistence/Migrations
```

Deploying: on **Cloudflare** (Worker + Container, database backed up to R2) see [`cloudflare/README.md`](cloudflare/README.md); on an EC2
server see [`docs/deploy-ec2.md`](../docs/deploy-ec2.md).
