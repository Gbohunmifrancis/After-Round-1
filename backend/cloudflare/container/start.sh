#!/bin/bash
# Entry point of the API container on Cloudflare (backend/cloudflare/README.md).
#
#  1. Start PostgreSQL 16 on 127.0.0.1 and restore the last backup from R2 (through the Worker: requests to $BACKUP_URL are
#     handled by the Worker's outbound handler, which reads and writes the R2 bucket). No backup yet = a new, empty database.
#     Any other answer stops the container: starting empty would later overwrite the real backup.
#  2. Start Redis (a cache only: leaderboards rebuild from PostgreSQL when it is empty).
#  3. Run the API as the non-root "app" user; EF Core migrations run at its startup.
#  4. Save a backup every BACKUP_INTERVAL_SECONDS, and once more on shutdown (SIGTERM) after the API has stopped.
# stop.test.mjs checks the last point against the real image.
set -uo pipefail

PGBIN=/usr/lib/postgresql/16/bin
PGDATA=/var/lib/postgresql/data
DB_NAME=afterround1
BACKUP_URL=${BACKUP_URL:-http://r2-backup.internal}
BACKUP_INTERVAL_SECONDS=${BACKUP_INTERVAL_SECONDS:-120}
UPLOADS=/app/data/uploads
WORK=/var/tmp/ar1
# Each container start is a new instance: the Worker only accepts backups from the instance that restored last, so an old
# instance still shutting down after a deploy can never overwrite what the new one is writing.
INSTANCE_ID=$(cat /proc/sys/kernel/random/uuid)

log() { echo "[start] $(date -u +%FT%TZ) $*"; }
pg() { runuser -u postgres -- "$@"; }

mkdir -p "$PGDATA" /run/postgresql /var/log/postgresql "$WORK" "$UPLOADS"
chown postgres:postgres "$PGDATA" /run/postgresql /var/log/postgresql
chown -R app:app /app/data
chown postgres:postgres "$WORK" && chmod 700 "$WORK" # pg_dump and pg_restore run as postgres

# ---- PostgreSQL ---------------------------------------------------------------------------------------------------------
if [ ! -s "$PGDATA/PG_VERSION" ]; then
  pg "$PGBIN/initdb" -D "$PGDATA" --auth=trust --username=postgres --encoding=UTF8 --locale=C.UTF-8 >/dev/null || exit 1
fi
# Sized for the standard-1 instance (4 GiB shared with the API and Redis). Durability comes from the R2 backups, so the
# write-ahead log is not fsynced on every commit.
start_postgres() {
  pg "$PGBIN/pg_ctl" -D "$PGDATA" -w -t 120 -l /var/log/postgresql/server.log start -o "\
    -c listen_addresses=127.0.0.1 -c port=5432 -c max_connections=120 \
    -c shared_buffers=512MB -c effective_cache_size=1536MB -c work_mem=8MB -c maintenance_work_mem=128MB \
    -c synchronous_commit=off -c wal_compression=on -c max_wal_size=1GB -c jit=off \
    -c idle_in_transaction_session_timeout=5min -c log_min_duration_statement=1000"
}
start_postgres || { cat /var/log/postgresql/server.log; exit 1; }
pg psql -q -h 127.0.0.1 -U postgres -tc "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'" | grep -q 1 \
  || pg createdb -h 127.0.0.1 -U postgres "$DB_NAME" || exit 1

# ---- Restore -------------------------------------------------------------------------------------------------------------
fetch() { # fetch <name> <file>: prints the HTTP status
  curl -sS -o "$2" -w '%{http_code}' --connect-timeout 10 --max-time 900 --retry 5 --retry-delay 3 \
    "$BACKUP_URL/$1?instance=$INSTANCE_ID" || true # curl prints 000 itself when it cannot connect
}

status=$(fetch db "$WORK/restore.dump")
case "$status" in
  200)
    log "restoring the database from R2 ($(stat -c %s "$WORK/restore.dump") bytes)"
    pg pg_restore -h 127.0.0.1 -U postgres -d "$DB_NAME" --no-owner --no-acl --exit-on-error "$WORK/restore.dump" \
      || { log "restore FAILED; refusing to start with an incomplete database"; exit 1; }
    ;;
  404) log "no backup in R2 yet: starting with a new database" ;;
  *) log "the backup store answered $status; refusing to start (an empty database would overwrite the backup)"; exit 1 ;;
esac
rm -f "$WORK/restore.dump"

status=$(fetch uploads "$WORK/uploads.tar.gz")
case "$status" in
  200) tar -xzf "$WORK/uploads.tar.gz" -C "$UPLOADS" && chown -R app:app "$UPLOADS" || { log "uploads restore FAILED"; exit 1; } ;;
  404) ;;
  *) log "the backup store answered $status for uploads; refusing to start"; exit 1 ;;
esac
rm -f "$WORK/uploads.tar.gz"

# ---- Backups -------------------------------------------------------------------------------------------------------------
upload() { # upload <name> <file>
  local code
  code=$(curl -sS -o /dev/null -w '%{http_code}' --connect-timeout 10 --max-time 900 --retry 3 --retry-delay 3 \
    -X PUT -H 'Content-Type: application/octet-stream' --data-binary "@$2" "$BACKUP_URL/$1?instance=$INSTANCE_ID") || true
  [ "$code" = "200" ] || { log "backup of $1 answered $code"; return 1; }
}

# One at a time (the brackets make it a process of its own that holds the lock): a stop in the middle of a regular save lets that
# one finish first, so the newest copy is the one stored last.
backup() (
  exec 9>"$WORK/backup.lock"
  flock -w 120 9 || log "the save before this one hangs; going on without it"
  started=$SECONDS
  pg pg_dump -h 127.0.0.1 -U postgres -d "$DB_NAME" -Fc -Z 6 -f "$WORK/backup.dump.tmp" 2>&1 || { log "pg_dump FAILED"; return 1; }
  mv "$WORK/backup.dump.tmp" "$WORK/backup.dump"
  upload db "$WORK/backup.dump" || return 1
  tar -czf "$WORK/uploads.tar.gz" -C "$UPLOADS" . && upload uploads "$WORK/uploads.tar.gz"
  log "backup saved ($(stat -c %s "$WORK/backup.dump") bytes, $((SECONDS - started)) s)"
)

backup_loop() {
  while true; do
    sleep "$BACKUP_INTERVAL_SECONDS"
    backup
  done
}

# ---- Redis ---------------------------------------------------------------------------------------------------------------
redis-server --bind 127.0.0.1 --port 6379 --save "" --appendonly no --daemonize yes --logfile /var/log/redis.log \
  --maxmemory 384mb --maxmemory-policy volatile-lru || exit 1

# ---- API -----------------------------------------------------------------------------------------------------------------
export ConnectionStrings__Postgres="Host=127.0.0.1;Port=5432;Database=$DB_NAME;Username=postgres;Maximum Pool Size=100;Timeout=15;Command Timeout=30;Keepalive=30"
export REDIS_URL="redis://127.0.0.1:6379"
export ASPNETCORE_HTTP_PORTS=8080
unset ConnectionStrings__Redis DATABASE_URL

# setpriv becomes the API, so API_PID is the API itself. runuser stays in between as its parent, and on a stop signal it gives the
# API two seconds, or none at all if the signal comes twice.
setpriv --reuid=app --regid=app --init-groups dotnet /app/AfterRound1.Api.dll &
API_PID=$!
log "API started (pid $API_PID, instance $INSTANCE_ID)"

backup_loop &
LOOP_PID=$!

# Cloudflare sends the stop signal to every process in the container, not only to this script, and PostgreSQL then closes at once.
# But the API still writes while it stops, and the last save has to read: so PostgreSQL is started again if it is gone or going.
keep_postgres() {
  pg psql -h 127.0.0.1 -U postgres -d "$DB_NAME" -qtAc "SELECT 1" >/dev/null 2>&1 && return 0
  pg "$PGBIN/pg_ctl" -D "$PGDATA" -m fast -w -t 60 stop >/dev/null 2>&1 # still closing: wait until it has
  log "PostgreSQL got the stop signal too: starting it again for the last save"
  start_postgres
}

last_save() {
  for _ in 1 2 3 4 5; do
    keep_postgres && backup && return 0
    sleep 1
  done
  log "FINAL BACKUP FAILED"
}

shutdown() {
  trap '' TERM INT # nothing cuts the last save short
  log "stopping"
  kill "$LOOP_PID" 2>/dev/null
  sleep 0.3 # PostgreSQL got the signal at the same moment as this script: let it act on it
  keep_postgres
  kill -TERM "$API_PID" 2>/dev/null
  wait "$API_PID" 2>/dev/null
  API_EXIT=$?
  last_save
  pg "$PGBIN/pg_ctl" -D "$PGDATA" -m fast stop >/dev/null
  redis-cli -h 127.0.0.1 shutdown nosave >/dev/null 2>&1
  exit "${1:-$API_EXIT}"
}
trap 'shutdown 0' TERM INT

# The API exiting on its own (a crash) also saves a final backup, then the container exits so Cloudflare restarts it.
wait "$API_PID"
API_EXIT=$?
trap '' TERM INT
log "API exited with $API_EXIT"
kill "$LOOP_PID" 2>/dev/null
last_save
pg "$PGBIN/pg_ctl" -D "$PGDATA" -m fast stop >/dev/null
exit "$API_EXIT"
