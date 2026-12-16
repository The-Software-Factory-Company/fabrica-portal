#!/usr/bin/env bash
# Shared functions of the M0 scripts (prepare.sh, verify.sh, local.sh).
# Rules: keys are read from the macOS Keychain (ADR-041) and are never printed,
# written to files or passed as command-line arguments.
# The team's gh session is never used (rule 8 of the factory).
# Messages are in Spanish: they are read by the owner (ADR-050).
# Variables that look unused here are used by the scripts that source this file.
# shellcheck disable=SC2034
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONFIG="$ROOT/fabrica.config.json"
API="https://api.github.com"

cfg() { jq -er "$1" "$CONFIG"; }

ORG="$(cfg .organization)"
REPO="$(cfg .repository)"
BRANCH="$(cfg .main_branch)"
KEYCHAIN_ACCOUNT="$(cfg .keychain.account)"
KEYCHAIN_GH="$(cfg .keychain.github_token)"
LOGS="${FABRICA_REGISTROS:-$HOME/software-factory/registros}"

TMP="$(mktemp -d)"
trap 'EXIT_STATUS=$?; rm -rf "$TMP"; exit "$EXIT_STATUS"' EXIT

FAILURES=0
PENDING=0
ok()      { printf '  OK         %s\n' "$*"; }
fail()    { printf '  FALLO      %s\n' "$*"; FAILURES=$((FAILURES + 1)); }
pending() { printf '  PENDIENTE  %s\n' "$*"; PENDING=$((PENDING + 1)); }
info()    { printf '  ·          %s\n' "$*"; }

# check "text if it holds" "text if not" command [arguments...]
check() {
  local yes="$1" no="$2"; shift 2
  if "$@" >/dev/null 2>&1; then ok "$yes"; else fail "$no"; fi
}
check_or_pending() {
  local yes="$1" no="$2"; shift 2
  if "$@" >/dev/null 2>&1; then ok "$yes"; else pending "$no"; fi
}
section() { printf '\n== %s\n' "$*"; }

# Copies all output to a dated log (the script generates its own evidence).
log_start() {
  mkdir -p "$LOGS/M0"
  LOG="$LOGS/M0/$(date -u +%Y%m%dT%H%M%SZ)-$1.log"
  exec > >(tee -a "$LOG") 2>&1
  printf 'Registro: %s\nFecha (UTC): %s\nRepositorio: %s/%s\nCommit local: %s\n' \
    "$LOG" "$(date -u +%FT%TZ)" "$ORG" "$REPO" "$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo '-')"
}

log_end() {
  section "Resultado"
  printf '  Fallos: %s · Pendientes: %s\n' "$FAILURES" "$PENDING"
  [[ "$FAILURES" -eq 0 ]]
}

# Reads a key from the Keychain. Only hands it to the caller on standard output.
keychain_get() {
  security find-generic-password -a "$KEYCHAIN_ACCOUNT" -s "$1" -w 2>/dev/null
}

has_key() { keychain_get "$1" >/dev/null; }

require_token() {
  if ! has_key "$KEYCHAIN_GH"; then
    printf 'Falta el token de GitHub en el Llavero (servicio %s). Ver README.\n' "$KEYCHAIN_GH" >&2
    exit 2
  fi
}

# gh_api METHOD PATH [JSON]
# Leaves the body in $TMP/body, the headers in $TMP/headers and the status code in $HTTP.
# The token goes in a header read from a file descriptor (it never shows in the process list).
gh_api() {
  local method="$1" path="$2" data="${3:-}"
  local args=(-sS -X "$method" -o "$TMP/body" -D "$TMP/headers" -w '%{http_code}'
    -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28')
  if [[ -n "$data" ]]; then
    HTTP="$(curl "${args[@]}" -H 'Content-Type: application/json' --data-binary @- \
      -H @<(printf 'Authorization: Bearer %s\n' "$(keychain_get "$KEYCHAIN_GH")") "$API$path" <<<"$data")"
  else
    HTTP="$(curl "${args[@]}" \
      -H @<(printf 'Authorization: Bearer %s\n' "$(keychain_get "$KEYCHAIN_GH")") "$API$path")"
  fi
}

body() { cat "$TMP/body"; }
api_message() { jq -r '.message // empty' "$TMP/body" 2>/dev/null || true; }

# git with its own credential helper that reads the token from the Keychain.
# An empty credential.helper clears the list, so the team's stored credentials are never used or saved.
git_fabrica() {
  git -c credential.helper= \
    -c "credential.helper=!f() { test \"\$1\" = get || exit 0; echo username=x-access-token; printf 'password=%s\\n' \"\$(security find-generic-password -a $KEYCHAIN_ACCOUNT -s $KEYCHAIN_GH -w)\"; }; f" \
    "$@"
}

REMOTE_URL="https://github.com/$ORG/$REPO.git"

# Required checks of main (ADR-061), one per line.
required_checks() { jq -r '.protection.required_checks[]' "$CONFIG"; }

# Desired state of the ruleset of main, built from the configuration.
desired_ruleset() {
  jq -n \
    --arg name "$(cfg .protection.ruleset_name)" \
    --argjson approvals "$(cfg .protection.required_approvals)" \
    --argjson strict "$(cfg .protection.require_up_to_date)" \
    --argjson checks "$(jq -c '.protection.required_checks' "$CONFIG")" \
    --argjson app "$(cfg .protection.checks_app_id)" '{
    name: $name,
    target: "branch",
    enforcement: "active",
    bypass_actors: [],
    conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
    rules: ([
      { type: "deletion" },
      { type: "non_fast_forward" },
      { type: "pull_request", parameters: {
          required_approving_review_count: $approvals,
          dismiss_stale_reviews_on_push: true,
          require_code_owner_review: false,
          require_last_push_approval: false,
          required_review_thread_resolution: false } },
      { type: "required_status_checks", parameters: {
          strict_required_status_checks_policy: $strict,
          do_not_enforce_on_create: false,
          required_status_checks: [ $checks[] | { context: ., integration_id: $app } ] } }
    ] | sort_by(.type))
  }'
}

# Does ACTUAL contain everything in DESIRED, with the same values? (no substring matching)
# The variables $desired and $actual belong to jq, not to the shell.
# shellcheck disable=SC2016
JQ_SUBSET='
def sub($a; $b):
  if ($a|type) == "object" then
    ($b|type) == "object" and all($a|keys[]; . as $k | ($b|has($k)) and sub($a[$k]; $b[$k]))
  elif ($a|type) == "array" then
    ($b|type) == "array" and ($a|length) == ($b|length) and all(range(0; $a|length); sub($a[.]; $b[.]))
  else $a == $b end;
sub($desired | .rules |= map(if .type == "required_status_checks"
    then .parameters.required_status_checks |= sort_by(.context) else . end);
  $actual | .rules |= (sort_by(.type) | map(if .type == "required_status_checks"
    then .parameters.required_status_checks |= sort_by(.context) else . end)))'

ruleset_matches() { # $1 = actual ruleset JSON
  jq -n --argjson desired "$(desired_ruleset)" --argjson actual "$1" "$JQ_SUBSET" | grep -qx true
}

# Finds the ruleset by name. Leaves its id in $RULESET_ID (empty if it does not exist).
find_ruleset() {
  local name; name="$(cfg .protection.ruleset_name)"
  gh_api GET "/repos/$ORG/$REPO/rulesets?includes_parents=false"
  [[ "$HTTP" == 200 ]] || { RULESET_ID=""; return 1; }
  RULESET_ID="$(jq -r --arg n "$name" '[.[] | select(.name == $n)][0].id // empty' "$TMP/body")"
}
