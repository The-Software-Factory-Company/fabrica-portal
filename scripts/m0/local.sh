#!/usr/bin/env bash
# M0: checks the local part of the MVP (ADR-037): PostgreSQL and Podman on the Mac.
# With --start, starts whatever is stopped, without scheduling it at login.
# Usage: scripts/m0/local.sh [--start]
# shellcheck source=scripts/m0/lib.sh
source "$(dirname "$0")/lib.sh"
log_start local
START=0; [[ "${1:-}" == --start ]] && START=1
PG="$(cfg .local.postgresql)"
IMAGE="$(cfg .local.podman_test_image)"

section "Claves en el Llavero (ADR-041)"
check_or_pending "existe $KEYCHAIN_GH (no se muestra su valor)" "falta $KEYCHAIN_GH" has_key "$KEYCHAIN_GH"

section "PostgreSQL ($PG)"
if command -v pg_isready >/dev/null; then ok "instalado: $(postgres --version)"; else fail "no instalado"; fi
if ! pg_isready -q 2>/dev/null && (( START )); then
  # "run" starts the service without registering it for login.
  brew services run "$PG" >/dev/null && info "arrancado con brew services run" && sleep 3
fi
if pg_isready -q 2>/dev/null; then
  ok "acepta conexiones"
  VERSION="$(psql -X -At -d postgres -c 'show server_version' 2>/dev/null || true)"
  check "consulta de prueba: versión del servidor $VERSION" "no responde a una consulta" test -n "$VERSION"
  # Proves that databases can be created and dropped.
  DB="fabrica_m0_probe_$$"
  if psql -X -q -d postgres -c "create database $DB" 2>/dev/null && psql -X -q -d postgres -c "drop database $DB" 2>/dev/null; then
    ok "puede crear y borrar bases de datos"
  else
    fail "no puede crear bases de datos"
  fi
else
  pending "parado (ejecutar con --start)"
fi

section "Podman"
if command -v podman >/dev/null; then ok "instalado: $(podman --version)"; else fail "no instalado"; log_end; exit 1; fi
MACHINE="$(podman machine list --format '{{.Name}}\t{{.Running}}\t{{.Memory}}\t{{.CPUs}}' 2>/dev/null | head -1)"
if [[ -z "$MACHINE" ]]; then
  fail "no hay máquina de Podman (podman machine init)"
else
  IFS=$'\t' read -r NAME RUNNING MEMORY CPUS <<<"$MACHINE"
  info "máquina ${NAME%\*}: memoria $MEMORY, $CPUS CPU"
  if [[ "$RUNNING" != true ]] && (( START )); then
    podman machine start "${NAME%\*}" >/dev/null 2>&1 && info "máquina arrancada"
  fi
  if podman info >/dev/null 2>&1; then
    ok "la máquina responde"
    if podman run --rm --network none "$IMAGE" sh -c 'test ! -e /Users' >/dev/null 2>&1; then
      ok "ejecuta un contenedor sin red y sin ver las carpetas del Mac (prueba mínima; el aislamiento completo lo comprueba M2)"
    else
      fail "no ejecuta el contenedor de prueba, o el contenedor ve /Users"
    fi
  else
    pending "la máquina está parada (ejecutar con --start)"
  fi
fi

log_end
