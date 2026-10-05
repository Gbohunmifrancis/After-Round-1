#!/usr/bin/env bash
# shellcheck disable=SC2034 # values are read indirectly (${!name}), which shellcheck cannot follow
# One-time (and re-runnable) GitHub setup for the AWS deploy (docs/deploy-aws.md, step 4). Run it on your own machine after
# `terraform apply` in infra/aws:
#
#   scripts/setup-github-aws.sh [--dry-run] [--repo owner/repo] [--tf-dir infra/aws] [--api-domain api.example.com]
#                               [--web-origin https://app.vercel.app] [--web-origin-2 https://play.example.com]
#                               [--rotate-auth-secret] [--yes]
#
# It needs the GitHub CLI (`gh auth login` as a repository admin), terraform (to read the outputs) and jq. It:
#   1. creates the `production` GitHub Environment if missing, restricted to deployments from the main branch;
#   2. sets the environment VARIABLES from `terraform output -json`: AWS_REGION, AWS_ROLE_ARN, EC2_INSTANCE_ID,
#      ECR_REPOSITORY, DEPLOY_BUCKET, plus API_DOMAIN, WEB_ORIGIN, WEB_ORIGIN_2 (flags, Terraform's api_domain, or a prompt);
#   3. sets the environment SECRETS:
#      - AUTH_SECRET: generated (64 random letters/digits) if not set yet (--rotate-auth-secret replaces it; everyone signs in
#        again);
#      - POSTGRES_PASSWORD: generated (40 random letters/digits) only if not set yet. It is NEVER rotated by this script:
#        PostgreSQL keeps the password it was created with, so changing it after the first deploy breaks the database login;
#      - ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_EMAILS (optional), BACHS_API_KEY, BACHS_WEBHOOK_SECRET,
#        BACHS_WEBHOOK_SECRET_PREVIOUS (optional): prompted with hidden input; Enter keeps the current value (or leaves it
#        unset). They can also be passed as environment variables of the same name.
# Secret values are never printed. Re-running it is safe: existing secrets are kept unless you type a new value.
# --dry-run reads everything and shows what would be set, without changing GitHub.
set -Eeuo pipefail

REPO="Gbohunmifrancis/After-Round-1"
GH_ENV="production"
TF_DIR=""
DRY_RUN=0
ROTATE_AUTH=0
ASSUME_YES=0
API_DOMAIN_ARG="" WEB_ORIGIN_ARG="" WEB_ORIGIN_2_ARG=""

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TF_DIR="$script_dir/../infra/aws"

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
    --repo)
      REPO="$2"
      shift
      ;;
    --tf-dir)
      TF_DIR="$2"
      shift
      ;;
    --api-domain)
      API_DOMAIN_ARG="$2"
      shift
      ;;
    --web-origin)
      WEB_ORIGIN_ARG="$2"
      shift
      ;;
    --web-origin-2)
      WEB_ORIGIN_2_ARG="$2"
      shift
      ;;
    --rotate-auth-secret) ROTATE_AUTH=1 ;;
    --yes | -y) ASSUME_YES=1 ;;
    -h | --help) usage 0 ;;
    *) usage 1 ;;
  esac
  shift
done

for tool in gh jq terraform; do
  command -v "$tool" > /dev/null || die "$tool is not installed"
done
gh auth status > /dev/null 2>&1 || die "run 'gh auth login' first (as an admin of $REPO)"
gh api "repos/$REPO" --jq .full_name > /dev/null 2>&1 || die "cannot access $REPO with the current gh login"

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

# ---- Terraform outputs ---------------------------------------------------------------------------------------------------

say "reading terraform outputs from $TF_DIR"
outputs="$(terraform -chdir="$TF_DIR" output -json)" || die "terraform output failed (run terraform apply in $TF_DIR first)"
tf() { jq -r --arg k "$1" '.[$k].value // empty' <<< "$outputs"; }

AWS_REGION="$(tf region)"
AWS_ROLE_ARN="$(tf github_role_arn)"
EC2_INSTANCE_ID="$(tf instance_id)"
ECR_REPOSITORY="$(tf ecr_repository_url)"
DEPLOY_BUCKET="$(tf deploy_bucket)"
PUBLIC_IP="$(tf public_ip)"
for name in AWS_REGION AWS_ROLE_ARN EC2_INSTANCE_ID ECR_REPOSITORY DEPLOY_BUCKET; do
  [ -n "${!name}" ] || die "terraform output is missing the value for $name (is the stack applied?)"
done

prompt_value() { # name, question, default -> stdout
  local name="$1" question="$2" default="$3" answer=""
  if [ "$ASSUME_YES" = "1" ] || [ ! -t 0 ]; then
    printf '%s' "$default"
    return
  fi
  read -r -p "$question${default:+ [$default]}: " answer < /dev/tty
  printf '%s' "${answer:-$default}"
}

existing_var() {
  gh variable list --env "$GH_ENV" --repo "$REPO" --json name,value \
    --jq ".[] | select(.name == \"$1\") | .value" 2> /dev/null || true
}

API_DOMAIN="${API_DOMAIN_ARG:-${API_DOMAIN:-$(tf api_domain)}}"
[ -n "$API_DOMAIN" ] || API_DOMAIN="$(existing_var API_DOMAIN)"
API_DOMAIN="$(prompt_value API_DOMAIN "API host name (DNS A record -> $PUBLIC_IP)" "$API_DOMAIN")"
WEB_ORIGIN="${WEB_ORIGIN_ARG:-${WEB_ORIGIN:-$(existing_var WEB_ORIGIN)}}"
WEB_ORIGIN="$(prompt_value WEB_ORIGIN "Web app origin on Vercel (e.g. https://after-round-1.vercel.app)" "$WEB_ORIGIN")"
WEB_ORIGIN_2="${WEB_ORIGIN_2_ARG:-${WEB_ORIGIN_2:-$(existing_var WEB_ORIGIN_2)}}"
WEB_ORIGIN_2="$(prompt_value WEB_ORIGIN_2 "Second web origin, e.g. a custom domain (optional)" "$WEB_ORIGIN_2")"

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
env_json="$(gh api "repos/$REPO/environments/$GH_ENV" 2> /dev/null || true)"
custom_branches="$(jq -r '.deployment_branch_policy.custom_branch_policies // false' <<< "${env_json:-null}")"
if [ -z "$env_json" ] || [ "$(jq -r '.deployment_branch_policy // "null"' <<< "$env_json")" = "null" ]; then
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
  say "  note: its deployment branch policy is 'protected branches'; make sure main is protected (or switch to selected branches: main)"
fi

# ---- 2. Variables ----------------------------------------------------------------------------------------------------------

say ""
say "== Variables"
for name in AWS_REGION AWS_ROLE_ARN EC2_INSTANCE_ID ECR_REPOSITORY DEPLOY_BUCKET API_DOMAIN WEB_ORIGIN WEB_ORIGIN_2; do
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
existing_secrets="$(gh secret list --env "$GH_ENV" --repo "$REPO" --json name --jq '.[].name' 2> /dev/null || true)"
has_secret() { grep -qx "$1" <<< "$existing_secrets"; }

set_secret() { # name; value from the variable of that name
  local name="$1" value="${!1}"
  printf '%s' "$value" | write gh secret set "$name" --env "$GH_ENV" --repo "$REPO" > /dev/null
  say "  $name: set"
}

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
  say "    (generated; you never need to know it. Restores and psql run inside the stack.)"
fi

ask_secret() { # name, description, required(0/1)
  local name="$1" description="$2" required="$3" value="${!1:-}" state="not set"
  has_secret "$name" && state="set"
  if [ -z "$value" ] && [ -t 0 ] && [ "$ASSUME_YES" != "1" ]; then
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
if [ "$DRY_RUN" = "1" ]; then
  say "Dry run: nothing was changed on GitHub."
else
  say "Done. GitHub environment '$GH_ENV' is configured for $REPO."
fi
say "Next:"
say "  - DNS: an A record for ${API_DOMAIN:-<API_DOMAIN>} -> $PUBLIC_IP (skip if Terraform manages it in Route 53)"
say "  - Deploy: push to main, or: gh workflow run deploy-aws.yml --repo $REPO --ref main"
say "  - Vercel: NEXT_PUBLIC_API_URL=https://${API_DOMAIN:-<API_DOMAIN>} (then redeploy the web app)"
