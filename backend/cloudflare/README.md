# The API on Cloudflare (Workers + Containers)

The .NET API runs as a **Cloudflare Container** behind a small Worker (`afterround1-api`):

```
client ──HTTPS / WebSocket──▶ Worker (src/index.ts) ──▶ one container (container/Dockerfile)
                                   │                      ├─ AfterRound1.Api on :8080
                                   │                      ├─ PostgreSQL 16 (127.0.0.1)
                                   │                      └─ Redis (127.0.0.1, cache only)
                                   └── R2 bucket afterround1-backups ◀── backups every 2 min + on shutdown
```

- **One instance on purpose.** Rooms, matchmaking, SignalR connections and game timers live in the API's memory, so every
  request must reach the same process (no Redis backplane needed). A cron (`*/5 * * * *`) calls `/health` to start the
  container after a deploy or crash and keep it awake.
- **The database lives in R2.** Containers have no persistent disk, so `container/start.sh` restores the last
  `pg_dump` from R2 at start, saves a new one every `BACKUP_INTERVAL_SECONDS` (120), and saves once more on shutdown
  (SIGTERM, after the API has stopped). Cloudflare sends that signal to every process in the container at once, so
  PostgreSQL closes too; the script starts it again for the last save. Admin uploads (`/app/data/uploads`) are saved the
  same way. The container reaches R2 through the Worker (requests to `http://r2-backup.internal` are answered by the
  Worker's outbound handler), so it holds no R2 keys. If the backup store can't be read at start, the container refuses to
  start rather than come up empty and overwrite the backup. Each start draws an instance id; only the instance that restored
  last may save, so an old instance still shutting down after a deploy can't overwrite the new one's data.
- **What can be lost:** writes from the last couple of minutes if the container is killed without a clean shutdown
  (hardware failure, out of memory). A clean stop (deploy, maintenance, `sleepAfter`) saves everything the database holds
  first; only the visits of the last seconds may be missing in the statistics. `container/stop.test.mjs` checks it with the
  real image (on GitHub: "Server image"). A deploy stops the old container with the script it was started with, so a change
  to `start.sh` counts from the next stop on.
- **Bucket layout:** `db/latest.dump` (pg_dump custom format), `db/daily/YYYY-MM-DD.dump` (first save of each day, kept
  until you delete it), `uploads/latest.tar.gz`, `owner`.

## Deploy

Needs Docker (wrangler builds the image) and a Cloudflare login (`npx wrangler login` or `CLOUDFLARE_API_TOKEN`).

```bash
cd backend/cloudflare
npm ci
npx wrangler r2 bucket create afterround1-backups      # once
npx wrangler secret put AUTH_SECRET                     # once: 32+ random characters (openssl rand -base64 48)
npx wrangler deploy
```

The API is then at `https://afterround1-api.<your-subdomain>.workers.dev` (`/health` answers
`{"status":"ok","database":"ok","redis":"ok"}`). The first request after a deploy waits while the container restores the
database and runs migrations (a few seconds to a minute).

## Settings

Every var in `wrangler.jsonc` and every secret reaches the API as an environment variable (the names in the repo's
`.env.example` and `backend/README.md`). Set secrets with `npx wrangler secret put <NAME>`, then `npx wrangler deploy`: a
running container keeps the environment it started with, and a deploy restarts it.

| Secret | What |
| --- | --- |
| `AUTH_SECRET` | Required. Token signing key. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The bootstrap admin (created at start if missing). `ADMIN_EMAILS` promotes on sign-up. |
| `BACHS_API_KEY`, `BACHS_WEBHOOK_SECRET` | Payments. Without a key, web coin purchases are off (logged as critical). |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM` | Email. Without `SMTP_HOST`, mail only goes to the outbox table and the log. |
| `VATAR_LIVE_SECRET`, `VATAR_LIVE_WEBHOOK_SECRET`, `VATAR_RESULTS_SECRET` and the `VATAR_TEST_*` ones | The game in Vatar's worlds (Lagos Life): sign-in, coin packs, matches. Without them nobody gets in from there. See [`docs/vatar.md`](../../docs/vatar.md). |

CORS allows `afterround1.tech`, `www.afterround1.tech` and the website's workers.dev address (`Cors__Origins__*` in
`wrangler.jsonc`). The website reads the API address at build time from `NEXT_PUBLIC_API_URL`.

### Custom domain (api.afterround1.tech)

The API also answers at `https://api.afterround1.tech` (`routes` in `wrangler.jsonc`). The `afterround1.tech` zone is in
the same Cloudflare account, and Cloudflare manages that hostname's DNS record and certificate. A deploy fails if an ordinary
`api` DNS record (for example one pointing to an old server) exists; delete it first.

## Operations

```bash
npx wrangler tail                                        # live logs (API, PostgreSQL start-up, backups)
npx wrangler r2 object get afterround1-backups/db/latest.dump --remote --file latest.dump   # download the database
pg_restore -d <some database> --no-owner latest.dump      # inspect it locally
```

**Restore an older copy:** the running container saves every two minutes and once more when the deploy stops it, so first take
the right to save away from it (only the `owner` may), then upload the older copy over the latest and deploy. The new container
restores that copy and becomes the owner. Everything written since that copy is gone, so download the latest one first (above):

```bash
echo nobody > owner
npx wrangler r2 object put afterround1-backups/owner --remote --file owner
npx wrangler r2 object put afterround1-backups/db/latest.dump --remote --file db-2026-12-01.dump
npx wrangler deploy
```

**Move to a managed database later** (Neon, PlanetScale Postgres, Supabase): set the `DATABASE_URL` secret and remove the
PostgreSQL part of `container/start.sh`; the API already reads `DATABASE_URL`.
