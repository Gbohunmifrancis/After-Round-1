#!/usr/bin/env bash
# shellcheck disable=SC2034 # values are read indirectly (${!name}), which shellcheck cannot follow
# One-time (and re-runnable) GitHub setup for the EC2 deploy (docs/deploy-ec2.md, step 5). Run it on your own machine:
#
#   scripts/setup-github-ec2.sh [--dry-run] [--repo owner/repo] [--host <elastic-ip-or-dns>] [--user deploy] [--port 22]
#                               [--ssh-key ~/.ssh/after-round-1-deploy] [--api-domain api.example.com]
#                               [--web-origin https://app.vercel.app] [--web-origin-2 https://play.example.com]
#                               [--rotate-auth-secret] [--yes]
#
# Needs the GitHub CLI (`gh auth login` as a repository admin) and OpenSSH (ssh-keygen, ssh-keyscan). It:
#   1. creates the `production` GitHub Environment if missing, restricted to deployments from the main branch;
#   2. sets the environment VARIABLES API_DOMAIN, WEB_ORIGIN and WEB_ORIGIN_2;
#   3. sets the environment SECRETS:
#      - EC2_HOST, EC2_USER (default deploy), EC2_SSH_PORT (only if not 22);
#      - EC2_SSH_KEY: the private key file (--ssh-key; created with ssh-keygen if it does not exist). Its public half is printed:
#        it goes into bootstrap.sh's DEPLOY_SSH_PUBLIC_KEY (or the deploy user's ~/.ssh/authorized_keys);
#      - EC2_HOST_KEY: the server's SSH host keys, read with ssh-keyscan and shown as fingerprints for you to compare with the
#        ones bootstrap.sh printed (instance -> Monitor and troubleshoot -> Get system log, or /var/log/after-round-1-bootstrap.log);
#      - AUTH_SECRET: generated (64 random letters/digits) if not set yet (--rotate-auth-secret replaces it: everyone signs in
#        again);
#      - POSTGRES_PASSWORD: generated (40 random letters/digits) only if not set yet. NEVER rotated by this script: PostgreSQL
#        keeps the password it was created with, so changing it after the first deploy breaks the database login;
#      - ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_EMAILS (optional), BACHS_API_KEY, BACHS_WEBHOOK_SECRET,
#        BACHS_WEBHOOK_SECRET_PREVIOUS (optional), SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, EMAIL_FROM (optional, email):
#        prompted with hidden input; Enter keeps the current value (or leaves it unset). They can also be passed as environment
#        variables of the same name.
# Secret values are never printed. Re-running it is safe: existing secrets are kept unless you give a new value.
# --dry-run reads everything and shows what would be set, without changing GitHub.
set -Eeuo pipefail

REPO="Gbohunmifrancis/After-Round-1"
GH_ENV="production"
DRY_RUN=0
ROTATE_AUTH=0
ASSUME_YES=0
HOST_ARG="" USER_ARG="" PORT_ARG="" KEY_ARG="" API_DOMAIN_ARG="" WEB_ORIGIN_ARG="" WEB_ORIGIN_2_ARG=""

say() { printf '%s\n' "$*" >&2; }
die() {
  say "error: $*"
  exit 1
}
usage() {
  sed -n '3,/^set -E/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
  exit "${1:-0}"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --repo | --host | --user | --port | --ssh-key | --api-domain | --web-origin | --web-origin-2)
      [ $# -ge 2 ] || usage 1
      case "$1" in
        --repo) REPO="$2" ;;
        --host) HOST_ARG="$2" ;;
        --user) USER_ARG="$2" ;;
        --port) PORT_ARG="$2" ;;
        --ssh-key) KEY_ARG="$2" ;;
        --api-domain) API_DOMAIN_ARG="$2" ;;
        --web-origin) WEB_ORIGIN_ARG="$2" ;;
        --web-origin-2) WEB_ORIGIN_2_ARG="$2" ;;
      esac
      shift
      ;;
    --rotate-auth-secret) ROTATE_AUTH=1 ;;
    --yes | -y) ASSUME_YES=1 ;;
    -h | --help) usage 0 ;;
    *) usage 1 ;;
  esac
  shift
done

for tool in gh ssh-keygen; do
  command -v "$tool" > /dev/null || die "$tool is not installed"
done
gh auth status > /dev/null 2>&1 || die "run 'gh auth login' first (as an admin of $REPO)"
gh api "repos/$REPO" --jq .full_name > /dev/null 2>&1 || die "cannot access $REPO with the current gh login"

interactive() { [ "$ASSUME_YES" != "1" ] && [ -t 0 ]; }

# Run a GitHub write, or describe it in dry-run mode. Never pass secret values as arguments.
write() {
  if [ "$DRY_RUN" = "1" ]; then
    say "  [dry-run] would run: $*"
    cat > /dev/null # swallow stdin (secret values)
  else
    "$@"
  fi
}

random_alnum() {
  local length="$1" value=""
  while [ "${#value}" -lt "$length" ]; do
    if command -v openssl > /dev/null; then
      value+="$(openssl rand -base64 192 | LC_ALL=C tr -dc 'A-Za-z0-9' | cut -c1-"$length")"
    else
      value+="$(head -c 1024 /dev/urandom | LC_ALL=C tr -dc 'A-Za-z0-9' | cut -c1-"$length")"
    fi
  done
  printf '%s' "${value:0:$length}"
}

prompt_value() { # question, default -> stdout
  local question="$1" default="$2" answer=""
  if ! interactive; then
    printf '%s' "$default"
    return
  fi
  read -r -p "$question${default:+ [$default]}: " answer < /dev/tty
  printf '%s' "${answer:-$default}"
}

confirm() { # question -> 0 for yes
  local answer=""
  interactive || return 0
  read -r -p "$1 [y/N]: " answer < /dev/tty
  [[ "$answer" =~ ^[Yy] ]]
}

existing_var() {
  gh variable list --env "$GH_ENV" --repo "$REPO" --json name,value \
    --jq ".[] | select(.name == \"$1\") | .value" 2> /dev/null || true
}
existing_secrets="$(gh secret list --env "$GH_ENV" --repo "$REPO" --json name --jq '.[].name' 2> /dev/null || true)"
has_secret() { grep -qx "$1" <<< "$existing_secrets"; }

set_secret() { # name; value from the variable of that name
  local name="$1" value="${!1}"
  printf '%s' "$value" | write gh secret set "$name" --env "$GH_ENV" --repo "$REPO" > /dev/null
  say "  $name: set"
}

# ---- Collect the server and app settings ------------------------------------------------------------------------------------

EC2_HOST="$(prompt_value "Server address (the Elastic IP, or a DNS name for it)$(has_secret EC2_HOST && echo ', Enter keeps the current one')" "${HOST_ARG:-${EC2_HOST:-}}")"
EC2_USER="${USER_ARG:-${EC2_USER:-deploy}}"
EC2_SSH_PORT="${PORT_ARG:-${EC2_SSH_PORT:-22}}"
[[ "$EC2_SSH_PORT" =~ ^[0-9]+$ ]] || die "--port must be a number"

KEY_FILE="${KEY_ARG:-$HOME/.ssh/after-round-1-deploy}"
KEY_FILE="$(prompt_value "Deploy SSH private key file (created if missing)" "$KEY_FILE")"
KEY_FILE="${KEY_FILE/#\~/$HOME}"
if [ ! -f "$KEY_FILE" ]; then
  if [ "$DRY_RUN" = "1" ]; then
    say "  [dry-run] would create the deploy key $KEY_FILE (ssh-keygen -t ed25519)"
  else
    say "creating the deploy key $KEY_FILE"
    mkdir -p "$(dirname "$KEY_FILE")"
    ssh-keygen -q -t ed25519 -N "" -C "after-round-1-deploy" -f "$KEY_FILE"
  fi
fi
PUBLIC_KEY=""
if [ -f "$KEY_FILE" ]; then
  PUBLIC_KEY="$(ssh-keygen -y -f "$KEY_FILE")" || die "$KEY_FILE is not a private key without a passphrase (GitHub cannot type one)"
fi

API_DOMAIN="${API_DOMAIN_ARG:-${API_DOMAIN:-$(existing_var API_DOMAIN)}}"
API_DOMAIN="$(prompt_value "API host name (DNS A record -> ${EC2_HOST:-the Elastic IP})" "$API_DOMAIN")"
WEB_ORIGIN="${WEB_ORIGIN_ARG:-${WEB_ORIGIN:-$(existing_var WEB_ORIGIN)}}"
WEB_ORIGIN="$(prompt_value "Web app origin on Vercel (e.g. https://after-round-1.vercel.app)" "$WEB_ORIGIN")"
WEB_ORIGIN_2="${WEB_ORIGIN_2_ARG:-${WEB_ORIGIN_2:-$(existing_var WEB_ORIGIN_2)}}"
WEB_ORIGIN_2="$(prompt_value "Second web origin, e.g. a custom domain (optional)" "$WEB_ORIGIN_2")"

for name in WEB_ORIGIN WEB_ORIGIN_2; do
  value="${!name}"
  if [ -n "$value" ] && ! [[ "$value" =~ ^https?://[^/]+$ ]]; then
    die "$name must be an origin like https://app.example.com (scheme and host, no path or trailing slash)"
  fi
done
if [[ "$API_DOMAIN" == *"://"* || "$API_DOMAIN" == */* ]]; then
  die "API_DOMAIN is a host name only, e.g. api.afterround1.com"
fi

# ---- 1. The production environment, deployable from main only -------------------------------------------------------------

say ""
say "== GitHub environment '$GH_ENV' on $REPO"
# "missing", "none" (no branch policy), "custom" or "protected"
policy="$(gh api "repos/$REPO/environments/$GH_ENV" --jq \
  'if .deployment_branch_policy == null then "none" elif .deployment_branch_policy.custom_branch_policies then "custom" else "protected" end' \
  2> /dev/null || echo missing)"
custom_branches=false
[ "$policy" != "custom" ] || custom_branches=true
if [ "$policy" = "missing" ] || [ "$policy" = "none" ]; then
  say "  creating it / restricting deployments to selected branches"
  printf '%s' '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}' \
    | write gh api -X PUT "repos/$REPO/environments/$GH_ENV" --input - > /dev/null
  custom_branches=true
else
  say "  exists"
fi
if [ "$custom_branches" = "true" ]; then
  policies="$(gh api "repos/$REPO/environments/$GH_ENV/deployment-branch-policies" --jq '.branch_policies[].name' 2> /dev/null || true)"
  if ! grep -qx main <<< "$policies"; then
    say "  allowing deployments from branch main"
    printf '%s' '{"name":"main","type":"branch"}' \
      | write gh api -X POST "repos/$REPO/environments/$GH_ENV/deployment-branch-policies" --input - > /dev/null
  fi
else
  say "  note: its deployment branch policy is 'protected branches'; make sure main is protected"
fi

# ---- 2. Variables ----------------------------------------------------------------------------------------------------------

say ""
say "== Variables"
for name in API_DOMAIN WEB_ORIGIN WEB_ORIGIN_2; do
  value="${!name}"
  if [ -z "$value" ]; then
    if [ -n "$(existing_var "$name")" ]; then
      say "  $name: clearing"
      write gh variable delete "$name" --env "$GH_ENV" --repo "$REPO" < /dev/null
    else
      say "  $name: (empty, not set)"
    fi
    continue
  fi
  say "  $name = $value"
  write gh variable set "$name" --env "$GH_ENV" --repo "$REPO" --body "$value" < /dev/null
done

# ---- 3. Secrets ------------------------------------------------------------------------------------------------------------

say ""
say "== Secrets (values are never shown)"

if [ -n "$EC2_HOST" ]; then
  set_secret EC2_HOST
  set_secret EC2_USER
  if [ "$EC2_SSH_PORT" != "22" ]; then
    set_secret EC2_SSH_PORT
  elif has_secret EC2_SSH_PORT; then
    say "  EC2_SSH_PORT: removing (port 22)"
    write gh secret delete EC2_SSH_PORT --env "$GH_ENV" --repo "$REPO" < /dev/null
  fi

  # Pin the server's host key, so the workflow never trusts an impostor.
  if command -v ssh-keyscan > /dev/null; then
    scanned="$(ssh-keyscan -T 10 -p "$EC2_SSH_PORT" "$EC2_HOST" 2> /dev/null | awk '{print $2, $3}' | sort -u || true)"
    if [ -n "$scanned" ]; then
      say "  host key fingerprints of $EC2_HOST (compare with the ones bootstrap.sh printed):"
      while IFS= read -r line; do
        say "    $(printf '%s %s\n' "$EC2_HOST" "$line" | ssh-keygen -lf - 2> /dev/null || echo "$line")"
      done <<< "$scanned"
      if confirm "  Do they match?"; then
        EC2_HOST_KEY="$scanned"
        set_secret EC2_HOST_KEY
      else
        say "  EC2_HOST_KEY: not set (the workflow will warn and trust the key it sees)"
      fi
    else
      say "  EC2_HOST_KEY: could not reach $EC2_HOST:$EC2_SSH_PORT yet; re-run this script once the server is up"
    fi
  fi
elif has_secret EC2_HOST; then
  say "  EC2_HOST: kept (and EC2_USER, EC2_SSH_PORT, EC2_HOST_KEY)"
else
  say "  EC2_HOST: NOT SET (no deploys until it is; re-run with --host)"
fi

if [ -f "$KEY_FILE" ]; then
  EC2_SSH_KEY="$(cat "$KEY_FILE")"
  set_secret EC2_SSH_KEY
  unset EC2_SSH_KEY
fi

if has_secret AUTH_SECRET && [ "$ROTATE_AUTH" != "1" ]; then
  say "  AUTH_SECRET: already set (kept; --rotate-auth-secret replaces it)"
else
  AUTH_SECRET="$(random_alnum 64)"
  set_secret AUTH_SECRET
  unset AUTH_SECRET
fi

if has_secret POSTGRES_PASSWORD; then
  say "  POSTGRES_PASSWORD: already set (kept; it must never change after the first deploy)"
else
  POSTGRES_PASSWORD="$(random_alnum 40)"
  set_secret POSTGRES_PASSWORD
  unset POSTGRES_PASSWORD
  say "    (generated; you never need to know it: psql and restores run inside the stack)"
fi

ask_secret() { # name, description, required(0/1)
  local name="$1" description="$2" required="$3" value="${!1:-}" state="not set"
  has_secret "$name" && state="set"
  if [ -z "$value" ] && interactive; then
    read -r -s -p "  $name ($description) [currently $state; Enter keeps it]: " value < /dev/tty
    say ""
  fi
  if [ -z "$value" ]; then
    if [ "$state" = "set" ]; then
      say "  $name: kept"
    elif [ "$required" = "1" ]; then
      say "  $name: NOT SET (needed: $description)"
    else
      say "  $name: not set (optional)"
    fi
    return 0
  fi
  if [[ "$value" == *"'"* ]]; then
    die "$name cannot contain a single quote (the server's .env cannot represent it); choose another value"
  fi
  printf -v "$name" '%s' "$value"
  set_secret "$name"
  unset "$name"
}

ask_secret ADMIN_EMAIL "bootstrap admin email" 1
ask_secret ADMIN_PASSWORD "bootstrap admin password, 12+ characters" 1
ask_secret ADMIN_EMAILS "comma-separated emails promoted to admin at sign-up" 0
ask_secret BACHS_API_KEY "Bachs.io API key, sk_sandbox_... or sk_live_...; empty = fake payments" 0
ask_secret BACHS_WEBHOOK_SECRET "Bachs webhook signing secret; required with an API key" 0
ask_secret BACHS_WEBHOOK_SECRET_PREVIOUS "previous webhook secret, only during a rotation" 0
say ""
say "Email (docs/deploy-ec2.md#email): any SMTP provider, e.g. Amazon SES (email-smtp.<region>.amazonaws.com) or Resend (smtp.resend.com)."
ask_secret SMTP_HOST "SMTP server; empty = no email is sent" 0
ask_secret SMTP_PORT "SMTP port, usually 587 (STARTTLS) or 465 (TLS); empty = 587" 0
ask_secret SMTP_USER "SMTP user name (SES: the SMTP credential's user; Resend: resend)" 0
ask_secret SMTP_PASSWORD "SMTP password or API key" 0
ask_secret EMAIL_FROM "sender, e.g. After Round 1 <no-reply@yourdomain.com>, on a verified domain" 0

say ""
if [ "$DRY_RUN" = "1" ]; then
  say "Dry run: nothing was changed on GitHub."
else
  say "Done. GitHub environment '$GH_ENV' is configured for $REPO."
fi
say ""
say "The deploy user's public key (bootstrap.sh DEPLOY_SSH_PUBLIC_KEY, or append it to /home/$EC2_USER/.ssh/authorized_keys):"
say "  ${PUBLIC_KEY:-<created when you run this without --dry-run>}"
say ""
say "Next:"
say "  - DNS: an A record for ${API_DOMAIN:-<API_DOMAIN>} -> ${EC2_HOST:-<Elastic IP>}"
say "  - Deploy: push to main, or: gh workflow run deploy-ec2.yml --repo $REPO --ref main"
say "  - Vercel: NEXT_PUBLIC_API_URL=https://${API_DOMAIN:-<API_DOMAIN>} (then redeploy the web app)"
