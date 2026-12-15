#!/usr/bin/env bash
# Shared settings for the local PostgreSQL scripts (ADR-054, ADR-055).
# The database password lives only in the macOS Keychain (ADR-041): it is never
# printed, written to files or passed as a command-line argument.
# Variables that look unused here are used by the scripts that source this file.
# shellcheck disable=SC2034
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PG_FORMULA="postgresql@18"
PG_BIN="$(brew --prefix "$PG_FORMULA" 2>/dev/null)/bin"
DB_HOST="127.0.0.1"
DB_PORT="5432"
DB_ROLE="fabrica_portal"
DB_NAMES=("fabrica_portal" "fabrica_portal_test")
KEYCHAIN_ACCOUNT="fabrica"
KEYCHAIN_DB_SERVICE="fabrica-portal-db"

# Prints the database password to stdout for the caller only.
db_password() {
  security find-generic-password -a "$KEYCHAIN_ACCOUNT" -s "$KEYCHAIN_DB_SERVICE" -w 2>/dev/null
}

# Superuser access through the local Unix socket (kept as trust for maintenance).
psql_admin() {
  "$PG_BIN/psql" -X -q -v ON_ERROR_STOP=1 -h /tmp -d postgres "$@"
}
