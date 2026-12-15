#!/usr/bin/env bash
# Runs a command with the database connection in its environment (libpq PG* variables).
# The password is read from the Keychain at run time and exists only in the child's
# environment: it is never written to files (ADR-041, ADR-055).
# Usage: scripts/db/with-env.sh [--test] <command> [arguments...]
# shellcheck source=scripts/db/common.sh
source "$(dirname "$0")/common.sh"

DATABASE="${DB_NAMES[0]}"
if [[ "${1:-}" == --test ]]; then DATABASE="${DB_NAMES[1]}"; shift; fi

if ! PASSWORD="$(db_password)"; then
  echo "Falta la contraseña de la base de datos en el Llavero ($KEYCHAIN_DB_SERVICE). Ejecuta scripts/db/setup.sh" >&2
  exit 2
fi

# Next.js telemetry is off: nothing about the portal leaves this Mac.
export NEXT_TELEMETRY_DISABLED=1
export PGHOST="$DB_HOST" PGPORT="$DB_PORT" PGUSER="$DB_ROLE" PGDATABASE="$DATABASE" PGPASSWORD="$PASSWORD"
exec "$@"
