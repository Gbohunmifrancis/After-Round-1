# Deploying the backend to an AWS EC2 server

The web app stays on **Vercel**. The backend (API, PostgreSQL, Redis and the Caddy HTTPS proxy) runs as one Docker Compose stack on
**one strong EC2 instance** that you create in the AWS console. GitHub Actions builds the API image, pushes it to GitHub Container
Registry and deploys it to the server over SSH. No other AWS service is required.

```
                       ┌──────────────────── EC2 c7i.2xlarge (8 vCPU / 16 GiB), Ubuntu 24.04, Elastic IP ───────────────────┐
 players ──HTTPS/WSS──►│ Caddy :80/:443 ──► API (.NET, SignalR) ──► PostgreSQL 17 + Redis 7 (internal Docker network only) │
 (Vercel web app)      │ /data = separate EBS volume: Docker data-root (database, Redis, uploads, certificates), backups     │
                       └─────────────────────────────────────────────────────────────────────────────────────────────────────┘
 GitHub Actions: test ─► build ─► ghcr.io/<owner>/after-round-1-api:<commit> ─► SSH as `deploy`: upload release, .env, deploy.sh
 Server: nightly pg_dump + uploads archive to /data/backups (14 days) · EBS snapshots of /data (Data Lifecycle Manager, daily)
```

**Why one big server.** The API keeps live matches, rooms, presence and hot caches in its own process, so it scales **up**, not
out. The load test ([`scaling.md`](scaling.md)) puts a `c7i.2xlarge` at roughly 40–50% CPU with 10,000 concurrent players, which
leaves about 2× headroom for spikes and reconnect storms.

| Path | What |
| --- | --- |
| `deploy/ec2/bootstrap.sh` | Prepares a fresh instance once (paste as user data): data volume, Docker, kernel tuning, SSH hardening, `deploy` user, backup timer |
| `docker-compose.yml` + `docker-compose.prod.yml` | The stack and its production settings (image from GHCR, limits, PostgreSQL/Redis tuning, health checks, logs) |
| `deploy/ec2/deploy.sh` | Runs on the server for every deploy: settings, pre-deploy backup, pull, start, health check, rollback |
| `deploy/ec2/backup.sh` | Nightly (and pre-deploy) PostgreSQL dump and uploads archive; optional copy to S3 |
| `.github/workflows/deploy-ec2.yml` | Test, build, push, deploy, verify |
| `scripts/setup-github-ec2.sh` | One-time GitHub setup: environment, variables, secrets |

## 1. Before you start

* An AWS account, a domain for the API (e.g. `api.afterround1.com`), and on your computer the **GitHub CLI** (`gh auth login` as
  an admin of the repository) and **OpenSSH** (macOS, Linux and Windows 10+ have it).
* **Region.** `eu-west-1` (Ireland) is the default choice. `af-south-1` (Cape Town) is the AWS region closest to Nigeria, but
  some Nigerian networks still route to South Africa through Europe: measure the round trip from your players' networks to both
  (e.g. cloudping.info) before choosing. Cape Town is an opt-in region (AWS console → your account name → Account → AWS Regions →
  enable) and costs about 20% more. Pick before the first deploy; moving later means moving the database.
* **The deploy key** (GitHub Actions logs in to the server with it). On your computer:

  ```bash
  ssh-keygen -t ed25519 -N "" -C after-round-1-deploy -f ~/.ssh/after-round-1-deploy
  cat ~/.ssh/after-round-1-deploy.pub      # you paste this line into bootstrap.sh in step 2
  ```

## 2. Launch the instance (AWS console)

EC2 console (top right: your region) → **Instances → Launch instances**:

1. **Name**: `after-round-1`.
2. **Application and OS image**: **Ubuntu Server 24.04 LTS**, 64-bit (x86). (Amazon Linux 2023 also works, but has no fail2ban.)
3. **Instance type**: **`c7i.2xlarge`** (if it is not offered in your region, `c6i.2xlarge`, same size).
4. **Key pair**: create one (ED25519, `.pem`) for your own admin logins as `ubuntu`, and keep the file safe.
5. **Network settings → Edit**: your default VPC, a public subnet, **Auto-assign public IP: Enable**. Create a security group
   `after-round-1` with inbound rules:
   * **SSH, TCP 22, source 0.0.0.0/0** (see the note below), **HTTP, TCP 80, 0.0.0.0/0**, **HTTPS, TCP 443, 0.0.0.0/0**, and
     **Custom UDP 443, 0.0.0.0/0** (HTTP/3, optional).

   *About port 22:* GitHub Actions connects from changing addresses, so SSH must accept the internet for automatic deploys. The
   server only accepts keys (passwords and root logins are off), fail2ban bans addresses that keep failing, and the deploy user
   can only run Docker. If you prefer to limit SSH to your own IP, automatic deploys stop working (you would run `deploy.sh` by
   hand, or use a self-hosted GitHub runner); that trade-off is usually not worth it.
6. **Configure storage**:
   * Root volume: **30 GiB gp3**.
   * **Add new volume**: **100 GiB gp3** (3000 IOPS / 125 MB/s are included and enough, per the load test), **Delete on
     termination: No**, **Encrypted: Yes**. This is the data volume: the database lives here.
7. **Advanced details**:
   * **Termination protection: Enable** and **Stop protection: Enable**.
   * **User data**: paste the whole of [`deploy/ec2/bootstrap.sh`](../deploy/ec2/bootstrap.sh), after replacing the line
     `DEPLOY_SSH_PUBLIC_KEY="${DEPLOY_SSH_PUBLIC_KEY:-}"` with your key from step 1:
     `DEPLOY_SSH_PUBLIC_KEY="ssh-ed25519 AAAA... after-round-1-deploy"`. (The file is under EC2's 16 KB user-data limit.)
8. **Launch instance.**

The bootstrap takes 3–5 minutes (it downloads packages: wait for it before attaching the Elastic IP, which changes the public
address). Check it with the instance's temporary public IP, and note the SSH host key fingerprints it prints at the end:

```bash
ssh -i ~/Downloads/<your-key>.pem ubuntu@<public-ip>
sudo tail -30 /var/log/after-round-1-bootstrap.log     # ends with "done" and the host key fingerprints
df -h /data && docker info -f '{{.DockerRootDir}}'      # the data volume, and Docker on /data/docker
```

Then:

* **Elastic IP** (a fixed address): EC2 → Network & Security → Elastic IPs → **Allocate** → select it → Actions → **Associate**
  → your instance. From now on use the Elastic IP.
* **Tag the data volume** for snapshots: EC2 → Volumes → the 100 GiB volume → Tags → add `Name = after-round-1-data` and
  `Backup = after-round-1`.
* **DNS**: at your DNS provider, an **A record** for the API domain (e.g. `api.afterround1.com`) → the Elastic IP. Do it before
  the first deploy: Caddy requests the HTTPS certificate when it starts.

Forgot the key in user data, or launched without it? Over SSH: `echo 'ssh-ed25519 AAAA... after-round-1-deploy' | sudo tee -a
/home/deploy/.ssh/authorized_keys`. Bootstrapping by hand instead of user data: copy the file to the server (`scp`) and run
`sudo bash bootstrap.sh --deploy-key "$(cat ~/.ssh/after-round-1-deploy.pub)"`. It is safe to run again at any time.

## 3. Configure GitHub (once)

```bash
scripts/setup-github-ec2.sh --dry-run --host <elastic-ip>    # shows what it would do
scripts/setup-github-ec2.sh --host <elastic-ip>              # does it
```

It creates the **`production` GitHub Environment** (deployments only from `main`), asks for the API domain and the Vercel origin,
reads the server's host key and shows its fingerprints (compare them with the bootstrap log, then answer `y`), and sets:

**Variables**

| Variable | Value |
| --- | --- |
| `API_DOMAIN` | the API host name, e.g. `api.afterround1.com` |
| `WEB_ORIGIN` | the web app's exact origin, e.g. `https://after-round-1.vercel.app` (CORS and the payment return pages) |
| `WEB_ORIGIN_2` | optional second origin, e.g. a custom domain in front of Vercel |

**Secrets** (never printed)

| Secret | Value |
| --- | --- |
| `EC2_HOST` | the Elastic IP (or a DNS name for it) |
| `EC2_USER` | `deploy` |
| `EC2_SSH_KEY` | the private deploy key (`~/.ssh/after-round-1-deploy`; the script creates it if it does not exist and prints the public half) |
| `EC2_SSH_PORT` | only if SSH is not on port 22 |
| `EC2_HOST_KEY` | the server's SSH host keys, pinned so the workflow never talks to an impostor |
| `AUTH_SECRET` | generated (64 random letters/digits) if not set; `--rotate-auth-secret` replaces it (everyone signs in again) |
| `POSTGRES_PASSWORD` | generated (40 random letters/digits) **only if not set**. Never change it after the first deploy: PostgreSQL keeps the password it was created with (the deploy refuses a mismatch rather than breaking the login) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | prompted (hidden): the bootstrap admin account |
| `ADMIN_EMAILS` | optional: comma-separated emails promoted to admin when they sign up |
| `BACHS_API_KEY`, `BACHS_WEBHOOK_SECRET` | optional: Bachs.io key and the webhook signing secret (without a key, payments use the fake client) |
| `BACHS_WEBHOOK_SECRET_PREVIOUS` | optional: only during a webhook secret rotation |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM` | optional but needed for real email: see [Email](#email) |

Re-run it whenever you like: it keeps existing secrets unless you type a new value. Values must not contain a single quote or a
newline. Optionally add **required reviewers** to the environment (Settings → Environments → production) so every deploy waits
for an approval.

## 4. First deploy

Push to `main` (any change under `backend/`, `deploy/`, the compose files or the workflow), or run it by hand:

```bash
gh workflow run deploy-ec2.yml --ref main && gh run watch
```

What [`.github/workflows/deploy-ec2.yml`](../.github/workflows/deploy-ec2.yml) does:

1. **Tests** the backend against PostgreSQL and Redis service containers.
2. **Builds** the API image and pushes `ghcr.io/<owner>/after-round-1-api:<commit>` (an existing tag is reused), then
   **smoke-tests** it against throwaway PostgreSQL and Redis (it must start and report database and redis ok).
3. Over SSH as `deploy` (host key pinned): **uploads the release** (compose files, Caddyfile, deploy scripts) to
   `/opt/after-round-1/releases/<commit>`, **writes the settings** from the GitHub secrets through stdin into a 0600 file (never
   on a command line, never in the log; empty values skipped), and **logs the server in to GHCR** with the job's own short-lived
   token (logged out again at the end), so the image can stay private.
4. Runs **`deploy.sh`** on the server: installs the settings (and refuses a changed `POSTGRES_PASSWORD`), **dumps the database**
   (`pre-<commit>`), pulls the image, `docker compose up -d`, and waits until the API is healthy (database and redis ok, seen
   through Caddy). If it is not, it **rolls back** to the previous release automatically and the workflow fails.
5. Checks `https://<API_DOMAIN>/health` from the internet and writes a job summary.

Until `EC2_HOST` is set, the workflow tests and builds the image and then stops with a notice. Deploys run one at a time.

## 5. Point the web app at the API (Vercel)

Vercel project → **Settings → Environment Variables → `NEXT_PUBLIC_API_URL` = `https://<API_DOMAIN>`** (Production), then
redeploy the web app (the value is compiled into the browser bundle).

## 6. Register the Bachs webhook

In the Bachs developer portal set the webhook endpoint to **`https://<API_DOMAIN>/api/v1/webhooks/bachs`**, put its signing secret
in `BACHS_WEBHOOK_SECRET` (re-run the setup script), and redeploy. Details: [`bachs-integration-notes.md`](bachs-integration-notes.md).

## Email

The API sends the welcome (with the email verification code), password-reset codes, "password changed", new-device alerts,
suspension notices and the feature updates admins write in **Emails**, over plain SMTP, so any provider works. Every email goes
through an outbox table first and is retried with backoff, so a provider outage delays mail instead of losing it; **Emails →
Delivery log** shows each one. Without `SMTP_HOST` nothing is delivered (the deploy warns), and players can't verify their email
or reset a password.

**Pick a provider.** Either is fine for this volume:

* **Amazon SES** (cheapest at scale, same AWS account): SES console → **Identities → Create identity → Domain** (e.g.
  `afterround1.com`), add the DNS records it shows, then **SMTP settings → Create SMTP credentials**. Host
  `email-smtp.<region>.amazonaws.com`, port `587`, user and password from the credentials. New accounts start in the **sandbox**
  (only verified recipients, 1 email/s): request **production access** before launch, and keep `Email__MaxPerSecond` at or
  below your sending rate.
* **Resend** (quickest set-up): add the domain in the dashboard, add its DNS records, create an API key. Host `smtp.resend.com`,
  port `587`, user `resend`, password = the API key.

Then re-run `scripts/setup-github-ec2.sh` (it asks for `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`)
and redeploy. `EMAIL_FROM` must use the verified domain, e.g. `After Round 1 <no-reply@afterround1.com>`. EC2 blocks outbound
port 25, so use 587 (STARTTLS) or 465 (TLS).

**DNS for deliverability** (on the sending domain; the provider shows the exact values):

| Record | What it does | Example |
| --- | --- | --- |
| **SPF** (TXT on the domain or the provider's MAIL FROM subdomain) | which servers may send for the domain | `v=spf1 include:amazonses.com ~all` |
| **DKIM** (3 CNAMEs for SES, 1 TXT for Resend) | signs every message so it can't be forged | `xxxx._domainkey.afterround1.com CNAME xxxx.dkim.amazonses.com` |
| **DMARC** (TXT at `_dmarc`) | tells inboxes what to do with mail that fails SPF/DKIM, and where to report | `v=DMARC1; p=quarantine; rua=mailto:dmarc@afterround1.com` (start with `p=none` for a week) |

Wait until the provider shows the domain as **verified**, then send a test from **Emails → Templates → Send test to me** and check
it lands in the inbox (not spam) on Gmail and Outlook. Email images (logo, icons) load from `WEB_ORIGIN` (`/email/logo.png`), so
that must be the public web app. Feature updates carry `List-Unsubscribe` + one-click `List-Unsubscribe-Post` headers pointing at
`https://API_DOMAIN/api/v1/email/unsubscribe`, which Gmail and Yahoo require for bulk senders.

## 7. Turn on EBS snapshots (Data Lifecycle Manager, 2 minutes)

The nightly dumps sit on the same volume as the database; snapshots protect against losing the volume itself.

EC2 console → **Elastic Block Store → Lifecycle Manager → Create lifecycle policy** → **EBS snapshot policy** → Next:

* **Target resource types**: Volume; **Target resource tags**: `Backup = after-round-1` (the tag you put on the data volume).
* **Description**: `after-round-1 data`; **IAM role**: Default role; **Policy status**: Enabled → Next.
* **Schedule**: Daily, every 24 hours, starting **03:30 UTC** (after the 02:30 dump); **Retention**: count, **14** → **Create**.

Check the next day under EC2 → Snapshots.

## 8. Optional: alarms (CloudWatch, in the console)

EC2 → your instance → **Status and alarms** tab (or Actions → Monitor and troubleshoot → Manage CloudWatch alarms):

* **Status check failed (system)** → action **Recover** (moves the instance to healthy hardware; same IP and volumes) and notify
  an SNS topic with your email.
* **Status check failed (instance)** → action **Reboot**.
* **CPU utilization > 70% for 15 minutes** → notify (time to move to a bigger instance).

Also add a free external uptime check on `https://<API_DOMAIN>/health` (e.g. UptimeRobot). Basic monitoring and up to 10 alarms
are free.

## Operating it

### On the server

```bash
ssh -i <your-key>.pem ubuntu@<elastic-ip>
ar1 ps                                    # docker compose on the live stack (runs as the deploy user)
ar1 logs -f --tail 200 api                # also: caddy, postgres, redis
ar1 exec postgres psql -U afterround1 afterround1
sudo -u deploy /opt/after-round-1/stack/deploy/ec2/deploy.sh --status
tail -50 /opt/after-round-1/logs/deploy.log /opt/after-round-1/logs/backup.log
```

Container logs are JSON files rotated at 5 × 50 MB per container. PostgreSQL and Redis publish no ports, even on the server.

### Changing settings

* Secrets and the GitHub variables: change them in GitHub (or re-run the setup script) and redeploy.
* Anything else, including **any app setting** (e.g. `Presence__BroadcastIntervalMs=2000`, `Auth__AccessTokenMinutes=60`), the
  sizing values below and backup settings, goes in **`/opt/after-round-1/.env.local`** on the server (`KEY=value` per line; it
  wins over the deploy's `.env` and survives deploys). Then apply it:

  ```bash
  sudo -u deploy nano /opt/after-round-1/.env.local
  sudo -u deploy /opt/after-round-1/stack/deploy/ec2/deploy.sh --restart
  ```

### Capacity and sizing

From the load test ([`scaling.md`](scaling.md)): the API costs about 0.2 vCPU and 0.2 GB per 1,000 players; **`c7i.2xlarge`
holds ~10,000 concurrent players with ~2× headroom**. Move up before ~20k players, or when CPU stays above ~60%:

| Setting (`.env.local`) | c7i.2xlarge (8 vCPU / 16 GiB, default) | c7i.4xlarge (16 vCPU / 32 GiB) | c7i.8xlarge (32 vCPU / 64 GiB) |
| --- | --- | --- | --- |
| Players (concurrent, with headroom) | ~10k (measured to 5k, extrapolated) | ~20k (extrapolated) | untested: plan "Scaling beyond one node" first |
| `PG_SHARED_BUFFERS` | 2GB | 7GB | 15GB |
| `PG_EFFECTIVE_CACHE_SIZE` | 6GB | 18GB | 40GB |
| `PG_MEM_LIMIT` / `PG_MEM_RESERVATION` | 6g / 4g | 12g / 8g | 24g / 18g |
| `PG_WORK_MEM` | 8MB | 32MB | 32MB |
| `REDIS_MAXMEMORY` / `REDIS_MEM_LIMIT` | 1536mb / 3g | 3gb / 5g | 6gb / 9g |
| `API_MEM_LIMIT` / `API_MEM_RESERVATION` | 5g / 2g | 10g / 4g | 20g / 8g |
| `DB_POOL_MAX` / `PG_MAX_CONNECTIONS` | 100 / 200 | 150 / 250 | 200 / 300 |
| `API_MIN_THREADS` | 256 | 512 | 1024 |

Never set `API_MIN_THREADS` below 256 (database calls are synchronous; a small thread pool freezes the API under bursts). Keep
`PG_MAX_CONNECTIONS ≥ DB_POOL_MAX + 20`. Other knobs: `PG_MAX_WAL_SIZE`, `PG_CHECKPOINT_TIMEOUT`, `PG_LOG_MIN_DURATION`,
`REDIS_MAXMEMORY_POLICY` (`volatile-lru`: leaderboard keys have no TTL, so they are never evicted), `API_LOG_LEVEL`,
`CADDY_MEM_LIMIT`, `NOFILE_LIMIT`.

**Changing the instance type**: at a quiet time, EC2 → the instance → Instance state → Stop → Actions → Instance settings →
Change instance type → Start (a few minutes down; the Elastic IP, volumes and data stay; the stack starts by itself). Then set the
column above in `.env.local` and `deploy.sh --restart`.

### Rollback

* **Automatic**: a deploy whose API does not become healthy is rolled back to the previous release by `deploy.sh`.
* **To an earlier commit**: Actions → Deploy API (EC2) → Run workflow → `redeploy_sha` = the full commit SHA (its image is still in
  GHCR). Skips tests and build.
* **On the server**, to the release before the current one: `sudo -u deploy /opt/after-round-1/stack/deploy/ec2/deploy.sh --rollback`
  (the previous image is kept on the server, so this needs no registry login).

Migrations run when the API starts; rolling back code does not undo a migration. If a release changed the schema in a way the
previous code cannot read, restore the `pre-<commit>` dump that deploy took first (below), or fix forward.

### Backups and the restore drill

* **Nightly at 02:30 UTC** (and before every deploy): `pg_dump` (custom format, gzip) to `/data/backups/postgres/` and the uploads
  volume to `/data/backups/uploads/`, kept **14 days** (`BACKUP_RETENTION_DAYS` in `.env.local`). By hand:
  `sudo -u deploy /opt/after-round-1/stack/deploy/ec2/backup.sh`.
* **Daily EBS snapshots** of the whole data volume (step 7), 14 kept.
* **Optional off-instance copy to S3**: create a private bucket (with a lifecycle rule that expires objects after e.g. 30 days),
  give the instance an IAM role allowing `s3:PutObject` on it (IAM → Roles → Create role → EC2 → inline policy; then EC2 → the
  instance → Actions → Security → Modify IAM role), and add `BACKUP_S3_BUCKET=<bucket>` to `.env.local`. Every backup is then
  also copied to `s3://<bucket>/after-round-1/`.

**Restore drill** (do it once now, then every few months): restore the latest dump into a scratch database next to the real one.

```bash
sudo -iu deploy
f="$(ls -t /data/backups/postgres/*.dump.gz | head -1)"; echo "$f"
pg="$(ar1 ps -q postgres)"
gunzip -c "$f" | docker exec -i "$pg" sh -c 'cat > /tmp/restore.dump'
docker exec "$pg" sh -c 'createdb -U "$POSTGRES_USER" restore_drill &&
  pg_restore -U "$POSTGRES_USER" -d restore_drill --no-owner -j 4 /tmp/restore.dump'
docker exec "$pg" sh -c 'psql -U "$POSTGRES_USER" -d restore_drill -c "\dt+"'      # tables and sizes
docker exec "$pg" sh -c 'dropdb -U "$POSTGRES_USER" restore_drill; rm /tmp/restore.dump'
```

**Real restore** (replaces the live database): as above up to `docker exec ... cat > /tmp/restore.dump`, then

```bash
ar1 stop caddy api
docker exec "$pg" sh -c 'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB" &&
  pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner -j 4 /tmp/restore.dump && rm /tmp/restore.dump'
ar1 exec -T redis redis-cli FLUSHALL    # Redis holds leaderboards only; the API rebuilds them from PostgreSQL at startup
ar1 start api caddy
```

Uploads: `docker run --rm -i -v after-round-1_uploads:/u --entrypoint tar caddy:2-alpine -xzf - -C /u < /data/backups/uploads/<file>.tar.gz`.

**Lost or broken instance** (the data volume is fine): launch a new instance as in step 2 but **without** the extra volume, in the
**same Availability Zone**. Detach the data volume from the old instance (stop it first) and attach it to the new one (EC2 →
Volumes → Actions → Attach), then over SSH run `sudo bash bootstrap.sh --deploy-key "..."` (copy the file with `scp`): it mounts
the existing volume without formatting it and starts the last release. Move the Elastic IP to the new instance, and re-run
`scripts/setup-github-ec2.sh --host <elastic-ip>` to pin the new host key. **Lost volume**: create a volume from the latest
snapshot (EC2 → Snapshots → Create volume, same AZ) and attach that instead.

### OS updates

Security updates install automatically (unattended-upgrades; dnf-automatic on Amazon Linux). The server never reboots by itself,
because a reboot ends live matches: when `ls /var/run/reboot-required` shows one is needed, reboot at a quiet time
(`sudo reboot`; the stack starts by itself).

## Limits

* **Deploys and reboots end live matches.** Matches, rooms and presence live in the API process; a deploy restarts it (coins and
  points already earned are kept). Deploy at quiet times.
* **One node.** If the instance fails, the game is down until EC2 recovers it (minutes, with the recover alarm) or you replace it.
  Backups are at best a few hours old in the worst case (nightly dumps and snapshots, plus the dump before each deploy).
* **Scaling beyond one node** needs app work (match affinity, shared caches) and is described in [`scaling.md`](scaling.md);
  the first step is moving PostgreSQL and Redis to RDS and ElastiCache, which only changes `DATABASE_URL`/`REDIS_URL`
  (`ConnectionStrings__Postgres` / `REDIS_URL` in `.env.local`).

## Costs (estimates)

On-demand prices, USD per month (730 h). **Estimates** from public price lists; check the [AWS Pricing Calculator](https://calculator.aws/).

| Item | eu-west-1 (Ireland) | af-south-1 (Cape Town) |
| --- | --- | --- |
| EC2 `c7i.2xlarge`, ~$0.40/h vs ~$0.48/h | ~$290 | ~$350 |
| EBS gp3: 30 GB root + 100 GB data | ~$11 | ~$14 |
| EBS snapshots (incremental, ~30–60 GB stored) | ~$2–3 | ~$2–4 |
| Elastic IP (public IPv4, $0.005/h) | ~$4 | ~$4 |
| CloudWatch basic monitoring and up to 10 alarms | free | free |
| **Fixed total** | **~$310** | **~$370** |
| Data transfer out, per TB | ~$90 ($0.09/GB) | ~$154 ($0.154/GB) |

**Data transfer is the variable that matters.** The load test measured ~5–6 MB/s of lobby pushes at 10,000 concurrent players:
about 14 TB/month if 10k were online around the clock, or ~3.5 TB with an average of 2,500 online (~$315 in Ireland, ~$540 in Cape
Town). Halve the lobby part with `Presence__BroadcastIntervalMs=2000`. GHCR is free for this use; S3 backups cost cents. A 1-year
Compute Savings Plan takes ~25–30% off the instance.

## Troubleshooting

* **"EC2_HOST is not set"**: run `scripts/setup-github-ec2.sh --host <elastic-ip>`.
* **SSH fails in the workflow** (`Permission denied (publickey)`): the deploy key's public half is not in
  `/home/deploy/.ssh/authorized_keys`. **`Host key verification failed`**: the server was replaced or reinstalled; re-run the setup
  script to pin the new key (compare the fingerprints first).
* **The server is not bootstrapped**: `sudo tail -50 /var/log/after-round-1-bootstrap.log` (also `/var/log/cloud-init-output.log`).
  "no separate data volume found" means the extra EBS volume was not attached; attach it and run bootstrap again.
* **`POSTGRES_PASSWORD does not match the running database`**: the secret changed after the first deploy. Put the original value
  back (it is in `/opt/after-round-1/.env` on the server: `sudo grep POSTGRES_PASSWORD /opt/after-round-1/.env`) and redeploy.
* **Pulling the image fails** (`denied`/`unauthorized`): the GHCR package must allow this repository (GitHub → your profile →
  Packages → after-round-1-api → Package settings → Manage Actions access → the repository with Read).
* **HTTPS does not work**: DNS must point at the Elastic IP; then `ar1 restart caddy` and `ar1 logs caddy`.
