#!/usr/bin/env bash
# After Round 1: deploy the backend stack on the EC2 instance (docs/deploy-ec2.md).
#
# GitHub Actions (.github/workflows/deploy-ec2.yml) runs it over SSH as the `deploy` user after uploading the release bundle to
# /opt/after-round-1/releases/<commit>/, writing the settings to /opt/after-round-1/.env.incoming (0600) and logging the server
# in to GHCR. Idempotent: running it again for the same commit converges to the same state.
#
#   deploy.sh --sha <commit> --image ghcr.io/<owner>/after-round-1-api:<commit> [--pull-all]
#       Install the new settings (refusing a changed POSTGRES_PASSWORD), back up the database, pull the API image, start the
#       stack, wait for the API to report database and redis ok, roll back to the previous release if it does not, prune.
#       --pull-all also pulls newer PostgreSQL/Redis/Caddy images (same major versions); by default only the API image changes.
#   deploy.sh --rollback        Redeploy the previous release.
#   deploy.sh --restart         Start the current release again (after a reboot or an edit of .env.local).
#   deploy.sh --status          Current/previous release and container state.
#   deploy.sh --compose <args>  docker compose on the live stack. Installed as `ar1`: `ar1 ps`, `ar1 logs -f api`.
#
# Layout (/opt/after-round-1 -> /data/after-round-1, on the data volume):
#   .env              settings and secrets written by the deploy workflow (0600)
#   .env.local        optional server-only overrides you edit by hand (sizing, backups to S3, any app setting); wins over .env
#   releases/<sha>/   uploaded release bundles (the last 10 are kept)
#   stack/            the live copy compose runs from (a fixed path, so containers are not recreated because a path moved)
#   current, previous the deployed commit and the one before it
#   logs/             deploy.log, backup.log
set -Eeuo pipefail

export PATH="/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin"
umask 077

ROOT="${AR1_ROOT:-/opt/after-round-1}"
PROJECT="${AR1_PROJECT:-after-round-1}"
# Testing: AR1_OFFLINE=1 never pulls or deletes images (uses what is local).
OFFLINE="${AR1_OFFLINE:-0}"
STACK="$ROOT/stack"
RELEASES="$ROOT/releases"
CONF="$ROOT/deploy.conf"
ENV_FILE="$ROOT/.env"
ENV_LOCAL="$ROOT/.env.local"
ENV_INCOMING="$ROOT/.env.incoming"
LOG_FILE="$ROOT/logs/deploy.log"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-300}"
KEEP_RELEASES=10
REQUIRED_SETTINGS=(AUTH_SECRET POSTGRES_PASSWORD)
IMAGE_REPO=""

log() { printf '%s [deploy] %s\n' "$(date -u +%FT%TZ)" "$*"; }
die() {
  log "ERROR: $*"
  exit 1
}

usage() {
  sed -n '2,/^set -E/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
  exit "${1:-0}"
}

compose() {
  local env_args=(--env-file "$ENV_FILE")
  [ -f "$ENV_LOCAL" ] && env_args+=(--env-file "$ENV_LOCAL")
  [ -f "$STACK/release.env" ] && env_args+=(--env-file "$STACK/release.env")
  docker compose --project-name "$PROJECT" --project-directory "$STACK" \
    -f "$STACK/docker-compose.yml" -f "$STACK/docker-compose.prod.yml" "${env_args[@]}" "$@"
}

load_conf() {
  if [ -f "$CONF" ]; then
    IMAGE_REPO="$(sed -n 's/^IMAGE_REPO=//p' "$CONF")"
  fi
}

save_conf() {
  printf 'IMAGE_REPO=%s\n' "$IMAGE_REPO" > "$CONF.tmp"
  mv -f "$CONF.tmp" "$CONF"
}

# Value of KEY='value' in an env file (empty if absent).
env_value() {
  sed -n "s/^$1='\(.*\)'\$/\1/p; s/^$1=\([^'].*\)\$/\1/p" "$2" 2> /dev/null | tail -1
}

# ---- Settings: .env.incoming (from the workflow) -> .env, after checks. Values are never printed. ---------------------------

install_env() {
  if [ ! -f "$ENV_INCOMING" ]; then
    [ -f "$ENV_FILE" ] || die "no settings: $ENV_FILE is missing (deploy from GitHub Actions, which writes it)"
    return 0
  fi
  local line n=0 name
  while IFS= read -r line || [ -n "$line" ]; do
    n=$((n + 1))
    [[ "$line" =~ ^[A-Za-z_][A-Za-z0-9_]*=\'[^\']*\'$ ]] || die "line $n of the new settings is not KEY='value' (no quotes or newlines inside values)"
  done < "$ENV_INCOMING"
  for name in "${REQUIRED_SETTINGS[@]}"; do
    [ -n "$(env_value "$name" "$ENV_INCOMING")" ] || die "$name is missing from the new settings (GitHub secret $name)"
  done
  [[ "$(env_value POSTGRES_PASSWORD "$ENV_INCOMING")" =~ ^[A-Za-z0-9]+$ ]] \
    || die "POSTGRES_PASSWORD must be letters and digits only (it is embedded in a connection string)"
  check_postgres_password
  chmod 0600 "$ENV_INCOMING"
  mv -f "$ENV_INCOMING" "$ENV_FILE"
  log "installed new settings ($(wc -l < "$ENV_FILE") values)"
}

# PostgreSQL keeps the password it was initialised with. A changed POSTGRES_PASSWORD would lock the API out of its database, so
# refuse to deploy before touching anything.
check_postgres_password() {
  local pg_id user db
  [ -f "$STACK/docker-compose.yml" ] && [ -f "$ENV_FILE" ] || return 0
  pg_id="$(compose ps -q postgres 2> /dev/null || true)"
  [ -n "$pg_id" ] || return 0
  [ "$(docker inspect -f '{{.State.Running}}' "$pg_id" 2> /dev/null)" = "true" ] || return 0
  user="$(env_value POSTGRES_USER "$ENV_INCOMING")"
  db="$(env_value POSTGRES_DB "$ENV_INCOMING")"
  # Over TCP to the service name (password auth; local socket connections are trusted). The password travels in the
  # environment, never on a command line.
  if ! PGPASSWORD="$(env_value POSTGRES_PASSWORD "$ENV_INCOMING")" docker exec -e PGPASSWORD "$pg_id" \
    psql -h postgres -U "${user:-afterround1}" -d "${db:-afterround1}" -tAc 'select 1' > /dev/null 2>&1; then
    rm -f "$ENV_INCOMING"
    die "POSTGRES_PASSWORD does not match the running database. It must never change after the first deploy: put the original value back in the GitHub secret and deploy again. Nothing was changed."
  fi
}

# ---- Releases ----------------------------------------------------------------------------------------------------------

check_release() {
  local dir="$RELEASES/$1" f
  for f in docker-compose.yml docker-compose.prod.yml deploy/Caddyfile deploy/ec2/deploy.sh deploy/ec2/backup.sh; do
    [ -f "$dir/$f" ] || die "release $1 is incomplete or missing ($dir/$f); upload it first (the deploy workflow does)"
  done
}

# Copy a release into the live stack directory. Files are overwritten in place (same inode), so the Caddyfile bind mount sees
# the new content without recreating Caddy.
activate() {
  local sha="$1" image="$2" src="$RELEASES/$1"
  mkdir -p "$STACK"
  CADDYFILE_BEFORE="$(sha256sum "$STACK/deploy/Caddyfile" 2> /dev/null | cut -d' ' -f1 || true)"
  (cd "$src" && find . -type f ! -name .complete ! -name release.env -print0) | while IFS= read -r -d '' f; do
    mkdir -p "$STACK/$(dirname "$f")"
    cp -f "$src/$f" "$STACK/$f"
  done
  chmod 0755 "$STACK/deploy/ec2/"*.sh 2> /dev/null || true
  printf 'API_IMAGE=%s\nRELEASE_SHA=%s\n' "$image" "$sha" > "$STACK/release.env"
  cp -f "$STACK/release.env" "$src/release.env"
}

start_stack() {
  local pull_all="$1"
  # Called in a condition (errexit is off here), so every step checks its own status.
  if [ "$OFFLINE" != "1" ]; then
    if [ "$pull_all" = "1" ]; then
      log "pulling all images"
      compose pull --quiet || return 1
    elif ! docker image inspect "$(sed -n 's/^API_IMAGE=//p' "$STACK/release.env")" > /dev/null 2>&1; then
      log "pulling the API image"
      compose pull --quiet api || return 1
    fi
  fi
  log "starting the stack"
  compose up -d --no-build --remove-orphans || return 1
  local after
  after="$(sha256sum "$STACK/deploy/Caddyfile" | cut -d' ' -f1)"
  if [ -n "${CADDYFILE_BEFORE:-}" ] && [ "$CADDYFILE_BEFORE" != "$after" ]; then
    log "Caddyfile changed: reloading Caddy"
    compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile || log "Caddy reload failed"
  fi
  return 0
}

# Healthy = the container health check passes and /health (seen from Caddy, through the same network path as real traffic)
# reports database ok and redis ok.
wait_healthy() {
  local deadline=$((SECONDS + HEALTH_TIMEOUT)) id state health restarts start_restarts body expected running
  id="$(compose ps -q api)"
  [ -n "$id" ] || {
    log "no api container"
    return 1
  }
  expected="$(sed -n 's/^API_IMAGE=//p' "$STACK/release.env")"
  running="$(docker inspect -f '{{.Config.Image}}' "$id")"
  if [ "$running" != "$expected" ]; then
    log "the api container runs $running, expected $expected"
    return 1
  fi
  start_restarts="$(docker inspect -f '{{.RestartCount}}' "$id")"
  log "waiting for the API (up to ${HEALTH_TIMEOUT}s)"
  while [ "$SECONDS" -lt "$deadline" ]; do
    state="$(docker inspect -f '{{.State.Status}}' "$id" 2> /dev/null || echo missing)"
    health="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id" 2> /dev/null || true)"
    restarts="$(docker inspect -f '{{.RestartCount}}' "$id" 2> /dev/null || echo 0)"
    if [ $((restarts - start_restarts)) -ge 3 ]; then
      log "the API restarted $((restarts - start_restarts)) times"
      return 1
    fi
    if [ "$health" = "unhealthy" ]; then
      log "the API health check reports unhealthy"
      return 1
    fi
    if [ "$state" = "running" ] && [ "$health" = "healthy" ]; then
      if body="$(compose exec -T caddy wget -qO- -T 5 http://api:8080/health 2> /dev/null)" \
        && [ "$(jq -r '.database' <<< "$body" 2> /dev/null)" = "ok" ] \
        && [ "$(jq -r '.redis' <<< "$body" 2> /dev/null)" = "ok" ]; then
        log "healthy: $(jq -c '{status, database, redis, bachs}' <<< "$body")"
        return 0
      fi
    fi
    sleep 5
  done
  log "the API did not become healthy within ${HEALTH_TIMEOUT}s (state=$state health=${health:-none})"
  return 1
}

# Migrations run when the new API starts; take a dump first so a bad release can be undone. Nothing has changed yet if it fails.
backup_before_deploy() {
  local sha="$1" pg_id
  [ -x "$STACK/deploy/ec2/backup.sh" ] || return 0
  pg_id="$(compose ps -q postgres 2> /dev/null || true)"
  [ -n "$pg_id" ] || return 0
  log "backing up the database before the deploy"
  AR1_ROOT="$ROOT" AR1_PROJECT="$PROJECT" "$STACK/deploy/ec2/backup.sh" --tag "pre-${sha:0:12}" \
    || die "the pre-deploy backup failed; nothing was changed (deploy again)"
}

# Keep the images of the current and previous releases (rollback without a registry login); drop older API images, dangling
# layers and old release bundles.
prune() {
  local current previous keep_images=() ref dir sha kept=0
  current="$(cat "$ROOT/current" 2> /dev/null || true)"
  previous="$(cat "$ROOT/previous" 2> /dev/null || true)"
  for sha in "$current" "$previous"; do
    [ -n "$sha" ] && keep_images+=("$(sed -n 's/^API_IMAGE=//p' "$RELEASES/$sha/release.env" 2> /dev/null)")
  done
  if [ "$OFFLINE" != "1" ] && [ -n "$IMAGE_REPO" ]; then
    while IFS= read -r ref; do
      [[ " ${keep_images[*]} " == *" $ref "* ]] && continue
      docker image rm "$ref" > /dev/null 2>&1 || true
    done < <(docker image ls "$IMAGE_REPO" --format '{{.Repository}}:{{.Tag}}' | grep -v ':<none>$' || true)
    docker image prune -f > /dev/null 2>&1 || true
  fi
  while IFS= read -r dir; do
    sha="$(basename "$dir")"
    if [ "$sha" = "$current" ] || [ "$sha" = "$previous" ]; then
      continue
    fi
    kept=$((kept + 1))
    [ "$kept" -gt "$KEEP_RELEASES" ] && rm -rf "$dir"
  done < <(find "$RELEASES" -mindepth 1 -maxdepth 1 -type d ! -name '.*' -printf '%T@ %p\n' | sort -rn | cut -d' ' -f2-)
}

# ---- Modes -------------------------------------------------------------------------------------------------------------

deploy_release() {
  local sha="$1" image="$2" pull_all="$3" current
  current="$(cat "$ROOT/current" 2> /dev/null || true)"
  log "deploying $sha ($image); current release: ${current:-none}"

  check_release "$sha"
  install_env
  backup_before_deploy "$sha"
  activate "$sha" "$image"

  if start_stack "$pull_all" && wait_healthy; then
    printf '%s\n' "$sha" > "$ROOT/current"
    if [ -n "$current" ] && [ "$current" != "$sha" ]; then
      printf '%s\n' "$current" > "$ROOT/previous"
    fi
    prune
    log "deployed $sha"
    return 0
  fi

  log "deploy of $sha failed; recent API logs:"
  compose logs --no-color --tail 120 api 2>&1 | sed 's/^/  | /' || true
  if [ -z "$current" ] || [ "$current" = "$sha" ]; then
    die "no previous release to roll back to"
  fi
  local previous_image
  previous_image="$(sed -n 's/^API_IMAGE=//p' "$RELEASES/$current/release.env" 2> /dev/null || true)"
  [ -n "$previous_image" ] || previous_image="$IMAGE_REPO:$current"
  log "rolling back to $current ($previous_image)"
  check_release "$current"
  activate "$current" "$previous_image"
  if start_stack 0 && wait_healthy; then
    die "deploy of $sha failed; rolled back to $current, which is healthy"
  fi
  die "deploy of $sha failed and the rollback to $current is not healthy either: check 'ar1 logs api'"
}

main() {
  local mode="" sha="" image="" pull_all=0
  [ $# -gt 0 ] || usage 1
  case "$1" in
    --compose)
      shift
      compose "$@"
      return
      ;;
    -h | --help) usage 0 ;;
  esac

  while [ $# -gt 0 ]; do
    case "$1" in
      --sha)
        sha="$2"
        mode="deploy"
        shift 2
        ;;
      --image)
        image="$2"
        shift 2
        ;;
      --pull-all)
        pull_all=1
        shift
        ;;
      --restart | --rollback | --status)
        mode="${1#--}"
        shift
        ;;
      *) usage 1 ;;
    esac
  done

  mkdir -p "$ROOT" "$RELEASES" "$ROOT/logs"
  load_conf

  if [ "$mode" = "status" ]; then
    echo "current:  $(cat "$ROOT/current" 2> /dev/null || echo none)"
    echo "previous: $(cat "$ROOT/previous" 2> /dev/null || echo none)"
    compose ps
    return
  fi

  # One deploy at a time.
  exec 9> "$ROOT/.deploy.lock"
  flock -w 900 9 || die "another deploy is still running"

  case "$mode" in
    deploy)
      [[ "$sha" =~ ^[0-9a-f]{7,40}$ ]] || die "--sha must be a commit hash"
      [ -z "$image" ] || IMAGE_REPO="${image%:*}"
      [ -n "$image" ] || image="$IMAGE_REPO:$sha"
      [ -n "$IMAGE_REPO" ] || die "--image is required for the first deploy"
      save_conf
      deploy_release "$sha" "$image" "$pull_all"
      ;;
    rollback)
      local previous
      previous="$(cat "$ROOT/previous" 2> /dev/null || true)"
      [ -n "$previous" ] || die "no previous release recorded"
      image="$(sed -n 's/^API_IMAGE=//p' "$RELEASES/$previous/release.env" 2> /dev/null || true)"
      deploy_release "$previous" "${image:-$IMAGE_REPO:$previous}" 0
      ;;
    restart)
      local current
      current="$(cat "$ROOT/current" 2> /dev/null || true)"
      if [ -z "$current" ] || [ ! -f "$STACK/docker-compose.yml" ]; then
        die "nothing deployed yet"
      fi
      log "starting release $current"
      compose up -d --no-build --remove-orphans
      wait_healthy || die "release $current started but is not healthy"
      ;;
    *) usage 1 ;;
  esac
}

# Bash reads this whole block before running it, so a deploy may overwrite this file on disk while it runs. Deploys, rollbacks
# and restarts are also appended to logs/deploy.log (the pipe makes sure every line reaches the caller before exiting).
{
  case "${1:-}" in
    --sha | --rollback | --restart | --image | --pull-all)
      mkdir -p "$ROOT/logs"
      main "$@" 2>&1 | tee -a "$LOG_FILE"
      exit "${PIPESTATUS[0]}"
      ;;
    *)
      main "$@"
      exit $?
      ;;
  esac
}
