# Deploying the backend to AWS (EC2)

The web app stays on **Vercel**. The backend (API, PostgreSQL, Redis and the Caddy HTTPS proxy) runs as one Docker Compose stack on
**one strong EC2 instance**, deployed by GitHub Actions without SSH and without stored AWS keys.

```
                       ┌──────────────────────────── EC2 c7i.2xlarge (8 vCPU / 16 GiB), Elastic IP ───────────────────────────┐
 players ──HTTPS/WSS──►│ Caddy :80/:443 ──► API (.NET, SignalR) ──► PostgreSQL 17 + Redis 7  (internal Docker network only) │
 (Vercel web app)      │                                                                                                     │
                       │ /data = separate encrypted EBS volume: Docker data-root (database, Redis, uploads, certificates)    │
                       └──────────────────────────────────────────────────────────────────────────────────────────────────────┘
 GitHub Actions ──OIDC──► IAM role ──► ECR (image) · S3 (release bundle) · SSM Parameter Store (secrets) · SSM Run Command (deploy)
 Nightly: pg_dump ──► S3 (30 days) · Daily: EBS snapshot of /data (14 kept) · CloudWatch metrics, logs and alarms ──► email
```

**Why one big instance and not a cluster.** The API keeps live matches, rooms, presence and some caches in its own process, so
two API instances would not see each other's matches. For a first target of ~10k concurrent players we scale **up**: one
instance sized by the capacity load test (the default `c7i.2xlarge` is a starting point; `c7i.4xlarge` and `c7i.8xlarge` are a
Terraform variable away). Resilience comes from the separate data volume, automatic instance recovery, nightly logical backups,
daily snapshots, and a deploy that rolls itself back. "Scaling beyond one node" at the end describes the path out.

Everything lives in the repository:

| Path | What |
| --- | --- |
| `infra/aws/` | Terraform: network, instance, data volume, ECR, S3, snapshots, IAM (instance role, GitHub OIDC deploy role), alarms, optional DNS |
| `docker-compose.yml` + `docker-compose.prod.yml` | The stack, and its production settings (image from ECR, limits, PostgreSQL/Redis tuning, health checks, logs) |
| `deploy/ec2/deploy.sh` | Runs on the instance for every deploy (through SSM): settings from Parameter Store, pull, start, health check, rollback |
| `deploy/ec2/backup.sh` + `deploy/ec2/systemd/` | Nightly PostgreSQL dump and uploads sync to S3 |
| `.github/workflows/deploy-aws.yml` | Test, build, push, deploy, verify |
| `scripts/setup-github-aws.sh` | One-time GitHub setup: environment, variables, secrets |

## 1. Prerequisites

* An **AWS account** and an admin login for the AWS CLI on your machine (`aws configure` or `aws sso login`; check with
  `aws sts get-caller-identity`).
* A **domain** for the API, e.g. `api.afterround1.com` (any DNS provider; Route 53 optional).
* On your machine: **Terraform** ≥ 1.6, the **AWS CLI** v2 with the
  [Session Manager plugin](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html),
  the **GitHub CLI** (`gh auth login` as an admin of the repository) and **jq**.
* **Region.** The default is `eu-west-1` (Ireland). `af-south-1` (Cape Town) is the AWS region closest to Nigeria, which
  matters for a real-time game, but measure before choosing: some Nigerian networks still route traffic to South Africa via
  Europe, so check the round trip from your players' networks to both regions (e.g. cloudping.info) first. Cape Town is an
  *opt-in* region (enable it under AWS console → Account → AWS Regions), costs roughly 20% more (see Costs), and you should
  check that `c7i` instances are offered there for your account (otherwise use `c6i.2xlarge`, the same size). Changing the
  region later means a new stack and a database move, so decide before the first deploy.

## 2. Create the infrastructure (Terraform)

```bash
cd infra/aws
cp terraform.tfvars.example terraform.tfvars   # gitignored: set region, api_domain, alarm_email, instance_type
terraform init
terraform plan
terraform apply
```

* **State.** By default it is a local `terraform.tfstate` in `infra/aws` (gitignored). It is the only record of what was
  created: keep it safe (a password manager or private storage), or, better, use the S3 backend: `cp backend.tf.example
  backend.tf`, create the state bucket as the file explains, then `terraform init -migrate-state`.
* **Already have the GitHub OIDC provider** in this account (another project deploys with GitHub Actions)? Set
  `create_github_oidc_provider = false`.
* `terraform test` checks the configuration offline with a mocked AWS provider (no credentials needed).
* `alarm_email`: AWS sends a confirmation email; click it or no alarm reaches you.
* The outputs (`terraform output`) are what the next steps need: `public_ip`, `instance_id`, `github_role_arn`,
  `ecr_repository_url`, `deploy_bucket`, `region`.

The instance boots, installs Docker, the compose plugin, the CloudWatch agent, the kernel and file-descriptor tuning for 10k+
connections, mounts the data volume at `/data`, and waits for its first deploy (it takes 2–3 minutes; the log is
`/var/log/after-round-1-bootstrap.log`).

What protects your data:

* **Data volume** (`/data`, gp3, encrypted): Docker's data-root, so the PostgreSQL, Redis, uploads and Caddy certificate volumes.
  It is not deleted with the instance and Terraform refuses to destroy it (`prevent_destroy`). Replacing the instance
  (`terraform apply -replace=aws_instance.api`, after turning off termination protection with `termination_protection =
  false`) re-attaches it and the stack comes back with its data.
* **Daily EBS snapshots** of `/data` at 03:30 UTC, 14 kept (`snapshot_retain_count`).
* **Nightly `pg_dump`** to S3 at 02:30 UTC, 30 days kept (`backup_retention_days`); uploads are synced to S3 too.
* **Automatic recovery**: a failed system status check moves the instance to healthy hardware (same id, IP and volumes); a failed
  instance status check reboots it.

## 3. DNS

Create an **A record** for your API domain pointing at the Elastic IP (`terraform output public_ip`). With a Route 53 hosted
zone, set `route53_zone_id` (and `api_domain`) in `terraform.tfvars` and Terraform creates it. Do this **before the first
deploy**: Caddy requests the Let's Encrypt certificate as soon as it starts, and repeated failures are rate-limited.

## 4. Configure GitHub (once)

```bash
scripts/setup-github-aws.sh --dry-run     # shows what it would do
scripts/setup-github-aws.sh               # does it
```

It reads `terraform output -json`, creates the **`production` GitHub Environment** (deployments allowed from `main` only), and
sets everything the workflow needs. Run it again any time: it keeps existing secrets unless you type a new value.

**Variables** (production environment):

| Variable | Value comes from |
| --- | --- |
| `AWS_REGION` | `terraform output region` |
| `AWS_ROLE_ARN` | `terraform output github_role_arn` (the role GitHub assumes through OIDC) |
| `EC2_INSTANCE_ID` | `terraform output instance_id` |
| `ECR_REPOSITORY` | `terraform output ecr_repository_url` |
| `DEPLOY_BUCKET` | `terraform output deploy_bucket` |
| `API_DOMAIN` | `--api-domain`, Terraform's `api_domain`, or a prompt (e.g. `api.afterround1.com`) |
| `WEB_ORIGIN` | `--web-origin` or a prompt: your Vercel URL, e.g. `https://after-round-1.vercel.app` (CORS and the payment return pages) |
| `WEB_ORIGIN_2` | optional second origin, e.g. a custom domain in front of Vercel |

**Secrets** (production environment; never printed):

| Secret | Value comes from |
| --- | --- |
| `AUTH_SECRET` | generated by the script (64 random letters/digits) if not set; `--rotate-auth-secret` replaces it (everyone signs in again) |
| `POSTGRES_PASSWORD` | generated by the script (40 random letters/digits) **only if not set**. Never change it after the first deploy: PostgreSQL keeps the password it was created with (the deploy refuses a mismatch instead of breaking the login) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | prompted (hidden input): the bootstrap admin account |
| `ADMIN_EMAILS` | prompted, optional: comma-separated emails promoted to admin when they sign up |
| `BACHS_API_KEY`, `BACHS_WEBHOOK_SECRET` | prompted, optional: Bachs.io key and the webhook endpoint's signing secret (without a key the API uses the fake payment client) |
| `BACHS_WEBHOOK_SECRET_PREVIOUS` | prompted, optional: only during a webhook secret rotation |

Prefer the GitHub UI? Create the same names under Settings → Environments → production. Values must not contain a single quote
or a newline, and `POSTGRES_PASSWORD` must be letters and digits only. Optionally add **required reviewers** to the
environment so every production deploy waits for an approval.

## 5. First deploy

Push to `main` (any change under `backend/`, `deploy/`, the compose files or the workflow), or run it by hand:

```bash
gh workflow run deploy-aws.yml --ref main && gh run watch
```

What `.github/workflows/deploy-aws.yml` does:

1. **Tests**: the backend test suite against PostgreSQL and Redis service containers (same as CI).
2. **Assumes the AWS role** through GitHub OIDC (only this repository's `production` environment / `main` can).
3. **Builds and pushes** the API image to ECR tagged with the commit SHA (tags are immutable; a re-run reuses the image), then
   **smoke-tests** it against throwaway PostgreSQL and Redis on the runner (it must start, report database and redis ok, and
   never print a secret).
4. **Uploads the release bundle** (compose files, Caddyfile, deploy scripts) to `s3://<bucket>/releases/<sha>/`.
5. **Syncs the secrets and settings** into SSM Parameter Store under `/after-round-1/production/env/` (SecureString for secrets;
   empty ones are skipped).
6. **Deploys** with SSM Run Command: the instance downloads `deploy.sh` for that commit and runs it. It writes
   `/opt/after-round-1/.env` (root, 0600) from Parameter Store, logs in to ECR with the instance role, pulls the new API image,
   dumps the database to S3 (`pre-<commit>`, so a release whose migrations go wrong can be undone), `docker compose up -d`,
   and waits until the API is healthy (database and redis ok, seen through Caddy). If it is not, it
   **rolls back** to the previous release automatically and the workflow fails. The output is printed in the job (and kept in
   CloudWatch Logs, `/after-round-1/production/deploy`).
7. **Checks** `https://<API_DOMAIN>/health` from the internet and writes a job summary.

Deploys run one at a time (concurrency group). A deploy restarts the API process, which ends matches in progress (they live in
memory; earned coins and points are kept): deploy at quiet times.

## 6. Point the web app at the API (Vercel)

In the Vercel project: **Settings → Environment Variables → `NEXT_PUBLIC_API_URL` = `https://<API_DOMAIN>`** (Production), then
redeploy the web app (the value is compiled into the browser bundle). `WEB_ORIGIN` (and `WEB_ORIGIN_2`) must be the exact origin
the browser shows, or CORS blocks the calls.

## 7. Register the Bachs webhook

In the Bachs developer portal, set the webhook endpoint to **`https://<API_DOMAIN>/api/v1/webhooks/bachs`** and copy its signing
secret into the `BACHS_WEBHOOK_SECRET` secret (re-run the setup script, then redeploy). Events, key scopes and the go-live
checklist: [`bachs-integration-notes.md`](bachs-integration-notes.md).

## Operating it

### Shell access (no SSH)

```bash
aws ssm start-session --region <region> --target <instance_id>     # terraform output session_manager_command
sudo -i
ar1 ps                     # docker compose on the live stack
ar1 logs -f --tail 200 api
ar1 exec postgres psql -U afterround1 afterround1
/opt/after-round-1/stack/deploy/ec2/deploy.sh --status
```

Port 22 is closed and sessions are recorded in AWS CloudTrail. PostgreSQL and Redis publish no ports, even on the instance: use
`psql` and `redis-cli` inside their containers as above.

### Changing settings

Secrets and the variables above: change them in GitHub and redeploy (Actions → Deploy API (AWS) → Run workflow).

Anything else, including **any app setting** (`Auth__AccessTokenMinutes`, `Bachs__PaymentMethodTypes`, ...) and the sizing
values below: add or edit a parameter under `/after-round-1/production/env/` and restart:

```bash
aws ssm put-parameter --name /after-round-1/production/env/DB_POOL_MAX --type String --value 150 --overwrite
# then on the instance (or redeploy from GitHub):
/opt/after-round-1/stack/deploy/ec2/deploy.sh --restart
```

Every parameter under that path ends up in `/opt/after-round-1/.env`, is used by the compose files, and is passed to the API
container as an environment variable. To remove one, `aws ssm delete-parameter --name ...` and restart (the workflow never
deletes parameters; an empty GitHub secret is skipped, not cleared).

### Sizing for the instance

`docker-compose.prod.yml` is sized for `c7i.2xlarge` (16 GiB). When the load test settles the instance type, set these
parameters (as above) to match. Keep `PG_MAX_CONNECTIONS ≥ DB_POOL_MAX + 20`.

| Parameter | c7i.2xlarge (16 GiB, default) | c7i.4xlarge (32 GiB) | c7i.8xlarge (64 GiB) |
| --- | --- | --- | --- |
| `PG_SHARED_BUFFERS` | 2GB | 7GB | 15GB |
| `PG_EFFECTIVE_CACHE_SIZE` | 6GB | 18GB | 40GB |
| `PG_MEM_LIMIT` / `PG_MEM_RESERVATION` | 6g / 4g | 12g / 8g | 24g / 18g |
| `PG_WORK_MEM` | 8MB | 32MB | 32MB |
| `REDIS_MAXMEMORY` / `REDIS_MEM_LIMIT` | 1536mb / 3g | 3gb / 5g | 6gb / 9g |
| `API_MEM_LIMIT` / `API_MEM_RESERVATION` | 5g / 2g | 10g / 4g | 20g / 8g |
| `DB_POOL_MAX` / `PG_MAX_CONNECTIONS` | 100 / 200 | 150 / 250 | 200 / 300 |
| `API_MIN_THREADS` | 256 | 512 | 1024 |

These defaults come from the load test (`docs/scaling.md`): one c7i.2xlarge held 5,000 players at about 1 core in testing and is sized for 10,000 with about 2x headroom. Never set `API_MIN_THREADS` below 256: database calls are synchronous, and a small thread pool freezes the API for ~30 s under bursts. Other knobs: `PG_MAX_WAL_SIZE`, `PG_CHECKPOINT_TIMEOUT`, `PG_LOG_MIN_DURATION`,
`REDIS_MAXMEMORY_POLICY` (`volatile-lru` by default: only keys with a TTL are ever evicted, so leaderboards never are),
`API_LOG_LEVEL`, `CADDY_MEM_LIMIT`.

Changing the instance type: set `instance_type` in `terraform.tfvars` and `terraform apply` (the instance is stopped and started
with the new type: a few minutes of downtime; data, IP and id stay).

### Logs, metrics and alarms

* **Logs** (CloudWatch Logs, 30 days): `/after-round-1/production/containers` (all containers; each line carries its compose
  service), `/after-round-1/production/host` (bootstrap, deploys, backups), `/after-round-1/production/deploy` (SSM deploy
  output). Logs Insights, API errors of the last hour:

  ```
  fields @timestamp, log
  | filter @message like /"com.docker.compose.service":"api"/ and log like /fail|error|exception/
  | sort @timestamp desc | limit 100
  ```

  On the instance, `ar1 logs api` shows the same (rotated at 5 × 50 MB per container).
* **Metrics**: EC2 metrics every minute (detailed monitoring), and from the CloudWatch agent (namespace `CWAgent`): memory,
  disk (`/` and `/data`), swap, established TCP connections (`netstat_tcp_established`, a direct read of connected players).
* **Alarms** (email through SNS): CPU > 80% for 10 min, memory > 85%, disk > 80% on `/` or `/data`, status checks (which also
  recover or reboot the instance), impaired EBS, and **no successful backup in 24 h** (this one is in alarm until the first
  nightly backup has run; that is expected). Add a free external uptime check on `https://<API_DOMAIN>/health` (e.g. UptimeRobot)
  for an outside view.

Disk filling up: grow the data volume (`data_volume_size_gb`, `terraform apply`, then on the instance `xfs_growfs /data`; no
downtime).

### Rollback

* **Automatic**: a deploy whose API does not become healthy is rolled back to the previous release by `deploy.sh`.
* **To an earlier commit**: Actions → Deploy API (AWS) → Run workflow → `redeploy_sha` = the full commit SHA (its image must
  still be in ECR, which keeps the last 20). This skips tests and build.
* **On the instance**, to the release before the current one: `/opt/after-round-1/stack/deploy/ec2/deploy.sh --rollback`.

Database migrations run at API startup. Rolling back code does not roll back a migration; if a release changed the schema in a
way the previous code cannot read, restore the `pre-<commit>` dump that every deploy takes first (below), or fix forward.

### Backups and the restore drill

Nightly at 02:30 UTC `backup.sh` streams `pg_dump` (custom format) through gzip to
`s3://<bucket>/backups/postgres/YYYY/MM/DD/afterround1-<time>.dump.gz` and syncs the uploads volume to
`s3://<bucket>/backups/uploads/`. Run one by hand before risky work: `/opt/after-round-1/stack/deploy/ec2/backup.sh` (or
`--to-dir /data/backups` for a local copy). Logs: `/var/log/after-round-1-backup.log`.

**Restore drill** (do it once now, then every few months): restore the latest dump into a scratch database next to the real one.

```bash
sudo -i
. /opt/after-round-1/deploy.conf
latest="$(aws s3 ls "s3://$BUCKET/backups/postgres/" --recursive | sort | tail -1 | awk '{print $4}')"
aws s3 cp "s3://$BUCKET/$latest" /data/restore.dump.gz && gunzip -f /data/restore.dump.gz
pg="$(ar1 ps -q postgres)"
docker cp /data/restore.dump "$pg":/tmp/restore.dump
docker exec "$pg" sh -c 'createdb -U "$POSTGRES_USER" restore_drill &&
  pg_restore -U "$POSTGRES_USER" -d restore_drill --no-owner -j 4 /tmp/restore.dump'
docker exec "$pg" sh -c 'psql -U "$POSTGRES_USER" -d restore_drill -c "\dt+"'     # tables and sizes
docker exec "$pg" sh -c 'dropdb -U "$POSTGRES_USER" restore_drill; rm /tmp/restore.dump'; rm /data/restore.dump
```

**Real restore** (replaces the live database): as above up to `docker cp`, then

```bash
ar1 stop caddy api
docker exec "$pg" sh -c 'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB" &&
  pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner -j 4 /tmp/restore.dump'
ar1 exec redis redis-cli FLUSHALL   # Redis holds leaderboards only; the API rebuilds them from PostgreSQL at startup
ar1 start api caddy
```

Uploads: `aws s3 sync s3://$BUCKET/backups/uploads/ "$(docker volume inspect after-round-1_uploads -f '{{.Mountpoint}}')"`.

**Whole-volume restore** (the data volume itself is lost or corrupted): create a volume from the latest snapshot (EC2 → Snapshots,
same AZ), stop the instance, detach the broken data volume, attach the restored one as `/dev/sdf`, start. It mounts at `/data`
by filesystem UUID (unchanged in a snapshot) and the stack starts as it was at snapshot time. Then tell Terraform:
`terraform state rm aws_volume_attachment.data aws_ebs_volume.data`, `terraform import aws_ebs_volume.data <new-vol-id>`,
`terraform import aws_volume_attachment.data /dev/sdf:<new-vol-id>:<instance-id>`.

### OS updates

Amazon Linux 2023 does not update itself. Monthly (or when AWS announces a security fix): either open a session and run
`dnf -y upgrade --releasever=latest && reboot` (the stack restarts by itself after the reboot), or replace the instance with
the newest AMI (turn off `termination_protection`, `terraform apply -replace=aws_instance.api`, turn it back on): the new
instance re-attaches the data volume and brings the last release back up. Both cause a few minutes of downtime; do them at
quiet times.

## Costs (estimates)

On-demand prices, USD per month (730 h), **estimates** from public price lists in 2025–2026: check the
[AWS Pricing Calculator](https://calculator.aws/) for your account before relying on them.

| Item | eu-west-1 (Ireland) | af-south-1 (Cape Town) |
| --- | --- | --- |
| EC2 `c7i.2xlarge` (8 vCPU / 16 GiB), ~$0.40/h vs ~$0.48/h | ~$290 | ~$350 |
| EBS gp3: 30 GB root + 100 GB data | ~$11 | ~$14 |
| EBS snapshots (incremental, ~30–60 GB stored) | ~$2–3 | ~$2–4 |
| Elastic IP (public IPv4, $0.005/h) | ~$4 | ~$4 |
| S3 (backups, releases), ECR (20 images) | ~$1–2 | ~$1–2 |
| CloudWatch (detailed monitoring, agent metrics, 8 alarms, ~10 GB logs) | ~$10 | ~$12 |
| **Fixed total** | **~$320** | **~$385** |
| Data transfer out to the internet, per TB | ~$90 (first 10 TB at $0.09/GB) | ~$154 ($0.154/GB) |

**Data transfer is the variable that matters.** Real-time traffic per connected player is small but constant: at an average of
1 KB/s per player, 1,000 players connected around the clock is ~2.6 TB/month; 10,000 at peak with ~25% average occupancy is
~6.5 TB (≈ $585 in Ireland, ≈ $1,000 in Cape Town). Measure bytes per player-minute in the load test and watch the instance's
`NetworkOut` metric. Savings: a 1-year Compute Savings Plan takes ~25–30% off the instance; the first 100 GB/month out is free.

## Scaling beyond one node

In order of effort:

1. **Bigger instance.** `instance_type = "c7i.4xlarge"` (16 vCPU / 32 GiB) or `c7i.8xlarge` (32 vCPU / 64 GiB), then the
   sizing table. Watch CPU, memory and `netstat_tcp_established` against the load test's numbers.
2. **Managed PostgreSQL and Redis** (RDS Multi-AZ, ElastiCache), which frees the instance for the API and adds failover and
   point-in-time recovery: add private subnets and security groups in `infra/aws`, create the RDS/ElastiCache resources, set
   `ConnectionStrings__Postgres` and `REDIS_URL` parameters in SSM (they already override the compose defaults), move the data
   with `pg_dump`/`pg_restore` during a short maintenance window, and drop the `postgres`/`redis` services from the production
   stack. The app needs no change.
3. **Several API instances.** This needs app work first: matches, rooms, the matchmaking queue and presence live in one
   process. Options are pinning each match/room to an instance (sticky routing by match id, the Redis SignalR backplane already
   fans events out) or moving that state to Redis. Then: an Application Load Balancer with ACM certificates instead of Caddy, an
   Auto Scaling group from a launch template, uploads on S3 (+ CloudFront) instead of a local volume, and managed databases
   (step 2).

## Troubleshooting

* **The workflow says "AWS deployment is not configured".** `AWS_ROLE_ARN` is not set on the `production` environment: run
  `scripts/setup-github-aws.sh`.
* **`Not authorized to perform sts:AssumeRoleWithWebIdentity`.** The job must run in the `production` environment from `main`
  (the role trusts only `repo:Gbohunmifrancis/After-Round-1:environment:production` and `...:ref:refs/heads/main`). A renamed
  repository or environment needs `github_repository` / `github_environment` updated in Terraform.
* **The SSM command stays Pending / "instance not found".** The instance is not registered with Systems Manager yet (first boot
  takes a few minutes) or has no outbound internet. Check Systems Manager → Fleet Manager.
* **`POSTGRES_PASSWORD in SSM does not match the running database`.** The secret changed after the first deploy. Put the original
  value back (it is in the SSM parameter's version history: `aws ssm get-parameter-history --with-decryption --name
  /after-round-1/production/env/POSTGRES_PASSWORD`) and redeploy.
* **HTTPS does not work / certificate errors.** DNS must point at the Elastic IP before Caddy starts; then `ar1 restart caddy`
  and `ar1 logs caddy`.
* **The public health check fails but the deploy step passed.** The API is healthy on the instance; check DNS, the security
  group (80/443) and Caddy's logs.
