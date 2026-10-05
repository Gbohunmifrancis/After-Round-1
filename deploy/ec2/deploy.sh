#!/usr/bin/env bash
# After Round 1: deploy the backend stack on the EC2 instance (docs/deploy-aws.md).
#
# GitHub Actions (.github/workflows/deploy-aws.yml) runs it as root through SSM Run Command for every release. It is idempotent:
# running it again for the same commit converges to the same state.
#
#   deploy.sh --sha <commit> --image <ecr-repo:tag> --bucket <bucket> --region <region> [--env production] [--pull-all]
#       Fetch the release bundle (compose files, Caddyfile, these scripts) from s3://<bucket>/releases/<commit>/, write .env from
#       SSM Parameter Store (/after-round-1/<env>/env/*, 0600), log in to ECR with the instance role, pull and start the stack,
#       wait for the API to report database and redis ok, and roll back to the previous release if it does not.
#       --pull-all also pulls newer PostgreSQL/Redis/Caddy images (same major versions); by default only the API image changes.
#   deploy.sh --rollback        Redeploy the previous release.
#   deploy.sh --restart         Refresh .env from SSM and start the current release (used by the bootstrap of a replacement
#                               instance; also after editing a parameter by hand).
#   deploy.sh --status          Current/previous release and container state.
#   deploy.sh --compose <args>  docker compose on the live stack. Installed as `ar1`: `ar1 ps`, `ar1 logs -f api`.
#
# Layout (on the data volume, /opt/after-round-1 -> /data/after-round-1):
#   .env              settings and secrets from SSM (root, 0600)
#   deploy.conf       region, bucket, environment, image repository (written by the first deploy)
#   releases/<sha>/   extracted release bundles (the last 10 are kept)
#   stack/            the live copy compose runs from (fixed path, so containers are not recreated just because a path moved)
#   current, previous the deployed commit and the one before it
set -Eeuo pipefail

export HOME="${HOME:-/root}"
export PATH="/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin"
umask 077

ROOT="${AR1_ROOT:-/opt/after-round-1}"
PROJECT="${AR1_PROJECT:-after-round-1}"
# Testing only: AR1_OFFLINE=1 uses the release directory and .env already on disk and makes no AWS calls.
OFFLINE="${AR1_OFFLINE:-0}"
STACK="$ROOT/stack"
RELEASES="$ROOT/releases"
CONF="$ROOT/deploy.conf"
ENV_FILE="$ROOT/.env"
LOG_FILE="${AR1_LOG_FILE:-/var/log/after-round-1-deploy.log}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-300}"
KEEP_RELEASES=10
REQUIRED_SETTINGS=(AUTH_SECRET POSTGRES_PASSWORD)

REGION="" BUCKET="" ENVIRONMENT="" IMAGE_REPO="" SSM_PREFIX=""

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
  [ -f "$STACK/release.env" ] && env_args+=(--env-file "$STACK/release.env")
  docker compose --project-name "$PROJECT" --project-directory "$STACK" \
    -f "$STACK/docker-compose.yml" -f "$STACK/docker-compose.prod.yml" "${env_args[@]}" "$@"
}

load_conf() {
  if [ -f "$CONF" ]; then
    # shellcheck disable=SC1090
    . "$CONF"
  fi
  [ -n "$ENVIRONMENT" ] || ENVIRONMENT="production"
  [ -n "$SSM_PREFIX" ] || SSM_PREFIX="/after-round-1/$ENVIRONMENT"
  [ -n "$REGION" ] || REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-}}"
  export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"
}

save_conf() {
  local tmp="$CONF.tmp"
  {
    printf 'REGION=%q\n' "$REGION"
    printf 'BUCKET=%q\n' "$BUCKET"
    printf 'ENVIRONMENT=%q\n' "$ENVIRONMENT"
    printf 'SSM_PREFIX=%q\n' "$SSM_PREFIX"
    printf 'IMAGE_REPO=%q\n' "$IMAGE_REPO"
  } > "$tmp"
  mv -f "$tmp" "$CONF"
}

# ---- Settings: SSM Parameter Store -> .env (0600). Values are never printed. -------------------------------------------------

fetch_env() {
  if [ "$OFFLINE" = "1" ]; then
    [ -f "$ENV_FILE" ] || die "AR1_OFFLINE=1 needs $ENV_FILE"
    return 0
  fi
  [ -n "$REGION" ] || die "no region (pass --region or set it in $CONF)"
  log "reading settings from SSM $SSM_PREFIX/env/"
  local json
  json="$(aws ssm get-parameters-by-path --path "$SSM_PREFIX/env" --recursive --with-decryption \
    --query 'Parameters[].{n:Name,v:Value}' --output json)" || die "could not read SSM parameters under $SSM_PREFIX/env"

  local name
  for name in "${REQUIRED_SETTINGS[@]}"; do
    jq -e --arg k "$name" 'any(.[]; (.n | split("/") | last) == $k and (.v | length) > 0)' <<< "$json" > /dev/null \
      || die "$name is missing in SSM ($SSM_PREFIX/env/$name). Run scripts/setup-github-aws.sh and redeploy from GitHub."
  done
  jq -e 'all(.[]; (.n | split("/") | last) != "POSTGRES_PASSWORD" or (.v | test("^[A-Za-z0-9]+$")))' <<< "$json" > /dev/null \
    || die "POSTGRES_PASSWORD must be letters and digits only (it is embedded in a connection string)."

  check_postgres_password "$json"

  local tmp="$ENV_FILE.tmp"
  # KEY='value': docker compose takes single-quoted values literally ($, #, \ and spaces are safe); a single quote or a
  # newline cannot be represented, so such a value is rejected (the error names the key, never the value).
  if ! jq -r '.[]
      | (.n | split("/") | last) as $k
      | if ($k | test("^[A-Za-z_][A-Za-z0-9_]*$") | not) then error("invalid parameter name: \($k)")
        elif (.v | test("['"'"'\n\r]")) then error("the value of \($k) contains a single quote or a newline; change it")
        else "\($k)='"'"'\(.v)'"'"'" end' <<< "$json" > "$tmp"; then
    rm -f "$tmp"
    die "could not write $ENV_FILE"
  fi
  chmod 0600 "$tmp"
  mv -f "$tmp" "$ENV_FILE"
  log "wrote $ENV_FILE ($(wc -l < "$ENV_FILE") settings)"
}

# PostgreSQL keeps the password it was initialised with. A changed POSTGRES_PASSWORD would lock the API out of its database, so
# refuse to deploy before touching anything.
check_postgres_password() {
  local json="$1" pg_id password user db
  [ -f "$STACK/docker-compose.yml" ] || return 0
  pg_id="$(compose ps -q postgres 2> /dev/null || true)"
  [ -n "$pg_id" ] || return 0
  [ "$(docker inspect -f '{{.State.Running}}' "$pg_id" 2> /dev/null)" = "true" ] || return 0
  password="$(jq -r '.[] | select((.n | split("/") | last) == "POSTGRES_PASSWORD") | .v' <<< "$json")"
  user="$(jq -r '[.[] | select((.n | split("/") | last) == "POSTGRES_USER") | .v][0] // "afterround1"' <<< "$json")"
  db="$(jq -r '[.[] | select((.n | split("/") | last) == "POSTGRES_DB") | .v][0] // "afterround1"' <<< "$json")"
  # Over TCP to the service name (password auth; local socket connections are trusted). The password travels in the
  # environment, never on a command line.
  if ! PGPASSWORD="$password" docker exec -e PGPASSWORD "$pg_id" \
    psql -h postgres -U "$user" -d "$db" -tAc 'select 1' > /dev/null 2>&1; then
    die "POSTGRES_PASSWORD in SSM does not match the running database. It must never change after the first deploy: restore the original value (GitHub secret POSTGRES_PASSWORD) and deploy again. Nothing was changed."
  fi
}

# ---- Releases ----------------------------------------------------------------------------------------------------------

fetch_release() {
  local sha="$1" dir="$RELEASES/$1"
  if [ -f "$dir/.complete" ]; then
    log "release $sha already on disk"
    return 0
  fi
  [ "$OFFLINE" != "1" ] || die "AR1_OFFLINE=1 but $dir is not on disk"
  [ -n "$BUCKET" ] || die "no bucket (pass --bucket)"
  log "downloading s3://$BUCKET/releases/$sha/bundle.tar.gz"
  local tmp
  tmp="$(mktemp -d "$RELEASES/.tmp-XXXXXX")"
  aws s3 cp "s3://$BUCKET/releases/$sha/bundle.tar.gz" "$tmp/bundle.tar.gz" --only-show-errors \
    || {
      rm -rf "$tmp"
      die "release bundle for $sha not found"
    }
  mkdir -p "$tmp/files"
  tar -xzf "$tmp/bundle.tar.gz" -C "$tmp/files"
  for f in docker-compose.yml docker-compose.prod.yml deploy/Caddyfile deploy/ec2/deploy.sh; do
    [ -f "$tmp/files/$f" ] || {
      rm -rf "$tmp"
      die "bundle is missing $f"
    }
  done
  touch "$tmp/files/.complete"
  rm -rf "$dir"
  mv "$tmp/files" "$dir"
  rm -rf "$tmp"
}

# Copy a release into the live stack directory. Files are overwritten in place (same inode), so the Caddyfile bind mount sees
# the new content without recreating Caddy.
activate() {
  local sha="$1" image="$2" src="$RELEASES/$1"
  mkdir -p "$STACK"
  CADDYFILE_BEFORE="$(sha256sum "$STACK/deploy/Caddyfile" 2> /dev/null | cut -d' ' -f1 || true)"
  (cd "$src" && find . -type f ! -name .complete -print0) | while IFS= read -r -d '' f; do
    mkdir -p "$STACK/$(dirname "$f")"
    cp -f "$src/$f" "$STACK/$f"
  done
  chmod 0755 "$STACK/deploy/ec2/"*.sh 2> /dev/null || true
  printf 'API_IMAGE=%s\nRELEASE_SHA=%s\n' "$image" "$sha" > "$STACK/release.env"
  cp -f "$STACK/release.env" "$src/release.env"
}

ecr_login() {
  local image="$1" registry="${1%%/*}"
  [ "$OFFLINE" != "1" ] || return 0
  case "$registry" in
    *.dkr.ecr.*.amazonaws.com*) ;;
    *) return 0 ;;
  esac
  log "logging in to $registry"
  aws ecr get-login-password | docker login --username AWS --password-stdin "$registry" > /dev/null \
    || die "ECR login failed for $image"
}

start_stack() {
  local pull_all="$1"
  # Called in a condition (errexit is off here), so every step checks its own status.
  if [ "$OFFLINE" != "1" ]; then
    if [ "$pull_all" = "1" ]; then
      log "pulling all images"
      compose pull --quiet || return 1
    else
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

install_host_files() {
  [ "$(id -u)" = "0" ] || return 0
  [ "$ROOT" = "/opt/after-round-1" ] || return 0
  cat > /usr/local/bin/ar1 << EOF
#!/bin/sh
# docker compose on the After Round 1 stack, e.g. ar1 ps, ar1 logs -f api
exec $STACK/deploy/ec2/deploy.sh --compose "\$@"
EOF
  chmod 0755 /usr/local/bin/ar1

  local unit changed=0
  for unit in "$STACK"/deploy/ec2/systemd/*; do
    [ -f "$unit" ] || continue
    if ! cmp -s "$unit" "/etc/systemd/system/$(basename "$unit")"; then
      install -m 0644 "$unit" "/etc/systemd/system/$(basename "$unit")"
      changed=1
    fi
  done
  if [ "$changed" = "1" ]; then
    systemctl daemon-reload
  fi
  systemctl enable --now after-round-1-backup.timer > /dev/null 2>&1 || log "could not enable the backup timer"

  cat > /etc/logrotate.d/after-round-1 << 'EOF'
/var/log/after-round-1-*.log {
  weekly
  rotate 8
  compress
  missingok
  notifempty
  copytruncate
}
EOF
}

prune() {
  log "pruning unused images older than 3 days and old releases"
  [ "$OFFLINE" = "1" ] || docker image prune -af --filter "until=72h" > /dev/null || true
  local keep current previous
  current="$(cat "$ROOT/current" 2> /dev/null || true)"
  previous="$(cat "$ROOT/previous" 2> /dev/null || true)"
  keep=0
  while IFS= read -r dir; do
    local sha
    sha="$(basename "$dir")"
    if [ "$sha" = "$current" ] || [ "$sha" = "$previous" ]; then
      continue
    fi
    keep=$((keep + 1))
    [ "$keep" -gt "$KEEP_RELEASES" ] && rm -rf "$dir"
  done < <(find "$RELEASES" -mindepth 1 -maxdepth 1 -type d ! -name '.tmp-*' -printf '%T@ %p\n' | sort -rn | cut -d' ' -f2-)
}

# Migrations run when the new API starts; take a dump first so a bad release can be undone. Nothing has changed yet if it fails.
backup_before_deploy() {
  local sha="$1" pg_id
  [ "$OFFLINE" != "1" ] || return 0
  [ -x "$STACK/deploy/ec2/backup.sh" ] || return 0
  pg_id="$(compose ps -q postgres 2> /dev/null || true)"
  [ -n "$pg_id" ] || return 0
  log "backing up the database before the deploy"
  "$STACK/deploy/ec2/backup.sh" --tag "pre-${sha:0:12}" || die "the pre-deploy backup failed; nothing was changed (deploy again)"
}

# ---- Modes -------------------------------------------------------------------------------------------------------------

deploy_release() {
  local sha="$1" image="$2" pull_all="$3" current
  current="$(cat "$ROOT/current" 2> /dev/null || true)"
  log "deploying $sha ($image); current release: ${current:-none}"

  fetch_release "$sha"
  fetch_env
  ecr_login "$image"
  backup_before_deploy "$sha"
  activate "$sha" "$image"

  if start_stack "$pull_all" && wait_healthy; then
    printf '%s\n' "$sha" > "$ROOT/current"
    if [ -n "$current" ] && [ "$current" != "$sha" ]; then
      printf '%s\n' "$current" > "$ROOT/previous"
    fi
    install_host_files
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
  fetch_release "$current"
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
      load_conf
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
      --bucket)
        BUCKET_ARG="$2"
        shift 2
        ;;
      --region)
        REGION_ARG="$2"
        shift 2
        ;;
      --env)
        ENV_ARG="$2"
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

  mkdir -p "$ROOT" "$RELEASES"
  chmod 0700 "$ROOT"
  load_conf
  [ -z "${BUCKET_ARG:-}" ] || BUCKET="$BUCKET_ARG"
  [ -z "${REGION_ARG:-}" ] || REGION="$REGION_ARG"
  [ -z "${ENV_ARG:-}" ] || {
    ENVIRONMENT="$ENV_ARG"
    SSM_PREFIX="/after-round-1/$ENVIRONMENT"
  }
  export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"

  if [ "$mode" = "status" ]; then
    echo "current:  $(cat "$ROOT/current" 2> /dev/null || echo none)"
    echo "previous: $(cat "$ROOT/previous" 2> /dev/null || echo none)"
    compose ps
    return
  fi

  # One deploy at a time; everything below is logged (SSM shows the same output).
  exec 9> "$ROOT/.deploy.lock"
  flock -w 900 9 || die "another deploy is still running"
  if touch "$LOG_FILE" 2> /dev/null; then
    exec > >(tee -a "$LOG_FILE") 2>&1
  fi

  case "$mode" in
    deploy)
      [[ "$sha" =~ ^[0-9a-f]{7,40}$ ]] || die "--sha must be a commit hash"
      if [ -n "$image" ]; then
        IMAGE_REPO="${image%:*}"
      fi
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
      fetch_env
      ecr_login "$(sed -n 's/^API_IMAGE=//p' "$STACK/release.env")"
      install_host_files
      log "starting release $current"
      compose up -d --no-build --remove-orphans
      wait_healthy || die "release $current started but is not healthy"
      ;;
    *) usage 1 ;;
  esac
}

# Everything runs from main, which bash has fully read before it starts: a deploy may overwrite this file on disk.
main "$@"
exit $?
