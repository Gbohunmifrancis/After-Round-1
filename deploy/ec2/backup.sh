#!/usr/bin/env bash
# After Round 1: back up the stack's PostgreSQL database and admin uploads (docs/deploy-ec2.md, "Backups").
# Run nightly at 02:30 UTC by after-round-1-backup.timer (installed by bootstrap.sh), before every deploy by deploy.sh, or by
# hand (as the deploy user, or root):
#
#   backup.sh                  pg_dump (custom format) | gzip -> <BACKUP_DIR>/postgres/<db>-<time>.dump.gz
#                              uploads volume            -> <BACKUP_DIR>/uploads/uploads-<time>.tar.gz
#                              then delete local backups older than BACKUP_RETENTION_DAYS, and copy both to S3 if
#                              BACKUP_S3_BUCKET is set
#   backup.sh --tag <word>     add a tag to the file names (deploy.sh uses pre-<commit>)
#
# Settings (in /opt/after-round-1/.env.local, or the environment):
#   BACKUP_DIR=/data/backups      BACKUP_RETENTION_DAYS=14
#   BACKUP_S3_BUCKET=<bucket>     optional off-instance copy; needs the AWS CLI and credentials (an instance role with
#   BACKUP_S3_PREFIX=after-round-1 s3:PutObject on the bucket, or AWS_* variables). Expire old objects with an S3 lifecycle rule.
#
# The dump runs inside the postgres container, so pg_dump always matches the server. /data/backups is on the same EBS volume as
# the database: it protects against mistakes and bad migrations, not against losing the volume. For that, keep the EBS snapshot
# policy (docs/deploy-ec2.md) and, ideally, BACKUP_S3_BUCKET. Restore: docs/deploy-ec2.md, "Restore drill".
set -Eeuo pipefail

export PATH="/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin:/snap/bin"
umask 077

ROOT="${AR1_ROOT:-/opt/after-round-1}"
PROJECT="${AR1_PROJECT:-after-round-1}"
DEPLOY="$ROOT/stack/deploy/ec2/deploy.sh"
TAG=""

log() { printf '%s [backup] %s\n' "$(date -u +%FT%TZ)" "$*"; }
die() {
  log "ERROR: $*"
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --tag)
      TAG="$2"
      shift 2
      ;;
    -h | --help)
      sed -n '2,/^set -E/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) die "unknown argument $1" ;;
  esac
done

# A setting from the environment, else .env.local, else .env (KEY='value' or KEY=value).
setting() {
  local name="$1" default="$2" value="${!1:-}" file
  if [ -z "$value" ]; then
    for file in "$ROOT/.env.local" "$ROOT/.env"; do
      value="$(sed -n "s/^$name='\(.*\)'\$/\1/p; s/^$name=\([^'].*\)\$/\1/p" "$file" 2> /dev/null | tail -1)"
      [ -n "$value" ] && break
    done
  fi
  printf '%s' "${value:-$default}"
}

BACKUP_DIR="$(setting BACKUP_DIR /data/backups)"
RETENTION_DAYS="$(setting BACKUP_RETENTION_DAYS 14)"
S3_BUCKET="$(setting BACKUP_S3_BUCKET "")"
S3_PREFIX="$(setting BACKUP_S3_PREFIX after-round-1)"
[[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] || die "BACKUP_RETENTION_DAYS must be a number of days"

[ -x "$DEPLOY" ] || die "nothing deployed yet ($DEPLOY missing)"
pg_id="$("$DEPLOY" --compose ps -q postgres)"
[ -n "$pg_id" ] || die "the postgres container is not running"
db="$(docker exec "$pg_id" sh -c 'printf %s "$POSTGRES_DB"')"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
suffix="${stamp}${TAG:+-$TAG}"
if ! mkdir -p "$BACKUP_DIR/postgres" "$BACKUP_DIR/uploads" 2> /dev/null || [ ! -w "$BACKUP_DIR/postgres" ]; then
  die "cannot write to $BACKUP_DIR (bootstrap.sh creates /data/backups for the deploy user; or set BACKUP_DIR in .env.local)"
fi

dump="$BACKUP_DIR/postgres/${db}-${suffix}.dump.gz"
log "dumping $db to $dump"
# Custom format (pg_restore can restore it selectively and in parallel), compressed by gzip on the host.
docker exec "$pg_id" sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --compress=0' | gzip -6 > "$dump.partial"
gzip -t "$dump.partial"
mv "$dump.partial" "$dump"
log "database: $(du -h "$dump" | cut -f1)"

uploads=""
if docker volume inspect "${PROJECT}_uploads" > /dev/null 2>&1; then
  uploads="$BACKUP_DIR/uploads/uploads-${suffix}.tar.gz"
  # Read the volume through a throwaway container (the volume's host directory is root-only); caddy's image is already local.
  docker run --rm --network none -v "${PROJECT}_uploads:/u:ro" --entrypoint tar caddy:2-alpine -czf - -C /u . > "$uploads.partial"
  mv "$uploads.partial" "$uploads"
  log "uploads: $(du -h "$uploads" | cut -f1)"
fi

# Retention: local copies older than BACKUP_RETENTION_DAYS (the newest dump is always kept).
find "$BACKUP_DIR/postgres" "$BACKUP_DIR/uploads" -type f \( -name '*.gz' -o -name '*.partial' \) -mtime "+$RETENTION_DAYS" \
  ! -path "$dump" -print -delete | sed 's/^/  removed /' || true

if [ -n "$S3_BUCKET" ]; then
  command -v aws > /dev/null || die "BACKUP_S3_BUCKET is set but the AWS CLI is not installed"
  day="$(date -u +%Y/%m/%d)"
  log "copying to s3://$S3_BUCKET/$S3_PREFIX/"
  aws s3 cp "$dump" "s3://$S3_BUCKET/$S3_PREFIX/postgres/$day/$(basename "$dump")" --only-show-errors
  if [ -n "$uploads" ]; then
    aws s3 cp "$uploads" "s3://$S3_BUCKET/$S3_PREFIX/uploads/$day/$(basename "$uploads")" --only-show-errors
  fi
fi
log "backup complete"
