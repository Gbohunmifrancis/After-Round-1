#!/usr/bin/env bash
# After Round 1: nightly backup of the stack's PostgreSQL database (and admin uploads) to S3 (docs/deploy-aws.md, "Backups").
# Run as root by after-round-1-backup.timer (02:30 UTC; deploy.sh installs it), or by hand:
#
#   backup.sh                      pg_dump (custom format) | gzip -> s3://<bucket>/backups/postgres/YYYY/MM/DD/<db>-<time>.dump.gz,
#                                  then sync the uploads volume to s3://<bucket>/backups/uploads/ and publish the
#                                  AfterRound1/BackupSucceeded metric (an alarm fires when a day passes without one)
#   backup.sh --to-dir <dir>       write the dump to a local directory instead (before risky maintenance)
#   backup.sh --tag <word>         add a tag to the file name (deploy.sh takes a "pre-<commit>" backup before every deploy)
#
# Uses the instance role (host AWS CLI); the dump runs inside the postgres container, so pg_dump always matches the server.
# Retention is an S3 lifecycle rule (Terraform: backup_retention_days). Restore: docs/deploy-aws.md, "Restore drill".
set -Eeuo pipefail

export HOME="${HOME:-/root}"
export PATH="/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin"
umask 077

ROOT="${AR1_ROOT:-/opt/after-round-1}"
PROJECT="${AR1_PROJECT:-after-round-1}"
DEPLOY="$ROOT/stack/deploy/ec2/deploy.sh"
TO_DIR=""
TAG=""

log() { printf '%s [backup] %s\n' "$(date -u +%FT%TZ)" "$*"; }
die() {
  log "ERROR: $*"
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --to-dir)
      TO_DIR="$2"
      shift 2
      ;;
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

REGION="" BUCKET="" ENVIRONMENT="production"
if [ -f "$ROOT/deploy.conf" ]; then
  # shellcheck disable=SC1091
  . "$ROOT/deploy.conf"
fi
export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"
[ -x "$DEPLOY" ] || die "nothing deployed yet ($DEPLOY missing)"

pg_id="$("$DEPLOY" --compose ps -q postgres)"
[ -n "$pg_id" ] || die "the postgres container is not running"
db="$(docker exec "$pg_id" sh -c 'printf %s "$POSTGRES_DB"')"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
name="${db}-${stamp}${TAG:+-$TAG}.dump.gz"

# Custom format (pg_restore can restore it selectively and in parallel), compressed by gzip on the host.
dump() {
  docker exec "$pg_id" sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --compress=0' | gzip -6
}

if [ -n "$TO_DIR" ]; then
  mkdir -p "$TO_DIR"
  log "dumping $db to $TO_DIR/$name"
  dump > "$TO_DIR/$name.partial"
  mv "$TO_DIR/$name.partial" "$TO_DIR/$name"
  log "done: $(du -h "$TO_DIR/$name" | cut -f1)"
  exit 0
fi

if [ -z "$BUCKET" ] || [ -z "$REGION" ]; then
  die "no bucket/region in $ROOT/deploy.conf"
fi
key="backups/postgres/$(date -u +%Y/%m/%d)/$name"
log "dumping $db to s3://$BUCKET/$key"
dump | aws s3 cp - "s3://$BUCKET/$key" --only-show-errors
size="$(aws s3api head-object --bucket "$BUCKET" --key "$key" --query ContentLength --output text)"
[ "${size:-0}" -gt 1024 ] || die "the uploaded dump is only ${size:-0} bytes"
log "dump uploaded ($size bytes)"

uploads="$(docker volume inspect "${PROJECT}_uploads" --format '{{.Mountpoint}}' 2> /dev/null || true)"
if [ -n "$uploads" ] && [ -d "$uploads" ]; then
  log "syncing uploads to s3://$BUCKET/backups/uploads/"
  aws s3 sync "$uploads" "s3://$BUCKET/backups/uploads/" --only-show-errors
fi

aws cloudwatch put-metric-data --namespace AfterRound1 --metric-name BackupSucceeded \
  --dimensions "Environment=$ENVIRONMENT" --value 1 --unit Count
log "backup complete"
