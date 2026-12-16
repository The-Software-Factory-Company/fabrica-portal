#!/usr/bin/env bash
# M2: leaves the Mac ready for the preview environments. Idempotent (C10): if everything
# is already as it should be, it changes nothing and says so in its log.
#   - Podman 6.2 or later (ADR-074) and the dedicated machine (ADR-066, ADR-067): no folders
#     of the Mac, rootless, 2 GiB and 4 CPU, and a 30 GiB disk (ADR-079). It is created if
#     missing and started if stopped. The disk size can only be set when it is created:
#     --recreate stops the poller's agent, deletes the machine with its environments,
#     creates it again and restarts the agent (the poller rebuilds the environments).
#   - The preview owner password in the Keychain (ADR-065), generated if missing.
#   - The poller's token in the Keychain (ADR-063): only checked; the owner creates it.
# Usage: scripts/preview/setup.sh [--recreate]
# shellcheck source=scripts/m0/lib.sh
source "$(dirname "$0")/../m0/lib.sh"
LOGS_STAGE="M2"
mkdir -p "$LOGS/$LOGS_STAGE"
LOG="$LOGS/$LOGS_STAGE/$(date -u +%Y%m%dT%H%M%SZ)-preview-setup.log"
exec > >(tee -a "$LOG") 2>&1
printf 'Registro: %s\nFecha (UTC): %s\n' "$LOG" "$(date -u +%FT%TZ)"
CHANGES=0
changed() { printf '  CAMBIADO   %s\n' "$*"; CHANGES=$((CHANGES + 1)); }

MACHINE="$(cfg .preview.machine)"
TOKEN_SERVICE="$(cfg .preview.keychain_token)"
OWNER_PASSWORD_SERVICE="$(cfg .preview.keychain_owner_password)"
DISK_GIB="$(cfg .preview.disk_gib)"
AGENT="gui/$(id -u)/com.fabrica.preview"
AGENT_PLIST="$HOME/Library/LaunchAgents/com.fabrica.preview.plist"
RECREATE=false
[[ "${1:-}" == "--recreate" ]] && RECREATE=true

section "Podman (ADR-074)"
if ! command -v podman >/dev/null; then fail "no instalado"; log_end; exit 1; fi
VERSION="$(podman --version | awk '{print $3}')"
if [[ "$(printf '%s\n6.2.0\n' "$VERSION" | sort -V | head -1)" == 6.2.0 ]]; then ok "versión $VERSION"
else fail "versión $VERSION; hace falta la 6.2 o posterior (paquete oficial, ADR-074)"; fi

section "Máquina $MACHINE (ADR-066, ADR-067, ADR-079)"
if $RECREATE && podman machine inspect "$MACHINE" >/dev/null 2>&1; then
  if launchctl print "$AGENT" >/dev/null 2>&1; then
    launchctl bootout "$AGENT"
    changed "agente del sondeo parado mientras se recrea la máquina"
  fi
  podman machine rm -f "$MACHINE" >/dev/null
  changed "borrada, con sus entornos, para recrearla"
fi
if ! podman machine inspect "$MACHINE" >/dev/null 2>&1; then
  podman machine init "$MACHINE" --cpus 4 --memory 2048 --disk-size "$DISK_GIB" --rootful=false --volume "" >/dev/null
  changed "creada sin carpetas del Mac, rootless, 2.048 MiB, 4 CPU y $DISK_GIB GiB de disco"
else
  ok "existe"
fi
INFO="$(podman machine inspect "$MACHINE")"
check "memoria 2.048 MiB y 4 CPU" "memoria o CPU distintas de las decididas: $(jq -c '.[0].Resources' <<<"$INFO")" \
  jq -e '.[0].Resources.Memory == 2048 and .[0].Resources.CPUs == 4' <<<"$INFO"
# $disk is a jq variable, not a shell one.
# shellcheck disable=SC2016
check "disco de $DISK_GIB GiB" \
  "disco de $(jq '.[0].Resources.DiskSize' <<<"$INFO") GiB: solo se fija al crearla; recréala con scripts/preview/setup.sh --recreate" \
  jq -e --argjson disk "$DISK_GIB" '.[0].Resources.DiskSize == $disk' <<<"$INFO"
CONFIG_FILE="$(jq -r '.[0].ConfigDir.Path' <<<"$INFO")/$MACHINE.json"
check "sin carpetas del Mac en su configuración" "su configuración monta carpetas del Mac" \
  jq -e '(.Mounts // []) | length == 0' "$CONFIG_FILE"
if [[ "$(jq -r '.[0].State' <<<"$INFO")" != running ]]; then
  RUNNING="$(podman machine list --format '{{.Name}} {{.Running}}' | awk '$2 == "true" {print $1}' | tr -d '*')"
  if [[ -n "$RUNNING" && "$RUNNING" != "$MACHINE" ]]; then
    fail "está encendida otra máquina ($RUNNING); solo puede haber una a la vez (ADR-066)"; log_end; exit 1
  fi
  podman machine start "$MACHINE" >/dev/null 2>&1
  changed "arrancada"
fi
SHARED="$(podman machine ssh "$MACHINE" 'findmnt -n -l -o TARGET -t virtiofs,9p || true')"
check "dentro de la máquina no hay carpetas del Mac montadas" "dentro de la máquina hay montajes: $SHARED" test -z "$SHARED"
check "rootless" "no es rootless" \
  test "$(podman --connection "$MACHINE" info --format '{{.Host.Security.Rootless}}')" = true

section "Contraseña de los entornos de prueba (ADR-065)"
if has_key "$OWNER_PASSWORD_SERVICE"; then
  ok "existe $OWNER_PASSWORD_SERVICE en el Llavero (no se muestra su valor)"
else
  # Generated here and handed to the Keychain through stdin: never on screen or in arguments.
  PASSWORD="$(openssl rand -base64 32 | tr -dc 'A-Za-z0-9' | head -c 24)"
  printf 'add-generic-password -U -a %s -s %s -w %s\n' "$KEYCHAIN_ACCOUNT" "$OWNER_PASSWORD_SERVICE" "$PASSWORD" |
    security -i >/dev/null
  unset PASSWORD
  if has_key "$OWNER_PASSWORD_SERVICE"; then changed "generada y guardada en el Llavero ($OWNER_PASSWORD_SERVICE)"
  else fail "no se pudo guardar en el Llavero"; fi
fi

section "Token del sondeo (ADR-063)"
check_or_pending "existe $TOKEN_SERVICE en el Llavero (no se muestra su valor)" \
  "falta $TOKEN_SERVICE: créalo y guárdalo con el comando del README" has_key "$TOKEN_SERVICE"

if $RECREATE && [[ -f "$AGENT_PLIST" ]] && ! launchctl print "$AGENT" >/dev/null 2>&1; then
  section "Agente del sondeo"
  launchctl bootstrap "gui/$(id -u)" "$AGENT_PLIST"
  changed "arrancado de nuevo: volverá a crear los entornos"
fi

section "Resumen"
if [[ "$CHANGES" -eq 0 ]]; then info "sin cambios: todo estaba ya en el estado deseado (C10)"
else info "cambios aplicados: $CHANGES"; fi
log_end
