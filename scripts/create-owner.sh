#!/usr/bin/env bash
# Creates the owner's account, or changes its password if it already exists (ADR-048).
# The password is asked without echo and handed to Node through stdin: it never appears
# on screen, in the shell history, in process arguments or in files.
# Usage: npm run owner:create -- <email>
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EMAIL="${1:-}"
if [[ -z "$EMAIL" ]]; then
  echo "Uso: npm run owner:create -- <correo>" >&2
  exit 2
fi
read -r -s -p "Contraseña (mínimo 12 caracteres): " PASSWORD; echo
read -r -s -p "Repite la contraseña: " CONFIRMATION; echo
if [[ "$PASSWORD" != "$CONFIRMATION" ]]; then
  echo "Las contraseñas no coinciden." >&2
  exit 1
fi
printf '%s' "$PASSWORD" | "$ROOT/scripts/db/with-env.sh" node "$ROOT/scripts/create-owner.ts" "$EMAIL"
